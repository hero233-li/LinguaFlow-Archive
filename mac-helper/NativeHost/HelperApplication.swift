import AppKit
import Photos

enum HelperApplication {
    static func run() {
        let application = NSApplication.shared
        let delegate = HelperApplicationDelegate()
        application.delegate = delegate
        application.setActivationPolicy(.regular)
        application.run()
    }
}

final class HelperApplicationDelegate: NSObject, NSApplicationDelegate {
    private var window: NSWindow?
    private let statusLabel = NSTextField(labelWithString: "")

    func applicationDidFinishLaunching(_ notification: Notification) {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 330),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "LinguaFlow Archive Helper"
        window.center()
        window.contentView = buildContentView()
        window.makeKeyAndOrderFront(nil)
        NSApplication.shared.activate(ignoringOtherApps: true)
        self.window = window
        refreshStatus()
    }

    private func buildContentView() -> NSView {
        let title = NSTextField(labelWithString: "将网页原图导入 Mac 相册")
        title.font = .systemFont(ofSize: 24, weight: .bold)
        let detail = NSTextField(wrappingLabelWithString: "Helper 使用 PhotoKit 写入“LinguaFlow Archive”和网站专属相簿，并通过 SHA-256 防止重复导入。")
        detail.textColor = .secondaryLabelColor
        statusLabel.textColor = .secondaryLabelColor
        let installButton = NSButton(title: "安装 Helper", target: self, action: #selector(installHelper))
        installButton.bezelStyle = .rounded
        installButton.keyEquivalent = "\r"
        let uninstallButton = NSButton(title: "卸载 Helper", target: self, action: #selector(uninstallHelper))
        uninstallButton.bezelStyle = .rounded
        let buttonRow = NSStackView(views: [installButton, uninstallButton])
        buttonRow.orientation = .horizontal
        buttonRow.spacing = 12
        let stack = NSStackView(views: [title, detail, statusLabel, buttonRow])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 18
        stack.translatesAutoresizingMaskIntoConstraints = false
        let container = NSView()
        container.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 36),
            stack.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -36),
            stack.topAnchor.constraint(equalTo: container.topAnchor, constant: 42),
        ])
        return container
    }

    @objc private func installHelper() {
        let alert = NSAlert()
        alert.messageText = "输入 Chrome 扩展 ID"
        alert.informativeText = "可在 chrome://extensions 的译流归档卡片中找到 32 位 ID。"
        let field = NSTextField(string: UserDefaults.standard.string(forKey: "extensionId") ?? "")
        field.placeholderString = "例如 abcdefghijklmnopqrstuvwxyzabcdef"
        field.frame = NSRect(x: 0, y: 0, width: 360, height: 24)
        alert.accessoryView = field
        alert.addButton(withTitle: "安装")
        alert.addButton(withTitle: "取消")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        do {
            try HelperInstaller.install(extensionId: field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines))
            showResult(title: "安装完成", message: "请回到扩展页面点击“检查”。首次导入时 macOS 会请求照片权限。")
        } catch {
            showResult(title: "安装失败", message: error.localizedDescription)
        }
        refreshStatus()
    }

    @objc private func uninstallHelper() {
        do {
            try HelperInstaller.removeRegistrations()
            showResult(title: "已卸载", message: "Native Messaging 注册已删除。关闭本程序后可以移除应用。")
        } catch {
            showResult(title: "卸载失败", message: error.localizedDescription)
        }
        refreshStatus()
    }

    private func refreshStatus() {
        statusLabel.stringValue = "照片权限：\(PhotoImporter.authorizationDescription)  ·  导入历史：\(ImportHistoryStore.shared.entryCount) 条  ·  Helper v\(HelperEnvironment.version)"
    }

    private func showResult(title: String, message: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = message
        alert.runModal()
    }
}
