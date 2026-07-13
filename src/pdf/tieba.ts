import type { PdfCapturedSection, PdfCaptureSession, PdfFloorSnapshot } from './types'
import {
    appendPrintText,
    findTiebaAuthorMetadataRoots,
    findTiebaFloorHeaderAvatar,
    findTiebaFloorHeaderRoot,
    findTiebaLocationNode,
    findTiebaOriginalPoster,
    findTiebaPrintAuthor,
    findTiebaPrintAuthorNode,
    findTiebaPrintAuthorResult,
    findTiebaPrintAvatar,
    findTiebaPrintBadge,
    findTiebaPrintTime,
    findTiebaPrintTitle,
    findTiebaTimeNode,
    getTiebaFieldText,
    getTiebaNodeText,
    logTiebaFloorAvatarSelection,
} from './tieba/author'
import {
    createTiebaPrintContent,
    createTiebaPrintReplies,
    findTiebaNestedReplyContainer,
    findTiebaReplyElements,
    findTiebaReplyRegionRoot,
    removeDuplicatedRepliesFromFloorContent,
} from './tieba/content'
import { extractTiebaFloorNumber, getTiebaDomPath, getTiebaSourceId, normalizeTiebaKeyText } from './tieba/utils'

export { findTiebaNestedReplyContainer } from './tieba/content'
export { extractTiebaFloorNumber } from './tieba/utils'
import { waitForDelay } from '../content/dom'

export function findTiebaNestedExpandButtons(
    processed: WeakSet<Element>,
    visibleOnly: boolean,
    root: ParentNode = document,
) {
    const selectors = [
        'button', '[role="button"]', '[onclick]', 'a:not([href])',
        '[class*="expand" i]', '[class*="more" i]',
    ].join(',')
    const candidateSet = new Set(Array.from(root.querySelectorAll<HTMLElement>(selectors)))
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let textNode: Node | null
    while ((textNode = walker.nextNode())) {
        const label = (textNode.nodeValue ?? '').replace(/\s+/g, ' ').trim()
        if (!isTiebaNestedExpandLabel(label)) continue
        const parent = textNode.parentElement
        if (!parent) continue
        candidateSet.add(parent)
    }
    return Array.from(candidateSet)
        .filter((element) => {
            if (processed.has(element)) return false
            const label = normalizeTiebaExpandLabel(element)
            if (!isTiebaNestedExpandLabel(label)) return false
            return !visibleOnly || isPdfElementVisible(element)
        })
}

export function normalizeTiebaExpandLabel(element: HTMLElement) {
    const aria = (element.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim()
    const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
    return aria || text
}

export function isTiebaNestedExpandLabel(label: string) {
    return /^(?:展开\s*\d+\s*条回复|展开更多回复|查看更多回复|查看剩余回复|展开剩余回复|加载更多回复|显示更多回复)$/.test(label)
}

export function resolveTiebaExpandClickTarget(candidate: HTMLElement) {
    if (candidate.matches('button, a, [role="button"], [tabindex], [onclick]')) return candidate
    return candidate.closest<HTMLElement>('button, a, [role="button"], [tabindex], [onclick]') ??
        candidate.querySelector<HTMLElement>('button, a, [role="button"], [tabindex], [onclick]')
}

export function logTiebaExpandCandidate(
    candidate: HTMLElement,
    clickTarget: HTMLElement | null,
    floorNumber: number | null,
) {
    const rect = candidate.getBoundingClientRect()
    const style = getComputedStyle(candidate)
    console.info('[PDF Export] expand candidate', {
        floorNumber,
        text: normalizeTiebaExpandLabel(candidate),
        tagName: candidate.tagName,
        className: candidate.className?.toString() ?? '',
        role: candidate.getAttribute('role'),
        href: candidate instanceof HTMLAnchorElement ? candidate.href : null,
        tabIndex: candidate.tabIndex,
        hasOnClickProperty: typeof candidate.onclick === 'function',
        isConnected: candidate.isConnected,
        disabled: candidate instanceof HTMLButtonElement ? candidate.disabled : false,
        ariaDisabled: candidate.getAttribute('aria-disabled'),
        boundingRect: {x: rect.x, y: rect.y, width: rect.width, height: rect.height},
        display: style.display,
        visibility: style.visibility,
        pointerEvents: style.pointerEvents,
        cursor: style.cursor,
        outerHTML: candidate.outerHTML.slice(0, 1_000),
        parentHTML: candidate.parentElement?.outerHTML.slice(0, 1_000) ?? '',
        clickTarget: clickTarget ? {
            tagName: clickTarget.tagName,
            className: clickTarget.className?.toString() ?? '',
            outerHTML: clickTarget.outerHTML.slice(0, 1_000),
        } : null,
    })
}

export function dispatchTiebaFullClick(target: HTMLElement) {
    target.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerType: 'mouse',
    }))
    target.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, view: window}))
    target.dispatchEvent(new MouseEvent('mouseup', {bubbles: true, cancelable: true, view: window}))
    target.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window}))
}

