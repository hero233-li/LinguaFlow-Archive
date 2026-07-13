import type { PdfCaptureSession, PdfOwnershipType, PdfScrollPosition } from './types'
import { waitForDelay } from '../content/dom'
import { getCapturedFloorNumbers, getLastCapturedFloor } from './tieba'

let pdfCleanupTimer: number | null = null
let pdfKnownScrollContainers: HTMLElement[] = []

export function schedulePdfCleanup() {
    if (pdfCleanupTimer !== null) window.clearTimeout(pdfCleanupTimer)
    pdfCleanupTimer = window.setTimeout(() => cleanupPagePdfExport(), 120_000)
}

export function logPagePdfDiagnostics(session: PdfCaptureSession) {
    const root = document.getElementById('deepseek-pdf-print-root')
    if (!root) return
    root.classList.add('deepseek-pdf-diagnosing')
    void root.offsetHeight
    const floorNodes = Array.from(root.querySelectorAll<HTMLElement>('[data-pdf-floor]'))
    const replyCount = Array.from(root.querySelectorAll<HTMLElement>('[data-pdf-reply-count]'))
        .reduce((total, element) => total + Number(element.dataset.pdfReplyCount ?? 0), 0)
    const rootStyle = getComputedStyle(root)
    const floorIds = floorNodes.map((element) => Number(element.dataset.pdfFloor)).filter(Number.isFinite)
    const duplicateFloorIds = floorIds.filter((floor, index) => floorIds.indexOf(floor) !== index)
    const firstFloor = floorIds[0]
    const lastFloor = floorIds[floorIds.length - 1]
    console.groupCollapsed('[DeepSeek PDF] print diagnostics')
    console.info('summary', {
        mode: session.tieba ? 'tieba-structured-snapshot' : 'generic-clone',
        childCount: root.childElementCount,
        floorCount: floorNodes.length,
        replyCount,
        scrollHeight: root.scrollHeight,
        clientHeight: root.clientHeight,
        computedStyle: pickPdfComputedStyle(rootStyle),
    })
    console.info('content integrity', {
        expectedFloorCount: session.expectedFloorCount ?? null,
        capturedSectionCount: session.sections.size,
        generatedPrintFloorCount: floorNodes.length,
        firstFloor: firstFloor ?? null,
        lastFloor: lastFloor ?? null,
        floorIds,
        duplicateFloorIds,
        missingFloorIds: '未根据楼层号跳跃推断；只看楼主模式允许编号不连续',
        capturedFloorNumbers: getCapturedFloorNumbers(session),
        scrollWindows: session.scrollWindows,
        unexpandedReplyNotices: session.unexpandedReplyNotices,
    })
    console.table(floorNodes.map((element, index) => {
        const rect = element.getBoundingClientRect()
        const authorName = element.dataset.pdfAuthor ?? ''
        const location = element.dataset.pdfLocation ?? ''
        const floorContent = element.dataset.pdfContentPreview ?? ''
        return {
            index,
            floor: element.dataset.pdfFloor ?? '',
            text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
            offsetTop: element.offsetTop,
            offsetHeight: element.offsetHeight,
            rectTop: Math.round(rect.top),
            rectHeight: Math.round(rect.height),
            floorId: element.dataset.pdfFloorId ?? '',
            author: authorName,
            location,
            contentPreview: floorContent.slice(0, 50),
            contentContainsAuthorName: Boolean(authorName && floorContent.includes(authorName)),
            contentContainsLocation: Boolean(location && floorContent.includes(location)),
            imageCount: element.querySelectorAll('.print-floor-content .print-content-image').length,
            nestedReplyCount: element.querySelectorAll('.print-reply').length,
            ...pickPdfComputedStyle(getComputedStyle(element)),
        }
    }))
    const replyNodes = Array.from(root.querySelectorAll<HTMLElement>('.print-reply'))
    console.table(replyNodes.map((element) => ({
        replyId: element.dataset.pdfReplyId ?? '',
        parentFloorId: element.closest<HTMLElement>('.print-floor')?.dataset.pdfFloorId ?? '',
        parentFloorNumber: element.dataset.pdfParentFloor ?? '',
        author: element.querySelector('.print-reply-author')?.textContent ?? '',
        location: element.dataset.pdfLocation ?? '',
        contentPreview: (element.querySelector('.print-reply-content')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50),
    })))
    const diagnosticFloors = new Set([2, 3, 4, 5, 31, 49, 75, 76, 78, 79])
    const structuredDiagnostics = floorNodes.filter((element) => diagnosticFloors.has(Number(element.dataset.pdfFloor)))
        .map((element) => {
            const authorName = element.dataset.pdfAuthor ?? ''
            const location = element.dataset.pdfLocation ?? ''
            const content = element.dataset.pdfContentPreview ?? ''
            return {
                floorNumber: Number(element.dataset.pdfFloor),
                authorName,
                location,
                contentPreview: content.slice(0, 160),
                contentLength: Number(element.dataset.pdfContentLength ?? content.length),
                contentSourcePath: element.dataset.pdfContentSourcePath ?? '',
                contentContainsAuthorName: Boolean(authorName && content.includes(authorName)),
                contentContainsLocation: Boolean(location && content.includes(location)),
                replies: Array.from(element.querySelectorAll<HTMLElement>('.print-reply')).map((reply) => ({
                    id: reply.dataset.pdfReplyId ?? '',
                    authorName: reply.dataset.pdfAuthor ?? '',
                    location: reply.dataset.pdfLocation ?? '',
                    textPreview: (reply.querySelector('.print-reply-content')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
                    contentSourcePath: reply.dataset.pdfContentSourcePath ?? '',
                })),
            }
        })
    console.info('target floor structured JSON', JSON.stringify(structuredDiagnostics, null, 2))
    console.info('structure anomalies', {
        floorsContainingOwnAuthor: structuredDiagnostics.filter((floor) => floor.contentContainsAuthorName).map((floor) => floor.floorNumber),
        floorsContainingLocation: structuredDiagnostics.filter((floor) => floor.contentContainsLocation).map((floor) => floor.floorNumber),
        floorsPossiblyContainingReplyText: structuredDiagnostics.filter((floor) => floor.replies.some((reply) =>
            reply.textPreview.length >= 6 && floor.contentPreview.includes(reply.textPreview.slice(0, 40)),
        )).map((floor) => floor.floorNumber),
        repliesWithoutAuthor: replyNodes.filter((reply) => !(reply.dataset.pdfAuthor ?? '').trim()).map((reply) => reply.dataset.pdfReplyId),
        repliesWithoutContent: replyNodes.filter((reply) => !(reply.querySelector('.print-reply-content')?.textContent ?? '').trim()).map((reply) => reply.dataset.pdfReplyId),
    })
    const ownership: Array<{
        sourceNodeId: string
        sourceDomPath: string
        ownerFloorId: string
        ownerReplyId: string
        type: PdfOwnershipType
    }> = []
    floorNodes.forEach((floor) => {
        const floorId = floor.dataset.pdfFloorId ?? ''
        const add = (path: string | undefined, type: PdfOwnershipType) => {
            if (path) ownership.push({
                sourceNodeId: path,
                sourceDomPath: path,
                ownerFloorId: floorId,
                ownerReplyId: '',
                type
            })
        }
        add(floor.dataset.pdfAuthorSourcePath, 'floor-author')
        add(floor.dataset.pdfMetadataSourcePath, 'floor-metadata')
        add(floor.dataset.pdfContentSourcePath, 'floor-content')
        floor.querySelectorAll<HTMLImageElement>('img[data-pdf-image-type="floor-content-image"]').forEach((image) =>
            add(image.dataset.pdfSourcePath, 'floor-image'),
        )
        floor.querySelectorAll<HTMLElement>('.print-reply').forEach((reply) => {
            const replyId = reply.dataset.pdfReplyId ?? ''
            const addReply = (path: string | undefined, type: PdfOwnershipType) => {
                if (path) ownership.push({
                    sourceNodeId: path,
                    sourceDomPath: path,
                    ownerFloorId: floorId,
                    ownerReplyId: replyId,
                    type
                })
            }
            addReply(reply.dataset.pdfAuthorSourcePath, 'reply-author')
            addReply(reply.dataset.pdfMetadataSourcePath, 'reply-metadata')
            addReply(reply.dataset.pdfContentSourcePath, 'reply-content')
            reply.querySelectorAll<HTMLImageElement>('img[data-pdf-image-type="reply-content-image"]').forEach((image) =>
                addReply(image.dataset.pdfSourcePath, 'reply-image'),
            )
        })
    })
    const ownershipByPath = new Map<string, typeof ownership>()
    ownership.forEach((item) => ownershipByPath.set(item.sourceDomPath, [...(ownershipByPath.get(item.sourceDomPath) ?? []), item]))
    const ownershipConflicts = Array.from(ownershipByPath.entries())
        .filter(([, owners]) => new Set(owners.map((owner) => `${owner.ownerFloorId}|${owner.ownerReplyId}|${owner.type}`)).size > 1)
    console.info('source node ownership', ownership)
    if (ownershipConflicts.length > 0) console.error('[DeepSeek PDF] duplicate source ownership', ownershipConflicts)
    const imageNodes = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-pdf-image-type]'))
    const imageKeys = imageNodes.map((image) =>
        `${image.dataset.pdfFloor}|${image.dataset.pdfReplyId}|${image.dataset.pdfImageType}|${image.dataset.pdfSourcePath}`,
    )
    const duplicateImageKeys = imageKeys.filter((key, index) => imageKeys.indexOf(key) !== index)
    console.info('image integrity', {
        totalImages: imageNodes.length,
        floorContentImages: imageNodes.filter((image) => image.dataset.pdfImageType === 'floor-content-image' || image.dataset.pdfImageType === 'post-content-image').length,
        replyContentImages: imageNodes.filter((image) => image.dataset.pdfImageType === 'reply-content-image').length,
        avatarImages: imageNodes.filter((image) => /avatar$/.test(image.dataset.pdfImageType ?? '')).length,
        suspectedDuplicateImageNodeCount: new Set(duplicateImageKeys).size,
        unknownImageCount: imageNodes.filter((image) => !image.dataset.pdfImageType).length,
    })
    console.table(imageNodes.map((image, index) => ({
        printIndex: index,
        floorId: image.closest<HTMLElement>('.print-floor')?.dataset.pdfFloorId ?? 'post',
        floorNumber: image.dataset.pdfFloor ?? '',
        replyId: image.dataset.pdfReplyId ?? '',
        sourceType: image.dataset.pdfImageType ?? '',
        src: image.dataset.pdfOriginalSrc || image.src,
        currentSrc: image.dataset.pdfCurrentSrc || image.currentSrc,
        sourcePath: image.dataset.pdfSourcePath ?? '',
        printClass: image.className,
        finalWidth: getComputedStyle(image).width,
        finalHeight: getComputedStyle(image).height,
    })))
    const suspicious = Array.from(root.querySelectorAll<HTMLElement>('*'))
        .filter((element) => {
            const style = getComputedStyle(element)
            return element.offsetHeight > 1_200 || style.contentVisibility === 'auto' ||
                style.transform !== 'none' || style.contain !== 'none'
        })
        .slice(0, 80)
        .map((element, index) => ({
            index,
            tag: element.tagName.toLowerCase(),
            text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
            offsetTop: element.offsetTop,
            offsetHeight: element.offsetHeight,
            ...pickPdfComputedStyle(getComputedStyle(element)),
        }))
    console.table(suspicious)
    console.table(Array.from(root.querySelectorAll<HTMLElement>('svg, img, [class*="icon" i]'))
        .filter((element) => {
            const style = getComputedStyle(element)
            return Number.parseFloat(style.width) > 96 || Number.parseFloat(style.height) > 96 || element.tagName === 'SVG'
        })
        .slice(0, 80)
        .map((element) => {
            const style = getComputedStyle(element)
            return {
                tagName: element.tagName,
                className: element.className?.toString() ?? '',
                outerHTML: element.outerHTML.slice(0, 500),
                width: style.width,
                height: style.height,
                fontSize: style.fontSize,
                viewBox: element instanceof SVGElement ? element.getAttribute('viewBox') : null,
                svgWidth: element instanceof SVGElement ? element.getAttribute('width') : null,
                svgHeight: element instanceof SVGElement ? element.getAttribute('height') : null,
            }
        }))
    console.groupEnd()
    root.classList.remove('deepseek-pdf-diagnosing')
}

