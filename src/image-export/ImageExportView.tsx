import { useEffect, useMemo, useRef, useState } from 'react'
import {
    createImageZip,
    ImageExportError,
    requestImageHostPermissions,
    saveImageZip,
} from './exporter'
import type {
    ImageExportProgress,
    ImageScanErrorResponse,
    ImageScanProgress,
    ImageScanResponse,
    PageImageCandidate,
} from './types'

type ExportStatus = 'scanning' | 'ready' | 'exporting' | 'success' | 'error'

function ImageExportView() {
    const tabId = useMemo(() => Number(new URLSearchParams(location.search).get('tabId')), [])
    const [status, setStatus] = useState<ExportStatus>('scanning')
    const [message, setMessage] = useState('正在逐屏扫描页面图片…')
    const [scanResult, setScanResult] = useState<ImageScanResponse | null>(null)
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
    const [progress, setProgress] = useState({completed: 0, total: 0})
    const [failures, setFailures] = useState<Array<{id: string; reason: string}>>([])
    const exportController = useRef<AbortController | null>(null)

    useEffect(() => {
        const listener = (event: {type?: string} & Partial<ImageScanProgress>) => {
            if (event.type !== 'IMAGE_EXPORT_SCAN_PROGRESS') return
            setMessage(`正在扫描第 ${event.step ?? 0} 屏，已发现 ${event.discoveredCount ?? 0} 张正文图片…`)
        }
        chrome.runtime.onMessage.addListener(listener)
        void startScan()
        return () => {
            chrome.runtime.onMessage.removeListener(listener)
            exportController.current?.abort()
            if (Number.isInteger(tabId)) {
                void chrome.tabs.sendMessage(tabId, {type: 'CANCEL_IMAGE_SCAN'}).catch(() => undefined)
            }
        }
    }, [tabId])

    const candidates = scanResult?.candidates ?? []
    const selectedCandidates = candidates.filter((candidate) => selectedIds.has(candidate.id))

    async function startScan() {
        if (!Number.isInteger(tabId) || tabId <= 0) {
            setStatus('error')
            setMessage('缺少有效的原页面标签页')
            return
        }
        setStatus('scanning')
        setMessage('正在逐屏扫描页面图片…')
        setFailures([])
        console.info('[Image Export] view scan start', {tabId})
        try {
            await ensureContentScript(tabId)
            const response = await chrome.tabs.sendMessage(tabId, {
                type: 'SCAN_PAGE_IMAGES',
                options: {timeoutMs: 30_000},
            }) as ImageScanResponse | ImageScanErrorResponse
            if (!response.ok) throw new Error(response.error)
            setScanResult(response)
            setSelectedIds(new Set(response.candidates.filter((item) => item.selectedByDefault).map((item) => item.id)))
            setStatus('ready')
            setMessage(
                response.completedFully
                    ? `扫描完成，发现 ${response.candidates.length} 张正文原图`
                    : `扫描达到时间上限，已发现 ${response.candidates.length} 张图片；页面可能尚未完全加载`,
            )
            console.info('[Image Export] view scan received', {
                candidateCount: response.candidates.length,
                completedFully: response.completedFully,
                scannedImageElements: response.scannedImageElements,
                filteredImageElements: response.filteredImageElements,
            })
        } catch (error) {
            setStatus('error')
            setMessage(toErrorMessage(error, '扫描页面图片失败'))
        }
    }

    async function exportSelected() {
        if (!scanResult || selectedCandidates.length === 0) return
        const controller = new AbortController()
        exportController.current = controller
        setStatus('exporting')
        setProgress({completed: 0, total: selectedCandidates.length})
        setFailures([])
        try {
            updateProgress({phase: 'permission', completed: 0, total: selectedCandidates.length, message: '正在申请原图域名权限…'})
            await requestImageHostPermissions(selectedCandidates)
            const result = await createImageZip(selectedCandidates, {
                pageTitle: scanResult.pageTitle,
                pageUrl: scanResult.pageUrl,
                signal: controller.signal,
                onProgress: updateProgress,
            })
            updateProgress({phase: 'saving', completed: result.zippedImageCount, total: result.zippedImageCount, message: '正在保存 ZIP…'})
            saveImageZip(result.zipBlob, result.zipFileName)
            setStatus('success')
            setMessage(`导出完成：已选、下载和 ZIP 均为 ${result.zippedImageCount} 张原图`)
        } catch (error) {
            setStatus('error')
            if (error instanceof ImageExportError) {
                setFailures(error.failures.map(({id, reason}) => ({id, reason})))
            }
            setMessage(toErrorMessage(error, '图片导出失败'))
        } finally {
            controller.abort()
            exportController.current = null
        }
    }

    function updateProgress(value: ImageExportProgress) {
        setProgress({completed: value.completed, total: value.total})
        setMessage(value.message)
    }

    function toggleCandidate(candidate: PageImageCandidate) {
        setSelectedIds((current) => {
            const next = new Set(current)
            if (next.has(candidate.id)) next.delete(candidate.id)
            else next.add(candidate.id)
            return next
        })
    }

    const progressPercentage = progress.total ? Math.round((progress.completed / progress.total) * 100) : 0

    return (
        <main className="image-export-shell">
            <header className="image-export-header">
                <div>
                    <span className="eyebrow">译流归档 · 原图导出</span>
                    <h1>{scanResult?.pageTitle || '扫描当前页面图片'}</h1>
                    <p>{scanResult?.pageUrl || '只保留正文图片，排除头像、表情和页面图标'}</p>
                </div>
                <button type="button" className="quiet-button" disabled={status === 'exporting' || status === 'scanning'} onClick={() => void startScan()}>
                    重新扫描
                </button>
            </header>

            <section className={`export-status status-${status}`} aria-live="polite">
                <span className="status-indicator" />
                <span>{message}</span>
                {(status === 'scanning' || status === 'exporting') && <span className="status-spinner" />}
                {status === 'exporting' && progress.total > 0 && (
                    <div className="export-progress"><div style={{width: `${progressPercentage}%`}} /></div>
                )}
            </section>

            <section className="selection-toolbar">
                <div>
                    <strong>{candidates.length}</strong> 张已发现
                    <span>已选 {selectedIds.size} 张</span>
                </div>
                <button type="button" disabled={status === 'exporting' || candidates.length === 0} onClick={() => setSelectedIds(new Set(candidates.map(({id}) => id)))}>全选</button>
                <button type="button" disabled={status === 'exporting' || selectedIds.size === 0} onClick={() => setSelectedIds(new Set())}>取消全选</button>
            </section>

            {candidates.length > 0 ? (
                <section className="image-grid" aria-label="可导出的页面图片">
                    {candidates.map((candidate) => {
                        const selected = selectedIds.has(candidate.id)
                        return (
                            <button
                                type="button"
                                key={candidate.id}
                                className={`image-card ${selected ? 'selected' : ''}`}
                                aria-pressed={selected}
                                disabled={status === 'exporting'}
                                onClick={() => toggleCandidate(candidate)}
                            >
                                <span className="image-preview"><img src={candidate.previewUrl || candidate.originalUrl} alt={candidate.alt} loading="lazy" /></span>
                                <span className="image-card-meta">
                                    <strong>{candidate.floorNumber ? `第 ${candidate.floorNumber} 楼` : '正文图片'}</strong>
                                    <span>{candidate.naturalWidth || candidate.renderedWidth || '?'} × {candidate.naturalHeight || candidate.renderedHeight || '?'}</span>
                                    <small title={candidate.originalUrl}>原图已识别</small>
                                </span>
                                <span className="selection-check">{selected ? '✓' : ''}</span>
                            </button>
                        )
                    })}
                </section>
            ) : status !== 'scanning' && (
                <section className="empty-state">当前页面没有发现可导出的正文图片。</section>
            )}

            {failures.length > 0 && (
                <section className="failure-list">
                    <strong>以下图片未能下载，因此没有生成 ZIP：</strong>
                    {failures.map((failure) => <p key={failure.id}>{failure.id}：{failure.reason}</p>)}
                </section>
            )}

            <footer className="export-footer">
                <span>ZIP 只包含原图；任一图片失败时不会生成不完整文件。</span>
                {status === 'exporting' ? (
                    <button type="button" className="cancel-button" onClick={() => exportController.current?.abort()}>取消导出</button>
                ) : (
                    <button type="button" className="export-button" disabled={selectedIds.size === 0 || status === 'scanning'} onClick={() => void exportSelected()}>
                        导出 {selectedIds.size} 张原图 ZIP
                    </button>
                )}
            </footer>
        </main>
    )
}