export async function waitForTiebaReplyExpansionChange(
    floorRoot: HTMLElement | null,
    replyContainer: HTMLElement | null,
    button: HTMLElement,
    previousLabel: string,
    beforeCount: number,
    beforeFingerprints: Set<string>,
    timeoutMs: number,
    signal: AbortSignal,
) {
    const observeRoot = replyContainer ?? button.parentElement ?? floorRoot ?? document.body
    let lastMutationAt = Date.now()
    let changed = false
    const observer = new MutationObserver(() => {
        lastMutationAt = Date.now()
        changed = true
    })
    observer.observe(observeRoot, {childList: true, subtree: true, characterData: true, attributes: true})
    const started = Date.now()
    let afterReplyCount = beforeCount
    let addedFingerprints: string[] = []
    try {
        while (Date.now() - started < timeoutMs && !signal.aborted) {
            await waitForDelay(120)
            afterReplyCount = floorRoot ? countTiebaReplyItems(floorRoot) : countTiebaReplyItems(document)
            const afterFingerprints = floorRoot ? collectTiebaReplyFingerprints(floorRoot) : new Set<string>()
            addedFingerprints = Array.from(afterFingerprints).filter((fingerprint) => !beforeFingerprints.has(fingerprint))
            if (!button.isConnected || normalizeTiebaExpandLabel(button) !== previousLabel) changed = true
            const countIncreased = addedFingerprints.length > 0
            if (countIncreased && Date.now() - lastMutationAt >= 800) {
                return {afterReplyCount, addedFingerprints, success: true, timeout: false}
            }
            if (changed && Date.now() - lastMutationAt >= 800 && countIncreased) {
                return {afterReplyCount, addedFingerprints, success: true, timeout: false}
            }
        }
        return {afterReplyCount, addedFingerprints, success: false, timeout: !signal.aborted}
    } finally {
        observer.disconnect()
    }
}

function isPdfElementVisible(element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && rect.bottom >= -40 && rect.top <= window.innerHeight + 40 &&
        style.display !== 'none' && style.visibility !== 'hidden'
}

export function findTiebaFloorRootForElement(element: HTMLElement) {
    let current: HTMLElement | null = element.parentElement
    for (let depth = 0; current && depth < 14; depth += 1) {
        const floors = Array.from((current.textContent ?? '').matchAll(/第\s*(\d{1,6})\s*楼/g))
        if (new Set(floors.map((match) => match[1])).size === 1) return current
        current = current.parentElement
    }
    return null
}

export function countTiebaReplyItems(root: ParentNode) {
    return root.querySelectorAll(
        '[data-reply-id], [data-comment-id], [data-lzl-id], [class*="reply-item" i], [class*="comment-item" i], [class*="lzl-item" i]',
    ).length
}

export function collectTiebaReplyFingerprints(root: HTMLElement) {
    const fingerprints = new Set<string>()
    const items = findTiebaReplyElements(root, null, null)
    items.forEach((item) => {
        const author = findTiebaPrintAuthor(item, '', '')
        const date = findTiebaPrintTime(item)
        const avatar = findTiebaPrintAvatar(item)
        const text = normalizeTiebaKeyText(item.textContent ?? '')
        const image = avatar?.currentSrc || avatar?.src || ''
        const id = getTiebaSourceId(item, 'reply')
        fingerprints.add(id || `${author}|${text}|${date}|${image}`)
    })
    return fingerprints
}

