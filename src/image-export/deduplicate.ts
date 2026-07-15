import type { PageImageCandidate } from './types.ts'

const removableSizeParameters = new Set([
    'width', 'height', 'w', 'h', 'quality', 'q', 'thumbnail', 'thumb', 'resize', 'size',
])

export function normalizeImageUrlForDeduplication(value: string) {
    try {
        const url = new URL(value)
        url.hash = ''
        Array.from(url.searchParams.keys()).forEach((key) => {
            if (removableSizeParameters.has(key.toLowerCase())) url.searchParams.delete(key)
        })
        url.searchParams.sort()
        return url.href
    } catch {
        return value.trim()
    }
}

export function deduplicateImageCandidates(candidates: PageImageCandidate[]) {
    const byUrl = new Map<string, PageImageCandidate>()
    let duplicateCount = 0
    candidates.forEach((candidate) => {
        const key = normalizeImageUrlForDeduplication(candidate.originalUrl)
        const previous = byUrl.get(key)
        if (!previous) {
            byUrl.set(key, candidate)
            return
        }
        duplicateCount += 1
        const preferred = choosePreferredCandidate(previous, candidate)
        byUrl.set(key, {
            ...preferred,
            fallbackCandidates: mergeFallbackCandidates(previous, candidate, preferred.originalUrl),
            resolutionEvidence: Array.from(new Set([
                ...previous.resolutionEvidence,
                ...candidate.resolutionEvidence,
            ])),
        })
    })
    return {candidates: Array.from(byUrl.values()), duplicateCount}
}

function mergeFallbackCandidates(left: PageImageCandidate, right: PageImageCandidate, originalUrl: string) {
    const unique = new Map(
        [...left.fallbackCandidates, ...right.fallbackCandidates]
            .filter((item) => item.quality === 'original' && item.url !== originalUrl)
            .map((item) => [item.url, item]),
    )
    return Array.from(unique.values())
}

function choosePreferredCandidate(left: PageImageCandidate, right: PageImageCandidate) {
    const leftArea = Math.max(left.naturalWidth * left.naturalHeight, left.renderedWidth * left.renderedHeight)
    const rightArea = Math.max(right.naturalWidth * right.naturalHeight, right.renderedWidth * right.renderedHeight)
    return rightArea > leftArea ? right : left
}
