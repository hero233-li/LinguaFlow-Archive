import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { getRedditCommentContext } from '../src/content/social/reddit.ts'

const redditUrl = 'https://www.reddit.com/r/Genshin_Impact/comments/example/build_discussion/'

function parseFixture(html: string) {
    const {document} = parseHTML(html)
    const target = document.querySelector<HTMLElement>('[data-target]')
    assert.ok(target)
    return {
        target: target as unknown as HTMLElement,
        environment: {
            document: document as unknown as Document,
            hostname: 'www.reddit.com',
            href: redditUrl,
        },
    }
}

test('top-level Reddit comment has depth zero and no parent', () => {
    const {target, environment} = parseFixture(`
        <shreddit-post>
            <h1 slot="title">Zibai build discussion</h1>
            <shreddit-comment comment-id="c1">
                <div slot="comment"><p data-target>Top-level comment</p></div>
            </shreddit-comment>
        </shreddit-post>
    `)

    const context = getRedditCommentContext(target, environment)

    assert.ok(context)
    assert.equal(context.depth, 0)
    assert.equal(context.parentText, '')
    assert.equal(context.community, 'Genshin Impact')
    assert.equal(context.postTitle, 'Zibai build discussion')
})

test('nested Reddit reply uses the actual parent comment text', () => {
    const {target, environment} = parseFixture(`
        <shreddit-comment comment-id="c1">
            <div slot="comment">The parent says 117 crit rate.</div>
            <section>
                <shreddit-comment comment-id="c2">
                    <div slot="comment"><p data-target>Where is the last 13 from?</p></div>
                </shreddit-comment>
            </section>
        </shreddit-comment>
    `)

    const context = getRedditCommentContext(target, environment)

    assert.ok(context)
    assert.equal(context.depth, 1)
    assert.equal(context.parentText, 'The parent says 117 crit rate.')
})

test('same comment wrappers are normalized instead of becoming a false parent', () => {
    const {target, environment} = parseFixture(`
        <shreddit-comment comment-id="c1">
            <div data-comment-id="c1">
                <div slot="comment"><span data-target>Wrapped current comment</span></div>
            </div>
        </shreddit-comment>
    `)

    const context = getRedditCommentContext(target, environment)

    assert.ok(context)
    assert.equal(context.root.tagName.toLowerCase(), 'shreddit-comment')
    assert.equal(context.depth, 0)
    assert.equal(context.parentText, '')
})
