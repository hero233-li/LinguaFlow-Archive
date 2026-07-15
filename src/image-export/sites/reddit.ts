import type { ImageElementSnapshot } from '../types.ts'

type CaptureRedditGalleryOptions = {
    root: ParentNode
    signal: AbortSignal
    deadline: number
    collect: () => number
    wait: (delayMs: number) => Promise<void>
}

export async function captureRedditGalleryPages(options: CaptureRedditGalleryOptions) {
    const galleries = Array.from(options.root.querySelectorAll<HTMLElement>('gallery-carousel'))
    let visitedPages = 0
    for (const gallery of galleries) {
        if (options.signal.aborted || Date.now() >= options.deadline) break
        const initial = readGalleryState(gallery)
        if (!initial || initial.total <= 1) continue

        let state = initial
        while (state.page > 1 && canContinue(options)) {
            if (!clickGalleryControl(gallery, 'previous')) break
            await options.wait(140)
            const next = readGalleryState(gallery)
            if (!next || next.page >= state.page) break
            state = next
        }

        options.collect()
        visitedPages += 1
        while (state.page < state.total && canContinue(options)) {
            if (!clickGalleryControl(gallery, 'next')) break
            await options.wait(180)
            const next = readGalleryState(gallery)
            if (!next || next.page <= state.page) break
            state = next
            options.collect()
            visitedPages += 1
        }

        while (state.page > initial.page && canContinue(options)) {
            if (!clickGalleryControl(gallery, 'previous')) break
            await options.wait(90)
            const next = readGalleryState(gallery)
            if (!next || next.page >= state.page) break
            state = next
        }
    }
    return {galleryCount: galleries.length, visitedPages}
}

export function deriveRedditOriginalUrl(value: string): string {
    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        return ''
    }

    if (isRedditHost(parsed.hostname) && parsed.pathname === '/media') {
        const nested = parsed.searchParams.get('url')
        return nested ? deriveRedditOriginalUrl(nested) : ''
    }

    if (parsed.hostname === 'preview.redd.it') parsed.hostname = 'i.redd.it'
    if (parsed.hostname !== 'i.redd.it') return ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.href
}

export function getRedditDeclaredOriginalDimensions(snapshot: ImageElementSnapshot) {
    if (!isRedditPageUrl(snapshot.pageUrl)) return null
    const values = [snapshot.src, snapshot.currentSrc, snapshot.srcset, snapshot.pageUrl]
    if (!values.some((value) => /(?:preview|i)\.redd\.it/i.test(value))) return null
    if (snapshot.declaredWidth <= 0 || snapshot.declaredHeight <= 0) return null
    return {width: snapshot.declaredWidth, height: snapshot.declaredHeight}
}

export function isRedditPageUrl(value: string) {
    try {
        return isRedditHost(new URL(value).hostname)
    } catch {
        return false
    }
}

function isRedditHost(hostname: string) {
    return hostname === 'reddit.com' || hostname.endsWith('.reddit.com')
}

function canContinue(options: CaptureRedditGalleryOptions) {
    return !options.signal.aborted && Date.now() < options.deadline
}

function readGalleryState(gallery: HTMLElement) {
    const carousel = gallery.shadowRoot?.querySelector('faceplate-carousel')
    const label = carousel?.getAttribute('current-aria-live-msg') ?? ''
    const match = label.match(/(\d+)\D+(\d+)/)
    if (!match) return null
    return {page: Number(match[1]), total: Number(match[2])}
}

function clickGalleryControl(gallery: HTMLElement, direction: 'previous' | 'next') {
    const slot = direction === 'previous' ? 'prevButton' : 'nextButton'
    const button = gallery.shadowRoot?.querySelector<HTMLButtonElement>(`span[slot="${slot}"] button`)
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return false
    button.click()
    return true
}
