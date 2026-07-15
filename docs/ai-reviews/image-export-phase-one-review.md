# 网页图片导出第一阶段审查结果

> 保存日期：2026-07-14
> 来源：用户提供的第一阶段审查文本。以下保留审查结论，实施时仍需逐条对照当前真实代码。

## P0：合并前必须处理

### P0-1：原图失败后可能静默回退到缩略图，却仍显示“原图导出成功”

当前 resolver 会把 `currentSrc` 和 `src` 一并加入 fallback 列表；它们通常就是网页正在展示的缩略图。

Exporter 会依次尝试所有 fallback，只要返回内容能识别为图片，就直接计为成功；`usedFallback` 只写入日志，没有进入结果模型，也没有反馈给 View。

因此可能出现：

```text
贴吧原图 /forum/pic/item/... → 403
贴吧缩略图 /forum/w=580/... → 200
ZIP 导出成功
UI 显示“原图导出完成”
```

这直接违反“下载内容必须是原图，不能只是页面缩略图”的验收要求。

本次最小修改：

- fallback 必须保留候选来源和原图等级，不能只保存 URL 字符串；
- 只有 `data-original`、原图链接、贴吧 `/forum/pic/item/`、高分辨率 `srcset` 等“原图级候选”允许作为成功 fallback；
- 已明确带有 `thumb`、`thumbnail`、`resize`、`/forum/w=.../` 等缩略证据的 URL，只能用于预览，不能作为 ZIP 成功结果；
- 所有原图级候选失败时，整批导出失败。

当前 fallback 测试只验证 ZIP 数量，没有验证 fallback 是否仍属于原图，也没有验证最终写入的实际 URL。

### P0-2：导出阶段没有硬超时和内存上限，不符合已确认的完成定义

当前实现会：

```text
并发下载全部原图
→ 将全部 Uint8Array 长期保存在 downloaded[]
→ zipSync 再生成完整 ZIP Uint8Array
→ 再创建 Blob
```

目前没有最大图片数量、单图最大字节数、总下载字节上限、单请求超时和整次导出超时。代码只有用户手动触发的 `AbortSignal`；如果 CDN 长时间无响应，导出可能一直停留在下载状态。

本次不需要改成流式 ZIP，只需增加最小保护：

```text
最大选中图片数
单图最大字节数
累计下载字节上限
单请求超时
整批导出超时
```

达到限制时抛出明确的 `ImageExportError`，不进入 `zipSync()`。

### P0-3：真实贴吧端到端验收尚未完成，当前不能直接认定核心目标已经验收

自动测试目前覆盖的是模拟 DOM 和模拟 Response；最终报告明确记录，仍需在重新加载最新 `dist` 后，对真实多图贴吧帖子执行完整人工验收。

合并前至少完成一次真实链路：

```text
真实贴吧多图帖子
→ 扫描到全部正文图片
→ 头像、表情、工具栏不进入候选
→ 重复缩略图只显示一次
→ 原图 URL 实际请求成功
→ 解压 ZIP
→ ZIP 图片数 = 最终勾选数
→ 抽查图片像素或文件大小确实高于网页缩略图
```

尤其需要覆盖“原图请求失败”的场景，确认不会触发 P0-1 的缩略图静默降级。

## P1：建议处理

### P1-1：重新扫描失败后，旧候选仍可继续导出

`startScan()` 开始时没有清空 `scanResult` 和 `selectedIds`。扫描失败后旧候选仍可能继续导出。

最小修改：新扫描开始时清理旧结果，并将导出按钮限制为 `status === 'ready' || status === 'success'`。

### P1-2：`ensureContentScript()` 存在两套实现，Popup 调用方仍是旧逻辑

Image Export View 已实现 `PING → 注入 content.js → 再次 PING`，但 Popup 中的旧 helper 没有二次验证。建议抽成共享实现；至少应让 Popup 版本补上二次 `PING`。`openImageExport()` 在 Popup 注入一次，View 打开后又检查一次，前一次可考虑删除。

### P1-3：扫描进度消息没有 `tabId` 或 `sessionId`，多个导出窗口会串进度

View 和 Content Script 只按 `IMAGE_EXPORT_SCAN_PROGRESS` 识别消息。建议由 View 创建 `scanSessionId`，请求与进度都携带该标识，View 只接收自己的会话。

### P1-4：测试没有覆盖真正的长页面扫描生命周期

现有 scanner 测试没有直接执行 `scanPageImages()`，缺少：

- 逐屏滚动；
- 动态增加内容；
- 滚动稳定判断；
- 30 秒截止；
- AbortController 取消；
- 扫描结束恢复原滚动位置；
- `completedFully` 状态。

Exporter 侧还缺少权限拒绝、用户取消导出、下载超时、达到内存限制、fallback 不允许降级成缩略图。

### P1-5：贴吧过滤对隐藏图片和未命名的小表情仍不够稳

通用排除规则没有排除 `[hidden]`、`[aria-hidden="true"]`、`display: none`、`visibility: hidden`。贴吧规则在正文区域内可能绕过通用尺寸判断，导致未命名小表情或隐藏占位图进入候选。

