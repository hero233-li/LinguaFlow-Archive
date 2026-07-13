我把这个 commit 当成两个独立部分审了：

1. **网页图片导出实施方案**：目前只有规划，没有真正实现；
2. **Reddit 游戏评论翻译改造**：已经修改运行代码。

先给结论：

> 图片导出的总体方向是对的，尤其是“独立页面承载长任务、Content Script 只接触 DOM、不修改数据库”。但当前第一阶段设计偏重，有一处验收逻辑冲突，实施前必须收缩。
> Reddit 评论翻译的分层大方向也合理，但“评论父子关系识别”存在结构风险，而新增测试刚好没有覆盖这一层，不能直接认为 Codex 方案已经可靠。

当前 commit 也把“图片导出规划”和“评论翻译代码”放在一起，不利于回滚和定位，建议拆开。该提交目前没有可见的 Workflow 运行记录；仓库现有测试脚本也只有翻译质量单测。

---

# P0：必须修改

## P0-1：图片去重规则与“勾选数 = ZIP 数”互相冲突

方案同时要求：

* ZIP 文件数等于用户最终勾选数；
* 下载完成后计算 SHA-256；
* 相同内容只进入 ZIP 一次；
* ZIP 数量仍等于最终有效选择数。

这里存在无法靠代码技巧解决的冲突。

假设用户看到并勾选：

```text
图片 A：https://cdn-a/image.jpg
图片 B：https://cdn-b/image.jpg
```

扫描阶段 URL 不同，所以 UI 显示两张，用户勾选两张。

下载后发现：

```text
SHA256(A) == SHA256(B)
```

按当前方案只能保留一份。

结果会变成：

```text
用户勾选：2
ZIP 图片：1
```

违反第一阶段验收条件。

### 本次建议

第一阶段直接删除“内容级 SHA 去重”。

只做：

```text
同一个 DOM 图片的多个 URL 候选合并
→ 原图 URL 规范化
→ 规范 URL 去重
→ 用户看到几张
→ ZIP 导出几张
```

SHA-256 可以暂时只作为调试信息，不能参与删除 ZIP 条目。

以后确实遇到大量“不同 URL、相同内容”的重复图，再增加：

```text
发现 2 张内容相同
是否合并？
```

不要现在做。

---

## P0-2：Reddit 评论根节点没有规范化，父评论可能识别成当前评论自己的外层节点

现在使用一个混合选择器：

```ts
shreddit-comment,
[data-comment-id],
article[aria-label*="comment"]
```

然后直接：

```ts
element.closest(socialCommentSelector)
```

父评论则是：

```ts
commentRoot.parentElement.closest(socialCommentSelector)
```

问题是，同一条 Reddit 评论内部可能同时存在：

```html
<shreddit-comment>
    <div data-comment-id="xxx">
        当前评论正文
    </div>
</shreddit-comment>
```

如果正文首先匹配到内层 `[data-comment-id]`：

```text
当前根节点
= 内层 data-comment-id

寻找父评论
= 外层 shreddit-comment

但这个 shreddit-comment
仍然是当前评论
```

最后可能出现：

```text
depth 错误

parent:
实际上还是当前评论
```

而这次功能的核心正是利用父评论解决指代、数字计算和回复关系。

### 最小修改

不要一次用混合 selector 找最近节点。

按稳定优先级规范化：

```ts
function findRedditCommentRoot(element: HTMLElement) {
    return (
        element.closest<HTMLElement>('shreddit-comment') ??
        element.closest<HTMLElement>('[data-testid="comment"]') ??
        element.closest<HTMLElement>('[data-comment-id]') ??
        element.closest<HTMLElement>(
            'article[aria-label*="comment" i]',
        )
    )
}
```

寻找父评论时必须保证：

```ts
parentRoot !== currentRoot
```

最好再比较：

```text
comment ID
```

避免同一逻辑评论的内外层节点被当成父子评论。

