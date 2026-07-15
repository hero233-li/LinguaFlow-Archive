# 网页图片导出第一阶段：最终实施报告

## 1. 报告范围

本报告审查并记录“网页图片导出”第一阶段的最终实现，基线为当前 `main` 分支 `9bb8021` 之后的工作区变更。

2026-07-14 审查后补充：P0/P1 修复已实施，详细逐项记录见 `docs/ai-reviews/image-export-phase-one-review.md`。下文测试和风险结论已同步到审查后的当前状态，Git diff 数字仍保留首次实施提交 `82e0ad7` 的历史统计。

第一阶段只处理网页图片发现、选择与 ZIP 导出，不接入 GitHub、云盘、Native Messaging、macOS Helper 或 PhotoKit。工作区同时包含此前已经确认实施的 Reddit 评论上下文与翻译质量改进；该部分在本文 Git diff 摘要中单独列出，不计入图片导出功能范围。

## 2. 原需求

新增网页图片导出能力，目标流程为：

```text
扫描页面图片
→ 过滤图标、表情、头像
→ 识别原图
→ 图片选择器
→ 下载原图
→ ZIP 导出
```

明确要求：

1. Popup 增加“导出图片”入口，并改善已有翻译、PDF 与导出功能的分组排版；
2. 用户点击后可以先查看候选图片，再选择需要导出的图片；
3. 贴吧正文图片应被发现，头像、表情、图标、编辑器和侧栏图片应被排除；
4. 同一原图对应的多个缩略图不能重复出现；
5. 下载内容必须是原图字节，不能只是页面缩略图；
6. 最终 ZIP 图片数量必须与唯一勾选数量一致；
7. 任一图片失败时不生成静默缺图的不完整 ZIP；
8. 第一阶段不处理 Mac 相册，也不引入 Native Messaging；
9. 保留现有 PDF、翻译和楼中楼能力，不进行无关重构。

第一阶段验收目标：

```text
贴吧正文图片全部发现
缩略图不重复
导出文件为原图
ZIP 文件数与勾选数一致
```

## 3. 最终方案

### 3.1 运行边界

最终采用三个清晰边界：

| 层 | 最终职责 |
| --- | --- |
| Popup | 展示“导出图片”入口，取得当前网页 `tabId`，打开独立图片导出窗口 |
| Content Script | 在原网页上下文中逐屏扫描 DOM，过滤非正文图片，解析并冻结原图候选元数据 |
| Image Export View | 展示候选、管理选择状态、申请图片域名权限、下载并校验原图、生成和保存 ZIP |

Background Service Worker 不参与第一阶段图片下载或 ZIP 生成。图片二进制不通过 Chrome Messaging 传输，消息只传候选元数据与 URL。

### 3.2 页面扫描

- 使用通用长页面滚动容器选择逻辑，支持 `document.scrollingElement` 之外的虚拟滚动容器；
- 逐屏扫描并累计候选，不因虚拟列表卸载 DOM 而删除已发现图片；
- 扫描最多 30 秒、最多 160 步，结束后恢复原滚动位置；
- 贴吧页面优先识别 `.d_post_content`、`.j_d_post_content`、`.pb-rich-text` 等正文区域；
- 排除头像、作者信息、表情、徽章、编辑器、composer、工具栏、按钮和侧栏等区域；
- 贴吧只有在滚动稳定且出现“已加载全部评论”时才标记 `completedFully: true`。

### 3.3 原图解析与去重

原图候选按证据评分，优先级大致为：

```text
data-original / data-full / data-raw
> 直接图片链接的外层 <a href>
> srcset 最大候选
> 贴吧 CDN 原图路径推导
> lazy data-* 属性
> currentSrc / src
```

贴吧的 `/forum/w%3D.../.../文件名` 缩略路径会转换为 `/forum/pic/item/文件名` 原图候选。

展示前按规范化原图 URL 去重，删除只影响尺寸或质量的查询参数，但保留真正不同的 URL。不同 URL 即使可能拥有相同字节，也不会在下载后被静默合并，从而保持“用户看到并选择的唯一候选数 = ZIP 条目数”。

### 3.4 下载、校验和 ZIP

