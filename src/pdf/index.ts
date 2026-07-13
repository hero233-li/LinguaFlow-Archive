import { waitForDelay, waitForNextPaint } from '../content/dom'
import type { PdfCaptureSession, PdfExportOptions, PdfExportResult, PdfReplyExpansionSummary } from './types'
import { capturePagePdfSections, collectTiebaReplyFingerprints, countTiebaReplyItems, createPdfCaptureSession, dispatchTiebaFullClick, extractTiebaFloorNumber, findTiebaFloorRootForElement, findTiebaNestedExpandButtons, findTiebaNestedReplyContainer, freezeBaseFloorSnapshots, getCapturedFloorNumbers, getLastCapturedFloor, isTiebaEndMarkerVisible, isTiebaNestedExpandLabel, logTiebaExpandCandidate, normalizeTiebaExpandLabel, refreshFinalUnexpandedNotices, resolveTiebaExpandClickTarget, updateFinalUnexpandedNotice, validatePdfCaptureIntegrity, waitForTiebaReplyExpansionChange } from './tieba'
import { capturePdfScrollPositions, cleanupPagePdfExport, getKnownPdfScrollContainers, getPdfDocumentHeight, installPagePdfStyles, logPagePdfDiagnostics, restorePdfScrollPositions, schedulePdfCleanup, waitForPrintableImages } from './print'