async function ensureContentScript(tabId: number) {
    try {
        await chrome.tabs.sendMessage(tabId, {type: 'PING'})
        console.info('[Image Export] content connection ready', {tabId, injected: false})
        return
    } catch {
        console.info('[Image Export] content connection missing; injecting script', {tabId})
    }

    try {
        await chrome.scripting.executeScript({target: {tabId}, files: ['assets/content.js']})
    } catch (error) {
        console.error('[Image Export] content script injection failed', {tabId, error})
        throw new Error(toContentConnectionError(error))
    }

    try {
        await chrome.tabs.sendMessage(tabId, {type: 'PING'})
        console.info('[Image Export] content connection ready', {tabId, injected: true})
    } catch (error) {
        console.error('[Image Export] content script did not respond after injection', {tabId, error})
        throw new Error('页面连接失败。请刷新原网页后重试；如果刚更新过插件，请先在扩展管理页重新加载插件。')
    }
}

function toContentConnectionError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Cannot access|extensions gallery|chrome:\/\/|edge:\/\/|about:/i.test(message)) {
        return '当前页面受浏览器保护，无法扫描图片。请在普通 http/https 网页中使用。'
    }
    return '无法向原网页注入图片扫描脚本。请刷新原网页后重试；如果刚更新过插件，请先在扩展管理页重新加载插件。'
}

function toErrorMessage(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback
}

export default ImageExportView
