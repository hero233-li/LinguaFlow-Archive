type TranslationItem = { id: number; text: string; context?: string }
type PageNode = { id: number; node: Text; original: string }
type PageTextBinding = { node: Text; original: string; segmentId: string }
type PageBlock = {
    id: number
    root: HTMLElement
    original: string
    sourceText: string
    bindings: PageTextBinding[]
    context: string
    priority: number
}
type TranslationStrategy = 'deepseek' | 'microsoft' | 'hybrid'
type DisplayMode = 'bilingual' | 'original' | 'translated'
type PdfExportOptions = {
    autoLoad?: boolean
    expandComments?: boolean
}
type PdfExportResult = {
    documentHeight: number
    expandedControls: number
    loadSteps: number
    completedFully: boolean
    capturedFloorCount: number
    expectedFloorCount?: number
    capturedReplyCount: number
    contentImageCount: number
    replyExpansion?: PdfReplyExpansionSummary
}
type PdfScrollPosition = {
    element: HTMLElement
    scrollTop: number
    scrollLeft: number
}
type PdfCapturedSection = {
    key: string
    order: number
    node: HTMLElement
}
type PdfFloorSnapshot = {
    floorId: string
    floorNumber: number
    authorName: string
    avatarUrl: string
    avatarSourcePath: string
    createdAt: string
    location: string
    content: string
    contentImages: string[]
    contentFingerprint: string
}
type TiebaContentBlock = {
    type: 'paragraph' | 'line' | 'list-item' | 'blockquote'
    text: string
    sourcePath: string
    preserveWhitespace: boolean
}
type TiebaAuthorResult = {
    name: string
    source: 'author-node' | 'avatar-alt' | 'other'
}
type PdfCaptureSession = {
    tieba: boolean
    sections: Map<string, PdfCapturedSection>
    coveredFloors: Set<number>
    expectedFloorCount?: number
    scrollWindows: Array<{
        step: number;
        scrollTop: number;
        mountedFloorNumbers: number[];
        newlyCapturedFloorNumbers: number[];
        allCapturedFloorNumbers: number[]
    }>
    unexpandedReplyNotices: Array<{ floorNumber: number | null; label: string; reason: string }>
    baseFloorSnapshots: Map<number, PdfFloorSnapshot>
    floorNumbersBeforeExpansion: number[]
    floorNumbersAfterExpansion: number[]
    endMarkerVisibleBeforeExpansion: boolean
    endMarkerVisibleAfterExpansion: boolean
    avatarChangedFloors: number[]
    contentChangedFloors: number[]
    floorLoadingCompleted: boolean
    exhaustedReplyFloors: Set<number | null>
}
type PdfOwnershipType = 'floor-author' | 'floor-metadata' | 'floor-content' | 'floor-image' |
    'reply-author' | 'reply-metadata' | 'reply-content' | 'reply-image'
type PdfReplyExpansionSummary = {
    rounds: number
    expandableCountBefore: number
    expandedCount: number
    failedCount: number
    expandableCountAfter: number
    replyCountBefore: number
    replyCountAfter: number
    floors: Array<{
        floorNumber: number | null
        buttonText: string
        replyCountBefore: number
        replyCountAfter: number
        expandableButtonRemaining: number
        success: boolean
        timeout: boolean
    }>
}
type YoutubeCaptionChunk = {
    id: number
    text: string
    context: string
    replaceHistory?: boolean
    sentenceId?: number
    translationStage?: 'draft' | 'final'
}
type YoutubeDisplayChunk = { source: string; target: string; replaceHistory?: boolean }
type YoutubeLiveMode = 'low-latency' | 'sync-priority'
type YoutubePlaybackKind = 'detecting' | 'prefetch' | 'live' | 'fallback'
type YoutubeTimedCue = {
    id: number
    startMs: number
    endMs: number
    text: string
    translation?: string
    state?: 'queued' | 'done' | 'error'
    retries?: number
}
type YoutubeCaptionTrack = { baseUrl: string; languageCode: string; kind?: string }
type YoutubePlayerResponse = {
    videoDetails?: { videoId?: string; isLiveContent?: boolean; title?: string }
    captions?: {
        playerCaptionsTracklistRenderer?: { captionTracks?: YoutubeCaptionTrack[] }
    }
}
type YoutubeStreamPending = {
    chunk: YoutubeCaptionChunk
    pipelineVersion: number
    resolve: (value: { text: string; usage?: UsageBreakdown }) => void
    reject: (reason: Error) => void
}
type PageTranslationSettings = {
    sourceLanguage: string
    targetLanguage: string
    displayMode: DisplayMode
}

interface UsageBreakdown {
    promptTokens: number
    completionTokens: number
    totalTokens: number
    cacheHitTokens: number
    cacheMissTokens: number
    costUsd: number
}

interface ProviderBreakdown {
    microsoftCharacters: number
    microsoftItems: number
    deepSeekItems: number
    deepSeekRequests: number
}

type BatchResponse = {
    ok: boolean
    translations?: TranslationItem[]
    cached?: number
    usage?: UsageBreakdown
    providers?: ProviderBreakdown
    error?: string
}

declare global {
    interface Window {
        __deepSeekTranslatorLoaded?: boolean
    }
}

const originalTexts = new Map<Text, string>()
const translatedTexts = new Map<Text, string>()
const languageDetectionCache = new Map<string, Promise<boolean>>()
let skippedPageNodes = new WeakMap<Text, string>()
let translating = false
let pageTranslationObserver: MutationObserver | null = null
let pageMutationTimer: number | null = null
let pageMutationPending = false
let pageTranslationSettings: PageTranslationSettings | null = null
let pageQualityRefinementTimer: number | null = null
let pageQualityRefinementBusy = false
let qualityRefinedTexts = new WeakSet<Text>()
let pageQualityObserver: IntersectionObserver | null = null
const pendingQualityBlocks = new Map<HTMLElement, PageBlock[]>()
const queuedQualityBlocks: PageBlock[] = []
let youtubeObserver: MutationObserver | null = null
let youtubeReadTimer: number | null = null
let youtubeFlushTimer: number | null = null
let youtubeMaxWaitTimer: number | null = null
let youtubeActive = false
let youtubeActiveRequests = 0
let youtubeLastObservedCaption = ''
let youtubeCaptionBuffer = ''
let youtubeBufferStartedAt = 0
let youtubeNextChunkId = 1
let youtubeQueue: YoutubeCaptionChunk[] = []
let youtubePendingResults = new Map<number, YoutubeDisplayChunk>()
let youtubeNextDisplayId = 1
let youtubeDisplayHistory: YoutubeDisplayChunk[] = []
let youtubeCurrentDisplay: YoutubeDisplayChunk | null = null
let youtubeObservedContext = ''
let youtubeLiveRollingSource = ''
let youtubeLiveRollingStartedAt = 0
let youtubeLiveSentenceId = 1
let youtubePipelineVersion = 0
let youtubeSourceLanguage = 'auto'
let youtubeTargetLanguage = 'zh-CN'
let youtubeDisplayMode: DisplayMode = 'translated'
let youtubeLiveMode: YoutubeLiveMode = 'low-latency'
let youtubePlaybackKind: YoutubePlaybackKind = 'detecting'
let youtubeVideoId = ''
let youtubeVideoContext = ''
let youtubeSourceInitialization: Promise<void> | null = null
let youtubeSourceInitializationVersion = -1
let youtubeTimedCues: YoutubeTimedCue[] = []
let youtubeTimedTimer: number | null = null
let youtubeTimedActiveRequests = 0
let youtubeTimedWindowBuffering = false
let youtubeTimedResumeAfterBuffer = false
let youtubeLastTimedPositionMs = -1
let youtubeCcEnableTimer: number | null = null
let youtubeCcEnableAttempts = 0
let youtubeCommentTimer: number | null = null
let youtubeCommentsTranslating = false
let youtubeCommentPending = false
const youtubeCommentNodes = new Set<Text>()
let youtubeStreamPort: chrome.runtime.Port | null = null
const youtubeStreamPending = new Map<string, YoutubeStreamPending>()
let youtubeUsage = emptyUsage()
let pdfExporting = false
let pdfCleanupTimer: number | null = null
let pdfKnownScrollContainers: HTMLElement[] = []

if (!window.__deepSeekTranslatorLoaded) {
    window.__deepSeekTranslatorLoaded = true
    installMessageHandler()
    window.setTimeout(() => void autoTranslateIfEnabled(), 350)
    window.setTimeout(() => void autoStartYoutubeIfEnabled(), 450)
}

function installMessageHandler() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message.type === 'PING') {
            sendResponse({ok: true, translating})
            return false
        }

        if (message.type === 'START_TRANSLATION') {
            if (translating) {
                sendResponse({ok: false, error: '页面正在翻译中'})
                return false
            }
            translating = true
            void translatePage(
                message.sourceLanguage,
                message.targetLanguage,
                Boolean(message.forceRefresh),
                normalizeDisplayMode(message.displayMode),
            ).then(
                (result) => {
                    startPageDynamicTranslation({
                        sourceLanguage: message.sourceLanguage,
                        targetLanguage: message.targetLanguage,
                        displayMode: normalizeDisplayMode(message.displayMode),
                    })
                    sendResponse({ok: true, ...result})
                },
                (error: unknown) =>
                    sendResponse({
                        ok: false,
                        error: error instanceof Error ? error.message : '翻译失败',
                    }),
            ).finally(() => {
                translating = false
            })
            return true
        }

        if (message.type === 'CHANGE_DISPLAY_MODE') {
            const displayMode = normalizeDisplayMode(message.displayMode)
            if (pageTranslationSettings) pageTranslationSettings.displayMode = displayMode
            const changed = applyDisplayModeToPage(displayMode)
            youtubeDisplayMode = displayMode
            updateYoutubeSubtitleDisplay()
            if (youtubeActive) {
                resetYoutubeCaptionPipeline(false)
                void initializeYoutubeSource()
            }
            sendResponse({ok: true, changed})
            return false
        }

        if (message.type === 'START_YOUTUBE_SUBTITLES') {
            void startYoutubeSubtitleTranslator({
                sourceLanguage: message.sourceLanguage,
                targetLanguage: message.targetLanguage,
                displayMode: normalizeDisplayMode(message.displayMode),
                liveMode: normalizeYoutubeLiveMode(message.liveMode),
            }).then(
                () => sendResponse({ok: true}),
                (error: unknown) =>
                    sendResponse({ok: false, error: error instanceof Error ? error.message : '启动字幕翻译失败'}),
            )
            return true
        }

        if (message.type === 'STOP_YOUTUBE_SUBTITLES') {
            stopYoutubeSubtitleTranslator()
            sendResponse({ok: true})
            return false
        }

        if (message.type === 'GET_YOUTUBE_SUBTITLE_STATUS') {
            sendResponse({ok: true, active: youtubeActive})
            return false
        }

        if (message.type === 'RESTORE_PAGE') {
            const restored = restorePage()
            sendResponse({ok: true, restored})
            return false
        }

        if (message.type === 'EXPORT_PAGE_PDF') {
            if (pdfExporting) {
                sendResponse({ok: false, error: '页面正在准备 PDF'})
                return false
            }
            pdfExporting = true
            void preparePagePdfExport({
                autoLoad: message.options?.autoLoad !== false,
                expandComments: message.options?.expandComments !== false,
            }).then(
                (result) => sendResponse({ok: true, ...result}),
                (error: unknown) =>
                    sendResponse({
                        ok: false,
                        error: error instanceof Error ? error.message : 'PDF 导出准备失败',
                    }),
            ).finally(() => {
                pdfExporting = false
            })
            return true
        }

        return false
    })
}

async function autoStartYoutubeIfEnabled() {
    if (location.hostname !== 'www.youtube.com') return
    const settings = await chrome.storage.local.get({
        youtubeSubtitlesEnabled: false,
        apiKey: '',
        sourceLanguage: 'auto',
        targetLanguage: 'zh-CN',
        displayMode: 'translated' as DisplayMode,
        youtubeLiveMode: 'low-latency' as YoutubeLiveMode,
        translationStrategy: 'hybrid',
        microsoftTranslatorKey: '',
    })
    if (
        !settings.youtubeSubtitlesEnabled ||
        !hasConfiguredTranslationProvider(
            settings.translationStrategy,
            settings.apiKey,
            settings.microsoftTranslatorKey,
        )
    ) return
    await startYoutubeSubtitleTranslator({
        sourceLanguage: settings.sourceLanguage,
        targetLanguage: settings.targetLanguage,
        displayMode: normalizeDisplayMode(settings.displayMode),
        liveMode: normalizeYoutubeLiveMode(settings.youtubeLiveMode),
    })
}

async function startYoutubeSubtitleTranslator(settings: {
    sourceLanguage: string
    targetLanguage: string
    displayMode: DisplayMode
    liveMode: YoutubeLiveMode
}) {
    if (location.hostname !== 'www.youtube.com') throw new Error('当前页面不是 YouTube 视频页面')
    youtubeSourceLanguage = settings.sourceLanguage
    youtubeTargetLanguage = settings.targetLanguage
    youtubeDisplayMode = settings.displayMode
    youtubeLiveMode = settings.liveMode

    if (youtubeActive) {
        resetYoutubeCaptionPipeline(false)
        updateYoutubeSubtitleDisplay()
        await initializeYoutubeSource()
        return
    }

    youtubeActive = true
    youtubeUsage = emptyUsage()
    resetYoutubeCaptionPipeline(true)
    ensureYoutubeSubtitleStyles()
    youtubeObserver = new MutationObserver(() => {
        scheduleYoutubeCaptionRead(false)
        scheduleYoutubeCommentTranslation(280)
    })
    youtubeObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
    })
    document.addEventListener('scroll', handleYoutubeScroll, true)
    sendYoutubeStatus('waiting', '等待 YouTube 字幕，请确认播放器已开启 CC 字幕')
    scheduleYoutubeCommentTranslation(0)
    await initializeYoutubeSource()
}

function stopYoutubeSubtitleTranslator() {
    youtubeActive = false
    youtubeObserver?.disconnect()
    youtubeObserver = null
    document.removeEventListener('scroll', handleYoutubeScroll, true)
    resetYoutubeCaptionPipeline(true)
    closeYoutubeStreamPort()
    restoreYoutubeComments()
    document.documentElement.classList.remove('deepseek-youtube-hide-native')
    document.getElementById('deepseek-youtube-subtitle')?.remove()
    document.getElementById('deepseek-youtube-subtitle-style')?.remove()
    sendYoutubeStatus('stopped', 'YouTube 字幕翻译已停止')
}

function resetYoutubeCaptionPipeline(clearContext: boolean) {
    const resumePlayback = youtubeTimedWindowBuffering && youtubeTimedResumeAfterBuffer
    youtubePipelineVersion += 1
    closeYoutubeStreamPort()
    if (youtubeReadTimer !== null) window.clearTimeout(youtubeReadTimer)
    if (youtubeFlushTimer !== null) window.clearTimeout(youtubeFlushTimer)
    if (youtubeMaxWaitTimer !== null) window.clearTimeout(youtubeMaxWaitTimer)
    if (youtubeTimedTimer !== null) window.clearTimeout(youtubeTimedTimer)
    if (youtubeCcEnableTimer !== null) window.clearTimeout(youtubeCcEnableTimer)
    if (youtubeCommentTimer !== null) window.clearTimeout(youtubeCommentTimer)
    youtubeReadTimer = null
    youtubeFlushTimer = null
    youtubeMaxWaitTimer = null
    youtubeTimedTimer = null
    youtubeCcEnableTimer = null
    youtubeCommentTimer = null
    youtubeActiveRequests = 0
    youtubeLastObservedCaption = ''
    youtubeCaptionBuffer = ''
    youtubeBufferStartedAt = 0
    youtubeQueue = []
    youtubePendingResults = new Map<number, YoutubeDisplayChunk>()
    youtubeNextDisplayId = youtubeNextChunkId
    youtubeDisplayHistory = []
    youtubeCurrentDisplay = null
    youtubeLiveRollingSource = ''
    youtubeLiveRollingStartedAt = 0
    youtubeLiveSentenceId = 1
    youtubePlaybackKind = 'detecting'
    youtubeVideoId = ''
    youtubeVideoContext = ''
    youtubeTimedCues = []
    youtubeTimedActiveRequests = 0
    youtubeTimedWindowBuffering = false
    youtubeTimedResumeAfterBuffer = false
    youtubeLastTimedPositionMs = -1
    youtubeCcEnableAttempts = 0
    youtubeCommentPending = false
    document.documentElement.classList.remove('deepseek-youtube-hide-native')
    document.getElementById('deepseek-youtube-subtitle')?.remove()
    if (resumePlayback) {
        const video = document.querySelector<HTMLVideoElement>('video.html5-main-video')
        if (video) void video.play().catch(() => undefined)
    }
    if (clearContext) youtubeObservedContext = ''
}

async function initializeYoutubeSource() {
    if (!youtubeActive) return
    scheduleYoutubeCcEnable(0)
    scheduleYoutubeCommentTranslation(0)
    const pipelineVersion = youtubePipelineVersion
    if (youtubeSourceInitialization && youtubeSourceInitializationVersion === pipelineVersion) {
        return youtubeSourceInitialization
    }
    const videoId = getYoutubeVideoId()
    youtubeVideoId = videoId
    youtubePlaybackKind = 'detecting'
    youtubeSourceInitializationVersion = pipelineVersion
    const initialization = (async () => {
        if (!videoId) {
            youtubePlaybackKind = 'fallback'
            sendYoutubeStatus('waiting', '等待 YouTube 视频和 CC 字幕加载')
            scheduleYoutubeCaptionRead(true)
            return
        }
        try {
            const playerResponse = await loadYoutubePlayerResponse(videoId)
            if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
            const tracks =
                playerResponse.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
            youtubeVideoContext = playerResponse.videoDetails?.title?.trim() || document.title
            const track = selectYoutubeCaptionTrack(
                tracks,
                youtubeSourceLanguage,
                youtubeTargetLanguage,
            )
            if (playerResponse.videoDetails?.isLiveContent) {
                youtubePlaybackKind = 'live'
                sendYoutubeStatus(
                    'active',
                    youtubeLiveMode === 'low-latency'
                        ? '直播低延迟模式：收到译文 token 即显示'
                        : '直播最终译文模式：完整句返回后一次显示',
                )
                scheduleYoutubeCaptionRead(true)
                return
            }
            if (!track) throw new Error('此视频没有可读取的字幕轨')
            const cues = await loadYoutubeTimedCues(track.baseUrl)
            if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
            if (cues.length === 0) throw new Error('字幕轨为空')
            const officialTargetTrack = selectYoutubeOfficialTargetTrack(
                tracks,
                youtubeTargetLanguage,
                track,
            )
            if (officialTargetTrack) {
                const targetCues = await loadYoutubeTimedCues(officialTargetTrack.baseUrl)
                if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
                if (targetCues.length > 0) {
                    youtubeTimedCues = alignOfficialYoutubeCues(cues, targetCues)
                    youtubePlaybackKind = 'prefetch'
                    sendYoutubeStatus('active', '已使用视频自带的目标语言字幕，不产生翻译费用')
                    scheduleYoutubeTimedTick(0)
                    return
                }
            }
            youtubeTimedCues = cues
            youtubePlaybackKind = 'prefetch'
            sendYoutubeStatus('translating', `已读取 ${cues.length} 条时间轴字幕，正在准备未来 25～35 秒`)
            await bufferYoutubeTimedWindow(pipelineVersion, true)
            if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
            scheduleYoutubeTimedTick(0)
        } catch {
            if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
            youtubePlaybackKind = 'fallback'
            sendYoutubeStatus('waiting', '字幕轨无法预取：将按完整语义句直接显示最终译文')
            scheduleYoutubeCaptionRead(true)
        }
    })
    const trackedInitialization = initialization().finally(() => {
        if (youtubeSourceInitialization === trackedInitialization) {
            youtubeSourceInitialization = null
            youtubeSourceInitializationVersion = -1
        }
    })
    youtubeSourceInitialization = trackedInitialization
    return trackedInitialization
}

function scheduleYoutubeCcEnable(delay: number) {
    if (!youtubeActive || youtubeCcEnableAttempts >= 8) return
    if (youtubeCcEnableTimer !== null) window.clearTimeout(youtubeCcEnableTimer)
    youtubeCcEnableTimer = window.setTimeout(() => {
        youtubeCcEnableTimer = null
        enableYoutubeCcIfNeeded()
    }, delay)
}

function enableYoutubeCcIfNeeded() {
    if (!youtubeActive) return
    youtubeCcEnableAttempts += 1
    const button = document.querySelector<HTMLButtonElement>('.ytp-subtitles-button')
    if (!button || button.disabled) {
        scheduleYoutubeCcEnable(450)
        return
    }
    if (button.getAttribute('aria-pressed') === 'true') return
    button.click()
    window.setTimeout(() => {
        if (!youtubeActive) return
        if (button.getAttribute('aria-pressed') !== 'true') scheduleYoutubeCcEnable(350)
    }, 180)
}

function getYoutubeVideoId() {
    const url = new URL(location.href)
    const watchId = url.searchParams.get('v')
    if (watchId) return watchId
    const shortsMatch = url.pathname.match(/^\/shorts\/([^/?]+)/)
    return shortsMatch?.[1] ?? ''
}

async function loadYoutubePlayerResponse(videoId: string): Promise<YoutubePlayerResponse> {
    for (const script of Array.from(document.scripts)) {
        const content = script.textContent ?? ''
        if (!content.includes('ytInitialPlayerResponse')) continue
        const parsed = tryParseYoutubePlayerResponse(content, videoId)
        if (parsed) return parsed
    }

    const response = await fetch(`/watch?v=${encodeURIComponent(videoId)}`, {credentials: 'include'})
    if (!response.ok) throw new Error(`YouTube 视频信息读取失败（HTTP ${response.status}）`)
    const html = await response.text()
    const parsed = tryParseYoutubePlayerResponse(html, videoId)
    if (!parsed) throw new Error('未找到当前视频的 YouTube 播放信息')
    return parsed
}

function tryParseYoutubePlayerResponse(value: string, videoId: string) {
    const markers = [/ytInitialPlayerResponse\s*=\s*/g, /"ytInitialPlayerResponse"\s*:\s*/g]
    for (const marker of markers) {
        marker.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = marker.exec(value))) {
            try {
                const jsonStart = value.indexOf('{', match.index + match[0].length)
                const result = JSON.parse(extractBalancedJson(value, jsonStart)) as YoutubePlayerResponse
                if (!result.videoDetails?.videoId || result.videoDetails.videoId === videoId) return result
            } catch {
                // 同一页面可能包含旧视频或非完整的播放器片段，继续查找下一个。
            }
        }
    }
    return null
}

function extractBalancedJson(value: string, start: number) {
    if (start < 0 || value[start] !== '{') throw new Error('YouTube 播放信息格式错误')
    let depth = 0
    let quoted = false
    let escaped = false
    for (let index = start; index < value.length; index += 1) {
        const character = value[index]
        if (quoted) {
            if (escaped) escaped = false
            else if (character === '\\') escaped = true
            else if (character === '"') quoted = false
            continue
        }
        if (character === '"') quoted = true
        else if (character === '{') depth += 1
        else if (character === '}' && --depth === 0) return value.slice(start, index + 1)
    }
    throw new Error('YouTube 播放信息不完整')
}

function selectYoutubeCaptionTrack(
    tracks: YoutubeCaptionTrack[],
    sourceLanguage: string,
    targetLanguage: string,
) {
    if (tracks.length === 0) return null
    if (sourceLanguage === 'auto') {
        return (
            tracks.find(
                (track) =>
                    track.kind !== 'translated' &&
                    !youtubeLanguageMatches(track.languageCode, targetLanguage),
            ) ??
            tracks.find((track) => track.kind !== 'translated') ??
            tracks[0]
        )
    }
    const sourceBase = sourceLanguage.toLowerCase().split('-')[0]
    return (
        tracks.find((track) => track.languageCode.toLowerCase() === sourceLanguage.toLowerCase()) ??
        tracks.find((track) => track.languageCode.toLowerCase().split('-')[0] === sourceBase) ??
        tracks[0]
    )
}

function selectYoutubeOfficialTargetTrack(
    tracks: YoutubeCaptionTrack[],
    targetLanguage: string,
    sourceTrack: YoutubeCaptionTrack,
) {
    const matching = tracks.filter(
        (track) =>
            track.baseUrl !== sourceTrack.baseUrl &&
            youtubeLanguageMatches(track.languageCode, targetLanguage),
    )
    return matching.find((track) => track.kind !== 'asr') ?? matching[0] ?? null
}

function youtubeLanguageMatches(trackLanguage: string, targetLanguage: string) {
    const track = trackLanguage.toLowerCase().replace('_', '-')
    const target = targetLanguage.toLowerCase().replace('_', '-')
    if (target === 'zh-cn') return track === 'zh-cn' || track === 'zh-hans' || track === 'zh'
    if (target === 'zh-tw') return track === 'zh-tw' || track === 'zh-hant'
    return track === target || track.split('-')[0] === target.split('-')[0]
}

function alignOfficialYoutubeCues(
    sourceCues: YoutubeTimedCue[],
    targetCues: YoutubeTimedCue[],
) {
    return targetCues.map((targetCue, index) => {
        const sourceText = sourceCues
            .filter(
                (sourceCue) =>
                    sourceCue.startMs < targetCue.endMs + 250 &&
                    sourceCue.endMs > targetCue.startMs - 250,
            )
            .map((sourceCue) => sourceCue.text)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
        return {
            id: index + 1,
            startMs: targetCue.startMs,
            endMs: targetCue.endMs,
            text: sourceText,
            translation: targetCue.text,
            state: 'done' as const,
        }
    })
}

async function loadYoutubeTimedCues(baseUrl: string): Promise<YoutubeTimedCue[]> {
    const url = new URL(baseUrl)
    url.searchParams.set('fmt', 'json3')
    const response = await fetch(url.toString(), {credentials: 'include'})
    if (!response.ok) throw new Error(`YouTube 字幕轨读取失败（HTTP ${response.status}）`)
    const data = (await response.json()) as {
        events?: Array<{
            tStartMs?: number
            dDurationMs?: number
            segs?: Array<{ utf8?: string }>
        }>
    }
    const raw = (data.events ?? [])
        .map((event) => ({
            startMs: Number(event.tStartMs ?? 0),
            durationMs: Number(event.dDurationMs ?? 0),
            text: (event.segs ?? []).map((segment) => segment.utf8 ?? '').join('').replace(/\s+/g, ' ').trim(),
        }))
        .filter((cue) => cue.text && !/^\[.*]$/.test(cue.text))
    const timedCues: YoutubeTimedCue[] = []
    let previousText = ''
    raw.forEach((cue, index) => {
        const addition = extractCaptionAddition(previousText, cue.text)
        previousText = cue.text
        if (!addition) return
        timedCues.push({
            id: timedCues.length + 1,
            startMs: cue.startMs,
            endMs: cue.startMs + (cue.durationMs || Math.max(900, (raw[index + 1]?.startMs ?? cue.startMs + 2_500) - cue.startMs)),
            text: addition,
        })
    })
    return groupYoutubeTimedCues(timedCues)
}

