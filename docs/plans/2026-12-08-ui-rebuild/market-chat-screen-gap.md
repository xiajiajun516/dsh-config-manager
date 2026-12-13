# market / chat 缺 Mockup 清单（2026-12-09）

> **为什么改成交清单而不是改代码**：用户的硬规矩是「前端/界面改动必须先出 Mockup、逐屏点头，才写实现」。
> `market/**`（4528 行）与 `chat/**`（5906 行）在设计台 `.tmp/design/` 里**没有对应屏**，现有视觉依据只有
> `.stitch-refactor/out/` 的 Stitch 稿（与其余五空间的设计台稿**不同档**）。所以在稿子排出来、用户点头之前，
> 本轮**一行 JSX 都没动** —— 这不是偷懒，是规矩。
>
> **接线已收口，不在此清单内**：`MarketPanel.tsx` 真调 `api.status()`（:264）/ `api.refresh()`（:310）/
> `api.browse()`（:311,:327），四态原语齐（`Skeleton`/`SkeletonList`/`Empty`/`Banner`/`ErrorBanner`），
> 全目录 0 个空壳 `onClick`、0 处 TODO/占位（`tasks.md` L116 已记）。
> `chat` 的正文委托规则由 `src/client/chat/chat-user-content-guard.test.ts` 六条守卫钉住（`c2bba184`）。

## 一、`market/**` 需要的屏（6 张）

| # | 屏名 | 进屏路径 | 现有结构（file:line） | Stitch 稿 | 稿里要定的状态 |
| --- | --- | --- | --- | --- | --- |
| M-1 | 配置市场 · 浏览 | `openTask('market')`，`subView='browse'` | `MarketPanel.tsx` · `state.subView==='browse'`（:132 初值） | `T-04.html`「配置市场 (564x720)」 | 加载 / 空 / 错 / 有数据（分区筛选 + 来源筛选生效态） |
| M-2 | 市场 · 条目详情与下载确认 | 列表行「下载」→ `detail` 非空 | `MarketPanel.tsx` · `state.detail: MarketDownloadResult \| null`（:115,:149） | `D-37.html`「装回本地确认步」+ `D-34.html`「免责声明」 | 详情（体积/来源/供应链警示）/ 下载中 / 下载完成 / 失败 |
| M-3 | 市场 · 导入前复核 | 下载完成后进 `MarketImportReview` | `MarketImportReview.tsx`（三处 `Empty` 分支 :276/:294/:356） | `D-38.html`「删除条目确认」+ `D-37` 的确认步 | 逐项勾选 / 全不选 / 含危险项（需二次确认） |
| M-4 | 我的配置 · 列表 | `subView='myconfigs'` | `MyConfigsView.tsx`（41458 B）+ `MyConfigsList.tsx` | `T-05.html`「市场 我的配置」 | 未登录 / 已登录空 / 有数据 / 拉取失败 |
| M-5 | 我的配置 · 一键上传表单 | 列表「上传」 | `MyConfigsWizard.tsx`（13535 B） | `D-36.html`「一键上传表单」 | 表单空 / 校验失败 / 上传中 / 成功（含「覆盖已有」） |
| M-6 | 我的配置 · 一键更新 | 列表「更新」 | `MyConfigsView.tsx` + `my-configs-view.ts`（纯函数模型） | 无对应稿（`T-05` 只有列表） | 需新画：更新确认 / 有差异 / 无差异 |

**合屏建议**：M-1 与 M-3 是「同一屏两态」（列表 ↔ 复核），按用户裁定做成一个组件内 `state` 分支即可，
不必两张独立屏；M-5/M-6 是同一张表单的两种动作，可合为一张带两个提交态的稿。

## 二、`chat/**` 需要的屏（4 张）

| # | 屏名 | 进屏路径 | 现有结构（file:line） | Stitch 稿 | 稿里要定的状态 |
| --- | --- | --- | --- | --- | --- |
| C-1 | 用户消息内「↺ 回退」入口（行内） | 聊天里每条用户消息右侧动作行 | `ChatEntryView.tsx` · 动作行 `:419-445`，入口按钮 `:435-` | **无**（`T-06`/`T-07` 是运行中/迁移历史，不是聊天） | 可点 / 禁用（无回合号、无回退点、开关关闭）/ 读取中 / 读失败 |
| C-2 | 回退预览对话框 | 点 C-1 | `RollbackReviewDialog.tsx`（34902 B） | `D-24.html`「回滚确认（回退预览）」近似 | 预览（脏文件清单）/ 无点可回 / 执行中 / 失败 |
| C-3 | 回退差异页签 | C-2 里「查看差异」 | `RollbackDiffTab.tsx` + `rollback-diff-tab.ts` | `D-05.html`「查看/对比弹窗」近似 | 有差异 / 无差异 / 差异过大截断 |
| C-4 | 气泡渲染失败兜底 | 投影抛错时 | `ChatEntryView` 内 `ChatEntryErrorBoundary` | **无** | 兜底文案（纯文本、绝不静默丢内容） |

**C-1 的硬边界（写进稿子要求）**：正文必须 `renderFactorySlot('conversation.chat.user.content', …)`
委托宿主，自绘气泡只能当 `options.fallback`。稿子只能画**动作行**（时间 / 复制 / 回退图标），
**不要画气泡正文** —— 正文不是我们的，画了就是错的实现依据。

## 三、给设计台的输入（排稿时按这个走）

1. 画幅：与其余五空间同档 `564×720`（Stitch 稿是 564×720 与 540×620 混着，统一到 564×720）。
2. 主题：**双主题都要**（`visual-smoke.md` 实测 31/79 个 `--cm-*` 在两侧解析不同，只画浅色会漏）。
3. 每屏至少三态：加载 / 空 / 错；有破坏性动作的再加「危险确认」。
4. 不要新造视觉语言：现有 16 个原语（`common/ui.tsx`）+ 七件 layout（`common/layout/`）+ 四件 controls
   （`common/controls/`）能覆盖的部分，稿子上直接标组件名，省一轮实现时的猜测。

## 四、本轮明确没做的事

- `market/**`、`chat/**` 的**视觉改动：0 行**（等 Mockup 点头）。
- 本清单不含接线问题（接线已收口）；也不含 `recovery/**`（属环境页重构的活）。
