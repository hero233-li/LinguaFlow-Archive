import { preparePagePdfExport } from './pdf/index'
import { scanPageImages } from './image-export/scanner'
import {
    autoTranslateIfEnabled,
    changePageDisplayMode,
    isPageTranslating,
    normalizeDisplayMode,
    restorePage,
    setPageTranslating,
    startPageDynamicTranslation,
    translatePage,
} from './content/page'
import {
    autoStartYoutubeIfEnabled,
    changeYoutubeDisplayMode,
    isYoutubeActive,
    normalizeYoutubeLiveMode,
    startYoutubeSubtitleTranslator,
    stopYoutubeSubtitleTranslator,
} from './content/youtube'

declare global {
    interface Window {
        __deepSeekTranslatorLoaded?: boolean
    }
}

let pdfExporting = false
let imageScanning = false
let imageScanController: AbortController | null = null
let activeImageScanSessionId: string | null = null

if (!window.__deepSeekTranslatorLoaded) {
    window.__deepSeekTranslatorLoaded = true
    installMessageHandler()
    window.setTimeout(() => void autoTranslateIfEnabled(), 350)
    window.setTimeout(() => void autoStartYoutubeIfEnabled(), 450)
}

function installMessageHandler() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message.type === 'PING') {
            sendResponse({ok: true, translating: isPageTranslating()})
            return false
        }

        if (message.type === 'START_TRANSLATION') {
            if (isPageTranslating()) {
                sendResponse({ok: false, error: '页面正在翻译中'})
                return false
            }
            setPageTranslating(true)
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
                setPageTranslating(false)
            })
            return true
        }

        if (message.type === 'CHANGE_DISPLAY_MODE') {
            const displayMode = normalizeDisplayMode(message.displayMode)
            const changed = changePageDisplayMode(displayMode)
            changeYoutubeDisplayMode(displayMode)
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
            sendResponse({ok: true, active: isYoutubeActive()})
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

        if (message.type === 'SCAN_PAGE_IMAGES') {
            if (imageScanning) {
                sendResponse({ok: false, error: '页面图片正在扫描中'})
                return false
            }
            imageScanning = true
            const scanController = new AbortController()
            imageScanController = scanController
            const scanSessionId = String(message.scanSessionId || `legacy-${Date.now()}`)
            activeImageScanSessionId = scanSessionId
            const timeoutMs = Math.min(30_000, Math.max(5_000, Number(message.options?.timeoutMs) || 30_000))
            const startedAt = Date.now()
            console.info('[Image Export] content scan request', {timeoutMs, pageUrl: location.href, scanSessionId})
            void scanPageImages({
                signal: scanController.signal,
                deadline: startedAt + timeoutMs,
                onProgress: (progress) => {
                    void chrome.runtime.sendMessage({
                        type: 'IMAGE_EXPORT_SCAN_PROGRESS',
                        scanSessionId,
                        ...progress,
                    }).catch(() => undefined)
                },
            }).then(
                (result) => sendResponse({ok: true, ...result}),
                (error: unknown) => {
                    console.error('[Image Export] content scan failed', error)
                    sendResponse({
                        ok: false,
                        error: error instanceof Error ? error.message : '页面图片扫描失败',
                    })
                },
            ).finally(() => {
                if (imageScanController === scanController) {
                    imageScanning = false
                    imageScanController = null
                    activeImageScanSessionId = null
                }
            })
            return true
        }

        if (message.type === 'CANCEL_IMAGE_SCAN') {
            const requestedSessionId = typeof message.scanSessionId === 'string' ? message.scanSessionId : null
            const matchesActiveSession = !requestedSessionId || requestedSessionId === activeImageScanSessionId
            console.info('[Image Export] content scan cancellation requested', {
                requestedSessionId,
                activeImageScanSessionId,
                matchesActiveSession,
            })
            if (matchesActiveSession) imageScanController?.abort()
            sendResponse({ok: true, cancelled: Boolean(imageScanController && matchesActiveSession)})
            return false
        }

        return false
    })
}

export {}
