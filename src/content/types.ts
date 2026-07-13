export type TranslationItem = { id: number; text: string; context?: string }
export type PageNode = { id: number; node: Text; original: string }
export type PageTextBinding = { node: Text; original: string; segmentId: string }
export type PageTranslationMode = 'page' | 'social-comment'
export type PageBlock = {
    id: number
    root: HTMLElement
    original: string
    sourceText: string
    bindings: PageTextBinding[]
    context: string
    priority: number
    translationMode: PageTranslationMode
}
export type TranslationStrategy = 'deepseek' | 'microsoft' | 'hybrid'
export type DisplayMode = 'bilingual' | 'original' | 'translated'
export type YoutubeCaptionChunk = {
    id: number
    text: string
    context: string
    replaceHistory?: boolean
    sentenceId?: number
    translationStage?: 'draft' | 'final'
}
export type YoutubeDisplayChunk = { source: string; target: string; replaceHistory?: boolean }
export type YoutubeLiveMode = 'low-latency' | 'sync-priority'
export type YoutubePlaybackKind = 'detecting' | 'prefetch' | 'live' | 'fallback'
export type YoutubeTimedCue = {
    id: number
    startMs: number
    endMs: number
    text: string
    translation?: string
    state?: 'queued' | 'done' | 'error'
    retries?: number
}
export type YoutubeCaptionTrack = { baseUrl: string; languageCode: string; kind?: string }
export type YoutubePlayerResponse = {
    videoDetails?: { videoId?: string; isLiveContent?: boolean; title?: string }
    captions?: {
        playerCaptionsTracklistRenderer?: { captionTracks?: YoutubeCaptionTrack[] }
    }
}
export type YoutubeStreamPending = {
    chunk: YoutubeCaptionChunk
    pipelineVersion: number
    resolve: (value: { text: string; usage?: UsageBreakdown }) => void
    reject: (reason: Error) => void
}
export type PageTranslationSettings = {
    sourceLanguage: string
    targetLanguage: string
    displayMode: DisplayMode
}

export interface UsageBreakdown {
    promptTokens: number
    completionTokens: number
    totalTokens: number
    cacheHitTokens: number
    cacheMissTokens: number
    costUsd: number
}

export interface ProviderBreakdown {
    microsoftCharacters: number
    microsoftItems: number
    deepSeekItems: number
    deepSeekRequests: number
}

export type BatchResponse = {
    ok: boolean
    translations?: TranslationItem[]
    cached?: number
    usage?: UsageBreakdown
    providers?: ProviderBreakdown
    error?: string
}
