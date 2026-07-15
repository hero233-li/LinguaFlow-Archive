import { zipSync } from 'fflate'
import { deduplicateImageCandidates } from './deduplicate.ts'
import { createImageFileName, createZipFileName } from './filename.ts'
import { readRasterDimensions } from './image-dimensions.ts'
import type {
    DownloadedImage,
    ImageDownloadFailure,
    ImageExportProgress,
    ImageExportResult,
    ImageUrlCandidate,
    PageImageCandidate,
} from './types.ts'

export type ImageExportLimits = {
    maxSelectedImages: number
    maxImageBytes: number
    maxTotalBytes: number
    requestTimeoutMs: number
    exportTimeoutMs: number
}

export const DEFAULT_IMAGE_EXPORT_LIMITS: ImageExportLimits = {
    maxSelectedImages: 100,
    maxImageBytes: 32 * 1024 * 1024,
    maxTotalBytes: 192 * 1024 * 1024,
    requestTimeoutMs: 25_000,
    exportTimeoutMs: 120_000,
}

type CreateZipOptions = {
    pageTitle: string
    pageUrl: string
    signal: AbortSignal
    fetcher?: typeof fetch
    onProgress?: (progress: ImageExportProgress) => void
    concurrency?: number
    limits?: Partial<ImageExportLimits>
}

export class ImageExportError extends Error {
    failures: ImageDownloadFailure[]

    constructor(message: string, failures: ImageDownloadFailure[] = []) {
        super(message)
        this.name = 'ImageExportError'
        this.failures = failures
    }
}

export async function requestImageHostPermissions(candidates: PageImageCandidate[]) {
    const origins = Array.from(new Set(candidates.flatMap((candidate) =>
        [candidate.originalUrl, ...candidate.fallbackCandidates.map(({url}) => url)]
            .map(toOriginPattern)
            .filter((value): value is string => Boolean(value)),
    )))
    if (origins.length === 0) return []
    console.info('[Image Export] requesting host permissions', {origins})
    const granted = await chrome.permissions.request({origins})
    console.info('[Image Export] host permission result', {granted, origins})
    if (!granted) throw new ImageExportError('未获得图片原图域名访问权限')
    return origins
}

export async function createImageZip(
    selectedCandidates: PageImageCandidate[],
    options: CreateZipOptions,
): Promise<ImageExportResult> {
    const startedAt = Date.now()
    const deduplicated = deduplicateImageCandidates(selectedCandidates)
    const candidates = deduplicated.candidates
    const limits = {...DEFAULT_IMAGE_EXPORT_LIMITS, ...options.limits}
    if (candidates.length === 0) throw new ImageExportError('请至少选择一张图片')
    if (candidates.length > limits.maxSelectedImages) {
        throw new ImageExportError(`一次最多导出 ${limits.maxSelectedImages} 张图片，当前选择 ${candidates.length} 张`)
    }
    console.info('[Image Export] download session start', {
        requestedCount: selectedCandidates.length,
        uniqueSelectedCount: candidates.length,
        duplicateCount: deduplicated.duplicateCount,
        pageUrl: options.pageUrl,
    })

    const downloaded: Array<DownloadedImage | undefined> = new Array(candidates.length)
    const failures: ImageDownloadFailure[] = []
    const fetcher = options.fetcher ?? fetch
    const batchController = new AbortController()
    const detachParentAbort = forwardAbort(options.signal, batchController)
    let batchTimedOut = false
    const batchTimer = setTimeout(() => {
        batchTimedOut = true
        batchController.abort()
    }, limits.exportTimeoutMs)
    let cursor = 0
    let completed = 0
    let downloadedBytes = 0
    const workerCount = Math.min(Math.max(1, options.concurrency ?? 4), candidates.length)

    try {
        await Promise.all(Array.from({length: workerCount}, async () => {
            while (cursor < candidates.length && !batchController.signal.aborted) {
                const index = cursor
                cursor += 1
                const candidate = candidates[index]
                try {
                    const image = await downloadOriginalImage(
                        candidate,
                        index,
                        fetcher,
                        batchController.signal,
                        limits,
                    )
                    if (downloadedBytes + image.bytes.byteLength > limits.maxTotalBytes) {
                        throw new Error(`累计原图超过 ${formatBytes(limits.maxTotalBytes)} 上限`)
                    }
                    downloadedBytes += image.bytes.byteLength
                    downloaded[index] = image
                    completed += 1
                    options.onProgress?.({
                        phase: 'downloading',
                        completed,
                        total: candidates.length,
                        message: `已下载 ${completed} / ${candidates.length} 张原图`,
                    })
                } catch (error) {
                    const failure = {
                        id: candidate.id,
                        url: candidate.originalUrl,
                        reason: error instanceof Error ? error.message : '原图下载失败',
                    }
                    failures.push(failure)
                    console.error('[Image Export] image download failed', {
                        ...failure,
                        url: redactImageUrl(failure.url),
                    })
                }
            }
        }))
    } finally {
        clearTimeout(batchTimer)
        detachParentAbort()
    }

    if (batchTimedOut) throw new ImageExportError(`图片导出超过 ${formatDuration(limits.exportTimeoutMs)}硬超时`, failures)
    if (options.signal.aborted) throw new ImageExportError('图片导出已取消', failures)
    if (failures.length > 0 || downloaded.some((item) => !item)) {
        throw new ImageExportError(`有 ${failures.length} 张图片下载失败，未生成 ZIP`, failures)
    }

    const successful = downloaded as DownloadedImage[]
    options.onProgress?.({
        phase: 'zipping',
        completed: 0,
        total: successful.length,
        message: '正在生成 ZIP…',
    })
    const entries = Object.fromEntries(successful.map((image) => [`images/${image.fileName}`, image.bytes]))
    const zippedBytes = zipSync(entries, {level: 0})
    const zippedImageCount = Object.keys(entries).length
    if (zippedImageCount !== candidates.length) {
        throw new ImageExportError(
            `ZIP 完整性校验失败：已选 ${candidates.length} 张，ZIP 中 ${zippedImageCount} 张`,
        )
    }
    const hostname = safeHostname(options.pageUrl)
    const result: ImageExportResult = {
        requestedCount: selectedCandidates.length,
        uniqueSelectedCount: candidates.length,
        downloadedCount: successful.length,
        zippedImageCount,
        duplicateCount: deduplicated.duplicateCount,
        failed: [],
        resolvedImages: successful.map((image) => ({
            id: image.candidate.id,
            resolvedUrl: image.resolvedCandidate.url,
            source: image.resolvedCandidate.source,
        })),
        zipBlob: new Blob([zippedBytes], {type: 'application/zip'}),
        zipFileName: createZipFileName(options.pageTitle, hostname),
    }
    console.info('[Image Export] ZIP ready', {
        requestedCount: result.requestedCount,
        uniqueSelectedCount: result.uniqueSelectedCount,
        downloadedCount: result.downloadedCount,
        zippedImageCount: result.zippedImageCount,
        zipBytes: zippedBytes.byteLength,
        elapsedMs: Date.now() - startedAt,
    })
    return result
}

