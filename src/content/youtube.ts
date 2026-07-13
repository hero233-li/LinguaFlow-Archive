import type {
    BatchResponse,
    DisplayMode,
    PageNode,
    UsageBreakdown,
    YoutubeCaptionChunk,
    YoutubeCaptionTrack,
    YoutubeDisplayChunk,
    YoutubeLiveMode,
    YoutubePlaybackKind,
    YoutubePlayerResponse,
    YoutubeStreamPending,
    YoutubeTimedCue,
} from './types'
import {
    addUsage,
    createProgressiveBatches,
    emptyUsage,
    filterTargetLanguageNodes,
    hasActivePageTranslation,
    hasConfiguredTranslationProvider,
    isAlreadyTargetLanguage,
    isPageTranslating,
    isSameLanguage,
    isTranslatableText,
    normalizeDisplayMode,
    originalTexts,
    prioritizeVisibleNodes,
    renderText,
    saveLastTranslationUsage,
    shouldSkipElement,
    skippedPageNodes,
    translatedTexts,
} from './page'
import { waitForNextPaint } from './dom'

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

export async function autoStartYoutubeIfEnabled() {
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

export async function startYoutubeSubtitleTranslator(settings: {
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

export function stopYoutubeSubtitleTranslator() {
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
    if (!youtubeActive || hasActivePageTranslation() || isPageTranslating()) return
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
    if (!youtubeActive || hasActivePageTranslation() || isPageTranslating() || youtubeCommentsTranslating) return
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

export function normalizeYoutubeLiveMode(value: unknown): YoutubeLiveMode {
    return value === 'sync-priority' ? 'sync-priority' : 'low-latency'
}

export function isYoutubeActive() {
    return youtubeActive
}

export function changeYoutubeDisplayMode(displayMode: DisplayMode) {
    youtubeDisplayMode = displayMode
    updateYoutubeSubtitleDisplay()
    if (youtubeActive) {
        resetYoutubeCaptionPipeline(false)
        void initializeYoutubeSource()
    }
}