export function createPdfCaptureSession(): PdfCaptureSession {
    return {
        tieba: /(?:^|\.)tieba\.baidu\.com$/i.test(location.hostname),
        sections: new Map<string, PdfCapturedSection>(),
        coveredFloors: new Set<number>(),
        scrollWindows: [],
        unexpandedReplyNotices: [],
        baseFloorSnapshots: new Map(),
        floorNumbersBeforeExpansion: [],
        floorNumbersAfterExpansion: [],
        endMarkerVisibleBeforeExpansion: false,
        endMarkerVisibleAfterExpansion: false,
        avatarChangedFloors: [],
        contentChangedFloors: [],
        floorLoadingCompleted: false,
        exhaustedReplyFloors: new Set(),
    }
}

export function isTiebaEndMarkerVisible() {
    return Array.from(document.querySelectorAll<HTMLElement>('body *')).some((element) => {
        if (element.children.length > 2 || element.closest('[hidden], [aria-hidden="true"]')) return false
        return /已加载全部评论/.test((element.textContent ?? '').replace(/\s+/g, ' ').trim())
    })
}

function snapshotCapturedFloor(node: HTMLElement, floorNumber: number): PdfFloorSnapshot {
    const avatar = node.querySelector<HTMLImageElement>(':scope .print-floor-header .print-avatar')
    const content = node.querySelector<HTMLElement>('.print-floor-content')?.innerText.trim() ?? ''
    const contentImages = Array.from(node.querySelectorAll<HTMLImageElement>('.print-floor-content img'))
        .map((image) => image.currentSrc || image.src).filter(Boolean)
    return {
        floorId: node.dataset.pdfFloorId ?? `floor-${floorNumber}`,
        floorNumber,
        authorName: node.dataset.pdfAuthor ?? '',
        avatarUrl: avatar?.currentSrc || avatar?.src || '',
        avatarSourcePath: avatar?.dataset.pdfSourcePath ?? '',
        createdAt: node.querySelector<HTMLElement>('.print-time')?.innerText.trim() ?? '',
        location: node.dataset.pdfLocation ?? '',
        content,
        contentImages,
        contentFingerprint: normalizeTiebaKeyText(content) + '|' + contentImages.join('|'),
    }
}

export function freezeBaseFloorSnapshots(session: PdfCaptureSession) {
    for (const floorNumber of getCapturedFloorNumbers(session)) {
        const node = session.sections.get(`floor:${floorNumber}`)?.node
        if (node && !session.baseFloorSnapshots.has(floorNumber)) {
            session.baseFloorSnapshots.set(floorNumber, snapshotCapturedFloor(node, floorNumber))
        }
    }
}