export function saveImageZip(zipBlob: Blob, fileName: string) {
    const objectUrl = URL.createObjectURL(zipBlob)
    const link = document.createElement('a')
    try {
        link.href = objectUrl
        link.download = fileName
        link.style.display = 'none'
        document.body.append(link)
        console.info('[Image Export] save triggered', {fileName, size: zipBlob.size})
        link.click()
    } finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000)
    }
}

async function downloadOriginalImage(
    candidate: PageImageCandidate,
    index: number,
    fetcher: typeof fetch,
    signal: AbortSignal,
    limits: ImageExportLimits,
) {
    const primary: ImageUrlCandidate = {
        url: candidate.originalUrl,
        source: candidate.resolutionEvidence.find((value) => value.startsWith('source:'))?.slice(7) || 'selected-original',
        score: Number.MAX_SAFE_INTEGER,
        evidence: candidate.resolutionEvidence,
        quality: 'original',
    }
    const downloadCandidates = deduplicateDownloadCandidates([primary, ...candidate.fallbackCandidates])
    const errors: string[] = []
    for (const resolvedCandidate of downloadCandidates) {
        const url = resolvedCandidate.url
        try {
            console.debug('[Image Export] fetching candidate', {
                id: candidate.id,
                url: redactImageUrl(url),
            })
            const {response, bytes} = await fetchImageWithTimeout(
                fetcher,
                url,
                signal,
                limits.requestTimeoutMs,
                limits.maxImageBytes,
            )
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            if (bytes.byteLength === 0) throw new Error('响应为空')
            const mimeType = detectImageMimeType(bytes, response.headers.get('content-type') ?? '')
            if (!mimeType) throw new Error('响应不是可识别的图片')
            verifyOriginalDimensions(candidate, bytes)
            const fileName = createImageFileName(index, url, mimeType, candidate.floorNumber)
            console.info('[Image Export] image downloaded', {
                id: candidate.id,
                requestedUrl: redactImageUrl(candidate.originalUrl),
                resolvedUrl: redactImageUrl(url),
                usedFallback: url !== candidate.originalUrl,
                mimeType,
                bytes: bytes.byteLength,
                fileName,
            })
            return {candidate, bytes, mimeType, fileName, resolvedCandidate}
        } catch (error) {
            if (signal.aborted) throw new Error('导出已取消')
            errors.push(`${redactImageUrl(url)}: ${error instanceof Error ? error.message : '下载失败'}`)
        }
    }
    throw new Error(errors.join('；').slice(0, 800) || '没有可用原图地址')
}

