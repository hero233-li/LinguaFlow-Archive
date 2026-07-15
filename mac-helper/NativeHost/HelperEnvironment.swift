import Foundation

enum HelperEnvironment {
    static let bundleIdentifier = "com.linguaflow.archive.helper"
    static let nativeHostName = "com.linguaflow.archive.helper"
    static let applicationName = "LinguaFlowArchiveHelper.app"
    static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0"

    static var applicationSupportDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("LinguaFlow Archive", isDirectory: true)
    }

    static var installedApplicationURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Applications", isDirectory: true)
            .appendingPathComponent(applicationName, isDirectory: true)
    }
}
