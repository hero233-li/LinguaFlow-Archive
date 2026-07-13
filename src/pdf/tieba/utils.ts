export function extractTiebaFloorNumber(element: HTMLElement) {
    const match = /第\s*(\d{1,6})\s*楼/.exec(element.textContent ?? '')
    return match ? Number(match[1]) : null
}

export function getTiebaSourceId(element: HTMLElement, kind: 'floor' | 'reply') {
    const names = kind === 'reply'
        ? ['replyId', 'commentId', 'lzlId', 'id']
        : ['floorId', 'postId', 'id']
    for (const name of names) {
        const value = name === 'id' ? element.id : element.dataset[name]
        if (value && value.length <= 120) return value
    }
    return ''
}

export function normalizeTiebaKeyText(text: string) {
    return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 2_000)
}

export function getTiebaDomPath(element: Element) {
    const parts: string[] = []
    let current: Element | null = element
    while (current && parts.length < 8) {
        const parent: Element | null = current.parentElement
        const index = parent ? Array.from(parent.children).indexOf(current) + 1 : 1
        parts.unshift(`${current.tagName.toLowerCase()}:nth-child(${index})`)
        current = parent
    }
    return parts.join(' > ')
}
export function isTiebaPrintUiText(
    text: string,
) {
    const normalized =
        text
            .replace(
                /\s+/g,
                '',
            )
            .toLowerCase()

    if (!normalized) {
        return true
    }

    /*
     * 支持：
     *
     * 赞
     * 回复
     * 赞回复
     * 点赞回复
     * 回复赞
     */
    if (
        /^(?:(?:点赞|赞|回复|转发|收藏|关注|取消关注|更多|展开|收起|分享|举报|删除|编辑)){1,8}$/
            .test(
                normalized,
            )
    ) {
        return true
    }

    if (
        /^(?:展开|查看|加载)\d*条?(?:回复|评论)$/
            .test(
                normalized,
            )
    ) {
        return true
    }

    /*
     * 支持：
     *
     * 第32楼
     * 第32楼2014-10-20
     * 第32楼2014-10-20北京
     */
    if (
        /^第\d+楼(?:[·•]?\d{4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?(?:[^\d]{0,12})?)?$/
            .test(
                normalized,
            )
    ) {
        return true
    }

    if (
        /^20\d{2}[-/.年]/
            .test(
                normalized,
            )
    ) {
        return true
    }

    return (
        /^(?:只看楼主|全部回复|正序|倒序|发帖|发布|reply|like|share|follow|more)$/
            .test(
                normalized,
            )
    )
}
