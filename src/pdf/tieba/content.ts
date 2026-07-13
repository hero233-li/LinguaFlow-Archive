import type { TiebaContentBlock } from '../types'
import {
    appendPrintText,
    findTiebaAuthorMetadataRoots,
    findTiebaLocationNode,
    findTiebaPrintAuthor,
    findTiebaPrintAuthorNode,
    findTiebaPrintAvatar,
    findTiebaPrintTime,
    findTiebaTimeNode,
    getTiebaFieldText,
    getTiebaNodeText,
} from './author'
import { getTiebaDomPath, getTiebaSourceId, isTiebaPrintUiText, normalizeTiebaKeyText } from './utils'

const tiebaContentControlSelector = [
    'button', 'input', 'textarea', 'select', 'form', 'svg', 'canvas',
    '[role="button"]', '[contenteditable="true"]', '[aria-hidden="true"]', '[hidden]',
    '[class*="toolbar" i]', '[class*="operation" i]', '[class*="action" i]',
    '[class*="like" i]', '[class*="vote" i]', '[class*="share" i]',
    '[class*="collect" i]', '[class*="favorite" i]', '[class*="follow" i]',
    '[class*="menu" i]', '[class*="editor" i]', '[class*="input" i]',
].join(',')
export function getTiebaPrintableImageUrl(
    image: HTMLImageElement,
) {
    const anchor =
        image.closest<
            HTMLAnchorElement
        >(
            'a[href]',
        )

    const candidates = [
        image.getAttribute(
            'data-original',
        ),

        image.getAttribute(
            'data-src',
        ),

        image.getAttribute(
            'data-url',
        ),

        image.getAttribute(
            'data-lazy-src',
        ),

        image.currentSrc,

        image.getAttribute(
            'src',
        ),

        anchor?.getAttribute(
            'href',
        ),
    ]

    for (
        const candidate
        of candidates
        ) {
        if (!candidate) {
            continue
        }

        let url = ''

        try {
            url =
                new URL(
                    candidate,
                    location.href,
                ).href
        } catch {
            url =
                candidate.trim()
        }

        if (
            !url ||
            /^(?:javascript:|about:blank)/i
                .test(url)
        ) {
            continue
        }

        /*
         * 优先接受明显的图片地址。
         */
        if (
            /\.(?:png|jpe?g|gif|webp|bmp|avif)(?:[?#]|$)/i
                .test(url) ||
            /^data:image\//i
                .test(url) ||
            /^blob:/i
                .test(url)
        ) {
            return url
        }
    }

    return ''
}
export function createTiebaPrintContent(
    source: HTMLElement,
    excluded: Set<string>,
    avatar: HTMLImageElement | null,
    excludedRoots: Set<HTMLElement>,
    imageSourceType: 'post-content-image' | 'floor-content-image' | 'reply-content-image',
    floorNumber: number,
    replyId = '',
) {
    const content = document.createElement('div')
    const items: Array<{ node: Node; element: HTMLElement }> = []
    const blocks = extractTiebaContentBlocks(source, excluded, excludedRoots)
    blocks.forEach((block) => {
        const paragraph = document.createElement(block.type === 'blockquote' ? 'blockquote' : 'p')
        paragraph.textContent = block.text
        paragraph.dataset.pdfContentBlockType = block.type
        paragraph.dataset.pdfSourcePath = block.sourcePath
        if (block.type === 'list-item') paragraph.classList.add('print-content-list-item')
        if (block.preserveWhitespace) paragraph.classList.add('print-content-pre-line')
        items.push({node: block.sourceNode, element: paragraph})
    })
    source.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        const imageUrl =
            getTiebaPrintableImageUrl(
                image,
            )

        if (
            image === avatar ||
            !imageUrl ||
            image.closest(
                tiebaContentControlSelector,
            ) ||
            isInsideTiebaExcludedRoot(
                image,
                excludedRoots,
            )
        ) {
            return
        }
        const rect = image.getBoundingClientRect()
        /*
 * 不使用 naturalWidth || rect.width。
 *
 * 懒加载占位图可能只有 1×1，
 * 但实际渲染尺寸已经很大。
 */
        const width =
            Math.max(
                image.naturalWidth ||
                0,

                rect.width ||
                0,
            )

        const height =
            Math.max(
                image.naturalHeight ||
                0,

                rect.height ||
                0,
            )
        if (width < 100 || height < 70) return
        const printable = document.createElement('img')
        printable.className = 'print-content-image'
        printable.src = imageUrl
        printable.alt = image.alt
        printable.dataset.pdfImageType = imageSourceType
        printable.dataset.pdfFloor = String(floorNumber)
        printable.dataset.pdfReplyId = replyId
        printable.dataset.pdfOriginalSrc = image.src
        printable.dataset.pdfCurrentSrc = image.currentSrc
        printable.dataset.pdfSourcePath = getTiebaDomPath(image)
        items.push({node: image, element: printable})
    })
    items.sort((left, right) => {
        if (left.node === right.node) return 0
        return left.node.compareDocumentPosition(right.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    })
    items.forEach(({element}) => content.appendChild(element))
    return content
}

export function extractTiebaContentBlocks(
    source: HTMLElement,
    excludedTexts: Set<string>,
    excludedRoots: Set<HTMLElement>,
) {
    const blocks: Array<TiebaContentBlock & { sourceNode: Node }> = []
    const sourceHasImage =
        Boolean(
            source.querySelector(
                'img',
            ),
        )

    const standaloneImageUrlPattern =
        /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|bmp|avif)(?:[?#]\S*)?$/i
    const blockTags = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE'])
    const isVisualBlock = (
        element: HTMLElement,
    ) => {
        if (
            blockTags.has(
                element.tagName,
            )
        ) {
            return true
        }

        const display =
            getComputedStyle(
                element,
            ).display

        return (
            display === 'block' ||
            display === 'list-item' ||
            display === 'flow-root'
        )
    }
    const isExcluded = (element: HTMLElement) => Boolean(
        element.closest(tiebaContentControlSelector) || isInsideTiebaExcludedRoot(element, excludedRoots),
    )
    /*
 * 保留任意深度的视觉块换行。
 *
 * 以前只识别直接子级块元素，
 * 如果 DIV / display:block
 * 藏在 SPAN 等内联容器内部，
 * 仍然会被直接 join('')。
 */
    const collectVisualText = (
        node: Node,
        isRoot = false,
    ): string => {
        if (
            node.nodeType ===
            Node.TEXT_NODE
        ) {
            return (
                node.nodeValue ??
                ''
            )
        }

        if (
            !(
                node instanceof
                HTMLElement
            ) ||
            isExcluded(node)
        ) {
            return ''
        }

        if (
            node.tagName ===
            'BR'
        ) {
            return '\n'
        }

        const childText =
            Array
                .from(
                    node.childNodes,
                )
                .map(
                    (
                        child,
                    ) =>
                        collectVisualText(
                            child,
                            false,
                        ),
                )
                .join('')

        /*
         * 当前节点是视觉块时，
         * 即使它隐藏在内联节点内部，
         * 两侧仍插入换行。
         */
        if (
            !isRoot &&
            isVisualBlock(node)
        ) {
            return (
                `\n${childText}\n`
            )
        }

        return childText
    }
    const normalizeLine = (text: string, preserveWhitespace: boolean) => preserveWhitespace
        ? text.replace(/\r/g, '').trim()
        : text.replace(/[\t\f\v ]+/g, ' ').trim()
    const pushText = (element: HTMLElement, rawText: string, forcedType?: TiebaContentBlock['type']) => {
        const whiteSpace = getComputedStyle(element).whiteSpace
        const preserveWhitespace = element.tagName === 'PRE' || /^(?:pre|pre-wrap|break-spaces)$/.test(whiteSpace)
        const lines = rawText.replace(/\r/g, '').split(/\n+/)
            .map((line) => normalizeLine(line, preserveWhitespace))
            .filter(Boolean)
        lines.forEach((text, index) => {
            const normalized =
                text
                    .replace(
                        /\s+/g,
                        ' ',
                    )
                    .trim()

            if (
                !normalized ||
                excludedTexts.has(
                    normalized,
                ) ||
                isTiebaPrintUiText(
                    normalized,
                )
            ) {
                return
            }

            /*
             * 当前正文已经包含图片时，
             * 不再把图片备用地址打印成正文。
             */
            if (
                sourceHasImage &&
                standaloneImageUrlPattern
                    .test(
                        normalized,
                    )
            ) {
                return
            }
            const inferredType: TiebaContentBlock['type'] = forcedType ??
                (element.tagName === 'LI' || /^\s*\d+[.、]/.test(text) ? 'list-item' :
                    element.tagName === 'BLOCKQUOTE' ? 'blockquote' : index > 0 ? 'line' : 'paragraph')
            blocks.push({
                type: inferredType,
                text,
                sourcePath: getTiebaDomPath(element),
                preserveWhitespace: preserveWhitespace || lines.length > 1,
                sourceNode: element,
            })
        })
    }
    const walkContainer = (element: HTMLElement) => {
        if (isExcluded(element)) return
        let inlineNodes: Node[] = []
        const flushInline = () => {
            if (
                inlineNodes.length ===
                0
            ) {
                return
            }

            pushText(
                element,

                inlineNodes
                    .map(
                        (
                            node,
                        ) =>
                            collectVisualText(
                                node,
                                false,
                            ),
                    )
                    .join(''),
            )

            inlineNodes = []
        }
        for (const child of Array.from(element.childNodes)) {
            if (child instanceof HTMLElement && child.tagName === 'BR') {
                inlineNodes.push(child)
                continue
            }
            if (
                child instanceof HTMLElement &&
                isVisualBlock(child)
            ) {
                flushInline()
                processBlock(child)
                continue
            }
            inlineNodes.push(child)
        }
        flushInline()
    }
    const processBlock = (element: HTMLElement) => {
        if (isExcluded(element)) return
        const nestedBlocks =
            Array.from(
                element.children,
            ).filter(
                (child) =>
                    child instanceof
                    HTMLElement &&
                    isVisualBlock(child) &&
                    !isExcluded(child),
            ) as HTMLElement[]
        if (nestedBlocks.length > 0 && !['P', 'LI', 'BLOCKQUOTE', 'PRE'].includes(element.tagName)) {
            walkContainer(element)
            return
        }
        const type: TiebaContentBlock['type'] = element.tagName === 'LI' ? 'list-item' :
            element.tagName === 'BLOCKQUOTE' ? 'blockquote' : 'paragraph'
        pushText(
            element,

            collectVisualText(
                element,
                true,
            ),

            type,
        )
    }

    walkContainer(source)
    return blocks
}

export function isInsideTiebaExcludedRoot(element: Element, roots: Set<HTMLElement>) {
    for (const root of roots) if (root === element || root.contains(element)) return true
    return false
}

export function findTiebaReplyElements(
    source: HTMLElement,
    floorAuthorSource: HTMLElement | null,
    floorAvatar: HTMLImageElement | null,
) {
    const container = findTiebaNestedReplyContainer(source, floorAuthorSource, floorAvatar)
    const searchRoot = container ?? source
    const explicitSelector = [
        '[data-reply-id]', '[data-comment-id]', '[data-lzl-id]',
        '[class*="reply-item" i]', '[class*="comment-item" i]', '[class*="lzl-item" i]',
    ].join(',')
    let candidates = Array.from(searchRoot.querySelectorAll<HTMLElement>(explicitSelector))
    if (container && candidates.length === 0) {
        candidates = Array.from(container.querySelectorAll<HTMLElement>(':scope > *, :scope > * > *'))
    }
    candidates = candidates
        .filter((element) => {
            if ((floorAuthorSource && element.contains(floorAuthorSource)) || (floorAvatar && element.contains(floorAvatar))) {
                return false
            }
            const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            const className = element.className?.toString() ?? ''
            const hasIdentity = Boolean(
                element.dataset.replyId || element.dataset.commentId || element.dataset.lzlId ||
                element.querySelector('img, [class*="author" i], [class*="username" i], [class*="user-name" i]'),
            )
            return text.length >= 2 && text.length <= 8_000 && hasIdentity &&
                !element.matches('button, [role="button"], form') &&
                !/toolbar|action|operation|button|input|editor|count/i.test(className)
        })
    const unique: HTMLElement[] = []
    const keys = new Set<string>()
    for (const element of candidates) {
        if (candidates.some((other) => other !== element && element.contains(other) &&
            (other.dataset.replyId || other.dataset.commentId || other.dataset.lzlId))) continue
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
        const id = getTiebaSourceId(element, 'reply')
        const key = id || `${findTiebaPrintAuthor(element, '', '')}|${normalizeTiebaKeyText(text)}`
        if (!key || keys.has(key)) continue
        keys.add(key)
        unique.push(element)
    }
    return unique
}

export function findTiebaNestedReplyContainer(
    source: HTMLElement,
    floorAuthorSource: HTMLElement | null,
    floorAvatar: HTMLImageElement | null,
) {
    const selector = [
        '[data-reply-list]', '[data-comment-list]', '[data-lzl-list]',
        '[class*="reply-list" i]', '[class*="comment-list" i]', '[class*="lzl-list" i]',
        '[class*="sub-reply" i]', '[class*="sub-comment" i]', '[class*="nested-reply" i]',
    ].join(',')
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
            if ((floorAuthorSource && element.contains(floorAuthorSource)) || (floorAvatar && element.contains(floorAvatar))) {
                return false
            }
            const textLength = (element.textContent ?? '').replace(/\s+/g, '').length
            return textLength >= 2 && textLength <= 40_000 &&
                !element.matches('button, [role="button"], form')
        })
        .map((element) => ({
            element,
            explicitItems: element.querySelectorAll(
                '[data-reply-id], [data-comment-id], [data-lzl-id], [class*="reply-item" i], [class*="comment-item" i], [class*="lzl-item" i]',
            ).length,
            authorSignals: element.querySelectorAll(
                '[class*="author" i], [class*="username" i], [class*="user-name" i], img',
            ).length,
        }))
        .filter(({explicitItems, authorSignals}) => explicitItems > 0 || authorSignals > 0)
        .sort((left, right) =>
            right.explicitItems * 1_000 + right.authorSignals - left.explicitItems * 1_000 - left.authorSignals,
        )
    return candidates[0]?.element ?? null
}
/**
 * 贴吧实际页面可能使用动态 class，
 * 无法只依赖 reply-list / comment-list 等类名。
 *
 * 已经识别出回复节点时，
 * 通过所有回复节点的最近公共祖先，
 * 反推出完整楼中楼区域。
 */