---

## P0-3：新增测试没有测试真正新增的 DOM 调用链

当前测试直接手写：

```text
type:social-comment
platform:reddit
community:Genshin_Impact
domain:game
depth:2
parent:...
```

然后验证 DeepSeek 路由。

这只能证明：

> context 已经正确生成以后，后面的模型路由有效。

但没有证明：

```text
真实 Reddit DOM
→ 找到评论节点
→ 找到真正父评论
→ 算出 depth
→ 提取 parent
→ 生成 social-comment context
```

而真正风险最大的正是这一段。

### 本次至少补三个 DOM 用例

```text
一级评论
→ depth:0
→ 没有 parent

一级回复
→ depth:1
→ parent 是父评论正文

评论同时存在
shreddit-comment + data-comment-id
→ 不允许把自己的外层节点识别为 parent
```

不需要引入完整浏览器测试框架。

可以先把 Reddit DOM 解析函数抽成纯函数模块，再用最小 HTML fixture 测试。

---

# P1：建议本次修改

## P1-1：固定图片导出的职责边界，不要继续保留两套实现可能

当前规划已经判断：

> Popup 生命周期太短；独立扩展页面执行选择、下载和压缩；Content Script 只扫描 DOM。

这个判断正确。

但后面又留下：

```text
如果下载由 Background 编排……
如果独立 View 处理……
```

这种“两个方向都保留”很容易让 Codex 最后实现成：

```text
View
→ Background
→ Content Script

View
→ Content Script

Background
→ 下载

View
→ ZIP
```

调用链会绕起来。

### 本次直接定死

```text
Popup
↓
打开 ImageExportView(tabId)

ImageExportView
↓
向原网页 Content Script 请求扫描

Content Script
↓
扫描 DOM
识别候选 URL
返回图片元数据

ImageExportView
↓
申请图片域权限
fetch 原图
校验响应
生成 ZIP
触发保存
```

Background 不参与图片导出。

职责：

| 模块              | 职责           |
| --------------- | ------------ |
| Popup           | 入口           |
| ImageExportView | 用户状态和导出流程编排  |
| Content Script  | DOM 扫描       |
| Resolver        | 原图候选选择       |
| Exporter        | 下载、校验、ZIP、保存 |
| Background      | 不修改          |

这样最清楚。

---

## P1-2：当前 Task 状态机过细

规划有：

```text
idle
→ scanning
→ selecting
→ requesting-permission
→ downloading
→ deduplicating
→ zipping
→ saving
→ success
→ partial-failure
→ error
→ cancelled
```

第一阶段不需要建立完整工作流引擎。

容易出现：

```text
当前 state 是 downloading

同时 phase 是 retrying

用户取消后
是 cancelled
还是 partial-failure？

ZIP 已生成但保存失败
回到 zipping
还是 error？
```

### 简化为

```ts
type ExportStatus =
    | 'scanning'
    | 'ready'
    | 'exporting'
    | 'success'
    | 'error'
```

单独保留：

```ts
type ExportPhase =
    | 'permission'
    | 'downloading'
    | 'zipping'
    | 'saving'
```

View 管状态，不增加 Task 类，不增加 Job 层。

---

## P1-3：第一阶段文件拆得略多，可以缩成四个核心模块

当前计划至少拆：

```text
scanner.ts
original-image-resolver.ts
deduplicate.ts
filename.ts
types.ts
导出编排
View
CSS
main
```

不是错误，但第一版容易出现大量只有几十行的文件，相互 import。

建议：

```text
src/image-export/
├── types.ts
├── scanner.ts
├── resolver.ts
├── exporter.ts
└── sites/
    └── tieba.ts
```

职责：

```text
scanner.ts
通用 img 扫描

sites/tieba.ts
贴吧正文选择器
贴吧头像排除
贴吧原图规则

resolver.ts
候选排序
URL 规范化
URL 去重

exporter.ts
权限
fetch
响应校验
文件名
ZIP
保存
```

