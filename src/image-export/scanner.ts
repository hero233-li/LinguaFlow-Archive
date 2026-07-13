import { deduplicateScannedImageCandidates } from './scanner-deduplicate.ts'
import { resolveOriginalImage } from './original-image-resolver.ts'
import { isTiebaContentImageElement, isTiebaPageUrl } from './sites/tieba.ts'
import { getPrimaryLongPageScrollTarget } from '../content/long-page.ts'
import type {
    ImageElementSnapshot,
    ImageScanProgress,
    ImageScanResult,
    ImageSourceKind,
    PageImageCandidate,
} from './types.ts'

type ScanOptions = {
    signal: AbortSignal
    deadline: number
    onProgress?: (progress: ImageScanProgress) => void
}

const excludedImageSelector = [
    '[class*="avatar" i]',
    '[class*="portrait" i]',
    '[class*="emoji" i]',
    '[class*="emoticon" i]',
    '[class*="icon" i]',
    '[class*="badge" i]',
    '[class*="logo" i]',
    '[class*="toolbar" i]',
    '[class*="editor" i]',
    '[class*="composer" i]',
    'nav',
    'button',
    'textarea',
].join(',')

export async function scanPageImages(options: ScanOptions): Promise<ImageScanResult> {
    const startedAt = Date.now()
    const pageUrl = location.href
    const originalWindowX = window.scrollX
    const originalWindowY = window.scrollY
    const target = getPrimaryLongPageScrollTarget()
    const originalScrollTop = target.scrollTop
    const collected: PageImageCandidate[] = []
    const seenElements = new WeakSet<Element>()
    let scannedImageElements = 0
    let filteredImageElements = 0
    let step = 0
    let completedFully = false
    let stableBottomPasses = 0
    let previousUniqueCount = 0

    console.info('[Image Export] scan start', {
        pageUrl,
        deadline: options.deadline,
        scrollHeight: target.scrollHeight,
        viewportHeight: target.clientHeight || window.innerHeight,
    })

    const collectStep = () => {
        const result = collectImageCandidates(document, pageUrl)
        result.elements.forEach((element) => {
            if (seenElements.has(element)) return
            seenElements.add(element)
            scannedImageElements += 1
        })
        filteredImageElements += result.filteredElements.filter((element) => {
            if (seenElements.has(element)) return false
            seenElements.add(element)
            scannedImageElements += 1
            return true
        }).length
        collected.push(...result.candidates)
        const unique = deduplicateScannedImageCandidates(collected).candidates
        collected.length = 0
        collected.push(...unique)
        return unique.length
    }

    try {
        target.scrollTop = 0
        await waitForScanDelay(180)
        previousUniqueCount = collectStep()

        while (!options.signal.aborted && Date.now() < options.deadline && step < 160) {
            const viewport = Math.max(320, target.clientHeight || window.innerHeight)
            const maximum = Math.max(0, target.scrollHeight - viewport)
            const current = target.scrollTop
            const atBottom = current >= maximum - 12

            if (!atBottom) {
                target.scrollTop = Math.min(maximum, current + Math.max(280, viewport * 0.72))
                stableBottomPasses = 0
                await waitForScanDelay(220)
            } else {
                await waitForScanDelay(360)
            }

            step += 1
            const uniqueCount = collectStep()
            const nextMaximum = Math.max(
                0,
                target.scrollHeight - Math.max(320, target.clientHeight || viewport),
            )
            const grew = nextMaximum > maximum + 24
            const unchanged = uniqueCount === previousUniqueCount
            previousUniqueCount = uniqueCount
            stableBottomPasses = atBottom && !grew && unchanged ? stableBottomPasses + 1 : 0
            if (grew && atBottom) target.scrollTop = Math.min(nextMaximum, target.scrollTop + viewport * 0.72)

            const progress: ImageScanProgress = {
                phase: 'scanning',
                step,
                discoveredCount: uniqueCount,
                filteredCount: filteredImageElements,
                scrollTop: target.scrollTop,
                scrollHeight: target.scrollHeight,
            }
            options.onProgress?.(progress)
            console.debug('[Image Export] scan step', progress)

            const tiebaComplete = !isTiebaPageUrl(pageUrl) || isTiebaEndMarkerVisible()
            if (stableBottomPasses >= 3 && tiebaComplete) {
                completedFully = true
                break
            }
        }
    } finally {
        target.scrollTop = originalScrollTop
        window.scrollTo({left: originalWindowX, top: originalWindowY, behavior: 'instant'})
    }

    const {candidates, duplicateCount} = deduplicateScannedImageCandidates(collected)
    const result: ImageScanResult = {
        pageTitle: document.title,
        pageUrl,
        candidates,
        scannedImageElements,
        filteredImageElements,
        completedFully,
        elapsedMs: Date.now() - startedAt,
    }
    console.info('[Image Export] scan complete', {
        ...result,
        candidates: result.candidates.map(({id, originalUrl, sourcePath, resolutionEvidence}) => ({
            id,
            originalUrl: redactImageUrl(originalUrl),
            sourcePath,
            resolutionEvidence,
        })),
        duplicateCount,
        aborted: options.signal.aborted,
        timedOut: Date.now() >= options.deadline,
    })
    return result
}

