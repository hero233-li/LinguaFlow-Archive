import Foundation
import Photos

enum NativeMessagingHost {
    static let maximumMessageBytes = 8 * 1024 * 1024

    static func run() {
        let input = FileHandle.standardInput
        let output = FileHandle.standardOutput
        while let payload = readMessage(from: input) {
            do {
                let request = try JSONDecoder().decode(NativeRequest.self, from: payload)
                let response: Data
                switch request.type {
                case "ping":
                    response = try encode(HelperStatusResponse(
                        ok: true,
                        type: "pong",
                        helperVersion: HelperEnvironment.version,
                        photoAuthorization: PhotoImporter.authorizationDescription,
                        historyCount: ImportHistoryStore.shared.entryCount
                    ))
                case "importPhotos":
                    response = try encode(handleImport(request))
                case "history":
                    response = try encode(HistoryResponse(
                        ok: true,
                        entries: ImportHistoryStore.shared.recentEntries(limit: min(max(request.limit ?? 50, 1), 500))
                    ))
                case "uninstall":
                    try HelperInstaller.removeRegistrations()
                    response = try encode(MessageResponse(ok: true, message: "Helper 注册已卸载"))
                default:
                    response = try encode(MessageResponse(ok: false, message: "不支持的请求：\(request.type)"))
                }
                writeMessage(response, to: output)
                if request.type == "uninstall" {
                    try? HelperInstaller.removeInstalledApplicationIfNeeded()
                    return
                }
            } catch {
                let response = try? encode(MessageResponse(ok: false, message: error.localizedDescription))
                if let response { writeMessage(response, to: output) }
            }
        }
    }

    private static func handleImport(_ request: NativeRequest) -> PhotoImportResponse {
        guard let requestId = request.requestId,
              let siteAlbumName = request.siteAlbumName,
              let masterAlbumName = request.masterAlbumName,
              let items = request.items else {
            return PhotoImportResponse(
                ok: false,
                requestId: request.requestId ?? "unknown",
                importedCount: 0,
                duplicateCount: 0,
                failedCount: request.items?.count ?? 0,
                results: [],
                error: "导入请求字段不完整"
            )
        }
        let semaphore = DispatchSemaphore(value: 0)
        var finalResponse: PhotoImportResponse?
        PhotoImporter.shared.importPhotos(
            requestId: requestId,
            items: items,
            masterAlbumName: masterAlbumName,
            siteAlbumName: siteAlbumName
        ) { response in
            finalResponse = response
            semaphore.signal()
        }
        semaphore.wait()
        return finalResponse ?? PhotoImportResponse(
            ok: false,
            requestId: requestId,
            importedCount: 0,
            duplicateCount: 0,
            failedCount: items.count,
            results: items.map { PhotoResultItem(item: $0, status: "failed", error: "Helper 没有产生结果") },
            error: "Helper 没有产生结果"
        )
    }

    private static func readMessage(from input: FileHandle) -> Data? {
        let header = input.readData(ofLength: 4)
        guard header.count == 4 else { return nil }
        let length = header.withUnsafeBytes { rawBuffer in
            Int(UInt32(littleEndian: rawBuffer.loadUnaligned(as: UInt32.self)))
        }
        guard length > 0, length <= maximumMessageBytes else { return nil }
        let payload = input.readData(ofLength: length)
        guard payload.count == length else { return nil }
        return payload
    }

    private static func writeMessage(_ payload: Data, to output: FileHandle) {
        var length = UInt32(payload.count).littleEndian
        let header = Data(bytes: &length, count: 4)
        try? output.write(contentsOf: header)
        try? output.write(contentsOf: payload)
    }

    private static func encode<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        return try encoder.encode(value)
    }
}
