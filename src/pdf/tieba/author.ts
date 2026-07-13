import type { TiebaAuthorResult } from '../types'
import { extractTiebaFloorNumber, getTiebaDomPath, isTiebaPrintUiText } from './utils'

export function findTiebaLocationNode(source: HTMLElement, timeNode: HTMLElement | null = null) {
    const selector = [
        '[data-location]', '[data-region]', '[data-area]',
        '[class*="location" i]', '[class*="region" i]', '[class*="address" i]',
        '[class*="area" i]', '[class*="ip-location" i]', '[class*="ip-region" i]',
    ].join(',')
    const explicit = Array.from(source.querySelectorAll<HTMLElement>(selector))
        .filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
        .find((element) => {
            const text = getTiebaFieldText(element)
            return text.length >= 1 && text.length <= 32
        }) ?? null
    if (explicit) return explicit
    if (!timeNode) return null
    const parent = timeNode.parentElement
    if (!parent) return null
    const siblings = Array.from(parent.children) as HTMLElement[]
    const timeIndex = siblings.indexOf(timeNode)
    return siblings.slice(timeIndex + 1).find((element) => {
        if (element.closest('button, [role="button"], [hidden], [aria-hidden="true"]')) return false
        const text = getTiebaFieldText(element)
        return text.length >= 1 && text.length <= 16 && !isTiebaPrintUiText(text) &&
            !/20\d{2}|第\s*\d+\s*楼/.test(text)
    }) ?? null
}

export function appendPrintText(parent: HTMLElement, tag: 'span' | 'time', className: string, text: string) {
    const element = document.createElement(tag)
    element.className = className
    element.textContent = text
    parent.appendChild(element)
}

export function findTiebaPrintTitle(source: HTMLElement) {
    const candidates = Array.from(source.querySelectorAll<HTMLElement>('h1, h2, [class*="title" i]'))
        .map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter((text) => text.length >= 4 && text.length <= 180 && !/百度贴吧|全部回复|只看楼主/.test(text))
    return candidates[0] ?? ''
}

export function findTiebaPrintTime(source: HTMLElement) {
    const text = (source.textContent ?? '').replace(/\s+/g, ' ')
    return text.match(/20\d{2}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?(?:\s+\d{1,2}:\d{2})?/)?.[0] ?? ''
}

export function findTiebaTimeNode(source: HTMLElement) {
    return Array.from(source.querySelectorAll<HTMLElement>('time, span, div'))
        .filter((element) => element.children.length === 0 && !element.closest('[hidden], [aria-hidden="true"]'))
        .find((element) => /20\d{2}[-/.年]\d{1,2}/.test(getTiebaNodeText(element))) ?? null
}

export function getTiebaNodeText(element: HTMLElement) {
    return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export function findTiebaPrintAuthorResult(source: HTMLElement, title: string, time: string): TiebaAuthorResult {
    const selectors = '[class*="author" i], [class*="username" i], [class*="user-name" i], [class*="nickname" i], [class*="name" i]'
    const rejected = new Set([title, time])
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
        .map((element) => getTiebaFieldText(element))
        .filter((text) => text.length >= 1 && text.length <= 48 && !rejected.has(text) && !isTiebaPrintUiText(text))
    if (candidates[0]) return {name: candidates[0], source: 'author-node'}
    const avatar = findTiebaPrintAvatar(source)
    const alt = avatar?.alt.replace(/\s+/g, ' ').trim() ?? ''
    if (alt && alt.length <= 48) return {name: alt, source: 'avatar-alt'}
    return {name: '', source: 'other'}
}

export function findTiebaPrintAuthor(source: HTMLElement, title: string, time: string) {
    return findTiebaPrintAuthorResult(source, title, time).name
}

export function findTiebaPrintAuthorNode(source: HTMLElement, author: string) {
    if (!author) return null
    const selectors = '[class*="author" i], [class*="username" i], [class*="user-name" i], [class*="nickname" i], [class*="name" i]'
    return Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .find((element) => !element.closest('[hidden], [aria-hidden="true"]') && getTiebaFieldText(element) === author) ?? null
}

export function findTiebaPrintBadge(source: HTMLElement) {
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(
        '[class*="badge" i], [class*="level" i], [class*="label" i], [class*="tag" i]',
    )).filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
        .map((element) => getTiebaFieldText(element))
        .filter((text) => text.length >= 1 && text.length <= 24 && !isTiebaPrintUiText(text) &&
            !/贴吧成长等级|本吧头衔|楼主|lv\.?\s*\d+/i.test(text))
    return Array.from(new Set(candidates))[0] ?? ''
}