function pickPdfComputedStyle(style: CSSStyleDeclaration) {
    return {
        display: style.display,
        visibility: style.visibility,
        position: style.position,
        height: style.height,
        minHeight: style.minHeight,
        maxHeight: style.maxHeight,
        overflow: style.overflow,
        overflowY: style.overflowY,
        transform: style.transform,
        contentVisibility: style.contentVisibility,
        contain: style.contain,
        containIntrinsicSize: style.containIntrinsicSize,
        breakBefore: style.breakBefore,
        breakAfter: style.breakAfter,
        breakInside: style.breakInside,
        pageBreakBefore: style.pageBreakBefore,
        pageBreakAfter: style.pageBreakAfter,
        pageBreakInside: style.pageBreakInside,
    }
}

export function installPagePdfStyles(captureSession: PdfCaptureSession) {
    createPagePdfPrintRoot(captureSession)
    const style = document.createElement('style')
    style.id = 'deepseek-pdf-export-style'
    style.textContent = `
    @page { size: A4 portrait; margin: 12mm 11mm 14mm; }
    #deepseek-pdf-print-root { display: none; }
    #deepseek-pdf-print-root.deepseek-pdf-diagnosing {
      display: block !important;
      position: absolute !important;
      visibility: hidden !important;
      left: -100000px !important;
      top: 0 !important;
      width: 794px !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
      contain: none !important;
    }
    #deepseek-pdf-print-root.deepseek-pdf-diagnosing .print-avatar {
      width: 32px !important;
      height: 32px !important;
      object-fit: cover !important;
    }
    @media print {
      html.deepseek-pdf-export,
      html.deepseek-pdf-export body {
        width: auto !important;
        min-width: 0 !important;
        max-width: none !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        background: #fff !important;
        color: #111 !important;
        print-color-adjust: exact !important;
        -webkit-print-color-adjust: exact !important;
      }
      html.deepseek-pdf-export body { margin: 0 !important; }
      html.deepseek-pdf-export body > :not(#deepseek-pdf-print-root) {
        display: none !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root {
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: none !important;
        height: auto !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible !important;
        position: static !important;
        contain: none !important;
        color: #111 !important;
        background: #fff !important;
        font-size: 11pt !important;
        line-height: 1.6 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root,
      html.deepseek-pdf-export #deepseek-pdf-print-root * {
        box-sizing: border-box !important;
        max-width: 100% !important;
        content-visibility: visible !important;
        overflow-wrap: anywhere !important;
        word-break: break-word !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-document {
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 !important;
        overflow: visible !important;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif !important;
        font-size: 10.5pt !important;
        line-height: 1.65 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-summary,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor {
        display: block !important;
        position: static !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 14px 0 !important;
        overflow: visible !important;
        transform: none !important;
        contain: none !important;
        content-visibility: visible !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-summary {
        padding-top: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor {
        border-bottom: 1px solid #ddd !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-title {
        margin: 0 0 12px !important;
        font-size: 20px !important;
        line-height: 1.4 !important;
        font-weight: 700 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-header,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-header {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        height: auto !important;
        min-height: 0 !important;
        margin: 0 0 8px !important;
        break-inside: avoid-page !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-header {
        break-after: avoid-page !important;
        page-break-after: avoid !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-lead {
        display: block !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        break-inside: avoid-page !important;
        page-break-inside: avoid !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-lead > p {
        margin: 0 0 7px !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-avatar {
        display: block !important;
        width: 32px !important;
        height: 32px !important;
        min-width: 32px !important;
        max-width: 32px !important;
        flex: 0 0 32px !important;
        border-radius: 50% !important;
        object-fit: cover !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-author-info {
        display: block !important;
        align-items: baseline !important;
        min-width: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-author-name {
        font-weight: 600 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-author-badge,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-original-poster {
        display: inline-block !important;
        margin-left: 8px !important;
        color: #2563eb !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-meta {
        display: block !important;
        margin-top: 2px !important;
        color: #6b7280 !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-number::after {
        content: " · ";
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-time:not(:last-child)::after {
        content: " · ";
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-location {
        color: #6b7280 !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-time {
        color: #6b7280 !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-content,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-content {
        display: block !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        white-space: normal !important;
        overflow-wrap: anywhere !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-content p,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-content p {
        margin: 0 0 0.65em !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-content p:last-child,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-content p:last-child {
        margin-bottom: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-content-pre-line {
        white-space: pre-wrap !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-content-image {
        display: block !important;
        max-width: 100% !important;
        width: auto !important;
        height: auto !important;
        margin: 8px 0 !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-replies {
        display: block !important;
        margin: 10px 0 0 40px !important;
        padding: 4px 0 4px 12px !important;
        border-left: 2px solid #e5e7eb !important;
        color: #374151 !important;
        font-size: 9.5pt !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply {
        display: flex !important;
        align-items: flex-start !important;
        gap: 7px !important;
        height: auto !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 5px 0 !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply.is-short {
        break-inside: avoid-page !important;
        page-break-inside: avoid !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-avatar {
        display: block !important;
        width: 20px !important;
        height: 20px !important;
        min-width: 20px !important;
        max-width: 20px !important;
        flex: 0 0 20px !important;
        border-radius: 50% !important;
        object-fit: cover !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-main {
        min-width: 0 !important;
        flex: 1 1 auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-author {
        display: inline !important;
        margin-right: 6px !important;
        font-weight: 600 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-target {
        display: inline !important;
        margin-right: 4px !important;
        color: #6b7280 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-header {
        display: block !important;
        margin: 0 0 2px !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-meta {
        display: block !important;
        margin: 0 0 3px !important;
        color: #9ca3af !important;
        font-size: 8pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-time,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-location {
        display: inline !important;
        margin-left: 5px !important;
        color: #9ca3af !important;
        font-size: 8pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-content,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-content p {
        display: block !important;
        margin: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-images {
        display: block !important;
        margin-top: 4px !important;
        break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-document,
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-section {
        display: block !important;
        position: static !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 !important;
        overflow: visible !important;
        transform: none !important;
        contain: none !important;
        content-visibility: visible !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-section {
        padding: 0 0 7mm !important;
        border-bottom: 1px solid #e5e7eb;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root > .deepseek-pdf-content {
        margin: 0 !important;
        padding: 0 !important;
      }
    html.deepseek-pdf-export
    #deepseek-pdf-print-root
    :not(pre)
    :not(code)
    :not(.print-content-pre-line) {
      white-space:
        normal !important;
    }
    html.deepseek-pdf-export
    #deepseek-pdf-print-root
    .print-content-pre-line {
      white-space:
        pre-wrap !important;
    }
      html.deepseek-pdf-export #deepseek-pdf-print-root > .deepseek-pdf-content,
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-expand {
        display: block !important;
        position: static !important;
        inset: auto !important;
        transform: none !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        contain: none !important;
        content-visibility: visible !important;
        zoom: 1 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-flatten,
      html.deepseek-pdf-export #deepseek-pdf-print-root [style*="translateY"],
      html.deepseek-pdf-export #deepseek-pdf-print-root [style*="translate3d"] {
        position: static !important;
        inset: auto !important;
        top: auto !important;
        right: auto !important;
        bottom: auto !important;
        left: auto !important;
        transform: none !important;
        float: none !important;
        zoom: 1 !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        contain: none !important;
        content-visibility: visible !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root nav,
      html.deepseek-pdf-export #deepseek-pdf-print-root aside,
      html.deepseek-pdf-export #deepseek-pdf-print-root form,
      html.deepseek-pdf-export #deepseek-pdf-print-root input,
      html.deepseek-pdf-export #deepseek-pdf-print-root textarea,
      html.deepseek-pdf-export #deepseek-pdf-print-root select,
      html.deepseek-pdf-export #deepseek-pdf-print-root button,
      html.deepseek-pdf-export #deepseek-pdf-print-root video,
      html.deepseek-pdf-export #deepseek-pdf-print-root audio,
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-remove {
        display: none !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root img,
      html.deepseek-pdf-export #deepseek-pdf-print-root svg,
      html.deepseek-pdf-export #deepseek-pdf-print-root canvas {
        max-width: 100% !important;
        height: auto !important;
        break-inside: avoid;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root p,
      html.deepseek-pdf-export #deepseek-pdf-print-root li,
      html.deepseek-pdf-export #deepseek-pdf-print-root blockquote {
        orphans: 3;
        widows: 3;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root figure,
      html.deepseek-pdf-export #deepseek-pdf-print-root table {
        break-inside: avoid-page;
        max-width: 100% !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root h1,
      html.deepseek-pdf-export #deepseek-pdf-print-root h2,
      html.deepseek-pdf-export #deepseek-pdf-print-root h3 {
        break-after: avoid-page;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root pre,
      html.deepseek-pdf-export #deepseek-pdf-print-root code {
        white-space: pre-wrap !important;
        overflow-wrap: anywhere !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root a {
        color: inherit !important;
        text-decoration: none !important;
      }
    }
  `
    document.getElementById(style.id)?.remove()
    document.head.appendChild(style)
    document.documentElement.classList.add('deepseek-pdf-export')
}

