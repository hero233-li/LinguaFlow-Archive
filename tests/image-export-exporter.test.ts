import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import {
    createImageZip,
    detectImageMimeType,
    ImageExportError,
    requestImageHostPermissions,
} from '../src/image-export/exporter.ts'
import type { ImageUrlCandidate, PageImageCandidate } from '../src/image-export/types.ts'

const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])

function originalFallback(url: string, source = 'data-original'): ImageUrlCandidate {
    return {url, source, score: 100, evidence: ['test-original'], quality: 'original'}
}

function candidate(id: string, originalUrl: string, fallbackCandidates: ImageUrlCandidate[] = []): PageImageCandidate {
    return {
        id,
        previewUrl: originalUrl,
        originalUrl,
        fallbackCandidates,
        sourceUrl: originalUrl,
        alt: '',
        renderedWidth: 600,
        renderedHeight: 400,
        naturalWidth: 1200,
        naturalHeight: 800,
        sourcePath: `main>img#${id}`,
        sourceKind: 'content',
        resolutionEvidence: ['test'],
        selectedByDefault: true,
    }
}

test('image signature validation rejects non-images despite declared content type', () => {
    assert.equal(detectImageMimeType(jpegBytes, 'application/octet-stream'), 'image/jpeg')
    assert.equal(detectImageMimeType(new TextEncoder().encode('<html>blocked</html>'), 'image/jpeg'), '')
})

test('exporter rejects a Reddit preview whose pixels do not match the declared original size', async () => {
    const jpeg640x480 = new Uint8Array(23)
    jpeg640x480.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03])
    jpeg640x480.set([0xff, 0xd9], 21)
    const redditCandidate = candidate('reddit', 'https://i.redd.it/example.jpg')
    redditCandidate.originalWidth = 3072
    redditCandidate.originalHeight = 4096

    await assert.rejects(
        createImageZip([redditCandidate], {
            pageTitle: 'Reddit gallery',
            pageUrl: 'https://www.reddit.com/r/test/comments/id/post/',
            signal: new AbortController().signal,
            fetcher: async () => new Response(jpeg640x480, {headers: {'content-type': 'image/jpeg'}}),
        }),
        (error: unknown) => error instanceof ImageExportError
            && /原图尺寸校验失败：期望 3072 × 4096，实际 640 × 480/.test(error.failures[0]?.reason ?? ''),
    )
})

test('exporter creates exactly one ZIP entry for every unique selected image', async () => {
    const responses = new Map<string, {bytes: Uint8Array; type: string}>([
        ['https://img.example/a.jpg', {bytes: jpegBytes, type: 'image/jpeg'}],
        ['https://img.example/b.png', {bytes: pngBytes, type: 'image/png'}],
    ])
    const fetcher: typeof fetch = async (input) => {
        const value = responses.get(String(input))
        return value
            ? new Response(value.bytes, {status: 200, headers: {'content-type': value.type}})
            : new Response('missing', {status: 404})
    }

    const result = await createImageZip(
        [
            candidate('a', 'https://img.example/a.jpg'),
            candidate('b', 'https://img.example/b.png'),
        ],
        {
            pageTitle: 'Images',
            pageUrl: 'https://example.com/post',
            signal: new AbortController().signal,
            fetcher,
        },
    )
    const entries = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()))

    assert.equal(result.uniqueSelectedCount, 2)
    assert.equal(result.downloadedCount, 2)
    assert.equal(result.zippedImageCount, 2)
    assert.deepEqual(Object.keys(entries).sort(), ['images/001-a.jpg', 'images/002-b.png'])
})

test('exporter only tries original-grade fallbacks and records the resolved URL', async () => {
    const fetcher: typeof fetch = async (input) =>
        String(input).includes('primary')
            ? new Response('blocked', {status: 403})
            : new Response(jpegBytes, {status: 200, headers: {'content-type': 'image/jpeg'}})

    const result = await createImageZip(
        [candidate('a', 'https://img.example/primary.jpg', [originalFallback('https://img.example/fallback.jpg')])],
        {
            pageTitle: 'Fallback',
            pageUrl: 'https://example.com/post',
            signal: new AbortController().signal,
            fetcher,
        },
    )

    assert.equal(result.zippedImageCount, 1)
    assert.equal(result.resolvedImages[0].resolvedUrl, 'https://img.example/fallback.jpg')
    assert.equal(result.resolvedImages[0].source, 'data-original')
})

