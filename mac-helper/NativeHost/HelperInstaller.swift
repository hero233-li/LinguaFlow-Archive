import Foundation

enum HelperInstaller {
    private static let browserManifestDirectories = [
        "Library/Application Support/Google/Chrome/NativeMessagingHosts",
        "Library/Application Support/Chromium/NativeMessagingHosts",
        "Library/Application Support/Microsoft Edge/NativeMessagingHosts",
    ]

    static func install(extensionId: String) throws {
        guard extensionId.range(of: "^[a-p]{32}$", options: .regularExpression) != nil else {
            throw InstallerError.invalidExtensionId
        }
        let fileManager = FileManager.default
        let sourceApplication = Bundle.main.bundleURL.standardizedFileURL
        let installedApplication = HelperEnvironment.installedApplicationURL.standardizedFileURL
        try fileManager.createDirectory(at: installedApplication.deletingLastPathComponent(), withIntermediateDirectories: true)
        if sourceApplication != installedApplication {
            if fileManager.fileExists(atPath: installedApplication.path) {
                try fileManager.removeItem(at: installedApplication)
            }
            try fileManager.copyItem(at: sourceApplication, to: installedApplication)
        }
        let executable = installedApplication
            .appendingPathComponent("Contents/MacOS/LinguaFlowArchiveHelper")
            .path
        let manifest: [String: Any] = [
            "name": HelperEnvironment.nativeHostName,
            "description": "LinguaFlow Archive PhotoKit native host",
            "path": executable,
            "type": "stdio",
            "allowed_origins": ["chrome-extension://\(extensionId)/"],
        ]
        let data = try JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted, .sortedKeys])
        for relativeDirectory in browserManifestDirectories {
            let directory = fileManager.homeDirectoryForCurrentUser.appendingPathComponent(relativeDirectory, isDirectory: true)
            try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: directory.appendingPathComponent("\(HelperEnvironment.nativeHostName).json"), options: .atomic)
        }
        UserDefaults.standard.set(extensionId, forKey: "extensionId")
    }

    static func removeRegistrations() throws {
        let fileManager = FileManager.default
        for relativeDirectory in browserManifestDirectories {
            let manifest = fileManager.homeDirectoryForCurrentUser
                .appendingPathComponent(relativeDirectory, isDirectory: true)
                .appendingPathComponent("\(HelperEnvironment.nativeHostName).json")
            if fileManager.fileExists(atPath: manifest.path) { try fileManager.removeItem(at: manifest) }
        }
    }

    static func removeInstalledApplicationIfNeeded() throws {
        let installed = HelperEnvironment.installedApplicationURL.standardizedFileURL
        if FileManager.default.fileExists(atPath: installed.path) {
            try FileManager.default.removeItem(at: installed)
        }
    }
}

enum InstallerError: LocalizedError {
    case invalidExtensionId

    var errorDescription: String? {
        switch self {
        case .invalidExtensionId: return "扩展 ID 必须是 32 位小写字母"
        }
    }
}