function groupYoutubeTimedCues(cues: YoutubeTimedCue[]) {
    const grouped: YoutubeTimedCue[] = []
    let current: YoutubeTimedCue | null = null
    const flush = () => {
        if (!current) return
        grouped.push({...current, id: grouped.length + 1})
        current = null
    }

    for (const cue of cues) {
        const gap = current ? cue.startMs - current.endMs : 0
        if (current && gap > 750) flush()
        if (!current) {
            current = {id: 0, startMs: cue.startMs, endMs: cue.endMs, text: cue.text}
        } else {
            current.endMs = Math.max(current.endMs, cue.endMs)
            current.text = `${current.text} ${cue.text}`
                .replace(/\s+/g, ' ')
                .replace(/\s+([,.!?;:。！？；：])/g, '$1')
                .trim()
        }
        const duration = current.endMs - current.startMs
        if (hasSentenceEnding(current.text) || current.text.length >= 120 || duration >= 5_500) flush()
    }
    flush()
    return grouped
}

function scheduleYoutubeTimedTick(delay = 100) {
    if (!youtubeActive || youtubePlaybackKind !== 'prefetch') return
    if (youtubeTimedTimer !== null) window.clearTimeout(youtubeTimedTimer)
    youtubeTimedTimer = window.setTimeout(() => {
        youtubeTimedTimer = null
        runYoutubeTimedTick()
    }, delay)
}

function runYoutubeTimedTick() {
    if (!youtubeActive || youtubePlaybackKind !== 'prefetch') return
    const video = document.querySelector<HTMLVideoElement>('video.html5-main-video')
    if (!video) {
        scheduleYoutubeTimedTick(200)
        return
    }
    if (getYoutubeVideoId() !== youtubeVideoId) {
        resetYoutubeCaptionPipeline(false)
        void initializeYoutubeSource()
        return
    }
    if (youtubeTimedWindowBuffering) {
        scheduleYoutubeTimedTick(80)
        return
    }
    const currentMs = video.currentTime * 1_000
    const jumpedToUntranslatedPosition =
        youtubeLastTimedPositionMs >= 0 &&
        Math.abs(currentMs - youtubeLastTimedPositionMs) > 2_500 &&
        !getActiveYoutubeTimedCue(currentMs)?.translation
    youtubeLastTimedPositionMs = currentMs
    if (jumpedToUntranslatedPosition) {
        void bufferYoutubeTimedWindow(youtubePipelineVersion, true)
        scheduleYoutubeTimedTick(80)
        return
    }
    displayYoutubeTimedCue(currentMs)
    pumpYoutubeTimedTranslations(currentMs)
    scheduleYoutubeTimedTick(80)
}

function getActiveYoutubeTimedCue(currentMs: number) {
    const cue = youtubeTimedCues[findYoutubeCueIndex(currentMs)]
    return cue && cue.startMs <= currentMs + 120 && cue.endMs >= currentMs - 120 ? cue : null
}

async function bufferYoutubeTimedWindow(pipelineVersion: number, alignToCueStart: boolean) {
    if (youtubeTimedWindowBuffering || youtubePlaybackKind !== 'prefetch') return
    const video = document.querySelector<HTMLVideoElement>('video.html5-main-video')
    if (!video) return
    youtubeTimedWindowBuffering = true
    youtubeTimedResumeAfterBuffer = !video.paused
    if (youtubeTimedResumeAfterBuffer) video.pause()

    let currentMs = video.currentTime * 1_000
    const activeCue = getActiveYoutubeTimedCue(currentMs)
    if (alignToCueStart && activeCue && currentMs - activeCue.startMs < 2_500) {
        video.currentTime = Math.max(0, activeCue.startMs / 1_000)
        currentMs = activeCue.startMs
    }
    youtubeLastTimedPositionMs = currentMs
    const aheadMs = getYoutubeTimedAheadMs()
    const pending = youtubeTimedCues.filter(
        (cue) => cue.endMs >= currentMs - 200 && cue.startMs <= currentMs + aheadMs && !cue.state,
    )
    const tasks: Array<Promise<void>> = []
    for (let index = 0; index < pending.length; index += 8) {
        const cues = pending.slice(index, index + 8)
        cues.forEach((cue) => {
            cue.state = 'queued'
        })
        youtubeTimedActiveRequests += 1
        tasks.push(translateYoutubeTimedCues(cues, pipelineVersion))
    }

    if (tasks.length > 0) {
        await Promise.race([
            Promise.all(tasks),
            new Promise<void>((resolve) => window.setTimeout(resolve, 6_000)),
        ])
    }
    if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
    youtubeTimedWindowBuffering = false
    displayYoutubeTimedCue(video.currentTime * 1_000)
    const shouldResume = youtubeTimedResumeAfterBuffer
    youtubeTimedResumeAfterBuffer = false
    sendYoutubeStatus('active', '未来 25～35 秒最终译文已准备，正在后台继续预取')
    if (shouldResume) void video.play().catch(() => undefined)
}

function displayYoutubeTimedCue(currentMs: number) {
    if (youtubeDisplayMode === 'original') {
        youtubeCurrentDisplay = null
        updateYoutubeSubtitleDisplay()
        return
    }
    const index = findYoutubeCueIndex(currentMs)
    const active = youtubeTimedCues
        .slice(Math.max(0, index - 1), index + 2)
        .filter((cue) => cue.startMs <= currentMs + 120 && cue.endMs >= currentMs - 120 && cue.translation)
    if (active.length === 0) {
        youtubeCurrentDisplay = null
        updateYoutubeSubtitleDisplay()
        return
    }
    youtubeCurrentDisplay = {
        source: active.map((cue) => cue.text).join('\n'),
        target: active.map((cue) => cue.translation).join('\n'),
    }
    updateYoutubeSubtitleDisplay()
}

function findYoutubeCueIndex(currentMs: number) {
    let low = 0
    let high = youtubeTimedCues.length - 1
    let result = 0
    while (low <= high) {
        const middle = (low + high) >> 1
        if (youtubeTimedCues[middle].startMs <= currentMs) {
            result = middle
            low = middle + 1
        } else {
            high = middle - 1
        }
    }
    return result
}

function pumpYoutubeTimedTranslations(currentMs: number) {
    const aheadMs = getYoutubeTimedAheadMs()
    const windowEnd = currentMs + aheadMs
    while (youtubeTimedActiveRequests < 2) {
        const cues = youtubeTimedCues
            .filter((cue) => cue.endMs >= currentMs - 1_000 && cue.startMs <= windowEnd && !cue.state)
            .slice(0, 8)
        if (cues.length === 0) return
        cues.forEach((cue) => {
            cue.state = 'queued'
        })
        youtubeTimedActiveRequests += 1
        void translateYoutubeTimedCues(cues, youtubePipelineVersion)
    }
}

function getYoutubeTimedAheadMs() {
    const playbackRate = getYoutubePlaybackRate()
    return 25_000 + Math.min(10_000, Math.max(0, playbackRate - 1) * 10_000)
}

async function translateYoutubeTimedCues(cues: YoutubeTimedCue[], pipelineVersion: number) {
    try {
        if (
            youtubeSourceLanguage !== 'auto' &&
            isSameLanguage(youtubeSourceLanguage, youtubeTargetLanguage)
        ) {
            cues.forEach((cue) => {
                cue.translation = cue.text
                cue.state = 'done'
            })
            return
        }
        const sameLanguageResults = await Promise.all(
            cues.map((cue) =>
                youtubeSourceLanguage === 'auto'
                    ? isAlreadyTargetLanguage(cue.text, youtubeTargetLanguage)
                    : Promise.resolve(false),
            ),
        )
        const translatableCues = cues.filter((_, index) => !sameLanguageResults[index])
        cues.forEach((cue, index) => {
            if (sameLanguageResults[index]) {
                cue.translation = cue.text
                cue.state = 'done'
            }
        })
        if (translatableCues.length === 0) return
        const currentIndex = Math.max(0, cues[0].id - 1)
        const previousContext = youtubeTimedCues
            .slice(Math.max(0, currentIndex - 2), currentIndex)
            .map((cue) => cue.text)
            .join(' ')
        const sceneText = translatableCues.map((cue) => cue.text).join(' ')
        const context =
            `上文：${previousContext.slice(-120)}。` +
            `当前场景：${sceneText.slice(0, 360)}。` +
            `视频主题：${(youtubeVideoContext || document.title).slice(0, 90)}`
        const response = (await chrome.runtime.sendMessage({
            type: 'TRANSLATE_BATCH',
            items: translatableCues.map((cue) => ({id: cue.id, text: cue.text})),
            sourceLanguage: youtubeSourceLanguage,
            targetLanguage: youtubeTargetLanguage,
            translationMode: 'subtitle',
            translationStage: 'final',
            context,
            forceRefresh: false,
        })) as BatchResponse
        if (!response.ok || !response.translations) throw new Error(response.error || '字幕预翻译失败')
        if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
        const byId = new Map(response.translations.map((item) => [item.id, item.text]))
        translatableCues.forEach((cue) => {
            cue.translation = byId.get(cue.id) ?? ''
            cue.state = cue.translation ? 'done' : 'error'
        })
        addUsage(youtubeUsage, response.usage)
        await saveLastTranslationUsage(youtubeUsage)
        void chrome.runtime.sendMessage({type: 'YOUTUBE_USAGE', usage: {...youtubeUsage}})
        sendYoutubeStatus('active', '普通视频：字幕已按时间轴提前翻译并同步显示')
    } catch (error) {
        if (pipelineVersion === youtubePipelineVersion) {
            cues.forEach((cue) => {
                cue.retries = (cue.retries ?? 0) + 1
                cue.state = cue.retries < 2 ? undefined : 'error'
            })
            sendYoutubeStatus('error', error instanceof Error ? error.message : '字幕预翻译失败')
        }
    } finally {
        if (pipelineVersion !== youtubePipelineVersion) return
        youtubeTimedActiveRequests = Math.max(0, youtubeTimedActiveRequests - 1)
        scheduleYoutubeTimedTick(0)
    }
}

function scheduleYoutubeCommentTranslation(delay: number) {
    if (!youtubeActive || pageTranslationSettings || translating) return
    if (youtubeCommentsTranslating) {
        youtubeCommentPending = true
        return
    }
    if (youtubeCommentTimer !== null) window.clearTimeout(youtubeCommentTimer)
    youtubeCommentTimer = window.setTimeout(() => {
        youtubeCommentTimer = null
        void translateYoutubeComments()
    }, delay)
}

function handleYoutubeScroll() {
    scheduleYoutubeCommentTranslation(180)
}

async function translateYoutubeComments() {
    if (!youtubeActive || pageTranslationSettings || translating || youtubeCommentsTranslating) return
    const collected = collectYoutubeCommentNodes(24)
    if (collected.length === 0) return
    youtubeCommentsTranslating = true
    youtubeCommentPending = false
    const pipelineVersion = youtubePipelineVersion
    const usage = emptyUsage()
    try {
        const {nodes} = await filterTargetLanguageNodes(
            collected,
            youtubeSourceLanguage,
            youtubeTargetLanguage,
        )
        const batches = createProgressiveBatches(prioritizeVisibleNodes(nodes))
        const commentContext = getYoutubeCommentContext()
        let cursor = 0
        const workerCount = Math.min(2, batches.length)
        await Promise.all(
            Array.from({length: workerCount}, async () => {
                while (cursor < batches.length) {
                    const index = cursor
                    cursor += 1
                    const batch = batches[index]
                    const response = (await chrome.runtime.sendMessage({
                        type: 'TRANSLATE_BATCH',
                        items: batch.map(({id, original}) => ({id, text: original})),
                        sourceLanguage: youtubeSourceLanguage,
                        targetLanguage: youtubeTargetLanguage,
                        translationMode: 'comment',
                        translationStage: 'final',
                        context: commentContext,
                        forceRefresh: false,
                    })) as BatchResponse
                    if (!response.ok || !response.translations) {
                        throw new Error(response.error || 'YouTube 评论翻译失败')
                    }
                    if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
                    addUsage(usage, response.usage)
                    const byId = new Map(response.translations.map((item) => [item.id, item.text]))
                    batch.forEach((item) => {
                        const translated = byId.get(item.id)
                        if (!translated || !item.node.isConnected) return
                        originalTexts.set(item.node, item.original)
                        translatedTexts.set(item.node, translated)
                        youtubeCommentNodes.add(item.node)
                        item.node.nodeValue = renderText(item.original, translated, youtubeDisplayMode)
                    })
                    await waitForNextPaint()
                }
            }),
        )
        addUsage(youtubeUsage, usage)
        await saveLastTranslationUsage(youtubeUsage)
        void chrome.runtime.sendMessage({type: 'YOUTUBE_USAGE', usage: {...youtubeUsage}})
    } catch (error) {
        if (pipelineVersion === youtubePipelineVersion) {
            sendYoutubeStatus('error', error instanceof Error ? error.message : 'YouTube 评论翻译失败')
        }
    } finally {
        youtubeCommentsTranslating = false
        if (youtubeCommentPending && youtubeActive) scheduleYoutubeCommentTranslation(220)
    }
}

function getYoutubeCommentContext() {
    const metadataTitle = document.querySelector<HTMLMetaElement>('meta[name="title"]')?.content?.trim()
    const visibleTitle = document
        .querySelector<HTMLElement>('h1.ytd-watch-metadata yt-formatted-string, #title h1')
        ?.textContent?.trim()
    const title = metadataTitle || visibleTitle || document.title.replace(/\s*[-–]\s*YouTube\s*$/i, '').trim()
    return title ? `YouTube 视频标题：${title}` : 'YouTube 视频评论区'
}

function collectYoutubeCommentNodes(limit: number) {
    const result: PageNode[] = []
    const roots = document.querySelectorAll<HTMLElement>(
        'ytd-comment-view-model #content-text, ytd-comment-renderer #content-text',
    )
    for (const root of roots) {
        const rect = root.getBoundingClientRect()
        if (rect.bottom < -300 || rect.top > window.innerHeight + 600) continue
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        let current: Node | null
        while ((current = walker.nextNode()) && result.length < limit) {
            const node = current as Text
            const value = node.nodeValue ?? ''
            const original = originalTexts.get(node)
            const translated = translatedTexts.get(node)
            if (original && translated) {
                const expected = renderText(original, translated, youtubeDisplayMode)
                if (value === expected) continue
                originalTexts.delete(node)
                translatedTexts.delete(node)
                youtubeCommentNodes.delete(node)
            }
            const skipped = skippedPageNodes.get(node)
            if (skipped !== undefined) {
                if (value === skipped) continue
                skippedPageNodes.delete(node)
            }
            if (!isTranslatableText(value) || shouldSkipElement(node.parentElement ?? root)) continue
            result.push({id: result.length, node, original: value})
        }
        if (result.length >= limit) break
    }
    return result
}

function restoreYoutubeComments() {
    youtubeCommentNodes.forEach((node) => {
        const original = originalTexts.get(node)
        if (original && node.isConnected) node.nodeValue = original
        originalTexts.delete(node)
        translatedTexts.delete(node)
    })
    youtubeCommentNodes.clear()
}

function scheduleYoutubeCaptionRead(immediate: boolean) {
    if (!youtubeActive) return
    if (youtubeReadTimer !== null) {
        if (!immediate) return
        window.clearTimeout(youtubeReadTimer)
    }
    youtubeReadTimer = window.setTimeout(() => {
        youtubeReadTimer = null
        observeYoutubeCaption()
    }, immediate ? 0 : 50)
}

function observeYoutubeCaption() {
    if (!youtubeActive) return
    const currentVideoId = getYoutubeVideoId()
    if (currentVideoId && currentVideoId !== youtubeVideoId) {
        resetYoutubeCaptionPipeline(false)
        void initializeYoutubeSource()
        return
    }
    if (youtubePlaybackKind === 'detecting' || youtubePlaybackKind === 'prefetch') return
    const currentCaption = readYoutubeCaptionText()
    if (!currentCaption) {
        sendYoutubeStatus('waiting', '未检测到字幕，请在播放器中开启 CC 字幕')
        return
    }

    const addition = extractCaptionAddition(youtubeLastObservedCaption, currentCaption)
    youtubeLastObservedCaption = currentCaption
    if (!addition) return

    if (youtubeDisplayMode === 'original') {
        sendYoutubeStatus('active', '正在显示 YouTube 原字幕')
        return
    }

    youtubeCaptionBuffer = `${youtubeCaptionBuffer} ${addition}`.replace(/\s+/g, ' ').trim()
    const playbackRate = getYoutubePlaybackRate()
    const useLiveDrafts = youtubePlaybackKind === 'live' && youtubeLiveMode === 'low-latency'
    if (!youtubeBufferStartedAt) {
        youtubeBufferStartedAt = Date.now()
        const maxWait = useLiveDrafts
            ? Math.max(420, Math.round(1_100 / playbackRate))
            : Math.max(1_200, Math.round(2_800 / playbackRate))
        youtubeMaxWaitTimer = window.setTimeout(() => flushYoutubeCaptionBuffer(), maxWait)
    }

    if (hasSentenceEnding(youtubeCaptionBuffer)) {
        if (youtubeFlushTimer !== null) window.clearTimeout(youtubeFlushTimer)
        youtubeFlushTimer = window.setTimeout(
            () => flushYoutubeCaptionBuffer(),
            useLiveDrafts
                ? Math.max(20, Math.round(55 / playbackRate))
                : Math.max(60, Math.round(140 / playbackRate)),
        )
    } else {
        if (youtubeFlushTimer !== null) window.clearTimeout(youtubeFlushTimer)
        const pauseWait = useLiveDrafts
            ? Math.max(140, Math.round(360 / playbackRate))
            : Math.max(320, Math.round(700 / playbackRate))
        youtubeFlushTimer = window.setTimeout(() => flushYoutubeCaptionBuffer(), pauseWait)
    }
}

function getYoutubePlaybackRate() {
    const rate = document.querySelector<HTMLVideoElement>('video.html5-main-video')?.playbackRate ?? 1
    return Number.isFinite(rate) && rate > 0 ? rate : 1
}

function extractCaptionAddition(previous: string, current: string) {
    if (!current || current === previous) return ''
    if (!previous) return current
    if (current.startsWith(previous)) return current.slice(previous.length).trim()
    if (previous.endsWith(current)) return ''

    const previousTokens = previous.split(/\s+/).filter(Boolean)
    const currentTokens = current.split(/\s+/).filter(Boolean)
    const maxOverlap = Math.min(previousTokens.length, currentTokens.length)
    for (let size = maxOverlap; size > 0; size -= 1) {
        const previousTail = previousTokens.slice(-size).join(' ')
        const currentHead = currentTokens.slice(0, size).join(' ')
        if (previousTail === currentHead) return currentTokens.slice(size).join(' ')
    }

    const maxCharacters = Math.min(previous.length, current.length, 80)
    for (let size = maxCharacters; size > 1; size -= 1) {
        if (previous.slice(-size) === current.slice(0, size)) return current.slice(size).trim()
    }
    return current
}