`filename.ts` 和 `deduplicate.ts` 暂时作为 `exporter.ts`、`resolver.ts` 内部函数。

以后代码真的变大，再拆。

---

## P1-4：复用 PDF 的“长页面遍历能力”，不要复制一套滚动算法

当前 PDF 已经处理：

* 原滚动位置；
* 长页面逐步滚动；
* 超时；
* 页面稳定判断；
* 增量捕获；
* 最后恢复滚动位置。

它的长页面遍历已经有逐屏滚动和稳定结束逻辑。

图片导出不应该复制：

```text
loadLongPageForImages()
traverseImageScrollTarget()
restoreImageScroll()
```

最后形成：

```text
PDF 有一套滚动
图片有一套滚动
以后网页存档又一套滚动
```

### 更小的处理

只抽一个内部遍历函数：

```ts
traverseLongPage({
    signal,
    deadline,
    onStep,
})
```

PDF：

```ts
onStep = capturePdfSections
```

图片：

```ts
onStep = collectImageCandidates
```

但不要重构整个 PDF 子系统。

只抽滚动骨架，现有 PDF 捕获和图片识别逻辑仍分开。

---

## P1-5：`downloads` 权限不一定需要

计划目前认为 Manifest 必须增加：

```json
"downloads"
```

第一阶段只生成一个 ZIP，可以直接在独立扩展页面：

```ts
const url = URL.createObjectURL(zipBlob)

const link = document.createElement('a')
link.href = url
link.download = fileName
link.click()

URL.revokeObjectURL(url)
```

这样：

```text
不修改 downloads 权限
不增加 Background 下载服务
调用链更短
```

除非后续需要：

* 查询下载状态；
* 指定文件夹；
* 多文件逐张下载；
* 控制冲突命名；

再引入 `chrome.downloads`。

---

## P1-6：图片导出的“事务边界”应定义成一次导出会话

这里没有数据库，因此不需要数据库事务。

浏览器里真正的提交边界应该是：

```text
扫描
↓
用户确认
↓
全部图片下载成功
↓
全部响应验证成功
↓
ZIP 构建成功
↓
才触发保存
```

第一阶段建议采用：

> 任意图片失败，就不生成 ZIP；显示失败项，用户取消勾选或重试。

这样天然保证：

```text
最终勾选数
=
下载成功数
=
ZIP 图片数
```

不需要现在增加：

```text
partial-failure
确认导出剩余项
失败项二次确认
部分 ZIP
```

这些以后再做。

清理放在 `finally`：

```ts
controller.abort()
URL.revokeObjectURL()
释放 ArrayBuffer 引用
恢复页面滚动位置
```

---

## P1-7：Reddit 特定 DOM 逻辑不应继续堆在通用 `content/page.ts`

目前 Reddit 相关逻辑包括：

```text
评论选择器
评论根节点
父评论
回复深度
评论正文提取
帖子标题
游戏社区判断
```

全部进入通用页面翻译模块。

现在只有 Reddit 还勉强可控。

以后增加：

```text
YouTube 评论
X 回复
贴吧楼中楼
Discord
GitHub Discussion
```

`page.ts` 会继续膨胀。

本次只做一个小抽离：

```text
src/content/social/reddit.ts
```

导出：

```ts
getRedditCommentContext(element)
```

返回：

```ts
{
    root,
    parentText,
    depth,
    community,
    postTitle,
}
```

不要现在做：

```text
SocialPlatformFactory
AdapterRegistry
AbstractCommentProvider
```

那是过度设计。

---

## P1-8：评论质量路径新增了额外并发，应有统一上限

现在所有 `social-comment` 都被判定为优先质量块。

前景阶段同时执行：

```text
普通批次：2 workers
质量批次：2 workers
```

后台阶段又可能：

```text
质量批次：2 workers
普通批次：3 workers
```