export function collectImageCandidates(root: ParentNode, pageUrl: string) {
    const candidates: PageImageCandidate[] = []
    const elements: HTMLImageElement[] = []
    const filteredElements: HTMLImageElement[] = []
    root.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        const sourceKind = classifyImageElement(image, pageUrl)
        if (sourceKind !== 'content') {
            filteredElements.push(image)
            return
        }
        const snapshot = snapshotImageElement(image, pageUrl, sourceKind)
        const resolved = resolveOriginalImage(snapshot)
        if (!resolved) {
            filteredElements.push(image)
            return
        }
        elements.push(image)
        const id = createStableImageId(resolved.originalUrl)
        const candidate: PageImageCandidate = {
            id,
            previewUrl: snapshot.currentSrc || snapshot.src || resolved.originalUrl,
            originalUrl: resolved.originalUrl,
            fallbackUrls: resolved.fallbackUrls,
            sourceUrl: snapshot.currentSrc || snapshot.src,
            alt: snapshot.alt,
            renderedWidth: snapshot.renderedWidth,
            renderedHeight: snapshot.renderedHeight,
            naturalWidth: snapshot.naturalWidth,
            naturalHeight: snapshot.naturalHeight,
            sourcePath: snapshot.sourcePath,
            sourceKind,
            floorNumber: snapshot.floorNumber,
            resolutionEvidence: resolved.evidence,
            selectedByDefault: true,
        }
        candidates.push(candidate)
        console.debug('[Image Export] candidate selected', {
            id,
            previewUrl: redactImageUrl(candidate.previewUrl),
            originalUrl: redactImageUrl(candidate.originalUrl),
            sourcePath: candidate.sourcePath,
            evidence: candidate.resolutionEvidence,
        })
    })
    return {candidates: deduplicateScannedImageCandidates(candidates).candidates, elements, filteredElements}
}

export function classifyImageElement(image: HTMLImageElement, pageUrl: string): ImageSourceKind {
    const tiebaContent = isTiebaContentImageElement(image, pageUrl)
    if (tiebaContent === false) return inferExcludedKind(image)
    if (tiebaContent === true) return 'content'
    if (image.closest(excludedImageSelector)) return inferExcludedKind(image)
    const descriptor = `${image.className} ${image.id} ${image.alt}`.toLowerCase()
    if (/avatar|portrait|profile|userpic|head/.test(descriptor)) return 'avatar'
    if (/emoji|emote|emoticon|sticker/.test(descriptor)) return 'emoji'
    if (/icon|logo|badge|sprite/.test(descriptor)) return 'icon'
    const rect = image.getBoundingClientRect?.()
    const width = Math.max(image.naturalWidth || 0, rect?.width || 0, Number(image.getAttribute('width')) || 0)
    const height = Math.max(image.naturalHeight || 0, rect?.height || 0, Number(image.getAttribute('height')) || 0)
    if (width > 0 && height > 0 && (width < 96 || height < 72)) return 'icon'
    if (!image.closest('article, main, [role="main"], [class*="content" i], [class*="post" i]')) {
        return 'unknown'
    }
    return 'content'
}

