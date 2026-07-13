import type {
    BatchResponse,
    DisplayMode,
    PageBlock,
    PageNode,
    PageTextBinding,
    PageTranslationSettings,
    ProviderBreakdown,
    TranslationStrategy,
    UsageBreakdown,
} from './types'
import { waitForNextPaint } from './dom'

export const originalTexts = new Map<Text, string>()
export const translatedTexts = new Map<Text, string>()
const languageDetectionCache = new Map<string, Promise<boolean>>()
export let skippedPageNodes = new WeakMap<Text, string>()
let translating = false
let pageTranslationObserver: MutationObserver | null = null
let pageMutationTimer: number | null = null
let pageMutationPending = false
let pageTranslationSettings: PageTranslationSettings | null = null
let pageQualityRefinementTimer: number | null = null
let pageQualityRefinementBusy = false
let qualityRefinedTexts = new WeakSet<Text>()
let pageQualityObserver: IntersectionObserver | null = null
const pendingQualityBlocks = new Map<HTMLElement, PageBlock[]>()
const queuedQualityBlocks: PageBlock[] = []

export async function autoTranslateIfEnabled() {
    const settings = await chrome.storage.local.get({
        apiKey: '',
        sourceLanguage: 'auto',
        targetLanguage: 'zh-CN',
        displayMode: 'translated' as DisplayMode,
        autoTranslateSites: [] as string[],
        translationStrategy: 'hybrid',
        microsoftTranslatorKey: '',
    })
    if (
        !hasConfiguredTranslationProvider(
            settings.translationStrategy,
            settings.apiKey,
            settings.microsoftTranslatorKey,
        ) ||
        !settings.autoTranslateSites.includes(location.origin) ||
        translating
    ) return

    translating = true
    try {
        const result = await translatePage(
            settings.sourceLanguage,
            settings.targetLanguage,
            false,
            normalizeDisplayMode(settings.displayMode),
        )
        startPageDynamicTranslation({
            sourceLanguage: settings.sourceLanguage,
            targetLanguage: settings.targetLanguage,
            displayMode: normalizeDisplayMode(settings.displayMode),
        })
        void chrome.runtime.sendMessage({type: 'AUTO_TRANSLATION_DONE', ...result})
    } catch (error) {
        void chrome.runtime.sendMessage({
            type: 'AUTO_TRANSLATION_ERROR',
            error: error instanceof Error ? error.message : '自动翻译失败',
        })
    } finally {
        translating = false
    }
}

export function startPageDynamicTranslation(settings: PageTranslationSettings) {
    pageTranslationSettings = {...settings}
    pageTranslationObserver?.disconnect()
    pageTranslationObserver = new MutationObserver((mutations) => {
        if (mutations.some(isRelevantPageMutation)) schedulePageIncrementalTranslation(420)
    })
    pageTranslationObserver.observe(document.body ?? document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden', 'aria-hidden'],
    })
    schedulePageIncrementalTranslation(500)
    scheduleVisiblePageQualityRefinement()
}

function schedulePageIncrementalTranslation(delay: number) {
    if (!pageTranslationSettings || pageMutationTimer !== null) return
    pageMutationTimer = window.setTimeout(() => {
        pageMutationTimer = null
        void runPageIncrementalTranslation()
    }, delay)
}

async function runPageIncrementalTranslation() {
    const settings = pageTranslationSettings
    if (!settings) return
    if (translating) {
        pageMutationPending = true
        schedulePageIncrementalTranslation(500)
        return
    }

    translating = true
    pageMutationPending = false
    try {
        const result = await translatePage(
            settings.sourceLanguage,
            settings.targetLanguage,
            false,
            settings.displayMode,
            true,
        )
        if (result.translated + result.skipped >= 1_000) pageMutationPending = true
    } catch (error) {
        void chrome.runtime.sendMessage({
            type: 'AUTO_TRANSLATION_ERROR',
            error: error instanceof Error ? error.message : '动态内容翻译失败',
        })
    } finally {
        translating = false
        if (pageMutationPending) schedulePageIncrementalTranslation(450)
    }
}

function isRelevantPageMutation(mutation: MutationRecord) {
    if (mutation.type === 'characterData') {
        const node = mutation.target as Text
        const parent = node.parentElement
        if (!parent || shouldSkipElement(parent)) return false

        const original = originalTexts.get(node)
        const translated = translatedTexts.get(node)
        if (original && translated && pageTranslationSettings) {
            const expected = renderText(original, translated, pageTranslationSettings.displayMode)
            if (node.nodeValue === expected) return false
            originalTexts.delete(node)
            translatedTexts.delete(node)
        }
        const skippedText = skippedPageNodes.get(node)
        if (skippedText !== undefined) {
            if (node.nodeValue === skippedText) return false
            skippedPageNodes.delete(node)
        }
        return isTranslatableText(node.nodeValue ?? '')
    }

    if (mutation.type === 'attributes') {
        const element = mutation.target as HTMLElement
        return !shouldSkipElement(element) && isTranslatableText(element.textContent ?? '')
    }

    const container = mutation.target instanceof HTMLElement ? mutation.target : mutation.target.parentElement
    if (container && shouldSkipElement(container)) return false
    return Array.from(mutation.addedNodes).some((node) => {
        const element = node instanceof HTMLElement ? node : node.parentElement
        if (element && shouldSkipElement(element)) return false
        return isTranslatableText(node.textContent ?? '')
    })
}