function deduplicateDownloadCandidates(candidates: ImageUrlCandidate[]) {
    const unique = new Map<string, ImageUrlCandidate>()
    candidates.forEach((candidate) => {
        if (candidate.quality !== 'original' || isClearlyThumbnailUrl(candidate.url)) return
        if (!unique.has(candidate.url)) unique.set(candidate.url, candidate)
    })
    return Array.from(unique.values())
}

async function fetchImageWithTimeout(
    fetcher: typeof fetch,
    url: string,
    parentSignal: AbortSignal,
    timeoutMs: number,
    maxImageBytes: number,
) {
    const controller = new AbortController()
    const detachParentAbort = forwardAbort(parentSignal, controller)
    let timedOut = false
    const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
    }, timeoutMs)
    try {
        return await Promise.race([
            (async () => {
                const response = await fetcher(url, {
                    signal: controller.signal,
                    credentials: 'include',
                    cache: 'no-cache',
                    headers: {
                        Accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/*;q=0.9,*/*;q=0.1',
                    },
                })
                if (!response.ok) return {response, bytes: new Uint8Array()}
                const bytes = await readResponseBytes(response, maxImageBytes)
                return {response, bytes}
            })(),
            waitForAbort(controller.signal).then(() => {
                throw new Error(timedOut ? `单张原图请求超过 ${formatDuration(timeoutMs)}` : '导出已取消')
            }),
        ])
    } finally {
        clearTimeout(timer)
        detachParentAbort()
    }
}

function verifyOriginalDimensions(candidate: PageImageCandidate, bytes: Uint8Array) {
    if (!candidate.originalWidth || !candidate.originalHeight) return
    const actual = readRasterDimensions(bytes)
    if (!actual) throw new Error('无法读取文件像素尺寸，不能确认其为原图')
    if (actual.width !== candidate.originalWidth || actual.height !== candidate.originalHeight) {
        throw new Error(
            `原图尺寸校验失败：期望 ${candidate.originalWidth} × ${candidate.originalHeight}，实际 ${actual.width} × ${actual.height}`,
        )
    }
}

async function readResponseBytes(response: Response, maxBytes: number) {
    const declaredLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        throw new Error(`单张原图超过 ${formatBytes(maxBytes)} 上限`)
    }
    if (!response.body) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.byteLength > maxBytes) throw new Error(`单张原图超过 ${formatBytes(maxBytes)} 上限`)
        return bytes
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const {done, value} = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > maxBytes) {
                await reader.cancel()
                throw new Error(`单张原图超过 ${formatBytes(maxBytes)} 上限`)
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    chunks.forEach((chunk) => {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    })
    return bytes
}

function forwardAbort(parentSignal: AbortSignal, controller: AbortController) {
    const abort = () => controller.abort()
    if (parentSignal.aborted) controller.abort()
    else parentSignal.addEventListener('abort', abort, {once: true})
    return () => parentSignal.removeEventListener('abort', abort)
}

function waitForAbort(signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve()
    return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), {once: true}))
}

function isClearlyThumbnailUrl(url: string) {
    return /(?:thumbnail|thumb|small|resize|[?&](?:w|width|h|height|size)=|\/forum\/w(?:%3D|=)\d+\/|\/forum\/abpic\/item\/)/i.test(url)
}

function formatBytes(bytes: number) {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
    return `${Math.round(bytes / (1024 * 1024))} MB`
}

function formatDuration(milliseconds: number) {
    return milliseconds < 1_000 ? `${milliseconds} 毫秒` : `${Math.round(milliseconds / 1_000)} 秒`
}

export function detectImageMimeType(bytes: Uint8Array, contentType: string) {
    const declared = contentType.split(';')[0].trim().toLowerCase()
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    if (matches(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
    if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return 'image/gif'
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp'
    if (ascii(bytes, 4, 4) === 'ftyp' && /^(?:avif|avis)$/.test(ascii(bytes, 8, 4))) return 'image/avif'
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp'
    if (declared === 'image/svg+xml' && /<svg[\s>]/i.test(new TextDecoder().decode(bytes.slice(0, 512)))) {
        return 'image/svg+xml'
    }
    return ''
}

function toOriginPattern(value: string) {
    try {
        const url = new URL(value)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
        return `${url.origin}/*`
    } catch {
        return ''
    }
}

function safeHostname(value: string) {
    try {
        return new URL(value).hostname
    } catch {
        return 'page'
    }
}

function matches(bytes: Uint8Array, signature: number[]) {
    return signature.every((value, index) => bytes[index] === value)
}

function ascii(bytes: Uint8Array, start: number, length: number) {
    return String.fromCharCode(...bytes.slice(start, start + length))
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