export function validatePdfCaptureIntegrity(
    session: PdfCaptureSession,
    controllerAbortedAt: number | null,
    currentPhaseWhenAborted: string,
) {
    const before = session.floorNumbersBeforeExpansion
    const after = session.floorNumbersAfterExpansion
    const missingBaseFloorsAfterExpansion = before.filter((floor) => !after.includes(floor))
    for (const floorNumber of before) {
        const base = session.baseFloorSnapshots.get(floorNumber)
        const node = session.sections.get(`floor:${floorNumber}`)?.node
        if (!base || !node) continue
        const final = snapshotCapturedFloor(node, floorNumber)
        if (!base.avatarUrl && final.avatarUrl) {
            base.avatarUrl = final.avatarUrl
            base.avatarSourcePath = final.avatarSourcePath
        }
        if (base.avatarUrl !== final.avatarUrl) {
            session.avatarChangedFloors.push(floorNumber)
            console.error('[PDF Export] floor avatar changed after reply expansion', {
                floorNumber,
                beforeAvatarUrl: base.avatarUrl,
                afterAvatarUrl: final.avatarUrl,
                avatarFingerprintBeforeExpansion: base.avatarUrl,
                avatarFingerprintAfterExpansion: final.avatarUrl,
            })
        }
        if (base.contentFingerprint !== final.contentFingerprint) session.contentChangedFloors.push(floorNumber)
    }
    if (missingBaseFloorsAfterExpansion.length > 0) {
        console.error('[PDF Export] severe: floors disappeared after reply expansion', {missingBaseFloorsAfterExpansion})
    }
    console.info('[PDF Export] phase integrity', {
        capturedFloorNumbersBeforeExpansion: before,
        capturedFloorNumbersAfterExpansion: after,
        lastCapturedFloorBeforeExpansion: before.at(-1) ?? null,
        lastCapturedFloorAfterExpansion: after.at(-1) ?? null,
        endMarkerVisibleBeforeExpansion: session.endMarkerVisibleBeforeExpansion,
        endMarkerVisibleAfterExpansion: session.endMarkerVisibleAfterExpansion,
        controllerAbortedAt,
        currentPhaseWhenAborted: controllerAbortedAt ? currentPhaseWhenAborted : null,
    })
    console.info('[PDF Export] print integrity gate', {
        floorCount: after.length,
        capturedFloorNumbers: after,
        lastCapturedFloor: after.at(-1) ?? null,
        endMarkerVisible: session.endMarkerVisibleAfterExpansion,
        missingBaseFloorsAfterExpansion,
        avatarChangedFloors: session.avatarChangedFloors,
        contentChangedFloors: session.contentChangedFloors,
        unexpandedReplyFloors: session.unexpandedReplyNotices.map((item) => item.floorNumber),
    })
    const floor49Base = session.baseFloorSnapshots.get(49)
    const floor49Node = session.sections.get('floor:49')?.node
    if (floor49Base && floor49Node) {
        const floor49Final = snapshotCapturedFloor(floor49Node, 49)
        console.info('[PDF Export] floor 49 final integrity', {
            floorNumber: 49,
            authorName: floor49Base.authorName,
            finalAvatarUrl: floor49Base.avatarUrl,
            avatarSourcePath: floor49Base.avatarSourcePath,
            avatarFingerprintBeforeExpansion: floor49Base.avatarUrl,
            avatarFingerprintAfterExpansion: floor49Final.avatarUrl,
            replyCountAfterExpansion: floor49Node.querySelectorAll('.print-reply').length,
            contentChangedAfterExpansion: floor49Base.contentFingerprint !== floor49Final.contentFingerprint,
            avatarChangedAfterExpansion: floor49Base.avatarUrl !== floor49Final.avatarUrl,
        })
    }
}

export function updateFinalUnexpandedNotice(
    session: PdfCaptureSession,
    floorNumber: number | null,
    floorRoot: HTMLElement | null,
    reason: string,
) {
    session.unexpandedReplyNotices = session.unexpandedReplyNotices.filter((item) => item.floorNumber !== floorNumber)
    if (!floorRoot) return
    const remaining = findTiebaNestedExpandButtons(new WeakSet<Element>(), false, floorRoot)
    const label = remaining.map(normalizeTiebaExpandLabel).find(Boolean)
    if (label) session.unexpandedReplyNotices.push({
        floorNumber,
        label,
        reason: reason || 'remaining-after-partial-expansion'
    })
}

export function refreshFinalUnexpandedNotices(session: PdfCaptureSession) {
    const finalByFloor = new Map<number | null, { floorNumber: number | null; label: string; reason: string }>()
    for (const notice of session.unexpandedReplyNotices) finalByFloor.set(notice.floorNumber, notice)
    for (const candidate of findTiebaNestedExpandButtons(new WeakSet<Element>(), false)) {
        const floorRoot = findTiebaFloorRootForElement(candidate)
        const floorNumber = floorRoot ? extractTiebaFloorNumber(floorRoot) : null
        const label = normalizeTiebaExpandLabel(candidate)
        if (session.exhaustedReplyFloors.has(floorNumber) && !/\d+/.test(label)) continue
        if (label) finalByFloor.set(floorNumber, {floorNumber, label, reason: 'remaining-after-final-live-dom-scan'})
    }
    session.unexpandedReplyNotices = Array.from(finalByFloor.values())
}