建议增加隐藏节点过滤、正文区域内的小图片兜底判断，以及真实贴吧表情 DOM fixture。不要改成纯尺寸过滤，正文区域身份仍应保持最高优先级。

### P1-6：开发模式下可能因 React StrictMode 重复启动扫描

入口使用 `StrictMode`，Effect 挂载立即开始扫描、清理又取消，开发模式可能让第二次扫描遇到第一次尚未结束。建议防止开发模式重复启动，或等待旧会话结束。

### P1-7：关闭窗口时没有实现已确认的进行中确认

建议仅在 `status === scanning` 或 `status === exporting` 时注册 `beforeunload` 提示，避免误关丢失长时间任务。

### P1-8：PDF 共用滚动工具后，排序行为发生变化但没有旧功能回归测试

旧 PDF 按 `scrollHeight` 排序，新公共方法按 `scrollHeight - clientHeight` 排序。方向可能更合理，但不能称为纯抽取。建议补最小测试，确认文档滚动区、侧栏滚动区、贴吧正文滚动区同时存在时，PDF 仍选择正文长页面。

## P2：以后优化

### P2-1：两份 URL 去重实现是有意复制，但需要防止以后漂移

复制是为了防止 Content Script 被 Rollup 拆出 import。建议增加两个实现对同一 URL 集合输出一致的契约测试。

### P2-2：补充过滤原因，提升真实页面排查能力

以后可为过滤结果增加 `classification`、`filterReason`、`sourcePath` 调试信息，不必展示在普通 UI。

### P2-3：可选域权限会长期保留，需要后续明确权限策略

以后可在 UI 说明权限会保留，或提供清理图片域权限入口。不能在当前流程结束后直接全部移除，以免误删自动翻译正在使用的同域权限。

### P2-4：发布时同步更新版本号、描述和 CI

正式发布图片导出功能时再统一提升版本、更新 Manifest 描述，并考虑增加最小 GitHub Actions：

```text
npm ci
npm run test:image-export
npm run test:quality
npm run typecheck
npm run build
```

## 本轮处理边界

- P0-1、P0-2：接受并实施；
- P0-3：作为真实浏览器验收任务执行或记录阻塞，不伪造成代码完成；
- P1-1 至 P1-8：逐条验证后进行最小实现与回归测试；
- P2-1：接受契约测试；
- P2-2 至 P2-4：暂缓，不扩大本轮产品范围。

## 实际处理结果

| 审查项 | 结论 | 实施结果 |
| --- | --- | --- |
| P0-1 | 接受 | fallback 改为带 `source/evidence/quality` 的结构；导出器只尝试 `quality: original` 且无缩略证据的 URL；最终实际 URL 和来源进入结果；原图全部失败时整批失败 |
| P0-2 | 接受 | 默认最多 100 张、单图 32 MB、累计 192 MB、单请求 25 秒、整批 120 秒；读取响应流时即限制单图字节，超限或超时不进入 ZIP |
| P0-3 | 接受，未伪造完成 | 自动测试不能替代真实贴吧端到端；最新 `dist` 已构建，仍需安装/重新加载后执行真实多图下载、解压、像素与失败场景验收 |
| P1-1 | 接受 | 每次扫描开始清空 `scanResult` 和选择集合；错误状态不能导出旧结果 |
| P1-2 | 接受 | 新增共享 `src/extension/ensure-content-script.ts`；Popup、Image View 和 Background 统一使用注入后二次 PING；Popup 打开图片 View 前不再重复注入 |
| P1-3 | 接受 | 每次扫描创建 `scanSessionId`；请求、进度和取消携带会话标识；View 只接收当前会话进度 |
| P1-4 | 接受 | 新增动态逐屏扫描、滚动恢复、取消、截止、权限拒绝、用户取消、超时、内存限制和禁止缩略回退测试 |
| P1-5 | 接受 | 排除 hidden、aria-hidden、display:none、visibility:hidden；贴吧正文内无原图证据的未命名 64×64 以下图片按表情过滤 |
| P1-6 | 接受 | 初始扫描改为可在 StrictMode cleanup 中取消的零延时任务，避免开发模式启动两次真实扫描 |
| P1-7 | 接受 | 仅在 scanning/exporting 状态注册 `beforeunload` 确认 |
| P1-8 | 接受 | 增加文档、侧栏、帖子正文并存时的共享滚动排序回归测试，正文保持第一候选 |
| P2-1 | 接受 | 增加 View 与 Content Script 两份去重实现的等价契约测试 |
| P2-2 | 暂缓 | 不扩大 DTO 和调试 UI |
| P2-3 | 暂缓 | 不新增权限管理产品功能 |
| P2-4 | 暂缓 | 本轮不修改版本号、Manifest 描述或 CI |

## 验证结果

```text
npm run test:image-export  30/30 通过
npm run test:quality       11/11 通过
npm run typecheck          通过
npm run build              通过
git diff --check           通过
dist/assets/content.js     staticImportCount = 0
```

构建输出包含 61 个 transformed modules；Content Script 仍为独立可注入文件，没有因共享连接 helper 再次产生分包 import。
