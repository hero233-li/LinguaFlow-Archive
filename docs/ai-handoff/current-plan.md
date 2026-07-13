# 网页图片导出第一阶段：调用链调查与实施记录

## 0. 文档范围

本阶段已按 2026-07-13 审查结论实施“网页图片导出”，未接入 macOS 相册、GitHub 上传或其他云端服务。

实施状态：

- 已新增独立 `ImageExportView`，Popup 只负责打开；
- Content Script 只负责长页面 DOM 扫描和候选元数据；
- View 负责可选域权限、原图 fetch、响应签名校验、ZIP 和保存；
- Background、数据库、PDF 原图 resolver 和 Manifest 权限保持不变；
- 已通过 14 项图片导出测试、11 项翻译/Reddit 测试、类型检查和生产构建；
- 以下第 1～3 节保留实施前调查基线，第 4 节以后描述最终采用的职责边界。

目标流程：

```text
扫描页面图片
→ 过滤图标、表情、头像
→ 识别原图
→ 图片选择器
→ 下载原图
→ ZIP 导出
```

第一阶段验收以贴吧真实页面为主：

- 正文图片全部发现；
- 同一图片的缩略图不重复出现；
- ZIP 内是原图，不是网页缩略图；
- ZIP 文件数与用户最终勾选数一致；
- 不修改或复用 macOS 相册能力。

## 1. 当前系统形态

本仓库是 Manifest V3 Chrome 扩展，不是传统前后端应用。不存在服务端 Controller、Serializer、任务队列、ORM 或业务数据库。

当前主要运行环境：

| 环境 | 入口 | 职责 |
| --- | --- | --- |
| React Popup | `popup.html` → `src/popup/main.tsx` → `src/popup/Popup.tsx` | 用户操作入口、状态展示、向活动标签页发消息 |
| Content Script | `src/content.ts` | 页面 DOM 权限、翻译与 PDF 消息路由 |
| Image Export View | `image-export.html` → `src/image-export/main.tsx` → `src/image-export/ImageExportView.tsx` | 图片选择、权限、原图下载、校验、ZIP 和保存 |
| Background Service Worker | `src/background.ts` | 翻译 API、余额、缓存、动态内容脚本注册 |
| PDF 子系统 | `src/pdf/index.ts`、`src/pdf/tieba.ts`、`src/pdf/print.ts` | 长页面加载、贴吧楼层捕获、打印页面生成 |
| Chrome Storage | `chrome.storage.local` | 设置、余额缓存、翻译用量 |
| IndexedDB | `deepseek-translator-cache/translations` | 仅保存翻译缓存，与图片无关 |

Vite 当前有五个构建入口：`popup`、`options`、`imageExport`、`background`、`content`。

扩展当前权限只有：

```json
"permissions": ["activeTab", "scripting", "storage"]
```

当前没有 `downloads` 权限；虽声明了 `http://*/*` 和 `https://*/*` 可选站点权限，但没有图片 CDN 权限申请流程。

## 2. 当前真实调用链

### 2.1 前端请求入口

当前 Popup 中与导出最接近的入口只有 PDF：

```text
Popup.tsx
└── “导出 PDF”按钮
    └── exportPagePdf()
        ├── getActiveTabId()
        ├── ensureContentScript(tabId)
        └── chrome.tabs.sendMessage(tabId, {
              type: "EXPORT_PAGE_PDF"
            })
```

图片导出目前没有按钮、状态、消息类型或请求入口。

### 2.2 Content Script 路由

`src/content.ts` 中的 `installMessageHandler()` 接收 Popup 消息。

现有 PDF 链路：

```text
EXPORT_PAGE_PDF
→ pdfExporting 并发保护
→ preparePagePdfExport()
→ sendResponse({ ok, ...result })
```

不存在以下消息：

- `SCAN_PAGE_IMAGES`；
- `EXPORT_SELECTED_IMAGES`；
- `CANCEL_IMAGE_EXPORT`；
- 图片扫描或导出进度消息。

### 2.3 PDF/贴吧图片链路