export async function preparePagePdfExport(options: PdfExportOptions): Promise<PdfExportResult> {
    cleanupPagePdfExport()
    const startedAt = Date.now()
    const controller = new AbortController()
    const globalDeadline = startedAt + 55_000
    const printReserveMs = 5_000
    let currentPhase = 'start'
    let controllerAbortedAt: number | null = null
    const hardTimeout = window.setTimeout(() => {
        controllerAbortedAt = Date.now()
        console.error('[PDF Export] global hard timeout', {controllerAbortedAt, currentPhase})
        controller.abort()
    }, Math.max(0, globalDeadline - Date.now()))
    getKnownPdfScrollContainers(true)
    const originalScrollX = window.scrollX
    const originalScrollY = window.scrollY
    const originalContainerScroll = capturePdfScrollPositions()
    let expandedControls = 0
    let loadSteps = 0
    let completedFully = true
    const captureSession = createPdfCaptureSession()
    let replyExpansion: PdfReplyExpansionSummary | null = null

    try {
        logPdfExportPhase('start', startedAt, captureSession)
        capturePagePdfSections(captureSession)
        if (options.autoLoad) {
            currentPhase = 'load-and-capture-all-floors'
            logPdfExportPhase('load-floors-start', startedAt, captureSession)
            const floorLoadDeadline = Math.min(startedAt + 30_000, globalDeadline - printReserveMs)
            const result = await loadLongPageForPdf(captureSession, controller.signal, floorLoadDeadline)
            expandedControls = result.expandedControls
            loadSteps = result.loadSteps
            completedFully = result.completedFully
            captureSession.floorLoadingCompleted = result.completedFully
            captureSession.floorNumbersBeforeExpansion = getCapturedFloorNumbers(captureSession)
            captureSession.endMarkerVisibleBeforeExpansion = isTiebaEndMarkerVisible()
            freezeBaseFloorSnapshots(captureSession)
            logPdfExportPhase('load-floors-end', startedAt, captureSession)
            if (options.expandComments && !controller.signal.aborted && Date.now() < globalDeadline - printReserveMs) {
                currentPhase = 'expand-nested-replies'
                logPdfExportPhase('expand-replies-start', startedAt, captureSession)
                try {
                    replyExpansion = await expandAllNestedRepliesForPdf(
                        captureSession, controller.signal, startedAt, globalDeadline - printReserveMs,
                    )
                } catch (error) {
                    console.warn('[PDF Export] expand replies failed; continuing with loaded content', error)
                }
                logPdfExportPhase('expand-replies-end', startedAt, captureSession)
            }
        } else if (options.expandComments) {
            expandedControls = expandVisiblePdfCommentControls(80)
        }

        if (!completedFully || controller.signal.aborted) {
            console.warn('[PDF Export] preparation incomplete; continuing to print current loaded content', {
                completedFully,
                timedOut: controller.signal.aborted,
            })
        }

        captureSession.floorNumbersAfterExpansion = getCapturedFloorNumbers(captureSession)
        captureSession.endMarkerVisibleAfterExpansion = isTiebaEndMarkerVisible()
        validatePdfCaptureIntegrity(captureSession, controllerAbortedAt, currentPhase)
        restorePdfScrollPositions(originalContainerScroll)
        window.scrollTo({left: originalScrollX, top: originalScrollY, behavior: 'instant'})
        await waitForDelay(240)
        await waitForPrintableImages(controller.signal.aborted ? 250 : 4_000)
        currentPhase = 'build-print-page'
        logPdfExportPhase('extract-start', startedAt, captureSession)
        capturePagePdfSections(captureSession)
        installPagePdfStyles(captureSession)
        await waitForNextPaint()
        logPdfExportPhase('extract-end', startedAt, captureSession)
        logPagePdfDiagnostics(captureSession)
        if (replyExpansion) console.info('[DeepSeek PDF] nested reply expansion summary', replyExpansion)

        const documentHeight = getPdfDocumentHeight()
        void chrome.runtime.sendMessage({
            type: 'PDF_EXPORT_PROGRESS',
            phase: 'printing',
            completed: 1,
            total: 1,
            documentHeight,
            expandedControls,
        })

        const afterPrint = () => cleanupPagePdfExport()
        window.addEventListener('afterprint', afterPrint, {once: true})
        schedulePdfCleanup()
        window.setTimeout(() => {
            try {
                logPdfExportPhase('print-start', startedAt, captureSession)
                logPdfExportPhase('print-called', startedAt, captureSession)
                window.print()
            } catch {
                cleanupPagePdfExport()
            }
        }, 280)

        return {
            documentHeight,
            expandedControls,
            loadSteps,
            completedFully,
            capturedFloorCount: Array.from(captureSession.sections.keys()).filter((key) => key.startsWith('floor:')).length,
            expectedFloorCount: captureSession.expectedFloorCount,
            capturedReplyCount: document.querySelectorAll('#deepseek-pdf-print-root .print-reply').length,
            contentImageCount: document.querySelectorAll(
                '#deepseek-pdf-print-root img[data-pdf-image-type="post-content-image"], #deepseek-pdf-print-root img[data-pdf-image-type="floor-content-image"], #deepseek-pdf-print-root img[data-pdf-image-type="reply-content-image"]',
            ).length,
            replyExpansion: replyExpansion ?? undefined,
        }
    } catch (error) {
        restorePdfScrollPositions(originalContainerScroll)
        window.scrollTo(originalScrollX, originalScrollY)
        cleanupPagePdfExport()
        throw error
    } finally {
        window.clearTimeout(hardTimeout)
    }
}

async function loadLongPageForPdf(
    captureSession: PdfCaptureSession,
    signal: AbortSignal,
    deadline: number,
) {
    const targets = getPagePdfScrollTargets().slice(0, 1)
    let expandedControls = 0
    let loadSteps = 0
    let completedFully = true

    for (let index = 0; index < targets.length; index += 1) {
        const result = await traversePagePdfScrollTarget(
            targets[index],
            index,
            targets.length,
            deadline,
            expandedControls,
            loadSteps,
            captureSession,
            signal,
        )
        expandedControls = result.expandedControls
        loadSteps = result.loadSteps
        if (!result.completedFully) {
            completedFully = false
            break
        }
    }

    return {expandedControls, loadSteps, completedFully}
}

