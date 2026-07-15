const tiebaThumbnailPath = /\/forum\/(?:w(?:%3D|=)\d+\/[^/]+\/|abpic\/item\/)([^/?#]+)$/i

export function isTiebaPageUrl(pageUrl: string) {
    try {
        return /(?:^|\.)tieba\.baidu\.com$/i.test(new URL(pageUrl).hostname)
    } catch {
        return false
    }
}

export function deriveTiebaOriginalUrl(value: string) {
    try {
        const url = new URL(value)
        const match = decodeURI(url.pathname).match(tiebaThumbnailPath)
        if (!match) return ''
        url.pathname = `/forum/pic/item/${match[1]}`
        url.search = ''
        url.hash = ''
        return url.href
    } catch {
        return ''
    }
}

export function isTiebaContentImageElement(image: HTMLImageElement, pageUrl: string) {
    if (!isTiebaPageUrl(pageUrl)) return null
    if (image.closest(tiebaExcludedImageSelector)) return false
    if (image.matches('.BDE_Image, [class*="content-image" i], [data-original]')) return true
    return Boolean(image.closest(tiebaContentAreaSelector))
}

const tiebaContentAreaSelector = [
    '.d_post_content',
    '.j_d_post_content',
    '.pb-rich-text',
    '.pb-content-wrap',
    '.richtext-item',
    '[class*="floor-content" i]',
    '[class*="post-content" i]',
    '[class*="reply-content" i]',
    '[data-testid*="content" i]',
].join(',')

const tiebaExcludedImageSelector = [
    '[hidden]',
    '[aria-hidden="true"]',
    '[class*="avatar" i]',
    '[class*="portrait" i]',
    '[class*="author" i]',
    '[class*="user-info" i]',
    '[class*="badge" i]',
    '[class*="emoji" i]',
    '[class*="emoticon" i]',
    '[class*="editor" i]',
    '[class*="composer" i]',
    '[class*="toolbar" i]',
    'form',
    'button',
    'textarea',
].join(',')