function hasSentenceEnding(text: string) {
    return /[.!?。！？]["'”’）)]?$/.test(text.trim())
}

function flushYoutubeCaptionBuffer() {
    if (youtubeFlushTimer !== null) window.clearTimeout(youtubeFlushTimer)
    if (youtubeMaxWaitTimer !== null) window.clearTimeout(youtubeMaxWaitTimer)
    youtubeFlushTimer = null
    youtubeMaxWaitTimer = null
    youtubeBufferStartedAt = 0
    const fragment = youtubeCaptionBuffer.trim()
    youtubeCaptionBuffer = ''
    if (!fragment) return

    const rollingMode = youtubePlaybackKind === 'live' && youtubeLiveMode === 'low-latency'
    const context = `上文：${youtubeObservedContext.slice(-140)}。视频主题：${(youtubeVideoContext || document.title).slice(0, 90)}`
    let text = fragment
    let replaceHistory = false
    let translationStage: 'draft' | 'final' = rollingMode ? 'draft' : 'final'
    const sentenceId = rollingMode ? youtubeLiveSentenceId : undefined
    if (rollingMode) {
        if (!youtubeLiveRollingStartedAt) youtubeLiveRollingStartedAt = Date.now()
        if (youtubeLiveRollingSource) {
            text = `${youtubeLiveRollingSource} ${fragment}`.replace(/\s+/g, ' ').trim()
            replaceHistory = true
        }
        const playbackRate = getYoutubePlaybackRate()
        const reachedBoundary =
            hasSentenceEnding(text) ||
            text.length >= 140 ||
            Date.now() - youtubeLiveRollingStartedAt >= Math.max(2_400, 4_500 / playbackRate)
        if (reachedBoundary) {
            translationStage = 'final'
            youtubeObservedContext = `${youtubeObservedContext} ${text}`.trim().slice(-240)
            youtubeLiveRollingSource = ''
            youtubeLiveRollingStartedAt = 0
            youtubeLiveSentenceId += 1
        } else {
            youtubeLiveRollingSource = text
        }
    } else {
        youtubeObservedContext = `${youtubeObservedContext} ${text}`.trim().slice(-240)
    }

    if (sentenceId !== undefined) {
        const superseded = youtubeQueue.filter((item) => item.sentenceId === sentenceId)
        youtubeQueue = youtubeQueue.filter((item) => item.sentenceId !== sentenceId)
        superseded.forEach((item) => {
            youtubePendingResults.set(item.id, {source: item.text, target: ''})
        })
        if (superseded.length > 0) commitYoutubeResults()
    }
    youtubeQueue.push({
        id: youtubeNextChunkId,
        text,
        context,
        replaceHistory,
        sentenceId,
        translationStage,
    })
    youtubeNextChunkId += 1
    pumpYoutubeTranslationQueue()
}

function pumpYoutubeTranslationQueue() {
    if (!youtubeActive) return
    const playbackRate = getYoutubePlaybackRate()
    const concurrency =
        youtubePlaybackKind === 'live'
            ? 1
            : playbackRate >= 1.75 ? 4 : playbackRate >= 1.25 ? 3 : 2
    while (youtubeActiveRequests < concurrency && youtubeQueue.length > 0) {
        if (youtubePlaybackKind === 'live') {
            const chunk = youtubeQueue.shift() as YoutubeCaptionChunk
            youtubeActiveRequests += 1
            void translateYoutubeLiveChunk(chunk, youtubePipelineVersion)
            continue
        }
        const maxBatchSize = playbackRate >= 1.75 ? 3 : playbackRate >= 1.25 ? 2 : 1
        const chunks = youtubeQueue.splice(0, Math.min(maxBatchSize, youtubeQueue.length))
        youtubeActiveRequests += 1
        void translateYoutubeChunks(chunks, youtubePipelineVersion)
    }
}

async function translateYoutubeLiveChunk(chunk: YoutubeCaptionChunk, pipelineVersion: number) {
    try {
        const sameLanguage =
            (youtubeSourceLanguage !== 'auto' &&
                isSameLanguage(youtubeSourceLanguage, youtubeTargetLanguage)) ||
            (youtubeSourceLanguage === 'auto' &&
                (await isAlreadyTargetLanguage(chunk.text, youtubeTargetLanguage)))
        if (sameLanguage) {
            youtubePendingResults.set(chunk.id, {
                source: chunk.text,
                target: chunk.text,
                replaceHistory: chunk.replaceHistory,
            })
            commitYoutubeResults()
            return
        }
        sendYoutubeStatus(
            'translating',
            youtubeLiveMode === 'low-latency' ? '直播流式翻译中…' : '直播完整句翻译中…',
        )
        const result = await requestYoutubeStreamTranslation(chunk, pipelineVersion)
        if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return
        youtubePendingResults.set(chunk.id, {
            source: chunk.text,
            target: result.text,
            replaceHistory: chunk.replaceHistory,
        })
        addUsage(youtubeUsage, result.usage)
        await saveLastTranslationUsage(youtubeUsage)
        void chrome.runtime.sendMessage({type: 'YOUTUBE_USAGE', usage: {...youtubeUsage}})
        commitYoutubeResults()
    } catch (error) {
        if (pipelineVersion === youtubePipelineVersion) {
            youtubePendingResults.set(chunk.id, {source: chunk.text, target: ''})
            commitYoutubeResults()
            sendYoutubeStatus('error', error instanceof Error ? error.message : '直播字幕翻译失败')
        }
    } finally {
        if (pipelineVersion !== youtubePipelineVersion) return
        youtubeActiveRequests = Math.max(0, youtubeActiveRequests - 1)
        pumpYoutubeTranslationQueue()
    }
}

function requestYoutubeStreamTranslation(
    chunk: YoutubeCaptionChunk,
    pipelineVersion: number,
): Promise<{ text: string; usage?: UsageBreakdown }> {
    const port = ensureYoutubeStreamPort()
    const requestId = `${pipelineVersion}-${chunk.id}-${Date.now()}`
    return new Promise((resolve, reject) => {
        youtubeStreamPending.set(requestId, {chunk, pipelineVersion, resolve, reject})
        port.postMessage({
            type: 'TRANSLATE_SUBTITLE_STREAM',
            requestId,
            itemId: chunk.id,
            text: chunk.text,
            sourceLanguage: youtubeSourceLanguage,
            targetLanguage: youtubeTargetLanguage,
            context: chunk.context,
            translationStage: chunk.translationStage,
        })
    })
}

function ensureYoutubeStreamPort() {
    if (youtubeStreamPort) return youtubeStreamPort
    const port = chrome.runtime.connect({name: 'deepseek-subtitle-stream'})
    youtubeStreamPort = port
    port.onMessage.addListener((message: {
        type?: string
        requestId?: string
        text?: string
        usage?: UsageBreakdown
        error?: string
    }) => {
        if (!message.requestId) return
        const pending = youtubeStreamPending.get(message.requestId)
        if (!pending || pending.pipelineVersion !== youtubePipelineVersion) return
        if (message.type === 'SUBTITLE_STREAM_DELTA' && youtubeLiveMode === 'low-latency' && message.text) {
            if (pending.chunk.id === youtubeNextDisplayId) {
                youtubeCurrentDisplay = {
                    source: pending.chunk.text,
                    target: message.text,
                    replaceHistory: pending.chunk.replaceHistory,
                }
                updateYoutubeSubtitleDisplay()
            }
            return
        }
        if (message.type === 'SUBTITLE_STREAM_DONE' && message.text) {
            youtubeStreamPending.delete(message.requestId)
            pending.resolve({text: message.text, usage: message.usage})
            return
        }
        if (message.type === 'SUBTITLE_STREAM_ERROR') {
            youtubeStreamPending.delete(message.requestId)
            pending.reject(new Error(message.error || 'DeepSeek 流式翻译失败'))
        }
    })
    port.onDisconnect.addListener(() => {
        if (youtubeStreamPort && youtubeStreamPort !== port) return
        const error = new Error(chrome.runtime.lastError?.message || 'DeepSeek 流式连接已断开')
        youtubeStreamPending.forEach((pending) => pending.reject(error))
        youtubeStreamPending.clear()
        if (youtubeStreamPort === port) youtubeStreamPort = null
    })
    return port
}

function closeYoutubeStreamPort() {
    if (!youtubeStreamPort) return
    const port = youtubeStreamPort
    youtubeStreamPort = null
    const error = new Error('字幕翻译设置已更新')
    youtubeStreamPending.forEach((pending) => pending.reject(error))
    youtubeStreamPending.clear()
    port.disconnect()
}

async function translateYoutubeChunks(chunks: YoutubeCaptionChunk[], pipelineVersion: number) {
    try {
        const sameLanguageResults = await Promise.all(
            chunks.map(async (chunk) =>
                (youtubeSourceLanguage !== 'auto' &&
                    isSameLanguage(youtubeSourceLanguage, youtubeTargetLanguage)) ||
                (youtubeSourceLanguage === 'auto' &&
                    (await isAlreadyTargetLanguage(chunk.text, youtubeTargetLanguage))),
            ),
        )
        const translatableChunks = chunks.filter((_, index) => !sameLanguageResults[index])
        chunks.forEach((chunk, index) => {
            if (sameLanguageResults[index]) {
                youtubePendingResults.set(chunk.id, {
                    source: chunk.text,
                    target: chunk.text,
                    replaceHistory: chunk.replaceHistory,
                })
            }
        })
        if (translatableChunks.length === 0) {
            commitYoutubeResults()
            return
        }

        sendYoutubeStatus(
            'translating',
            youtubeQueue.length > 0
                ? `并行翻译中，等待处理 ${youtubeQueue.length} 段`
                : '正在翻译字幕…',
        )
        const response = (await chrome.runtime.sendMessage({
            type: 'TRANSLATE_BATCH',
            items: translatableChunks.map((chunk) => ({id: chunk.id, text: chunk.text})),
            sourceLanguage: youtubeSourceLanguage,
            targetLanguage: youtubeTargetLanguage,
            translationMode: 'subtitle',
            translationStage: 'final',
            context: translatableChunks[0].context,
            forceRefresh: false,
        })) as BatchResponse
        if (!response.ok || !response.translations) {
            throw new Error(response.error || 'YouTube 字幕翻译失败')
        }
        if (!youtubeActive || pipelineVersion !== youtubePipelineVersion) return

        const translations = new Map(response.translations.map((item) => [item.id, item.text]))
        translatableChunks.forEach((chunk) => {
            youtubePendingResults.set(chunk.id, {
                source: chunk.text,
                target: translations.get(chunk.id) ?? '',
                replaceHistory: chunk.replaceHistory,
            })
        })
        addUsage(youtubeUsage, response.usage)
        await saveLastTranslationUsage(youtubeUsage)
        void chrome.runtime.sendMessage({type: 'YOUTUBE_USAGE', usage: {...youtubeUsage}})
        commitYoutubeResults()
    } catch (error) {
        if (pipelineVersion === youtubePipelineVersion) {
            chunks.forEach((chunk) => {
                youtubePendingResults.set(chunk.id, {source: chunk.text, target: ''})
            })
            commitYoutubeResults()
            sendYoutubeStatus('error', error instanceof Error ? error.message : 'YouTube 字幕翻译失败')
        }
    } finally {
        if (pipelineVersion !== youtubePipelineVersion) return
        youtubeActiveRequests = Math.max(0, youtubeActiveRequests - 1)
        pumpYoutubeTranslationQueue()
    }
}

function commitYoutubeResults() {
    const committed: YoutubeDisplayChunk[] = []
    while (youtubePendingResults.has(youtubeNextDisplayId)) {
        const result = youtubePendingResults.get(youtubeNextDisplayId) as YoutubeDisplayChunk
        youtubePendingResults.delete(youtubeNextDisplayId)
        youtubeNextDisplayId += 1
        if (result.target) {
            if (result.replaceHistory) committed.length = 0
            committed.push(result)
        }
    }
    if (committed.length > 0) {
        if (committed[0].replaceHistory) youtubeDisplayHistory = []
        youtubeDisplayHistory.push({
            source: committed.map((item) => item.source).join('\n'),
            target: committed.map((item) => item.target).join('\n'),
        })
        const latestLength = committed[committed.length - 1]?.target.length ?? 0
        const historyLimit = latestLength > 70 || getYoutubePlaybackRate() >= 1.5 ? 1 : 2
        youtubeDisplayHistory = youtubeDisplayHistory.slice(-historyLimit)
        youtubeCurrentDisplay = {
            source: youtubeDisplayHistory.map((item) => item.source).join('\n'),
            target: youtubeDisplayHistory.map((item) => item.target).join('\n'),
        }
        updateYoutubeSubtitleDisplay()
    }
    if (youtubeQueue.length === 0 && youtubeActiveRequests <= 1) {
        sendYoutubeStatus('active', 'YouTube 字幕翻译运行中')
    }
}

function readYoutubeCaptionText() {
    const segments = Array.from(document.querySelectorAll<HTMLElement>('.ytp-caption-segment')).filter(
        (element) => element.offsetParent !== null && element.textContent?.trim(),
    )
    const elements =
        segments.length > 0
            ? segments
            : Array.from(document.querySelectorAll<HTMLElement>('.caption-visual-line')).filter(
                (element) => element.offsetParent !== null && element.textContent?.trim(),
            )
    return elements
        .map((element) => element.textContent?.trim() ?? '')
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
}

function ensureYoutubeSubtitleStyles() {
    if (document.getElementById('deepseek-youtube-subtitle-style')) return
    const style = document.createElement('style')
    style.id = 'deepseek-youtube-subtitle-style'
    style.textContent = `
    #deepseek-youtube-subtitle {
      position: absolute;
      left: 6%;
      right: 6%;
      bottom: 10%;
      z-index: 1001;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: .18em;
      pointer-events: none;
      text-align: center;
      white-space: pre-line;
      text-shadow: 0 2px 4px #000, 0 0 8px #000, 0 0 2px #000;
      max-height: 34%;
      overflow: hidden;
    }
    #deepseek-youtube-subtitle .deepseek-youtube-target {
      color: #fff;
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      font: 750 clamp(17px, 1.8vw, 28px)/1.28 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
    }
    #deepseek-youtube-subtitle .deepseek-youtube-source {
      color: #f0f0f0;
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      font: 600 clamp(13px, 1.25vw, 20px)/1.28 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    #deepseek-youtube-subtitle > div {
      width: fit-content;
      max-width: 100%;
      padding: .08em .35em;
      border-radius: .18em;
      background: rgba(0, 0, 0, .58);
    }
    html.deepseek-youtube-hide-native .ytp-caption-window-container { opacity: 0 !important; }
  `
    document.documentElement.appendChild(style)
}

function updateYoutubeSubtitleDisplay() {
    if (!youtubeActive) return
    const current = youtubeCurrentDisplay
    const hasTranslation = Boolean(current?.target)
    const customDisplay = youtubeDisplayMode !== 'original' && hasTranslation
    document.documentElement.classList.toggle('deepseek-youtube-hide-native', customDisplay)

    let overlay = document.getElementById('deepseek-youtube-subtitle')
    if (!customDisplay || !current) {
        overlay?.remove()
        return
    }

    const player = document.querySelector<HTMLElement>('.html5-video-player')
    if (!player) return
    if (!overlay) {
        overlay = document.createElement('div')
        overlay.id = 'deepseek-youtube-subtitle'
        overlay.setAttribute('data-deepseek-translator-ignore', 'true')
        player.appendChild(overlay)
    }
    overlay.replaceChildren()
    const target = document.createElement('div')
    target.className = 'deepseek-youtube-target'
    target.textContent = current.target
    overlay.appendChild(target)

    if (youtubeDisplayMode === 'bilingual') {
        const source = document.createElement('div')
        source.className = 'deepseek-youtube-source'
        source.textContent = current.source
        overlay.appendChild(source)
    }
}

function sendYoutubeStatus(status: string, message: string) {
    void chrome.runtime.sendMessage({type: 'YOUTUBE_SUBTITLE_STATUS', status, message})
}

async function autoTranslateIfEnabled() {
    const settings = await chrome.storage.local.get({
        apiKey: '',
        sourceLanguage: 'auto',
        targetLanguage: 'zh-CN',
        displayMode: 'translated' as DisplayMode,
        autoTranslateSites: [] as string[],
        translationStrategy: 'hybrid',
        microsoftTranslatorKey: '',
    })
    if (
        !hasConfiguredTranslationProvider(
            settings.translationStrategy,
            settings.apiKey,
            settings.microsoftTranslatorKey,
        ) ||
        !settings.autoTranslateSites.includes(location.origin) ||
        translating
    ) return

    translating = true
    try {
        const result = await translatePage(
            settings.sourceLanguage,
            settings.targetLanguage,
            false,
            normalizeDisplayMode(settings.displayMode),
        )
        startPageDynamicTranslation({
            sourceLanguage: settings.sourceLanguage,
            targetLanguage: settings.targetLanguage,
            displayMode: normalizeDisplayMode(settings.displayMode),
        })
        void chrome.runtime.sendMessage({type: 'AUTO_TRANSLATION_DONE', ...result})
    } catch (error) {
        void chrome.runtime.sendMessage({
            type: 'AUTO_TRANSLATION_ERROR',
            error: error instanceof Error ? error.message : '自动翻译失败',
        })
    } finally {
        translating = false
    }
}

function startPageDynamicTranslation(settings: PageTranslationSettings) {
    pageTranslationSettings = {...settings}
    pageTranslationObserver?.disconnect()
    pageTranslationObserver = new MutationObserver((mutations) => {
        if (mutations.some(isRelevantPageMutation)) schedulePageIncrementalTranslation(420)
    })
    pageTranslationObserver.observe(document.body ?? document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden', 'aria-hidden'],
    })
    schedulePageIncrementalTranslation(500)
    scheduleVisiblePageQualityRefinement()
}

function schedulePageIncrementalTranslation(delay: number) {
    if (!pageTranslationSettings || pageMutationTimer !== null) return
    pageMutationTimer = window.setTimeout(() => {
        pageMutationTimer = null
        void runPageIncrementalTranslation()
    }, delay)
}

async function runPageIncrementalTranslation() {
    const settings = pageTranslationSettings
    if (!settings) return
    if (translating) {
        pageMutationPending = true
        schedulePageIncrementalTranslation(500)
        return
    }

    translating = true
    pageMutationPending = false
    try {
        const result = await translatePage(
            settings.sourceLanguage,
            settings.targetLanguage,
            false,
            settings.displayMode,
            true,
        )
        if (result.translated + result.skipped >= 1_000) pageMutationPending = true
    } catch (error) {
        void chrome.runtime.sendMessage({
            type: 'AUTO_TRANSLATION_ERROR',
            error: error instanceof Error ? error.message : '动态内容翻译失败',
        })
    } finally {
        translating = false
        if (pageMutationPending) schedulePageIncrementalTranslation(450)
    }
}

function isRelevantPageMutation(mutation: MutationRecord) {
    if (mutation.type === 'characterData') {
        const node = mutation.target as Text
        const parent = node.parentElement
        if (!parent || shouldSkipElement(parent)) return false

        const original = originalTexts.get(node)
        const translated = translatedTexts.get(node)
        if (original && translated && pageTranslationSettings) {
            const expected = renderText(original, translated, pageTranslationSettings.displayMode)
            if (node.nodeValue === expected) return false
            originalTexts.delete(node)
            translatedTexts.delete(node)
        }
        const skippedText = skippedPageNodes.get(node)
        if (skippedText !== undefined) {
            if (node.nodeValue === skippedText) return false
            skippedPageNodes.delete(node)
        }
        return isTranslatableText(node.nodeValue ?? '')
    }

    if (mutation.type === 'attributes') {
        const element = mutation.target as HTMLElement
        return !shouldSkipElement(element) && isTranslatableText(element.textContent ?? '')
    }

    const container = mutation.target instanceof HTMLElement ? mutation.target : mutation.target.parentElement
    if (container && shouldSkipElement(container)) return false
    return Array.from(mutation.addedNodes).some((node) => {
        const element = node instanceof HTMLElement ? node : node.parentElement
        if (element && shouldSkipElement(element)) return false
        return isTranslatableText(node.textContent ?? '')
    })
}

async function translatePage(
    sourceLanguage: string,
    targetLanguage: string,
    forceRefresh: boolean,
    displayMode: DisplayMode,
    onlyUntranslated = false,
) {
    if (!onlyUntranslated) resetPageQualityRefinement()
    const collectedBlocks = collectPageBlocks(onlyUntranslated)
    if (collectedBlocks.length === 0) {
        if (onlyUntranslated) return {translated: 0, cached: 0, skipped: 0, usage: emptyUsage()}
        throw new Error('当前页面没有可翻译的文本')
    }

    const {translationStrategy = 'hybrid'} = await chrome.storage.local.get({
        translationStrategy: 'hybrid' as TranslationStrategy,
    })
    const foregroundCandidates = collectedBlocks.filter((block) => block.priority === 0)
    const backgroundCandidates = collectedBlocks.filter((block) => block.priority !== 0)
    const foregroundResult = await filterTargetLanguageBlocks(
        foregroundCandidates,
        sourceLanguage,
        targetLanguage,
    )
    const pageContext = buildGlobalPageContext()
    const directQualityBlocks =
        translationStrategy === 'hybrid'
            ? foregroundResult.blocks.filter((block) =>
                shouldTranslatePageBlockWithQualityFirst(block),
            )
            : []
    const directQualityIds = new Set(directQualityBlocks.map((block) => block.id))
    const draftForegroundBlocks =
        translationStrategy === 'hybrid'
            ? foregroundResult.blocks.filter((block) => !directQualityIds.has(block.id))
            : foregroundResult.blocks
    const draftForegroundBatches = createPageBatches(
        draftForegroundBlocks,
        translationStrategy,
    )
    const qualityForegroundBatches = createPageBatches(directQualityBlocks, 'deepseek')
    let skipped = foregroundResult.skipped
    let completed = foregroundResult.skipped
    let translated = 0
    let cached = 0
    const usage = emptyUsage()
    const providers = emptyProviderBreakdown()
    const translatedBlockIds = new Set<number>()
    const configuredWorkers =
        translationStrategy === 'microsoft' ? 4 : translationStrategy === 'hybrid' ? 3 : 2
    const total = collectedBlocks.length
    const translationUrl = location.href

    try {
        const processBatch = async (
            batch: PageBlock[],
            translationStage: 'draft' | 'final',
            countProgress: boolean,
        ) => {
            const response = (await chrome.runtime.sendMessage({
                type: 'TRANSLATE_BATCH',
                items: batch.map(({id, original, context}) => ({id, text: original, context})),
                sourceLanguage,
                targetLanguage,
                translationMode: 'page',
                translationStage,
                textType: 'html',
                reuseMicrosoftCache: !countProgress && translationStage === 'final',
                context: pageContext,
                forceRefresh,
            })) as BatchResponse

            if (!response.ok || !response.translations) {
                throw new Error(response.error || '翻译请求失败')
            }

            if (countProgress) cached += response.cached ?? 0
            addUsage(usage, response.usage)
            addProviderBreakdown(providers, response.providers)
            const byId = new Map(response.translations.map((item) => [item.id, item.text]))
            for (const block of batch) {
                const translatedHtml = byId.get(block.id)
                if (!translatedHtml) continue
                const applied = applyTranslatedPageBlock(block, translatedHtml, displayMode)
                if (applied && translationStage === 'final') {
                    block.bindings.forEach((binding) => qualityRefinedTexts.add(binding.node))
                } else if (
                    applied &&
                    translationStrategy === 'hybrid' &&
                    translationStage === 'draft' &&
                    block.priority !== 0
                ) {
                    observePageBlockForQuality(block)
                }
                if (applied && !translatedBlockIds.has(block.id)) {
                    translatedBlockIds.add(block.id)
                    translated += 1
                }
            }

            await waitForNextPaint()

            if (countProgress) completed += batch.length
            void chrome.runtime.sendMessage({
                type: 'TRANSLATION_PROGRESS',
                completed,
                total,
                translated,
                cached,
                skipped,
                usage: {...usage},
                providers: {...providers},
            })
        }
        const foregroundStage = translationStrategy === 'hybrid' ? 'draft' : 'final'
        const foregroundPromise = Promise.all([
            runConcurrentPageBatches(draftForegroundBatches, 2, (batch) =>
                processBatch(batch, foregroundStage, true),
            ),
            runConcurrentPageBatches(qualityForegroundBatches, 2, (batch) =>
                processBatch(batch, 'final', true),
            ),
        ])
        const backgroundFilterPromise = filterTargetLanguageBlocks(
            backgroundCandidates,
            sourceLanguage,
            targetLanguage,
        )
        await foregroundPromise
        if (
            draftForegroundBatches.length + qualityForegroundBatches.length > 0 &&
            backgroundCandidates.length > 0
        ) {
            void chrome.runtime.sendMessage({
                type: 'TRANSLATION_FOREGROUND_DONE',
                completed,
                total,
            })
        }

        const refinementPromise =
            translationStrategy === 'hybrid'
                ? runConcurrentPageBatches(draftForegroundBatches, 2, (batch) =>
                    processBatch(batch, 'final', false),
                )
                : Promise.resolve()
        const backgroundResult = await backgroundFilterPromise
        skipped += backgroundResult.skipped
        completed += backgroundResult.skipped
        const backgroundBatches = createPageBatches(
            [...backgroundResult.blocks].sort(
                (left, right) => left.priority - right.priority || left.id - right.id,
            ),
            translationStrategy,
        )
        await refinementPromise
        if (location.href === translationUrl) {
            const backgroundStage = translationStrategy === 'hybrid' ? 'draft' : 'final'
            await runConcurrentPageBatches(backgroundBatches, configuredWorkers, (batch) =>
                processBatch(batch, backgroundStage, true),
            )
        }
    } catch (error) {
        await saveLastTranslationUsage(usage, providers)
        throw error
    }

    if (translated === 0 && skipped === collectedBlocks.length) {
        void chrome.runtime.sendMessage({
            type: 'TRANSLATION_PROGRESS',
            completed: total,
            total,
            translated,
            cached,
            skipped,
            usage: {...usage},
            providers: {...providers},
        })
    }

    await saveLastTranslationUsage(usage, providers)
    return {translated, cached, skipped, usage, providers}
}

function shouldTranslatePageBlockWithQualityFirst(block: PageBlock) {
    return /(?:^|;)type:(?:social-post-title|article-title|social-post-flair)(?:;|$)/i.test(
        block.context,
    )
}

function emptyUsage(): UsageBreakdown {
    return {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
        costUsd: 0,
    }
}

function addUsage(target: UsageBreakdown, value?: UsageBreakdown) {
    if (!value) return
    target.promptTokens += value.promptTokens
    target.completionTokens += value.completionTokens
    target.totalTokens += value.totalTokens
    target.cacheHitTokens += value.cacheHitTokens
    target.cacheMissTokens += value.cacheMissTokens
    target.costUsd += value.costUsd
}

function emptyProviderBreakdown(): ProviderBreakdown {
    return {
        microsoftCharacters: 0,
        microsoftItems: 0,
        deepSeekItems: 0,
        deepSeekRequests: 0,
    }
}

function addProviderBreakdown(target: ProviderBreakdown, value?: ProviderBreakdown) {
    if (!value) return
    target.microsoftCharacters += value.microsoftCharacters
    target.microsoftItems += value.microsoftItems
    target.deepSeekItems += value.deepSeekItems
    target.deepSeekRequests += value.deepSeekRequests
}

async function saveLastTranslationUsage(
    usage: UsageBreakdown,
    providers: ProviderBreakdown = emptyProviderBreakdown(),
) {
    await chrome.storage.local.set({
        lastTranslationUsage: {
            usage: {...usage},
            providers: {...providers},
            completedAt: Date.now(),
            pageUrl: location.href,
        },
    })
}

async function filterTargetLanguageNodes(
    nodes: PageNode[],
    sourceLanguage: string,
    targetLanguage: string,
) {
    if (sourceLanguage !== 'auto') {
        if (isSameLanguage(sourceLanguage, targetLanguage)) {
            nodes.forEach(resetSkippedNode)
            return {nodes: [] as PageNode[], skipped: nodes.length}
        }
        if (isChineseVariantConversion(sourceLanguage, targetLanguage)) {
            return {nodes, skipped: 0}
        }
    }

    const result: PageNode[] = []
    let skipped = 0
    let cursor = 0
    const workerCount = Math.min(8, nodes.length)

    await Promise.all(
        Array.from({length: workerCount}, async () => {
            while (cursor < nodes.length) {
                const index = cursor
                cursor += 1
                const node = nodes[index]
                if (await isAlreadyTargetLanguage(node.original, targetLanguage)) {
                    resetSkippedNode(node)
                    skipped += 1
                } else {
                    result.push(node)
                }
            }
        }),
    )

    result.sort((left, right) => left.id - right.id)
    return {nodes: result, skipped}
}

async function isAlreadyTargetLanguage(text: string, targetLanguage: string) {
    const strongMatch = detectByWritingSystem(text, targetLanguage)
    if (strongMatch !== null) return strongMatch
    const sample = text.trim().replace(/\s+/g, ' ').slice(0, 2_000)
    const cacheKey = `${targetLanguage}\u0000${sample}`
    const cached = languageDetectionCache.get(cacheKey)
    if (cached) return cached
    const detectionPromise = chrome.i18n.detectLanguage(sample).then(
        (detection) => {
            const bestMatch = detection.languages[0]
            if (!bestMatch || !isSameLanguage(bestMatch.language, targetLanguage)) return false
            return detection.isReliable || bestMatch.percentage >= 50
        },
        () => false,
    )
    languageDetectionCache.set(cacheKey, detectionPromise)
    while (languageDetectionCache.size > 2_000) {
        const oldestKey = languageDetectionCache.keys().next().value as string | undefined
        if (!oldestKey) break
        languageDetectionCache.delete(oldestKey)
    }
    return detectionPromise
}

function detectByWritingSystem(text: string, targetLanguage: string): boolean | null {
    const letters = text.match(/\p{L}/gu)?.length ?? 0
    if (letters === 0) return false
    const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0
    const han = count(/\p{Script=Han}/gu)
    const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)
    const hangul = count(/\p{Script=Hangul}/gu)
    const cyrillic = count(/\p{Script=Cyrillic}/gu)
    const arabic = count(/\p{Script=Arabic}/gu)
    const target = targetLanguage.toLowerCase()

    if (target.startsWith('zh')) return han / letters >= 0.35 && kana === 0 && hangul === 0
    if (target === 'ja') return kana > 0 ? true : han > 0 ? null : false
    if (target === 'ko') return hangul / letters >= 0.35
    if (target === 'ru') return cyrillic / letters >= 0.35
    if (target === 'ar') return arabic / letters >= 0.35

    if (han > 0 || kana > 0 || hangul > 0 || cyrillic > 0 || arabic > 0) return false
    return null
}

function isSameLanguage(sourceLanguage: string, targetLanguage: string) {
    const source = sourceLanguage.toLowerCase().replace('_', '-')
    const target = targetLanguage.toLowerCase().replace('_', '-')
    if (source === target) return true
    const sourceBase = source.split('-')[0]
    const targetBase = target.split('-')[0]
    if (sourceBase !== targetBase) return false
    if (sourceBase !== 'zh') return true
    return source === 'zh' || target === 'zh'
}

function isChineseVariantConversion(sourceLanguage: string, targetLanguage: string) {
    const source = sourceLanguage.toLowerCase().replace('_', '-')
    const target = targetLanguage.toLowerCase().replace('_', '-')
    return source.startsWith('zh-') && target.startsWith('zh-') && source !== target
}

function resetSkippedNode(item: PageNode) {
    const original = collapseDuplicateBilingual(item.original)
    item.node.nodeValue = original
    originalTexts.delete(item.node)
    translatedTexts.delete(item.node)
    skippedPageNodes.set(item.node, original)
}

function collapseDuplicateBilingual(value: string) {
    const leading = value.match(/^\s*/)?.[0] ?? ''
    const trailing = value.match(/\s*$/)?.[0] ?? ''
    const parts = value.trim().split(' ｜ ')
    if (parts.length === 2 && parts[0].trim() === parts[1].trim()) {
        return `${leading}${parts[0].trim()}${trailing}`
    }
    return value
}

async function filterTargetLanguageBlocks(
    blocks: PageBlock[],
    sourceLanguage: string,
    targetLanguage: string,
) {
    if (sourceLanguage !== 'auto') {
        if (isSameLanguage(sourceLanguage, targetLanguage)) {
            blocks.forEach(resetSkippedBlock)
            return {blocks: [] as PageBlock[], skipped: blocks.length}
        }
        if (isChineseVariantConversion(sourceLanguage, targetLanguage)) {
            return {blocks, skipped: 0}
        }
    }

    const result: PageBlock[] = []
    let skipped = 0
    let cursor = 0
    const workerCount = Math.min(6, blocks.length)
    await Promise.all(
        Array.from({length: workerCount}, async () => {
            while (cursor < blocks.length) {
                const index = cursor
                cursor += 1
                const block = blocks[index]
                if (await isAlreadyTargetLanguage(block.sourceText, targetLanguage)) {
                    resetSkippedBlock(block)
                    skipped += 1
                } else {
                    result.push(block)
                }
            }
        }),
    )
    result.sort((left, right) => left.id - right.id)
    return {blocks: result, skipped}
}

function resetSkippedBlock(block: PageBlock) {
    for (const binding of block.bindings) {
        const original = collapseDuplicateBilingual(binding.original)
        binding.node.nodeValue = original
        originalTexts.delete(binding.node)
        translatedTexts.delete(binding.node)
        skippedPageNodes.set(binding.node, original)
    }
}

function collectPageBlocks(onlyUntranslated = false): PageBlock[] {
    const root = document.body
    if (!root) return []

    const groups = new Map<HTMLElement, PageTextBinding[]>()
    const skippedElements = new WeakMap<HTMLElement, boolean>()
    const semanticRoots = new WeakMap<HTMLElement, HTMLElement>()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let current: Node | null
    let bindingCount = 0

    while ((current = walker.nextNode()) && bindingCount < 5_000) {
        const node = current as Text
        if (onlyUntranslated && (originalTexts.has(node) || skippedPageNodes.has(node))) continue
        const parent = node.parentElement
        const original = originalTexts.get(node) ?? node.nodeValue ?? ''
        if (!parent || !isTranslatableText(original)) continue

        let skipped = skippedElements.get(parent)
        if (skipped === undefined) {
            skipped = shouldSkipElement(parent)
            skippedElements.set(parent, skipped)
        }
        if (skipped) continue

        const semanticRoot = findSemanticBlockRoot(parent, semanticRoots)
        const bindings = groups.get(semanticRoot) ?? []
        bindings.push({
            node,
            original,
            segmentId: `s${bindings.length}`,
        })
        groups.set(semanticRoot, bindings)
        bindingCount += 1
    }

    const blocks: PageBlock[] = []
    for (const [blockRoot, bindings] of groups) {
        let chunk: PageTextBinding[] = []
        let chunkCharacters = 0
        const pushChunk = () => {
            if (chunk.length === 0) return
            const sourceText = chunk.map((binding) => binding.original).join('')
            blocks.push({
                id: blocks.length,
                root: blockRoot,
                original: buildTranslatableBlockHtml(chunk),
                sourceText,
                bindings: chunk,
                context: '',
                priority: getPageBlockPriority(chunk[0].node.parentElement ?? blockRoot),
            })
            chunk = []
            chunkCharacters = 0
        }
        for (const binding of bindings) {
            const length = binding.original.length
            if (chunk.length > 0 && (chunk.length >= 24 || chunkCharacters + length > 1_600)) {
                pushChunk()
            }
            chunk.push(binding)
            chunkCharacters += length
        }
        pushChunk()
    }

    blocks.forEach((block, index) => {
        block.context = buildPageBlockContext(block, blocks[index - 1], blocks[index + 1])
    })
    return blocks
}

