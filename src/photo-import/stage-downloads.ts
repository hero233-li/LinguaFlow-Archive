import { unzipSync } from 'fflate'
import type { ImageExportResult, PageImageCandidate } from '../image-export/types.ts'
import type { NativePhotoItem } from './types.ts'

export type StagedPhotoItem = NativePhotoItem & {downloadId: number}

export async function stageImageExportForPhotos(
    result: ImageExportResult,
    candidates: PageImageCandidate[],
    requestId: string,
): Promise<StagedPhotoItem[]> {
    const archive = unzipSync(new Uint8Array(await result.zipBlob.arrayBuffer()))
    const entries = Object.entries(archive).filter(([name]) => name.startsWith('images/'))
    if (entries.length !== result.resolvedImages.length) {
        throw new Error(`相册暂存完整性失败：原图 ${result.resolvedImages.length} 张，ZIP 条目 ${entries.length} 张`)
    }
    const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]))
    const staged: StagedPhotoItem[] = []
    try {
        for (let index = 0; index < entries.length; index += 1) {
            const [entryName, bytes] = entries[index]
            const resolved = result.resolvedImages[index]
            const candidate = candidateById.get(resolved.id)
            if (!candidate) throw new Error(`找不到图片 ${resolved.id} 的扫描记录`)
            const fileName = entryName.replace(/^images\//, '')
            const sha256 = await digestSha256(bytes)
            const downloadId = await stageOneDownload(bytes, fileName, requestId)
            const item = await chrome.downloads.search({id: downloadId}).then(([value]) => value)
            if (!item?.filename || item.state !== 'complete') throw new Error(`${fileName} 没有取得实际下载路径`)
            staged.push({
                id: candidate.id,
                path: item.filename,
                fileName,
                sha256,
                sourceUrl: resolved.resolvedUrl,
                deleteAfterImport: true,
                downloadId,
            })
        }
        return staged
    } catch (error) {
        await eraseDownloadHistory(staged.map(({downloadId}) => downloadId))
        throw error
    }
}

export async function eraseDownloadHistory(downloadIds: number[]) {
    await Promise.all(downloadIds.map((id) => chrome.downloads.erase({id}).catch(() => [])))
}

async function stageOneDownload(bytes: Uint8Array, fileName: string, requestId: string) {
    const objectUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer]))
    try {
        const downloadId = await chrome.downloads.download({
            url: objectUrl,
            filename: `LinguaFlow Archive Imports/${requestId}/${fileName}`,
            conflictAction: 'overwrite',
            saveAs: false,
        })
        await waitForDownload(downloadId, 60_000)
        return downloadId
    } finally {
        URL.revokeObjectURL(objectUrl)
    }
}

function waitForDownload(downloadId: number, timeoutMs: number) {
    return new Promise<void>((resolve, reject) => {
        const timer = globalThis.setTimeout(() => finish(new Error('等待图片写入本地路径超时')), timeoutMs)
        const listener = (delta: chrome.downloads.DownloadDelta) => {
            if (delta.id !== downloadId) return
            if (delta.error?.current) finish(new Error(`图片下载失败：${delta.error.current}`))
            else if (delta.state?.current === 'complete') finish()
        }
        const finish = (error?: Error) => {
            globalThis.clearTimeout(timer)
            chrome.downloads.onChanged.removeListener(listener)
            if (error) reject(error)
            else resolve()
        }
        chrome.downloads.onChanged.addListener(listener)
        void chrome.downloads.search({id: downloadId}).then(([item]) => {
            if (item?.state === 'complete') finish()
            else if (item?.error) finish(new Error(`图片下载失败：${item.error}`))
        })
    })
}

async function digestSha256(bytes: Uint8Array) {
    const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer)
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
}