现有图片识别只服务于 PDF：

```text
preparePagePdfExport()
→ loadLongPageForPdf()
→ capturePagePdfSections()
→ createStaticPdfSection()
→ createTiebaPrintContent()
→ getTiebaPrintableImageUrl()
→ 生成 print-content-image
→ 浏览器 window.print()
```

`getTiebaPrintableImageUrl()` 当前候选顺序：

```text
data-original
→ data-src
→ data-url
→ data-lazy-src
→ currentSrc
→ src
→ 外层 a[href]
```

这段逻辑不能直接作为第一阶段原图解析器，原因是：

1. `currentSrc` 和 `src` 位于外层原图链接之前，可能提前返回缩略图；
2. 没有解析 `srcset` 中最大候选；
3. 没有贴吧 CDN URL 的尺寸参数归一化；
4. 只通过扩展名、`data:`、`blob:` 判断是否为图片；
5. 没有通过响应 MIME、像素或字节数验证原图；
6. 没有通用去重；
7. 过滤逻辑与 PDF 正文排除区域耦合，不能直接覆盖通用网页扫描。

### 2.4 View

当前 View 是单一 `Popup.tsx`：

- 固定最小宽度约 390px；
- `body` 最大高度 600px；
- 上部是语言和显示模式；
- 中部是翻译状态与按钮；
- PDF 使用单独卡片；
- 下部是余额和用量统计。

目前没有：

- 图片网格；
- 全选/反选；
- 原图状态标识；
- 扫描、下载、压缩进度；
- 单图失败原因；
- ZIP 结果展示。

在 390×600 的 Popup 中直接塞入大量图片会造成空间、生命周期和误关闭问题。推荐让 Popup 只增加“图片导出”入口，点击后打开独立扩展页面或扩展弹窗窗口作为图片选择器。

### 2.5 Serializer

仓库不存在自定义 Serializer。

现有跨环境数据使用 Chrome Messaging 的 structured clone：

```text
React 对象
→ chrome.tabs.sendMessage
→ Content Script Listener
→ sendResponse
→ React PageResponse
```

图片阶段应在 `src/image-export/types.ts` 定义明确 DTO，避免在 View 和 Content Script 中重复声明匿名类型。建议至少包含：

```ts
type ImageCandidate = {
  id: string
  previewUrl: string
  originalUrl: string
  sourceUrl: string
  srcset: string[]
  alt: string
  renderedWidth: number
  renderedHeight: number
  naturalWidth: number
  naturalHeight: number
  sourcePath: string
  sourceKind: 'content' | 'avatar' | 'emoji' | 'icon' | 'unknown'
  resolutionEvidence: string[]
  selectedByDefault: boolean
}
```

消息中只传元数据和 URL，不应传图片二进制。

### 2.6 Task

仓库没有独立 Task/Job 层或持久任务队列。

当前所谓任务只是：

- React 事件中的异步函数；
- Content Script 内 Promise；
- `setTimeout`、`AbortController`；
- Background Service Worker 的消息回调。

图片导出只需要由 View 管理简单状态，不建立 Task/Job 类：

```ts
type ExportStatus = 'scanning' | 'ready' | 'exporting' | 'success' | 'error'
type ExportPhase = 'permission' | 'downloading' | 'zipping' | 'saving'
```

不建议让长时间 ZIP 任务只依赖浏览器工具栏 Popup，因为 Popup 失焦后会销毁。推荐在独立扩展页面中执行选择、下载和压缩；Content Script 只负责 DOM 扫描。

### 2.7 Service

仓库没有命名为 Service 的业务层。

当前实际服务职责分布：

- `src/background.ts`：外部翻译 API 和缓存服务；
- `src/pdf/index.ts`：PDF 导出编排服务；
- `src/pdf/tieba/content.ts`：贴吧打印内容和图片 URL 候选解析。

图片第一阶段建议形成以下逻辑服务：

