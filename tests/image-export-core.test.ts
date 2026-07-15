import assert from 'node:assert/strict'
import test from 'node:test'
import { deduplicateImageCandidates, normalizeImageUrlForDeduplication } from '../src/image-export/deduplicate.ts'
import { createImageFileName, createZipFileName, sanitizeFileName } from '../src/image-export/filename.ts'
import { resolveOriginalImage } from '../src/image-export/original-image-resolver.ts'
import { deduplicateScannedImageCandidates } from '../src/image-export/scanner-deduplicate.ts'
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
        declaredWidth: 0,
        declaredHeight: 0,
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
        fallbackCandidates: [],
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

test('resolver upgrades Reddit preview URLs to the parameter-free original host', () => {
    const result = resolveOriginalImage(snapshot({
        pageUrl: 'https://www.reddit.com/r/HonkaiStarRail/comments/1ut9lko/post/',
        src: 'https://preview.redd.it/example.jpg?width=640&crop=smart&auto=webp&s=abc',
        currentSrc: 'https://preview.redd.it/example.jpg?width=1080&crop=smart&auto=webp&s=def',
        srcset: 'https://preview.redd.it/example.jpg?width=320&s=a 320w, https://preview.redd.it/example.jpg?width=1080&s=b 1080w',
        declaredWidth: 3072,
        declaredHeight: 4096,
        naturalWidth: 750,
        naturalHeight: 999,
    }))

    assert.ok(result)
    assert.equal(result.originalUrl, 'https://i.redd.it/example.jpg')
    assert.equal(result.originalWidth, 3072)
    assert.equal(result.originalHeight, 4096)
    assert.equal(result.fallbackCandidates.some(({url}) => url.includes('preview.redd.it')), false)
    assert.equal(result.candidates.filter(({url}) => url.includes('preview.redd.it')).every(({quality}) => quality === 'preview'), true)
})

test('resolver unwraps Reddit media pages without treating their displayed size as original size', () => {
    const previewUrl = 'https://preview.redd.it/example.jpg?width=1080&crop=smart&auto=webp&s=abc'
    const result = resolveOriginalImage(snapshot({
        pageUrl: `https://www.reddit.com/media?url=${encodeURIComponent(previewUrl)}`,
        src: previewUrl,
        currentSrc: previewUrl,
        naturalWidth: 1080,
        naturalHeight: 1440,
    }))

    assert.ok(result)
    assert.equal(result.originalUrl, 'https://i.redd.it/example.jpg')
    assert.equal(result.originalWidth, undefined)
    assert.equal(result.originalHeight, undefined)
})

test('resolver derives Tieba pic/item original URL from a width thumbnail', () => {
    const result = resolveOriginalImage(snapshot({
        src: 'https://tiebapic.baidu.com/forum/w%3D580/sign=abc/012345.jpg',
        currentSrc: 'https://tiebapic.baidu.com/forum/w%3D580/sign=abc/012345.jpg',
    }))

    assert.ok(result)
    assert.equal(result.originalUrl, 'https://tiebapic.baidu.com/forum/pic/item/012345.jpg')
    assert.equal(result.fallbackCandidates.some(({url}) => /\/forum\/w/i.test(url)), false)
})

test('resolver does not promote a rendered thumbnail to an original fallback', () => {
    const result = resolveOriginalImage(snapshot({
        attributes: {'data-original': 'https://img.example/original.jpg'},
        currentSrc: 'https://img.example/photo.jpg?width=580',
        src: 'https://img.example/photo-thumb.jpg',
    }))

    assert.ok(result)
    assert.deepEqual(result.fallbackCandidates, [])
    assert.equal(result.candidates.filter(({quality}) => quality === 'preview').length, 2)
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

test('view and content-script deduplication implementations remain equivalent', () => {
    const values = [
        candidate('1', 'https://img.example/a.jpg?width=580&token=x'),
        candidate('2', 'https://img.example/a.jpg?width=1920&token=x'),
        candidate('3', 'https://img.example/b.jpg?token=x'),
    ]
    const viewResult = deduplicateImageCandidates(values)
    const scannerResult = deduplicateScannedImageCandidates(values)
    assert.deepEqual(
        scannerResult.candidates.map(({id, originalUrl}) => ({id, originalUrl})),
        viewResult.candidates.map(({id, originalUrl}) => ({id, originalUrl})),
    )
    assert.equal(scannerResult.duplicateCount, viewResult.duplicateCount)
})