export function getTiebaFieldText(element: HTMLElement) {
    const ownText = Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.nodeValue ?? '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (ownText) return ownText
    if (element.children.length === 0) return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
    return ''
}

export function findTiebaOriginalPoster(source: HTMLElement) {
    return Array.from(source.querySelectorAll<HTMLElement>('span, em, i, [class*="author" i], [class*="badge" i]'))
        .some((element) => !element.closest('[hidden], [aria-hidden="true"]') &&
            /^(?:楼主|po|op)$/.test(getTiebaFieldText(element).toLowerCase()))
}

export function findTiebaPrintAvatar(source: HTMLElement) {
    const images = Array.from(source.querySelectorAll<HTMLImageElement>('img'))
    return images.map((image) => {
        const rect = image.getBoundingClientRect()
        const width = rect.width || image.naturalWidth
        const height = rect.height || image.naturalHeight
        const square = Math.abs(width - height) <= Math.max(width, height) * 0.35
        const named = /avatar|portrait|user|head/i.test(`${image.className} ${image.alt}`)
        const score = (named ? 100 : 0) + (square ? 30 : 0) - Math.abs(width - 40)
        return {image, width, height, score}
    }).filter(({
                   image,
                   width,
                   height
               }) => Boolean(image.src) && width >= 20 && height >= 20 && width <= 160 && height <= 160)
        .sort((left, right) => right.score - left.score)[0]?.image ?? null
}