function buildGlobalPageContext() {
    const siteName =
        document.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content?.trim() ||
        location.hostname
    const pageTitle = document.title.trim()
    const contentType =
        document.querySelector<HTMLMetaElement>('meta[property="og:type"]')?.content?.trim() || ''
    const section =
        document.querySelector<HTMLMetaElement>('meta[property="article:section"]')?.content?.trim() || ''
    const description =
        document.querySelector<HTMLMetaElement>('meta[name="description"], meta[property="og:description"]')
            ?.content?.trim() || ''
    const path = decodeURIComponent(location.pathname).slice(0, 120)
    return [
        `站点:${siteName}`,
        `页面:${pageTitle}`,
        contentType ? `内容类型:${contentType}` : '',
        section ? `栏目:${section}` : '',
        path && path !== '/' ? `路径:${path}` : '',
        description ? `摘要:${description.slice(0, 120)}` : '',
    ]
        .filter(Boolean)
        .join('；')
        .slice(0, 360)
}

function buildPageBlockContext(
    block: PageBlock,
    previous?: PageBlock,
    next?: PageBlock,
) {
    const anchor = block.bindings[0]?.node.parentElement ?? block.root
    const article = anchor.closest<HTMLElement>('article')
    const heading = anchor.closest<HTMLElement>('h1, h2, h3, h4, h5, h6, [role="heading"]')
    const links = article ? Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]')) : []
    const articleCommunity = links
        .map((link) => parseCommunityName(link.href))
        .find((value): value is string => Boolean(value))
    const pageCommunity = parseCommunityName(location.href)
    const pageTopic = /\/comments\/[^/]+\//i.test(location.pathname)
        ? extractUrlTopic(location.href)
        : ''
    const matchesPageTopic = urlTopicMatchesText(pageTopic, block.sourceText)
    const postUrl = links.map((link) => link.href).find((href) => /\/comments\/[^/]+\//i.test(href))
    const directLink = block.bindings
        .map((binding) => binding.node.parentElement?.closest<HTMLAnchorElement>('a[href]'))
        .find((link): link is HTMLAnchorElement => Boolean(link))
    const headingLink = heading?.querySelector<HTMLAnchorElement>('a[href]')
    const postFlairRoot = anchor.closest<HTMLElement>(
        'shreddit-post-flair[slot="post-flair"], [slot="post-flair"]',
    )
    const isPostFlair = Boolean(postFlairRoot)
    const relatedPostTitle = postFlairRoot ? findRelatedPostTitle(postFlairRoot) : ''
    const userIdentifier = directLink ? extractUserIdentifier(directLink.href) : ''
    const isUserIdentifier = Boolean(
        userIdentifier && sameUserIdentifier(block.sourceText, userIdentifier),
    )
    const contextualUrl =
        directLink?.href || headingLink?.href || postUrl || (matchesPageTopic ? location.href : '')
    const urlTopic = contextualUrl ? extractUrlTopic(contextualUrl) : ''
    const mediaAlt = findRelevantMediaAlt(article, block.sourceText)
    const linkedToPost = Boolean(directLink && /\/comments\/[^/]+\//i.test(directLink.href))
    const titleEvidence = Boolean(
        heading || linkedToPost || matchesPageTopic || urlTopicMatchesText(urlTopic, block.sourceText),
    )
    const community = articleCommunity || (matchesPageTopic || isPostFlair ? pageCommunity : '')
    const isPostTitle = Boolean(
        community && titleEvidence && (article || heading || matchesPageTopic),
    )
    const isArticleTitle = Boolean(!community && article && titleEvidence)
    const isAnyTitle = isPostTitle || isArticleTitle || Boolean(heading)
    const articleLabel = article?.getAttribute('aria-label')?.trim()
    const sectionHeading = block.root
        .closest('article, section, main')
        ?.querySelector<HTMLElement>('h1, h2, h3, [role="heading"]')
        ?.textContent?.trim()
    const details = [
        isUserIdentifier
            ? 'type:user-identifier'
            : isPostFlair
                ? 'type:social-post-flair'
                : isPostTitle
                    ? 'type:social-post-title'
                    : isArticleTitle
                        ? 'type:article-title'
                        : article
                            ? 'type:article-content'
                            : heading
                                ? 'type:heading'
                                : '',
        community ? `community:${community}` : '',
        userIdentifier ? `identifier:${userIdentifier}` : '',
        relatedPostTitle ? `post_title:${relatedPostTitle.slice(0, 100)}` : '',
        articleLabel ? `article_label:${articleLabel.slice(0, 70)}` : '',
        contextualUrl ? `source_host:${safeHostname(contextualUrl)}` : '',
        urlTopic ? `url_topic:${urlTopic}` : '',
        mediaAlt ? `media_alt:${mediaAlt.slice(0, 120)}` : '',
        sectionHeading && !sameCompactText(sectionHeading, block.sourceText)
            ? `section:${sectionHeading.slice(0, 70)}`
            : '',
    ].filter(Boolean)
    const remaining = Math.max(0, 360 - details.join(';').length)
    if (!isAnyTitle && remaining > 40) {
        const previousText = previous?.sourceText.trim().slice(-70)
        const nextText = next?.sourceText.trim().slice(0, 70)
        if (previousText) details.push(`previous:${previousText}`)
        if (nextText) details.push(`next:${nextText}`)
    }
    return details.join(';').slice(0, 360)
}

function extractUserIdentifier(href: string) {
    try {
        const match = new URL(href, location.href).pathname.match(/\/(?:user|u)\/([^/]+)/i)
        return match ? decodeURIComponent(match[1]) : ''
    } catch {
        return ''
    }
}

function sameUserIdentifier(text: string, identifier: string) {
    return text.trim().replace(/^u\//i, '').toLowerCase() === identifier.toLowerCase()
}

function findRelatedPostTitle(element: HTMLElement) {
    const post = element.closest<HTMLElement>(
        'shreddit-post, article, [data-testid*="post-container"]',
    )
    const title = post?.querySelector<HTMLElement>(
        'h1[slot="title"], h1[aria-label^="Post Title:"], [data-testid*="post-title"]',
    )
    if (!title) return ''
    const accessibleTitle = title.getAttribute('aria-label')?.replace(/^Post Title:\s*/i, '').trim()
    return accessibleTitle || title.textContent?.trim() || ''
}

function parseCommunityName(href: string) {
    try {
        const match = new URL(href, location.href).pathname.match(/\/r\/([^/]+)/i)
        return match ? decodeURIComponent(match[1]) : ''
    } catch {
        return ''
    }
}

function safeHostname(href: string) {
    try {
        return new URL(href, location.href).hostname
    } catch {
        return ''
    }
}

function extractUrlTopic(href: string) {
    try {
        const parts = new URL(href, location.href).pathname.split('/').filter(Boolean)
        const commentsIndex = parts.findIndex((part) => part.toLowerCase() === 'comments')
        const slug = commentsIndex >= 0 ? parts[commentsIndex + 2] : parts.at(-1)
        return decodeURIComponent(slug ?? '').replace(/[-_]+/g, ' ').slice(0, 120)
    } catch {
        return ''
    }
}

function findRelevantMediaAlt(article: HTMLElement | null, sourceText: string) {
    if (!article) return ''
    const source = sourceText.trim().toLowerCase()
    const alternatives = Array.from(article.querySelectorAll<HTMLImageElement>('img[alt]'))
        .map((image) => image.alt.trim())
        .filter((value) => value.length >= 5 && value.length <= 220)
    return (
        alternatives.find((value) => source.length >= 4 && value.toLowerCase().includes(source)) ||
        alternatives.find((value) => /^r\/[^ ]+\s+-\s+/i.test(value)) ||
        ''
    )
}

function urlTopicMatchesText(topic: string, text: string) {
    if (!topic) return false
    const topicWords = topic.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []
    if (topicWords.length === 0) {
        const compact = (value: string) =>
            value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
        const compactTopic = compact(topic)
        return compactTopic.length >= 2 && compact(text).includes(compactTopic)
    }
    const textWords = new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
    return topicWords.filter((word) => textWords.has(word)).length >= Math.min(2, topicWords.length)
}

function sameCompactText(left: string, right: string) {
    const compact = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase()
    return compact(left) === compact(right)
}

function findSemanticBlockRoot(
    element: HTMLElement,
    cache: WeakMap<HTMLElement, HTMLElement>,
) {
    const cached = cache.get(element)
    if (cached) return cached
    const semantic = element.closest<HTMLElement>(
        'p, li, blockquote, figcaption, caption, th, td, dt, dd, h1, h2, h3, h4, h5, h6, label, button, [role="heading"], [role="listitem"]',
    )
    if (semantic) {
        cache.set(element, semantic)
        return semantic
    }

    let current: HTMLElement | null = element
    while (current && current !== document.body) {
        const display = getComputedStyle(current).display
        if (
            display === 'block' ||
            display === 'list-item' ||
            display === 'table-cell'
        ) {
            cache.set(element, current)
            return current
        }
        current = current.parentElement
    }
    cache.set(element, element)
    return element
}

function getPageBlockPriority(element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    if (rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth) {
        return 0
    }
    const buffer = window.innerHeight * 2
    if (rect.bottom > -buffer && rect.top < window.innerHeight + buffer) return 1
    return 2
}

function buildTranslatableBlockHtml(bindings: PageTextBinding[]) {
    if (bindings.length === 1) return `<div>${escapeHtml(bindings[0].original)}</div>`
    const segments = bindings
        .map(
            (binding) =>
                `<span id=${binding.segmentId}>${escapeHtml(binding.original)}</span>`,
        )
        .join('')
    return `<div>${segments}</div>`
}

function applyTranslatedPageBlock(
    block: PageBlock,
    translatedHtml: string,
    displayMode: DisplayMode,
) {
    const fragments = extractTranslatedBlockFragments(translatedHtml, block.bindings)
    if (!fragments) return false
    let applied = false
    for (const binding of block.bindings) {
        const translatedText = fragments.get(binding.segmentId)
        if (translatedText === undefined || !binding.node.isConnected) continue
        if (!originalTexts.has(binding.node)) originalTexts.set(binding.node, binding.original)
        translatedTexts.set(binding.node, translatedText)
        binding.node.nodeValue = renderText(binding.original, translatedText, displayMode)
        applied = true
    }
    return applied
}

function scheduleVisiblePageQualityRefinement() {
    if (queuedQualityBlocks.length === 0) return
    if (!pageTranslationSettings || pageQualityRefinementTimer !== null) return
    pageQualityRefinementTimer = window.setTimeout(() => {
        pageQualityRefinementTimer = null
        void refineVisiblePageQuality()
    }, 320)
}

async function refineVisiblePageQuality() {
    if (!pageTranslationSettings) return
    if (translating || pageQualityRefinementBusy) {
        scheduleVisiblePageQualityRefinement()
        return
    }
    const credentials = await chrome.storage.local.get({
        translationStrategy: 'hybrid' as TranslationStrategy,
        apiKey: '',
        microsoftTranslatorKey: '',
    })
    if (
        credentials.translationStrategy !== 'hybrid' ||
        !credentials.apiKey.trim() ||
        !credentials.microsoftTranslatorKey.trim()
    ) return

    const settings = pageTranslationSettings
    const visibleDraftBlocks = queuedQualityBlocks
        .splice(0, 24)
        .filter((block) =>
            block.bindings.some(
                (binding) =>
                    binding.node.isConnected &&
                    translatedTexts.has(binding.node) &&
                    !qualityRefinedTexts.has(binding.node),
            ),
        )
    if (visibleDraftBlocks.length === 0) return

    pageQualityRefinementBusy = true
    const usage = emptyUsage()
    const providers = emptyProviderBreakdown()
    try {
        const batches = createPageBatches(visibleDraftBlocks, 'hybrid')
        await runConcurrentPageBatches(batches, 2, async (batch) => {
            const response = (await chrome.runtime.sendMessage({
                type: 'TRANSLATE_BATCH',
                items: batch.map(({id, original, context}) => ({id, text: original, context})),
                sourceLanguage: settings.sourceLanguage,
                targetLanguage: settings.targetLanguage,
                translationMode: 'page',
                translationStage: 'final',
                textType: 'html',
                reuseMicrosoftCache: true,
                context: buildGlobalPageContext(),
                forceRefresh: false,
            })) as BatchResponse
            if (!response.ok || !response.translations) return
            addUsage(usage, response.usage)
            addProviderBreakdown(providers, response.providers)
            const byId = new Map(response.translations.map((item) => [item.id, item.text]))
            for (const block of batch) {
                const translatedHtml = byId.get(block.id)
                if (!translatedHtml) continue
                if (applyTranslatedPageBlock(block, translatedHtml, settings.displayMode)) {
                    block.bindings.forEach((binding) => qualityRefinedTexts.add(binding.node))
                }
            }
        })

        const stored = await chrome.storage.local.get({lastTranslationUsage: null})
        const previous = stored.lastTranslationUsage as {
            usage?: UsageBreakdown
            providers?: ProviderBreakdown
        } | null
        const totalUsage = {...emptyUsage(), ...previous?.usage}
        const totalProviders = {...emptyProviderBreakdown(), ...previous?.providers}
        addUsage(totalUsage, usage)
        addProviderBreakdown(totalProviders, providers)
        await saveLastTranslationUsage(totalUsage, totalProviders)
        void chrome.runtime.sendMessage({
            type: 'TRANSLATION_QUALITY_REFINED',
            usage: totalUsage,
            providers: totalProviders,
        })
    } finally {
        pageQualityRefinementBusy = false
        if (queuedQualityBlocks.length > 0) scheduleVisiblePageQualityRefinement()
    }
}

function observePageBlockForQuality(block: PageBlock) {
    const element = block.bindings[0]?.node.parentElement ?? block.root
    const blocks = pendingQualityBlocks.get(element) ?? []
    if (!blocks.includes(block)) blocks.push(block)
    pendingQualityBlocks.set(element, blocks)
    if (!pageQualityObserver) {
        pageQualityObserver = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue
                    const target = entry.target as HTMLElement
                    const visibleBlocks = pendingQualityBlocks.get(target)
                    if (!visibleBlocks) continue
                    queuedQualityBlocks.push(...visibleBlocks)
                    pendingQualityBlocks.delete(target)
                    pageQualityObserver?.unobserve(target)
                }
                scheduleVisiblePageQualityRefinement()
            },
            {rootMargin: '160px 0px', threshold: 0},
        )
    }
    pageQualityObserver.observe(element)
}

function resetPageQualityRefinement() {
    qualityRefinedTexts = new WeakSet<Text>()
    pageQualityObserver?.disconnect()
    pageQualityObserver = null
    pendingQualityBlocks.clear()
    queuedQualityBlocks.length = 0
    if (pageQualityRefinementTimer !== null) {
        window.clearTimeout(pageQualityRefinementTimer)
        pageQualityRefinementTimer = null
    }
}

function escapeHtml(value: string) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function extractTranslatedBlockFragments(html: string, bindings: PageTextBinding[]) {
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    const fragments = new Map<string, string>()
    const segmentIds = new Set(bindings.map((binding) => binding.segmentId))
    const translatedSegments = Array.from(parsed.body.querySelectorAll<HTMLElement>('span')).filter(
        (element) => segmentIds.has(element.id),
    )
    if (translatedSegments.length !== bindings.length) {
        if (bindings.length === 1) {
            fragments.set(bindings[0].segmentId, parsed.body.textContent ?? '')
            return fragments
        }
        return null
    }
    for (let index = 0; index < bindings.length; index += 1) {
        fragments.set(bindings[index].segmentId, translatedSegments[index].textContent ?? '')
    }
    return fragments
}

function createPageBatches(blocks: PageBlock[], strategy: TranslationStrategy) {
    const batches: PageBlock[][] = []
    let batch: PageBlock[] = []
    let chars = 0
    let batchPriority = blocks[0]?.priority ?? 2
    const providerLimits =
        strategy === 'microsoft'
            ? {maxItems: 160, maxChars: 16_000}
            : strategy === 'deepseek'
                ? {maxItems: 40, maxChars: 6_000}
                : {maxItems: 80, maxChars: 10_000}

    for (const block of blocks) {
        if (batch.length > 0 && block.priority !== batchPriority) {
            batches.push(batch)
            batch = []
            chars = 0
            batchPriority = block.priority
        }
        const foreground = block.priority === 0 && batches.length < 3
        const maxItems = foreground ? 8 : providerLimits.maxItems
        const maxChars = foreground ? 1_600 : providerLimits.maxChars
        const length = block.original.length
        if (batch.length > 0 && (batch.length >= maxItems || chars + length > maxChars)) {
            batches.push(batch)
            batch = []
            chars = 0
        }
        batch.push(block)
        chars += length
    }
    if (batch.length > 0) batches.push(batch)
    return batches
}

async function runConcurrentPageBatches(
    batches: PageBlock[][],
    configuredWorkers: number,
    processBatch: (batch: PageBlock[]) => Promise<void>,
) {
    let cursor = 0
    const workerCount = Math.min(configuredWorkers, batches.length)
    await Promise.all(
        Array.from({length: workerCount}, async () => {
            while (cursor < batches.length) {
                const index = cursor
                cursor += 1
                await processBatch(batches[index])
            }
        }),
    )
}

function isTranslatableText(value: string) {
    const compact = value.trim()
    if (compact.length < 2) return false
    return /[\p{L}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(compact)
}

function shouldSkipElement(element: HTMLElement) {
    if (element.closest('[data-deepseek-translator-ignore]')) return true
    if (element.closest('.html5-video-player, video, audio')) return true
    if (element.closest('script, style, noscript, code, pre, textarea, input, select, option, svg, canvas')) {
        return true
    }
    if (element.isContentEditable || element.closest('[contenteditable="true"]')) return true
    const style = getComputedStyle(element)
    return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'
}

function prioritizeVisibleNodes(nodes: PageNode[]) {
    return [...nodes].sort((left, right) => {
        const leftVisible = isNodeInViewport(left.node)
        const rightVisible = isNodeInViewport(right.node)
        if (leftVisible !== rightVisible) return leftVisible ? -1 : 1
        return left.id - right.id
    })
}

function isNodeInViewport(node: Text) {
    const element = node.parentElement
    if (!element) return false
    const rect = element.getBoundingClientRect()
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth
}

function createProgressiveBatches(nodes: PageNode[]) {
    const batches: PageNode[][] = []
    let batch: PageNode[] = []
    let chars = 0

    for (const node of nodes) {
        const length = node.original.length
        const firstScreenBatch = batches.length < 2
        const maxItems = firstScreenBatch ? 8 : 18
        const maxChars = firstScreenBatch ? 1_200 : 2_800
        if (batch.length > 0 && (batch.length >= maxItems || chars + length > maxChars)) {
            batches.push(batch)
            batch = []
            chars = 0
        }
        batch.push(node)
        chars += length
    }
    if (batch.length > 0) batches.push(batch)
    return batches
}

function waitForNextPaint() {
    return new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve())
    })
}

async function preparePagePdfExport(options: PdfExportOptions): Promise<PdfExportResult> {
    cleanupPagePdfExport()
    const startedAt = Date.now()
    const controller = new AbortController()
    const globalDeadline = startedAt + 55_000
    const printReserveMs = 5_000
    let currentPhase = 'start'
    let controllerAbortedAt: number | null = null
    const hardTimeout = window.setTimeout(() => {
        controllerAbortedAt = Date.now()
        console.error('[PDF Export] global hard timeout', {controllerAbortedAt, currentPhase})
        controller.abort()
    }, Math.max(0, globalDeadline - Date.now()))
    pdfKnownScrollContainers = findPdfScrollContainers()
    const originalScrollX = window.scrollX
    const originalScrollY = window.scrollY
    const originalContainerScroll = capturePdfScrollPositions()
    let expandedControls = 0
    let loadSteps = 0
    let completedFully = true
    const captureSession = createPdfCaptureSession()
    let replyExpansion: PdfReplyExpansionSummary | null = null

    try {
        logPdfExportPhase('start', startedAt, captureSession)
        capturePagePdfSections(captureSession)
        if (options.autoLoad) {
            currentPhase = 'load-and-capture-all-floors'
            logPdfExportPhase('load-floors-start', startedAt, captureSession)
            const floorLoadDeadline = Math.min(startedAt + 30_000, globalDeadline - printReserveMs)
            const result = await loadLongPageForPdf(captureSession, controller.signal, floorLoadDeadline)
            expandedControls = result.expandedControls
            loadSteps = result.loadSteps
            completedFully = result.completedFully
            captureSession.floorLoadingCompleted = result.completedFully
            captureSession.floorNumbersBeforeExpansion = getCapturedFloorNumbers(captureSession)
            captureSession.endMarkerVisibleBeforeExpansion = isTiebaEndMarkerVisible()
            freezeBaseFloorSnapshots(captureSession)
            logPdfExportPhase('load-floors-end', startedAt, captureSession)
            if (options.expandComments && !controller.signal.aborted && Date.now() < globalDeadline - printReserveMs) {
                currentPhase = 'expand-nested-replies'
                logPdfExportPhase('expand-replies-start', startedAt, captureSession)
                try {
                    replyExpansion = await expandAllNestedRepliesForPdf(
                        captureSession, controller.signal, startedAt, globalDeadline - printReserveMs,
                    )
                } catch (error) {
                    console.warn('[PDF Export] expand replies failed; continuing with loaded content', error)
                }
                logPdfExportPhase('expand-replies-end', startedAt, captureSession)
            }
        } else if (options.expandComments) {
            expandedControls = expandVisiblePdfCommentControls(80)
        }

        if (!completedFully || controller.signal.aborted) {
            console.warn('[PDF Export] preparation incomplete; continuing to print current loaded content', {
                completedFully,
                timedOut: controller.signal.aborted,
            })
        }

        captureSession.floorNumbersAfterExpansion = getCapturedFloorNumbers(captureSession)
        captureSession.endMarkerVisibleAfterExpansion = isTiebaEndMarkerVisible()
        validatePdfCaptureIntegrity(captureSession, controllerAbortedAt, currentPhase)
        restorePdfScrollPositions(originalContainerScroll)
        window.scrollTo({left: originalScrollX, top: originalScrollY, behavior: 'instant'})
        await waitForPdfDelay(240)
        await waitForPrintableImages(controller.signal.aborted ? 250 : 4_000)
        currentPhase = 'build-print-page'
        logPdfExportPhase('extract-start', startedAt, captureSession)
        capturePagePdfSections(captureSession)
        installPagePdfStyles(captureSession)
        await waitForNextPaint()
        logPdfExportPhase('extract-end', startedAt, captureSession)
        logPagePdfDiagnostics(captureSession)
        if (replyExpansion) console.info('[DeepSeek PDF] nested reply expansion summary', replyExpansion)

        const documentHeight = getPdfDocumentHeight()
        void chrome.runtime.sendMessage({
            type: 'PDF_EXPORT_PROGRESS',
            phase: 'printing',
            completed: 1,
            total: 1,
            documentHeight,
            expandedControls,
        })

        const afterPrint = () => cleanupPagePdfExport()
        window.addEventListener('afterprint', afterPrint, {once: true})
        pdfCleanupTimer = window.setTimeout(() => cleanupPagePdfExport(), 120_000)
        window.setTimeout(() => {
            try {
                logPdfExportPhase('print-start', startedAt, captureSession)
                logPdfExportPhase('print-called', startedAt, captureSession)
                window.print()
            } catch {
                cleanupPagePdfExport()
            }
        }, 280)

        return {
            documentHeight,
            expandedControls,
            loadSteps,
            completedFully,
            capturedFloorCount: Array.from(captureSession.sections.keys()).filter((key) => key.startsWith('floor:')).length,
            expectedFloorCount: captureSession.expectedFloorCount,
            capturedReplyCount: document.querySelectorAll('#deepseek-pdf-print-root .print-reply').length,
            contentImageCount: document.querySelectorAll(
                '#deepseek-pdf-print-root img[data-pdf-image-type="post-content-image"], #deepseek-pdf-print-root img[data-pdf-image-type="floor-content-image"], #deepseek-pdf-print-root img[data-pdf-image-type="reply-content-image"]',
            ).length,
            replyExpansion: replyExpansion ?? undefined,
        }
    } catch (error) {
        restorePdfScrollPositions(originalContainerScroll)
        window.scrollTo(originalScrollX, originalScrollY)
        cleanupPagePdfExport()
        throw error
    } finally {
        window.clearTimeout(hardTimeout)
    }
}

async function loadLongPageForPdf(
    captureSession: PdfCaptureSession,
    signal: AbortSignal,
    deadline: number,
) {
    const targets = getPagePdfScrollTargets().slice(0, 1)
    let expandedControls = 0
    let loadSteps = 0
    let completedFully = true

    for (let index = 0; index < targets.length; index += 1) {
        const result = await traversePagePdfScrollTarget(
            targets[index],
            index,
            targets.length,
            deadline,
            expandedControls,
            loadSteps,
            captureSession,
            signal,
        )
        expandedControls = result.expandedControls
        loadSteps = result.loadSteps
        if (!result.completedFully) {
            completedFully = false
            break
        }
    }

    return {expandedControls, loadSteps, completedFully}
}

async function traversePagePdfScrollTarget(
    target: HTMLElement,
    targetIndex: number,
    targetCount: number,
    deadline: number,
    initialExpanded: number,
    initialSteps: number,
    captureSession: PdfCaptureSession,
    signal: AbortSignal,
) {
    target.scrollTop = 0
    let expandedControls = initialExpanded
    let loadSteps = initialSteps
    await waitForPdfDelay(260)
    capturePagePdfSections(captureSession, loadSteps)
    let stableBottomPasses = 0

    let unchangedFloorPasses = 0
    let previousFloorCount = captureSession.sections.size
    let previousLastFloor = getLastCapturedFloor(captureSession)
    while (!signal.aborted && Date.now() < deadline && loadSteps < 160) {
        capturePagePdfSections(captureSession, loadSteps)
        const expandedThisPass = 0

        const viewport = Math.max(320, target.clientHeight || window.innerHeight)
        const maximum = Math.max(0, target.scrollHeight - viewport)
        const current = target.scrollTop
        const atBottom = current >= maximum - 12

        if (!atBottom) {
            const next = Math.min(maximum, current + Math.max(280, viewport * 0.72))
            target.scrollTop = next
            stableBottomPasses = 0
            await waitForPdfDelay(260)
            capturePagePdfSections(captureSession, loadSteps)
        } else {
            await waitForPdfDelay(expandedThisPass > 0 ? 650 : 420)
            const nextMaximum = Math.max(0, target.scrollHeight - Math.max(320, target.clientHeight || viewport))
            const grew = nextMaximum > maximum + 24
            const lateExpanded = 0
            stableBottomPasses = grew || expandedThisPass > 0 || lateExpanded > 0
                ? 0
                : stableBottomPasses + 1
            if (grew) target.scrollTop = Math.min(nextMaximum, target.scrollTop + viewport * 0.72)
            if (stableBottomPasses >= 3 && isTiebaEndMarkerVisible()) {
                loadSteps += 1
                reportPagePdfLoadingProgress(
                    targetIndex + 1,
                    targetCount,
                    target,
                    expandedControls,
                    loadSteps,
                )
                return {expandedControls, loadSteps, completedFully: true}
            }
        }

        loadSteps += 1
        const floorCount = captureSession.sections.size
        const lastFloor = getLastCapturedFloor(captureSession)
        unchangedFloorPasses = floorCount === previousFloorCount && lastFloor === previousLastFloor
            ? unchangedFloorPasses + 1
            : 0
        previousFloorCount = floorCount
        previousLastFloor = lastFloor
        if (unchangedFloorPasses >= 3 && atBottom && isTiebaEndMarkerVisible()) {
            return {expandedControls, loadSteps, completedFully: true}
        }
        reportPagePdfLoadingProgress(
            targetIndex + Math.min(0.99, target.scrollTop / Math.max(1, maximum)),
            targetCount,
            target,
            expandedControls,
            loadSteps,
        )
    }

    return {expandedControls, loadSteps, completedFully: false}
}