实际瞬时请求量可能明显高于原来的路径。

建议本次不改完整调度器，只限制总并发：

```text
页面翻译总 API 并发 ≤ 3
```

质量批次可以优先，但不能额外叠加 worker。

---

# P2：后续优化

## P2-1：游戏领域规则未来再做 Profile

现在游戏判断硬编码：

```text
genshin
honkai
starrail
zenless
gaming
mains
impact
```

质量规则也直接加入：

```text
CR
CD
DEF
EM
crit
circlet
constellation
```

当前只有游戏评论，可以保留。

第二个专业领域出现以后，再改成：

```ts
translationProfiles = {
    gaming: {...},
    software: {...},
    finance: {...},
}
```

现在不要提前做注册中心。

---

## P2-2：PDF 原图解析器暂时不要强行共用

规划提出未来让 PDF 复用新的通用原图解析器。

这个可以做，但不是本次需求。

先保证图片导出稳定。

等有：

```text
PDF 原图回归测试
图片导出回归测试
贴吧真实 DOM fixture
```

再合并 resolver。

否则图片导出一改，可能把现有 PDF 又改坏。

---

## P2-3：manifest.json、完整证据、SHA 日志以后再加

第一阶段 ZIP 中包含：

```text
images/
```

已经够了。

当前规划的：

```text
manifest.json
原始 URL
DOM 路径
解析证据
字节数
哈希
失败信息
```

更像调试档案格式。

以后做“网页资料归档”时很有价值，但不是“下载网页原图”的必要条件。

---

## P2-4：数据库保持不改

当前方案这里判断正确：

* 图片候选是当前会话数据；
* Blob 和 ArrayBuffer 完成后释放；
* 不保存图片二进制；
* 不建立新的 IndexedDB。

本次：

```text
不改数据库
不新增表
不改翻译缓存结构
```

是正确决定。

---

# 对你提出的 8 个问题逐项结论

| 检查项                  | 结论                                                                          |
| -------------------- | --------------------------------------------------------------------------- |
| 1. 调用链               | 大方向合理，但应固定为 Popup → View → Content Script 扫描 → View 下载/ZIP，不让 Background 参与 |
| 2. View、Task、Service | View 与 Content Script 边界合理；Task 状态过细；不需要新建 Task/Service 层                   |
| 3. 旧代码兼容复杂度          | 图片方案暂时没有明显旧兼容包袱；但不应为了复用 PDF 而立即改 PDF resolver                               |
| 4. 数据库模型             | 完全不需要修改                                                                     |
| 5. 外系统调用             | 翻译 API 在 Background 是正确的；图片 fetch 应在独立 View，不应在 Content Script              |
| 6. 异常、日志、事务          | 无数据库事务；一次导出会话就是事务边界；首版建议失败即停止，不做部分成功                                        |
| 7. 后续扩展              | Reddit 规则继续堆 `page.ts` 会失控；图片站点规则应单独放 `sites/tieba.ts`                      |
| 8. 更小实现              | 有，应删除 SHA 去重、manifest、复杂 Task 状态、Background 下载分支                            |

---

# 我建议本次最终采用的最小架构

```text
Popup
└── 点击“导出页面图片”
    ↓

ImageExportView
├── 管理扫描状态
├── 展示图片
├── 管理勾选
├── 请求图片域权限
├── 下载原图
├── 生成 ZIP
└── 下载 ZIP
    ↓

Content Script
└── scanPageImages()
    ├── 通用 img 扫描
    ├── Tieba 正文规则
    ├── 原图 URL 候选
    └── URL 去重
```

文件：

```text
src/image-export/
├── types.ts
├── scanner.ts
├── resolver.ts
├── exporter.ts
└── sites/
    └── tieba.ts
```

第一阶段明确不做：

```text
× 数据库
× Background 下载任务
× SHA 内容去重
× manifest.json
× 导出历史
× macOS 相册
× GitHub 云保存
× 通用插件适配器框架
```