export function findTiebaFloorHeaderRoot(
    floorRoot: HTMLElement,
    floorNumber: number,
    authorNode: HTMLElement | null,
    timeNode: HTMLElement | null,
) {
    const marker = Array.from(floorRoot.querySelectorAll<HTMLElement>('*')).find((element) =>
        element.children.length === 0 &&
        new RegExp(`^第\\s*${floorNumber}\\s*楼$`).test((element.textContent ?? '').replace(/\s+/g, ' ').trim()),
    ) ?? null
    const excludedSelector = [
        '[class*="reply" i]', '[class*="comment" i]', '[class*="editor" i]',
        '[class*="composer" i]', 'form', 'textarea', '[contenteditable="true"]',
    ].join(',')
    const anchors = [authorNode, marker, timeNode].filter((node): node is HTMLElement => Boolean(node))
    const starts = [authorNode, marker, timeNode].filter((node): node is HTMLElement => Boolean(node))
    for (const start of starts) {
        let current: HTMLElement | null = start
        for (let depth = 0; current && depth < 16; depth += 1) {
            const isAnchorItself =
                current === authorNode ||
                current === marker ||
                current === timeNode

            const hasAvatarCandidate = Array.from(
                current.querySelectorAll<HTMLImageElement>('img'),
            ).some((image) => {
                const rect = image.getBoundingClientRect()

                const width =
                    rect.width ||
                    image.naturalWidth

                const height =
                    rect.height ||
                    image.naturalHeight

                const maxSize =
                    Math.max(width, height)

                const isSquare =
                    maxSize > 0 &&
                    Math.abs(width - height) <=
                    maxSize * 0.35

                return (
                    width >= 20 &&
                    height >= 20 &&
                    width <= 100 &&
                    height <= 100 &&
                    isSquare
                )
            })

            if (
                anchors.every(
                    (anchor) =>
                        current?.contains(anchor),
                ) &&
                !current.closest(
                    excludedSelector,
                ) &&
                floorRoot.contains(current) &&
                !isAnchorItself &&
                hasAvatarCandidate
            ) {
                return current
            }
            if (current === floorRoot) break
            current = current.parentElement
        }
    }
    return floorRoot
}
const tiebaNestedReplyAreaSelector = [
    '[data-reply-list]',
    '[data-comment-list]',
    '[data-lzl-list]',
    '[class*="reply-list" i]',
    '[class*="comment-list" i]',
    '[class*="lzl-list" i]',
    '[class*="sub-reply" i]',
    '[class*="sub-comment" i]',
    '[class*="nested-reply" i]',
].join(',')
export function findTiebaFloorHeaderAvatar(
    options: {
        floorRoot: HTMLElement
        floorHeader: HTMLElement | null
        authorNode: HTMLElement | null
        authorName: string
        floorNumber: number
        timeNode: HTMLElement | null
    },
) {
    const {
        floorRoot,
        authorNode,
        authorName,
        timeNode,
    } = options

    /*
     * 不再依赖 floorHeader。
     *
     * capturePagePdfSections 已经把 floorRoot
     * 定位为当前楼层，所以直接在当前楼层内，
     * 根据“与作者位置的距离”寻找头像。
     */
    const anchor =
        authorNode ??
        timeNode

    const anchorRect =
        anchor?.getBoundingClientRect() ??
        null

    const floorRect =
        floorRoot.getBoundingClientRect()

    const candidates = Array.from(
        floorRoot.querySelectorAll<HTMLImageElement>(
            'img',
        ),
    )
        .filter((image) => {
            if (
                !image.src &&
                !image.currentSrc
            ) {
                return false
            }

            /*
             * 只排除真正的楼中楼列表。
             *
             * 不再使用：
             * [class*="reply"]
             * [class*="comment"]
             *
             * 因为主楼自身也可能带这些类名。
             */
            const nestedArea =
                image.closest<HTMLElement>(
                    tiebaNestedReplyAreaSelector,
                )

            /*
             * 只有楼中楼容器本身位于当前 floorRoot 内，
             * 才认为这是楼中楼头像。
             *
             * image.closest() 可能找到 floorRoot 外部的
             * 整个帖子评论列表，不能因此过滤主楼头像。
             */
            const nestedAreaInsideCurrentFloor =
                Boolean(
                    nestedArea &&
                    floorRoot.contains(
                        nestedArea,
                    ),
                )

            if (
                nestedAreaInsideCurrentFloor &&
                nestedArea !== floorRoot
            ) {
                return false
            }

            const editorArea =
                image.closest<HTMLElement>(
                    [
                        'form',
                        'textarea',
                        '[contenteditable="true"]',
                        '[class*="editor" i]',
                        '[class*="composer" i]',
                    ].join(','),
                )

            if (
                editorArea &&
                floorRoot.contains(
                    editorArea,
                )
            ) {
                return false
            }

            const rect =
                image.getBoundingClientRect()

            const width =
                rect.width ||
                image.naturalWidth

            const height =
                rect.height ||
                image.naturalHeight

            const maximum =
                Math.max(
                    width,
                    height,
                )

            const square =
                maximum > 0 &&
                Math.abs(
                    width - height,
                ) <= maximum * 0.4

            return (
                width >= 18 &&
                height >= 18 &&
                width <= 96 &&
                height <= 96 &&
                square
            )
        })
        .map((image) => {
            const rect =
                image.getBoundingClientRect()

            const width =
                rect.width ||
                image.naturalWidth

            const imageCenterY =
                rect.top +
                rect.height / 2

            const anchorCenterY =
                anchorRect
                    ? anchorRect.top +
                    anchorRect.height / 2
                    : floorRect.top

            const verticalDistance =
                Math.abs(
                    imageCenterY -
                    anchorCenterY,
                )

            const alt =
                image.alt
                    .replace(
                        /\s+/g,
                        ' ',
                    )
                    .trim()

            const authorMatched =
                Boolean(
                    authorName &&
                    (
                        alt ===
                        authorName ||
                        alt.includes(
                            authorName,
                        )
                    ),
                )

            /*
             * 正常 DOM 中头像通常位于作者名之前。
             */
            const beforeAuthor =
                Boolean(
                    authorNode &&
                    (
                        image.compareDocumentPosition(
                            authorNode,
                        ) &
                        Node
                            .DOCUMENT_POSITION_FOLLOWING
                    ),
                )

            const score =
                (
                    authorMatched
                        ? 1000
                        : 0
                ) +
                (
                    beforeAuthor
                        ? 180
                        : 0
                ) +
                Math.max(
                    0,
                    350 -
                    verticalDistance * 4,
                ) -
                Math.abs(
                    width - 40,
                ) * 2

            return {
                image,
                score,
                verticalDistance,
            }
        })
        .filter(
            ({
                 verticalDistance,
             }) =>
                verticalDistance <=
                140,
        )
        .sort(
            (
                left,
                right,
            ) =>
                right.score -
                left.score,
        )

    return (
        candidates[0]?.image ??
        null
    )
}
export function findNearestTiebaFloorNumber(element: Element, floorRoot: HTMLElement) {
    let current: HTMLElement | null = element.parentElement
    while (current) {
        const markers = Array.from(current.querySelectorAll<HTMLElement>('*'))
            .map((item) => /^第\s*(\d{1,6})\s*楼$/.exec((item.textContent ?? '').replace(/\s+/g, ' ').trim()))
            .filter((match): match is RegExpExecArray => Boolean(match))
        const numbers = Array.from(new Set(markers.map((match) => Number(match[1]))))
        if (numbers.length === 1) return numbers[0]
        if (current === floorRoot) break
        current = current.parentElement
    }
    return extractTiebaFloorNumber(floorRoot)
}