function reportPagePdfLoadingProgress(
    completedTargets: number,
    targetCount: number,
    target: HTMLElement,
    expandedControls: number,
    loadSteps: number,
) {
    const percentage = Math.min(99, Math.max(1, Math.round((completedTargets / Math.max(1, targetCount)) * 100)))
    void chrome.runtime.sendMessage({
        type: 'PDF_EXPORT_PROGRESS',
        phase: 'loading',
        completed: percentage,
        total: 100,
        documentHeight: Math.max(getPdfDocumentHeight(), target.scrollHeight),
        expandedControls,
        loadSteps,
    })
}

function getLastCapturedFloor(session: PdfCaptureSession) {
    return Math.max(0, ...Array.from(session.sections.keys())
        .filter((key) => key.startsWith('floor:'))
        .map((key) => Number(key.slice('floor:'.length)))
        .filter(Number.isFinite))
}

function logPdfExportPhase(phase: string, startedAt: number, session: PdfCaptureSession) {
    console.info('[PDF Export]', {
        phase,
        elapsedMs: Date.now() - startedAt,
        scrollY: window.scrollY,
        floorCount: Array.from(session.sections.keys()).filter((key) => key.startsWith('floor:')).length,
        expandableCount: findTiebaNestedExpandButtons(new WeakSet<Element>(), false).length,
    })
}

function getPagePdfScrollTargets() {
    const scrollingElement = document.scrollingElement as HTMLElement | null
    const candidates = [
        ...(scrollingElement ? [scrollingElement] : []),
        ...getKnownPdfScrollContainers(true),
    ]
    return Array.from(new Set(candidates))
        .filter((element) => element.scrollHeight > Math.max(element.clientHeight, window.innerHeight) + 80)
        .sort(
            (left, right) =>
                right.scrollHeight - Math.max(right.clientHeight, window.innerHeight) -
                (left.scrollHeight - Math.max(left.clientHeight, window.innerHeight)),
        )
        .slice(0, 6)
}

function expandVisiblePdfCommentControls(limit: number) {
    const root = document.querySelector<HTMLElement>('main') ?? document.body
    if (!root) return 0
    const pattern = /(?:more|view|load|continue|show).{0,28}(?:repl(?:y|ies)|comments?|thread)|(?:更多|查看|加载|展开|显示).{0,16}(?:回复|评论)|继续.{0,8}(?:讨论|帖子)/i
    const collapsePattern = /(?:收起|折叠|隐藏|collapse|hide).{0,16}(?:回复|评论)?/i
    const selectors = [
        'button', '[role="button"]', '[onclick]',
        'a:not([href]), a[href="#"], a[href^="javascript:"]',
        '[class*="expand" i]', '[class*="more" i]', '[class*="reply" i]', '[class*="comment" i]',
    ].join(',')
    const candidateSet = new Set(Array.from(root.querySelectorAll<HTMLElement>(selectors)))
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let visitedTextNodes = 0
    let textNode: Node | null
    while ((textNode = walker.nextNode()) && visitedTextNodes < 2_500) {
        visitedTextNodes += 1
        const label = (textNode.nodeValue ?? '').replace(/\s+/g, ' ').trim()
        if (!label || label.length > 100 || !pattern.test(label) || collapsePattern.test(label)) continue
        const parent = textNode.parentElement
        if (!parent) continue
        const rect = parent.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0 || rect.bottom < -40 || rect.top > window.innerHeight + 40) {
            continue
        }
        candidateSet.add(parent.closest<HTMLElement>(selectors) ?? parent)
    }
    const candidates = Array.from(candidateSet)
        .filter((element) => {
            const label = `${element.getAttribute('aria-label') ?? ''} ${element.textContent ?? ''}`
                .replace(/\s+/g, ' ')
                .trim()
            if (isTiebaNestedExpandLabel(normalizeTiebaExpandLabel(element))) return false
            return label.length > 0 && label.length <= 100 && pattern.test(label) && !collapsePattern.test(label)
        })
        .sort((left, right) => (left.textContent?.length ?? 0) - (right.textContent?.length ?? 0))
    let expanded = 0
    const clickedLabels = new Set<string>()
    for (const button of candidates) {
        if (expanded >= limit) break
        if (
            button.dataset.deepseekPdfExpanded === 'true' ||
            (button instanceof HTMLButtonElement && button.disabled)
        ) continue
        const label = `${button.getAttribute('aria-label') ?? ''} ${button.textContent ?? ''}`
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase()
        if (clickedLabels.has(label)) continue
        const rect = button.getBoundingClientRect()
        if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            rect.bottom < -40 ||
            rect.top > window.innerHeight + 40
        ) continue
        button.dataset.deepseekPdfExpanded = 'true'
        button.click()
        clickedLabels.add(label)
        expanded += 1
    }
    return expanded
}

async function expandAllNestedRepliesForPdf(
    captureSession: PdfCaptureSession,
    signal: AbortSignal,
    exportStartedAt: number,
    expandDeadline: number,
): Promise<PdfReplyExpansionSummary> {
    const actionStates = new Map<string, { attempts: number; status: 'pending' | 'success' | 'failed' }>()
    const expansionsPerFloor = new Map<number | null, number>()
    const deadline = Math.min(Date.now() + 35_000, expandDeadline)
    const maxRounds = 20
    const actions: Array<{
        floorNumber: number | null
        buttonText: string
        beforeReplyCount: number
        afterReplyCount: number
        success: boolean
        timeout: boolean
        expandableButtonRemaining: number
    }> = []
    const replyCountBefore = countTiebaReplyItems(document)
    const expandableCountBefore = findTiebaNestedExpandButtons(new WeakSet<Element>(), false).length
    const targets = getPagePdfScrollTargets()
    let rounds = 0

    for (let round = 0; round < maxRounds && Date.now() < deadline && !signal.aborted; round += 1) {
        rounds = round + 1
        let clickedThisRound = 0
        for (const target of targets) {
            if (signal.aborted) break
            target.scrollTop = 0
            await waitForPdfDelay(180)
            while (Date.now() < deadline && !signal.aborted) {
                // The same live DOM element may be reused after a partial expansion while
                // its label changes (for example 37 remaining -> 17 remaining). Only
                // suppress duplicate candidates in this scan, never across scans.
                const processedThisScan = new WeakSet<Element>()
                const buttons = findTiebaNestedExpandButtons(processedThisScan, true).slice(0, 20)
                for (const candidate of buttons) {
                    if (signal.aborted) break
                    processedThisScan.add(candidate)
                    const floorRoot = findTiebaFloorRootForElement(candidate)
                    const floorNumber = floorRoot ? extractTiebaFloorNumber(floorRoot) : null
                    if ((expansionsPerFloor.get(floorNumber) ?? 0) >= 20) continue
                    const buttonText = normalizeTiebaExpandLabel(candidate)
                    const replyContainer = floorRoot
                        ? findTiebaNestedReplyContainer(floorRoot, null, null)
                        : null
                    const beforeReplyCount = floorRoot ? countTiebaReplyItems(floorRoot) : countTiebaReplyItems(document)
                    const beforeFingerprints = floorRoot ? collectTiebaReplyFingerprints(floorRoot) : new Set<string>()
                    const actionKey = [floorNumber ?? '', buttonText, beforeFingerprints.size].join('|')
                    const state = actionStates.get(actionKey)
                    if (state?.status === 'success' || state?.status === 'failed' || (state?.attempts ?? 0) >= 2) continue
                    const clickTarget = resolveTiebaExpandClickTarget(candidate)
                    logTiebaExpandCandidate(candidate, clickTarget, floorNumber)
                    console.info('[PDF Export]', {
                        phase: 'expand-replies-action',
                        floorNumber,
                        buttonText,
                        actionKey,
                        elapsedMs: Date.now() - exportStartedAt,
                        scrollY: window.scrollY,
                    })
                    const effectiveClickTarget = clickTarget ?? candidate
                    effectiveClickTarget.scrollIntoView({block: 'center', behavior: 'instant'})
                    await waitForPdfDelay(120)
                    effectiveClickTarget.click()
                    clickedThisRound += 1
                    let attempts = 1
                    let change = await waitForTiebaReplyExpansionChange(
                        floorRoot,
                        replyContainer,
                        candidate,
                        buttonText,
                        beforeReplyCount,
                        beforeFingerprints,
                        Math.min(3_000, Math.max(0, deadline - Date.now())),
                        signal,
                    )
                    if (!change.success && !signal.aborted) {
                        attempts = 2
                        dispatchTiebaFullClick(effectiveClickTarget)
                        change = await waitForTiebaReplyExpansionChange(
                            floorRoot,
                            replyContainer,
                            candidate,
                            buttonText,
                            beforeReplyCount,
                            beforeFingerprints,
                            Math.min(2_500, Math.max(0, deadline - Date.now())),
                            signal,
                        )
                    }
                    actionStates.set(actionKey, {
                        attempts,
                        status: change.success ? 'success' : 'failed',
                    })
                    if (change.success) expansionsPerFloor.set(floorNumber, (expansionsPerFloor.get(floorNumber) ?? 0) + 1)
                    if (!change.success && !change.timeout && !/\d+/.test(buttonText)) {
                        // Tieba sometimes leaves the generic expand control mounted after the
                        // final reply. A verified no-change click means the thread is exhausted,
                        // not that PDF data is incomplete.
                        captureSession.exhaustedReplyFloors.add(floorNumber)
                    }
                    const afterReplyCount = change.afterReplyCount
                    const remainingForFloor = floorRoot
                        ? findTiebaNestedExpandButtons(new WeakSet<Element>(), false, floorRoot).length
                        : 0
                    actions.push({
                        floorNumber,
                        buttonText,
                        beforeReplyCount,
                        afterReplyCount,
                        success: change.success,
                        timeout: change.timeout,
                        expandableButtonRemaining: remainingForFloor,
                    })
                    updateFinalUnexpandedNotice(
                        captureSession,
                        floorNumber,
                        floorRoot,
                        change.success ? '' : signal.aborted ? 'timeout-aborted' : 'click-no-new-replies',
                    )
                    if (captureSession.exhaustedReplyFloors.has(floorNumber)) {
                        captureSession.unexpandedReplyNotices = captureSession.unexpandedReplyNotices
                            .filter((item) => item.floorNumber !== floorNumber)
                    }
                    console.info('[DeepSeek PDF] nested reply expansion', {
                        actionKey,
                        floorNumber,
                        buttonText,
                        replyCountBefore: beforeReplyCount,
                        replyCountAfter: afterReplyCount,
                        expandableButtonRemaining: remainingForFloor,
                        clickTargetTag: effectiveClickTarget.tagName,
                        clickTargetClass: effectiveClickTarget.className?.toString() ?? '',
                        clickTargetWasFallback: clickTarget === null,
                        clickDispatched: true,
                        addedReplyCount: change.addedFingerprints.length,
                        addedFingerprints: change.addedFingerprints,
                        buttonStillExists: candidate.isConnected,
                        sameCandidateElementAfterExpansion: candidate.isConnected,
                        buttonLabelBefore: buttonText,
                        buttonLabelAfter: candidate.isConnected ? normalizeTiebaExpandLabel(candidate) : '',
                        success: change.success,
                        failureReason: change.success ? '' : signal.aborted ? 'aborted' : 'reply-count-not-increased',
                    })
                    capturePagePdfSections(captureSession)
                }
                const viewport = Math.max(320, target.clientHeight || window.innerHeight)
                const maximum = Math.max(0, target.scrollHeight - viewport)
                if (target.scrollTop >= maximum - 12) break
                target.scrollTop = Math.min(maximum, target.scrollTop + Math.max(280, viewport * 0.75))
                await waitForPdfDelay(180)
            }
        }
        if (clickedThisRound === 0) break
    }
    await waitForPdfDelay(350)
    capturePagePdfSections(captureSession)
    refreshFinalUnexpandedNotices(captureSession)
    const expandableCountAfter = findTiebaNestedExpandButtons(new WeakSet<Element>(), false).length
    const summary = {
        rounds,
        expandableCountBefore,
        expandedCount: actions.filter((action) => action.success).length,
        failedCount: actions.filter((action) => !action.success).length,
        expandableCountAfter,
        replyCountBefore,
        replyCountAfter: countTiebaReplyItems(document),
        floors: actions.map((action) => ({
            floorNumber: action.floorNumber,
            buttonText: action.buttonText,
            replyCountBefore: action.beforeReplyCount,
            replyCountAfter: action.afterReplyCount,
            expandableButtonRemaining: action.expandableButtonRemaining,
            success: action.success,
            timeout: action.timeout,
        })),
    }
    console.info('[DeepSeek PDF] nested reply expansion actions', actions)
    if (expandableCountAfter > 0 || summary.failedCount > 0) {
        console.warn('[DeepSeek PDF] 仍有楼中楼回复未能展开', summary)
    }
    return summary
}

function findTiebaNestedExpandButtons(
    processed: WeakSet<Element>,
    visibleOnly: boolean,
    root: ParentNode = document,
) {
    const selectors = [
        'button', '[role="button"]', '[onclick]', 'a:not([href])',
        '[class*="expand" i]', '[class*="more" i]',
    ].join(',')
    const candidateSet = new Set(Array.from(root.querySelectorAll<HTMLElement>(selectors)))
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let textNode: Node | null
    while ((textNode = walker.nextNode())) {
        const label = (textNode.nodeValue ?? '').replace(/\s+/g, ' ').trim()
        if (!isTiebaNestedExpandLabel(label)) continue
        const parent = textNode.parentElement
        if (!parent) continue
        candidateSet.add(parent)
    }
    return Array.from(candidateSet)
        .filter((element) => {
            if (processed.has(element)) return false
            const label = normalizeTiebaExpandLabel(element)
            if (!isTiebaNestedExpandLabel(label)) return false
            return !visibleOnly || isPdfElementVisible(element)
        })
}

function normalizeTiebaExpandLabel(element: HTMLElement) {
    const aria = (element.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim()
    const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
    return aria || text
}

function isTiebaNestedExpandLabel(label: string) {
    return /^(?:展开\s*\d+\s*条回复|展开更多回复|查看更多回复|查看剩余回复|展开剩余回复|加载更多回复|显示更多回复)$/.test(label)
}

function resolveTiebaExpandClickTarget(candidate: HTMLElement) {
    if (candidate.matches('button, a, [role="button"], [tabindex], [onclick]')) return candidate
    return candidate.closest<HTMLElement>('button, a, [role="button"], [tabindex], [onclick]') ??
        candidate.querySelector<HTMLElement>('button, a, [role="button"], [tabindex], [onclick]')
}

function logTiebaExpandCandidate(
    candidate: HTMLElement,
    clickTarget: HTMLElement | null,
    floorNumber: number | null,
) {
    const rect = candidate.getBoundingClientRect()
    const style = getComputedStyle(candidate)
    console.info('[PDF Export] expand candidate', {
        floorNumber,
        text: normalizeTiebaExpandLabel(candidate),
        tagName: candidate.tagName,
        className: candidate.className?.toString() ?? '',
        role: candidate.getAttribute('role'),
        href: candidate instanceof HTMLAnchorElement ? candidate.href : null,
        tabIndex: candidate.tabIndex,
        hasOnClickProperty: typeof candidate.onclick === 'function',
        isConnected: candidate.isConnected,
        disabled: candidate instanceof HTMLButtonElement ? candidate.disabled : false,
        ariaDisabled: candidate.getAttribute('aria-disabled'),
        boundingRect: {x: rect.x, y: rect.y, width: rect.width, height: rect.height},
        display: style.display,
        visibility: style.visibility,
        pointerEvents: style.pointerEvents,
        cursor: style.cursor,
        outerHTML: candidate.outerHTML.slice(0, 1_000),
        parentHTML: candidate.parentElement?.outerHTML.slice(0, 1_000) ?? '',
        clickTarget: clickTarget ? {
            tagName: clickTarget.tagName,
            className: clickTarget.className?.toString() ?? '',
            outerHTML: clickTarget.outerHTML.slice(0, 1_000),
        } : null,
    })
}

function dispatchTiebaFullClick(target: HTMLElement) {
    target.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerType: 'mouse',
    }))
    target.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, view: window}))
    target.dispatchEvent(new MouseEvent('mouseup', {bubbles: true, cancelable: true, view: window}))
    target.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window}))
}

async function waitForTiebaReplyExpansionChange(
    floorRoot: HTMLElement | null,
    replyContainer: HTMLElement | null,
    button: HTMLElement,
    previousLabel: string,
    beforeCount: number,
    beforeFingerprints: Set<string>,
    timeoutMs: number,
    signal: AbortSignal,
) {
    const observeRoot = replyContainer ?? button.parentElement ?? floorRoot ?? document.body
    let lastMutationAt = Date.now()
    let changed = false
    const observer = new MutationObserver(() => {
        lastMutationAt = Date.now()
        changed = true
    })
    observer.observe(observeRoot, {childList: true, subtree: true, characterData: true, attributes: true})
    const started = Date.now()
    let afterReplyCount = beforeCount
    let addedFingerprints: string[] = []
    try {
        while (Date.now() - started < timeoutMs && !signal.aborted) {
            await waitForPdfDelay(120)
            afterReplyCount = floorRoot ? countTiebaReplyItems(floorRoot) : countTiebaReplyItems(document)
            const afterFingerprints = floorRoot ? collectTiebaReplyFingerprints(floorRoot) : new Set<string>()
            addedFingerprints = Array.from(afterFingerprints).filter((fingerprint) => !beforeFingerprints.has(fingerprint))
            if (!button.isConnected || normalizeTiebaExpandLabel(button) !== previousLabel) changed = true
            const countIncreased = addedFingerprints.length > 0
            if (countIncreased && Date.now() - lastMutationAt >= 800) {
                return {afterReplyCount, addedFingerprints, success: true, timeout: false}
            }
            if (changed && Date.now() - lastMutationAt >= 800 && countIncreased) {
                return {afterReplyCount, addedFingerprints, success: true, timeout: false}
            }
        }
        return {afterReplyCount, addedFingerprints, success: false, timeout: !signal.aborted}
    } finally {
        observer.disconnect()
    }
}

function isPdfElementVisible(element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && rect.bottom >= -40 && rect.top <= window.innerHeight + 40 &&
        style.display !== 'none' && style.visibility !== 'hidden'
}

function findTiebaFloorRootForElement(element: HTMLElement) {
    let current: HTMLElement | null = element.parentElement
    for (let depth = 0; current && depth < 14; depth += 1) {
        const floors = Array.from((current.textContent ?? '').matchAll(/第\s*(\d{1,6})\s*楼/g))
        if (new Set(floors.map((match) => match[1])).size === 1) return current
        current = current.parentElement
    }
    return null
}

function extractTiebaFloorNumber(element: HTMLElement) {
    const match = /第\s*(\d{1,6})\s*楼/.exec(element.textContent ?? '')
    return match ? Number(match[1]) : null
}

function countTiebaReplyItems(root: ParentNode) {
    return root.querySelectorAll(
        '[data-reply-id], [data-comment-id], [data-lzl-id], [class*="reply-item" i], [class*="comment-item" i], [class*="lzl-item" i]',
    ).length
}

function collectTiebaReplyFingerprints(root: HTMLElement) {
    const fingerprints = new Set<string>()
    const items = findTiebaReplyElements(root, null, null)
    items.forEach((item) => {
        const author = findTiebaPrintAuthor(item, '', '')
        const date = findTiebaPrintTime(item)
        const avatar = findTiebaPrintAvatar(item)
        const text = normalizeTiebaKeyText(item.textContent ?? '')
        const image = avatar?.currentSrc || avatar?.src || ''
        const id = getTiebaSourceId(item, 'reply')
        fingerprints.add(id || `${author}|${text}|${date}|${image}`)
    })
    return fingerprints
}

function createPdfCaptureSession(): PdfCaptureSession {
    return {
        tieba: /(?:^|\.)tieba\.baidu\.com$/i.test(location.hostname),
        sections: new Map<string, PdfCapturedSection>(),
        coveredFloors: new Set<number>(),
        scrollWindows: [],
        unexpandedReplyNotices: [],
        baseFloorSnapshots: new Map(),
        floorNumbersBeforeExpansion: [],
        floorNumbersAfterExpansion: [],
        endMarkerVisibleBeforeExpansion: false,
        endMarkerVisibleAfterExpansion: false,
        avatarChangedFloors: [],
        contentChangedFloors: [],
        floorLoadingCompleted: false,
        exhaustedReplyFloors: new Set(),
    }
}

function isTiebaEndMarkerVisible() {
    return Array.from(document.querySelectorAll<HTMLElement>('body *')).some((element) => {
        if (element.children.length > 2 || element.closest('[hidden], [aria-hidden="true"]')) return false
        return /已加载全部评论/.test((element.textContent ?? '').replace(/\s+/g, ' ').trim())
    })
}

function snapshotCapturedFloor(node: HTMLElement, floorNumber: number): PdfFloorSnapshot {
    const avatar = node.querySelector<HTMLImageElement>(':scope .print-floor-header .print-avatar')
    const content = node.querySelector<HTMLElement>('.print-floor-content')?.innerText.trim() ?? ''
    const contentImages = Array.from(node.querySelectorAll<HTMLImageElement>('.print-floor-content img'))
        .map((image) => image.currentSrc || image.src).filter(Boolean)
    return {
        floorId: node.dataset.pdfFloorId ?? `floor-${floorNumber}`,
        floorNumber,
        authorName: node.dataset.pdfAuthor ?? '',
        avatarUrl: avatar?.currentSrc || avatar?.src || '',
        avatarSourcePath: avatar?.dataset.pdfSourcePath ?? '',
        createdAt: node.querySelector<HTMLElement>('.print-time')?.innerText.trim() ?? '',
        location: node.dataset.pdfLocation ?? '',
        content,
        contentImages,
        contentFingerprint: normalizeTiebaKeyText(content) + '|' + contentImages.join('|'),
    }
}

function freezeBaseFloorSnapshots(session: PdfCaptureSession) {
    for (const floorNumber of getCapturedFloorNumbers(session)) {
        const node = session.sections.get(`floor:${floorNumber}`)?.node
        if (node && !session.baseFloorSnapshots.has(floorNumber)) {
            session.baseFloorSnapshots.set(floorNumber, snapshotCapturedFloor(node, floorNumber))
        }
    }
}

function validatePdfCaptureIntegrity(
    session: PdfCaptureSession,
    controllerAbortedAt: number | null,
    currentPhaseWhenAborted: string,
) {
    const before = session.floorNumbersBeforeExpansion
    const after = session.floorNumbersAfterExpansion
    const missingBaseFloorsAfterExpansion = before.filter((floor) => !after.includes(floor))
    for (const floorNumber of before) {
        const base = session.baseFloorSnapshots.get(floorNumber)
        const node = session.sections.get(`floor:${floorNumber}`)?.node
        if (!base || !node) continue
        const final = snapshotCapturedFloor(node, floorNumber)
        if (!base.avatarUrl && final.avatarUrl) {
            base.avatarUrl = final.avatarUrl
            base.avatarSourcePath = final.avatarSourcePath
        }
        if (base.avatarUrl !== final.avatarUrl) {
            session.avatarChangedFloors.push(floorNumber)
            console.error('[PDF Export] floor avatar changed after reply expansion', {
                floorNumber,
                beforeAvatarUrl: base.avatarUrl,
                afterAvatarUrl: final.avatarUrl,
                avatarFingerprintBeforeExpansion: base.avatarUrl,
                avatarFingerprintAfterExpansion: final.avatarUrl,
            })
        }
        if (base.contentFingerprint !== final.contentFingerprint) session.contentChangedFloors.push(floorNumber)
    }
    if (missingBaseFloorsAfterExpansion.length > 0) {
        console.error('[PDF Export] severe: floors disappeared after reply expansion', {missingBaseFloorsAfterExpansion})
    }
    console.info('[PDF Export] phase integrity', {
        capturedFloorNumbersBeforeExpansion: before,
        capturedFloorNumbersAfterExpansion: after,
        lastCapturedFloorBeforeExpansion: before.at(-1) ?? null,
        lastCapturedFloorAfterExpansion: after.at(-1) ?? null,
        endMarkerVisibleBeforeExpansion: session.endMarkerVisibleBeforeExpansion,
        endMarkerVisibleAfterExpansion: session.endMarkerVisibleAfterExpansion,
        controllerAbortedAt,
        currentPhaseWhenAborted: controllerAbortedAt ? currentPhaseWhenAborted : null,
    })
    console.info('[PDF Export] print integrity gate', {
        floorCount: after.length,
        capturedFloorNumbers: after,
        lastCapturedFloor: after.at(-1) ?? null,
        endMarkerVisible: session.endMarkerVisibleAfterExpansion,
        missingBaseFloorsAfterExpansion,
        avatarChangedFloors: session.avatarChangedFloors,
        contentChangedFloors: session.contentChangedFloors,
        unexpandedReplyFloors: session.unexpandedReplyNotices.map((item) => item.floorNumber),
    })
    const floor49Base = session.baseFloorSnapshots.get(49)
    const floor49Node = session.sections.get('floor:49')?.node
    if (floor49Base && floor49Node) {
        const floor49Final = snapshotCapturedFloor(floor49Node, 49)
        console.info('[PDF Export] floor 49 final integrity', {
            floorNumber: 49,
            authorName: floor49Base.authorName,
            finalAvatarUrl: floor49Base.avatarUrl,
            avatarSourcePath: floor49Base.avatarSourcePath,
            avatarFingerprintBeforeExpansion: floor49Base.avatarUrl,
            avatarFingerprintAfterExpansion: floor49Final.avatarUrl,
            replyCountAfterExpansion: floor49Node.querySelectorAll('.print-reply').length,
            contentChangedAfterExpansion: floor49Base.contentFingerprint !== floor49Final.contentFingerprint,
            avatarChangedAfterExpansion: floor49Base.avatarUrl !== floor49Final.avatarUrl,
        })
    }
}

function updateFinalUnexpandedNotice(
    session: PdfCaptureSession,
    floorNumber: number | null,
    floorRoot: HTMLElement | null,
    reason: string,
) {
    session.unexpandedReplyNotices = session.unexpandedReplyNotices.filter((item) => item.floorNumber !== floorNumber)
    if (!floorRoot) return
    const remaining = findTiebaNestedExpandButtons(new WeakSet<Element>(), false, floorRoot)
    const label = remaining.map(normalizeTiebaExpandLabel).find(Boolean)
    if (label) session.unexpandedReplyNotices.push({
        floorNumber,
        label,
        reason: reason || 'remaining-after-partial-expansion'
    })
}

