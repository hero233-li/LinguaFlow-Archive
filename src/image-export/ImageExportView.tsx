import { useEffect, useMemo, useRef, useState } from 'react'
import {ensureContentScript} from '../extension/ensure-content-script'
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
import {loadPhotoImportHistory} from '../photo-import/history'
import {PhotoImportError, retryPhotoImport, startPhotoImport} from '../photo-import/import-session'
import {getPhotoHelperStatus, uninstallPhotoHelper} from '../photo-import/native-client'
import {resolvePhotoSite} from '../photo-import/site-album'
import type {PhotoImportHistoryJob} from '../photo-import/types'

type ExportStatus = 'scanning' | 'ready' | 'exporting' | 'success' | 'error'

function ImageExportView() {
    const tabId = useMemo(() => Number(new URLSearchParams(location.search).get('tabId')), [])
    const [status, setStatus] = useState<ExportStatus>('scanning')
    const [message, setMessage] = useState('正在逐屏扫描页面图片…')
    const [scanResult, setScanResult] = useState<ImageScanResponse | null>(null)
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
    const [progress, setProgress] = useState({completed: 0, total: 0})
    const [failures, setFailures] = useState<Array<{id: string; reason: string}>>([])
    const [helperStatus, setHelperStatus] = useState<'checking' | 'connected' | 'missing'>('checking')
    const [helperVersion, setHelperVersion] = useState('')
    const [photoHistory, setPhotoHistory] = useState<PhotoImportHistoryJob[]>([])
    const exportController = useRef<AbortController | null>(null)
    const activeScanSessionId = useRef<string | null>(null)

    useEffect(() => {
        const listener = (event: {type?: string} & Partial<ImageScanProgress>) => {
            if (event.type !== 'IMAGE_EXPORT_SCAN_PROGRESS') return
            if (!event.scanSessionId || event.scanSessionId !== activeScanSessionId.current) return
            setMessage(`正在扫描第 ${event.step ?? 0} 屏，已发现 ${event.discoveredCount ?? 0} 张正文图片…`)
        }
        chrome.runtime.onMessage.addListener(listener)
        // The zero-delay task is cancelled by React's development StrictMode probe,
        // so only the stable effect mount starts a real scan.
        const initialScanTimer = window.setTimeout(() => void startScan(), 0)
        return () => {
            window.clearTimeout(initialScanTimer)
            chrome.runtime.onMessage.removeListener(listener)
            exportController.current?.abort()
            const scanSessionId = activeScanSessionId.current
            if (Number.isInteger(tabId) && scanSessionId) {
                void chrome.tabs.sendMessage(tabId, {type: 'CANCEL_IMAGE_SCAN', scanSessionId}).catch(() => undefined)
            }
        }
    }, [tabId])

    useEffect(() => {
        if (status !== 'scanning' && status !== 'exporting') return
        const confirmClose = (event: BeforeUnloadEvent) => {
            event.preventDefault()
            event.returnValue = ''
        }
        window.addEventListener('beforeunload', confirmClose)
        return () => window.removeEventListener('beforeunload', confirmClose)
    }, [status])

    useEffect(() => {
        void refreshHelperStatus()
        void loadPhotoImportHistory().then(setPhotoHistory)
    }, [])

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
        setScanResult(null)
        setSelectedIds(new Set())
        const scanSessionId = createScanSessionId()
        activeScanSessionId.current = scanSessionId
        console.info('[Image Export] view scan start', {tabId, scanSessionId})
        try {
            await ensureContentScript(tabId)
            const response = await chrome.tabs.sendMessage(tabId, {
                type: 'SCAN_PAGE_IMAGES',
                scanSessionId,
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
        } finally {
            if (activeScanSessionId.current === scanSessionId) activeScanSessionId.current = null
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

    async function importSelectedToPhotos() {
        if (!scanResult || selectedCandidates.length === 0) return
        const controller = new AbortController()
        exportController.current = controller
        setStatus('exporting')
        setProgress({completed: 0, total: selectedCandidates.length})
        setFailures([])
        try {
            const {response, history} = await startPhotoImport(selectedCandidates, {
                pageTitle: scanResult.pageTitle,
                pageUrl: scanResult.pageUrl,
                signal: controller.signal,
                onProgress: updateProgress,
            })
            setPhotoHistory(history)
            setHelperStatus('connected')
            setStatus('success')
            setMessage(
                `Mac 相册导入完成：${response.importedCount + response.duplicateCount}/${response.results.length} 成功`
                + (response.duplicateCount ? `，跳过 ${response.duplicateCount} 张重复图片` : ''),
            )
        } catch (error) {
            setStatus('error')
            if (error instanceof PhotoImportError && error.job) {
                setPhotoHistory(await loadPhotoImportHistory())
                setFailures(error.job.results.filter(({status: value}) => value === 'failed').map(({id, error: reason}) => ({id, reason: reason ?? '导入失败'})))
            }
            setMessage(toErrorMessage(error, 'Mac 相册导入失败'))
            if (/尚未安装|无法连接 Mac Helper/.test(toErrorMessage(error, ''))) setHelperStatus('missing')
        } finally {
            controller.abort()
            exportController.current = null
        }
    }

    async function retryLatestFailures(job: PhotoImportHistoryJob) {
        setStatus('exporting')
        setMessage(`正在重试 ${job.failedCount} 张失败图片…`)
        try {
            const result = await retryPhotoImport(job)
            setPhotoHistory(result.history)
            setStatus('success')
            setMessage(`重试完成：${result.job.totalCount - result.job.failedCount}/${result.job.totalCount} 成功`)
            setFailures([])
        } catch (error) {
            if (error instanceof PhotoImportError && error.job) setPhotoHistory(await loadPhotoImportHistory())
            setStatus('error')
            setMessage(toErrorMessage(error, '重试失败'))
        }
    }

    async function refreshHelperStatus() {
        setHelperStatus('checking')
        try {
            const response = await getPhotoHelperStatus()
            setHelperStatus(response.ok ? 'connected' : 'missing')
            setHelperVersion(response.helperVersion || '')
        } catch {
            setHelperStatus('missing')
            setHelperVersion('')
        }
    }

    async function uninstallHelper() {
        try {
            await uninstallPhotoHelper()
        } finally {
            setHelperStatus('missing')
            setHelperVersion('')
        }
    }

    function openHelperGuide() {
        void chrome.tabs.create({url: chrome.runtime.getURL('helper-install.html')})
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

            <section className={`helper-panel helper-${helperStatus}`}>
                <div>
                    <strong>Mac 相册 Helper</strong>
                    <span>
                        {helperStatus === 'checking' && '正在检查…'}
                        {helperStatus === 'connected' && `已连接${helperVersion ? ` · v${helperVersion}` : ''}`}
                        {helperStatus === 'missing' && '未安装或未连接'}
                    </span>
                </div>
                <button type="button" onClick={() => void refreshHelperStatus()}>检查</button>
                {helperStatus === 'connected'
                    ? <button type="button" onClick={() => void uninstallHelper()}>卸载 Helper</button>
                    : <button type="button" onClick={openHelperGuide}>安装 Helper</button>}
            </section>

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
                                    <span>
                                        {candidate.originalWidth && candidate.originalHeight
                                            ? `${candidate.originalWidth} × ${candidate.originalHeight}`
                                            : `页面预览 ${candidate.naturalWidth || candidate.renderedWidth || '?'} × ${candidate.naturalHeight || candidate.renderedHeight || '?'}`}
                                    </span>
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

            {photoHistory.length > 0 && (
                <section className="photo-history">
                    <div className="photo-history-title"><strong>Mac 相册导入历史</strong><span>最近 {photoHistory.length} 次</span></div>
                    {photoHistory.slice(0, 5).map((job) => (
                        <article key={job.requestId}>
                            <div>
                                <strong>{job.siteAlbumName} · {job.pageTitle || '网页图片'}</strong>
                                <span>{new Date(job.updatedAt).toLocaleString()} · 成功 {job.importedCount + job.duplicateCount}/{job.totalCount} · 重复 {job.duplicateCount}</span>
                            </div>
                            {job.failedCount > 0 && <button type="button" disabled={status === 'exporting'} onClick={() => void retryLatestFailures(job)}>重试 {job.failedCount} 张</button>}
                        </article>
                    ))}
                </section>
            )}

            <footer className="export-footer">
                <span>{scanResult ? `相册：LinguaFlow Archive · ${resolvePhotoSite(scanResult.pageUrl).albumName}` : 'ZIP 与 Mac 相册都只使用经过校验的原图'}</span>
                {status === 'exporting' ? (
                    <button type="button" className="cancel-button" onClick={() => exportController.current?.abort()}>取消导出</button>
                ) : (
                    <div className="export-actions">
                        <button type="button" className="photo-button" disabled={selectedIds.size === 0 || (status !== 'ready' && status !== 'success')} onClick={() => void importSelectedToPhotos()}>
                            存入 Mac 相册（{selectedIds.size} 张）
                        </button>
                        <button type="button" className="export-button" disabled={selectedIds.size === 0 || (status !== 'ready' && status !== 'success')} onClick={() => void exportSelected()}>
                            导出 {selectedIds.size} 张 ZIP
                        </button>
                    </div>
                )}
            </footer>
        </main>
    )
}

function toErrorMessage(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback
}

function createScanSessionId() {
    return globalThis.crypto?.randomUUID?.() ?? `scan-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export default ImageExportView