export async function translatePage(
    sourceLanguage: string,
    targetLanguage: string,
    forceRefresh: boolean,
    displayMode: DisplayMode,
    onlyUntranslated = false,
) {
    if (!onlyUntranslated) resetPageQualityRefinement()
    const collectedBlocks = collectPageBlocks(onlyUntranslated)
    if (collectedBlocks.length === 0) {
        if (onlyUntranslated) return {translated: 0, cached: 0, skipped: 0, usage: emptyUsage()}
        throw new Error('当前页面没有可翻译的文本')
    }

    const {translationStrategy = 'hybrid'} = await chrome.storage.local.get({
        translationStrategy: 'hybrid' as TranslationStrategy,
    })
    const foregroundCandidates = collectedBlocks.filter((block) => block.priority === 0)
    const backgroundCandidates = collectedBlocks.filter((block) => block.priority !== 0)
    const foregroundResult = await filterTargetLanguageBlocks(
        foregroundCandidates,
        sourceLanguage,
        targetLanguage,
    )
    const pageContext = buildGlobalPageContext()
    const directQualityBlocks =
        translationStrategy === 'hybrid'
            ? foregroundResult.blocks.filter((block) =>
                shouldTranslatePageBlockWithQualityFirst(block),
            )
            : []
    const directQualityIds = new Set(directQualityBlocks.map((block) => block.id))
    const draftForegroundBlocks =
        translationStrategy === 'hybrid'
            ? foregroundResult.blocks.filter((block) => !directQualityIds.has(block.id))
            : foregroundResult.blocks
    const draftForegroundBatches = createPageBatches(
        draftForegroundBlocks,
        translationStrategy,
    )
    const qualityForegroundBatches = createPageBatches(directQualityBlocks, 'deepseek')
    let skipped = foregroundResult.skipped
    let completed = foregroundResult.skipped
    let translated = 0
    let cached = 0
    const usage = emptyUsage()
    const providers = emptyProviderBreakdown()
    const translatedBlockIds = new Set<number>()
    const configuredWorkers =
        translationStrategy === 'microsoft' ? 4 : translationStrategy === 'hybrid' ? 3 : 2
    const total = collectedBlocks.length
    const translationUrl = location.href

    try {
        const processBatch = async (
            batch: PageBlock[],
            translationStage: 'draft' | 'final',
            countProgress: boolean,
        ) => {
            const translationMode = batch[0]?.translationMode ?? 'page'
            const response = (await chrome.runtime.sendMessage({
                type: 'TRANSLATE_BATCH',
                items: batch.map(({id, original, context}) => ({id, text: original, context})),
                sourceLanguage,
                targetLanguage,
                translationMode,
                translationStage,
                textType: 'html',
                reuseMicrosoftCache: !countProgress && translationStage === 'final',
                context: pageContext,
                forceRefresh,
            })) as BatchResponse

            if (!response.ok || !response.translations) {
                throw new Error(response.error || '翻译请求失败')
            }

            if (countProgress) cached += response.cached ?? 0
            addUsage(usage, response.usage)
            addProviderBreakdown(providers, response.providers)
            const byId = new Map(response.translations.map((item) => [item.id, item.text]))
            for (const block of batch) {
                const translatedHtml = byId.get(block.id)
                if (!translatedHtml) continue
                const applied = applyTranslatedPageBlock(block, translatedHtml, displayMode)
                if (applied && translationStage === 'final') {
                    block.bindings.forEach((binding) => qualityRefinedTexts.add(binding.node))
                } else if (
                    applied &&
                    translationStrategy === 'hybrid' &&
                    translationStage === 'draft' &&
                    block.priority !== 0
                ) {
                    observePageBlockForQuality(block)
                }
                if (applied && !translatedBlockIds.has(block.id)) {
                    translatedBlockIds.add(block.id)
                    translated += 1
                }
            }

            await waitForNextPaint()

            if (countProgress) completed += batch.length
            void chrome.runtime.sendMessage({
                type: 'TRANSLATION_PROGRESS',
                completed,
                total,
                translated,
                cached,
                skipped,
                usage: {...usage},
                providers: {...providers},
            })
        }
        const foregroundStage = translationStrategy === 'hybrid' ? 'draft' : 'final'
        const foregroundPromise = Promise.all([
            runConcurrentPageBatches(draftForegroundBatches, 2, (batch) =>
                processBatch(batch, foregroundStage, true),
            ),
            runConcurrentPageBatches(qualityForegroundBatches, 2, (batch) =>
                processBatch(batch, 'final', true),
            ),
        ])
        const backgroundFilterPromise = filterTargetLanguageBlocks(
            backgroundCandidates,
            sourceLanguage,
            targetLanguage,
        )
        await foregroundPromise
        if (
            draftForegroundBatches.length + qualityForegroundBatches.length > 0 &&
            backgroundCandidates.length > 0
        ) {
            void chrome.runtime.sendMessage({
                type: 'TRANSLATION_FOREGROUND_DONE',
                completed,
                total,
            })
        }

        const refinementPromise =
            translationStrategy === 'hybrid'
                ? runConcurrentPageBatches(draftForegroundBatches, 2, (batch) =>
                    processBatch(batch, 'final', false),
                )
                : Promise.resolve()
        const backgroundResult = await backgroundFilterPromise
        skipped += backgroundResult.skipped
        completed += backgroundResult.skipped
        const directQualityBackgroundBlocks =
            translationStrategy === 'hybrid'
                ? backgroundResult.blocks.filter((block) =>
                    shouldTranslatePageBlockWithQualityFirst(block),
                )
                : []
        const directQualityBackgroundIds = new Set(
            directQualityBackgroundBlocks.map((block) => block.id),
        )
        const draftBackgroundBlocks =
            translationStrategy === 'hybrid'
                ? backgroundResult.blocks.filter((block) => !directQualityBackgroundIds.has(block.id))
                : backgroundResult.blocks
        const backgroundBatches = createPageBatches(
            [...draftBackgroundBlocks].sort(
                (left, right) => left.priority - right.priority || left.id - right.id,
            ),
            translationStrategy,
        )
        const qualityBackgroundBatches = createPageBatches(
            [...directQualityBackgroundBlocks].sort(
                (left, right) => left.priority - right.priority || left.id - right.id,
            ),
            'deepseek',
        )
        await refinementPromise
        if (location.href === translationUrl) {
            const backgroundStage = translationStrategy === 'hybrid' ? 'draft' : 'final'
            await Promise.all([
                runConcurrentPageBatches(qualityBackgroundBatches, 2, (batch) =>
                    processBatch(batch, 'final', true),
                ),
                runConcurrentPageBatches(backgroundBatches, configuredWorkers, (batch) =>
                    processBatch(batch, backgroundStage, true),
                ),
            ])
        }
    } catch (error) {
        await saveLastTranslationUsage(usage, providers)
        throw error
    }

    if (translated === 0 && skipped === collectedBlocks.length) {
        void chrome.runtime.sendMessage({
            type: 'TRANSLATION_PROGRESS',
            completed: total,
            total,
            translated,
            cached,
            skipped,
            usage: {...usage},
            providers: {...providers},
        })
    }

    await saveLastTranslationUsage(usage, providers)
    return {translated, cached, skipped, usage, providers}
}

