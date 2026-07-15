export type PhotoSiteKind = 'tieba' | 'reddit' | 'website'

export type NativePhotoItem = {
    id: string
    path: string
    fileName: string
    sha256: string
    sourceUrl: string
    deleteAfterImport: boolean
}

export type PhotoImportResultItem = NativePhotoItem & {
    status: 'imported' | 'duplicate' | 'failed'
    assetLocalIdentifier?: string
    error?: string
}

export type PhotoImportRequest = {
    type: 'importPhotos'
    requestId: string
    siteKind: PhotoSiteKind
    siteAlbumName: string
    masterAlbumName: 'LinguaFlow Archive'
    items: NativePhotoItem[]
}

export type PhotoImportResponse = {
    ok: boolean
    requestId: string
    importedCount: number
    duplicateCount: number
    failedCount: number
    results: PhotoImportResultItem[]
    error?: string
}

export type HelperStatusResponse = {
    ok: boolean
    type: 'pong'
    helperVersion: string
    photoAuthorization: string
    historyCount: number
}

export type PhotoImportHistoryJob = {
    requestId: string
    pageTitle: string
    pageUrl: string
    siteAlbumName: string
    createdAt: number
    updatedAt: number
    totalCount: number
    importedCount: number
    duplicateCount: number
    failedCount: number
    results: PhotoImportResultItem[]
}