| 文件 | 职责 |
| --- | --- |
| `src/image-export/scanner.ts` | 扫描 DOM、识别正文区域、增量收集长页面图片 |
| `src/image-export/original-image-resolver.ts` | 生成、排序和解释原图候选，不负责 UI |
| `src/image-export/deduplicate.ts` | 合并同一 DOM 图片候选、规范化原图 URL 并按规范 URL 去重 |
| `src/image-export/filename.ts` | 安全文件名、扩展名、序号和冲突处理 |
| `src/image-export/types.ts` | 消息 DTO、候选、进度、失败结果 |

下载、ZIP 和 View 编排不适合塞进以上纯函数文件，预计还需要独立 View/入口或导出编排文件，见第 6 节。

### 2.8 数据库模型

没有图片数据库模型。

现有 IndexedDB 只有：

```text
database: deepseek-translator-cache
store: translations
record: { key, text, updatedAt }
```

第一阶段不建议新增图片数据库：

- 扫描结果只在当前导出会话内存在；
- ZIP 完成后释放 Blob 和 ArrayBuffer；
- 不保存网页 Cookie、图片二进制或长期 URL 历史；
- URL 去重集合只保存在内存。

如后续需要跨会话“已导出”标识，再单独设计 IndexedDB，不纳入第一阶段。

### 2.9 外系统调用

当前外部系统：

- DeepSeek API；
- Microsoft Translator API；
- Chrome Storage/Permissions/Scripting/Tabs；
- 页面 DOM；
- 浏览器打印系统。

图片第一阶段新增外部边界：

1. 页面和 CDN 图片 URL；
2. `chrome.permissions.request()`：按所选图片来源域申请可选 host permission；
3. `fetch()`：获取原图字节；
4. ZIP 库：建议使用轻量 `fflate`，当前仓库没有 ZIP 依赖；
5. 独立 View 通过 Blob URL 和临时 `<a download>` 触发 ZIP 保存。

第一阶段不增加 `downloads` 权限，Background Service Worker 不参与图片下载或 ZIP。

第一阶段不调用：

- GitHub API；
- PhotoKit/macOS 相册；
- Google Drive/Dropbox；
- S3、R2、OSS 或 COS。

### 2.10 现有测试

仓库当前有：

```text
tests/translation-quality.test.ts
tests/reddit-context.test.ts
```

它们测试翻译质量路由、术语保护、质量门槛以及 Reddit 评论 DOM 父子上下文，与图片导出无关。

当前没有：

- Popup 组件测试；
- Content Script 消息测试；
- PDF 测试；
- 贴吧 DOM fixture；
- 图片候选解析测试；
- 图片过滤测试；
- 去重测试；
- 文件名测试；
- ZIP 内容测试；
- 原图与缩略图回归测试。

## 3. 当前存在的问题

### 3.1 产品与布局

1. Popup 将翻译、PDF、余额统计按时间追加，没有清晰的“翻译”和“导出”功能分组。
2. PDF 是单独卡片，新图片功能如果继续追加卡片，会进一步拉长 Popup。
3. 图片选择器不适合放在现有 390px 宽、600px 高的工具栏 Popup 内。
4. `status`、`message`、`progress` 是翻译和 PDF 共用状态；新增图片导出后容易相互覆盖。

### 3.2 图片发现

1. 当前没有通用网页扫描器。
2. PDF 图片只从已捕获的内容区生成，不能作为独立候选列表返回。
3. 虚拟滚动或长贴吧页面中，未挂载到 DOM 的图片不会被普通 `querySelectorAll('img')` 发现。
4. “贴吧正文图片全部发现”意味着必须增量滚动和持续收集，不能只扫描当前视口。
5. 当前没有区分正文图、头像、表情、图标、广告和 UI 装饰图的统一模型。

### 3.3 原图识别

1. 当前函数可能在发现外层原图链接前就返回 `currentSrc` 缩略图。
2. 未读取完整 `srcset`。
3. 未记录候选来源和置信度，UI 无法解释“为什么认为这是原图”。
4. 未验证响应 MIME、实际尺寸或字节数。
5. 未处理同一 CDN 的尺寸参数变体。
6. `blob:` 和 `data:` 图片需要在独立 View 的导出链路中单独处理，不能假设普通远程 URL fetch。