export function findTiebaReplyRegionRoot(
    floorRoot: HTMLElement,
    replyElements: HTMLElement[],
    floorAuthorSource: HTMLElement | null,
    floorAvatar: HTMLImageElement | null,
) {
    const validReplies =
        replyElements.filter(
            (element) =>
                floorRoot.contains(element),
        )

    if (
        validReplies.length === 0
    ) {
        return null
    }

    /*
     * 从第一条回复的父节点向上寻找，
     * 直到能够包含全部回复。
     */
    let common:
        HTMLElement | null =
        validReplies[0]
            .parentElement

    while (
        common &&
        common !== floorRoot &&
        !validReplies.every(
            (reply) =>
                common!.contains(reply),
        )
        ) {
        common =
            common.parentElement
    }

    /*
     * 如果共同祖先已经扩大到整个楼层，
     * 不能把整个楼层当回复区排除。
     */
    if (
        !common ||
        common === floorRoot
    ) {
        return null
    }

    /*
     * 回复区域不应该包含楼层作者。
     */
    if (
        floorAuthorSource &&
        common.contains(
            floorAuthorSource,
        )
    ) {
        return null
    }

    /*
     * 回复区域不应该包含主楼头像。
     */
    if (
        floorAvatar &&
        common.contains(
            floorAvatar,
        )
    ) {
        return null
    }

    /*
     * 防止公共祖先取得过大。
     */
    const replyTextLength =
        validReplies.reduce(
            (
                total,
                reply,
            ) =>
                total +
                (
                    reply.textContent ??
                    ''
                )
                    .replace(
                        /\s+/g,
                        '',
                    )
                    .length,
            0,
        )

    const regionTextLength =
        (
            common.textContent ??
            ''
        )
            .replace(
                /\s+/g,
                '',
            )
            .length

    /*
     * 正常回复容器可能包含展开按钮、
     * 数量文字等少量额外内容。
     *
     * 如果远大于全部回复文字，
     * 很可能已经选到了正文外层。
     */
    if (
        regionTextLength >
        replyTextLength *
        2.5 +
        1000
    ) {
        return null
    }

    return common
}
export function normalizeTiebaReplyDedupText(
    text: string,
) {
    return text
        .replace(
            /\s+/g,
            '',
        )
        .replace(
            /[：﹕]/g,
            ':',
        )
        .trim()
        .toLowerCase()
}

