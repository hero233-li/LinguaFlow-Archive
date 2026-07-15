import type { PhotoSiteKind } from './types.ts'

export function resolvePhotoSite(pageUrl: string): {siteKind: PhotoSiteKind; albumName: string} {
    try {
        const hostname = new URL(pageUrl).hostname.toLowerCase()
        if (hostname === 'tieba.baidu.com') return {siteKind: 'tieba', albumName: '贴吧'}
        if (hostname === 'reddit.com' || hostname.endsWith('.reddit.com')) {
            return {siteKind: 'reddit', albumName: 'Reddit'}
        }
        return {siteKind: 'website', albumName: hostname.replace(/^www\./, '') || '网页'}
    } catch {
        return {siteKind: 'website', albumName: '网页'}
    }
}