### 3.4 去重

1. 没有 URL 规范化。
2. 同一图片可能通过 `src`、`srcset`、`data-original` 和 `<a href>` 多次出现。
3. 相同原图可能有不同带签名或尺寸参数的 CDN URL。
4. 第一阶段必须在选择器展示前完成规范 URL 去重；不同规范 URL 即使下载后内容相同，也不能静默删除 ZIP 条目，否则会破坏“勾选数 = ZIP 图片数”。

### 3.5 下载和 ZIP

1. 没有 ZIP 依赖。
2. 没有按图片 CDN 域名申请权限的流程。
3. Popup 生命周期不适合下载大量原图并压缩。
4. 没有失败重试、并发限制和取消机制。
5. 没有保证“勾选数 = 下载成功数 = ZIP 文件数”的原子门槛。

### 3.6 测试与可观测性

1. 没有贴吧页面 DOM fixture。
2. 没有原图/缩略图对照 fixture。
3. 没有 ZIP 清单验证。
4. 没有日志字段记录候选 URL、解析证据和过滤原因。

## 4. 建议修改方案

### 4.1 推荐目标调用链

```text
Popup “导出图片”
→ 打开独立 Image Export View（携带 tabId）
→ View 请求 Content Script: SCAN_PAGE_IMAGES
→ scanner.ts 增量扫描当前 DOM/长页面
→ original-image-resolver.ts 生成原图候选与证据
→ deduplicate.ts 进行候选级去重
→ Content Script 返回 ImageCandidate[]
→ View 展示唯一候选并允许勾选
→ 用户点击“导出 ZIP”
→ 请求所选原图来源域权限
→ 限制并发下载原图
→ 校验 MIME/状态/字节
→ filename.ts 生成最终文件名
→ fflate 生成 ZIP Blob
→ View 使用 Blob URL 和 <a download> 触发保存
→ 校验勾选数、下载成功数和 ZIP 图片数三者一致
```

固定职责边界：Popup 只打开 View；Content Script 只扫描 DOM 并返回元数据；Image Export View 负责权限、下载、校验、ZIP 和保存；Background 不参与图片导出。

### 4.2 扫描策略

`scanner.ts` 建议分为通用规则和贴吧规则。

通用规则：

- 扫描 `img`；
- 记录 `src`、`currentSrc`、`srcset`、常见 `data-*`、外层链接；
- 记录渲染尺寸和 natural 尺寸；
- 排除隐藏节点、浏览器插件 UI、SVG icon、按钮内小图；
- 不因图片当前未加载就直接丢弃含 `data-original` 的节点。

贴吧规则：

- 优先限定在帖子正文、楼层正文和楼中楼正文内容区域；
- 明确排除楼层作者头、回复作者头、编辑器、composer、工具栏和侧栏；
- 使用楼层号和 DOM 路径记录来源；
- 对虚拟滚动执行与 PDF Phase A 类似的“逐屏扫描并冻结候选”；
- 每个滚动窗口增量合并，不因 DOM 卸载删除已发现候选；
- 扫描完成后恢复原滚动位置；
- 保留独立硬超时，不能无限滚动。

### 4.3 过滤策略

过滤不能只使用尺寸阈值，否则可能漏掉小尺寸但合法的正文图。

优先级：

```text
内容区域身份
> 明确头像/表情/UI 排除证据
> 元素属性和 class
> 图片尺寸
> URL/域名特征
```

每个过滤项应保留 `filterReason`，调试时可以输出：

```json
{
  "sourcePath": "...",
  "url": "...",
  "classification": "avatar",
  "filterReason": "inside-floor-author-header"
}
```

选择器默认只展示正文图片，可提供“显示已过滤图片”调试开关，但不纳入普通用户主流程。

### 4.4 原图解析策略

`original-image-resolver.ts` 不应返回遇到的第一个合法 URL，而应对全部候选评分。