function createPagePdfPrintRoot(captureSession: PdfCaptureSession) {
    document.getElementById('deepseek-pdf-print-root')?.remove()
    const root = document.createElement('div')
    root.id = 'deepseek-pdf-print-root'
    if (captureSession.tieba && captureSession.sections.size > 0) {
        const documentNode = document.createElement('article')
        documentNode.className = 'deepseek-pdf-static-document'
        if (!captureSession.floorLoadingCompleted || !captureSession.endMarkerVisibleBeforeExpansion) {
            const warning = document.createElement('div')
            warning.className = 'print-unexpanded-notice print-floor-loading-warning'
            warning.textContent = `【帖子楼层未加载完整，本次 PDF 最后捕获至第 ${getLastCapturedFloor(captureSession)} 楼】`
            documentNode.appendChild(warning)
            console.warn(`[PDF Export] 楼层加载未完成，当前只保存到第 ${getLastCapturedFloor(captureSession)} 楼。`)
        }
        Array.from(captureSession.sections.values())
            .sort((left, right) => left.order - right.order)
            .forEach((section) => {
                const notice = captureSession.unexpandedReplyNotices.find((item) => item.floorNumber === section.order)
                if (notice) {
                    const element = document.createElement('div')
                    element.className = 'print-unexpanded-notice'
                    const remaining = /展开\s*(\d+)\s*条回复/.exec(notice.label)?.[1]
                    element.textContent = remaining
                        ? `【仍有 ${remaining} 条回复未能展开，本次 PDF 内容可能不完整】`
                        : `【${notice.label} 未能展开，本次 PDF 内容可能不完整】`
                    section.node.appendChild(element)
                }
                documentNode.appendChild(section.node)
            })
        root.appendChild(documentNode)
        document.body.appendChild(root)
        return
    }
    const source = selectPagePdfContentRoot()
    const markedElements = markPagePdfCloneLayout(source)
    const clone = source.cloneNode(true) as HTMLElement
    markedElements.forEach((element) => {
        element.classList.remove('deepseek-pdf-expand', 'deepseek-pdf-flatten')
    })

    clone.classList.add('deepseek-pdf-content')
    prunePagePdfClone(clone)
    root.appendChild(clone)
    document.body.appendChild(root)
}