export function snapshotImageElement(
    image: HTMLImageElement,
    pageUrl: string,
    sourceKind: ImageSourceKind,
): ImageElementSnapshot {
    const rect = image.getBoundingClientRect?.()
    const attributes = ['data-original', 'data-full', 'data-full-src', 'data-raw', 'data-src', 'data-url', 'data-lazy-src', 'data-lazy']
        .reduce<Record<string, string>>((values, name) => {
            const value = image.getAttribute(name)
            if (value) values[name] = value
            return values
        }, {})
    const floorRoot = image.closest<HTMLElement>(
        '[data-floor], [data-floor-number], .pb-comment-item, [class*="floor" i], .l_post',
    )
    return {
        pageUrl,
        src: image.getAttribute('src') ?? '',
        currentSrc: image.currentSrc || '',
        srcset: image.getAttribute('srcset') ?? '',
        anchorHref: image.closest<HTMLAnchorElement>('a[href]')?.getAttribute('href') ?? '',
        attributes,
        alt: image.alt ?? '',
        renderedWidth: rect?.width || Number(image.getAttribute('width')) || 0,
        renderedHeight: rect?.height || Number(image.getAttribute('height')) || 0,
        naturalWidth: image.naturalWidth || 0,
        naturalHeight: image.naturalHeight || 0,
        sourcePath: getElementPath(image),
        sourceKind,
        floorNumber: floorRoot ? extractFloorNumber(floorRoot) : undefined,
    }
}

function inferExcludedKind(image: HTMLImageElement): ImageSourceKind {
    const descriptor = `${image.className} ${image.id} ${image.alt}`.toLowerCase()
    if (/emoji|emote|emoticon|sticker/.test(descriptor)) return 'emoji'
    if (/avatar|portrait|profile|userpic|head|author/.test(descriptor)) return 'avatar'
    return 'icon'
}

function isTiebaEndMarkerVisible() {
    return Array.from(document.querySelectorAll<HTMLElement>('body *')).some((element) => {
        if (element.children.length > 3) return false
        const text = (element.textContent ?? '').replace(/\s+/g, '')
        return text === '已加载全部评论'
    })
}

function extractFloorNumber(element: HTMLElement) {
    const direct = element.getAttribute('data-floor') || element.getAttribute('data-floor-number')
    const match = `${direct ?? ''} ${element.textContent ?? ''}`.match(/(?:第\s*)?(\d+)\s*楼/)
    return match ? Number(match[1]) : undefined
}

function getElementPath(element: Element) {
    const parts: string[] = []
    let current: Element | null = element
    while (current && parts.length < 8) {
        let part = current.tagName.toLowerCase()
        if (current.id) part += `#${current.id}`
        else if (current.classList.length > 0) part += `.${Array.from(current.classList).slice(0, 2).join('.')}`
        parts.unshift(part)
        current = current.parentElement
    }
    return parts.join('>')
}

function createStableImageId(value: string) {
    let hash = 2166136261
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index)
        hash = Math.imul(hash, 16777619)
    }
    return `image-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function waitForScanDelay(delay: number) {
    return new Promise<void>((resolve) => window.setTimeout(resolve, delay))
}

function redactImageUrl(value: string) {
    try {
        const url = new URL(value)
        url.search = ''
        url.hash = ''
        return url.href
    } catch {
        return value.slice(0, 160)
    }
}