export function logTiebaFloorAvatarSelection(
    floorRoot: HTMLElement,
    floorHeader: HTMLElement | null,
    authorNode: HTMLElement | null,
    avatar: HTMLImageElement | null,
    floorNumber: number,
    authorName: string,
    authorNameSource: TiebaAuthorResult['source'],
    content: HTMLElement,
) {
    const parent = avatar?.parentElement ?? null
    console.info('[PDF Export] floor avatar selection', {
        floorNumber,
        authorName,
        authorNameSource,
        authorSourceFound: Boolean(authorNode),
        authorSourcePath: authorNode ? getTiebaDomPath(authorNode) : '',
        floorHeaderFound: Boolean(floorHeader),
        floorHeaderPath: floorHeader ? getTiebaDomPath(floorHeader) : '',
        floorAvatarFound: Boolean(avatar),
        floorAvatarUrl: avatar?.currentSrc || avatar?.src || '',
        floorAvatarSourcePath: avatar ? getTiebaDomPath(avatar) : '',
        avatarFailureReason: avatar ? '' : floorHeader ? 'no-high-confidence-header-avatar' : 'floor-header-not-found',
        selectedAvatarUrl: avatar?.currentSrc || avatar?.src || '',
        avatarSourcePath: avatar ? getTiebaDomPath(avatar) : '',
        avatarParentPath: parent ? getTiebaDomPath(parent) : '',
        avatarNearestAuthorText: authorNode ? getTiebaFieldText(authorNode) : '',
        avatarNearestFloorNumber: avatar ? findNearestTiebaFloorNumber(avatar, floorRoot) : null,
        avatarInsideFloorHeader: Boolean(avatar && authorNode && authorNode.parentElement?.contains(avatar)),
        avatarInsideReplies: Boolean(avatar?.closest('[class*="reply" i], [class*="comment" i]')),
        avatarInsideComposer: Boolean(avatar?.closest('[class*="composer" i], form, textarea')),
        avatarInsideEditor: Boolean(avatar?.closest('[class*="editor" i], [contenteditable="true"]')),
        contentBlockCount: content.children.length,
        contentBlocks: Array.from(content.children).map((element) => ({
            type: element.getAttribute('data-pdf-content-block-type') || element.tagName.toLowerCase(),
            textPreview: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 180),
            sourcePath: element.getAttribute('data-pdf-source-path') || '',
        })),
    })
}

export function findTiebaAuthorMetadataRoots(source: HTMLElement, avatar: HTMLImageElement | null) {
    const selectors = [
        '[class*="author" i]', '[class*="user-info" i]', '[class*="userinfo" i]',
        '[class*="floor-info" i]', '[class*="post-info" i]', '[class*="meta" i]',
        '[class*="badge" i]', '[class*="level" i]', '[class*="portrait" i]', '[class*="avatar" i]',
    ].join(',')
    const roots = Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .filter((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim().length <= 500)
    if (avatar) roots.push(avatar)
    return roots
}
