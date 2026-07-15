# LinguaFlow Archive Helper

macOS Helper 通过 Chrome Native Messaging 接收本地暂存图片路径，并使用 PhotoKit 导入“照片”。

## 用户安装（不需要 Xcode）

1. 打开项目的 [GitHub Releases](https://github.com/hero233-li/LinguaFlow-Archive/releases)。
2. 下载 `LinguaFlowArchiveHelper-macos.zip` 并解压。
3. 打开 Helper；如果 macOS 阻止首次打开，在 Finder 中右键应用并选择“打开”。
4. 点击“安装 Helper”，输入 `chrome://extensions/` 中显示的扩展 ID。
5. 回到扩展的图片导出页点击“检查”。

GitHub Actions 使用带 Xcode 的 macOS Runner 生成预构建应用，最终用户无需安装 Xcode。

## 开发者从源码安装

在仓库根目录运行：

```bash
./mac-helper/scripts/build-and-install.sh <Chrome 扩展 ID>
```

脚本会生成并安装：

- `~/Applications/LinguaFlowArchiveHelper.app`
- Chrome / Chromium / Edge 的 Native Messaging Host manifest

首次导入时需要允许 Helper 访问“照片”。

## 发布预构建版本

推送 `helper-v*` 标签会自动构建并发布 ZIP 与 SHA-256 文件。例如：

```bash
git tag helper-v1.0.0
git push origin helper-v1.0.0
```

也可以在 GitHub Actions 中手动运行 `Build Mac Helper`，先取得构建产物而不创建 Release。

## 相簿和去重

每张图片同时加入：

- `LinguaFlow Archive`
- `LinguaFlow Archive · Reddit`、`LinguaFlow Archive · 贴吧`或当前网站相簿

Helper 会重新计算文件 SHA-256，并将哈希、PhotoKit local identifier 和导入历史保存到：

`~/Library/Application Support/LinguaFlow Archive/photo-import-history.json`

已经存在且仍能在照片图库中找到的哈希不会再次创建资源。

## 卸载

可以在扩展图片页面点击“卸载 Helper”，或运行：

```bash
./mac-helper/scripts/uninstall.sh
```
