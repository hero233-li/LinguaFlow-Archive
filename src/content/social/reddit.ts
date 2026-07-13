export type RedditCommentContext = {
    root: HTMLElement
    parentText: string
    depth: number
    community: string
    postTitle: string
}

type RedditPageEnvironment = {
    document?: Document
    hostname?: string
    href?: string
}

const redditCommentSelector = [
    'shreddit-comment',
    '[data-testid="comment"]',
    '[data-comment-id]',
    'article[aria-label*="comment" i]',
].join(',')

export function getRedditCommentContext(
    element: HTMLElement,
    environment: RedditPageEnvironment = {},
): RedditCommentContext | null {
    const pageDocument = environment.document ?? element.ownerDocument
    const pageLocation = pageDocument?.location
    const hostname = environment.hostname ?? pageLocation?.hostname ?? ''
    if (!/(?:^|\.)reddit\.com$/i.test(hostname)) return null

    const root = findRedditCommentRoot(element)
    if (!root) return null

    const parent = findParentRedditCommentRoot(root)
    const href = environment.href ?? pageLocation?.href ?? ''
    return {
        root,
        parentText: parent ? extractRedditCommentText(parent) : '',
        depth: getRedditCommentDepth(root),
        community: parseRedditCommunity(href),
        postTitle: findRedditPostTitle(pageDocument),
    }
}

export function findRedditCommentRoot(element: HTMLElement) {
    return element.closest<HTMLElement>('shreddit-comment') ??
        element.closest<HTMLElement>('[data-testid="comment"]') ??
        element.closest<HTMLElement>('[data-comment-id]') ??
        element.closest<HTMLElement>('article[aria-label*="comment" i]')
}

function findParentRedditCommentRoot(commentRoot: HTMLElement) {
    const currentIdentity = getRedditCommentIdentity(commentRoot)
    let cursor = commentRoot.parentElement
    while (cursor) {
        const candidate = findRedditCommentRoot(cursor)
        if (!candidate) return null
        const candidateIdentity = getRedditCommentIdentity(candidate)
        if (
            candidate !== commentRoot &&
            (!currentIdentity || !candidateIdentity || candidateIdentity !== currentIdentity)
        ) {
            return candidate
        }
        cursor = candidate.parentElement
    }
    return null
}

function getRedditCommentDepth(commentRoot: HTMLElement) {
    let depth = 0
    let current = findParentRedditCommentRoot(commentRoot)
    while (current && depth < 12) {
        depth += 1
        current = findParentRedditCommentRoot(current)
    }
    return depth
}

function getRedditCommentIdentity(commentRoot: HTMLElement) {
    return commentRoot.getAttribute('thingid')?.trim() ||
        commentRoot.getAttribute('comment-id')?.trim() ||
        commentRoot.getAttribute('data-comment-id')?.trim() ||
        commentRoot.id.trim()
}

function extractRedditCommentText(commentRoot: HTMLElement) {
    const clone = commentRoot.cloneNode(true) as HTMLElement
    const body = clone.querySelector<HTMLElement>('[slot="comment"], [data-testid="comment"]') ?? clone
    body.querySelectorAll(redditCommentSelector).forEach((nested) => nested.remove())
    body.querySelectorAll('button, [role="button"], time, faceplate-number').forEach((node) => node.remove())
    return (body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function parseRedditCommunity(href: string) {
    try {
        const match = new URL(href).pathname.match(/\/r\/([^/]+)/i)
        return match ? decodeURIComponent(match[1]).replace(/[_-]+/g, ' ').trim() : ''
    } catch {
        return ''
    }
}

function findRedditPostTitle(pageDocument: Document | undefined) {
    if (!pageDocument) return ''
    const title = pageDocument.querySelector<HTMLElement>(
        'shreddit-post h1[slot="title"], h1[slot="title"], [data-testid="post-title"], h1[aria-label^="Post Title:"]',
    )
    return title?.getAttribute('aria-label')?.replace(/^Post Title:\s*/i, '').trim() ||
        title?.textContent?.replace(/\s+/g, ' ').trim() ||
        pageDocument.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content?.trim() ||
        ''
}

export function isGamingRedditContext(community: string, pageTopic: string) {
    return /(?:genshin|honkai|starrail|zenless|gaming|mains?|impact)/i.test(
        `${community} ${pageTopic}`,
    )
}
