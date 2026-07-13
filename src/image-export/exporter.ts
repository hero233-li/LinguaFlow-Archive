import { zipSync } from 'fflate'
import { deduplicateImageCandidates } from './deduplicate.ts'
import { createImageFileName, createZipFileName } from './filename.ts'
import type {
    DownloadedImage,
    ImageDownloadFailure,
    ImageExportProgress,
    ImageExportResult,
    PageImageCandidate,
} from './types.ts'

type CreateZipOptions = {
    pageTitle: string
    pageUrl: string
    signal: AbortSignal
    fetcher?: typeof fetch
    onProgress?: (progress: ImageExportProgress) => void
    concurrency?: number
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
        [candidate.originalUrl, ...candidate.fallbackUrls]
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
    if (candidates.length === 0) throw new ImageExportError('请至少选择一张图片')
    console.info('[Image Export] download session start', {
        requestedCount: selectedCandidates.length,
        uniqueSelectedCount: candidates.length,
        duplicateCount: deduplicated.duplicateCount,
        pageUrl: options.pageUrl,
    })

    const downloaded: Array<DownloadedImage | undefined> = new Array(candidates.length)
    const failures: ImageDownloadFailure[] = []
    const fetcher = options.fetcher ?? fetch
    let cursor = 0
    let completed = 0
    const workerCount = Math.min(Math.max(1, options.concurrency ?? 4), candidates.length)

    await Promise.all(Array.from({length: workerCount}, async () => {
        while (cursor < candidates.length && !options.signal.aborted) {
            const index = cursor
            cursor += 1
            const candidate = candidates[index]
            try {
                downloaded[index] = await downloadOriginalImage(candidate, index, fetcher, options.signal)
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
) {
    const urls = Array.from(new Set([candidate.originalUrl, ...candidate.fallbackUrls]))
    const errors: string[] = []
    for (const url of urls) {
        try {
            console.debug('[Image Export] fetching candidate', {
                id: candidate.id,
                url: redactImageUrl(url),
            })
            const response = await fetcher(url, {
                signal,
                credentials: 'include',
                cache: 'no-cache',
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const bytes = new Uint8Array(await response.arrayBuffer())
            if (bytes.byteLength === 0) throw new Error('响应为空')
            const mimeType = detectImageMimeType(bytes, response.headers.get('content-type') ?? '')
            if (!mimeType) throw new Error('响应不是可识别的图片')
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
            return {candidate, bytes, mimeType, fileName}
        } catch (error) {
            if (signal.aborted) throw new Error('导出已取消')
            errors.push(`${redactImageUrl(url)}: ${error instanceof Error ? error.message : '下载失败'}`)
        }
    }
    throw new Error(errors.join('；').slice(0, 800) || '没有可用原图地址')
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