async function traversePagePdfScrollTarget(
    target: HTMLElement,
    targetIndex: number,
    targetCount: number,
    deadline: number,
    initialExpanded: number,
    initialSteps: number,
    captureSession: PdfCaptureSession,
    signal: AbortSignal,
) {
    target.scrollTop = 0
    let expandedControls = initialExpanded
    let loadSteps = initialSteps
    await waitForDelay(260)
    capturePagePdfSections(captureSession, loadSteps)
    let stableBottomPasses = 0

    let unchangedFloorPasses = 0
    let previousFloorCount = captureSession.sections.size
    let previousLastFloor = getLastCapturedFloor(captureSession)
    while (!signal.aborted && Date.now() < deadline && loadSteps < 160) {
        capturePagePdfSections(captureSession, loadSteps)
        const expandedThisPass = 0

        const viewport = Math.max(320, target.clientHeight || window.innerHeight)
        const maximum = Math.max(0, target.scrollHeight - viewport)
        const current = target.scrollTop
        const atBottom = current >= maximum - 12

        if (!atBottom) {
            const next = Math.min(maximum, current + Math.max(280, viewport * 0.72))
            target.scrollTop = next
            stableBottomPasses = 0
            await waitForDelay(260)
            capturePagePdfSections(captureSession, loadSteps)
        } else {
            await waitForDelay(expandedThisPass > 0 ? 650 : 420)
            const nextMaximum = Math.max(0, target.scrollHeight - Math.max(320, target.clientHeight || viewport))
            const grew = nextMaximum > maximum + 24
            const lateExpanded = 0
            stableBottomPasses = grew || expandedThisPass > 0 || lateExpanded > 0
                ? 0
                : stableBottomPasses + 1
            if (grew) target.scrollTop = Math.min(nextMaximum, target.scrollTop + viewport * 0.72)
            if (stableBottomPasses >= 3 && isTiebaEndMarkerVisible()) {
                loadSteps += 1
                reportPagePdfLoadingProgress(
                    targetIndex + 1,
                    targetCount,
                    target,
                    expandedControls,
                    loadSteps,
                )
                return {expandedControls, loadSteps, completedFully: true}
            }
        }

        loadSteps += 1
        const floorCount = captureSession.sections.size
        const lastFloor = getLastCapturedFloor(captureSession)
        unchangedFloorPasses = floorCount === previousFloorCount && lastFloor === previousLastFloor
            ? unchangedFloorPasses + 1
            : 0
        previousFloorCount = floorCount
        previousLastFloor = lastFloor
        if (unchangedFloorPasses >= 3 && atBottom && isTiebaEndMarkerVisible()) {
            return {expandedControls, loadSteps, completedFully: true}
        }
        reportPagePdfLoadingProgress(
            targetIndex + Math.min(0.99, target.scrollTop / Math.max(1, maximum)),
            targetCount,
            target,
            expandedControls,
            loadSteps,
        )
    }

    return {expandedControls, loadSteps, completedFully: false}
}

function reportPagePdfLoadingProgress(
    completedTargets: number,
    targetCount: number,
    target: HTMLElement,
    expandedControls: number,
    loadSteps: number,
) {
    const percentage = Math.min(99, Math.max(1, Math.round((completedTargets / Math.max(1, targetCount)) * 100)))
    void chrome.runtime.sendMessage({
        type: 'PDF_EXPORT_PROGRESS',
        phase: 'loading',
        completed: percentage,
        total: 100,
        documentHeight: Math.max(getPdfDocumentHeight(), target.scrollHeight),
        expandedControls,
        loadSteps,
    })
}

function logPdfExportPhase(phase: string, startedAt: number, session: PdfCaptureSession) {
    console.info('[PDF Export]', {
        phase,
        elapsedMs: Date.now() - startedAt,
        scrollY: window.scrollY,
        floorCount: Array.from(session.sections.keys()).filter((key) => key.startsWith('floor:')).length,
        expandableCount: findTiebaNestedExpandButtons(new WeakSet<Element>(), false).length,
    })
}

