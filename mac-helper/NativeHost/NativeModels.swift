import Foundation

struct NativeRequest: Decodable {
    let type: String
    let requestId: String?
    let siteKind: String?
    let siteAlbumName: String?
    let masterAlbumName: String?
    let items: [NativePhotoItem]?
    let limit: Int?
}

struct NativePhotoItem: Codable {
    let id: String
    let path: String
    let fileName: String
    let sha256: String
    let sourceUrl: String
    let deleteAfterImport: Bool
}

struct PhotoResultItem: Codable {
    let id: String
    let path: String
    let fileName: String
    let sha256: String
    let sourceUrl: String
    let deleteAfterImport: Bool
    let status: String
    let assetLocalIdentifier: String?
    let error: String?

    init(item: NativePhotoItem, status: String, assetLocalIdentifier: String? = nil, error: String? = nil) {
        id = item.id
        path = item.path
        fileName = item.fileName
        sha256 = item.sha256
        sourceUrl = item.sourceUrl
        deleteAfterImport = item.deleteAfterImport
        self.status = status
        self.assetLocalIdentifier = assetLocalIdentifier
        self.error = error
    }
}

struct PhotoImportResponse: Codable {
    let ok: Bool
    let requestId: String
    let importedCount: Int
    let duplicateCount: Int
    let failedCount: Int
    let results: [PhotoResultItem]
    let error: String?
}

struct HelperStatusResponse: Codable {
    let ok: Bool
    let type: String
    let helperVersion: String
    let photoAuthorization: String
    let historyCount: Int
}

struct MessageResponse: Codable {
    let ok: Bool
    let message: String?
}

struct HistoryResponse: Codable {
    let ok: Bool
    let entries: [ImportHistoryEntry]
}
