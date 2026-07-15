import Foundation
import Photos

final class PhotoImporter {
    static let shared = PhotoImporter()
    private let library = PHPhotoLibrary.shared()

    static var authorizationDescription: String {
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized: return "authorized"
        case .limited: return "limited"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "notDetermined"
        @unknown default: return "unknown"
        }
    }

    func importPhotos(
        requestId: String,
        items: [NativePhotoItem],
        masterAlbumName: String,
        siteAlbumName: String,
        completion: @escaping (PhotoImportResponse) -> Void
    ) {
        requestAuthorization { [weak self] authorized in
            guard let self else { return }
            guard authorized else {
                let results = items.map { PhotoResultItem(item: $0, status: "failed", error: "没有照片访问权限") }
                completion(self.response(requestId: requestId, results: results, error: "没有照片访问权限"))
                return
            }
            self.ensureAlbum(named: masterAlbumName) { masterResult in
                switch masterResult {
                case .failure(let error):
                    let results = items.map { PhotoResultItem(item: $0, status: "failed", error: error.localizedDescription) }
                    completion(self.response(requestId: requestId, results: results, error: error.localizedDescription))
                case .success(let masterAlbum):
                    self.ensureAlbum(named: "\(masterAlbumName) · \(self.cleanAlbumName(siteAlbumName))") { siteResult in
                        switch siteResult {
                        case .failure(let error):
                            let results = items.map { PhotoResultItem(item: $0, status: "failed", error: error.localizedDescription) }
                            completion(self.response(requestId: requestId, results: results, error: error.localizedDescription))
                        case .success(let siteAlbum):
                            self.importSequentially(
                                requestId: requestId,
                                remaining: items,
                                masterAlbum: masterAlbum,
                                siteAlbum: siteAlbum,
                                siteAlbumName: siteAlbum.localizedTitle ?? siteAlbumName,
                                results: [],
                                completion: completion
                            )
                        }
                    }
                }
            }
        }
    }

    private func importSequentially(
        requestId: String,
        remaining: [NativePhotoItem],
        masterAlbum: PHAssetCollection,
        siteAlbum: PHAssetCollection,
        siteAlbumName: String,
        results: [PhotoResultItem],
        completion: @escaping (PhotoImportResponse) -> Void
    ) {
        guard let item = remaining.first else {
            completion(response(requestId: requestId, results: results, error: nil))
            return
        }
        importOne(item, masterAlbum: masterAlbum, siteAlbum: siteAlbum) { result in
            self.recordHistory(requestId: requestId, item: item, albumName: siteAlbumName, result: result)
            self.importSequentially(
                requestId: requestId,
                remaining: Array(remaining.dropFirst()),
                masterAlbum: masterAlbum,
                siteAlbum: siteAlbum,
                siteAlbumName: siteAlbumName,
                results: results + [result],
                completion: completion
            )
        }
    }

    private func importOne(
        _ item: NativePhotoItem,
        masterAlbum: PHAssetCollection,
        siteAlbum: PHAssetCollection,
        completion: @escaping (PhotoResultItem) -> Void
    ) {
        let fileURL = URL(fileURLWithPath: item.path)
        do {
            guard FileManager.default.fileExists(atPath: fileURL.path) else { throw PhotoImportFailure.fileMissing }
            let actualHash = try SHA256Digest.file(at: fileURL)
            guard actualHash.caseInsensitiveCompare(item.sha256) == .orderedSame else { throw PhotoImportFailure.hashMismatch }
            if let existing = ImportHistoryStore.shared.asset(for: actualHash),
               let asset = fetchAsset(identifier: existing.assetLocalIdentifier) {
                add(asset: asset, to: [masterAlbum, siteAlbum]) { error in
                    if error == nil { self.deleteTemporaryFileIfNeeded(item) }
                    completion(PhotoResultItem(
                        item: item,
                        status: error == nil ? "duplicate" : "failed",
                        assetLocalIdentifier: existing.assetLocalIdentifier,
                        error: error?.localizedDescription
                    ))
                }
                return
            }
            createAsset(from: fileURL, in: [masterAlbum, siteAlbum]) { identifier, error in
                if let identifier {
                    ImportHistoryStore.shared.recordAsset(ImportedAssetRecord(
                        sha256: actualHash,
                        assetLocalIdentifier: identifier,
                        sourceUrl: item.sourceUrl,
                        importedAt: Date()
                    ))
                    self.deleteTemporaryFileIfNeeded(item)
                    completion(PhotoResultItem(item: item, status: "imported", assetLocalIdentifier: identifier))
                } else {
                    completion(PhotoResultItem(item: item, status: "failed", error: error?.localizedDescription ?? "PhotoKit 创建资源失败"))
                }
            }
        } catch {
            completion(PhotoResultItem(item: item, status: "failed", error: error.localizedDescription))
        }
    }

    private func requestAuthorization(completion: @escaping (Bool) -> Void) {
        let current = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if current == .authorized || current == .limited { completion(true); return }
        if current == .denied || current == .restricted { completion(false); return }
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            completion(status == .authorized || status == .limited)
        }
    }

    private func ensureAlbum(named title: String, completion: @escaping (Result<PHAssetCollection, Error>) -> Void) {
        if let existing = fetchAlbum(named: title) { completion(.success(existing)); return }
        var placeholder: PHObjectPlaceholder?
        library.performChanges {
            placeholder = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: title).placeholderForCreatedAssetCollection
        } completionHandler: { success, error in
            guard success, let identifier = placeholder?.localIdentifier else {
                completion(.failure(error ?? PhotoImportFailure.albumCreationFailed)); return
            }
            let fetched = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [identifier], options: nil)
            if let album = fetched.firstObject { completion(.success(album)) }
            else { completion(.failure(PhotoImportFailure.albumCreationFailed)) }
        }
    }

    private func createAsset(
        from fileURL: URL,
        in albums: [PHAssetCollection],
        completion: @escaping (String?, Error?) -> Void
    ) {
        var placeholder: PHObjectPlaceholder?
        library.performChanges {
            let creation = PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: fileURL)
            placeholder = creation?.placeholderForCreatedAsset
            if let placeholder {
                for album in albums { PHAssetCollectionChangeRequest(for: album)?.addAssets([placeholder] as NSArray) }
            }
        } completionHandler: { success, error in
            completion(success ? placeholder?.localIdentifier : nil, error)
        }
    }

    private func add(asset: PHAsset, to albums: [PHAssetCollection], completion: @escaping (Error?) -> Void) {
        library.performChanges {
            for album in albums { PHAssetCollectionChangeRequest(for: album)?.addAssets([asset] as NSArray) }
        } completionHandler: { _, error in completion(error) }
    }

    private func fetchAlbum(named title: String) -> PHAssetCollection? {
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "title == %@", title)
        return PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: options).firstObject
    }

    private func fetchAsset(identifier: String) -> PHAsset? {
        PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil).firstObject
    }

    private func deleteTemporaryFileIfNeeded(_ item: NativePhotoItem) {
        guard item.deleteAfterImport else { return }
        try? FileManager.default.removeItem(atPath: item.path)
    }

    private func recordHistory(requestId: String, item: NativePhotoItem, albumName: String, result: PhotoResultItem) {
        ImportHistoryStore.shared.append(ImportHistoryEntry(
            requestId: requestId,
            itemId: item.id,
            sha256: item.sha256,
            fileName: item.fileName,
            sourceUrl: item.sourceUrl,
            albumName: albumName,
            status: result.status,
            assetLocalIdentifier: result.assetLocalIdentifier,
            error: result.error,
            importedAt: Date()
        ))
    }

    private func response(requestId: String, results: [PhotoResultItem], error: String?) -> PhotoImportResponse {
        let imported = results.filter { $0.status == "imported" }.count
        let duplicate = results.filter { $0.status == "duplicate" }.count
        let failed = results.filter { $0.status == "failed" }.count
        return PhotoImportResponse(
            ok: failed == 0,
            requestId: requestId,
            importedCount: imported,
            duplicateCount: duplicate,
            failedCount: failed,
            results: results,
            error: error
        )
    }

    private func cleanAlbumName(_ value: String) -> String {
        let cleaned = value.replacingOccurrences(of: "[/\\:]", with: "-", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return String((cleaned.isEmpty ? "网页" : cleaned).prefix(80))
    }
}

enum PhotoImportFailure: LocalizedError {
    case fileMissing
    case hashMismatch
    case albumCreationFailed

    var errorDescription: String? {
        switch self {
        case .fileMissing: return "本地暂存文件不存在"
        case .hashMismatch: return "SHA-256 校验失败"
        case .albumCreationFailed: return "无法创建照片相簿"
        }
    }
}