推荐候选优先级：

```text
明确 data-original/data-full/data-raw
> 指向图片文件的外层链接
> srcset 最大 width/density 候选
> 贴吧站点特定原图 URL
> data-src/data-url/data-lazy-src
> currentSrc/src
```

候选评分证据：

- 是否明确标注 original/full/raw；
- `srcset` 的宽度或 DPR；
- URL 是否包含 thumbnail、small、resize、width、quality 等缩略标记；
- URL 是否与已知贴吧原图 host/path 匹配；
- natural 尺寸与渲染尺寸；
- 外层链接是否直接指向图片。

下载后必须验证：

- HTTP 成功；
- `Content-Type` 是允许的图片类型，或文件签名可识别；
- 实际字节非空；
- 必要时解码尺寸；
- 若原图候选下载失败，可回退到下一个候选，但结果必须标记为 fallback。

### 4.5 候选级 URL 去重

候选级去重：

- 解析绝对 URL；
- 删除仅影响缩放/质量的参数；
- 统一协议、host 大小写和安全路径；
- 合并同一 DOM 图片产生的多个候选；
- 原图 URL 相同只展示一次。

第一阶段不做内容级 SHA-256 删除。不同规范 URL 即使响应字节相同，也按用户在选择器中看到的两个候选分别导出。未来如要内容合并，必须在 UI 中明确提示并由用户确认。

### 4.6 文件名和 ZIP

文件名格式建议：

```text
001-floor-03-原始文件名.jpg
002-floor-49-image.webp
003-reply-floor-49-01.png
```

规则：

- 序号稳定；
- 扩展名优先使用响应 MIME，其次使用 URL；
- 清理 `/\\:*?"<>|`、控制字符和过长名称；
- 同名追加短哈希；
- 不把含鉴权参数的完整 URL写入文件名。

ZIP 只包含：

```text
images/*.jpg|png|webp|gif|avif
```

### 4.7 View 与 Popup 排版

Popup 只做功能入口重组：

```text
翻译
├── 翻译当前页面
├── 重新翻译
└── 恢复原文

导出
├── 长页面 PDF
└── 页面图片
```

PDF 和图片使用同一组导出卡片样式，避免第三个功能继续垂直堆叠。

图片选择器推荐独立扩展页面/窗口：

- 顶部：页面标题、发现数量、全选/取消；
- 中部：响应式图片网格；
- 图片卡：预览、尺寸、来源、原图状态、复选框；
- 底部固定栏：已选数量、预计大小、导出 ZIP、取消；
- 独立显示扫描、下载和压缩进度；
- 关闭前如果任务进行中需要确认。

### 4.8 错误与完整性门槛

导出结果建议：

```ts
type ImageExportResult = {
  requestedCount: number
  uniqueSelectedCount: number
  downloadedCount: number
  zippedImageCount: number
  duplicateCount: number
  failed: Array<{ id: string; url: string; reason: string }>
}
```

规则：

- `uniqueSelectedCount === downloadedCount === zippedImageCount` 才显示完整成功；
- 任一图片失败就不生成 ZIP，显示失败项，让用户重试或取消勾选后重新导出；第一阶段不做部分成功 ZIP；
- ZIP 生成后可在测试中读取中央目录，验证实际条目数量；
- 日志不能记录 Cookie、Authorization 或完整敏感签名参数。

## 5. 预计修改文件

### 5.1 必须新增

```text
src/image-export/
├── scanner.ts
├── original-image-resolver.ts
├── deduplicate.ts
├── filename.ts
└── types.ts
```

建议同时新增独立 View：

```text
image-export.html
src/image-export/main.tsx
src/image-export/ImageExportView.tsx
src/image-export/image-export.css
```

建议新增测试：

```text
tests/image-export/original-image-resolver.test.ts
tests/image-export/deduplicate.test.ts
tests/image-export/filename.test.ts
tests/image-export/tieba-scanner.test.ts
tests/image-export/zip-export.test.ts
tests/fixtures/tieba-images.html
```

### 5.2 预计修改