/**
 * 删除错误混进主楼正文的楼中楼回复。
 *
 * 正常楼中楼已经由
 * createTiebaPrintReplies
 * 独立生成，因此正文中的重复项
 * 可以安全移除。
 */
export function removeDuplicatedRepliesFromFloorContent(
    floorContent: HTMLElement,
    printReplies: HTMLElement,
) {
    const replySignatures =
        new Set<string>()

    printReplies
        .querySelectorAll<HTMLElement>(
            '.print-reply',
        )
        .forEach(
            (reply) => {
                const target =
                    (
                        reply
                            .querySelector(
                                '.print-reply-target',
                            )
                            ?.textContent ??
                        ''
                    )

                const contentBlocks =
                    Array.from(
                        reply
                            .querySelectorAll<
                                HTMLElement
                            >(
                                `
                                .print-reply-content
                                > p,
                                .print-reply-content
                                > blockquote
                                `,
                            ),
                    )

                const completeContent =
                    contentBlocks
                        .map(
                            (block) =>
                                block.textContent ??
                                '',
                        )
                        .join(' ')

                const normalizedContent =
                    normalizeTiebaReplyDedupText(
                        completeContent,
                    )

                if (
                    normalizedContent
                        .length >= 2
                ) {
                    replySignatures.add(
                        normalizedContent,
                    )
                }

                /*
                 * 回复对象已经被移动到回复头，
                 * 正文泄漏版本可能仍带有：
                 *
                 * 回复 JKarcher：正文
                 */
                const normalizedWithTarget =
                    normalizeTiebaReplyDedupText(
                        `${target}${completeContent}`,
                    )

                if (
                    normalizedWithTarget
                        .length >= 2
                ) {
                    replySignatures.add(
                        normalizedWithTarget,
                    )
                }

                /*
                 * 同时记录各个独立段落，
                 * 防止一条长回复在正文中
                 * 被拆成多个 p。
                 */
                contentBlocks.forEach(
                    (block) => {
                        const signature =
                            normalizeTiebaReplyDedupText(
                                block.textContent ??
                                '',
                            )

                        if (
                            signature.length >=
                            2
                        ) {
                            replySignatures.add(
                                signature,
                            )
                        }
                    },
                )
            },
        )

    floorContent
        .querySelectorAll<
            HTMLElement
        >(
            `
            :scope > p,
            :scope > blockquote
            `,
        )
        .forEach(
            (block) => {
                const signature =
                    normalizeTiebaReplyDedupText(
                        block.textContent ??
                        '',
                    )

                if (
                    !signature
                ) {
                    return
                }

                const duplicated =
                    replySignatures.has(
                        signature,
                    ) ||
                    (
                        signature.startsWith(
                            '回复',
                        ) &&
                        Array
                            .from(
                                replySignatures,
                            )
                            .some(
                                (
                                    replySignature,
                                ) =>
                                    replySignature
                                        .length >=
                                    6 &&
                                    signature
                                        .endsWith(
                                            replySignature,
                                        ),
                            )
                    )

                if (
                    duplicated
                ) {
                    block.remove()
                }
            },
        )
}
export function createTiebaPrintReplies(replyElements: HTMLElement[], floorNumber: number) {
    const replies = document.createElement('div')
    replies.className = 'print-replies'
    const seen = new Set<string>()
    replyElements.forEach((source, index) => {
        const replyId = getTiebaSourceId(source, 'reply') || `floor-${floorNumber}-reply-${index + 1}`
        const author = findTiebaPrintAuthor(source, '', '')
        const avatar = findTiebaPrintAvatar(source)
        const timeNode = findTiebaTimeNode(source)
        const time = timeNode ? getTiebaNodeText(timeNode) : findTiebaPrintTime(source)
        const locationNode = findTiebaLocationNode(source, timeNode)
        const location = locationNode ? getTiebaFieldText(locationNode) : ''
        const excluded = new Set([author, time, location].filter(Boolean))
        const metadataRoots = new Set([
            ...findTiebaAuthorMetadataRoots(source, avatar),
            ...(locationNode ? [locationNode] : []),
        ])
        const contentSource = findTiebaReplyContentSource(source, avatar, metadataRoots)
        const content = createTiebaPrintContent(
            contentSource, excluded, avatar, metadataRoots, 'reply-content-image', floorNumber, replyId,
        )
        const normalized = normalizeTiebaKeyText(content.textContent ?? '')
        const imageKey = Array.from(content.querySelectorAll<HTMLImageElement>('img')).map((image) => image.src).join('|')
        const stableKey = getTiebaSourceId(source, 'reply') || `${floorNumber}|${author}|${normalized}|${imageKey}`
        if ((!normalized && !imageKey) || seen.has(stableKey)) return
        seen.add(stableKey)
        const reply = document.createElement('div')
        reply.className = normalized.length <= 500 && !imageKey ? 'print-reply is-short' : 'print-reply'
        reply.dataset.pdfReplyId = replyId
        reply.dataset.pdfParentFloor = String(floorNumber)
        reply.dataset.pdfAuthor = author
        reply.dataset.pdfLocation = location
        reply.dataset.pdfContentSourcePath = getTiebaDomPath(contentSource)
        const replyAuthorSource = findTiebaPrintAuthorNode(source, author)
        if (replyAuthorSource) reply.dataset.pdfAuthorSourcePath = getTiebaDomPath(replyAuthorSource)
        if (locationNode) reply.dataset.pdfMetadataSourcePath = getTiebaDomPath(locationNode)
        if (avatar) {
            const image = document.createElement('img')
            image.className = 'print-reply-avatar'
            image.src = avatar.currentSrc || avatar.src
            image.alt = author
            image.dataset.pdfImageType = 'reply-avatar'
            image.dataset.pdfFloor = String(floorNumber)
            image.dataset.pdfReplyId = replyId
            image.dataset.pdfSourcePath = getTiebaDomPath(avatar)
            reply.appendChild(image)
        }
        const main = document.createElement('div')
        main.className = 'print-reply-main'
        const replyHeader = document.createElement('div')
        replyHeader.className = 'print-reply-header'
        if (author) appendPrintText(replyHeader, 'span', 'print-reply-author', author)
        const target = extractTiebaReplyTarget(content.textContent ?? '')
        if (target) appendPrintText(replyHeader, 'span', 'print-reply-target', target.label)
        if (target) removeTiebaReplyTargetFromContent(content, target.raw)
        main.appendChild(replyHeader)
        const replyMeta = document.createElement('div')
        replyMeta.className = 'print-reply-meta'
        if (time) appendPrintText(replyMeta, 'time', 'print-reply-time', time)
        if (location) appendPrintText(replyMeta, 'span', 'print-reply-location', location)
        if (replyMeta.childNodes.length > 0) main.appendChild(replyMeta)
        content.className = 'print-reply-content'
        main.appendChild(content)
        const replyImages = Array.from(content.querySelectorAll<HTMLImageElement>('.print-content-image'))
        if (replyImages.length > 0) {
            const images = document.createElement('div')
            images.className = 'print-reply-images'
            replyImages.forEach((image) => images.appendChild(image))
            main.appendChild(images)
        }
        reply.appendChild(main)
        replies.appendChild(reply)
    })
    return replies
}