function selectPagePdfContentRoot() {
    const candidates = new Set<HTMLElement>()
    document.querySelectorAll<HTMLElement>(
        'main, [role="main"], article, [class*="thread" i], [class*="post-list" i], [class*="content" i], [class*="main" i], [id*="content" i], [id*="main" i]',
    ).forEach((element) => candidates.add(element))
    getKnownPdfScrollContainers(true).forEach((element) => candidates.add(element))

    let best: HTMLElement | null = null
    let bestScore = Number.NEGATIVE_INFINITY
    for (const element of Array.from(candidates).slice(0, 1_200)) {
        const textLength = (element.textContent ?? '').replace(/\s+/g, '').length
        if (textLength < 180) continue
        const rect = element.getBoundingClientRect()
        if (rect.width < 280) continue
        const widthRatio = rect.width / Math.max(1, window.innerWidth)
        if (widthRatio < 0.32 && !element.matches('main, [role="main"]')) continue
        const centerDistance = Math.abs(rect.left + rect.width / 2 - window.innerWidth / 2) / window.innerWidth
        const semanticBonus = element.matches('main, [role="main"]') ? 45_000 : 0
        const columnBonus = widthRatio >= 0.34 && widthRatio <= 0.82 ? 28_000 : 0
        const oversizedPenalty = widthRatio > 0.94 ? 24_000 : 0
        const score =
            Math.min(textLength, 120_000) +
            Math.min(element.scrollHeight, 80_000) * 0.12 +
            semanticBonus +
            columnBonus -
            oversizedPenalty -
            centerDistance * 22_000
        if (score <= bestScore) continue
        best = element
        bestScore = score
    }
    return best ?? document.querySelector<HTMLElement>('main, [role="main"]') ?? document.body
}