| 文件 | 修改 |
| --- | --- |
| `src/popup/Popup.tsx` | 增加图片导出入口，重组翻译/导出布局 |
| `src/popup/popup.css` | 统一导出卡片和功能分组样式 |
| `src/content.ts` | 增加扫描消息路由和并发保护 |
| `src/background.ts` | 不修改；Background 不参与图片导出 |
| `vite.config.ts` | 增加 `image-export` 构建入口 |
| `public/manifest.json` | 继续使用可选 host permissions；第一阶段不增加 `downloads` 权限 |
| `package.json` | 增加 ZIP 依赖和图片测试脚本 |
| `package-lock.json` | 锁定 ZIP 依赖 |
| `src/pdf/index.ts` | 图片实施时仅在回归测试保护下评估抽取通用长页面滚动骨架；不提前重构 PDF 捕获逻辑 |

### 5.3 第一阶段不修改

- macOS Helper；
- PhotoKit；
- GitHub 上传；
- 云盘 OAuth；
- 翻译 API；
- 翻译数据库模型。
- PDF 原图解析器。

## 6. 仍然无法确认的问题

以下问题需要在实施前或首个真实回归时确认：

1. “下载原图 → ZIP 导出”是否表示只生成一个 ZIP，还是还要提供逐张下载按钮？本文默认批量导出只生成 ZIP。
2. “贴吧正文图片全部发现”是否包括楼中楼回复图片？本文建议包括帖子正文、楼层正文和回复正文，排除全部头像。
3. 是否需要自动滚动到帖子末尾后再展示选择器？如果不自动滚动，无法保证虚拟列表中的全部图片被发现。
4. 是否包含 CSS `background-image`、SVG、视频 poster、Canvas 和 Blob 图片？本文第一阶段建议只处理 `<img>` 及其原图链接，Blob 作为特殊失败/回退项。
5. 贴吧当前真实 DOM 中原图字段和 CDN URL 规则尚未用真实页面样本验证；必须在目标帖子上输出候选证据。
6. 某些 CDN 原图可能要求 Cookie、Referer 或短期签名 URL；第一阶段固定由独立 View fetch，需要用真实页面验证权限与凭据行为。
7. ZIP 的单批图片数、单图大小和总大小上限尚未定义；需要防止浏览器内存被超大页面耗尽。
8. 独立图片选择器采用新标签页还是独立 Chrome 窗口尚未最终确认；本文推荐独立扩展窗口，避免工具栏 Popup 失焦销毁。
9. ZIP 文件命名规则尚未确认；建议默认使用“站点-页面标题-日期.zip”。
10. 是否需要保留图片 EXIF、动画和 ICC 信息？如果直接打包原始响应字节可以保留；任何 Canvas 转码都会破坏该保证，因此第一阶段禁止转码。

## 7. 推荐实施顺序

1. 先为 resolver、deduplicate、filename 建立纯函数测试和贴吧 fixture；
2. 实现 `types.ts` 和 `original-image-resolver.ts`；
3. 实现 DOM 候选合并和规范 URL 去重；
4. 实现贴吧/通用扫描器和增量长页面扫描；
5. 接入 Content Script 消息；
6. 新建独立 Image Export View；
7. 接入权限申请、原图下载和 ZIP；
8. 重组 Popup 导出区域；
9. 在真实贴吧页面验证发现列表和候选证据；
10. 解包 ZIP，逐项校验数量、像素和原图 URL。

## 8. 完成定义

第一阶段只有同时满足以下条件才能验收：

- 真实贴吧目标页面的正文图片在增量扫描结束后全部进入唯一候选列表；
- 头像、表情、图标和编辑器图片默认不进入列表；
- 每个候选都有原图 URL 和解析证据；
- UI 中没有相同原图的重复缩略项；
- 最终唯一勾选数、下载成功数和 ZIP 图片条目数一致；
- 失败图片有明确原因且不会被静默忽略；
- 保留全局超时、取消和内存上限；
- 未引入 macOS 相册、GitHub 或其他云端调用。
