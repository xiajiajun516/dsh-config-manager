# GLOSSARY — 领域词表

> 定位：领域概念的规范用词与禁用同义词 ｜ 真源：src/ 与 docs/architecture/ ｜ 最后核对：2026-12-29
>
> 用途：issue / 计划 / 测试名 / 代码命名用这里的词；「不要写成」列出的词不要再用于命名与新文档。
> 只收跨模块反复出现、且曾经出现过歧义的概念；实现细节看 `docs/architecture/` 对应域文档。

## 同步与通道

| 规范词 | 含义 | 代码落点 | 不要写成 |
|---|---|---|---|
| 通道（channel） | 用户配置的一个同步目的地类型：git / webdav / s3 / gist | `src/sync/sync-config.ts`、`src/utils/shared-constants.ts` 的 `SYNC_CHANNELS` | 传输（transport）、后端（backend） |
| provider | 对象级同步的存储实现（v2 引擎使用，如 `GitProvider`、`WebDavProvider`） | `src/sync/providers/`、`src/sync/contracts.ts` 的 `SyncProvider` | 传输、通道（指实现层时） |
| transport | v1 快照级通道实现；2026-12-29 起仅剩 `S3Transport` 供 `oss:check` 脚本 | `src/sync/s3/s3-transport.ts` | 用它指 v2 provider |
| 同步任务（task） | 一次对象级同步的执行记录与状态 | `src/sync/state/task-queue.ts`、`/sync/v2/tasks` | run（除非指 operation run） |
| 基线（baseline） | 上次成功同步后双方认可的对象哈希集合，用于判「谁改了」 | `src/sync/engine/baseline-store.ts` | 祖先（ancestor 是 v1 快照概念） |
| 账本（ledger） | v2 同步每轮的事务记录（可回退） | `src/sync/state/ledger.ts` | 日志（log） |
| 冲突（conflict） | 同一对象双方都偏离基线的裁决项 | `src/sync/state/conflict-store.ts` | 差异（diff） |

## 备份、导入、恢复与回退

| 规范词 | 含义 | 代码落点 | 不要写成 |
|---|---|---|---|
| 分区（section） | 一类可导出的配置（settings / plugins / mcp …） | `src/schema/section-registry.ts` 的 `SECTION_IDS` | 模块（module）、分类（category） |
| 快照（snapshot） | 一次导出/导入前保存的配置集合 + manifest | `src/core/backup.ts`、`src/core/exporter.ts` | 备份（指格式时） |
| 产物（artifact） | 产物库里可浏览的一项（备份文件、快照、导出包等） | `src/ui/artifact-view.ts`、`src/client/library/` | 记录（record） |
| 导入（import） | 把外部配置包分析并应用进本机 | `src/core/analyzer.ts`、`src/core/importer.ts` | 恢复（restore） |
| 恢复（restore） | 从本机快照把文件写回 | `src/core/restore.ts`、`src/routes/recovery.ts` | 回滚（rollback）、回退（rewind） |
| 回滚（rollback） | **导入失败**时的逆序补偿 | `src/core/import-rollback.ts` | 回退、撤销 |
| 回滚点 / 对话回退（rewind） | 每回合自动留点，之后从某一回合 fork 出新会话 | `src/core/rollback-point.ts`、`src/core/rollback/`、`src/ui/rollback-view.ts` | 回滚（指导入补偿时）、撤销 |
| 撤销（undo） | 同步任务或回退动作的逆向操作 | `src/sync/state/ledger.ts`、`src/client/sync/v2/` | 回滚、回退 |

## 宿主与安全

| 规范词 | 含义 | 代码落点 | 不要写成 |
|---|---|---|---|
| 凭据（credential） | 用户保存的密钥/令牌值，存 DSH credentials | `src/security/`、`src/routes/route-support.ts` | 密钥（secret 指导出包里的加密载荷时） |
| 脱敏（redaction） | 日志/错误/报告里把凭据替换为 [REDACTED] | `src/security/redaction.ts` | 加密（encryption） |
| 救援 / SAFE MODE | 检测到未收敛事务后阻止写操作、提供恢复入口的状态 | `src/core/phase3-host.ts`、`src/core/boot-rescue.ts` | 恢复模式（recovery mode） |
| 环境锁 / 写入门（mutation gate） | 写操作前的全局互斥与 SAFE MODE 检查 | `src/utils/env-lock.ts`、`src/host/mutation-gate.ts` | 互斥锁（泛指） |
| 档案（profile） | DSH 的独立配置实例 `$DSH_HOME/profiles/<name>` | `src/profiles/` | 配置（config） |

## 命名约定

- 文件名描述**职责**，不用审计编号或项目阶段号（如原 SEC-01 模块、`phase3-*`）；历史编号留在注释里做追溯即可。
- 同一概念只用一个词：通道（用户配置的通道类型）/ provider（对象级实现）/ transport（已移除的 v1 快照级实现）。
- 内部目录与文件可以不带 `v2`；对外 URL `/api/dsh-config-manager/sync/v2/*` 与持久化目录 `sync/v2` 是契约，**不能**跟着改名。
- 导入失败补偿与对话回退都曾叫 rollback；新代码用 `import-rollback` / `rollback-point` 区分，不要只写 rollback。
- i18n 目录：`src/core/messages.ts` 是基础目录，`src/core/messages-core-domain.ts` 是 core 域追加目录（`core.*` 键）。