function getPagePdfScrollTargets() {
    const scrollingElement = document.scrollingElement as HTMLElement | null
    const candidates = [
        ...(scrollingElement ? [scrollingElement] : []),
        ...getKnownPdfScrollContainers(true),
    ]
    return Array.from(new Set(candidates))
        .filter((element) => element.scrollHeight > Math.max(element.clientHeight, window.innerHeight) + 80)
        .sort(
            (left, right) =>
                right.scrollHeight - Math.max(right.clientHeight, window.innerHeight) -
                (left.scrollHeight - Math.max(left.clientHeight, window.innerHeight)),
        )
        .slice(0, 6)
}

function expandVisiblePdfCommentControls(limit: number) {
    const root = document.querySelector<HTMLElement>('main') ?? document.body
    if (!root) return 0
    const pattern = /(?:more|view|load|continue|show).{0,28}(?:repl(?:y|ies)|comments?|thread)|(?:更多|查看|加载|展开|显示).{0,16}(?:回复|评论)|继续.{0,8}(?:讨论|帖子)/i
    const collapsePattern = /(?:收起|折叠|隐藏|collapse|hide).{0,16}(?:回复|评论)?/i
    const selectors = [
        'button', '[role="button"]', '[onclick]',
        'a:not([href]), a[href="#"], a[href^="javascript:"]',
        '[class*="expand" i]', '[class*="more" i]', '[class*="reply" i]', '[class*="comment" i]',
    ].join(',')
    const candidateSet = new Set(Array.from(root.querySelectorAll<HTMLElement>(selectors)))
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let visitedTextNodes = 0
    let textNode: Node | null
    while ((textNode = walker.nextNode()) && visitedTextNodes < 2_500) {
        visitedTextNodes += 1
        const label = (textNode.nodeValue ?? '').replace(/\s+/g, ' ').trim()
        if (!label || label.length > 100 || !pattern.test(label) || collapsePattern.test(label)) continue
        const parent = textNode.parentElement
        if (!parent) continue
        const rect = parent.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0 || rect.bottom < -40 || rect.top > window.innerHeight + 40) {
            continue
        }
        candidateSet.add(parent.closest<HTMLElement>(selectors) ?? parent)
    }
    const candidates = Array.from(candidateSet)
        .filter((element) => {
            const label = `${element.getAttribute('aria-label') ?? ''} ${element.textContent ?? ''}`
                .replace(/\s+/g, ' ')
                .trim()
            if (isTiebaNestedExpandLabel(normalizeTiebaExpandLabel(element))) return false
            return label.length > 0 && label.length <= 100 && pattern.test(label) && !collapsePattern.test(label)
        })
        .sort((left, right) => (left.textContent?.length ?? 0) - (right.textContent?.length ?? 0))
    let expanded = 0
    const clickedLabels = new Set<string>()
    for (const button of candidates) {
        if (expanded >= limit) break
        if (
            button.dataset.deepseekPdfExpanded === 'true' ||
            (button instanceof HTMLButtonElement && button.disabled)
        ) continue
        const label = `${button.getAttribute('aria-label') ?? ''} ${button.textContent ?? ''}`
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase()
        if (clickedLabels.has(label)) continue
        const rect = button.getBoundingClientRect()
        if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            rect.bottom < -40 ||
            rect.top > window.innerHeight + 40
        ) continue
        button.dataset.deepseekPdfExpanded = 'true'
        button.click()
        clickedLabels.add(label)
        expanded += 1
    }
    return expanded
}