- 按最终选中图片的来源域调用 `chrome.permissions.request()`；
- 最多 4 个并发请求，携带当前会话凭据，并依次尝试原图 URL 与 fallback URL；
- fallback 保留来源和 `original/preview` 等级，明确缩略 URL 只能预览，不能成为 ZIP 成功结果；
- 默认限制为最多 100 张、单图 32 MB、累计 192 MB、单请求 25 秒、整批 120 秒；
- 不只信任响应 `Content-Type`，还检查 JPEG、PNG、GIF、WebP、AVIF、BMP 和 SVG 文件签名；
- 文件名使用稳定序号、楼层号、原文件名和响应 MIME，并清理非法字符；
- 使用 `fflate` 在扩展页面内生成 ZIP；
- 只有 `uniqueSelectedCount === downloadedCount === zippedImageCount` 才生成并保存 ZIP；
- 任一下载失败时抛出带失败项的 `ImageExportError`，不生成部分成功 ZIP；
- 第一阶段继续使用 Blob URL 和 `<a download>` 保存 ZIP，不申请 `downloads` 权限。

### 3.5 内容脚本注入修复

真实测试中曾出现：

```text
Could not establish connection. Receiving end does not exist.
```

根因是 Vite 将 Content Script 共用的去重模块拆成独立 chunk，导致 `assets/content.js` 顶部出现静态 `import`；而 `chrome.scripting.executeScript()` 需要可独立执行的内容脚本文件。

最终处理：

- 扫描侧去重实现隔离在 Content Script 自己的依赖图中；
- 构建后的 `assets/content.js` 不再含静态或动态 import；
- `ensureContentScript()` 在补注入后再次发送 `PING`，确认接收端真实存在；
- 注入失败时显示中文恢复指引，不再直接显示 Chrome 原始连接错误；
- Vite 增加构建期断言，未来只要 Content Script 再次产生分包 import，生产构建会立即失败。

## 4. 修改文件

### 4.1 图片导出核心

| 文件 | 修改目的 |
| --- | --- |
| `image-export.html` | 新增独立图片选择与导出页面入口 |
| `src/image-export/main.tsx` | 挂载 React 图片导出 View |
| `src/image-export/ImageExportView.tsx` | 扫描状态、候选选择、权限、下载、ZIP、错误和连接恢复编排 |
| `src/image-export/image-export.css` | 独立窗口、图片网格、状态与固定操作区排版 |
| `src/image-export/types.ts` | 扫描候选、消息响应、进度、失败和结果 DTO |
| `src/image-export/scanner.ts` | 长页面增量扫描、过滤、候选冻结和扫描完整性状态 |
| `src/image-export/scanner-deduplicate.ts` | Content Script 私有去重，保证注入构建为独立脚本 |
| `src/image-export/sites/tieba.ts` | 贴吧正文识别与头像、表情、编辑器等排除规则 |
| `src/image-export/original-image-resolver.ts` | 原图候选提取、评分、srcset 与贴吧路径处理 |
| `src/image-export/deduplicate.ts` | View/导出侧规范 URL 去重 |
| `src/image-export/filename.ts` | 图片和 ZIP 安全、稳定命名 |
| `src/image-export/exporter.ts` | 域权限、原图抓取、签名校验、并发、ZIP 与原子失败 |

### 4.2 扩展接入

| 文件 | 修改目的 |
| --- | --- |
| `src/popup/Popup.tsx` | 新增图片导出入口并打开独立扩展窗口 |
| `src/popup/popup.css` | 将 PDF 与图片整理为统一导出工具分组 |
| `src/content.ts` | 增加扫描、取消、进度消息和扫描并发保护 |
| `src/content/long-page.ts` | 抽取只读的长页面滚动容器发现与选择逻辑 |
| `src/pdf/print.ts` | 复用滚动容器发现函数；PDF 捕获行为保持不变 |
| `vite.config.ts` | 增加 imageExport 入口及 Content Script 独立构建断言 |
| `package.json` | 增加 `fflate`、`linkedom` 和相关测试脚本 |
| `package-lock.json` | 锁定新增依赖 |

`public/manifest.json` 第一阶段没有增加 `downloads` 或 `nativeMessaging` 权限；现有可选 HTTP/HTTPS host permissions 用于用户确认后的原图请求。