整体评价：

> Codex 的调查质量不错，对 Chrome 扩展边界的判断基本正确；但方案有明显“把未来可能需要的可靠性一次做完”的倾向。图片导出应该砍掉约三分之一设计。评论翻译则不是架构推倒重来，而是先修正评论根节点识别，并补真实 DOM 链路测试。

---

# 代码复核与执行结果

复核日期：2026-07-13。

## 逐条结论

| 意见 | 结论 | 当前代码证据与理由 | 本次处理 |
| --- | --- | --- | --- |
| P0-1 SHA 去重与计数冲突 | 接受 | 原计划同时要求内容哈希删除和“勾选数 = ZIP 数”，不同 URL、相同字节时确实不可同时满足。 | 从第一阶段计划删除内容级 SHA 删除，只保留 DOM 候选合并和规范 URL 去重。 |
| P0-2 Reddit 根节点未规范化 | 接受 | 原 `page.ts` 使用混合 selector 的单次 `closest()`，内层 `data-comment-id` 可能把同一评论的外层 `shreddit-comment` 当父节点。 | 新增 `src/content/social/reddit.ts`，按稳定优先级规范化根节点，并以节点身份和 comment ID 排除自身包装。 |
| P0-3 缺少真实 DOM 链路测试 | 接受 | 原测试只验证手写 context 进入质量路由，没有执行 DOM 根节点、父节点、depth 和 parentText。 | 使用轻量 `linkedom` 增加 3 个最小 HTML fixture：一级评论、一级回复、双层包装。 |
| P1-1 固定图片导出职责 | 接受 | 原计划在 View 与 Background 下载之间保留两种可能，职责不唯一。 | 计划固定为 Popup → View → Content Script 扫描；权限、fetch、校验、ZIP 和保存全部在 View；Background 不参与。 |
| P1-2 简化 Task 状态 | 接受 | 当前没有 Task/Job 层，第一阶段也不需要工作流引擎。 | 计划改为 5 个 `ExportStatus` 和 4 个可选 `ExportPhase`，由 View 管理。 |
| P1-3 合并为四个核心模块 | 部分接受 | “避免碎片化”合理，但用户已明确要求新增 `scanner.ts`、`original-image-resolver.ts`、`deduplicate.ts`、`filename.ts`、`types.ts`，不能擅自改名或删除。 | 保留用户指定五个模块；不新增 Task/Service/适配器框架，只按实际需要增加 View 与 exporter 编排。 |
| P1-4 复用 PDF 长页面遍历 | 部分接受 | `src/pdf/index.ts` 的捕获循环与 PDF session、Tieba 状态紧密耦合，不适合整体抽取；但滚动容器发现规则可以安全共用。 | 新增 `src/content/long-page.ts` 统一发现和选择内部滚动容器；PDF 仅让原 helper 委托该函数，捕获、deadline 和回复逻辑保持不变。图片扫描使用同一容器发现能力。 |
| P1-5 不增加 downloads 权限 | 接受 | 第一阶段只保存一个 ZIP，独立 View 可使用 Blob URL 与 `<a download>`；无需下载状态管理。 | 计划删除 `downloads` 权限和 Background 下载服务。 |
| P1-6 一次导出会话为原子边界 | 接受 | 无数据库事务；原计划的 partial-failure 会增加状态和计数分支。 | 固定为任一所选图片失败就不生成 ZIP，用户重试或取消勾选后重新导出；清理放入 `finally`。 |
| P1-7 抽离 Reddit DOM 逻辑 | 接受 | Reddit 选择器、父评论、深度、正文、标题和领域判断原本全部堆在通用 `page.ts`。 | 已抽到 `src/content/social/reddit.ts`，只导出小型上下文函数和游戏上下文判断，不引入平台工厂。 |
| P1-8 页面翻译总并发不超过 3 | 接受 | 原前景使用两个 2-worker 队列并行，最高 4；后台 2-worker 质量队列与最高 3-worker 普通队列并行，最高 5。 | 新增统一批次组执行器；质量批次优先入队，前景和后台共享最多 3 个 worker。可见区后续精修仍单独最多 2，且发生在主翻译流程之后。 |
| P2-1 暂不做领域 Profile | 接受 | 目前只有游戏社交评论场景，注册中心属于提前设计。 | 保留现有游戏词和社区判断，不新增 Profile 系统。 |
| P2-2 暂不共用 PDF resolver | 接受 | PDF 原图解析尚无回归测试，直接共用会扩大回归面。 | 第一阶段不修改 PDF 原图解析器。 |
| P2-3 暂不生成 manifest/SHA 档案 | 接受 | 第一阶段目标是选择并导出原图，调试档案不属于必要验收。 | ZIP 计划只包含图片，不生成 `manifest.json`，不做内容 SHA 日志。 |
| P2-4 数据库保持不变 | 接受 | 图片候选和二进制都是单次会话数据，现有 IndexedDB 只服务翻译缓存。 | 不修改数据库或翻译缓存结构。 |

