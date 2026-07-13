const mimeExtensions: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
}

export function createImageFileName(
    index: number,
    sourceUrl: string,
    mimeType: string,
    floorNumber?: number,
) {
    const extension = mimeExtensions[mimeType.toLowerCase()] || extensionFromUrl(sourceUrl) || 'img'
    const originalBase = baseNameFromUrl(sourceUrl).replace(/\.[a-z0-9]{2,6}$/i, '')
    const safeBase = sanitizeFileName(originalBase || 'image').slice(0, 80)
    const sequence = String(index + 1).padStart(3, '0')
    const floor = floorNumber ? `-floor-${String(floorNumber).padStart(2, '0')}` : ''
    return `${sequence}${floor}-${safeBase}.${extension}`
}

export function createZipFileName(pageTitle: string, hostname: string, date = new Date()) {
    const dateKey = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
    ].join('-')
    return `${sanitizeFileName(hostname || 'page')}-${sanitizeFileName(pageTitle || 'images').slice(0, 80)}-${dateKey}.zip`
}

export function sanitizeFileName(value: string) {
    return value
        .replace(/[\\/:：*?？"“”<>《》|｜\u0000-\u001f]/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/[. ]+$/g, '')
        .trim() || 'image'
}

function baseNameFromUrl(value: string) {
    try {
        return decodeURIComponent(new URL(value).pathname.split('/').filter(Boolean).pop() || '')
    } catch {
        return ''
    }
}

function extensionFromUrl(value: string) {
    return baseNameFromUrl(value).match(/\.([a-z0-9]{2,6})$/i)?.[1]?.toLowerCase() ?? ''
}