function shouldTranslatePageBlockWithQualityFirst(block: PageBlock) {
    return block.translationMode === 'social-comment' ||
        /(?:^|;)type:(?:social-post-title|article-title|social-post-flair)(?:;|$)/i.test(
            block.context,
        )
}

export function emptyUsage(): UsageBreakdown {
    return {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
        costUsd: 0,
    }
}

export function addUsage(target: UsageBreakdown, value?: UsageBreakdown) {
    if (!value) return
    target.promptTokens += value.promptTokens
    target.completionTokens += value.completionTokens
    target.totalTokens += value.totalTokens
    target.cacheHitTokens += value.cacheHitTokens
    target.cacheMissTokens += value.cacheMissTokens
    target.costUsd += value.costUsd
}

function emptyProviderBreakdown(): ProviderBreakdown {
    return {
        microsoftCharacters: 0,
        microsoftItems: 0,
        deepSeekItems: 0,
        deepSeekRequests: 0,
    }
}

function addProviderBreakdown(target: ProviderBreakdown, value?: ProviderBreakdown) {
    if (!value) return
    target.microsoftCharacters += value.microsoftCharacters
    target.microsoftItems += value.microsoftItems
    target.deepSeekItems += value.deepSeekItems
    target.deepSeekRequests += value.deepSeekRequests
}

export async function saveLastTranslationUsage(
    usage: UsageBreakdown,
    providers: ProviderBreakdown = emptyProviderBreakdown(),
) {
    await chrome.storage.local.set({
        lastTranslationUsage: {
            usage: {...usage},
            providers: {...providers},
            completedAt: Date.now(),
            pageUrl: location.href,
        },
    })
}

export async function filterTargetLanguageNodes(
    nodes: PageNode[],
    sourceLanguage: string,
    targetLanguage: string,
) {
    if (sourceLanguage !== 'auto') {
        if (isSameLanguage(sourceLanguage, targetLanguage)) {
            nodes.forEach(resetSkippedNode)
            return {nodes: [] as PageNode[], skipped: nodes.length}
        }
        if (isChineseVariantConversion(sourceLanguage, targetLanguage)) {
            return {nodes, skipped: 0}
        }
    }

    const result: PageNode[] = []
    let skipped = 0
    let cursor = 0
    const workerCount = Math.min(8, nodes.length)

    await Promise.all(
        Array.from({length: workerCount}, async () => {
            while (cursor < nodes.length) {
                const index = cursor
                cursor += 1
                const node = nodes[index]
                if (await isAlreadyTargetLanguage(node.original, targetLanguage)) {
                    resetSkippedNode(node)
                    skipped += 1
                } else {
                    result.push(node)
                }
            }
        }),
    )

    result.sort((left, right) => left.id - right.id)
    return {nodes: result, skipped}
}

export async function isAlreadyTargetLanguage(text: string, targetLanguage: string) {
    const strongMatch = detectByWritingSystem(text, targetLanguage)
    if (strongMatch !== null) return strongMatch
    const sample = text.trim().replace(/\s+/g, ' ').slice(0, 2_000)
    const cacheKey = `${targetLanguage}\u0000${sample}`
    const cached = languageDetectionCache.get(cacheKey)
    if (cached) return cached
    const detectionPromise = chrome.i18n.detectLanguage(sample).then(
        (detection) => {
            const bestMatch = detection.languages[0]
            if (!bestMatch || !isSameLanguage(bestMatch.language, targetLanguage)) return false
            return detection.isReliable || bestMatch.percentage >= 50
        },
        () => false,
    )
    languageDetectionCache.set(cacheKey, detectionPromise)
    while (languageDetectionCache.size > 2_000) {
        const oldestKey = languageDetectionCache.keys().next().value as string | undefined
        if (!oldestKey) break
        languageDetectionCache.delete(oldestKey)
    }
    return detectionPromise
}

function detectByWritingSystem(text: string, targetLanguage: string): boolean | null {
    const letters = text.match(/\p{L}/gu)?.length ?? 0
    if (letters === 0) return false
    const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0
    const han = count(/\p{Script=Han}/gu)
    const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)
    const hangul = count(/\p{Script=Hangul}/gu)
    const cyrillic = count(/\p{Script=Cyrillic}/gu)
    const arabic = count(/\p{Script=Arabic}/gu)
    const target = targetLanguage.toLowerCase()

    if (target.startsWith('zh')) return han / letters >= 0.35 && kana === 0 && hangul === 0
    if (target === 'ja') return kana > 0 ? true : han > 0 ? null : false
    if (target === 'ko') return hangul / letters >= 0.35
    if (target === 'ru') return cyrillic / letters >= 0.35
    if (target === 'ar') return arabic / letters >= 0.35

    if (han > 0 || kana > 0 || hangul > 0 || cyrillic > 0 || arabic > 0) return false
    return null
}

export function isSameLanguage(sourceLanguage: string, targetLanguage: string) {
    const source = sourceLanguage.toLowerCase().replace('_', '-')
    const target = targetLanguage.toLowerCase().replace('_', '-')
    if (source === target) return true
    const sourceBase = source.split('-')[0]
    const targetBase = target.split('-')[0]
    if (sourceBase !== targetBase) return false
    if (sourceBase !== 'zh') return true
    return source === 'zh' || target === 'zh'
}