关于“将规划与翻译改造拆成两个历史提交”的意见：流程建议成立，但提交已经推送到共享 `main`。本次拒绝通过 rebase/force-push 重写公共历史；从本次开始让审查修正和后续图片实现使用独立提交。

## 本次实际修改

- 原样保存本审查文件；
- 收缩 `docs/ai-handoff/current-plan.md` 中的图片第一阶段方案；
- 新增 `src/content/social/reddit.ts`，修正评论根节点、父评论和深度；
- 新增 `tests/reddit-context.test.ts` 的真实最小 HTML DOM 测试；
- 页面翻译质量批次与普通批次改为共享并发池，总并发上限为 3；
- 新增用户指定的五个图片领域模块、贴吧站点规则和原子 ZIP exporter；
- 新增独立 `ImageExportView`、Content Script 扫描/取消消息和 Popup 入口；
- 抽取通用内部滚动容器发现函数，PDF 捕获链路仅复用该函数；
- 新增 14 项图片解析、扫描、去重、文件名、原子导出和 ZIP 数量测试；
- 未修改数据库、Background 图片职责、PDF 原图 resolver 或 Manifest 权限。

## 修正后的运行调用链

### 当前 Reddit 评论翻译

```text
页面 Text 节点
→ collectPageBlocks()
→ getRedditCommentContext(element)
   → 按 shreddit-comment / data-testid / data-comment-id / article 优先级规范化当前根节点
   → 跳过同节点或相同 comment ID 的包装层
   → 提取真实 parentText、depth、community、postTitle
→ buildPageBlockContext()
→ 标记 translationMode = social-comment
→ 质量批次优先进入共享 worker 池（总并发 ≤ 3）
→ chrome.runtime.sendMessage(TRANSLATE_BATCH)
→ Background DeepSeek 社交游戏评论提示词
→ 返回翻译并写回原 Text bindings
```

### 当前图片导出第一阶段调用链

```text
Popup
→ 打开 ImageExportView(tabId)
→ View 向原页面 Content Script 请求扫描
→ Content Script 选择主滚动容器并逐屏扫描
→ scanner 过滤头像/表情/图标
→ original-image-resolver 对 data-original、图片链接、srcset、贴吧 pic/item 和 src 排序
→ deduplicate 合并 DOM 候选并按规范 URL 去重
→ View 展示唯一候选并接收勾选
→ View 申请所选图片域权限
→ View 并发 fetch 原图，失败时按候选顺序回退
→ exporter 校验 HTTP、字节和 JPEG/PNG/WebP/GIF/AVIF/BMP/SVG 文件签名
→ 全部成功后生成只含图片的 ZIP
→ View 使用 Blob URL + <a download> 保存
→ finally 释放 URL/二进制并结束会话
```