function markPagePdfCloneLayout(source: HTMLElement) {
    const marked: HTMLElement[] = []
    const sourceWidth = Math.max(1, source.getBoundingClientRect().width)
    const elements = [source, ...Array.from(source.querySelectorAll<HTMLElement>('*')).slice(0, 6_000)]
    for (const element of elements) {
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        const oversized =
            element.scrollHeight > element.clientHeight + 80 ||
            rect.height > Math.max(window.innerHeight * 1.5, 1_400)
        if (oversized) {
            element.classList.add('deepseek-pdf-expand')
            marked.push(element)
        }
        const translated = style.transform !== 'none'
        const positioned = style.position === 'absolute' || style.position === 'fixed'
        if (
            (translated && (style.position !== 'static' || rect.width >= sourceWidth * 0.42)) ||
            (positioned && rect.width >= sourceWidth * 0.42)
        ) {
            element.classList.add('deepseek-pdf-flatten')
            if (!marked.includes(element)) marked.push(element)
        }
    }
    return marked
}

function prunePagePdfClone(clone: HTMLElement) {
    clone.querySelectorAll<HTMLElement>(
        [
            'script', 'style', 'template', 'noscript',
            'nav', 'aside', 'form', 'dialog',
            '[role="banner"]', '[role="navigation"]', '[role="complementary"]',
            '[aria-label*="Advertisement" i]', '[data-testid*="advert" i]', '[data-testid*="ad-" i]',
            '[class*="sidebar" i]', '[class*="side-bar" i]', '[class*="left-nav" i]', '[class*="right-panel" i]',
            'shreddit-ad-post',
        ].join(','),
    ).forEach((element) => element.remove())
    clone.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        image.loading = 'eager'
        image.removeAttribute('srcset')
    })
    clone.querySelectorAll<HTMLElement>('[hidden], [aria-hidden="true"]').forEach((element) =>
        element.classList.add('deepseek-pdf-remove'),
    )
}

