import type { PhotoImportHistoryJob } from './types.ts'

const PHOTO_IMPORT_HISTORY_KEY = 'photoImportHistoryV1'
const MAX_HISTORY_JOBS = 50

export async function loadPhotoImportHistory(): Promise<PhotoImportHistoryJob[]> {
    const stored = await chrome.storage.local.get(PHOTO_IMPORT_HISTORY_KEY)
    const value = stored[PHOTO_IMPORT_HISTORY_KEY]
    return Array.isArray(value) ? value as PhotoImportHistoryJob[] : []
}

export async function savePhotoImportJob(job: PhotoImportHistoryJob) {
    const current = await loadPhotoImportHistory()
    const next = [job, ...current.filter(({requestId}) => requestId !== job.requestId)]
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .slice(0, MAX_HISTORY_JOBS)
    await chrome.storage.local.set({[PHOTO_IMPORT_HISTORY_KEY]: next})
    return next
}
