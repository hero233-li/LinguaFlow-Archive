import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {zipSync} from 'fflate'
import {loadPhotoImportHistory, savePhotoImportJob} from '../src/photo-import/history.ts'
import {getPhotoHelperStatus} from '../src/photo-import/native-client.ts'
import {resolvePhotoSite} from '../src/photo-import/site-album.ts'
import {stageImageExportForPhotos} from '../src/photo-import/stage-downloads.ts'
import type {ImageExportResult, PageImageCandidate} from '../src/image-export/types.ts'
import type {PhotoImportHistoryJob} from '../src/photo-import/types.ts'

test('photo albums are selected from the source website', () => {
    assert.deepEqual(resolvePhotoSite('https://tieba.baidu.com/p/123'), {siteKind: 'tieba', albumName: '贴吧'})
    assert.deepEqual(resolvePhotoSite('https://www.reddit.com/r/test/'), {siteKind: 'reddit', albumName: 'Reddit'})
    assert.deepEqual(resolvePhotoSite('https://news.example.com/post'), {siteKind: 'website', albumName: 'news.example.com'})
})

test('photo import history keeps the newest fifty jobs', async () => {
    let storage: Record<string, unknown> = {}
    Object.assign(globalThis, {
        chrome: {
            storage: {
                local: {
                    get: async (key: string) => ({[key]: storage[key]}),
                    set: async (value: Record<string, unknown>) => { storage = {...storage, ...value} },
                },
            },
        },
    })
    for (let index = 0; index < 52; index += 1) {
        await savePhotoImportJob(historyJob(`job-${index}`, index))
    }
    const history = await loadPhotoImportHistory()
    assert.equal(history.length, 50)
    assert.equal(history[0].requestId, 'job-51')
    assert.equal(history.at(-1)?.requestId, 'job-2')
})

test('staging writes every ZIP image through chrome.downloads and returns absolute paths', async () => {
    const bytes = new TextEncoder().encode('original-image-bytes')
    const zipBytes = zipSync({'images/001-test.jpg': bytes}, {level: 0})
    const requestedDownloads: chrome.downloads.DownloadOptions[] = []
    Object.assign(globalThis, {
        chrome: {
            downloads: {
                download: async (options: chrome.downloads.DownloadOptions) => {
                    requestedDownloads.push(options)
                    return 91
                },
                search: async () => [{id: 91, state: 'complete', filename: '/Users/test/Downloads/LinguaFlow Archive Imports/request/001-test.jpg'}],
                erase: async () => [],
                onChanged: {addListener: () => undefined, removeListener: () => undefined},
            },
        },
    })
    const result: ImageExportResult = {
        requestedCount: 1,
        uniqueSelectedCount: 1,
        downloadedCount: 1,
        zippedImageCount: 1,
        duplicateCount: 0,
        failed: [],
        resolvedImages: [{id: 'image-1', resolvedUrl: 'https://i.redd.it/test.jpg', source: 'reddit-original'}],
        zipBlob: new Blob([zipBytes]),
        zipFileName: 'test.zip',
    }
    const staged = await stageImageExportForPhotos(result, [candidate()], 'request')

    assert.equal(staged.length, 1)
    assert.equal(staged[0].path, '/Users/test/Downloads/LinguaFlow Archive Imports/request/001-test.jpg')
    assert.equal(staged[0].sha256, '59565ce803813f13cf92e2178ffbe220deccc2baf6d3ea4fdb67688c545f1579')
    assert.equal(requestedDownloads[0].saveAs, false)
})

test('native helper ping uses the configured host', async () => {
    let host = ''
    Object.assign(globalThis, {
        chrome: {
            runtime: {
                sendNativeMessage: async (value: string) => {
                    host = value
                    return {ok: true, type: 'pong', helperVersion: '1.0.0', photoAuthorization: 'authorized', historyCount: 3}
                },
            },
        },
    })
    const response = await getPhotoHelperStatus()
    assert.equal(host, 'com.linguaflow.archive.helper')
    assert.equal(response.historyCount, 3)
})

test('manifest and mac helper project contain the required integration surfaces', async () => {
    const manifest = JSON.parse(await readFile(new URL('../public/manifest.json', import.meta.url), 'utf8'))
    assert.equal(manifest.permissions.includes('downloads'), true)
    assert.equal(manifest.permissions.includes('nativeMessaging'), true)
    const project = await readFile(new URL('../mac-helper/LinguaFlowArchiveHelper.xcodeproj/project.pbxproj', import.meta.url), 'utf8')
    assert.match(project, /PhotoImporter\.swift in Sources/)
    assert.match(project, /Photos\.framework in Frameworks/)
})

test('prebuilt Helper release workflow and no-Xcode install guide remain available', async () => {
    const workflow = await readFile(new URL('../.github/workflows/mac-helper-release.yml', import.meta.url), 'utf8')
    const guide = await readFile(new URL('../helper-install.html', import.meta.url), 'utf8')
    const packageScript = await readFile(new URL('../mac-helper/scripts/package-release.sh', import.meta.url), 'utf8')
    assert.match(workflow, /runs-on: macos-15/)
    assert.match(workflow, /tags:\s*\n\s*- 'helper-v\*'/)
    assert.match(workflow, /gh release (create|upload)/)
    assert.match(packageScript, /LinguaFlowArchiveHelper-macos\.zip/)
    assert.match(packageScript, /shasum -a 256/)
    assert.match(guide, /不需要安装 Xcode/)
    assert.match(guide, /download-helper/)
    assert.match(guide, /copy-extension-id/)
})

function candidate(): PageImageCandidate {
    return {
        id: 'image-1',
        previewUrl: 'https://preview.redd.it/test.jpg?width=640',
        originalUrl: 'https://i.redd.it/test.jpg',
        fallbackCandidates: [],
        sourceUrl: 'https://preview.redd.it/test.jpg?width=640',
        alt: '',
        renderedWidth: 640,
        renderedHeight: 480,
        naturalWidth: 640,
        naturalHeight: 480,
        sourcePath: 'main>img',
        sourceKind: 'content',
        resolutionEvidence: ['reddit-original'],
        selectedByDefault: true,
    }
}

function historyJob(requestId: string, updatedAt: number): PhotoImportHistoryJob {
    return {
        requestId,
        pageTitle: 'Page',
        pageUrl: 'https://example.com',
        siteAlbumName: 'example.com',
        createdAt: updatedAt,
        updatedAt,
        totalCount: 0,
        importedCount: 0,
        duplicateCount: 0,
        failedCount: 0,
        results: [],
    }
}