test('exporter rejects thumbnail fallback when every original-grade URL fails', async () => {
    const requested: string[] = []
    const fetcher: typeof fetch = async (input) => {
        requested.push(String(input))
        return String(input).includes('primary')
            ? new Response('blocked', {status: 403})
            : new Response(jpegBytes, {status: 200, headers: {'content-type': 'image/jpeg'}})
    }
    const previewFallback: ImageUrlCandidate = {
        url: 'https://img.example/photo.jpg?width=580',
        source: 'currentSrc',
        score: 1,
        evidence: ['browser-current-source'],
        quality: 'preview',
    }

    await assert.rejects(
        createImageZip(
            [candidate('a', 'https://img.example/primary.jpg', [previewFallback])],
            {
                pageTitle: 'No thumbnail downgrade',
                pageUrl: 'https://example.com/post',
                signal: new AbortController().signal,
                fetcher,
            },
        ),
        /未生成 ZIP/,
    )
    assert.deepEqual(requested, ['https://img.example/primary.jpg'])
})

test('one failed image aborts the transaction before ZIP creation', async () => {
    const fetcher: typeof fetch = async () => new Response('blocked', {status: 403})

    await assert.rejects(
        createImageZip(
            [candidate('a', 'https://img.example/a.jpg')],
            {
                pageTitle: 'Failure',
                pageUrl: 'https://example.com/post',
                signal: new AbortController().signal,
                fetcher,
            },
        ),
        (error: unknown) => {
            assert.ok(error instanceof ImageExportError)
            assert.equal(error.failures.length, 1)
            assert.match(error.message, /未生成 ZIP/)
            return true
        },
    )
})

test('exporter enforces selected image count before downloading', async () => {
    let calls = 0
    await assert.rejects(
        createImageZip(
            [candidate('a', 'https://img.example/a.jpg'), candidate('b', 'https://img.example/b.jpg')],
            {
                pageTitle: 'Count limit',
                pageUrl: 'https://example.com/post',
                signal: new AbortController().signal,
                fetcher: async () => {
                    calls += 1
                    return new Response(jpegBytes)
                },
                limits: {maxSelectedImages: 1},
            },
        ),
        /最多导出 1 张/,
    )
    assert.equal(calls, 0)
})

test('exporter rejects a single image above the byte limit', async () => {
    await assert.rejects(
        createImageZip([candidate('a', 'https://img.example/a.jpg')], {
            pageTitle: 'Single limit',
            pageUrl: 'https://example.com/post',
            signal: new AbortController().signal,
            fetcher: async () => new Response(jpegBytes, {headers: {'content-type': 'image/jpeg'}}),
            limits: {maxImageBytes: jpegBytes.byteLength - 1},
        }),
        /未生成 ZIP/,
    )
})

test('exporter rejects the batch before ZIP when cumulative bytes exceed the limit', async () => {
    await assert.rejects(
        createImageZip(
            [candidate('a', 'https://img.example/a.jpg'), candidate('b', 'https://img.example/b.jpg')],
            {
                pageTitle: 'Total limit',
                pageUrl: 'https://example.com/post',
                signal: new AbortController().signal,
                fetcher: async () => new Response(jpegBytes, {headers: {'content-type': 'image/jpeg'}}),
                limits: {maxTotalBytes: jpegBytes.byteLength + 1},
            },
        ),
        /未生成 ZIP/,
    )
})

test('exporter enforces per-request and whole-export timeouts', async () => {
    const never = async () => new Promise<Response>(() => undefined)
    await assert.rejects(
        createImageZip([candidate('request', 'https://img.example/request.jpg')], {
            pageTitle: 'Request timeout',
            pageUrl: 'https://example.com/post',
            signal: new AbortController().signal,
            fetcher: never,
            limits: {requestTimeoutMs: 10, exportTimeoutMs: 100},
        }),
        /未生成 ZIP/,
    )
    await assert.rejects(
        createImageZip([candidate('batch', 'https://img.example/batch.jpg')], {
            pageTitle: 'Batch timeout',
            pageUrl: 'https://example.com/post',
            signal: new AbortController().signal,
            fetcher: never,
            limits: {requestTimeoutMs: 1_000, exportTimeoutMs: 10},
        }),
        /硬超时/,
    )
})

test('exporter honors user cancellation before any download starts', async () => {
    const controller = new AbortController()
    controller.abort()
    let calls = 0
    await assert.rejects(
        createImageZip([candidate('cancelled', 'https://img.example/cancelled.jpg')], {
            pageTitle: 'Cancelled',
            pageUrl: 'https://example.com/post',
            signal: controller.signal,
            fetcher: async () => {
                calls += 1
                return new Response(jpegBytes)
            },
        }),
        /已取消/,
    )
    assert.equal(calls, 0)
})

test('permission rejection is surfaced before export', async () => {
    const previousChrome = globalThis.chrome
    Object.assign(globalThis, {
        chrome: {permissions: {request: async () => false}},
    })
    try {
        await assert.rejects(
            requestImageHostPermissions([candidate('a', 'https://img.example/a.jpg')]),
            /未获得图片原图域名访问权限/,
        )
    } finally {
        Object.assign(globalThis, {chrome: previousChrome})
    }
})