function refreshFinalUnexpandedNotices(session: PdfCaptureSession) {
    const finalByFloor = new Map<number | null, { floorNumber: number | null; label: string; reason: string }>()
    for (const notice of session.unexpandedReplyNotices) finalByFloor.set(notice.floorNumber, notice)
    for (const candidate of findTiebaNestedExpandButtons(new WeakSet<Element>(), false)) {
        const floorRoot = findTiebaFloorRootForElement(candidate)
        const floorNumber = floorRoot ? extractTiebaFloorNumber(floorRoot) : null
        const label = normalizeTiebaExpandLabel(candidate)
        if (session.exhaustedReplyFloors.has(floorNumber) && !/\d+/.test(label)) continue
        if (label) finalByFloor.set(floorNumber, {floorNumber, label, reason: 'remaining-after-final-live-dom-scan'})
    }
    session.unexpandedReplyNotices = Array.from(finalByFloor.values())
}

function mergeCapturedFloorSection(previous: HTMLElement, current: HTMLElement, floorNumber: number) {
    const beforeContent = previous.querySelector<HTMLElement>('.print-floor-content')?.innerText.trim() ?? ''
    const afterContent = current.querySelector<HTMLElement>('.print-floor-content')?.innerText.trim() ?? ''
    if (beforeContent && normalizeTiebaKeyText(beforeContent) !== normalizeTiebaKeyText(afterContent)) {
        console.error('[PDF Export] floor content changed after reply expansion', {
            floorNumber,
            beforeContent,
            afterContent,
        })
    }

    const beforeAvatarUrl = previous.querySelector<HTMLImageElement>('.print-floor-header .print-avatar')?.src ?? ''
    const afterAvatarUrl = current.querySelector<HTMLImageElement>('.print-floor-header .print-avatar')?.src ?? ''
    if (beforeAvatarUrl && afterAvatarUrl && beforeAvatarUrl !== afterAvatarUrl) {
        console.error('[PDF Export] floor avatar changed after reply expansion', {
            floorNumber, beforeAvatarUrl, afterAvatarUrl,
        })
    }
    if (!beforeAvatarUrl && afterAvatarUrl) {
        const currentAvatar = current.querySelector<HTMLImageElement>('.print-floor-header .print-avatar')
        const previousHeader = previous.querySelector<HTMLElement>('.print-floor-header')
        if (currentAvatar && previousHeader) previousHeader.prepend(currentAvatar.cloneNode(true))
    }

    const previousReplies = previous.querySelector<HTMLElement>('.print-replies')
    const currentReplies = current.querySelector<HTMLElement>('.print-replies')
    if (currentReplies) {
        const destination = previousReplies ?? currentReplies.cloneNode(false) as HTMLElement
        if (!previousReplies) previous.appendChild(destination)
        const known = new Set(Array.from(destination.querySelectorAll<HTMLElement>('.print-reply')).map(getPrintReplyMergeKey))
        for (const reply of Array.from(currentReplies.querySelectorAll<HTMLElement>('.print-reply'))) {
            const key = getPrintReplyMergeKey(reply)
            if (known.has(key)) continue
            destination.appendChild(reply.cloneNode(true))
            known.add(key)
        }
        previous.dataset.pdfReplyCount = String(destination.querySelectorAll('.print-reply').length)
    }
    return previous
}

function getPrintReplyMergeKey(reply: HTMLElement) {
    return reply.dataset.pdfReplyId || normalizeTiebaKeyText(reply.innerText) + '|' +
        Array.from(reply.querySelectorAll<HTMLImageElement>('img')).map((image) => image.currentSrc || image.src).join('|')
}

function capturePagePdfSections(session: PdfCaptureSession, step = -1) {
    if (!session.tieba) return []
    const root = document.querySelector<HTMLElement>('main, [role="main"]') ?? document.body
    if (!root) return []
    session.expectedFloorCount ??= readTiebaExpectedFloorCount(root)
    captureTiebaPdfHeader(session, root)
    const floorMarkers = Array.from(root.querySelectorAll<HTMLElement>('*')).filter((element) =>
        /^第\s*\d{1,6}\s*楼$/.test((element.textContent ?? '').replace(/\s+/g, ' ').trim()) &&
        element.children.length === 0,
    )
    const mountedFloorNumbers: number[] = []
    const newlyCapturedFloorNumbers: number[] = []
    const seenRoots = new Set<HTMLElement>()
    for (const marker of floorMarkers) {
        const match = /第\s*(\d{1,6})\s*楼/.exec(marker.textContent ?? '')
        const floor = match ? Number(match[1]) : NaN
        if (!Number.isFinite(floor) || floor < 1) continue
        const container = findTiebaFloorContainer(marker, root, floor)
        if (!container) continue
        if (seenRoots.has(container)) continue
        seenRoots.add(container)
        mountedFloorNumbers.push(floor)
        const rect = container.getBoundingClientRect()
        if (rect.width < 240 || rect.height < 24) continue
        const printSection = createStaticPdfSection(container, floor)
        if (!printSection) continue
        const previous = session.sections.get(`floor:${floor}`)?.node
        if (previous) {
            mergeCapturedFloorSection(previous, printSection, floor)
            session.coveredFloors.add(floor)
            continue
        }
        if (!previous) newlyCapturedFloorNumbers.push(floor)
        session.sections.set(`floor:${floor}`, {key: `floor:${floor}`, order: floor, node: printSection})
        session.coveredFloors.add(floor)
    }
    const allCapturedFloorNumbers = getCapturedFloorNumbers(session)
    if (step >= 0) {
        session.scrollWindows.push({
            step,
            scrollTop: window.scrollY,
            mountedFloorNumbers,
            newlyCapturedFloorNumbers,
            allCapturedFloorNumbers
        })
        console.info('[PDF Export] capture-window', {
            step,
            scrollTop: window.scrollY,
            mountedFloorNumbers,
            newlyCapturedFloorNumbers,
            allCapturedFloorNumbers,
            firstMountedFloor: mountedFloorNumbers[0] ?? null,
            lastMountedFloor: mountedFloorNumbers.at(-1) ?? null,
        })
    }
    return mountedFloorNumbers
}

function getCapturedFloorNumbers(session: PdfCaptureSession) {
    return Array.from(session.sections.keys())
        .filter((key) => key.startsWith('floor:'))
        .map((key) => Number(key.slice(6)))
        .filter(Number.isFinite)
        .sort((left, right) => left - right)
}

function readTiebaExpectedFloorCount(root: HTMLElement) {
    const text = (root.textContent ?? '').replace(/\s+/g, ' ')
    if (/只看楼主/.test(text)) return undefined
    const match = /(?:全部回复|回复)\s*[（(]?\s*(\d{1,6})\s*[）)]?/i.exec(text)
    return match ? Number(match[1]) : undefined
}

function captureTiebaPdfHeader(session: PdfCaptureSession, root: HTMLElement) {
    if (session.sections.has('header')) return
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, [class*="title" i]'))
        .filter((element) => {
            const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            const rect = element.getBoundingClientRect()
            return text.length >= 4 && text.length <= 180 && rect.width >= 160 && rect.height > 0
        })
    const heading = headings.sort((left, right) => {
        const leftSize = Number.parseFloat(getComputedStyle(left).fontSize) || 0
        const rightSize = Number.parseFloat(getComputedStyle(right).fontSize) || 0
        return rightSize - leftSize
    })[0]
    if (!heading) return
    const candidate = buildTiebaPostSource(root, heading)
    const printSection = createStaticPdfSection(candidate, 0)
    if (!printSection) return
    printSection.dataset.pdfSection = 'header'
    delete printSection.dataset.pdfFloor
    const covered = Array.from((printSection.textContent ?? '').matchAll(/第\s*(\d{1,6})\s*楼/g))
    covered.forEach((match) => session.coveredFloors.add(Number(match[1])))
    session.sections.set('header', {key: 'header', order: 0, node: printSection})
}

function buildTiebaPostSource(root: HTMLElement, heading: HTMLElement) {
    const floorText = Array.from(root.querySelectorAll<HTMLElement>('*')).find((element) =>
        /^第\s*\d{1,6}\s*楼$/.test((element.textContent ?? '').replace(/\s+/g, ' ').trim()),
    )
    if (!floorText) return heading.parentElement ?? heading
    let common: HTMLElement | null = heading.parentElement
    while (common && !common.contains(floorText)) common = common.parentElement
    if (!common) return heading.parentElement ?? heading
    const branchUnder = (element: HTMLElement) => {
        let branch = element
        while (branch.parentElement && branch.parentElement !== common) branch = branch.parentElement
        return branch
    }
    const start = branchUnder(heading)
    const end = branchUnder(floorText)
    if (start === end) return heading.parentElement ?? heading
    const wrapper = document.createElement('div')
    let current: Element | null = start
    while (current && current !== end) {
        wrapper.appendChild(current.cloneNode(true))
        current = current.nextElementSibling
    }
    return wrapper.childElementCount > 0 ? wrapper : (heading.parentElement ?? heading)
}

function findTiebaFloorContainer(start: HTMLElement | null, root: HTMLElement, floor: number) {
    if (!start) return null
    const floorPattern = /第\s*(\d{1,6})\s*楼/g
    let current: HTMLElement | null = start
    let candidate: HTMLElement | null = null
    for (let depth = 0; current && current !== root && depth < 12; depth += 1) {
        const text = (current.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (text.length > 60_000) break
        const floors = new Set<number>()
        let match: RegExpExecArray | null
        floorPattern.lastIndex = 0
        while ((match = floorPattern.exec(text)) && floors.size < 3) floors.add(Number(match[1]))
        if (floors.size !== 1 || !floors.has(floor)) break
        candidate = current
        current = current.parentElement
    }
    return candidate
}

function createStaticPdfSection(source: HTMLElement, floor: number) {
    const title = floor === 0 ? findTiebaPrintTitle(source) : ''
    const timeNode = findTiebaTimeNode(source)
    const time = timeNode ? getTiebaNodeText(timeNode) : findTiebaPrintTime(source)
    const authorResult = findTiebaPrintAuthorResult(source, title, time)
    let author = authorResult.name
    let authorSource = findTiebaPrintAuthorNode(source, author)
    const floorHeader = floor > 0
        ? findTiebaFloorHeaderRoot(source, floor, authorSource, timeNode)
        : null
    const avatar = floor > 0
        ? findTiebaFloorHeaderAvatar({
            floorRoot: source,
            floorHeader,
            authorNode: authorSource,
            authorName: author,
            floorNumber: floor,
            timeNode,
        })
        : findTiebaPrintAvatar(source)
    if (!author && avatar?.alt) {
        author = avatar.alt.replace(/\s+/g, ' ').trim().slice(0, 48)
        authorSource = findTiebaPrintAuthorNode(source, author)
    }
    const badge = findTiebaPrintBadge(source)
    const isOriginalPoster = findTiebaOriginalPoster(source)
    const replyElements = floor > 0 ? findTiebaReplyElements(source, authorSource, avatar) : []
    const replyCount = replyElements.length
    const locationNode = findTiebaLocationNode(source, timeNode)
    const location = locationNode ? getTiebaFieldText(locationNode) : ''
    const excluded = new Set([title, time, author, badge, location, floor > 0 ? `第${floor}楼` : ''].filter(Boolean))
    const excludedRoots = new Set([
        ...replyElements,
        ...findTiebaAuthorMetadataRoots(source, avatar),
        ...(locationNode ? [locationNode] : []),
    ])
    const contentSource = findTiebaFloorContentSource(source, excludedRoots)
    const content = createTiebaPrintContent(
        contentSource,
        excluded,
        avatar,
        excludedRoots,
        floor > 0 ? 'floor-content-image' : 'post-content-image',
        floor,
    )
    const contentText = (content.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!title && !author && contentText.length < 8 && content.querySelectorAll('img').length === 0) return null

    const section = document.createElement(floor === 0 ? 'div' : 'section')
    section.className = floor === 0 ? 'print-post-summary' : 'print-floor'
    if (floor > 0) section.dataset.pdfFloor = String(floor)
    if (floor > 0) section.dataset.pdfFloorId = getTiebaSourceId(source, 'floor') || `floor-${floor}`
    section.dataset.pdfReplyCount = String(replyCount)
    section.dataset.pdfAuthor = author
    section.dataset.pdfLocation = location
    section.dataset.pdfContentSourcePath = getTiebaDomPath(contentSource)
    section.dataset.pdfAuthorNameSource = authorResult.source
    if (floorHeader) section.dataset.pdfFloorHeaderSourcePath = getTiebaDomPath(floorHeader)
    if (authorSource) section.dataset.pdfAuthorSourcePath = getTiebaDomPath(authorSource)
    if (locationNode) section.dataset.pdfMetadataSourcePath = getTiebaDomPath(locationNode)
    section.dataset.pdfContentPreview = contentText.slice(0, 2_000)
    section.dataset.pdfContentLength = String(contentText.length)

    const header = document.createElement('header')
    header.className = floor === 0 ? 'print-post-header' : 'print-floor-header'
    if (avatar) {
        const image = document.createElement('img')
        image.className = 'print-avatar'
        image.src = avatar.currentSrc || avatar.src
        image.alt = author
        image.dataset.pdfImageType = floor > 0 ? 'floor-avatar' : 'post-avatar'
        image.dataset.pdfFloor = String(floor)
        image.dataset.pdfSourcePath = getTiebaDomPath(avatar)
        header.appendChild(image)
    }
    if (floor === 3 || floor === 49) {
        logTiebaFloorAvatarSelection(
            source, floorHeader, authorSource, avatar, floor, author, authorResult.source, content,
        )
    }
    const authorInfo = document.createElement('div')
    authorInfo.className = 'print-author-info'
    if (title) {
        const heading = document.createElement('h1')
        heading.className = 'print-title'
        heading.textContent = title
        section.appendChild(heading)
    }
    if (author) appendPrintText(authorInfo, 'span', 'print-author-name', author)
    if (isOriginalPoster) appendPrintText(authorInfo, 'span', 'print-original-poster', '楼主')
    if (badge) appendPrintText(authorInfo, 'span', 'print-author-badge', badge)
    const meta = document.createElement('div')
    meta.className = 'print-floor-meta'
    if (floor > 0) appendPrintText(meta, 'span', 'print-floor-number', `第 ${floor} 楼`)
    if (time) appendPrintText(meta, 'time', 'print-time', time)
    if (location) appendPrintText(meta, 'span', 'print-location', location)
    if (meta.childNodes.length > 0) authorInfo.appendChild(meta)
    if (authorInfo.childNodes.length > 0) header.appendChild(authorInfo)
    content.className = floor === 0 ? 'print-post-content' : 'print-floor-content'
    if (floor > 0 && header.childNodes.length > 0) {
        const lead = document.createElement('div')
        lead.className = 'print-floor-lead'
        lead.appendChild(header)
        const first = content.firstElementChild as HTMLElement | null
        const firstTextLength = (first?.textContent ?? '').replace(/\s+/g, '').length
        if (first && firstTextLength > 0 && firstTextLength <= 240 && !first.querySelector('img')) lead.appendChild(first)
        section.appendChild(lead)
    } else if (header.childNodes.length > 0) {
        section.appendChild(header)
    }
    if (content.childNodes.length > 0) section.appendChild(content)
    if (replyElements.length > 0) section.appendChild(createTiebaPrintReplies(replyElements, floor))
    return section
}

function findTiebaLocationNode(source: HTMLElement, timeNode: HTMLElement | null = null) {
    const selector = [
        '[data-location]', '[data-region]', '[data-area]',
        '[class*="location" i]', '[class*="region" i]', '[class*="address" i]',
        '[class*="area" i]', '[class*="ip-location" i]', '[class*="ip-region" i]',
    ].join(',')
    const explicit = Array.from(source.querySelectorAll<HTMLElement>(selector))
        .filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
        .find((element) => {
            const text = getTiebaFieldText(element)
            return text.length >= 1 && text.length <= 32
        }) ?? null
    if (explicit) return explicit
    if (!timeNode) return null
    const parent = timeNode.parentElement
    if (!parent) return null
    const siblings = Array.from(parent.children) as HTMLElement[]
    const timeIndex = siblings.indexOf(timeNode)
    return siblings.slice(timeIndex + 1).find((element) => {
        if (element.closest('button, [role="button"], [hidden], [aria-hidden="true"]')) return false
        const text = getTiebaFieldText(element)
        return text.length >= 1 && text.length <= 16 && !isTiebaPrintUiText(text) &&
            !/20\d{2}|第\s*\d+\s*楼/.test(text)
    }) ?? null
}

function findTiebaFloorContentSource(source: HTMLElement, excludedRoots: Set<HTMLElement>) {
    const selector = [
        ':scope > [data-content]', ':scope > [data-testid*="content" i]',
        ':scope > [class*="floor-content" i]', ':scope > [class*="post-content" i]',
        ':scope > [class*="floor-body" i]', ':scope > [class*="post-body" i]',
        '[data-testid*="content" i]', '[class*="floor-content" i]', '[class*="post-content" i]',
        '[class*="floor-body" i]', '[class*="post-body" i]', '[class*="content" i]',
    ].join(',')
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
            const textLength = (element.textContent ?? '').replace(/\s+/g, '').length
            if (textLength < 1 || textLength > 60_000) return false
            for (const excluded of excludedRoots) {
                if (element === excluded || element.contains(excluded) || excluded.contains(element)) return false
            }
            return true
        })
        .map((element) => ({
            element,
            textLength: (element.textContent ?? '').replace(/\s+/g, '').length,
            specificity: /floor-content|post-content|floor-body|post-body/i.test(element.className) ? 10_000 : 0,
        }))
        .sort((left, right) => right.specificity + right.textLength - left.specificity - left.textLength)
    return candidates[0]?.element ?? source
}

function appendPrintText(parent: HTMLElement, tag: 'span' | 'time', className: string, text: string) {
    const element = document.createElement(tag)
    element.className = className
    element.textContent = text
    parent.appendChild(element)
}

function findTiebaPrintTitle(source: HTMLElement) {
    const candidates = Array.from(source.querySelectorAll<HTMLElement>('h1, h2, [class*="title" i]'))
        .map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim())
        .filter((text) => text.length >= 4 && text.length <= 180 && !/百度贴吧|全部回复|只看楼主/.test(text))
    return candidates[0] ?? ''
}

function findTiebaPrintTime(source: HTMLElement) {
    const text = (source.textContent ?? '').replace(/\s+/g, ' ')
    return text.match(/20\d{2}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?(?:\s+\d{1,2}:\d{2})?/)?.[0] ?? ''
}

function findTiebaTimeNode(source: HTMLElement) {
    return Array.from(source.querySelectorAll<HTMLElement>('time, span, div'))
        .filter((element) => element.children.length === 0 && !element.closest('[hidden], [aria-hidden="true"]'))
        .find((element) => /20\d{2}[-/.年]\d{1,2}/.test(getTiebaNodeText(element))) ?? null
}

function getTiebaNodeText(element: HTMLElement) {
    return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function findTiebaPrintAuthorResult(source: HTMLElement, title: string, time: string): TiebaAuthorResult {
    const selectors = '[class*="author" i], [class*="username" i], [class*="user-name" i], [class*="nickname" i], [class*="name" i]'
    const rejected = new Set([title, time])
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
        .map((element) => getTiebaFieldText(element))
        .filter((text) => text.length >= 1 && text.length <= 48 && !rejected.has(text) && !isTiebaPrintUiText(text))
    if (candidates[0]) return {name: candidates[0], source: 'author-node'}
    const avatar = findTiebaPrintAvatar(source)
    const alt = avatar?.alt.replace(/\s+/g, ' ').trim() ?? ''
    if (alt && alt.length <= 48) return {name: alt, source: 'avatar-alt'}
    return {name: '', source: 'other'}
}

function findTiebaPrintAuthor(source: HTMLElement, title: string, time: string) {
    return findTiebaPrintAuthorResult(source, title, time).name
}

function findTiebaPrintAuthorNode(source: HTMLElement, author: string) {
    if (!author) return null
    const selectors = '[class*="author" i], [class*="username" i], [class*="user-name" i], [class*="nickname" i], [class*="name" i]'
    return Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .find((element) => !element.closest('[hidden], [aria-hidden="true"]') && getTiebaFieldText(element) === author) ?? null
}

function findTiebaPrintBadge(source: HTMLElement) {
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(
        '[class*="badge" i], [class*="level" i], [class*="label" i], [class*="tag" i]',
    )).filter((element) => !element.closest('[hidden], [aria-hidden="true"]'))
        .map((element) => getTiebaFieldText(element))
        .filter((text) => text.length >= 1 && text.length <= 24 && !isTiebaPrintUiText(text) &&
            !/贴吧成长等级|本吧头衔|楼主|lv\.?\s*\d+/i.test(text))
    return Array.from(new Set(candidates))[0] ?? ''
}

function getTiebaFieldText(element: HTMLElement) {
    const ownText = Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.nodeValue ?? '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (ownText) return ownText
    if (element.children.length === 0) return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
    return ''
}

function findTiebaOriginalPoster(source: HTMLElement) {
    return Array.from(source.querySelectorAll<HTMLElement>('span, em, i, [class*="author" i], [class*="badge" i]'))
        .some((element) => !element.closest('[hidden], [aria-hidden="true"]') &&
            /^(?:楼主|po|op)$/.test(getTiebaFieldText(element).toLowerCase()))
}

function findTiebaPrintAvatar(source: HTMLElement) {
    const images = Array.from(source.querySelectorAll<HTMLImageElement>('img'))
    return images.map((image) => {
        const rect = image.getBoundingClientRect()
        const width = rect.width || image.naturalWidth
        const height = rect.height || image.naturalHeight
        const square = Math.abs(width - height) <= Math.max(width, height) * 0.35
        const named = /avatar|portrait|user|head/i.test(`${image.className} ${image.alt}`)
        const score = (named ? 100 : 0) + (square ? 30 : 0) - Math.abs(width - 40)
        return {image, width, height, score}
    }).filter(({
                   image,
                   width,
                   height
               }) => Boolean(image.src) && width >= 20 && height >= 20 && width <= 160 && height <= 160)
        .sort((left, right) => right.score - left.score)[0]?.image ?? null
}

function findTiebaFloorHeaderRoot(
    floorRoot: HTMLElement,
    floorNumber: number,
    authorNode: HTMLElement | null,
    timeNode: HTMLElement | null,
) {
    const marker = Array.from(floorRoot.querySelectorAll<HTMLElement>('*')).find((element) =>
        element.children.length === 0 &&
        new RegExp(`^第\\s*${floorNumber}\\s*楼$`).test((element.textContent ?? '').replace(/\s+/g, ' ').trim()),
    ) ?? null
    const excludedSelector = [
        '[class*="reply" i]', '[class*="comment" i]', '[class*="editor" i]',
        '[class*="composer" i]', 'form', 'textarea', '[contenteditable="true"]',
    ].join(',')
    const anchors = [authorNode, marker, timeNode].filter((node): node is HTMLElement => Boolean(node))
    const starts = [authorNode, marker, timeNode].filter((node): node is HTMLElement => Boolean(node))
    for (const start of starts) {
        let current: HTMLElement | null = start
        for (let depth = 0; current && depth < 16; depth += 1) {
            const isAnchorItself =
                current === authorNode ||
                current === marker ||
                current === timeNode

            const hasAvatarCandidate = Array.from(
                current.querySelectorAll<HTMLImageElement>('img'),
            ).some((image) => {
                const rect = image.getBoundingClientRect()

                const width =
                    rect.width ||
                    image.naturalWidth

                const height =
                    rect.height ||
                    image.naturalHeight

                const maxSize =
                    Math.max(width, height)

                const isSquare =
                    maxSize > 0 &&
                    Math.abs(width - height) <=
                    maxSize * 0.35

                return (
                    width >= 20 &&
                    height >= 20 &&
                    width <= 100 &&
                    height <= 100 &&
                    isSquare
                )
            })

            if (
                anchors.every(
                    (anchor) =>
                        current?.contains(anchor),
                ) &&
                !current.closest(
                    excludedSelector,
                ) &&
                floorRoot.contains(current) &&
                !isAnchorItself &&
                hasAvatarCandidate
            ) {
                return current
            }
            if (current === floorRoot) break
            current = current.parentElement
        }
    }
    return floorRoot
}
const tiebaNestedReplyAreaSelector = [
    '[data-reply-list]',
    '[data-comment-list]',
    '[data-lzl-list]',
    '[class*="reply-list" i]',
    '[class*="comment-list" i]',
    '[class*="lzl-list" i]',
    '[class*="sub-reply" i]',
    '[class*="sub-comment" i]',
    '[class*="nested-reply" i]',
].join(',')
function findTiebaFloorHeaderAvatar(
    options: {
        floorRoot: HTMLElement
        floorHeader: HTMLElement | null
        authorNode: HTMLElement | null
        authorName: string
        floorNumber: number
        timeNode: HTMLElement | null
    },
) {
    const {
        floorRoot,
        authorNode,
        authorName,
        timeNode,
    } = options

    /*
     * 不再依赖 floorHeader。
     *
     * capturePagePdfSections 已经把 floorRoot
     * 定位为当前楼层，所以直接在当前楼层内，
     * 根据“与作者位置的距离”寻找头像。
     */
    const anchor =
        authorNode ??
        timeNode

    const anchorRect =
        anchor?.getBoundingClientRect() ??
        null

    const floorRect =
        floorRoot.getBoundingClientRect()

    const candidates = Array.from(
        floorRoot.querySelectorAll<HTMLImageElement>(
            'img',
        ),
    )
        .filter((image) => {
            if (
                !image.src &&
                !image.currentSrc
            ) {
                return false
            }

            /*
             * 只排除真正的楼中楼列表。
             *
             * 不再使用：
             * [class*="reply"]
             * [class*="comment"]
             *
             * 因为主楼自身也可能带这些类名。
             */
            const nestedArea =
                image.closest<HTMLElement>(
                    tiebaNestedReplyAreaSelector,
                )

            if (
                nestedArea &&
                nestedArea !== floorRoot
            ) {
                return false
            }

            if (
                image.closest(
                    [
                        'form',
                        'textarea',
                        '[contenteditable="true"]',
                        '[class*="editor" i]',
                        '[class*="composer" i]',
                    ].join(','),
                )
            ) {
                return false
            }

            const rect =
                image.getBoundingClientRect()

            const width =
                rect.width ||
                image.naturalWidth

            const height =
                rect.height ||
                image.naturalHeight

            const maximum =
                Math.max(
                    width,
                    height,
                )

            const square =
                maximum > 0 &&
                Math.abs(
                    width - height,
                ) <= maximum * 0.4

            return (
                width >= 18 &&
                height >= 18 &&
                width <= 96 &&
                height <= 96 &&
                square
            )
        })
        .map((image) => {
            const rect =
                image.getBoundingClientRect()

            const width =
                rect.width ||
                image.naturalWidth

            const imageCenterY =
                rect.top +
                rect.height / 2

            const anchorCenterY =
                anchorRect
                    ? anchorRect.top +
                    anchorRect.height / 2
                    : floorRect.top

            const verticalDistance =
                Math.abs(
                    imageCenterY -
                    anchorCenterY,
                )

            const alt =
                image.alt
                    .replace(
                        /\s+/g,
                        ' ',
                    )
                    .trim()

            const authorMatched =
                Boolean(
                    authorName &&
                    (
                        alt ===
                        authorName ||
                        alt.includes(
                            authorName,
                        )
                    ),
                )

            /*
             * 正常 DOM 中头像通常位于作者名之前。
             */
            const beforeAuthor =
                Boolean(
                    authorNode &&
                    (
                        image.compareDocumentPosition(
                            authorNode,
                        ) &
                        Node
                            .DOCUMENT_POSITION_FOLLOWING
                    ),
                )

            const score =
                (
                    authorMatched
                        ? 1000
                        : 0
                ) +
                (
                    beforeAuthor
                        ? 180
                        : 0
                ) +
                Math.max(
                    0,
                    350 -
                    verticalDistance * 4,
                ) -
                Math.abs(
                    width - 40,
                ) * 2

            return {
                image,
                score,
                verticalDistance,
            }
        })
        .filter(
            ({
                 verticalDistance,
             }) =>
                verticalDistance <=
                140,
        )
        .sort(
            (
                left,
                right,
            ) =>
                right.score -
                left.score,
        )

    return (
        candidates[0]?.image ??
        null
    )
}
function findNearestTiebaFloorNumber(element: Element, floorRoot: HTMLElement) {
    let current: HTMLElement | null = element.parentElement
    while (current) {
        const markers = Array.from(current.querySelectorAll<HTMLElement>('*'))
            .map((item) => /^第\s*(\d{1,6})\s*楼$/.exec((item.textContent ?? '').replace(/\s+/g, ' ').trim()))
            .filter((match): match is RegExpExecArray => Boolean(match))
        const numbers = Array.from(new Set(markers.map((match) => Number(match[1]))))
        if (numbers.length === 1) return numbers[0]
        if (current === floorRoot) break
        current = current.parentElement
    }
    return extractTiebaFloorNumber(floorRoot)
}