function isChineseVariantConversion(sourceLanguage: string, targetLanguage: string) {
    const source = sourceLanguage.toLowerCase().replace('_', '-')
    const target = targetLanguage.toLowerCase().replace('_', '-')
    return source.startsWith('zh-') && target.startsWith('zh-') && source !== target
}

function resetSkippedNode(item: PageNode) {
    const original = collapseDuplicateBilingual(item.original)
    item.node.nodeValue = original
    originalTexts.delete(item.node)
    translatedTexts.delete(item.node)
    skippedPageNodes.set(item.node, original)
}

function collapseDuplicateBilingual(value: string) {
    const leading = value.match(/^\s*/)?.[0] ?? ''
    const trailing = value.match(/\s*$/)?.[0] ?? ''
    const parts = value.trim().split(' ｜ ')
    if (parts.length === 2 && parts[0].trim() === parts[1].trim()) {
        return `${leading}${parts[0].trim()}${trailing}`
    }
    return value
}

async function filterTargetLanguageBlocks(
    blocks: PageBlock[],
    sourceLanguage: string,
    targetLanguage: string,
) {
    if (sourceLanguage !== 'auto') {
        if (isSameLanguage(sourceLanguage, targetLanguage)) {
            blocks.forEach(resetSkippedBlock)
            return {blocks: [] as PageBlock[], skipped: blocks.length}
        }
        if (isChineseVariantConversion(sourceLanguage, targetLanguage)) {
            return {blocks, skipped: 0}
        }
    }

    const result: PageBlock[] = []
    let skipped = 0
    let cursor = 0
    const workerCount = Math.min(6, blocks.length)
    await Promise.all(
        Array.from({length: workerCount}, async () => {
            while (cursor < blocks.length) {
                const index = cursor
                cursor += 1
                const block = blocks[index]
                if (await isAlreadyTargetLanguage(block.sourceText, targetLanguage)) {
                    resetSkippedBlock(block)
                    skipped += 1
                } else {
                    result.push(block)
                }
            }
        }),
    )
    result.sort((left, right) => left.id - right.id)
    return {blocks: result, skipped}
}

function resetSkippedBlock(block: PageBlock) {
    for (const binding of block.bindings) {
        const original = collapseDuplicateBilingual(binding.original)
        binding.node.nodeValue = original
        originalTexts.delete(binding.node)
        translatedTexts.delete(binding.node)
        skippedPageNodes.set(binding.node, original)
    }
}

function collectPageBlocks(onlyUntranslated = false): PageBlock[] {
    const root = document.body
    if (!root) return []

    const groups = new Map<HTMLElement, PageTextBinding[]>()
    const skippedElements = new WeakMap<HTMLElement, boolean>()
    const semanticRoots = new WeakMap<HTMLElement, HTMLElement>()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let current: Node | null
    let bindingCount = 0

    while ((current = walker.nextNode()) && bindingCount < 5_000) {
        const node = current as Text
        if (onlyUntranslated && (originalTexts.has(node) || skippedPageNodes.has(node))) continue
        const parent = node.parentElement
        const original = originalTexts.get(node) ?? node.nodeValue ?? ''
        if (!parent || !isTranslatableText(original)) continue

        let skipped = skippedElements.get(parent)
        if (skipped === undefined) {
            skipped = shouldSkipElement(parent)
            skippedElements.set(parent, skipped)
        }
        if (skipped) continue

        const semanticRoot = findSemanticBlockRoot(parent, semanticRoots)
        const bindings = groups.get(semanticRoot) ?? []
        bindings.push({
            node,
            original,
            segmentId: `s${bindings.length}`,
        })
        groups.set(semanticRoot, bindings)
        bindingCount += 1
    }

    const blocks: PageBlock[] = []
    for (const [blockRoot, bindings] of groups) {
        let chunk: PageTextBinding[] = []
        let chunkCharacters = 0
        const pushChunk = () => {
            if (chunk.length === 0) return
            const sourceText = chunk.map((binding) => binding.original).join('')
            blocks.push({
                id: blocks.length,
                root: blockRoot,
                original: buildTranslatableBlockHtml(chunk),
                sourceText,
                bindings: chunk,
                context: '',
                priority: getPageBlockPriority(chunk[0].node.parentElement ?? blockRoot),
                translationMode: 'page',
            })
            chunk = []
            chunkCharacters = 0
        }
        for (const binding of bindings) {
            const length = binding.original.length
            if (chunk.length > 0 && (chunk.length >= 24 || chunkCharacters + length > 1_600)) {
                pushChunk()
            }
            chunk.push(binding)
            chunkCharacters += length
        }
        pushChunk()
    }

    blocks.forEach((block, index) => {
        block.context = buildPageBlockContext(block, blocks[index - 1], blocks[index + 1])
        if (isSocialCommentBlock(block)) block.translationMode = 'social-comment'
    })
    return blocks
}

function buildGlobalPageContext() {
    const siteName =
        document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content?.trim() ||
        location.hostname
    const pageTitle = document.title.trim()
    const contentType =
        document.querySelector<HTMLMetaElement>('meta[property="og:type"]')?.content?.trim() || ''
    const section =
        document.querySelector<HTMLMetaElement>('meta[property="article:section"]')?.content?.trim() || ''
    const description =
        document.querySelector<HTMLMetaElement>('meta[name="description"], meta[property="og:description"]')
            ?.content?.trim() || ''
    const path = decodeURIComponent(location.pathname).slice(0, 120)
    return [
        `站点:${siteName}`,
        `页面:${pageTitle}`,
        contentType ? `内容类型:${contentType}` : '',
        section ? `栏目:${section}` : '',
        path && path !== '/' ? `路径:${path}` : '',
        description ? `摘要:${description.slice(0, 120)}` : '',
    ]
        .filter(Boolean)
        .join('；')
        .slice(0, 360)
}

