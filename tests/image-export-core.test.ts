import assert from 'node:assert/strict'
import test from 'node:test'
import { deduplicateImageCandidates, normalizeImageUrlForDeduplication } from '../src/image-export/deduplicate.ts'
import { createImageFileName, createZipFileName, sanitizeFileName } from '../src/image-export/filename.ts'
import { resolveOriginalImage } from '../src/image-export/original-image-resolver.ts'
import type { ImageElementSnapshot, PageImageCandidate } from '../src/image-export/types.ts'

function snapshot(overrides: Partial<ImageElementSnapshot> = {}): ImageElementSnapshot {
    return {
        pageUrl: 'https://tieba.baidu.com/p/123',
        src: 'https://img.example/thumb.jpg',
        currentSrc: 'https://img.example/thumb.jpg',
        srcset: '',
        anchorHref: '',
        attributes: {},
        alt: '',
        renderedWidth: 580,
        renderedHeight: 320,
        naturalWidth: 580,
        naturalHeight: 320,
        sourcePath: 'main>img',
        sourceKind: 'content',
        ...overrides,
    }
}

function candidate(id: string, originalUrl: string): PageImageCandidate {
    return {
        id,
        originalUrl,
        previewUrl: originalUrl,
        fallbackUrls: [],
        sourceUrl: originalUrl,
        alt: '',
        renderedWidth: 600,
        renderedHeight: 400,
        naturalWidth: 1200,
        naturalHeight: 800,
        sourcePath: `main>img:nth-child(${id})`,
        sourceKind: 'content',
        resolutionEvidence: [],
        selectedByDefault: true,
    }
}

test('resolver prefers explicit originals over rendered thumbnails', () => {
    const result = resolveOriginalImage(snapshot({
        attributes: {'data-original': 'https://img.example/original.jpg'},
        anchorHref: 'https://img.example/linked.jpg',
    }))

    assert.ok(result)
    assert.equal(result.originalUrl, 'https://img.example/original.jpg')
    assert.match(result.evidence.join(' '), /data-original/)
})

test('resolver chooses the largest srcset candidate', () => {
    const result = resolveOriginalImage(snapshot({
        srcset: 'https://img.example/480.jpg 480w, https://img.example/1920.jpg 1920w',
    }))

    assert.ok(result)
    assert.equal(result.originalUrl, 'https://img.example/1920.jpg')
})

test('resolver derives Tieba pic/item original URL from a width thumbnail', () => {
    const result = resolveOriginalImage(snapshot({
        src: 'https://tiebapic.baidu.com/forum/w%3D580/sign=abc/012345.jpg',
        currentSrc: 'https://tiebapic.baidu.com/forum/w%3D580/sign=abc/012345.jpg',
    }))

    assert.ok(result)
    assert.equal(result.originalUrl, 'https://tiebapic.baidu.com/forum/pic/item/012345.jpg')
})

test('URL deduplication removes size parameters but preserves distinct URLs', () => {
    assert.equal(
        normalizeImageUrlForDeduplication('https://img.example/a.jpg?width=580&token=x#view'),
        'https://img.example/a.jpg?token=x',
    )
    const result = deduplicateImageCandidates([
        candidate('1', 'https://img.example/a.jpg?width=580&token=x'),
        candidate('2', 'https://img.example/a.jpg?width=1920&token=x'),
        candidate('3', 'https://img.example/b.jpg?token=x'),
    ])
    assert.equal(result.duplicateCount, 1)
    assert.equal(result.candidates.length, 2)
})

test('file names are stable, safe and MIME-driven', () => {
    assert.equal(
        createImageFileName(0, 'https://img.example/unsafe%3Aname.jpeg?token=x', 'image/webp', 49),
        '001-floor-49-unsafe-name.webp',
    )
    assert.equal(sanitizeFileName('a/b:c* '), 'a-b-c-')
    assert.equal(
        createZipFileName('帖子：原图', 'tieba.baidu.com', new Date(2026, 6, 13)),
        'tieba.baidu.com-帖子-原图-2026-07-13.zip',
    )
})
