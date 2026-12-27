# Triage 词汇

> 定位：Agent 协作流程与领域词表 ｜ 真源：AGENTS.md 与 .dsh/skills/ ｜ 最后核对：2026-12-27

技能按 canonical 角色说话；下表是这些角色在本仓库实际用的类型与标签字符串。名字必须逐字一致（插件按名字做环境检查），颜色与描述是本仓库本地化。

## 分类：原生 Issue Type（不用标签）

每条 issue 一个原生 Issue Type，只保留仓库自带的三个，不新增自定义 type：

| 角色 | 本仓库 Issue Type | 含义 |
|---|---|---|
| `bug` | `Bug` | 已实现的行为出错、报错、数据不对 |
| `enhancement` | `Feature` | 新功能或行为改进 |
| `task` | `Task` | 一项具体工作 / 维护任务 |

- 仓库里**没有** `bug` / `enhancement` / `feature` 分类标签：分类只认 Issue Type。
- `issue-labeler` 按标题前缀自动设置 type：`[Bug]` → `Bug`、`[Feature]` → `Feature`；`[UI]` 只加 `ui` 标签、不设 type（由人工定）；多前缀时 `Bug` 优先；无前缀（如 API 创建）不设 type。
- 触发事件：`opened` / `edited`（仅标题变化）/ `reopened`；无前缀时不动已有的 type。

## 状态（每条 issue 一个）

| 角色 | 本仓库标签 | 色 | 含义 |
|---|---|---|---|
| `needs-triage` | `needs-triage` | `fbca04` | 还没人看过；模板默认打，triage 结束前必须摘掉 |
| `needs-info` | `needs-info` | `5319e7` | 等报告者回应：补复现信息，或验证已发布的修复 |
| `ready-for-agent` | `ready-for-agent` | `0e8a16` | 描述完整，可直接交给 AFK agent |
| `ready-for-human` | `ready-for-human` | `b60205` | 需要人来做 |
| `wontfix` | `wontfix` | `ffffff` | 不会处理 |
| `awaiting-release` | `awaiting-release` | `0052cc` | 修复已合并进 main，等待发版；发版后换成 `fixed` |
| `fixed` | `fixed` | `116329` | 已随某版本发布；报告者确认后关 issue 时摘掉 |

- 没有 `confirmed` 标签（已删除）：修好等发版用 `awaiting-release`，发版后换成 `fixed`。
- 正常流转：`needs-triage` → `ready-for-agent` / `ready-for-human` / `needs-info` / `wontfix`；修复合并后加 `awaiting-release`，发版后换成 `fixed`。
- `needs-repro` **已退役**（并入 `needs-info`）；历史 issue 上若还带它，按 `needs-info` 理解。

## 分区（第三层，可选）

`sync` / `backup` / `market` / `security` / `ui` / `accessibility` / `documentation` 表示受影响的分区，与上面两层正交：加了不影响 triage 判断。

| 标签 | 色 | 含义 |
|---|---|---|
| `sync` | `1d76db` | 远程同步 / 传输通道（Git、WebDAV、一键同步、自动同步） |
| `backup` | `0e8a16` | 备份 / 导出 / 导入 / 恢复 / 回滚 |
| `market` | `5319e7` | 配置市场 / GitHub 仓库登录与插件消费 |
| `security` | `b60205` | 安全相关：凭据泄漏、路径穿越、加解密 |
| `ui` | `a371f7` | 界面 / 视觉 / 交互问题（UI issue: layout, styling, interaction） |
| `accessibility` | `f143ab` | 无障碍 / 可访问性问题 |
| `documentation` | `0075ca` | 文档相关 |

- 分区**不自动打**：triage 时按受影响面人工补；`[UI]` 模板与标题前缀会加 `ui`。

## 优先级（可选）

| 标签 | 色 | 含义 |
|---|---|---|
| `p0` | `b60205` | 最高优先级：阻塞或紧急，立即处理 |
| `p1` | `d93f0b` | 高优先级：本迭代处理 |
| `p2` | `6e7781` | 普通优先级：排期处理 |

- 优先级**不自动打**，人工 triage 时加。

## Dependabot 标签

`dependencies` / `github_actions` / `javascript` 由 Dependabot 自动加到 PR 上，其中 `dependencies` 被 `.github/release.yml` 用来把依赖更新单独分组；它们不参与 issue triage。

## 不参与 triage 的票

`kind=issue` 的普通票与元 issue（例如置顶的 #47「反馈前必读」）不带状态：它们是仓库说明，不是待处理请求。分类仍可设置 type。

## 已停用

- `wayfinder:*`（map / research / prototype / grilling / task）：wayfinder 地图与工单机制整体停用，标签已删除。
- `confirmed`：进度标签已删除，见「状态」。
- GitHub 默认标签（`duplicate` / `good first issue` / `help wanted` / `invalid` / `question`）：已删除。

## 改词汇

要改本仓库字符串，同步 `docs/agents/issue-tracker.md` 的 kind 表与 `docs/agents/README.md` 摘要。**改状态/分区标签名 = 插件环境检查报「缺 canonical 标签」**；只想换颜色/描述时用 `gh label edit`，名字别动。