function mergeCapturedFloorSection(previous: HTMLElement, current: HTMLElement, floorNumber: number) {
    const beforeContent = previous.querySelector<HTMLElement>('.print-floor-content')?.innerText.trim() ?? ''
    const afterContent = current.querySelector<HTMLElement>('.print-floor-content')?.innerText.trim() ?? ''
    if (beforeContent && normalizeTiebaKeyText(beforeContent) !== normalizeTiebaKeyText(afterContent)) {
        console.error('[PDF Export] floor content changed after reply expansion', {
            floorNumber,
            beforeContent,
            afterContent,
        })
    }

    const beforeAvatarUrl = previous.querySelector<HTMLImageElement>('.print-floor-header .print-avatar')?.src ?? ''
    const afterAvatarUrl = current.querySelector<HTMLImageElement>('.print-floor-header .print-avatar')?.src ?? ''
    if (beforeAvatarUrl && afterAvatarUrl && beforeAvatarUrl !== afterAvatarUrl) {
        console.error('[PDF Export] floor avatar changed after reply expansion', {
            floorNumber, beforeAvatarUrl, afterAvatarUrl,
        })
    }
    if (!beforeAvatarUrl && afterAvatarUrl) {
        const currentAvatar = current.querySelector<HTMLImageElement>('.print-floor-header .print-avatar')
        const previousHeader = previous.querySelector<HTMLElement>('.print-floor-header')
        if (currentAvatar && previousHeader) previousHeader.prepend(currentAvatar.cloneNode(true))
    }

    const previousReplies = previous.querySelector<HTMLElement>('.print-replies')
    const currentReplies = current.querySelector<HTMLElement>('.print-replies')
    if (currentReplies) {
        const destination = previousReplies ?? currentReplies.cloneNode(false) as HTMLElement
        if (!previousReplies) previous.appendChild(destination)
        const known = new Set(Array.from(destination.querySelectorAll<HTMLElement>('.print-reply')).map(getPrintReplyMergeKey))
        for (const reply of Array.from(currentReplies.querySelectorAll<HTMLElement>('.print-reply'))) {
            const key = getPrintReplyMergeKey(reply)
            if (known.has(key)) continue
            destination.appendChild(reply.cloneNode(true))
            known.add(key)
        }
        previous.dataset.pdfReplyCount = String(destination.querySelectorAll('.print-reply').length)
    }
    return previous
}

function getPrintReplyMergeKey(reply: HTMLElement) {
    return reply.dataset.pdfReplyId || normalizeTiebaKeyText(reply.innerText) + '|' +
        Array.from(reply.querySelectorAll<HTMLImageElement>('img')).map((image) => image.currentSrc || image.src).join('|')
}

export function capturePagePdfSections(session: PdfCaptureSession, step = -1) {
    if (!session.tieba) return []
    const root = document.querySelector<HTMLElement>('main, [role="main"]') ?? document.body
    if (!root) return []
    session.expectedFloorCount ??= readTiebaExpectedFloorCount(root)
    captureTiebaPdfHeader(session, root)
    const floorMarkers = Array.from(root.querySelectorAll<HTMLElement>('*')).filter((element) =>
        /^第\s*\d{1,6}\s*楼$/.test((element.textContent ?? '').replace(/\s+/g, ' ').trim()) &&
        element.children.length === 0,
    )
    const mountedFloorNumbers: number[] = []
    const newlyCapturedFloorNumbers: number[] = []
    const seenRoots = new Set<HTMLElement>()
    for (const marker of floorMarkers) {
        const match = /第\s*(\d{1,6})\s*楼/.exec(marker.textContent ?? '')
        const floor = match ? Number(match[1]) : NaN
        if (!Number.isFinite(floor) || floor < 1) continue
        const container = findTiebaFloorContainer(marker, root, floor)
        if (!container) continue
        if (seenRoots.has(container)) continue
        seenRoots.add(container)
        mountedFloorNumbers.push(floor)
        const rect = container.getBoundingClientRect()
        if (rect.width < 240 || rect.height < 24) continue
        const printSection = createStaticPdfSection(container, floor)
        if (!printSection) continue
        const previous = session.sections.get(`floor:${floor}`)?.node
        if (previous) {
            mergeCapturedFloorSection(previous, printSection, floor)
            session.coveredFloors.add(floor)
            continue
        }
        if (!previous) newlyCapturedFloorNumbers.push(floor)
        session.sections.set(`floor:${floor}`, {key: `floor:${floor}`, order: floor, node: printSection})
        session.coveredFloors.add(floor)
    }
    const allCapturedFloorNumbers = getCapturedFloorNumbers(session)
    if (step >= 0) {
        session.scrollWindows.push({
            step,
            scrollTop: window.scrollY,
            mountedFloorNumbers,
            newlyCapturedFloorNumbers,
            allCapturedFloorNumbers
        })
        console.info('[PDF Export] capture-window', {
            step,
            scrollTop: window.scrollY,
            mountedFloorNumbers,
            newlyCapturedFloorNumbers,
            allCapturedFloorNumbers,
            firstMountedFloor: mountedFloorNumbers[0] ?? null,
            lastMountedFloor: mountedFloorNumbers.at(-1) ?? null,
        })
    }
    return mountedFloorNumbers
}

