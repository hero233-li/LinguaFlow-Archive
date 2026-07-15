import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { classifyImageElement, collectImageCandidates, scanPageImages } from '../src/image-export/scanner.ts'
import { selectPrimaryLongPageScrollTarget, sortLongPageScrollContainers } from '../src/content/long-page.ts'
import { captureRedditGalleryPages } from '../src/image-export/sites/reddit.ts'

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

test('Tieba scanner filters hidden placeholders and unnamed tiny images inside content', () => {
    const {document} = parseHTML(`
        <div class="pb-comment-item">
            <div class="comment-content">
                <div class="pb-rich-text">
                    <img id="hidden" hidden src="https://img.example/full/hidden.jpg" width="1200" height="800">
                    <img id="aria-hidden" aria-hidden="true" src="https://img.example/full/hidden-2.jpg" width="1200" height="800">
                    <img id="inline-hidden" style="display:none" src="https://img.example/full/hidden-3.jpg" width="1200" height="800">
                    <img id="unnamed-emote" src="https://img.example/full/emote.png" width="32" height="32">
                    <img id="content" src="https://img.example/full/photo.jpg" width="1200" height="800">
                </div>
            </div>
        </div>
    `)

    const result = collectImageCandidates(document, tiebaUrl)

    assert.deepEqual(result.candidates.map(({sourceUrl}) => sourceUrl), ['https://img.example/full/photo.jpg'])
    assert.equal(result.filteredElements.length, 4)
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

test('Reddit gallery scanner reports declared source dimensions and upgrades preview URLs', () => {
    const pageUrl = 'https://www.reddit.com/r/HonkaiStarRail/comments/1ut9lko/post/'
    const {document} = parseHTML(`
        <main>
            <gallery-carousel>
                <img class="media-lightbox-img"
                    src="https://preview.redd.it/example.jpg?width=640&amp;crop=smart&amp;auto=webp&amp;s=abc"
                    srcset="https://preview.redd.it/example.jpg?width=320&amp;s=a 320w, https://preview.redd.it/example.jpg?width=1080&amp;s=b 1080w"
                    width="3072" height="4096">
            </gallery-carousel>
        </main>
    `)

    const result = collectImageCandidates(document, pageUrl)

    assert.equal(result.candidates.length, 1)
    assert.equal(result.candidates[0].originalUrl, 'https://i.redd.it/example.jpg')
    assert.equal(result.candidates[0].originalWidth, 3072)
    assert.equal(result.candidates[0].originalHeight, 4096)
    assert.equal(result.candidates[0].naturalWidth, 0)
})

test('Reddit gallery traversal captures every lazy page and restores the starting page', async () => {
    const {document} = parseHTML('<main><gallery-carousel><img></gallery-carousel></main>')
    const gallery = document.querySelector<HTMLElement>('gallery-carousel')
    const image = gallery?.querySelector<HTMLImageElement>('img')
    assert.ok(gallery)
    assert.ok(image)
    const shadow = gallery.attachShadow({mode: 'open'})
    shadow.innerHTML = `
        <faceplate-carousel current-aria-live-msg="Item 2 of 4">
            <span slot="prevButton"><button></button></span>
            <span slot="nextButton"><button></button></span>
        </faceplate-carousel>
    `
    const carousel = shadow.querySelector('faceplate-carousel')
    const previous = shadow.querySelector<HTMLButtonElement>('span[slot="prevButton"] button')
    const next = shadow.querySelector<HTMLButtonElement>('span[slot="nextButton"] button')
    assert.ok(carousel)
    assert.ok(previous)
    assert.ok(next)
    let page = 2
    const render = () => {
        carousel.setAttribute('current-aria-live-msg', `Item ${page} of 4`)
        previous.setAttribute('aria-disabled', page === 1 ? 'true' : 'false')
        next.setAttribute('aria-disabled', page === 4 ? 'true' : 'false')
        image.setAttribute('src', `https://preview.redd.it/page-${page}.jpg?width=640`)
    }
    previous.addEventListener('click', () => { page -= 1; render() })
    next.addEventListener('click', () => { page += 1; render() })
    render()
    const collected = new Set<string>()

    const result = await captureRedditGalleryPages({
        root: document,
        signal: new AbortController().signal,
        deadline: Date.now() + 5_000,
        collect: () => {
            collected.add(image.getAttribute('src') ?? '')
            return collected.size
        },
        wait: async () => undefined,
    })

    assert.equal(result.galleryCount, 1)
    assert.equal(result.visitedPages, 4)
    assert.deepEqual(Array.from(collected).sort(), [1, 2, 3, 4].map((value) => `https://preview.redd.it/page-${value}.jpg?width=640`))
    assert.equal(page, 2)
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

test('PDF shared scroll ordering keeps the post body ahead of the document and sidebar', () => {
    const documentScroller = {scrollHeight: 1800, clientHeight: 800} as HTMLElement
    const sidePanel = {scrollHeight: 4200, clientHeight: 3600} as HTMLElement
    const postScroller = {scrollHeight: 5200, clientHeight: 700} as HTMLElement

    assert.equal(
        sortLongPageScrollContainers([documentScroller, sidePanel, postScroller])[0],
        postScroller,
    )
})

test('scan lifecycle scrolls incrementally, captures dynamic content and restores position', async () => {
    const {document, window} = parseHTML(`
        <main id="scroller"><article><img src="https://img.example/full/first.jpg" width="1200" height="800"></article></main>
    `)
    const scroller = document.querySelector<HTMLElement>('#scroller')
    assert.ok(scroller)
    let scrollTop = 120
    let dynamicAdded = false
    Object.defineProperties(scroller, {
        clientHeight: {value: 400, configurable: true},
        scrollHeight: {value: 1_200, configurable: true},
        scrollTop: {
            configurable: true,
            get: () => scrollTop,
            set: (value: number) => {
                scrollTop = value
                if (value > 0 && !dynamicAdded) {
                    dynamicAdded = true
                    scroller.insertAdjacentHTML(
                        'beforeend',
                        '<article><img src="https://img.example/full/dynamic.jpg" width="1600" height="900"></article>',
                    )
                }
            },
        },
    })
    Object.defineProperty(document, 'scrollingElement', {value: scroller, configurable: true})
    const restoredWindowPosition: Array<{left: number; top: number}> = []
    Object.assign(window, {
        innerHeight: 400,
        scrollX: 5,
        scrollY: 7,
        scrollTo: (value: {left: number; top: number}) => restoredWindowPosition.push(value),
    })

    const previousGlobals = installDomGlobals(window, document, 'https://example.com/post')
    try {
        const result = await scanPageImages({
            signal: new AbortController().signal,
            deadline: Date.now() + 5_000,
            maxSteps: 10,
            waitForDelay: async () => undefined,
        })
        assert.equal(result.completedFully, true)
        assert.deepEqual(
            result.candidates.map(({originalUrl}) => originalUrl).sort(),
            ['https://img.example/full/dynamic.jpg', 'https://img.example/full/first.jpg'],
        )
        assert.equal(scrollTop, 120)
        assert.deepEqual(restoredWindowPosition.at(-1), {left: 5, top: 7, behavior: 'instant'})
    } finally {
        restoreDomGlobals(previousGlobals)
    }
})

test('scan lifecycle honors cancellation and still restores scroll position', async () => {
    const {document, window} = parseHTML('<main id="scroller"><article></article></main>')
    const scroller = document.querySelector<HTMLElement>('#scroller')
    assert.ok(scroller)
    let scrollTop = 88
    Object.defineProperties(scroller, {
        clientHeight: {value: 400, configurable: true},
        scrollHeight: {value: 1_200, configurable: true},
        scrollTop: {configurable: true, get: () => scrollTop, set: (value: number) => { scrollTop = value }},
    })
    Object.defineProperty(document, 'scrollingElement', {value: scroller, configurable: true})
    Object.assign(window, {innerHeight: 400, scrollX: 0, scrollY: 0, scrollTo: () => undefined})
    const controller = new AbortController()
    let delayCalls = 0
    const previousGlobals = installDomGlobals(window, document, 'https://example.com/post')
    try {
        const result = await scanPageImages({
            signal: controller.signal,
            deadline: Date.now() + 5_000,
            waitForDelay: async () => {
                delayCalls += 1
                if (delayCalls === 2) controller.abort()
            },
        })
        assert.equal(result.completedFully, false)
        assert.equal(controller.signal.aborted, true)
        assert.equal(scrollTop, 88)
    } finally {
        restoreDomGlobals(previousGlobals)
    }
})

test('scan lifecycle honors an expired deadline without entering the scroll loop', async () => {
    const {document, window} = parseHTML('<main id="scroller"><article></article></main>')
    const scroller = document.querySelector<HTMLElement>('#scroller')
    assert.ok(scroller)
    let scrollTop = 44
    Object.defineProperties(scroller, {
        clientHeight: {value: 400, configurable: true},
        scrollHeight: {value: 1_200, configurable: true},
        scrollTop: {configurable: true, get: () => scrollTop, set: (value: number) => { scrollTop = value }},
    })
    Object.defineProperty(document, 'scrollingElement', {value: scroller, configurable: true})
    Object.assign(window, {innerHeight: 400, scrollX: 0, scrollY: 0, scrollTo: () => undefined})
    let delayCalls = 0
    const previousGlobals = installDomGlobals(window, document, 'https://example.com/post')
    try {
        const result = await scanPageImages({
            signal: new AbortController().signal,
            deadline: Date.now() - 1,
            waitForDelay: async () => { delayCalls += 1 },
        })
        assert.equal(result.completedFully, false)
        assert.equal(delayCalls, 1)
        assert.equal(scrollTop, 44)
    } finally {
        restoreDomGlobals(previousGlobals)
    }
})

function installDomGlobals(window: Window, document: Document, href: string) {
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        location: globalThis.location,
        getComputedStyle: globalThis.getComputedStyle,
    }
    Object.assign(globalThis, {
        window,
        document,
        location: {href},
        getComputedStyle: () => ({overflowY: 'visible'}),
    })
    return previous
}

function restoreDomGlobals(previous: ReturnType<typeof installDomGlobals>) {
    Object.assign(globalThis, previous)
}