function logTiebaFloorAvatarSelection(
    floorRoot: HTMLElement,
    floorHeader: HTMLElement | null,
    authorNode: HTMLElement | null,
    avatar: HTMLImageElement | null,
    floorNumber: number,
    authorName: string,
    authorNameSource: TiebaAuthorResult['source'],
    content: HTMLElement,
) {
    const parent = avatar?.parentElement ?? null
    console.info('[PDF Export] floor avatar selection', {
        floorNumber,
        authorName,
        authorNameSource,
        authorSourceFound: Boolean(authorNode),
        authorSourcePath: authorNode ? getTiebaDomPath(authorNode) : '',
        floorHeaderFound: Boolean(floorHeader),
        floorHeaderPath: floorHeader ? getTiebaDomPath(floorHeader) : '',
        floorAvatarFound: Boolean(avatar),
        floorAvatarUrl: avatar?.currentSrc || avatar?.src || '',
        floorAvatarSourcePath: avatar ? getTiebaDomPath(avatar) : '',
        avatarFailureReason: avatar ? '' : floorHeader ? 'no-high-confidence-header-avatar' : 'floor-header-not-found',
        selectedAvatarUrl: avatar?.currentSrc || avatar?.src || '',
        avatarSourcePath: avatar ? getTiebaDomPath(avatar) : '',
        avatarParentPath: parent ? getTiebaDomPath(parent) : '',
        avatarNearestAuthorText: authorNode ? getTiebaFieldText(authorNode) : '',
        avatarNearestFloorNumber: avatar ? findNearestTiebaFloorNumber(avatar, floorRoot) : null,
        avatarInsideFloorHeader: Boolean(avatar && authorNode && authorNode.parentElement?.contains(avatar)),
        avatarInsideReplies: Boolean(avatar?.closest('[class*="reply" i], [class*="comment" i]')),
        avatarInsideComposer: Boolean(avatar?.closest('[class*="composer" i], form, textarea')),
        avatarInsideEditor: Boolean(avatar?.closest('[class*="editor" i], [contenteditable="true"]')),
        contentBlockCount: content.children.length,
        contentBlocks: Array.from(content.children).map((element) => ({
            type: element.getAttribute('data-pdf-content-block-type') || element.tagName.toLowerCase(),
            textPreview: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 180),
            sourcePath: element.getAttribute('data-pdf-source-path') || '',
        })),
    })
}

function findTiebaAuthorMetadataRoots(source: HTMLElement, avatar: HTMLImageElement | null) {
    const selectors = [
        '[class*="author" i]', '[class*="user-info" i]', '[class*="userinfo" i]',
        '[class*="floor-info" i]', '[class*="post-info" i]', '[class*="meta" i]',
        '[class*="badge" i]', '[class*="level" i]', '[class*="portrait" i]', '[class*="avatar" i]',
    ].join(',')
    const roots = Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .filter((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim().length <= 500)
    if (avatar) roots.push(avatar)
    return roots
}

const tiebaContentControlSelector = [
    'button', 'input', 'textarea', 'select', 'form', 'svg', 'canvas',
    '[role="button"]', '[contenteditable="true"]', '[aria-hidden="true"]', '[hidden]',
    '[class*="toolbar" i]', '[class*="operation" i]', '[class*="action" i]',
    '[class*="like" i]', '[class*="vote" i]', '[class*="share" i]',
    '[class*="collect" i]', '[class*="favorite" i]', '[class*="follow" i]',
    '[class*="menu" i]', '[class*="editor" i]', '[class*="input" i]',
].join(',')

function createTiebaPrintContent(
    source: HTMLElement,
    excluded: Set<string>,
    avatar: HTMLImageElement | null,
    excludedRoots: Set<HTMLElement>,
    imageSourceType: 'post-content-image' | 'floor-content-image' | 'reply-content-image',
    floorNumber: number,
    replyId = '',
) {
    const content = document.createElement('div')
    const items: Array<{ node: Node; element: HTMLElement }> = []
    const blocks = extractTiebaContentBlocks(source, excluded, excludedRoots)
    blocks.forEach((block) => {
        const paragraph = document.createElement(block.type === 'blockquote' ? 'blockquote' : 'p')
        paragraph.textContent = block.text
        paragraph.dataset.pdfContentBlockType = block.type
        paragraph.dataset.pdfSourcePath = block.sourcePath
        if (block.type === 'list-item') paragraph.classList.add('print-content-list-item')
        if (block.preserveWhitespace) paragraph.classList.add('print-content-pre-line')
        items.push({node: block.sourceNode, element: paragraph})
    })
    source.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        if (
            image === avatar || !image.src || image.closest(tiebaContentControlSelector) ||
            isInsideTiebaExcludedRoot(image, excludedRoots)
        ) return
        const rect = image.getBoundingClientRect()
        const width = image.naturalWidth || rect.width
        const height = image.naturalHeight || rect.height
        if (width < 100 || height < 70) return
        const printable = document.createElement('img')
        printable.className = 'print-content-image'
        printable.src = image.currentSrc || image.src
        printable.alt = image.alt
        printable.dataset.pdfImageType = imageSourceType
        printable.dataset.pdfFloor = String(floorNumber)
        printable.dataset.pdfReplyId = replyId
        printable.dataset.pdfOriginalSrc = image.src
        printable.dataset.pdfCurrentSrc = image.currentSrc
        printable.dataset.pdfSourcePath = getTiebaDomPath(image)
        items.push({node: image, element: printable})
    })
    items.sort((left, right) => {
        if (left.node === right.node) return 0
        return left.node.compareDocumentPosition(right.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    })
    items.forEach(({element}) => content.appendChild(element))
    return content
}

function extractTiebaContentBlocks(
    source: HTMLElement,
    excludedTexts: Set<string>,
    excludedRoots: Set<HTMLElement>,
) {
    const blocks: Array<TiebaContentBlock & { sourceNode: Node }> = []
    const blockTags = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE'])
    const isVisualBlock = (
        element: HTMLElement,
    ) => {
        if (
            blockTags.has(
                element.tagName,
            )
        ) {
            return true
        }

        const display =
            getComputedStyle(
                element,
            ).display

        return (
            display === 'block' ||
            display === 'list-item' ||
            display === 'flow-root'
        )
    }
    const isExcluded = (element: HTMLElement) => Boolean(
        element.closest(tiebaContentControlSelector) || isInsideTiebaExcludedRoot(element, excludedRoots),
    )
    const collectInlineText = (node: Node): string => {
        if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? ''
        if (!(node instanceof HTMLElement) || isExcluded(node)) return ''
        if (node.tagName === 'BR') return '\n'
        return Array.from(node.childNodes).map(collectInlineText).join('')
    }
    const normalizeLine = (text: string, preserveWhitespace: boolean) => preserveWhitespace
        ? text.replace(/\r/g, '').trim()
        : text.replace(/[\t\f\v ]+/g, ' ').trim()
    const pushText = (element: HTMLElement, rawText: string, forcedType?: TiebaContentBlock['type']) => {
        const whiteSpace = getComputedStyle(element).whiteSpace
        const preserveWhitespace = element.tagName === 'PRE' || /^(?:pre|pre-wrap|break-spaces)$/.test(whiteSpace)
        const lines = rawText.replace(/\r/g, '').split(/\n+/)
            .map((line) => normalizeLine(line, preserveWhitespace))
            .filter(Boolean)
        lines.forEach((text, index) => {
            const normalized = text.replace(/\s+/g, ' ').trim()
            if (!normalized || excludedTexts.has(normalized) || isTiebaPrintUiText(normalized)) return
            const inferredType: TiebaContentBlock['type'] = forcedType ??
                (element.tagName === 'LI' || /^\s*\d+[.、]/.test(text) ? 'list-item' :
                    element.tagName === 'BLOCKQUOTE' ? 'blockquote' : index > 0 ? 'line' : 'paragraph')
            blocks.push({
                type: inferredType,
                text,
                sourcePath: getTiebaDomPath(element),
                preserveWhitespace: preserveWhitespace || lines.length > 1,
                sourceNode: element,
            })
        })
    }
    const walkContainer = (element: HTMLElement) => {
        if (isExcluded(element)) return
        let inlineNodes: Node[] = []
        const flushInline = () => {
            if (inlineNodes.length === 0) return
            pushText(element, inlineNodes.map(collectInlineText).join(''))
            inlineNodes = []
        }
        for (const child of Array.from(element.childNodes)) {
            if (child instanceof HTMLElement && child.tagName === 'BR') {
                inlineNodes.push(child)
                continue
            }
            if (
                child instanceof HTMLElement &&
                isVisualBlock(child)
            ) {
                flushInline()
                processBlock(child)
                continue
            }
            inlineNodes.push(child)
        }
        flushInline()
    }
    const processBlock = (element: HTMLElement) => {
        if (isExcluded(element)) return
        const nestedBlocks =
            Array.from(
                element.children,
            ).filter(
                (child) =>
                    child instanceof
                    HTMLElement &&
                    isVisualBlock(child) &&
                    !isExcluded(child),
            ) as HTMLElement[]
        if (nestedBlocks.length > 0 && !['P', 'LI', 'BLOCKQUOTE', 'PRE'].includes(element.tagName)) {
            walkContainer(element)
            return
        }
        const type: TiebaContentBlock['type'] = element.tagName === 'LI' ? 'list-item' :
            element.tagName === 'BLOCKQUOTE' ? 'blockquote' : 'paragraph'
        pushText(element, collectInlineText(element), type)
    }

    walkContainer(source)
    return blocks
}

function isInsideTiebaExcludedRoot(element: Element, roots: Set<HTMLElement>) {
    for (const root of roots) if (root === element || root.contains(element)) return true
    return false
}

function findTiebaReplyElements(
    source: HTMLElement,
    floorAuthorSource: HTMLElement | null,
    floorAvatar: HTMLImageElement | null,
) {
    const container = findTiebaNestedReplyContainer(source, floorAuthorSource, floorAvatar)
    const searchRoot = container ?? source
    const explicitSelector = [
        '[data-reply-id]', '[data-comment-id]', '[data-lzl-id]',
        '[class*="reply-item" i]', '[class*="comment-item" i]', '[class*="lzl-item" i]',
    ].join(',')
    let candidates = Array.from(searchRoot.querySelectorAll<HTMLElement>(explicitSelector))
    if (container && candidates.length === 0) {
        candidates = Array.from(container.querySelectorAll<HTMLElement>(':scope > *, :scope > * > *'))
    }
    candidates = candidates
        .filter((element) => {
            if ((floorAuthorSource && element.contains(floorAuthorSource)) || (floorAvatar && element.contains(floorAvatar))) {
                return false
            }
            const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
            const className = element.className?.toString() ?? ''
            const hasIdentity = Boolean(
                element.dataset.replyId || element.dataset.commentId || element.dataset.lzlId ||
                element.querySelector('img, [class*="author" i], [class*="username" i], [class*="user-name" i]'),
            )
            return text.length >= 2 && text.length <= 8_000 && hasIdentity &&
                !element.matches('button, [role="button"], form') &&
                !/toolbar|action|operation|button|input|editor|count/i.test(className)
        })
    const unique: HTMLElement[] = []
    const keys = new Set<string>()
    for (const element of candidates) {
        if (candidates.some((other) => other !== element && element.contains(other) &&
            (other.dataset.replyId || other.dataset.commentId || other.dataset.lzlId))) continue
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
        const id = getTiebaSourceId(element, 'reply')
        const key = id || `${findTiebaPrintAuthor(element, '', '')}|${normalizeTiebaKeyText(text)}`
        if (!key || keys.has(key)) continue
        keys.add(key)
        unique.push(element)
    }
    return unique
}

function findTiebaNestedReplyContainer(
    source: HTMLElement,
    floorAuthorSource: HTMLElement | null,
    floorAvatar: HTMLImageElement | null,
) {
    const selector = [
        '[data-reply-list]', '[data-comment-list]', '[data-lzl-list]',
        '[class*="reply-list" i]', '[class*="comment-list" i]', '[class*="lzl-list" i]',
        '[class*="sub-reply" i]', '[class*="sub-comment" i]', '[class*="nested-reply" i]',
    ].join(',')
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selector))
        .filter((element) => {
            if ((floorAuthorSource && element.contains(floorAuthorSource)) || (floorAvatar && element.contains(floorAvatar))) {
                return false
            }
            const textLength = (element.textContent ?? '').replace(/\s+/g, '').length
            return textLength >= 2 && textLength <= 40_000 &&
                !element.matches('button, [role="button"], form')
        })
        .map((element) => ({
            element,
            explicitItems: element.querySelectorAll(
                '[data-reply-id], [data-comment-id], [data-lzl-id], [class*="reply-item" i], [class*="comment-item" i], [class*="lzl-item" i]',
            ).length,
            authorSignals: element.querySelectorAll(
                '[class*="author" i], [class*="username" i], [class*="user-name" i], img',
            ).length,
        }))
        .filter(({explicitItems, authorSignals}) => explicitItems > 0 || authorSignals > 0)
        .sort((left, right) =>
            right.explicitItems * 1_000 + right.authorSignals - left.explicitItems * 1_000 - left.authorSignals,
        )
    return candidates[0]?.element ?? null
}

function createTiebaPrintReplies(replyElements: HTMLElement[], floorNumber: number) {
    const replies = document.createElement('div')
    replies.className = 'print-replies'
    const seen = new Set<string>()
    replyElements.forEach((source, index) => {
        const replyId = getTiebaSourceId(source, 'reply') || `floor-${floorNumber}-reply-${index + 1}`
        const author = findTiebaPrintAuthor(source, '', '')
        const avatar = findTiebaPrintAvatar(source)
        const timeNode = findTiebaTimeNode(source)
        const time = timeNode ? getTiebaNodeText(timeNode) : findTiebaPrintTime(source)
        const locationNode = findTiebaLocationNode(source, timeNode)
        const location = locationNode ? getTiebaFieldText(locationNode) : ''
        const excluded = new Set([author, time, location].filter(Boolean))
        const metadataRoots = new Set([
            ...findTiebaAuthorMetadataRoots(source, avatar),
            ...(locationNode ? [locationNode] : []),
        ])
        const contentSource = findTiebaReplyContentSource(source, avatar, metadataRoots)
        const content = createTiebaPrintContent(
            contentSource, excluded, avatar, metadataRoots, 'reply-content-image', floorNumber, replyId,
        )
        const normalized = normalizeTiebaKeyText(content.textContent ?? '')
        const imageKey = Array.from(content.querySelectorAll<HTMLImageElement>('img')).map((image) => image.src).join('|')
        const stableKey = getTiebaSourceId(source, 'reply') || `${floorNumber}|${author}|${normalized}|${imageKey}`
        if ((!normalized && !imageKey) || seen.has(stableKey)) return
        seen.add(stableKey)
        const reply = document.createElement('div')
        reply.className = normalized.length <= 500 && !imageKey ? 'print-reply is-short' : 'print-reply'
        reply.dataset.pdfReplyId = replyId
        reply.dataset.pdfParentFloor = String(floorNumber)
        reply.dataset.pdfAuthor = author
        reply.dataset.pdfLocation = location
        reply.dataset.pdfContentSourcePath = getTiebaDomPath(contentSource)
        const replyAuthorSource = findTiebaPrintAuthorNode(source, author)
        if (replyAuthorSource) reply.dataset.pdfAuthorSourcePath = getTiebaDomPath(replyAuthorSource)
        if (locationNode) reply.dataset.pdfMetadataSourcePath = getTiebaDomPath(locationNode)
        if (avatar) {
            const image = document.createElement('img')
            image.className = 'print-reply-avatar'
            image.src = avatar.currentSrc || avatar.src
            image.alt = author
            image.dataset.pdfImageType = 'reply-avatar'
            image.dataset.pdfFloor = String(floorNumber)
            image.dataset.pdfReplyId = replyId
            image.dataset.pdfSourcePath = getTiebaDomPath(avatar)
            reply.appendChild(image)
        }
        const main = document.createElement('div')
        main.className = 'print-reply-main'
        const replyHeader = document.createElement('div')
        replyHeader.className = 'print-reply-header'
        if (author) appendPrintText(replyHeader, 'span', 'print-reply-author', author)
        const target = extractTiebaReplyTarget(content.textContent ?? '')
        if (target) appendPrintText(replyHeader, 'span', 'print-reply-target', target.label)
        if (target) removeTiebaReplyTargetFromContent(content, target.raw)
        main.appendChild(replyHeader)
        const replyMeta = document.createElement('div')
        replyMeta.className = 'print-reply-meta'
        if (time) appendPrintText(replyMeta, 'time', 'print-reply-time', time)
        if (location) appendPrintText(replyMeta, 'span', 'print-reply-location', location)
        if (replyMeta.childNodes.length > 0) main.appendChild(replyMeta)
        content.className = 'print-reply-content'
        main.appendChild(content)
        const replyImages = Array.from(content.querySelectorAll<HTMLImageElement>('.print-content-image'))
        if (replyImages.length > 0) {
            const images = document.createElement('div')
            images.className = 'print-reply-images'
            replyImages.forEach((image) => images.appendChild(image))
            main.appendChild(images)
        }
        reply.appendChild(main)
        replies.appendChild(reply)
    })
    return replies
}

function findTiebaReplyContentSource(
    source: HTMLElement,
    avatar: HTMLImageElement | null,
    excludedRoots: Set<HTMLElement>,
) {
    const selectors = [
        '[class*="reply-content" i]', '[class*="comment-content" i]', '[class*="reply-text" i]',
        '[class*="comment-text" i]', '[class*="content" i]', '[class*="text" i]',
    ].join(',')
    const candidates = Array.from(source.querySelectorAll<HTMLElement>(selectors))
        .filter((element) => {
            if (avatar && element.contains(avatar)) return false
            for (
                const excluded
                of excludedRoots
                ) {
                /*
                 * 当前候选本身位于被排除区域内，
                 * 才排除。
                 *
                 * 候选包含楼中楼时不能直接排除，
                 * 后续 extractTiebaContentBlocks
                 * 会跳过对应楼中楼节点。
                 */
                if (
                    element === excluded ||
                    excluded.contains(element)
                ) {
                    return false
                }
            }
            return true
        })
        .map((element) => ({element, length: (element.textContent ?? '').replace(/\s+/g, '').length}))
        .filter(({length}) => length >= 1 && length <= 5_000)
        .sort((left, right) => right.length - left.length)
    return candidates[0]?.element ?? source
}

function extractTiebaReplyTarget(text: string) {
    const match = /回复\s+([^：:]{1,48})[：:]/.exec(text)
    return match ? {raw: match[0], label: `回复 ${match[1]}：`} : null
}

function removeTiebaReplyTargetFromContent(content: HTMLElement, raw: string) {
    const first = content.querySelector('p')
    if (!first) return
    first.textContent = (first.textContent ?? '').replace(raw, '').trim()
    if (!first.textContent) first.remove()
}

function getTiebaSourceId(element: HTMLElement, kind: 'floor' | 'reply') {
    const names = kind === 'reply'
        ? ['replyId', 'commentId', 'lzlId', 'id']
        : ['floorId', 'postId', 'id']
    for (const name of names) {
        const value = name === 'id' ? element.id : element.dataset[name]
        if (value && value.length <= 120) return value
    }
    return ''
}

function normalizeTiebaKeyText(text: string) {
    return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 2_000)
}

