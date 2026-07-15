import { createImageZip, requestImageHostPermissions } from '../image-export/exporter.ts'
import type { ImageExportProgress, PageImageCandidate } from '../image-export/types.ts'
import { loadPhotoImportHistory, savePhotoImportJob } from './history.ts'
import { getPhotoHelperStatus, importPhotosWithHelper } from './native-client.ts'
import { eraseDownloadHistory, stageImageExportForPhotos } from './stage-downloads.ts'
import { resolvePhotoSite } from './site-album.ts'
import type {
    NativePhotoItem,
    PhotoImportHistoryJob,
    PhotoImportRequest,
    PhotoImportResponse,
} from './types.ts'

type StartPhotoImportOptions = {
    pageTitle: string
    pageUrl: string
    signal: AbortSignal
    onProgress?: (value: ImageExportProgress) => void
}

export class PhotoImportError extends Error {
    constructor(message: string, readonly job?: PhotoImportHistoryJob) {
        super(message)
        this.name = 'PhotoImportError'
    }
}

export async function startPhotoImport(
    selectedCandidates: PageImageCandidate[],
    options: StartPhotoImportOptions,
) {
    await getPhotoHelperStatus()
    await requestImageHostPermissions(selectedCandidates)
    const requestId = createPhotoRequestId()
    options.onProgress?.({
        phase: 'downloading',
        completed: 0,
        total: selectedCandidates.length,
        message: '正在下载并校验原图…',
    })
    const exported = await createImageZip(selectedCandidates, options)
    options.onProgress?.({
        phase: 'saving',
        completed: exported.zippedImageCount,
        total: exported.zippedImageCount,
        message: '正在取得图片本地路径…',
    })
    const staged = await stageImageExportForPhotos(exported, selectedCandidates, requestId)
    const site = resolvePhotoSite(options.pageUrl)
    const request: PhotoImportRequest = {
        type: 'importPhotos',
        requestId,
        siteKind: site.siteKind,
        siteAlbumName: site.albumName,
        masterAlbumName: 'LinguaFlow Archive',
        items: staged.map(({downloadId: _downloadId, ...item}) => item),
    }
    options.onProgress?.({
        phase: 'saving',
        completed: 0,
        total: staged.length,
        message: `正在导入“LinguaFlow Archive · ${site.albumName}”…`,
    })

    let response: PhotoImportResponse
    try {
        response = await importPhotosWithHelper(request)
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Helper 导入失败'
        const failedResponse = createFailedResponse(request, message)
        const job = await persistJob(options, request, failedResponse)
        throw new PhotoImportError(message, job)
    }

    const job = await persistJob(options, request, response)
    const successfulIds = new Set(response.results.filter(({status}) => status !== 'failed').map(({id}) => id))
    await eraseDownloadHistory(staged.filter(({id}) => successfulIds.has(id)).map(({downloadId}) => downloadId))
    if (!response.ok || response.failedCount > 0) {
        throw new PhotoImportError(`${response.importedCount + response.duplicateCount}/${request.items.length} 张处理成功`, job)
    }
    return {response, job, history: await loadPhotoImportHistory()}
}

export async function retryPhotoImport(job: PhotoImportHistoryJob) {
    await getPhotoHelperStatus()
    const failedItems = job.results.filter(({status}) => status === 'failed')
    if (failedItems.length === 0) throw new Error('没有可以重试的失败图片')
    const request: PhotoImportRequest = {
        type: 'importPhotos',
        requestId: `${job.requestId}-retry-${Date.now()}`,
        siteKind: resolvePhotoSite(job.pageUrl).siteKind,
        siteAlbumName: job.siteAlbumName,
        masterAlbumName: 'LinguaFlow Archive',
        items: failedItems.map(toNativeItem),
    }
    const response = await importPhotosWithHelper(request)
    const retriedById = new Map(response.results.map((item) => [item.id, item]))
    const mergedResults = job.results.map((item) => retriedById.get(item.id) ?? item)
    const updated = summarizeJob({...job, updatedAt: Date.now(), results: mergedResults})
    await savePhotoImportJob(updated)
    if (!response.ok || updated.failedCount > 0) {
        throw new PhotoImportError(`${updated.totalCount - updated.failedCount}/${updated.totalCount} 张处理成功`, updated)
    }
    return {job: updated, history: await loadPhotoImportHistory()}
}

async function persistJob(
    options: Pick<StartPhotoImportOptions, 'pageTitle' | 'pageUrl'>,
    request: PhotoImportRequest,
    response: PhotoImportResponse,
) {
    const now = Date.now()
    const job = summarizeJob({
        requestId: request.requestId,
        pageTitle: options.pageTitle,
        pageUrl: options.pageUrl,
        siteAlbumName: request.siteAlbumName,
        createdAt: now,
        updatedAt: now,
        totalCount: request.items.length,
        importedCount: response.importedCount,
        duplicateCount: response.duplicateCount,
        failedCount: response.failedCount,
        results: response.results,
    })
    await savePhotoImportJob(job)
    return job
}

function summarizeJob(job: PhotoImportHistoryJob): PhotoImportHistoryJob {
    return {
        ...job,
        totalCount: job.results.length,
        importedCount: job.results.filter(({status}) => status === 'imported').length,
        duplicateCount: job.results.filter(({status}) => status === 'duplicate').length,
        failedCount: job.results.filter(({status}) => status === 'failed').length,
    }
}

function createFailedResponse(request: PhotoImportRequest, error: string): PhotoImportResponse {
    return {
        ok: false,
        requestId: request.requestId,
        importedCount: 0,
        duplicateCount: 0,
        failedCount: request.items.length,
        results: request.items.map((item) => ({...item, status: 'failed', error})),
        error,
    }
}

function toNativeItem(item: PhotoImportHistoryJob['results'][number]): NativePhotoItem {
    const {status: _status, assetLocalIdentifier: _assetLocalIdentifier, error: _error, ...nativeItem} = item
    return nativeItem
}

function createPhotoRequestId() {
    return `photos-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`
}
