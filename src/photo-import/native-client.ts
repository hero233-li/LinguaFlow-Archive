import type { HelperStatusResponse, PhotoImportRequest, PhotoImportResponse } from './types.ts'

export const PHOTO_NATIVE_HOST = 'com.linguaflow.archive.helper'

export async function getPhotoHelperStatus() {
    return sendNativeMessage<HelperStatusResponse>({type: 'ping'})
}

export async function importPhotosWithHelper(request: PhotoImportRequest) {
    return sendNativeMessage<PhotoImportResponse>(request)
}

export async function uninstallPhotoHelper() {
    return sendNativeMessage<{ok: boolean; message?: string}>({type: 'uninstall'})
}

export async function getNativeImportHistory(limit = 50) {
    return sendNativeMessage<{ok: boolean; entries: unknown[]}>({type: 'history', limit})
}

async function sendNativeMessage<T>(message: object): Promise<T> {
    console.info('[Photo Import] native request', {host: PHOTO_NATIVE_HOST, type: 'type' in message ? message.type : 'unknown'})
    try {
        const response = await chrome.runtime.sendNativeMessage(PHOTO_NATIVE_HOST, message) as T | undefined
        if (!response) throw new Error('Helper 没有返回结果')
        return response
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        console.error('[Photo Import] native request failed', {host: PHOTO_NATIVE_HOST, detail})
        if (/host not found|Specified native messaging host not found/i.test(detail)) {
            throw new Error('尚未安装 LinguaFlow Archive Helper')
        }
        throw new Error(`无法连接 Mac Helper：${detail}`)
    }
}