function getTiebaDomPath(element: Element) {
    const parts: string[] = []
    let current: Element | null = element
    while (current && parts.length < 8) {
        const parent: Element | null = current.parentElement
        const index = parent ? Array.from(parent.children).indexOf(current) + 1 : 1
        parts.unshift(`${current.tagName.toLowerCase()}:nth-child(${index})`)
        current = parent
    }
    return parts.join(' > ')
}
function isTiebaPrintUiText(
    text: string,
) {
    const normalized =
        text
            .replace(
                /\s+/g,
                '',
            )
            .toLowerCase()

    if (!normalized) {
        return true
    }

    /*
     * 支持：
     *
     * 赞
     * 回复
     * 赞回复
     * 点赞回复
     * 回复赞
     */
    if (
        /^(?:(?:点赞|赞|回复|转发|收藏|关注|取消关注|更多|展开|收起|分享|举报|删除|编辑)){1,8}$/
            .test(
                normalized,
            )
    ) {
        return true
    }

    if (
        /^(?:展开|查看|加载)\d*条?(?:回复|评论)$/
            .test(
                normalized,
            )
    ) {
        return true
    }

    /*
     * 支持：
     *
     * 第32楼
     * 第32楼2014-10-20
     * 第32楼2014-10-20北京
     */
    if (
        /^第\d+楼(?:[·•]?\d{4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?(?:[^\d]{0,12})?)?$/
            .test(
                normalized,
            )
    ) {
        return true
    }

    if (
        /^20\d{2}[-/.年]/
            .test(
                normalized,
            )
    ) {
        return true
    }

    return (
        /^(?:只看楼主|全部回复|正序|倒序|发帖|发布|reply|like|share|follow|more)$/
            .test(
                normalized,
            )
    )
}

function logPagePdfDiagnostics(session: PdfCaptureSession) {
    const root = document.getElementById('deepseek-pdf-print-root')
    if (!root) return
    root.classList.add('deepseek-pdf-diagnosing')
    void root.offsetHeight
    const floorNodes = Array.from(root.querySelectorAll<HTMLElement>('[data-pdf-floor]'))
    const replyCount = Array.from(root.querySelectorAll<HTMLElement>('[data-pdf-reply-count]'))
        .reduce((total, element) => total + Number(element.dataset.pdfReplyCount ?? 0), 0)
    const rootStyle = getComputedStyle(root)
    const floorIds = floorNodes.map((element) => Number(element.dataset.pdfFloor)).filter(Number.isFinite)
    const duplicateFloorIds = floorIds.filter((floor, index) => floorIds.indexOf(floor) !== index)
    const firstFloor = floorIds[0]
    const lastFloor = floorIds[floorIds.length - 1]
    console.groupCollapsed('[DeepSeek PDF] print diagnostics')
    console.info('summary', {
        mode: session.tieba ? 'tieba-structured-snapshot' : 'generic-clone',
        childCount: root.childElementCount,
        floorCount: floorNodes.length,
        replyCount,
        scrollHeight: root.scrollHeight,
        clientHeight: root.clientHeight,
        computedStyle: pickPdfComputedStyle(rootStyle),
    })
    console.info('content integrity', {
        expectedFloorCount: session.expectedFloorCount ?? null,
        capturedSectionCount: session.sections.size,
        generatedPrintFloorCount: floorNodes.length,
        firstFloor: firstFloor ?? null,
        lastFloor: lastFloor ?? null,
        floorIds,
        duplicateFloorIds,
        missingFloorIds: '未根据楼层号跳跃推断；只看楼主模式允许编号不连续',
        capturedFloorNumbers: getCapturedFloorNumbers(session),
        scrollWindows: session.scrollWindows,
        unexpandedReplyNotices: session.unexpandedReplyNotices,
    })
    console.table(floorNodes.map((element, index) => {
        const rect = element.getBoundingClientRect()
        const authorName = element.dataset.pdfAuthor ?? ''
        const location = element.dataset.pdfLocation ?? ''
        const floorContent = element.dataset.pdfContentPreview ?? ''
        return {
            index,
            floor: element.dataset.pdfFloor ?? '',
            text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
            offsetTop: element.offsetTop,
            offsetHeight: element.offsetHeight,
            rectTop: Math.round(rect.top),
            rectHeight: Math.round(rect.height),
            floorId: element.dataset.pdfFloorId ?? '',
            author: authorName,
            location,
            contentPreview: floorContent.slice(0, 50),
            contentContainsAuthorName: Boolean(authorName && floorContent.includes(authorName)),
            contentContainsLocation: Boolean(location && floorContent.includes(location)),
            imageCount: element.querySelectorAll('.print-floor-content .print-content-image').length,
            nestedReplyCount: element.querySelectorAll('.print-reply').length,
            ...pickPdfComputedStyle(getComputedStyle(element)),
        }
    }))
    const replyNodes = Array.from(root.querySelectorAll<HTMLElement>('.print-reply'))
    console.table(replyNodes.map((element) => ({
        replyId: element.dataset.pdfReplyId ?? '',
        parentFloorId: element.closest<HTMLElement>('.print-floor')?.dataset.pdfFloorId ?? '',
        parentFloorNumber: element.dataset.pdfParentFloor ?? '',
        author: element.querySelector('.print-reply-author')?.textContent ?? '',
        location: element.dataset.pdfLocation ?? '',
        contentPreview: (element.querySelector('.print-reply-content')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50),
    })))
    const diagnosticFloors = new Set([2, 3, 4, 5, 31, 49, 75, 76, 78, 79])
    const structuredDiagnostics = floorNodes.filter((element) => diagnosticFloors.has(Number(element.dataset.pdfFloor)))
        .map((element) => {
            const authorName = element.dataset.pdfAuthor ?? ''
            const location = element.dataset.pdfLocation ?? ''
            const content = element.dataset.pdfContentPreview ?? ''
            return {
                floorNumber: Number(element.dataset.pdfFloor),
                authorName,
                location,
                contentPreview: content.slice(0, 160),
                contentLength: Number(element.dataset.pdfContentLength ?? content.length),
                contentSourcePath: element.dataset.pdfContentSourcePath ?? '',
                contentContainsAuthorName: Boolean(authorName && content.includes(authorName)),
                contentContainsLocation: Boolean(location && content.includes(location)),
                replies: Array.from(element.querySelectorAll<HTMLElement>('.print-reply')).map((reply) => ({
                    id: reply.dataset.pdfReplyId ?? '',
                    authorName: reply.dataset.pdfAuthor ?? '',
                    location: reply.dataset.pdfLocation ?? '',
                    textPreview: (reply.querySelector('.print-reply-content')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
                    contentSourcePath: reply.dataset.pdfContentSourcePath ?? '',
                })),
            }
        })
    console.info('target floor structured JSON', JSON.stringify(structuredDiagnostics, null, 2))
    console.info('structure anomalies', {
        floorsContainingOwnAuthor: structuredDiagnostics.filter((floor) => floor.contentContainsAuthorName).map((floor) => floor.floorNumber),
        floorsContainingLocation: structuredDiagnostics.filter((floor) => floor.contentContainsLocation).map((floor) => floor.floorNumber),
        floorsPossiblyContainingReplyText: structuredDiagnostics.filter((floor) => floor.replies.some((reply) =>
            reply.textPreview.length >= 6 && floor.contentPreview.includes(reply.textPreview.slice(0, 40)),
        )).map((floor) => floor.floorNumber),
        repliesWithoutAuthor: replyNodes.filter((reply) => !(reply.dataset.pdfAuthor ?? '').trim()).map((reply) => reply.dataset.pdfReplyId),
        repliesWithoutContent: replyNodes.filter((reply) => !(reply.querySelector('.print-reply-content')?.textContent ?? '').trim()).map((reply) => reply.dataset.pdfReplyId),
    })
    const ownership: Array<{
        sourceNodeId: string
        sourceDomPath: string
        ownerFloorId: string
        ownerReplyId: string
        type: PdfOwnershipType
    }> = []
    floorNodes.forEach((floor) => {
        const floorId = floor.dataset.pdfFloorId ?? ''
        const add = (path: string | undefined, type: PdfOwnershipType) => {
            if (path) ownership.push({
                sourceNodeId: path,
                sourceDomPath: path,
                ownerFloorId: floorId,
                ownerReplyId: '',
                type
            })
        }
        add(floor.dataset.pdfAuthorSourcePath, 'floor-author')
        add(floor.dataset.pdfMetadataSourcePath, 'floor-metadata')
        add(floor.dataset.pdfContentSourcePath, 'floor-content')
        floor.querySelectorAll<HTMLImageElement>('img[data-pdf-image-type="floor-content-image"]').forEach((image) =>
            add(image.dataset.pdfSourcePath, 'floor-image'),
        )
        floor.querySelectorAll<HTMLElement>('.print-reply').forEach((reply) => {
            const replyId = reply.dataset.pdfReplyId ?? ''
            const addReply = (path: string | undefined, type: PdfOwnershipType) => {
                if (path) ownership.push({
                    sourceNodeId: path,
                    sourceDomPath: path,
                    ownerFloorId: floorId,
                    ownerReplyId: replyId,
                    type
                })
            }
            addReply(reply.dataset.pdfAuthorSourcePath, 'reply-author')
            addReply(reply.dataset.pdfMetadataSourcePath, 'reply-metadata')
            addReply(reply.dataset.pdfContentSourcePath, 'reply-content')
            reply.querySelectorAll<HTMLImageElement>('img[data-pdf-image-type="reply-content-image"]').forEach((image) =>
                addReply(image.dataset.pdfSourcePath, 'reply-image'),
            )
        })
    })
    const ownershipByPath = new Map<string, typeof ownership>()
    ownership.forEach((item) => ownershipByPath.set(item.sourceDomPath, [...(ownershipByPath.get(item.sourceDomPath) ?? []), item]))
    const ownershipConflicts = Array.from(ownershipByPath.entries())
        .filter(([, owners]) => new Set(owners.map((owner) => `${owner.ownerFloorId}|${owner.ownerReplyId}|${owner.type}`)).size > 1)
    console.info('source node ownership', ownership)
    if (ownershipConflicts.length > 0) console.error('[DeepSeek PDF] duplicate source ownership', ownershipConflicts)
    const imageNodes = Array.from(root.querySelectorAll<HTMLImageElement>('img[data-pdf-image-type]'))
    const imageKeys = imageNodes.map((image) =>
        `${image.dataset.pdfFloor}|${image.dataset.pdfReplyId}|${image.dataset.pdfImageType}|${image.dataset.pdfSourcePath}`,
    )
    const duplicateImageKeys = imageKeys.filter((key, index) => imageKeys.indexOf(key) !== index)
    console.info('image integrity', {
        totalImages: imageNodes.length,
        floorContentImages: imageNodes.filter((image) => image.dataset.pdfImageType === 'floor-content-image' || image.dataset.pdfImageType === 'post-content-image').length,
        replyContentImages: imageNodes.filter((image) => image.dataset.pdfImageType === 'reply-content-image').length,
        avatarImages: imageNodes.filter((image) => /avatar$/.test(image.dataset.pdfImageType ?? '')).length,
        suspectedDuplicateImageNodeCount: new Set(duplicateImageKeys).size,
        unknownImageCount: imageNodes.filter((image) => !image.dataset.pdfImageType).length,
    })
    console.table(imageNodes.map((image, index) => ({
        printIndex: index,
        floorId: image.closest<HTMLElement>('.print-floor')?.dataset.pdfFloorId ?? 'post',
        floorNumber: image.dataset.pdfFloor ?? '',
        replyId: image.dataset.pdfReplyId ?? '',
        sourceType: image.dataset.pdfImageType ?? '',
        src: image.dataset.pdfOriginalSrc || image.src,
        currentSrc: image.dataset.pdfCurrentSrc || image.currentSrc,
        sourcePath: image.dataset.pdfSourcePath ?? '',
        printClass: image.className,
        finalWidth: getComputedStyle(image).width,
        finalHeight: getComputedStyle(image).height,
    })))
    const suspicious = Array.from(root.querySelectorAll<HTMLElement>('*'))
        .filter((element) => {
            const style = getComputedStyle(element)
            return element.offsetHeight > 1_200 || style.contentVisibility === 'auto' ||
                style.transform !== 'none' || style.contain !== 'none'
        })
        .slice(0, 80)
        .map((element, index) => ({
            index,
            tag: element.tagName.toLowerCase(),
            text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
            offsetTop: element.offsetTop,
            offsetHeight: element.offsetHeight,
            ...pickPdfComputedStyle(getComputedStyle(element)),
        }))
    console.table(suspicious)
    console.table(Array.from(root.querySelectorAll<HTMLElement>('svg, img, [class*="icon" i]'))
        .filter((element) => {
            const style = getComputedStyle(element)
            return Number.parseFloat(style.width) > 96 || Number.parseFloat(style.height) > 96 || element.tagName === 'SVG'
        })
        .slice(0, 80)
        .map((element) => {
            const style = getComputedStyle(element)
            return {
                tagName: element.tagName,
                className: element.className?.toString() ?? '',
                outerHTML: element.outerHTML.slice(0, 500),
                width: style.width,
                height: style.height,
                fontSize: style.fontSize,
                viewBox: element instanceof SVGElement ? element.getAttribute('viewBox') : null,
                svgWidth: element instanceof SVGElement ? element.getAttribute('width') : null,
                svgHeight: element instanceof SVGElement ? element.getAttribute('height') : null,
            }
        }))
    console.groupEnd()
    root.classList.remove('deepseek-pdf-diagnosing')
}

function pickPdfComputedStyle(style: CSSStyleDeclaration) {
    return {
        display: style.display,
        visibility: style.visibility,
        position: style.position,
        height: style.height,
        minHeight: style.minHeight,
        maxHeight: style.maxHeight,
        overflow: style.overflow,
        overflowY: style.overflowY,
        transform: style.transform,
        contentVisibility: style.contentVisibility,
        contain: style.contain,
        containIntrinsicSize: style.containIntrinsicSize,
        breakBefore: style.breakBefore,
        breakAfter: style.breakAfter,
        breakInside: style.breakInside,
        pageBreakBefore: style.pageBreakBefore,
        pageBreakAfter: style.pageBreakAfter,
        pageBreakInside: style.pageBreakInside,
    }
}

function installPagePdfStyles(captureSession: PdfCaptureSession) {
    createPagePdfPrintRoot(captureSession)
    const style = document.createElement('style')
    style.id = 'deepseek-pdf-export-style'
    style.textContent = `
    @page { size: A4 portrait; margin: 12mm 11mm 14mm; }
    #deepseek-pdf-print-root { display: none; }
    #deepseek-pdf-print-root.deepseek-pdf-diagnosing {
      display: block !important;
      position: absolute !important;
      visibility: hidden !important;
      left: -100000px !important;
      top: 0 !important;
      width: 794px !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      overflow: visible !important;
      contain: none !important;
    }
    #deepseek-pdf-print-root.deepseek-pdf-diagnosing .print-avatar {
      width: 32px !important;
      height: 32px !important;
      object-fit: cover !important;
    }
    @media print {
      html.deepseek-pdf-export,
      html.deepseek-pdf-export body {
        width: auto !important;
        min-width: 0 !important;
        max-width: none !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        background: #fff !important;
        color: #111 !important;
        print-color-adjust: exact !important;
        -webkit-print-color-adjust: exact !important;
      }
      html.deepseek-pdf-export body { margin: 0 !important; }
      html.deepseek-pdf-export body > :not(#deepseek-pdf-print-root) {
        display: none !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root {
        display: block !important;
        width: 100% !important;
        min-width: 0 !important;
        max-width: none !important;
        height: auto !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible !important;
        position: static !important;
        contain: none !important;
        color: #111 !important;
        background: #fff !important;
        font-size: 11pt !important;
        line-height: 1.6 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root,
      html.deepseek-pdf-export #deepseek-pdf-print-root * {
        box-sizing: border-box !important;
        max-width: 100% !important;
        content-visibility: visible !important;
        overflow-wrap: anywhere !important;
        word-break: break-word !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-document {
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 !important;
        overflow: visible !important;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif !important;
        font-size: 10.5pt !important;
        line-height: 1.65 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-summary,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor {
        display: block !important;
        position: static !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 14px 0 !important;
        overflow: visible !important;
        transform: none !important;
        contain: none !important;
        content-visibility: visible !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-summary {
        padding-top: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor {
        border-bottom: 1px solid #ddd !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-title {
        margin: 0 0 12px !important;
        font-size: 20px !important;
        line-height: 1.4 !important;
        font-weight: 700 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-header,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-header {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        height: auto !important;
        min-height: 0 !important;
        margin: 0 0 8px !important;
        break-inside: avoid-page !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-header {
        break-after: avoid-page !important;
        page-break-after: avoid !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-lead {
        display: block !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        break-inside: avoid-page !important;
        page-break-inside: avoid !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-lead > p {
        margin: 0 0 7px !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-avatar {
        display: block !important;
        width: 32px !important;
        height: 32px !important;
        min-width: 32px !important;
        max-width: 32px !important;
        flex: 0 0 32px !important;
        border-radius: 50% !important;
        object-fit: cover !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-author-info {
        display: block !important;
        align-items: baseline !important;
        min-width: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-author-name {
        font-weight: 600 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-author-badge,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-original-poster {
        display: inline-block !important;
        margin-left: 8px !important;
        color: #2563eb !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-meta {
        display: block !important;
        margin-top: 2px !important;
        color: #6b7280 !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-number::after {
        content: " · ";
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-time:not(:last-child)::after {
        content: " · ";
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-location {
        color: #6b7280 !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-time {
        color: #6b7280 !important;
        font-size: 8.5pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-content,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-content {
        display: block !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        white-space: normal !important;
        overflow-wrap: anywhere !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-content p,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-content p {
        margin: 0 0 0.65em !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-post-content p:last-child,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-floor-content p:last-child {
        margin-bottom: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-content-pre-line {
        white-space: pre-wrap !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-content-image {
        display: block !important;
        max-width: 100% !important;
        width: auto !important;
        height: auto !important;
        margin: 8px 0 !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-replies {
        display: block !important;
        margin: 10px 0 0 40px !important;
        padding: 4px 0 4px 12px !important;
        border-left: 2px solid #e5e7eb !important;
        color: #374151 !important;
        font-size: 9.5pt !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply {
        display: flex !important;
        align-items: flex-start !important;
        gap: 7px !important;
        height: auto !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 5px 0 !important;
        break-before: auto !important;
        break-after: auto !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply.is-short {
        break-inside: avoid-page !important;
        page-break-inside: avoid !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-avatar {
        display: block !important;
        width: 20px !important;
        height: 20px !important;
        min-width: 20px !important;
        max-width: 20px !important;
        flex: 0 0 20px !important;
        border-radius: 50% !important;
        object-fit: cover !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-main {
        min-width: 0 !important;
        flex: 1 1 auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-author {
        display: inline !important;
        margin-right: 6px !important;
        font-weight: 600 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-target {
        display: inline !important;
        margin-right: 4px !important;
        color: #6b7280 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-header {
        display: block !important;
        margin: 0 0 2px !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-meta {
        display: block !important;
        margin: 0 0 3px !important;
        color: #9ca3af !important;
        font-size: 8pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-time,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-location {
        display: inline !important;
        margin-left: 5px !important;
        color: #9ca3af !important;
        font-size: 8pt !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-content,
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-content p {
        display: block !important;
        margin: 0 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .print-reply-images {
        display: block !important;
        margin-top: 4px !important;
        break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-document,
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-section {
        display: block !important;
        position: static !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        margin: 0 !important;
        overflow: visible !important;
        transform: none !important;
        contain: none !important;
        content-visibility: visible !important;
        break-inside: auto !important;
        page-break-inside: auto !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-static-section {
        padding: 0 0 7mm !important;
        border-bottom: 1px solid #e5e7eb;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root > .deepseek-pdf-content {
        margin: 0 !important;
        padding: 0 !important;
      }
    html.deepseek-pdf-export
    #deepseek-pdf-print-root
    :not(pre)
    :not(code)
    :not(.print-content-pre-line) {
      white-space:
        normal !important;
    }
    html.deepseek-pdf-export
    #deepseek-pdf-print-root
    .print-content-pre-line {
      white-space:
        pre-wrap !important;
    }
      html.deepseek-pdf-export #deepseek-pdf-print-root > .deepseek-pdf-content,
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-expand {
        display: block !important;
        position: static !important;
        inset: auto !important;
        transform: none !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        contain: none !important;
        content-visibility: visible !important;
        zoom: 1 !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-flatten,
      html.deepseek-pdf-export #deepseek-pdf-print-root [style*="translateY"],
      html.deepseek-pdf-export #deepseek-pdf-print-root [style*="translate3d"] {
        position: static !important;
        inset: auto !important;
        top: auto !important;
        right: auto !important;
        bottom: auto !important;
        left: auto !important;
        transform: none !important;
        float: none !important;
        zoom: 1 !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        contain: none !important;
        content-visibility: visible !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root nav,
      html.deepseek-pdf-export #deepseek-pdf-print-root aside,
      html.deepseek-pdf-export #deepseek-pdf-print-root form,
      html.deepseek-pdf-export #deepseek-pdf-print-root input,
      html.deepseek-pdf-export #deepseek-pdf-print-root textarea,
      html.deepseek-pdf-export #deepseek-pdf-print-root select,
      html.deepseek-pdf-export #deepseek-pdf-print-root button,
      html.deepseek-pdf-export #deepseek-pdf-print-root video,
      html.deepseek-pdf-export #deepseek-pdf-print-root audio,
      html.deepseek-pdf-export #deepseek-pdf-print-root .deepseek-pdf-remove {
        display: none !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root img,
      html.deepseek-pdf-export #deepseek-pdf-print-root svg,
      html.deepseek-pdf-export #deepseek-pdf-print-root canvas {
        max-width: 100% !important;
        height: auto !important;
        break-inside: avoid;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root p,
      html.deepseek-pdf-export #deepseek-pdf-print-root li,
      html.deepseek-pdf-export #deepseek-pdf-print-root blockquote {
        orphans: 3;
        widows: 3;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root figure,
      html.deepseek-pdf-export #deepseek-pdf-print-root table {
        break-inside: avoid-page;
        max-width: 100% !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root h1,
      html.deepseek-pdf-export #deepseek-pdf-print-root h2,
      html.deepseek-pdf-export #deepseek-pdf-print-root h3 {
        break-after: avoid-page;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root pre,
      html.deepseek-pdf-export #deepseek-pdf-print-root code {
        white-space: pre-wrap !important;
        overflow-wrap: anywhere !important;
      }
      html.deepseek-pdf-export #deepseek-pdf-print-root a {
        color: inherit !important;
        text-decoration: none !important;
      }
    }
  `
    document.getElementById(style.id)?.remove()
    document.head.appendChild(style)
    document.documentElement.classList.add('deepseek-pdf-export')
}

function createPagePdfPrintRoot(captureSession: PdfCaptureSession) {
    document.getElementById('deepseek-pdf-print-root')?.remove()
    const root = document.createElement('div')
    root.id = 'deepseek-pdf-print-root'
    if (captureSession.tieba && captureSession.sections.size > 0) {
        const documentNode = document.createElement('article')
        documentNode.className = 'deepseek-pdf-static-document'
        if (!captureSession.floorLoadingCompleted || !captureSession.endMarkerVisibleBeforeExpansion) {
            const warning = document.createElement('div')
            warning.className = 'print-unexpanded-notice print-floor-loading-warning'
            warning.textContent = `【帖子楼层未加载完整，本次 PDF 最后捕获至第 ${getLastCapturedFloor(captureSession)} 楼】`
            documentNode.appendChild(warning)
            console.warn(`[PDF Export] 楼层加载未完成，当前只保存到第 ${getLastCapturedFloor(captureSession)} 楼。`)
        }
        Array.from(captureSession.sections.values())
            .sort((left, right) => left.order - right.order)
            .forEach((section) => {
                const notice = captureSession.unexpandedReplyNotices.find((item) => item.floorNumber === section.order)
                if (notice) {
                    const element = document.createElement('div')
                    element.className = 'print-unexpanded-notice'
                    const remaining = /展开\s*(\d+)\s*条回复/.exec(notice.label)?.[1]
                    element.textContent = remaining
                        ? `【仍有 ${remaining} 条回复未能展开，本次 PDF 内容可能不完整】`
                        : `【${notice.label} 未能展开，本次 PDF 内容可能不完整】`
                    section.node.appendChild(element)
                }
                documentNode.appendChild(section.node)
            })
        root.appendChild(documentNode)
        document.body.appendChild(root)
        return
    }
    const source = selectPagePdfContentRoot()
    const markedElements = markPagePdfCloneLayout(source)
    const clone = source.cloneNode(true) as HTMLElement
    markedElements.forEach((element) => {
        element.classList.remove('deepseek-pdf-expand', 'deepseek-pdf-flatten')
    })

    clone.classList.add('deepseek-pdf-content')
    prunePagePdfClone(clone)
    root.appendChild(clone)
    document.body.appendChild(root)
}

function selectPagePdfContentRoot() {
    const candidates = new Set<HTMLElement>()
    document.querySelectorAll<HTMLElement>(
        'main, [role="main"], article, [class*="thread" i], [class*="post-list" i], [class*="content" i], [class*="main" i], [id*="content" i], [id*="main" i]',
    ).forEach((element) => candidates.add(element))
    getKnownPdfScrollContainers(true).forEach((element) => candidates.add(element))

    let best: HTMLElement | null = null
    let bestScore = Number.NEGATIVE_INFINITY
    for (const element of Array.from(candidates).slice(0, 1_200)) {
        const textLength = (element.textContent ?? '').replace(/\s+/g, '').length
        if (textLength < 180) continue
        const rect = element.getBoundingClientRect()
        if (rect.width < 280) continue
        const widthRatio = rect.width / Math.max(1, window.innerWidth)
        if (widthRatio < 0.32 && !element.matches('main, [role="main"]')) continue
        const centerDistance = Math.abs(rect.left + rect.width / 2 - window.innerWidth / 2) / window.innerWidth
        const semanticBonus = element.matches('main, [role="main"]') ? 45_000 : 0
        const columnBonus = widthRatio >= 0.34 && widthRatio <= 0.82 ? 28_000 : 0
        const oversizedPenalty = widthRatio > 0.94 ? 24_000 : 0
        const score =
            Math.min(textLength, 120_000) +
            Math.min(element.scrollHeight, 80_000) * 0.12 +
            semanticBonus +
            columnBonus -
            oversizedPenalty -
            centerDistance * 22_000
        if (score <= bestScore) continue
        best = element
        bestScore = score
    }
    return best ?? document.querySelector<HTMLElement>('main, [role="main"]') ?? document.body
}

function markPagePdfCloneLayout(source: HTMLElement) {
    const marked: HTMLElement[] = []
    const sourceWidth = Math.max(1, source.getBoundingClientRect().width)
    const elements = [source, ...Array.from(source.querySelectorAll<HTMLElement>('*')).slice(0, 6_000)]
    for (const element of elements) {
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        const oversized =
            element.scrollHeight > element.clientHeight + 80 ||
            rect.height > Math.max(window.innerHeight * 1.5, 1_400)
        if (oversized) {
            element.classList.add('deepseek-pdf-expand')
            marked.push(element)
        }
        const translated = style.transform !== 'none'
        const positioned = style.position === 'absolute' || style.position === 'fixed'
        if (
            (translated && (style.position !== 'static' || rect.width >= sourceWidth * 0.42)) ||
            (positioned && rect.width >= sourceWidth * 0.42)
        ) {
            element.classList.add('deepseek-pdf-flatten')
            if (!marked.includes(element)) marked.push(element)
        }
    }
    return marked
}

function prunePagePdfClone(clone: HTMLElement) {
    clone.querySelectorAll<HTMLElement>(
        [
            'script', 'style', 'template', 'noscript',
            'nav', 'aside', 'form', 'dialog',
            '[role="banner"]', '[role="navigation"]', '[role="complementary"]',
            '[aria-label*="Advertisement" i]', '[data-testid*="advert" i]', '[data-testid*="ad-" i]',
            '[class*="sidebar" i]', '[class*="side-bar" i]', '[class*="left-nav" i]', '[class*="right-panel" i]',
            'shreddit-ad-post',
        ].join(','),
    ).forEach((element) => element.remove())
    clone.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        image.loading = 'eager'
        image.removeAttribute('srcset')
    })
    clone.querySelectorAll<HTMLElement>('[hidden], [aria-hidden="true"]').forEach((element) =>
        element.classList.add('deepseek-pdf-remove'),
    )
}

function findPdfScrollContainers() {
    const result: HTMLElement[] = []
    const elements = Array.from(document.body?.querySelectorAll<HTMLElement>('*') ?? []).slice(0, 5_000)
    for (const element of elements) {
        if (element.scrollHeight <= element.clientHeight + 80) continue
        const overflowY = getComputedStyle(element).overflowY
        if (overflowY !== 'auto' && overflowY !== 'scroll') continue
        result.push(element)
    }
    return result
        .sort((left, right) => right.scrollHeight - left.scrollHeight)
        .slice(0, 12)
}

function capturePdfScrollPositions(): PdfScrollPosition[] {
    return getKnownPdfScrollContainers().map((element) => ({
        element,
        scrollTop: element.scrollTop,
        scrollLeft: element.scrollLeft,
    }))
}

function restorePdfScrollPositions(positions: PdfScrollPosition[]) {
    for (const position of positions) {
        if (!position.element.isConnected) continue
        position.element.scrollTop = position.scrollTop
        position.element.scrollLeft = position.scrollLeft
    }
}

function getKnownPdfScrollContainers(refresh = false) {
    if (refresh || pdfKnownScrollContainers.length === 0) {
        pdfKnownScrollContainers = findPdfScrollContainers()
    } else {
        pdfKnownScrollContainers = pdfKnownScrollContainers.filter((element) => element.isConnected)
    }
    return pdfKnownScrollContainers
}

function cleanupPagePdfExport() {
    if (pdfCleanupTimer !== null) {
        window.clearTimeout(pdfCleanupTimer)
        pdfCleanupTimer = null
    }
    document.getElementById('deepseek-pdf-print-root')?.remove()
    document.getElementById('deepseek-pdf-export-style')?.remove()
    document.documentElement.classList.remove('deepseek-pdf-export')
    document.querySelectorAll('.deepseek-pdf-hide').forEach((element) =>
        element.classList.remove('deepseek-pdf-hide'),
    )
    document.querySelectorAll('.deepseek-pdf-scroll-container').forEach((element) =>
        element.classList.remove('deepseek-pdf-scroll-container'),
    )
    document.querySelectorAll('.deepseek-pdf-open-container').forEach((element) =>
        element.classList.remove('deepseek-pdf-open-container'),
    )
    document.querySelectorAll('.deepseek-pdf-expand, .deepseek-pdf-flatten').forEach((element) =>
        element.classList.remove('deepseek-pdf-expand', 'deepseek-pdf-flatten'),
    )
    document.querySelectorAll<HTMLElement>('[data-deepseek-pdf-expanded]').forEach((element) =>
        delete element.dataset.deepseekPdfExpanded,
    )
    pdfKnownScrollContainers = []
}

function getPdfDocumentHeight() {
    const containerHeights = getKnownPdfScrollContainers().map((element) => element.scrollHeight)
    return Math.max(
        document.documentElement.scrollHeight,
        document.body?.scrollHeight ?? 0,
        ...containerHeights,
    )
}

async function waitForPrintableImages(timeoutMs: number) {
    const pending = Array.from(document.images)
        .filter((image) => !image.complete)
        .slice(0, 80)
        .map(
            (image) => new Promise<void>((resolve) => {
                image.addEventListener('load', () => resolve(), {once: true})
                image.addEventListener('error', () => resolve(), {once: true})
            }),
        )
    if (pending.length === 0) return
    await Promise.race([
        Promise.all(pending),
        waitForPdfDelay(timeoutMs),
    ])
}

function waitForPdfDelay(milliseconds: number) {
    return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds))
}

function renderText(original: string, translated: string, displayMode: DisplayMode) {
    const leading = original.match(/^\s*/)?.[0] ?? ''
    const trailing = original.match(/\s*$/)?.[0] ?? ''
    const source = original.trim()
    const target = translated.trim()

    if (displayMode === 'original') return original
    if (displayMode === 'bilingual') return `${leading}${source} ｜ ${target}${trailing}`
    return `${leading}${target}${trailing}`
}

function applyDisplayModeToPage(displayMode: DisplayMode) {
    let changed = 0
    for (const [node, translated] of translatedTexts) {
        const original = originalTexts.get(node)
        if (!original || !node.isConnected) continue
        node.nodeValue = renderText(original, translated, displayMode)
        changed += 1
    }
    return changed
}

function normalizeDisplayMode(value: unknown): DisplayMode {
    if (value === 'bilingual' || value === 'original' || value === 'translated') return value
    return 'translated'
}

function normalizeYoutubeLiveMode(value: unknown): YoutubeLiveMode {
    return value === 'sync-priority' ? 'sync-priority' : 'low-latency'
}

function hasConfiguredTranslationProvider(strategy: string, deepSeekKey: string, microsoftKey: string) {
    if (strategy === 'deepseek') return Boolean(deepSeekKey)
    if (strategy === 'microsoft') return Boolean(microsoftKey)
    return Boolean(deepSeekKey || microsoftKey)
}

function restorePage() {
    let restored = 0
    for (const [node, original] of originalTexts) {
        if (!node.isConnected) continue
        node.nodeValue = original
        restored += 1
    }
    originalTexts.clear()
    translatedTexts.clear()
    skippedPageNodes = new WeakMap<Text, string>()
    resetPageQualityRefinement()
    return restored
}

export {}