function buildPageBlockContext(
    block: PageBlock,
    previous?: PageBlock,
    next?: PageBlock,
) {
    const anchor = block.bindings[0]?.node.parentElement ?? block.root
    const socialCommentRoot = findSocialCommentRoot(anchor)
    const parentCommentRoot = findParentSocialCommentRoot(socialCommentRoot)
    const article = anchor.closest<HTMLElement>('article')
    const heading = anchor.closest<HTMLElement>('h1, h2, h3, h4, h5, h6, [role="heading"]')
    const links = article ? Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]')) : []
    const articleCommunity = links
        .map((link) => parseCommunityName(link.href))
        .find((value): value is string => Boolean(value))
    const pageCommunity = parseCommunityName(location.href)
    const pageTopic = /\/comments\/[^/]+\//i.test(location.pathname)
        ? extractUrlTopic(location.href)
        : ''
    const matchesPageTopic = urlTopicMatchesText(pageTopic, block.sourceText)
    const postUrl = links.map((link) => link.href).find((href) => /\/comments\/[^/]+\//i.test(href))
    const directLink = block.bindings
        .map((binding) => binding.node.parentElement?.closest<HTMLAnchorElement>('a[href]'))
        .find((link): link is HTMLAnchorElement => Boolean(link))
    const headingLink = heading?.querySelector<HTMLAnchorElement>('a[href]')
    const postFlairRoot = anchor.closest<HTMLElement>(
        'shreddit-post-flair[slot="post-flair"], [slot="post-flair"]',
    )
    const isPostFlair = Boolean(postFlairRoot)
    const relatedPostTitle = postFlairRoot ? findRelatedPostTitle(postFlairRoot) : ''
    const userIdentifier = directLink ? extractUserIdentifier(directLink.href) : ''
    const isUserIdentifier = Boolean(
        userIdentifier && sameUserIdentifier(block.sourceText, userIdentifier),
    )
    const contextualUrl =
        directLink?.href || headingLink?.href || postUrl || (matchesPageTopic ? location.href : '')
    const urlTopic = contextualUrl ? extractUrlTopic(contextualUrl) : ''
    const mediaAlt = findRelevantMediaAlt(article, block.sourceText)
    const linkedToPost = Boolean(directLink && /\/comments\/[^/]+\//i.test(directLink.href))
    const titleEvidence = Boolean(
        heading || linkedToPost || matchesPageTopic || urlTopicMatchesText(urlTopic, block.sourceText),
    )
    const community = articleCommunity ||
        (socialCommentRoot || matchesPageTopic || isPostFlair ? pageCommunity : '')
    const isPostTitle = Boolean(
        community && titleEvidence && (article || heading || matchesPageTopic),
    )
    const isArticleTitle = Boolean(!community && article && titleEvidence)
    const isAnyTitle = isPostTitle || isArticleTitle || Boolean(heading)
    const articleLabel = article?.getAttribute('aria-label')?.trim()
    const socialPostTitle = socialCommentRoot ? findRedditPostTitle() : ''
    const sectionHeading = block.root
        .closest('article, section, main')
        ?.querySelector<HTMLElement>('h1, h2, h3, [role="heading"]')
        ?.textContent?.trim()
    const details = [
        socialCommentRoot
            ? 'type:social-comment'
            : isUserIdentifier
                ? 'type:user-identifier'
                : isPostFlair
                    ? 'type:social-post-flair'
                    : isPostTitle
                        ? 'type:social-post-title'
                        : isArticleTitle
                            ? 'type:article-title'
                            : article
                                ? 'type:article-content'
                                : heading
                                    ? 'type:heading'
                                    : '',
        community ? `community:${community}` : '',
        userIdentifier ? `identifier:${userIdentifier}` : '',
        relatedPostTitle || socialPostTitle
            ? `post_title:${(relatedPostTitle || socialPostTitle).slice(0, 140)}`
            : '',
        articleLabel ? `article_label:${articleLabel.slice(0, 70)}` : '',
        contextualUrl ? `source_host:${safeHostname(contextualUrl)}` : '',
        urlTopic ? `url_topic:${urlTopic}` : '',
        mediaAlt ? `media_alt:${mediaAlt.slice(0, 120)}` : '',
        sectionHeading && !sameCompactText(sectionHeading, block.sourceText)
            ? `section:${sectionHeading.slice(0, 70)}`
            : '',
        socialCommentRoot ? 'platform:reddit' : '',
        socialCommentRoot && isGamingCommunityContext(pageCommunity, pageTopic)
            ? 'domain:game'
            : '',
        socialCommentRoot ? `depth:${getSocialCommentDepth(socialCommentRoot)}` : '',
        parentCommentRoot
            ? `parent:${extractSocialCommentText(parentCommentRoot).slice(0, 220)}`
            : '',
    ].filter(Boolean)
    const contextLimit = socialCommentRoot ? 760 : 360
    const remaining = Math.max(0, contextLimit - details.join(';').length)
    if (!isAnyTitle && remaining > 40) {
        const previousText = previous?.sourceText.trim().slice(-70)
        const nextText = next?.sourceText.trim().slice(0, 70)
        if (previousText) details.push(`previous:${previousText}`)
        if (nextText) details.push(`next:${nextText}`)
    }
    return details.join(';').slice(0, contextLimit)
}

const socialCommentSelector = [
    'shreddit-comment',
    '[data-comment-id]',
    'article[aria-label*="comment" i]',
].join(',')

function findSocialCommentRoot(element: HTMLElement) {
    if (!/(?:^|\.)reddit\.com$/i.test(location.hostname)) return null
    return element.closest<HTMLElement>(socialCommentSelector) ??
        element.closest<HTMLElement>('[data-testid="comment"]')
}

function findParentSocialCommentRoot(commentRoot: HTMLElement | null) {
    return commentRoot?.parentElement?.closest<HTMLElement>(socialCommentSelector) ?? null
}

function getSocialCommentDepth(commentRoot: HTMLElement) {
    let depth = 0
    let current = findParentSocialCommentRoot(commentRoot)
    while (current && depth < 12) {
        depth += 1
        current = findParentSocialCommentRoot(current)
    }
    return depth
}

function extractSocialCommentText(commentRoot: HTMLElement) {
    const clone = commentRoot.cloneNode(true) as HTMLElement
    const body = clone.querySelector<HTMLElement>('[slot="comment"], [data-testid="comment"]') ?? clone
    body.querySelectorAll(socialCommentSelector).forEach((nested) => nested.remove())
    body.querySelectorAll('button, [role="button"], time, faceplate-number').forEach((node) => node.remove())
    return (body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function findRedditPostTitle() {
    const title = document.querySelector<HTMLElement>(
        'shreddit-post h1[slot="title"], h1[slot="title"], [data-testid="post-title"], h1[aria-label^="Post Title:"]',
    )
    return title?.getAttribute('aria-label')?.replace(/^Post Title:\s*/i, '').trim() ||
        title?.textContent?.replace(/\s+/g, ' ').trim() ||
        document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content?.trim() ||
        ''
}

function isGamingCommunityContext(community: string, pageTopic: string) {
    return /(?:genshin|honkai|starrail|zenless|gaming|mains?|impact)/i.test(
        `${community} ${pageTopic}`,
    )
}

function isSocialCommentBlock(block: PageBlock) {
    const anchor = block.bindings[0]?.node.parentElement ?? block.root
    return Boolean(findSocialCommentRoot(anchor))
}

function extractUserIdentifier(href: string) {
    try {
        const match = new URL(href, location.href).pathname.match(/\/(?:user|u)\/([^/]+)/i)
        return match ? decodeURIComponent(match[1]) : ''
    } catch {
        return ''
    }
}

function sameUserIdentifier(text: string, identifier: string) {
    return text.trim().replace(/^u\//i, '').toLowerCase() === identifier.toLowerCase()
}

function findRelatedPostTitle(element: HTMLElement) {
    const post = element.closest<HTMLElement>(
        'shreddit-post, article, [data-testid*="post-container"]',
    )
    const title = post?.querySelector<HTMLElement>(
        'h1[slot="title"], h1[aria-label^="Post Title:"], [data-testid*="post-title"]',
    )
    if (!title) return ''
    const accessibleTitle = title.getAttribute('aria-label')?.replace(/^Post Title:\s*/i, '').trim()
    return accessibleTitle || title.textContent?.trim() || ''
}

function parseCommunityName(href: string) {
    try {
        const match = new URL(href, location.href).pathname.match(/\/r\/([^/]+)/i)
        return match ? decodeURIComponent(match[1]) : ''
    } catch {
        return ''
    }
}

function safeHostname(href: string) {
    try {
        return new URL(href, location.href).hostname
    } catch {
        return ''
    }
}

function extractUrlTopic(href: string) {
    try {
        const parts = new URL(href, location.href).pathname.split('/').filter(Boolean)
        const commentsIndex = parts.findIndex((part) => part.toLowerCase() === 'comments')
        const slug = commentsIndex >= 0 ? parts[commentsIndex + 2] : parts.at(-1)
        return decodeURIComponent(slug ?? '').replace(/[-_]+/g, ' ').slice(0, 120)
    } catch {
        return ''
    }
}

function findRelevantMediaAlt(article: HTMLElement | null, sourceText: string) {
    if (!article) return ''
    const source = sourceText.trim().toLowerCase()
    const alternatives = Array.from(article.querySelectorAll<HTMLImageElement>('img[alt]'))
        .map((image) => image.alt.trim())
        .filter((value) => value.length >= 5 && value.length <= 220)
    return (
        alternatives.find((value) => source.length >= 4 && value.toLowerCase().includes(source)) ||
        alternatives.find((value) => /^r\/[^ ]+\s+-\s+/i.test(value)) ||
        ''
    )
}

function urlTopicMatchesText(topic: string, text: string) {
    if (!topic) return false
    const topicWords = topic.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []
    if (topicWords.length === 0) {
        const compact = (value: string) =>
            value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
        const compactTopic = compact(topic)
        return compactTopic.length >= 2 && compact(text).includes(compactTopic)
    }
    const textWords = new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
    return topicWords.filter((word) => textWords.has(word)).length >= Math.min(2, topicWords.length)
}

function sameCompactText(left: string, right: string) {
    const compact = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase()
    return compact(left) === compact(right)
}

function findSemanticBlockRoot(
    element: HTMLElement,
    cache: WeakMap<HTMLElement, HTMLElement>,
) {
    const cached = cache.get(element)
    if (cached) return cached
    const semantic = element.closest<HTMLElement>(
        'p, li, blockquote, figcaption, caption, th, td, dt, dd, h1, h2, h3, h4, h5, h6, label, button, [role="heading"], [role="listitem"]',
    )
    if (semantic) {
        cache.set(element, semantic)
        return semantic
    }

    let current: HTMLElement | null = element
    while (current && current !== document.body) {
        const display = getComputedStyle(current).display
        if (
            display === 'block' ||
            display === 'list-item' ||
            display === 'table-cell'
        ) {
            cache.set(element, current)
            return current
        }
        current = current.parentElement
    }
    cache.set(element, element)
    return element
}

function getPageBlockPriority(element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    if (rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth) {
        return 0
    }
    const buffer = window.innerHeight * 2
    if (rect.bottom > -buffer && rect.top < window.innerHeight + buffer) return 1
    return 2
}

function buildTranslatableBlockHtml(bindings: PageTextBinding[]) {
    if (bindings.length === 1) return `<div>${escapeHtml(bindings[0].original)}</div>`
    const segments = bindings
        .map(
            (binding) =>
                `<span id=${binding.segmentId}>${escapeHtml(binding.original)}</span>`,
        )
        .join('')
    return `<div>${segments}</div>`
}

function applyTranslatedPageBlock(
    block: PageBlock,
    translatedHtml: string,
    displayMode: DisplayMode,
) {
    const fragments = extractTranslatedBlockFragments(translatedHtml, block.bindings)
    if (!fragments) return false
    let applied = false
    for (const binding of block.bindings) {
        const translatedText = fragments.get(binding.segmentId)
        if (translatedText === undefined || !binding.node.isConnected) continue
        if (!originalTexts.has(binding.node)) originalTexts.set(binding.node, binding.original)
        translatedTexts.set(binding.node, translatedText)
        binding.node.nodeValue = renderText(binding.original, translatedText, displayMode)
        applied = true
    }
    return applied
}

function scheduleVisiblePageQualityRefinement() {
    if (queuedQualityBlocks.length === 0) return
    if (!pageTranslationSettings || pageQualityRefinementTimer !== null) return
    pageQualityRefinementTimer = window.setTimeout(() => {
        pageQualityRefinementTimer = null
        void refineVisiblePageQuality()
    }, 320)
}

async function refineVisiblePageQuality() {
    if (!pageTranslationSettings) return
    if (translating || pageQualityRefinementBusy) {
        scheduleVisiblePageQualityRefinement()
        return
    }
    const credentials = await chrome.storage.local.get({
        translationStrategy: 'hybrid' as TranslationStrategy,
        apiKey: '',
        microsoftTranslatorKey: '',
    })
    if (
        credentials.translationStrategy !== 'hybrid' ||
        !credentials.apiKey.trim() ||
        !credentials.microsoftTranslatorKey.trim()
    ) return

    const settings = pageTranslationSettings
    const visibleDraftBlocks = queuedQualityBlocks
        .splice(0, 24)
        .filter((block) =>
            block.bindings.some(
                (binding) =>
                    binding.node.isConnected &&
                    translatedTexts.has(binding.node) &&
                    !qualityRefinedTexts.has(binding.node),
            ),
        )
    if (visibleDraftBlocks.length === 0) return

    pageQualityRefinementBusy = true
    const usage = emptyUsage()
    const providers = emptyProviderBreakdown()
    try {
        const batches = createPageBatches(visibleDraftBlocks, 'hybrid')
        await runConcurrentPageBatches(batches, 2, async (batch) => {
            const translationMode = batch[0]?.translationMode ?? 'page'
            const response = (await chrome.runtime.sendMessage({
                type: 'TRANSLATE_BATCH',
                items: batch.map(({id, original, context}) => ({id, text: original, context})),
                sourceLanguage: settings.sourceLanguage,
                targetLanguage: settings.targetLanguage,
                translationMode,
                translationStage: 'final',
                textType: 'html',
                reuseMicrosoftCache: true,
                context: buildGlobalPageContext(),
                forceRefresh: false,
            })) as BatchResponse
            if (!response.ok || !response.translations) return
            addUsage(usage, response.usage)
            addProviderBreakdown(providers, response.providers)
            const byId = new Map(response.translations.map((item) => [item.id, item.text]))
            for (const block of batch) {
                const translatedHtml = byId.get(block.id)
                if (!translatedHtml) continue
                if (applyTranslatedPageBlock(block, translatedHtml, settings.displayMode)) {
                    block.bindings.forEach((binding) => qualityRefinedTexts.add(binding.node))
                }
            }
        })

        const stored = await chrome.storage.local.get({lastTranslationUsage: null})
        const previous = stored.lastTranslationUsage as {
            usage?: UsageBreakdown
            providers?: ProviderBreakdown
        } | null
        const totalUsage = {...emptyUsage(), ...previous?.usage}
        const totalProviders = {...emptyProviderBreakdown(), ...previous?.providers}
        addUsage(totalUsage, usage)
        addProviderBreakdown(totalProviders, providers)
        await saveLastTranslationUsage(totalUsage, totalProviders)
        void chrome.runtime.sendMessage({
            type: 'TRANSLATION_QUALITY_REFINED',
            usage: totalUsage,
            providers: totalProviders,
        })
    } finally {
        pageQualityRefinementBusy = false
        if (queuedQualityBlocks.length > 0) scheduleVisiblePageQualityRefinement()
    }
}

function observePageBlockForQuality(block: PageBlock) {
    const element = block.bindings[0]?.node.parentElement ?? block.root
    const blocks = pendingQualityBlocks.get(element) ?? []
    if (!blocks.includes(block)) blocks.push(block)
    pendingQualityBlocks.set(element, blocks)
    if (!pageQualityObserver) {
        pageQualityObserver = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue
                    const target = entry.target as HTMLElement
                    const visibleBlocks = pendingQualityBlocks.get(target)
                    if (!visibleBlocks) continue
                    queuedQualityBlocks.push(...visibleBlocks)
                    pendingQualityBlocks.delete(target)
                    pageQualityObserver?.unobserve(target)
                }
                scheduleVisiblePageQualityRefinement()
            },
            {rootMargin: '160px 0px', threshold: 0},
        )
    }
    pageQualityObserver.observe(element)
}

function resetPageQualityRefinement() {
    qualityRefinedTexts = new WeakSet<Text>()
    pageQualityObserver?.disconnect()
    pageQualityObserver = null
    pendingQualityBlocks.clear()
    queuedQualityBlocks.length = 0
    if (pageQualityRefinementTimer !== null) {
        window.clearTimeout(pageQualityRefinementTimer)
        pageQualityRefinementTimer = null
    }
}

function escapeHtml(value: string) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function extractTranslatedBlockFragments(html: string, bindings: PageTextBinding[]) {
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    const fragments = new Map<string, string>()
    const segmentIds = new Set(bindings.map((binding) => binding.segmentId))
    const translatedSegments = Array.from(parsed.body.querySelectorAll<HTMLElement>('span')).filter(
        (element) => segmentIds.has(element.id),
    )
    if (translatedSegments.length !== bindings.length) {
        if (bindings.length === 1) {
            fragments.set(bindings[0].segmentId, parsed.body.textContent ?? '')
            return fragments
        }
        return null
    }
    for (let index = 0; index < bindings.length; index += 1) {
        fragments.set(bindings[index].segmentId, translatedSegments[index].textContent ?? '')
    }
    return fragments
}

function createPageBatches(blocks: PageBlock[], strategy: TranslationStrategy) {
    const batches: PageBlock[][] = []
    let batch: PageBlock[] = []
    let chars = 0
    let batchPriority = blocks[0]?.priority ?? 2
    let batchTranslationMode = blocks[0]?.translationMode ?? 'page'
    const providerLimits =
        strategy === 'microsoft'
            ? {maxItems: 160, maxChars: 16_000}
            : strategy === 'deepseek'
                ? {maxItems: 40, maxChars: 6_000}
                : {maxItems: 80, maxChars: 10_000}

    for (const block of blocks) {
        if (
            batch.length > 0 &&
            (block.priority !== batchPriority || block.translationMode !== batchTranslationMode)
        ) {
            batches.push(batch)
            batch = []
            chars = 0
            batchPriority = block.priority
            batchTranslationMode = block.translationMode
        }
        const foreground = block.priority === 0 && batches.length < 3
        const maxItems = foreground ? 8 : providerLimits.maxItems
        const maxChars = foreground ? 1_600 : providerLimits.maxChars
        const length = block.original.length
        if (batch.length > 0 && (batch.length >= maxItems || chars + length > maxChars)) {
            batches.push(batch)
            batch = []
            chars = 0
        }
        batch.push(block)
        chars += length
    }
    if (batch.length > 0) batches.push(batch)
    return batches
}

async function runConcurrentPageBatches(
    batches: PageBlock[][],
    configuredWorkers: number,
    processBatch: (batch: PageBlock[]) => Promise<void>,
) {
    let cursor = 0
    const workerCount = Math.min(configuredWorkers, batches.length)
    await Promise.all(
        Array.from({length: workerCount}, async () => {
            while (cursor < batches.length) {
                const index = cursor
                cursor += 1
                await processBatch(batches[index])
            }
        }),
    )
}

export function isTranslatableText(value: string) {
    const compact = value.trim()
    if (compact.length < 2) return false
    return /[\p{L}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(compact)
}

export function shouldSkipElement(element: HTMLElement) {
    if (element.closest('[data-deepseek-translator-ignore]')) return true
    if (element.closest('.html5-video-player, video, audio')) return true
    if (element.closest('script, style, noscript, code, pre, textarea, input, select, option, svg, canvas')) {
        return true
    }
    if (element.isContentEditable || element.closest('[contenteditable="true"]')) return true
    const style = getComputedStyle(element)
    return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'
}

export function prioritizeVisibleNodes(nodes: PageNode[]) {
    return [...nodes].sort((left, right) => {
        const leftVisible = isNodeInViewport(left.node)
        const rightVisible = isNodeInViewport(right.node)
        if (leftVisible !== rightVisible) return leftVisible ? -1 : 1
        return left.id - right.id
    })
}

function isNodeInViewport(node: Text) {
    const element = node.parentElement
    if (!element) return false
    const rect = element.getBoundingClientRect()
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth
}

export function createProgressiveBatches(nodes: PageNode[]) {
    const batches: PageNode[][] = []
    let batch: PageNode[] = []
    let chars = 0

    for (const node of nodes) {
        const length = node.original.length
        const firstScreenBatch = batches.length < 2
        const maxItems = firstScreenBatch ? 8 : 18
        const maxChars = firstScreenBatch ? 1_200 : 2_800
        if (batch.length > 0 && (batch.length >= maxItems || chars + length > maxChars)) {
            batches.push(batch)
            batch = []
            chars = 0
        }
        batch.push(node)
        chars += length
    }
    if (batch.length > 0) batches.push(batch)
    return batches
}

export function renderText(original: string, translated: string, displayMode: DisplayMode) {
    const leading = original.match(/^\s*/)?.[0] ?? ''
    const trailing = original.match(/\s*$/)?.[0] ?? ''
    const source = original.trim()
    const target = translated.trim()

    if (displayMode === 'original') return original
    if (displayMode === 'bilingual') return `${leading}${source} ｜ ${target}${trailing}`
    return `${leading}${target}${trailing}`
}

function applyDisplayModeToPage(displayMode: DisplayMode) {
    let changed = 0
    for (const [node, translated] of translatedTexts) {
        const original = originalTexts.get(node)
        if (!original || !node.isConnected) continue
        node.nodeValue = renderText(original, translated, displayMode)
        changed += 1
    }
    return changed
}

export function normalizeDisplayMode(value: unknown): DisplayMode {
    if (value === 'bilingual' || value === 'original' || value === 'translated') return value
    return 'translated'
}

export function hasConfiguredTranslationProvider(strategy: string, deepSeekKey: string, microsoftKey: string) {
    if (strategy === 'deepseek') return Boolean(deepSeekKey)
    if (strategy === 'microsoft') return Boolean(microsoftKey)
    return Boolean(deepSeekKey || microsoftKey)
}

export function restorePage() {
    let restored = 0
    for (const [node, original] of originalTexts) {
        if (!node.isConnected) continue
        node.nodeValue = original
        restored += 1
    }
    originalTexts.clear()
    translatedTexts.clear()
    skippedPageNodes = new WeakMap<Text, string>()
    resetPageQualityRefinement()
    return restored
}

export function isPageTranslating() {
    return translating
}

export function setPageTranslating(value: boolean) {
    translating = value
}

export function hasActivePageTranslation() {
    return pageTranslationSettings !== null
}

export function changePageDisplayMode(displayMode: DisplayMode) {
    if (pageTranslationSettings) pageTranslationSettings.displayMode = displayMode
    return applyDisplayModeToPage(displayMode)
}