### 4.3 测试与文档

| 文件 | 修改目的 |
| --- | --- |
| `tests/image-export-core.test.ts` | 原图优先级、srcset、贴吧路径、去重和命名测试 |
| `tests/image-export-scanner.test.ts` | 贴吧过滤、重复缩略图、现代 DOM、通用页面和滚动容器测试 |
| `tests/image-export-exporter.test.ts` | 文件签名、ZIP 数量、fallback 与失败原子性测试 |
| `docs/ai-handoff/current-plan.md` | 第一阶段调查、职责边界与实施记录 |
| `docs/ai-reviews/application-link-review.md` | 外部审查意见、接受矩阵与执行记录 |
| `docs/ai-handoff/final-implementation-report.md` | 本最终实施报告 |

### 4.4 同一工作区中此前已确认的翻译改进

| 文件 | 修改目的 |
| --- | --- |
| `src/content/social/reddit.ts` | 提取 Reddit 评论真实父子关系和深度上下文 |
| `src/content/page.ts` | 接入 Reddit 上下文并统一批处理并发上限 |
| `tests/reddit-context.test.ts` | 覆盖顶层、嵌套和重复 wrapper 的父级判断 |

## 5. 最终调用链

### 5.1 扫描与选择

```text
用户点击 Popup“导出图片”
→ Popup.openImageExport()
→ chrome.tabs.query(active tab)
→ chrome.runtime.getURL(image-export.html?tabId=...)
→ chrome.windows.create()
→ image-export/main.tsx
→ ImageExportView.useEffect()
→ ensureContentScript(tabId)
   ├── chrome.tabs.sendMessage(PING)
   └── 无接收端时：chrome.scripting.executeScript(assets/content.js)
       → 再次 PING 验证
→ chrome.tabs.sendMessage(SCAN_PAGE_IMAGES)
→ content.ts / installMessageHandler()
→ scanPageImages()
→ getPrimaryLongPageScrollTarget()
→ 逐屏 collectImageCandidates()
→ classifyImageElement()
→ Tieba 站点过滤规则
→ snapshotImageElement()
→ resolveOriginalImage()
→ deduplicateScannedImageCandidates()
→ sendResponse({ ok: true, candidates, completedFully, ... })
→ ImageExportView 展示候选
→ 用户全选、取消或逐项选择
```

### 5.2 原图下载与 ZIP

```text
用户点击“导出 N 张原图 ZIP”
→ ImageExportView.exportSelected()
→ requestImageHostPermissions(selectedCandidates)
→ chrome.permissions.request({ origins })
→ createImageZip()
→ deduplicateImageCandidates()
→ 最多 4 个 downloadOriginalImage() worker
→ fetch(originalUrl/fallbackUrl, credentials: include)
→ HTTP、非空字节和图片签名校验
→ createImageFileName()
→ 校验全部候选均成功
→ fflate.zipSync(images/*)
→ 校验 ZIP 条目数
→ saveImageZip()
→ URL.createObjectURL(zipBlob)
→ <a download>.click()
→ UI 显示 N/N 成功
```

### 5.3 取消与失败

```text
关闭导出 View
→ AbortController.abort()
→ chrome.tabs.sendMessage(CANCEL_IMAGE_SCAN)
→ Content Script 中止扫描并恢复原滚动位置

任一图片下载失败
→ ImageExportError(failures)
→ 不创建 ZIP
→ View 显示失败图片和原因
```

## 6. 数据库变化

第一阶段没有新增或修改数据库模型、表、对象仓库或迁移。

现有持久化保持不变：

- `chrome.storage.local`：扩展设置、余额缓存和翻译用量；
- IndexedDB `deepseek-translator-cache` / `translations`：只保存翻译缓存；
- 图片候选、选中集合、原图字节和 ZIP Blob：只存在于当前导出会话内，结束后释放；
- 没有记录图片导出历史，也没有跨会话重复检测数据库。

## 7. 测试结果

最终验证命令与结果：