export function getCapturedFloorNumbers(session: PdfCaptureSession) {
    return Array.from(session.sections.keys())
        .filter((key) => key.startsWith('floor:'))
        .map((key) => Number(key.slice(6)))
        .filter(Number.isFinite)
        .sort((left, right) => left - right)
}

export function getLastCapturedFloor(session: PdfCaptureSession) {
    return Math.max(0, ...getCapturedFloorNumbers(session))
}

function readTiebaExpectedFloorCount(root: HTMLElement) {
    const text = (root.textContent ?? '').replace(/\s+/g, ' ')
    if (/只看楼主/.test(text)) return undefined
    const match = /(?:全部回复|回复)\s*[（(]?\s*(\d{1,6})\s*[）)]?/i.exec(text)
    return match ? Number(match[1]) : undefined
}

function captureTiebaPdfHeader(session: PdfCaptureSession, root: HTMLElement) {
    if (session.sections.has('header')) return
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, [class*="title" i]'))
        .filter((element) => {
            const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            const rect = element.getBoundingClientRect()
            return text.length >= 4 && text.length <= 180 && rect.width >= 160 && rect.height > 0
        })
    const heading = headings.sort((left, right) => {
        const leftSize = Number.parseFloat(getComputedStyle(left).fontSize) || 0
        const rightSize = Number.parseFloat(getComputedStyle(right).fontSize) || 0
        return rightSize - leftSize
    })[0]
    if (!heading) return
    const candidate = buildTiebaPostSource(root, heading)
    const printSection = createStaticPdfSection(candidate, 0)
    if (!printSection) return
    printSection.dataset.pdfSection = 'header'
    delete printSection.dataset.pdfFloor
    const covered = Array.from((printSection.textContent ?? '').matchAll(/第\s*(\d{1,6})\s*楼/g))
    covered.forEach((match) => session.coveredFloors.add(Number(match[1])))
    session.sections.set('header', {key: 'header', order: 0, node: printSection})
}

function buildTiebaPostSource(root: HTMLElement, heading: HTMLElement) {
    const floorText = Array.from(root.querySelectorAll<HTMLElement>('*')).find((element) =>
        /^第\s*\d{1,6}\s*楼$/.test((element.textContent ?? '').replace(/\s+/g, ' ').trim()),
    )
    if (!floorText) return heading.parentElement ?? heading
    let common: HTMLElement | null = heading.parentElement
    while (common && !common.contains(floorText)) common = common.parentElement
    if (!common) return heading.parentElement ?? heading
    const branchUnder = (element: HTMLElement) => {
        let branch = element
        while (branch.parentElement && branch.parentElement !== common) branch = branch.parentElement
        return branch
    }
    const start = branchUnder(heading)
    const end = branchUnder(floorText)
    if (start === end) return heading.parentElement ?? heading
    const wrapper = document.createElement('div')
    let current: Element | null = start
    while (current && current !== end) {
        wrapper.appendChild(current.cloneNode(true))
        current = current.nextElementSibling
    }
    return wrapper.childElementCount > 0 ? wrapper : (heading.parentElement ?? heading)
}

