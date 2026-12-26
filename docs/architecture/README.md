# docs/architecture/ — 当前实现

回答「**我要改这块代码**」：分层与依赖方向、路由与围栏、各链路的状态机与语义、client 装配与样式边界。
判断当前行为以**代码 + 测试**为准；这里写的是代码现在的形状与约束，不是建议。

| 文档 | 覆盖范围 |
|---|---|
| `core.md` | 分层与依赖方向、路由层与围栏（84 条怎么来）、领域模块表、五条关键数据流、结构性债 |
| `capability-map.yaml` | 基础能力模块地图（鉴权/定时/存储/锁/加密/WAL/状态机的路径与导出索引，由 `check-capability-map.mjs` 机检） |
| `backup-restore.md` | 导出、快照、恢复、导入、加密、ZIP 安全边界、失败与回退语义 |
| `sync.md` | 同步状态机、四传输能力差异、自动同步、sessions/optInSections、档案复制 |
| `recovery.md` | 回滚点两态采集、台账与预算、删除集判据、回退 = fork + 归档、SAFE MODE、三道写入门 |
| `recovery-rules.md` | 备份 / 恢复 / 回滚点域的 13 条硬判据（2026-12-08 从 `AGENTS.md` 逐字迁出，原样保留证据指针）；要改这些规则改这里，实现形状仍看 `recovery.md` |
| `sync-rules.md` | 同步域（`src/sync/`）的 13 条硬判据（2026-12-11 从 `AGENTS.md` 迁出）；实现形状看 `sync.md`，协议看 `docs/contracts/sync-channel-v1.md` |
| `sessions-import-export-rules.md` | 会话 / 导入导出 / 外部来源 / `customData` 的 22 条硬判据（2026-12-11 从 `AGENTS.md` 迁出）；实现形状看 `backup-restore.md`、`foreign-import.md` |
| `profiles-and-packaging-rules.md` | Profile / 插件数据 / 打包与发版的硬判据（2026-12-11 从 `AGENTS.md` 迁出）；发版流程看 `DEVELOPERS.md` 与 `docs/contributing/versioning.md` |
| `client-ui-rules.md` | 客户端 / React / UI / 样式 / i18n 的硬判据（2026-12-11 从 `AGENTS.md` 迁出）；样式唯一权威仍看 `DESIGN.md` |
| `testing-rules.md` | 测试编写、池化隔离、内存 Git 替身与性能调度硬判据；静态守卫见 `tests/test-speed-guard.test.ts` |
| `foreign-import.md` | 30 个外部来源的读盘/解析/合成流水线、三入口同源、IR 硬形状、体积守卫、加来源清单 |
| `client-ui.md` | client 装配、四页与加页五处、原语清单、样式/token 守卫、状态归属、i18n、测试口径 |
| `cli-rescue-console.md` | 离线救急台（`dcm web`）的页面结构、样式契约与状态口径 |
| `agent-tools.md` | Agent 工具面（9 个 model tools）、三条硬边界（禁凭据上行/密码只读槽位/预览-执行同指纹）、永久不开放清单、新增工具准入 |
| `architecture-guardrails.md` | 分层与循环依赖的护栏本身：dependency-cruiser 规则表与来源、knip 口径、baseline 维护、加规则的流程 |

## 加一条

- 新模块级文档：`<主题>.md`，kebab-case，一个主题一份；在本表加一行。
- 一次性计划 / 评审 / 台账 / 派工 / 交接稿不进本区：计划类进 `docs/plans/`，审计快照进 `docs/audits/`。
- 只想讲某个取舍为什么这么定 → 写进本文档对应小节的取舍段（裁决口径 → `core.md` §7）；只有真机证据与量化数据 → `docs/evidence/`。
- 对外可见的格式/协议 → `docs/contracts/`，这里只链接，不复制契约正文。

## 不变量

- 本区文档不写成教程或待办；写法是「现在的形状 + 边界 + 改哪里会炸」。
- 引用代码位置写成 路径:行号（真实路径才加反引号；行号漂移时顺手修，`check-doc-paths` 会抓失效路径）。