export function findPdfScrollContainers() {
    const result: HTMLElement[] = []
    const elements = Array.from(document.body?.querySelectorAll<HTMLElement>('*') ?? []).slice(0, 5_000)
    for (const element of elements) {
        if (element.scrollHeight <= element.clientHeight + 80) continue
        const overflowY = getComputedStyle(element).overflowY
        if (overflowY !== 'auto' && overflowY !== 'scroll') continue
        result.push(element)
    }
    return result
        .sort((left, right) => right.scrollHeight - left.scrollHeight)
        .slice(0, 12)
}

export function capturePdfScrollPositions(): PdfScrollPosition[] {
    return getKnownPdfScrollContainers().map((element) => ({
        element,
        scrollTop: element.scrollTop,
        scrollLeft: element.scrollLeft,
    }))
}

export function restorePdfScrollPositions(positions: PdfScrollPosition[]) {
    for (const position of positions) {
        if (!position.element.isConnected) continue
        position.element.scrollTop = position.scrollTop
        position.element.scrollLeft = position.scrollLeft
    }
}

export function getKnownPdfScrollContainers(refresh = false) {
    if (refresh || pdfKnownScrollContainers.length === 0) {
        pdfKnownScrollContainers = findPdfScrollContainers()
    } else {
        pdfKnownScrollContainers = pdfKnownScrollContainers.filter((element) => element.isConnected)
    }
    return pdfKnownScrollContainers
}