function findTiebaFloorContainer(start: HTMLElement | null, root: HTMLElement, floor: number) {
    if (!start) return null
    const floorPattern = /第\s*(\d{1,6})\s*楼/g
    let current: HTMLElement | null = start
    let candidate: HTMLElement | null = null
    for (let depth = 0; current && current !== root && depth < 12; depth += 1) {
        const text = (current.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (text.length > 60_000) break
        const floors = new Set<number>()
        let match: RegExpExecArray | null
        floorPattern.lastIndex = 0
        while ((match = floorPattern.exec(text)) && floors.size < 3) floors.add(Number(match[1]))
        if (floors.size !== 1 || !floors.has(floor)) break
        candidate = current
        current = current.parentElement
    }
    return candidate
}

function createStaticPdfSection(source: HTMLElement, floor: number) {
    const title = floor === 0 ? findTiebaPrintTitle(source) : ''
    const timeNode = findTiebaTimeNode(source)
    const time = timeNode ? getTiebaNodeText(timeNode) : findTiebaPrintTime(source)
    const authorResult = findTiebaPrintAuthorResult(source, title, time)
    let author = authorResult.name
    let authorSource = findTiebaPrintAuthorNode(source, author)
    const floorHeader = floor > 0
        ? findTiebaFloorHeaderRoot(source, floor, authorSource, timeNode)
        : null
    const avatar = floor > 0
        ? findTiebaFloorHeaderAvatar({
            floorRoot: source,
            floorHeader,
            authorNode: authorSource,
            authorName: author,
            floorNumber: floor,
            timeNode,
        })
        : findTiebaPrintAvatar(source)
    if (!author && avatar?.alt) {
        author = avatar.alt.replace(/\s+/g, ' ').trim().slice(0, 48)
        authorSource = findTiebaPrintAuthorNode(source, author)
    }
    const badge = findTiebaPrintBadge(source)
    const isOriginalPoster = findTiebaOriginalPoster(source)
    const replyElements =
        floor > 0
            ? findTiebaReplyElements(
                source,
                authorSource,
                avatar,
            )
            : []

    const detectedReplyContainer =
        floor > 0
            ? findTiebaNestedReplyContainer(
                source,
                authorSource,
                avatar,
            )
            : null

    /*
     * 类名识别不到时，
     * 根据已经识别出的回复节点
     * 反推真实回复区域。
     */
    const inferredReplyContainer =
        floor > 0
            ? findTiebaReplyRegionRoot(
                source,
                replyElements,
                authorSource,
                avatar,
            )
            : null

    const nestedReplyContainer =
        detectedReplyContainer ??
        inferredReplyContainer


    const replyCount = replyElements.length
    const locationNode = findTiebaLocationNode(source, timeNode)
    const location = locationNode ? getTiebaFieldText(locationNode) : ''
    const excluded = new Set([title, time, author, badge, location, floor > 0 ? `第${floor}楼` : ''].filter(Boolean))
    const excludedRoots =
        new Set<HTMLElement>([
            /*
             * 整个楼中楼必须优先排除。
             */
            ...(
                nestedReplyContainer
                    ? [
                        nestedReplyContainer,
                    ]
                    : []
            ),

            /*
             * 单条回复继续保留，
             * 作为额外保险。
             */
            ...replyElements,

            ...findTiebaAuthorMetadataRoots(
                source,
                avatar,
            ),

            ...(
                locationNode
                    ? [locationNode]
                    : []
            ),
        ])
    const contentSource = findTiebaFloorContentSource(source, excludedRoots)
    const content = createTiebaPrintContent(
        contentSource,
        excluded,
        avatar,
        excludedRoots,
        floor > 0 ? 'floor-content-image' : 'post-content-image',
        floor,
    )
    const contentText = (content.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!title && !author && contentText.length < 8 && content.querySelectorAll('img').length === 0) return null

    const section = document.createElement(floor === 0 ? 'div' : 'section')
    section.className = floor === 0 ? 'print-post-summary' : 'print-floor'
    if (floor > 0) section.dataset.pdfFloor = String(floor)
    if (floor > 0) section.dataset.pdfFloorId = getTiebaSourceId(source, 'floor') || `floor-${floor}`
    section.dataset.pdfReplyCount = String(replyCount)
    section.dataset.pdfAuthor = author
    section.dataset.pdfLocation = location
    section.dataset.pdfContentSourcePath = getTiebaDomPath(contentSource)
    section.dataset.pdfAuthorNameSource = authorResult.source
    if (floorHeader) section.dataset.pdfFloorHeaderSourcePath = getTiebaDomPath(floorHeader)
    if (authorSource) section.dataset.pdfAuthorSourcePath = getTiebaDomPath(authorSource)
    if (locationNode) section.dataset.pdfMetadataSourcePath = getTiebaDomPath(locationNode)
    section.dataset.pdfContentPreview = contentText.slice(0, 2_000)
    section.dataset.pdfContentLength = String(contentText.length)

    const header = document.createElement('header')
    header.className = floor === 0 ? 'print-post-header' : 'print-floor-header'
    if (avatar) {
        const image = document.createElement('img')
        image.className = 'print-avatar'
        image.src = avatar.currentSrc || avatar.src
        image.alt = author
        image.dataset.pdfImageType = floor > 0 ? 'floor-avatar' : 'post-avatar'
        image.dataset.pdfFloor = String(floor)
        image.dataset.pdfSourcePath = getTiebaDomPath(avatar)
        header.appendChild(image)
    }
    if (floor === 3 || floor === 49) {
        logTiebaFloorAvatarSelection(
            source, floorHeader, authorSource, avatar, floor, author, authorResult.source, content,
        )
    }
    const authorInfo = document.createElement('div')
    authorInfo.className = 'print-author-info'
    if (title) {
        const heading = document.createElement('h1')
        heading.className = 'print-title'
        heading.textContent = title
        section.appendChild(heading)
    }
    if (author) appendPrintText(authorInfo, 'span', 'print-author-name', author)
    if (isOriginalPoster) appendPrintText(authorInfo, 'span', 'print-original-poster', '楼主')
    if (badge) appendPrintText(authorInfo, 'span', 'print-author-badge', badge)
    const meta = document.createElement('div')
    meta.className = 'print-floor-meta'
    if (floor > 0) appendPrintText(meta, 'span', 'print-floor-number', `第 ${floor} 楼`)
    if (time) appendPrintText(meta, 'time', 'print-time', time)
    if (location) appendPrintText(meta, 'span', 'print-location', location)
    if (meta.childNodes.length > 0) authorInfo.appendChild(meta)
    if (authorInfo.childNodes.length > 0) header.appendChild(authorInfo)
    content.className = floor === 0 ? 'print-post-content' : 'print-floor-content'
    if (floor > 0 && header.childNodes.length > 0) {
        const lead = document.createElement('div')
        lead.className = 'print-floor-lead'
        lead.appendChild(header)
        const first = content.firstElementChild as HTMLElement | null
        const firstTextLength = (first?.textContent ?? '').replace(/\s+/g, '').length
        if (first && firstTextLength > 0 && firstTextLength <= 240 && !first.querySelector('img')) lead.appendChild(first)
        section.appendChild(lead)
    } else if (header.childNodes.length > 0) {
        section.appendChild(header)
    }
    const printReplies =
        replyElements.length > 0
            ? createTiebaPrintReplies(
                replyElements,
                floor,
            )
            : null

    /*
     * 正常回复结构生成后，
     * 删除错误进入正文的重复回复。
     */
    if (
        printReplies
    ) {
        removeDuplicatedRepliesFromFloorContent(
            content,
            printReplies,
        )
    }

    if (
        content.childNodes.length >
        0
    ) {
        section.appendChild(
            content,
        )
    }

    if (
        printReplies &&
        printReplies.childElementCount >
        0
    ) {
        section.appendChild(
            printReplies,
        )
    }
    return section
}

function findTiebaFloorContentSource(source: HTMLElement, excludedRoots: Set<HTMLElement>) {
    const selector = [
        ':scope > [data-content]', ':scope > [data-testid*="content" i]',
        ':scope > [class*="floor-content" i]', ':scope > [class*="post-content" i]',
        ':scope > [class*="floor-body" i]', ':scope > [class*="post-body" i]',
        '[data-testid*="content" i]', '[class*="floor-content" i]', '[class*="post-content" i]',
        '[class*="floor-body" i]', '[class*="post-body" i]', '[class*="content" i]',
    ].join(',')
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
            const textLength = (element.textContent ?? '').replace(/\s+/g, '').length
            if (textLength < 1 || textLength > 60_000) return false
            for (
                const excluded
                of excludedRoots
                ) {
                /*
                 * 候选本身就是排除区域，
                 * 或候选位于排除区域里面，
                 * 才需要排除。
                 *
                 * 候选包含楼中楼并不代表它不是正文容器。
                 * 后续正文遍历会单独跳过楼中楼节点。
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
        .map((element) => ({
            element,
            textLength: (element.textContent ?? '').replace(/\s+/g, '').length,
            specificity: /floor-content|post-content|floor-body|post-body/i.test(element.className) ? 10_000 : 0,
        }))
        .sort((left, right) => right.specificity + right.textLength - left.specificity - left.textLength)
    return candidates[0]?.element ?? source
}
