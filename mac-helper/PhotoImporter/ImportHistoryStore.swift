import Foundation

struct ImportedAssetRecord: Codable {
    let sha256: String
    let assetLocalIdentifier: String
    let sourceUrl: String
    let importedAt: Date
}

struct ImportHistoryEntry: Codable {
    let requestId: String
    let itemId: String
    let sha256: String
    let fileName: String
    let sourceUrl: String
    let albumName: String
    let status: String
    let assetLocalIdentifier: String?
    let error: String?
    let importedAt: Date
}

private struct ImportHistoryState: Codable {
    var assetsByHash: [String: ImportedAssetRecord] = [:]
    var entries: [ImportHistoryEntry] = []
}

final class ImportHistoryStore {
    static let shared = ImportHistoryStore()
    private let lock = NSLock()
    private var state: ImportHistoryState
    private let storeURL: URL

    private init() {
        storeURL = HelperEnvironment.applicationSupportDirectory.appendingPathComponent("photo-import-history.json")
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        if let data = try? Data(contentsOf: storeURL), let decoded = try? decoder.decode(ImportHistoryState.self, from: data) {
            state = decoded
        } else {
            state = ImportHistoryState()
        }
    }

    var entryCount: Int { locked { state.entries.count } }

    func asset(for sha256: String) -> ImportedAssetRecord? {
        locked { state.assetsByHash[sha256] }
    }

    func recordAsset(_ record: ImportedAssetRecord) {
        lockedMutation {
            state.assetsByHash[record.sha256] = record
            persistLocked()
        }
    }

    func append(_ entry: ImportHistoryEntry) {
        lockedMutation {
            state.entries.insert(entry, at: 0)
            if state.entries.count > 2_000 { state.entries.removeLast(state.entries.count - 2_000) }
            persistLocked()
        }
    }

    func recentEntries(limit: Int) -> [ImportHistoryEntry] {
        locked { Array(state.entries.prefix(limit)) }
    }

    private func persistLocked() {
        do {
            try FileManager.default.createDirectory(at: HelperEnvironment.applicationSupportDirectory, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(state).write(to: storeURL, options: .atomic)
        } catch {
            FileHandle.standardError.write(Data("History write failed: \(error)\n".utf8))
        }
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    private func lockedMutation(_ body: () -> Void) {
        lock.lock()
        defer { lock.unlock() }
        body()
    }
}
