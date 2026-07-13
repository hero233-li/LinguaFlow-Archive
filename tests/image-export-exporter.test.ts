import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { createImageZip, detectImageMimeType, ImageExportError } from '../src/image-export/exporter.ts'
import type { PageImageCandidate } from '../src/image-export/types.ts'

const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])

function candidate(id: string, originalUrl: string, fallbackUrls: string[] = []): PageImageCandidate {
    return {
        id,
        previewUrl: originalUrl,
        originalUrl,
        fallbackUrls,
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

test('exporter tries fallback URLs and records the resolved original bytes', async () => {
    const fetcher: typeof fetch = async (input) =>
        String(input).includes('primary')
            ? new Response('blocked', {status: 403})
            : new Response(jpegBytes, {status: 200, headers: {'content-type': 'image/jpeg'}})

    const result = await createImageZip(
        [candidate('a', 'https://img.example/primary.jpg', ['https://img.example/fallback.jpg'])],
        {
            pageTitle: 'Fallback',
            pageUrl: 'https://example.com/post',
            signal: new AbortController().signal,
            fetcher,
        },
    )

    assert.equal(result.zippedImageCount, 1)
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