| 检查 | 结果 |
| --- | --- |
| `npm run test:image-export` | 30/30 通过 |
| `npm run test:quality` | 11/11 通过 |
| `npm run typecheck` | 通过 |
| `npm run build` | 通过，Vite 60 modules transformed |
| Content Script 独立性检查 | `assets/content.js` 静态 import 数量 0 |
| `git diff --check` | 通过 |

图片导出测试覆盖：

- 明确原图属性优先于缩略图；
- `srcset` 最大候选；
- 贴吧缩略路径推导为原图路径；
- URL 尺寸参数去重；
- MIME 驱动的安全文件名；
- 非图片响应拒绝；
- 唯一勾选数与 ZIP 条目数一致；
- 原图失败后的 fallback；
- 单图失败时整批不生成 ZIP；
- 贴吧头像、表情、工具栏过滤；
- 重复缩略图合并；
- 当前 `.pb-rich-text` 结构；
- 通用页面内容区过滤；
- 内层长页面滚动容器选择。

## 8. 已知风险

1. 仍需在安装并重新加载最新 `dist` 后，用包含多张正文图片的真实贴吧帖子完成端到端 ZIP 人工验收；当前自动测试覆盖模拟 DOM 和响应字节。
2. 部分图片 CDN 可能依赖 Referer、短期签名或特殊 Cookie；当前使用 host permission 与 `credentials: include`，但无法保证所有 CDN 都允许扩展页面 fetch。
3. `blob:` URL 属于原网页上下文，独立扩展页面通常无法直接复用；当前会进入明确失败或 fallback，不做跨上下文 Blob 搬运。
4. 第一阶段不扫描 CSS `background-image`、Canvas、视频 poster；核心范围是 `<img>` 及其原图属性/链接。
5. 通用网站只有 `src/currentSrc` 且没有显式原图证据时，无法绝对保证存在更高分辨率的隐藏原图。
6. 30 秒扫描上限可能在极长、加载极慢的虚拟列表中返回 `completedFully: false`；UI 会明确提示页面可能尚未完全加载。
7. ZIP 仍在扩展页面内存中一次性生成，但已限制最多 100 张、单图 32 MB、累计下载 192 MB；达到门槛会在 `zipSync()` 前失败。边界以内仍可能出现下载字节、ZIP 字节和 Blob 同时驻留的峰值内存。
8. 第一阶段没有跨会话导出记录，因此只保证单次候选列表和 ZIP 内不重复，不保证用户多次导出后文件系统中没有重复文件。
9. 版本号仍为 `2.17.0`；本报告不擅自提升版本号。
10. macOS 相册、Native Messaging、下载实际路径和 PhotoKit 权限均不属于第一阶段，尚未实现。

## 9. Git diff 摘要

相对 `main@9bb8021`，本次待提交内容分为：

1. 图片导出第一阶段：独立 View、扫描器、原图解析、过滤、去重、下载、签名校验、ZIP、Popup 接入和 Content Script 消息链；
2. 内容脚本注入修复：阻止 Vite 为可注入脚本生成静态/动态 import，并增加注入后二次连接验证；
3. 测试：14 项图片导出测试和 3 项 Reddit DOM 上下文测试；
4. 此前确认的 Reddit 翻译上下文、批处理并发改进；
5. 调查、审查和最终实施文档；
6. 依赖：新增 `fflate` 与测试用 `linkedom`。

明确不提交：

- `.idea/` IDE 本地配置；
- `dist/` 构建产物（当前由 `.gitignore` 排除）；
- 任何密钥、Cookie、下载文件或用户图片。

暂存区最终统计：

```text
29 files changed, 3663 insertions(+), 175 deletions(-)
```

其中新增 20 个文件、修改 9 个文件；`.idea/` 保持未跟踪且未进入提交。暂存区已通过 `git diff --cached --check`，并检查了常见私钥及 API Key 模式，未发现敏感凭据。

## 10. 第一阶段结论

第一阶段代码链路已完整实现，自动测试、类型检查、生产构建和 Content Script 独立注入门槛均通过。当前剩余工作不是继续扩大功能，而是由安装了最新 `dist` 的 Chrome 在真实多图页面上完成一次最终人工验收。Mac 相册应作为独立第二阶段设计和实施，不应回填进本阶段 ZIP 链路。
