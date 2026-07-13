import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { classifyImageElement, collectImageCandidates } from '../src/image-export/scanner.ts'
import { selectPrimaryLongPageScrollTarget } from '../src/content/long-page.ts'

const tiebaUrl = 'https://tieba.baidu.com/p/3357372518'

test('Tieba scanner keeps content images and filters avatars, emoji and toolbar icons', () => {
    const {document} = parseHTML(`
        <main>
            <article class="floor floor-content" data-floor="第49楼">
                <header class="author avatar"><img id="avatar" src="https://img.example/avatar.jpg" width="120" height="120"></header>
                <div class="d_post_content">
                    <a href="https://img.example/original.jpg">
                        <img id="content" class="BDE_Image" src="https://img.example/thumb.jpg" width="580" height="320">
                    </a>
                    <img id="emoji" class="emoji" src="https://img.example/emoji.png" width="32" height="32">
                </div>
                <div class="toolbar"><img id="tool" src="https://img.example/tool.png" width="24" height="24"></div>
            </article>
        </main>
    `)

    const result = collectImageCandidates(document, tiebaUrl)

    assert.equal(result.candidates.length, 1)
    assert.equal(result.candidates[0].originalUrl, 'https://img.example/original.jpg')
    assert.equal(result.candidates[0].floorNumber, 49)
    assert.equal(result.filteredElements.length, 3)
})

test('scanner removes repeated thumbnails that resolve to the same original URL', () => {
    const {document} = parseHTML(`
        <main class="post-content">
            <img class="BDE_Image" data-original="https://img.example/original.jpg" src="https://img.example/a-thumb.jpg" width="580" height="320">
            <img class="BDE_Image" data-original="https://img.example/original.jpg" src="https://img.example/b-thumb.jpg" width="580" height="320">
        </main>
    `)

    const result = collectImageCandidates(document, tiebaUrl)

    assert.equal(result.candidates.length, 1)
    assert.equal(result.candidates[0].originalUrl, 'https://img.example/original.jpg')
})

test('scanner recognizes the current Tieba pb-rich-text structure', () => {
    const {document} = parseHTML(`
        <div class="pb-comment-item">
            <div class="head-line user-info"><img class="avatar-img" src="https://img.example/avatar.jpg"></div>
            <div class="comment-content">
                <div class="pb-rich-text">
                    <img src="https://imgsrc.baidu.com/forum/pic/item/content.jpg" width="900" height="600">
                </div>
                <div class="pc-pb-comments-desc">第73楼 2026-07-13</div>
            </div>
        </div>
    `)

    const result = collectImageCandidates(document, tiebaUrl)

    assert.equal(result.candidates.length, 1)
    assert.equal(result.candidates[0].floorNumber, 73)
    assert.equal(result.filteredElements.length, 1)
})

test('generic pages only include sufficiently large images inside content regions', () => {
    const {document} = parseHTML(`
        <header><img id="logo" class="logo" src="https://img.example/logo.png" width="240" height="80"></header>
        <main>
            <article>
                <img id="photo" src="https://img.example/photo.jpg" width="1200" height="800">
                <img id="small" src="https://img.example/small.png" width="40" height="40">
            </article>
        </main>
    `)
    const photo = document.querySelector<HTMLImageElement>('#photo')
    const logo = document.querySelector<HTMLImageElement>('#logo')
    assert.ok(photo)
    assert.ok(logo)

    assert.equal(classifyImageElement(photo as unknown as HTMLImageElement, 'https://example.com/post'), 'content')
    assert.equal(classifyImageElement(logo as unknown as HTMLImageElement, 'https://example.com/post'), 'icon')
    assert.equal(collectImageCandidates(document, 'https://example.com/post').candidates.length, 1)
})

test('long-page traversal selects the inner container with the largest scrollable range', () => {
    const documentScroller = {scrollHeight: 762, clientHeight: 762} as HTMLElement
    const sidePanel = {scrollHeight: 2857, clientHeight: 692} as HTMLElement
    const postScroller = {scrollHeight: 4707, clientHeight: 702} as HTMLElement

    assert.equal(
        selectPrimaryLongPageScrollTarget([documentScroller, sidePanel, postScroller], 762),
        postScroller,
    )
})
