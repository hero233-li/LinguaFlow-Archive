import { deriveTiebaOriginalUrl, isTiebaPageUrl } from './sites/tieba.ts'
import { deriveRedditOriginalUrl, getRedditDeclaredOriginalDimensions } from './sites/reddit.ts'
import type { ImageElementSnapshot, ImageUrlCandidate } from './types.ts'

const explicitOriginalAttributes = ['data-original', 'data-full', 'data-full-src', 'data-raw']
const lazyAttributes = ['data-src', 'data-url', 'data-lazy-src', 'data-lazy']

export function resolveOriginalImage(snapshot: ImageElementSnapshot) {
    const candidates: ImageUrlCandidate[] = []
    const add = (
        rawValue: string | undefined,
        source: string,
        score: number,
        evidence: string[],
        declaredQuality: ImageUrlCandidate['quality'],
    ) => {
        const url = resolveImageUrl(rawValue ?? '', snapshot.pageUrl)
        if (!url || !isSupportedImageUrl(url)) return
        const quality = classifyCandidateQuality(url, snapshot, declaredQuality)
        candidates.push({url, source, score: score + scoreUrl(url), evidence, quality})
        const redditOriginal = deriveRedditOriginalUrl(url)
        if (redditOriginal && redditOriginal !== url) {
            candidates.push({
                url: redditOriginal,
                source: `${source}:reddit-original`,
                score: score + 90,
                evidence: [...evidence, 'reddit-original-host'],
                quality: 'original',
            })
        }
        if (isTiebaPageUrl(snapshot.pageUrl)) {
            const original = deriveTiebaOriginalUrl(url)
            if (original && original !== url) {
                candidates.push({
                    url: original,
                    source: `${source}:tieba-original`,
                    score: score + 80,
                    evidence: [...evidence, 'tieba-original-path'],
                    quality: 'original',
                })
            }
        }
    }

    explicitOriginalAttributes.forEach((attribute, index) =>
        add(snapshot.attributes[attribute], attribute, 120 - index, [`explicit-${attribute}`], 'original'),
    )
    if (looksLikeDirectImageUrl(snapshot.anchorHref)) {
        add(snapshot.anchorHref, 'anchor-href', 105, ['direct-image-anchor'], 'original')
    }
    parseSrcset(snapshot.srcset, snapshot.pageUrl).forEach((entry) =>
        add(
            entry.url,
            'srcset',
            90 + Math.min(30, entry.weight / 100),
            [`srcset-weight:${entry.weight}`],
            entry.weight >= 1_000 ? 'original' : 'preview',
        ),
    )
    lazyAttributes.forEach((attribute, index) =>
        add(snapshot.attributes[attribute], attribute, 82 - index, [`lazy-${attribute}`], 'preview'),
    )
    add(snapshot.currentSrc, 'currentSrc', 55, ['browser-current-source'], 'preview')
    add(snapshot.src, 'src', 45, ['img-src'], 'preview')

    const unique = new Map<string, ImageUrlCandidate>()
    candidates.forEach((candidate) => {
        const previous = unique.get(candidate.url)
        if (!previous || candidate.score > previous.score) unique.set(candidate.url, candidate)
    })
    const ranked = Array.from(unique.values()).sort((left, right) => right.score - left.score)
    const originalCandidates = ranked.filter((candidate) => candidate.quality === 'original')
    const selected = originalCandidates[0]
    if (!selected) return null
    const originalDimensions = getRedditDeclaredOriginalDimensions(snapshot)
    return {
        originalUrl: selected.url,
        fallbackCandidates: originalCandidates.slice(1),
        evidence: [`source:${selected.source}`, ...selected.evidence],
        candidates: ranked,
        originalWidth: originalDimensions?.width,
        originalHeight: originalDimensions?.height,
    }
}

export function parseSrcset(srcset: string, pageUrl: string) {
    return srcset
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const match = part.match(/^(\S+)(?:\s+(\d+(?:\.\d+)?)(w|x))?$/)
            if (!match) return null
            const url = resolveImageUrl(match[1], pageUrl)
            if (!url) return null
            const amount = Number(match[2] || 1)
            const weight = match[3] === 'x' ? amount * 1_000 : amount
            return {url, weight}
        })
        .filter((entry): entry is {url: string; weight: number} => Boolean(entry))
        .sort((left, right) => right.weight - left.weight)
}

function resolveImageUrl(value: string, pageUrl: string) {
    const trimmed = value.trim()
    if (!trimmed || /^(?:javascript:|about:blank)/i.test(trimmed)) return ''
    try {
        return new URL(trimmed, pageUrl).href
    } catch {
        return ''
    }
}

function isSupportedImageUrl(url: string) {
    if (/^(?:data:image\/|blob:)/i.test(url)) return true
    try {
        const parsed = new URL(url)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

function scoreUrl(url: string) {
    let score = 0
    if (/\/(?:pic|original|raw|full)(?:\/|_|-)/i.test(url)) score += 20
    if (/(?:thumbnail|thumb|small|resize|w(?:%3D|=)\d+)/i.test(url)) score -= 25
    return score
}

function classifyCandidateQuality(
    url: string,
    snapshot: ImageElementSnapshot,
    declaredQuality: ImageUrlCandidate['quality'],
): ImageUrlCandidate['quality'] {
    if (hasThumbnailEvidence(url)) return 'preview'
    if (declaredQuality === 'original' || hasOriginalUrlEvidence(url)) return 'original'
    const largestKnownDimension = Math.max(
        snapshot.naturalWidth,
        snapshot.naturalHeight,
        snapshot.renderedWidth,
        snapshot.renderedHeight,
    )
    if (largestKnownDimension >= 1_000) return 'original'
    return 'preview'
}

function hasOriginalUrlEvidence(url: string) {
    return /\/(?:pic\/item|original|raw|full)(?:\/|_|-|\.|$)/i.test(url) || /^https?:\/\/i\.redd\.it\//i.test(url)
}

function hasThumbnailEvidence(url: string) {
    return /^https?:\/\/preview\.redd\.it\//i.test(url) || /(?:thumbnail|thumb|small|resize|[?&](?:w|width|h|height|size)=|\/forum\/w(?:%3D|=)\d+\/|\/forum\/abpic\/item\/)/i.test(url)
}

function looksLikeDirectImageUrl(value: string) {
    return /\.(?:png|jpe?g|gif|webp|bmp|avif|svg)(?:[?#]|$)/i.test(value)
}
