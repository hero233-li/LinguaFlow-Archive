export type ImageSourceKind = 'content' | 'avatar' | 'emoji' | 'icon' | 'unknown'

export type ImageUrlCandidate = {
    url: string
    source: string
    score: number
    evidence: string[]
    quality: 'original' | 'preview'
}

export type ImageElementSnapshot = {
    pageUrl: string
    src: string
    currentSrc: string
    srcset: string
    anchorHref: string
    attributes: Record<string, string>
    alt: string
    renderedWidth: number
    renderedHeight: number
    naturalWidth: number
    naturalHeight: number
    declaredWidth: number
    declaredHeight: number
    sourcePath: string
    sourceKind: ImageSourceKind
    floorNumber?: number
}

export type PageImageCandidate = {
    id: string
    previewUrl: string
    originalUrl: string
    fallbackCandidates: ImageUrlCandidate[]
    sourceUrl: string
    alt: string
    renderedWidth: number
    renderedHeight: number
    naturalWidth: number
    naturalHeight: number
    originalWidth?: number
    originalHeight?: number
    sourcePath: string
    sourceKind: ImageSourceKind
    floorNumber?: number
    resolutionEvidence: string[]
    selectedByDefault: boolean
}

export type ImageScanProgress = {
    phase: 'scanning'
    step: number
    discoveredCount: number
    filteredCount: number
    scrollTop: number
    scrollHeight: number
    scanSessionId?: string
}

export type ImageScanResult = {
    pageTitle: string
    pageUrl: string
    candidates: PageImageCandidate[]
    scannedImageElements: number
    filteredImageElements: number
    completedFully: boolean
    elapsedMs: number
}

export type ImageScanResponse = ImageScanResult & {
    ok: true
}

export type ImageScanErrorResponse = {
    ok: false
    error: string
}

export type ImageDownloadFailure = {
    id: string
    url: string
    reason: string
}

export type DownloadedImage = {
    candidate: PageImageCandidate
    bytes: Uint8Array
    mimeType: string
    fileName: string
    resolvedCandidate: ImageUrlCandidate
}

export type ImageExportProgress = {
    phase: 'permission' | 'downloading' | 'zipping' | 'saving'
    completed: number
    total: number
    message: string
}

export type ImageExportResult = {
    requestedCount: number
    uniqueSelectedCount: number
    downloadedCount: number
    zippedImageCount: number
    duplicateCount: number
    failed: ImageDownloadFailure[]
    resolvedImages: Array<{
        id: string
        resolvedUrl: string
        source: string
    }>
    zipBlob: Blob
    zipFileName: string
}