async function expandAllNestedRepliesForPdf(
    captureSession: PdfCaptureSession,
    signal: AbortSignal,
    exportStartedAt: number,
    expandDeadline: number,
): Promise<PdfReplyExpansionSummary> {
    const actionStates = new Map<string, { attempts: number; status: 'pending' | 'success' | 'failed' }>()
    const expansionsPerFloor = new Map<number | null, number>()
    const deadline = Math.min(Date.now() + 35_000, expandDeadline)
    const maxRounds = 20
    const actions: Array<{
        floorNumber: number | null
        buttonText: string
        beforeReplyCount: number
        afterReplyCount: number
        success: boolean
        timeout: boolean
        expandableButtonRemaining: number
    }> = []
    const replyCountBefore = countTiebaReplyItems(document)
    const expandableCountBefore = findTiebaNestedExpandButtons(new WeakSet<Element>(), false).length
    const targets = getPagePdfScrollTargets()
    let rounds = 0

    for (let round = 0; round < maxRounds && Date.now() < deadline && !signal.aborted; round += 1) {
        rounds = round + 1
        let clickedThisRound = 0
        for (const target of targets) {
            if (signal.aborted) break
            target.scrollTop = 0
            await waitForDelay(180)
            while (Date.now() < deadline && !signal.aborted) {
                // The same live DOM element may be reused after a partial expansion while
                // its label changes (for example 37 remaining -> 17 remaining). Only
                // suppress duplicate candidates in this scan, never across scans.
                const processedThisScan = new WeakSet<Element>()
                const buttons = findTiebaNestedExpandButtons(processedThisScan, true).slice(0, 20)
                for (const candidate of buttons) {
                    if (signal.aborted) break
                    processedThisScan.add(candidate)
                    const floorRoot = findTiebaFloorRootForElement(candidate)
                    const floorNumber = floorRoot ? extractTiebaFloorNumber(floorRoot) : null
                    if ((expansionsPerFloor.get(floorNumber) ?? 0) >= 20) continue
                    const buttonText = normalizeTiebaExpandLabel(candidate)
                    const replyContainer = floorRoot
                        ? findTiebaNestedReplyContainer(floorRoot, null, null)
                        : null
                    const beforeReplyCount = floorRoot ? countTiebaReplyItems(floorRoot) : countTiebaReplyItems(document)
                    const beforeFingerprints = floorRoot ? collectTiebaReplyFingerprints(floorRoot) : new Set<string>()
                    const actionKey = [floorNumber ?? '', buttonText, beforeFingerprints.size].join('|')
                    const state = actionStates.get(actionKey)
                    if (state?.status === 'success' || state?.status === 'failed' || (state?.attempts ?? 0) >= 2) continue
                    const clickTarget = resolveTiebaExpandClickTarget(candidate)
                    logTiebaExpandCandidate(candidate, clickTarget, floorNumber)
                    console.info('[PDF Export]', {
                        phase: 'expand-replies-action',
                        floorNumber,
                        buttonText,
                        actionKey,
                        elapsedMs: Date.now() - exportStartedAt,
                        scrollY: window.scrollY,
                    })
                    const effectiveClickTarget = clickTarget ?? candidate
                    effectiveClickTarget.scrollIntoView({block: 'center', behavior: 'instant'})
            await waitForDelay(120)
                    effectiveClickTarget.click()
                    clickedThisRound += 1
                    let attempts = 1
                    let change = await waitForTiebaReplyExpansionChange(
                        floorRoot,
                        replyContainer,
                        candidate,
                        buttonText,
                        beforeReplyCount,
                        beforeFingerprints,
                        Math.min(3_000, Math.max(0, deadline - Date.now())),
                        signal,
                    )
                    if (!change.success && !signal.aborted) {
                        attempts = 2
                        dispatchTiebaFullClick(effectiveClickTarget)
                        change = await waitForTiebaReplyExpansionChange(
                            floorRoot,
                            replyContainer,
                            candidate,
                            buttonText,
                            beforeReplyCount,
                            beforeFingerprints,
                            Math.min(2_500, Math.max(0, deadline - Date.now())),
                            signal,
                        )
                    }
                    actionStates.set(actionKey, {
                        attempts,
                        status: change.success ? 'success' : 'failed',
                    })
                    if (change.success) expansionsPerFloor.set(floorNumber, (expansionsPerFloor.get(floorNumber) ?? 0) + 1)
                    if (!change.success && !change.timeout && !/\d+/.test(buttonText)) {
                        // Tieba sometimes leaves the generic expand control mounted after the
                        // final reply. A verified no-change click means the thread is exhausted,
                        // not that PDF data is incomplete.
                        captureSession.exhaustedReplyFloors.add(floorNumber)
                    }
                    const afterReplyCount = change.afterReplyCount
                    const remainingForFloor = floorRoot
                        ? findTiebaNestedExpandButtons(new WeakSet<Element>(), false, floorRoot).length
                        : 0
                    actions.push({
                        floorNumber,
                        buttonText,
                        beforeReplyCount,
                        afterReplyCount,
                        success: change.success,
                        timeout: change.timeout,
                        expandableButtonRemaining: remainingForFloor,
                    })
                    updateFinalUnexpandedNotice(
                        captureSession,
                        floorNumber,
                        floorRoot,
                        change.success ? '' : signal.aborted ? 'timeout-aborted' : 'click-no-new-replies',
                    )
                    if (captureSession.exhaustedReplyFloors.has(floorNumber)) {
                        captureSession.unexpandedReplyNotices = captureSession.unexpandedReplyNotices
                            .filter((item) => item.floorNumber !== floorNumber)
                    }
                    console.info('[DeepSeek PDF] nested reply expansion', {
                        actionKey,
                        floorNumber,
                        buttonText,
                        replyCountBefore: beforeReplyCount,
                        replyCountAfter: afterReplyCount,
                        expandableButtonRemaining: remainingForFloor,
                        clickTargetTag: effectiveClickTarget.tagName,
                        clickTargetClass: effectiveClickTarget.className?.toString() ?? '',
                        clickTargetWasFallback: clickTarget === null,
                        clickDispatched: true,
                        addedReplyCount: change.addedFingerprints.length,
                        addedFingerprints: change.addedFingerprints,
                        buttonStillExists: candidate.isConnected,
                        sameCandidateElementAfterExpansion: candidate.isConnected,
                        buttonLabelBefore: buttonText,
                        buttonLabelAfter: candidate.isConnected ? normalizeTiebaExpandLabel(candidate) : '',
                        success: change.success,
                        failureReason: change.success ? '' : signal.aborted ? 'aborted' : 'reply-count-not-increased',
                    })
                    capturePagePdfSections(captureSession)
                }
                const viewport = Math.max(320, target.clientHeight || window.innerHeight)
                const maximum = Math.max(0, target.scrollHeight - viewport)
                if (target.scrollTop >= maximum - 12) break
                target.scrollTop = Math.min(maximum, target.scrollTop + Math.max(280, viewport * 0.75))
                await waitForDelay(180)
            }
        }
        if (clickedThisRound === 0) break
    }
    await waitForDelay(350)
    capturePagePdfSections(captureSession)
    refreshFinalUnexpandedNotices(captureSession)
    const expandableCountAfter = findTiebaNestedExpandButtons(new WeakSet<Element>(), false).length
    const summary = {
        rounds,
        expandableCountBefore,
        expandedCount: actions.filter((action) => action.success).length,
        failedCount: actions.filter((action) => !action.success).length,
        expandableCountAfter,
        replyCountBefore,
        replyCountAfter: countTiebaReplyItems(document),
        floors: actions.map((action) => ({
            floorNumber: action.floorNumber,
            buttonText: action.buttonText,
            replyCountBefore: action.beforeReplyCount,
            replyCountAfter: action.afterReplyCount,
            expandableButtonRemaining: action.expandableButtonRemaining,
            success: action.success,
            timeout: action.timeout,
        })),
    }
    console.info('[DeepSeek PDF] nested reply expansion actions', actions)
    if (expandableCountAfter > 0 || summary.failedCount > 0) {
        console.warn('[DeepSeek PDF] 仍有楼中楼回复未能展开', summary)
    }
    return summary
}