export function findTiebaReplyContentSource(
    source: HTMLElement,
    avatar: HTMLImageElement | null,
    excludedRoots: Set<HTMLElement>,
) {
    const selectors = [
        '[class*="reply-content" i]', '[class*="comment-content" i]', '[class*="reply-text" i]',
        '[class*="comment-text" i]', '[class*="content" i]', '[class*="text" i]',
    ].join(',')
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .filter((element) => {
            if (avatar && element.contains(avatar)) return false
            for (
                const excluded
                of excludedRoots
                ) {
                /*
                 * 当前候选就是排除区域，
                 * 或位于排除区域内部，
                 * 才禁止作为正文。
                 *
                 * 正文容器包含楼中楼是允许的，
                 * extractTiebaContentBlocks
                 * 会跳过整个楼中楼容器。
                 */
                if (
                    element === excluded ||
                    excluded.contains(
                        element,
                    )
                ) {
                    return false
                }
            }
            return true
        })
        .map((element) => ({element, length: (element.textContent ?? '').replace(/\s+/g, '').length}))
        .filter(({length}) => length >= 1 && length <= 5_000)
        .sort((left, right) => right.length - left.length)
    return candidates[0]?.element ?? source
}

export function extractTiebaReplyTarget(text: string) {
    const match = /回复\s+([^：:]{1,48})[：:]/.exec(text)
    return match ? {raw: match[0], label: `回复 ${match[1]}：`} : null
}

export function removeTiebaReplyTargetFromContent(content: HTMLElement, raw: string) {
    const first = content.querySelector('p')
    if (!first) return
    first.textContent = (first.textContent ?? '').replace(raw, '').trim()
    if (!first.textContent) first.remove()
}