export function cleanupPagePdfExport() {
    if (pdfCleanupTimer !== null) {
        window.clearTimeout(pdfCleanupTimer)
        pdfCleanupTimer = null
    }
    document.getElementById('deepseek-pdf-print-root')?.remove()
    document.getElementById('deepseek-pdf-export-style')?.remove()
    document.documentElement.classList.remove('deepseek-pdf-export')
    document.querySelectorAll('.deepseek-pdf-hide').forEach((element) =>
        element.classList.remove('deepseek-pdf-hide'),
    )
    document.querySelectorAll('.deepseek-pdf-scroll-container').forEach((element) =>
        element.classList.remove('deepseek-pdf-scroll-container'),
    )
    document.querySelectorAll('.deepseek-pdf-open-container').forEach((element) =>
        element.classList.remove('deepseek-pdf-open-container'),
    )
    document.querySelectorAll('.deepseek-pdf-expand, .deepseek-pdf-flatten').forEach((element) =>
        element.classList.remove('deepseek-pdf-expand', 'deepseek-pdf-flatten'),
    )
    document.querySelectorAll<HTMLElement>('[data-deepseek-pdf-expanded]').forEach((element) =>
        delete element.dataset.deepseekPdfExpanded,
    )
    pdfKnownScrollContainers = []
}

export function getPdfDocumentHeight() {
    const containerHeights = getKnownPdfScrollContainers().map((element) => element.scrollHeight)
    return Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight ?? 0,
        ...containerHeights,
    )
}

export async function waitForPrintableImages(timeoutMs: number) {
    const pending = Array.from(document.images)
        .filter((image) => !image.complete)
        .slice(0, 80)
        .map(
            (image) => new Promise<void>((resolve) => {
                image.addEventListener('load', () => resolve(), {once: true})
                image.addEventListener('error', () => resolve(), {once: true})
            }),
        )
    if (pending.length === 0) return
    await Promise.race([
        Promise.all(pending),
        waitForDelay(timeoutMs),
    ])
}
