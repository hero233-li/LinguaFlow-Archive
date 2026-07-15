import Foundation

let arguments = CommandLine.arguments
if let installIndex = arguments.firstIndex(of: "--install"), arguments.indices.contains(installIndex + 1) {
    do {
        try HelperInstaller.install(extensionId: arguments[installIndex + 1])
        print("LinguaFlow Archive Helper installed")
    } catch {
        FileHandle.standardError.write(Data("Install failed: \(error.localizedDescription)\n".utf8))
        exit(1)
    }
} else if arguments.contains("--uninstall") {
    do {
        try HelperInstaller.removeRegistrations()
        try HelperInstaller.removeInstalledApplicationIfNeeded()
        print("LinguaFlow Archive Helper uninstalled")
    } catch {
        FileHandle.standardError.write(Data("Uninstall failed: \(error.localizedDescription)\n".utf8))
        exit(1)
    }
} else if arguments.dropFirst().contains(where: { $0.hasPrefix("chrome-extension://") }) {
    NativeMessagingHost.run()
} else {
    HelperApplication.run()
}
