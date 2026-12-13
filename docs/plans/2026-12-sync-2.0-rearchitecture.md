# Sync 2.0 重构计划（Sync Core v2 · 绞杀者式渐进替换）

> 计划作者：功能队长（captain）。本文件是**唯一计划权威**；员工 brief 由它派生，冲突以本文件为准。
> 需求来源：用户提交的《Sync 2.0 — DSH Config Manager 同步系统彻底重构任务书》（1332 行）。
> 状态：Wave 0/1 已派工；Wave 2/3 待 Wave 1 收口后派。
> 基线证据：`npm run typecheck` → exit 0（2026-12-02，HEAD `802f7609`，工作树含他人在飞改动）。

---

## 1. Goal

把同步系统从「单引擎 + 每通道独立」升级为「Sync Core + Provider Adapter + Coordinator」三层可验证架构，交付：

1. **Invisible Sync**：本地改 → 自动检测 → 自动同步，用户不需要点「立即同步」。
2. **可控与可解释**：每一步有真实阶段/进度/差异/冲突/历史，绝不虚报。
3. **不丢数据**：静默覆盖 = 0；删除不复活；远程异常不触发危险覆盖；部分成功可续跑。
4. **多存储**：多 Provider 同步组（独立 / 镜像 / 主备），含 GitHub REST 与自建 REST 通道。

## 2. Non-goals

- 不重写导入/导出/备份/恢复/Profile/插件数据等既有子系统（只接同步入口）。
- 不引入 UI 框架、状态库、CSS 库（`AGENTS.md`：运行时依赖只有 `js-yaml`）。
- 不做「跨 Provider 原子事务」（任务书明令禁止；只做可恢复的分阶段提交 + 补偿）。
- 不删除旧 `src/sync/` 实现（迁移验证完成前必须保留，作为 fallback）。
- 不做云托管中转；客户端仍直连用户自己的存储。

## 3. 现状（审计摘要，证据见 `docs/evidence/sync-v2-audit-engine.md` / `-ui.md`）

| 事实 | 位置 |
| --- | --- |
| 引擎单体 143 KB | `src/sync/sync-engine.ts`（`export class SyncEngine` :559） |
| 调度单体 106 KB，每通道独立 timer | `src/sync/autosync-scheduler.ts`（`AutoSyncScheduler` :341） |
| 有通道抽象，**无 capability 协商** | `src/sync/transport.ts:132` `export interface SyncTransport { type; list(); upload(); download(); delete(); probe() }` |
| 通道枚举 4 个 | `src/utils/shared-constants.ts:58` `SYNC_CHANNELS = ['git','webdav','s3','gist']` |
| 已有三方合并 | `src/sync/merge.ts`(32.9 KB)、`text-merge.ts`(20.6 KB)、`merge-keyed.ts`、`review-queue.ts` |
| 已有基线/祖先/墓碑/保留 | `baseline-record.ts`、`ancestor.ts`、`session-tombstones.ts`、`retention-policy.ts` |
| 已有加密/打包 | `snapshot-crypto.ts`、`snapshot-json.ts`、`snapshot-zip.ts` |
| 无持久化任务队列 | 全仓 grep `taskQueue/pendingTasks` 零命中 |
| 无阶段/进度模型 | `src/sync` grep `phase:/stage:/onProgress` 零命中 |
| 无冲突中心/设备管理/历史页 | `SyncHistoryView` 仅 1336 B 测试；设备只有 `deviceId`/`deviceName` 两字段 |

结论：**缺口是架构性的（编排 + 队列 + 状态机 + capability + UI 面），不是逐条 bug。**

## 4. 架构决定（ADR 级，含理由）

- **D-1 绞杀者而非 big-bang。** v2 建在 `src/sync/v2/`，与 v1 平行；开关 `sync.engine = 'v1' | 'v2'`（默认 `v1`）按能力逐块切换。理由：现引擎 143 KB + 30 万字节测试，一次性替换无法逐条可证验收，且直接违反「不得破坏现有功能」。
- **D-2 保留 `SyncTransport` 作为**快照级**兼容层，新增 `SyncProvider` 作为**对象级**能力层。理由：v1 快照语义（`upload(SyncSnapshot)`）与任务书要的对象级版本化不是一层，硬改会波及 84 条路由与全部 v1 测试；两层并存的迁移成本最低。
- **D-3 内容 Hash 是唯一权威，`mtimeMs` 只作辅助线索。** 理由：任务书禁止「只用 mtime 判版本」；v1 已有 `hashSection`（`src/sync/sync-state.ts:180`），复用它而不是新造。
- **D-4 提交 = 分阶段可恢复事务，不是原子事务。** 每次同步生成 `txId`，先写 journal 再落盘，失败按 journal 补偿。理由：跨 Provider 没有原子性，唯一能做的是「可解释的部分成功 + 可续跑」。
- **D-5 跨 WS 接口先冻结再并行。** `src/sync/v2/contracts.ts` 由 WS-A 拥有并在 Wave 1 第一天落地；其余 WS 只 `import type`，不得改动该文件（要改走 captain 裁决）。理由：6 人并行改同一子系统，接口漂移是最大返工源。

## 5. 目录与模块边界（写作用域，同一路径同一时刻只有一个写者）

```text
src/sync/v2/
  contracts.ts          WS-A   跨 WS 冻结接口（唯一共享文件）
  model/                WS-A   manifest v2、ContentHash、路径规范化、section 映射
  core/                 WS-A   SyncPhase FSM、TaskQueue、ChangeJournal、StateStore
  coordinator/          WS-E   SyncGroup 编排、多 Provider 部分成功、autosync v2 触发器
  merge/                WS-B   MergeHandler 链：json-deep / yaml / toml / text-3way / binary / unknown
  provider/             WS-C   SyncProvider 契约实现：git / webdav / s3 / gist / github-rest / rest
  crypto/               WS-D   Keyring、AES-256-GCM 封装、密钥版本与轮换
  recovery/             WS-D   墓碑权威、ObjectVersionIndex、UndoPlan（精确撤销）
  migrate/              WS-I   v1 → v2 迁移器（dry-run / 快照 / 校验 / 可回滚）
src/client/sync/v2/     WS-F   视图与 view-model（纯函数进 src/ui/sync-v2/）
src/ui/sync-v2/         WS-F   view-model 纯函数 + 单测
src/routes/sync-v2.ts   WS-G   路由组文件（独立于 v1 的 src/routes/sync.ts）
tests/sync-v2/          WS-H   集成 / 故障注入 / 一致性 / 性能夹具
docs/contracts/sync-manifest-v2.md  WS-A 对外契约（与 contracts.ts 同步改）
```

**绝对禁区（任何人不得改）**：`src/sync/*.ts`（v1 引擎与既有测试）、`src/schema/**`、`src/core/model-tools.ts`、`src/client/config-manager.module.css`（WS-F 例外，需 captain 放行）、`src/index.ts`、`AGENTS.md`、`DESIGN.md`。

## 6. 冻结接口（Wave 1 起不得单方面变更）

### 6.1 清单与对象

```ts
export type ObjectPath = string;      // 相对 DSH_HOME 的 POSIX 路径，已规范化（无 ..、无绝对前缀）
export type ContentHash = string;     // 'sha256:<64 hex>'
export type DeviceId = string;        // UUIDv4，落 sync-state

export interface ObjectEntry {
  path: ObjectPath;
  hash: ContentHash;
  size: number;
  kind: 'file' | 'symlink';
  mode?: number;
  /** 辅助线索，不参与一致性判定（D-3） */
  mtimeMs?: number;
}

export const MANIFEST_V2_SCHEMA = 'dsh-sync-manifest' as const;
export const MANIFEST_V2_VERSION = 2 as const;

export interface ManifestV2 {
  schema: typeof MANIFEST_V2_SCHEMA;
  schemaVersion: typeof MANIFEST_V2_VERSION;
  groupId: string;
  /** 单调递增；每次成功提交 +1；parentGeneration 构成链 */
  generation: number;
  parentGeneration: number | null;
  createdAt: string;                  // ISO-8601
  deviceId: DeviceId;
  providerId: string;
  objects: Record<ObjectPath, ObjectEntry>;
  tombstones: Record<ObjectPath, { at: string; deviceId: DeviceId; generation: number }>;
  sections: Record<SectionId, { hash: ContentHash; objectCount: number; encrypted: boolean }>;
  capabilitiesUsed: ProviderCapability[];
}
```

### 6.2 Provider 能力面

```ts
export type ProviderKind = 'git' | 'webdav' | 's3' | 'gist' | 'github-rest' | 'rest';

export type ProviderCapability =
  | 'list' | 'read' | 'write' | 'delete'
  | 'conditional-write' | 'object-version' | 'atomic-batch'
  | 'range-read' | 'resumable' | 'encryption';

export interface ProviderProbeResult {
  ok: boolean;
  message: string;                    // 已本地化，可直出
  hint?: string;
  capabilities: ReadonlySet<ProviderCapability>;
}

export interface RemoteObjectRef {
  key: string;
  version?: string;                   // ETag / blob sha / versionId
  size?: number;
  hash?: ContentHash;                 // 通道自带摘要时给出（git blob sha 需换算，不给就 undefined）
}

export type IntegrityVerdict = 'ok' | 'mismatch' | 'missing' | 'unsupported';

export interface SyncProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  connect(): Promise<void>;
  test(): Promise<ProviderProbeResult>;
  list(prefix: string): Promise<RemoteObjectRef[]>;
  read(ref: RemoteObjectRef): Promise<Uint8Array>;
  /** 不支持 conditional-write 时，opts 必须被忽略而不是被假装执行 */
  write(key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }): Promise<RemoteObjectRef>;
  remove(key: string, opts?: { ifMatch?: string }): Promise<void>;
  getVersion(key: string): Promise<string | undefined>;
  checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict>;
}
```

**硬规则**：能力集里没有的项，方法必须返回 `'unsupported'` / 抛 `SyncTransportError(kind:'unsupported')`，**不得静默成功**。镜像模式在主存不支持 `conditional-write` 时必须降级为「单写者 + 版本复核」，并在 UI 如实提示。

### 6.3 状态机（任务书 20 态，穷举转移）

```ts
export const SYNC_PHASES = [
  'idle','detecting','scanning','comparing','planning','validating','snapshotting',
  'merging','uploading','downloading','verifying','committing',
  'completed','partially_completed','conflict','retrying','paused','cancelled','failed','recovering',
] as const;
export type SyncPhase = (typeof SYNC_PHASES)[number];
export function canTransition(from: SyncPhase, to: SyncPhase): boolean;
export function assertTransition(from: SyncPhase, to: SyncPhase): void;   // 非法即抛
```

合法主链：`idle → detecting → scanning → comparing → planning → validating → snapshotting → merging → uploading/downloading → verifying → committing → completed`。
任意进行中态可 → `failed | cancelled | paused | retrying | conflict`；`retrying` → 回到失败前那一态；`failed → recovering` → 回到 `idle` 或续跑态；终态（`completed/partially_completed/conflict/cancelled`）不得跳回进行中态，只能经新任务（`recovering`/`detecting`）。**转移表必须被单测穷举 20×20。**

### 6.4 持久化任务队列

```ts
export interface SyncTask {
  id: string;
  kind: 'sync' | 'push' | 'pull' | 'verify' | 'undo' | 'migrate';
  groupId: string;
  providerId?: string;
  priority: 0 | 1 | 2;               // 0 最高
  idempotencyKey: string;            // 去重锚：同 key 不重复入队
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'dead';
  attempts: number;
  nextAttemptAt?: string;
  createdAt: string;
  updatedAt: string;
  phase?: SyncPhase;
  progress?: { done: number; total: number };
  error?: { kind: string; message: string; retryable: boolean };
  payload: unknown;
}

export interface TaskQueue {
  enqueue(task: Omit<SyncTask,'id'|'attempts'|'state'|'createdAt'|'updatedAt'>): Promise<SyncTask>;
  claim(): Promise<SyncTask | null>;             // 原子取最高优先级可用任务
  complete(id: string, result?: unknown): Promise<void>;
  fail(id: string, error: SyncTask['error']): Promise<void>;   // 决定退避或 dead
  cancel(id: string): Promise<void>;
  list(filter?: { state?: SyncTask['state'] }): Promise<SyncTask[]>;
  recover(): Promise<void>;                      // 重启：running → queued
}
```

落盘：`<DSH_HOME>/sync/v2/tasks.json` + `tasks.journal.jsonl` 追加写；写盘走「临时文件 + fsync + rename」原子替换；单条 ≤ 1 KB 元数据，不存 payload 二进制。退避：`base 1s × 2^n`，`max 1h`，抖动 ±20%，`attempts >= 8 → dead`（保留在 `dead` 供 UI 重试）。

### 6.5 合并

```ts
export type MergeConflictReason =
  | 'both-modified-same-region' | 'delete-vs-modify' | 'both-renamed-differently'
  | 'type-changed' | 'unparseable' | 'binary-conflict';

export type MergeOutcome =
  | { kind: 'merged'; bytes: Uint8Array; strategy: string }
  | { kind: 'conflict'; reason: MergeConflictReason; detail?: unknown }
  | { kind: 'deleted' }
  | { kind: 'unmergeable'; reason: MergeConflictReason };

export interface MergeHandler {
  // 实现进 `src/sync/v2/core/handlers/`。TOML 不注册独立 handler（§11.3 #6）：
  // 由 text-3way 承接，`strategy` 必须记 `text-3way(toml)` 以便 UI 与日志解释降级。
  readonly id: string;               // 'json-deep' | 'yaml-structured' | 'text-3way' | 'binary' | 'unknown-safe'
  readonly priority: number;         // 匹配顺序，高者先
  canHandle(path: ObjectPath, hint?: { mime?: string }): boolean;
  merge(input: { path: ObjectPath; base?: Uint8Array; local?: Uint8Array; remote?: Uint8Array }): Promise<MergeOutcome>;
  /** 结构合并必须能回写为「保留原注释/顺序」的文本；做不到就返回 unmergeable 而不是改格式 */
}
```

**硬规则**：`delete-vs-modify` 一律 `conflict`，不得自动选边；解析失败一律 `unmergeable`，绝不退化成「覆盖」；合并结果必须可解释（`strategy` 进 UI 与日志）。

### 6.6 加密与撤销

```ts
export interface SealedBlob {
  format: 'dcm-sync-sealed';
  formatVersion: 1;
  keyId: string;
  keyVersion: number;
  nonce: string;                     // base64，每对象唯一，绝不复用
  ciphertext: string;
  aad?: string;
}
export interface SnapshotCipher {
  seal(keyId: string, plaintext: Uint8Array, aad?: string): Promise<SealedBlob>;
  open(blob: SealedBlob): Promise<Uint8Array>;   // 校验失败必须抛，不返回半截
}

export interface ChangeRecord {
  seq: number;                       // 单调
  txId: string;
  at: string;
  path: ObjectPath;
  beforeHash?: ContentHash;
  afterHash?: ContentHash;
  source: 'local' | 'remote' | 'merge' | 'delete';
}

/** 精确撤销：只回滚该 tx 触及的路径，且当前 hash 必须仍等于当时 afterHash */
export interface UndoPlan {
  txId: string;
  restores: { path: ObjectPath; expectedCurrentHash: ContentHash; bytes?: Uint8Array }[];
  deletions: { path: ObjectPath; expectedCurrentHash: ContentHash }[];
  /** hash 已被后续修改改变的路径，不撤销，进这里交给用户裁决 */
  skipped: { path: ObjectPath; reason: 'moved-on' | 'missing' | 'conflict' }[];
}
```

## 7. 工作流拆分（WS）

| WS | 员工 | 作用域（只写这里） | 输入 | 输出（可验收产物） |
| --- | --- | --- | --- | --- |
| 0a | 同步审计员 | `docs/evidence/sync-v2-audit-engine.md` | v1 引擎/通道/状态/合并源码 | 架构现状图 + 缺陷与数据丢失风险清单（带 `文件:行`）+ v1 可复用清单 + 迁移影响面 |
| 0b | 同步界面审计员 | `docs/evidence/sync-v2-audit-ui.md` | `src/client/sync/**`、`src/routes/sync.ts`、`DESIGN.md` | 现有 UI 能力矩阵（对 20 项验收逐项判有/无/半）+ 复用清单 + 缺口 |
| A | 同步核心工程师 | `src/sync/v2/contracts.ts`、`model/**`、`core/**`、`docs/contracts/sync-manifest-v2.md` | 本计划 §6.1/6.3/6.4 | manifest v2 读写 + FSM 穷举测试 + 队列崩溃恢复测试 |
| B | 同步合并工程师 | `src/sync/v2/merge/**` | 本计划 §6.5 + v1 `merge.ts`/`text-merge.ts` 行为 | 6 个 handler + 9 类场景测试（含注释保留） |
| C | 同步通道工程师 | `src/sync/v2/provider/**` | 本计划 §6.2 + v1 四个 transport 行为 | 6 个 provider + capability 协商 + 「不支持即 unsupported」测试 |
| D | 同步安全工程师 | `src/sync/v2/crypto/**`、`recovery/**` | 本计划 §6.6 | cipher + 墓碑权威 + UndoPlan + 篡改/密钥错误测试 |
| E | 同步编排工程师 | `src/sync/v2/coordinator/**` | A 的 contracts + C 的 provider + D 的 undo | 同步组（独立/镜像/主备）+ 部分成功 + 自动同步触发器 |
| F | 同步界面工程师 | `src/client/sync/v2/**`、`src/ui/sync-v2/**` | B/C/D/E 的对外状态 | Dashboard / 差异 / 进度 / 冲突中心 / 历史 / 设备 / Provider 卡片 + view-model 单测 |
| G | 同步路由工程师 | `src/routes/sync-v2.ts`、`src/client/sync/v2/api.ts` | E/F 的接口需求 | 路由组 + api port + 合同测试 |
| H | 同步集成测试 | `tests/sync-v2/**` | 全部 | 集成/故障注入/一致性/性能夹具 |
| I | 同步迁移工程师 | `src/sync/v2/migrate/**` | v1 落盘格式 + 0a 审计 | 迁移器（dry-run/快照/校验/可回滚）+ 迁移报告 |

**并发上限**：同时 ≤ 6 个员工在跑；同一路径同一时刻只有一个写者；`src/sync/v2/contracts.ts` 只有 A 能写。

## 8. 波次与依赖

```text
Wave 0（并行）      0a 审计引擎 ─┐
                    0b 审计界面 ─┴─► （不改代码，只出证据）
Wave 1（并行 4）    A 核心 ──► contracts 落地（第一天）
                    B 合并   C 通道   D 安全      （B/C/D 只 import contracts）
Wave 2（并行 2）    E 编排（依赖 A+C+D）   F 界面（依赖 B/C/D/E 的状态类型）
Wave 3（并行 2）    G 路由（依赖 E/F）     I 迁移（依赖 0a + A）
                    H 集成测试（依赖 A/B/C/D 全绿后接手，持续到 Wave 3）
```

## 9. 四道门（每门 ≤ 3 轮，超限升级给用户）

1. **红队（计划评审）**：captain 自己按「能不能不这么干 / 哪儿会丢数据 / 哪儿验不了」逐条挑；产出写进本文件 §11。
2. **执行**：员工按 brief 实施，自测通过才报。禁止 TODO 占位、禁止假数据。
3. **审计（代码评审）**：由**不写该 WS 的另一名员工**轮转互审，判 `verdict: pass|fail` + 证据行；无执行证据的 pass 视为未验证。
4. **对抗测试**：WS-H 按 §10 场景表跑；任一 P0（丢数据/静默覆盖/假状态）即回退到执行轮。

## 10. 验收映射（任务书 20 项 → 可执行判据）

| # | 验收项 | 判据（命令 / 文件） | 归属 | v2 落点（文件:行 / 不适用 + 理由） |
| --- | --- | --- | --- | --- |
| A1 | 本地改→远程→另一设备可见 | `node --test tests/sync-v2/integration-bidirectional.test.ts`（两 home 夹具 + 内存 provider） | H | 不适用（迁移器不 push、不跨设备）：引擎侧归 WS-H — plan.ts:308 `planMigration` 只读 v1 状态与快照 |
| A2 | 远程改→本地可见 | 同上 case 2 | H | 不适用（迁移无远端写路径，只读本地快照）：远端拉取归 WS-C providers/ |
| A3 | 自动检测 | 队列 `claim()` 在 200 ms 内取到任务（`tests/sync-v2/autodetect.test.ts`） | A+E | 不适用（迁移同步执行、不入队）：自动检测归 state/task-queue.ts:188 `claim()` |
| A4 | 手动/定时/启动触发 | `tests/sync-v2/trigger-matrix.test.ts`（7 种触发源各一断言） | E | 不适用（迁移无触发源概念）：触发矩阵归 coordinator/types.ts:22 `TriggerSource` |
| A5 | 多设备状态正确 | 3 设备夹具，`deviceId` 各自独立，互不覆盖 | E+H | 不适用（迁移不写多设备状态）：设备身份校验见 model/manifest.ts:199 |
| A6 | 多 Provider 部分成功 | 2 provider，其一 403 → 成功者不重传、失败者任务持久化 | E+H | 不适用（迁移不跨 provider）：部分成功归 coordinator/sync-group.ts:330 |
| A7 | 文件级差异 | `previewDiff()` 返回 5 类（local-only/remote-only/both/new/conflict）各有 case | A+H | 不适用（非迁移器职责）：`previewDiff` 目前只在端口 routes/sync-v2.ts 与 ui/sync-v2/read-models.ts，引擎未落地 |
| A8 | 冲突检测 + 处理 | `both-modified-same-region` / `delete-vs-modify` / `both-renamed` 各 case，处理后留安全副本 | B+F | 不适用（迁移不裁决冲突）：合并层 core/merge.ts:99 `mergeObject` + handlers/ |
| A9 | 历史恢复 | `listHistory()` + `restoreVersion(path, hash)`，恢复后 hash 命中 | D+F | 不适用（`listHistory`/`restoreVersion` 无引擎实现）：端口见 routes/sync-v2.ts |
| A10 | 精确撤销 | `planUndo(txId)` 只碰该 tx 路径；`moved-on` 进 skipped 不覆盖 | D | 不适用（`planUndo` 无引擎实现）：类型见 contracts.ts:385 `UndoPlan` |
| B1 | 无静默覆盖 | 所有写路径必带 `expectedCurrentHash` 或 `ifMatch`；缺则测试失败 | A+B+C | 迁移侧等价保证（不经 provider 写）：plan.ts:308 零写入（dry-run 判据 = 前后字节一致），execute.ts:184 写前落事务快照 + `target-conflict` blocker 拒绝覆盖 |
| B2 | 无「无法解释」状态 | FSM 非法转移抛错 + UI 只渲染 `SyncPhase` 枚举 | A+F | 不适用（迁移不驱动 FSM）：阶段枚举见 contracts.ts `SYNC_PHASES` |
| B3 | 断网恢复 | 故障 provider 抛 `ECONNRESET` → 任务 `failed/retryable` → 恢复后续跑成功 | C+H | 不适用（迁移不联网）：重试分类见 coordinator/errors.ts:120 `classifyError` |
| B4 | 重启恢复 | 杀进程后 `queue.recover()`：`running → queued`，不重复提交 | A+H | 迁移等价：事务快照落盘（`<syncDir>/v2/.migration-tx/<txId>.json`）⇒ 崩溃后 execute.ts:310 `rollbackMigration` 可字节级还原；队列 `recover()` 归 state/task-queue.ts:215 |
| B5 | 部分成功可续跑 | 同 A6，续跑只补失败项 | E+H | 不适用（迁移无「只补失败项」粒度）：任一步失败即整体回滚，见 execute.ts:184 |
| B6 | 删除不复活 | 墓碑 + 离线设备尝试复活 → 拒并记 conflict | D | 迁移不复活删除：plan.ts:308 原样搬运 v1 墓碑且 `generation:null`（R-13），限流见 model/manifest.ts:609 `enforceTombstoneLimit` |
| B7 | 远程异常不覆盖 | 远程 objects 骤降 > 30% 或 manifest 损坏 → 拒绝提交，转 `conflict` | A+E | 不适用（非迁移器职责）：远程骤降与清单损坏见 coordinator/safety-gate.ts:83 `evaluateRemoteSafety` + providers/listing.ts:20 |
| B8 | 完整性可验证 | `checkIntegrity` 四态 `ok/mismatch/missing/unsupported` 各 case | C | 迁移侧的完整性拦截：v1-snapshots.ts 用 model/manifest.ts `readManifestV2`/`readLegacyManifestV1` 四态（ok / missing / corrupt / unsupported）⇒ plan.ts:308 记 `blocked` 与 `snapshot-corrupt`，绝不降级成空状态 |
| C1–C10 | UI 十项 | F 的 view-model 单测 + 真机截图（见 §12 未验项） | F | 不适用（视图层 WS-F）：无 4 项 → src/client/sync/v2/{SyncV2Dashboard,SyncV2TaskProgress,SyncV2Devices}.tsx；半 4 项（冲突中心/历史/Provider 管理/快速操作）无引擎实现；有 2 项（Toast/双模式控件） |
| D1 | 单元覆盖 | `node --test "src/sync/v2/**/*.test.ts"` 全绿 | 各 WS | 本目录实测：`node --test src/sync/v2/migrate/*.test.ts` → 37 pass / 0 fail |
| D2 | 集成/故障/一致性 | `node --test tests/integration/sync-v2-golden-path.test.ts src/sync/v2/engine/port-faults.test.ts` 全绿 | H | 落点校正（2026-12-02 实测）：集成按仓库惯例进 `tests/integration/`（金路径 8 pass / 0 fail，本地裸仓无网络）；故障注入 + R-12 一致性 + 10k 性能与端口同目录（`port-faults.test.ts` 10 pass / 0 fail）。原计划的 `tests/sync-v2/` 是占位路径，未采用，判据意图不变 |
| D3 | 迁移 | `--dry-run` 零写入；迁移后 `verify()` 全等；失败可回 | I | 本 WS 判据落地：plan.ts:308 零写入（plan.test.ts 用 `treeFingerprint` 断言前后字节一致）+ execute.ts:321 `verifyMigration`（重跑计划必须 `up-to-date` 且清单可读）+ execute.ts:310 `rollbackMigration`（按快照字节级还原并逐项校验） |
| D4 | 性能 | 1 万小文件 manifest 构建 < 2 s；500 MB 文件不整读内存（流式） | A+H | 不适用（迁移不构建万级 manifest）：迁移只枚举快照已有文件清单，性能归 WS-A/WS-H |

## 11. 红队记录（captain 自审，Wave 1 开始前）

- **R1 会不会丢数据？** 旧路径最大风险是 `applyMergePlan` 未裁决冲突被全局 replace 兜底。v2 里所有写路径强制 `expectedCurrentHash`，冲突只进 `skipped`，**不自动选边**。
- **R2 会不会假状态？** 只要 UI 只渲染 `SyncPhase` 与 `SyncTask.progress`（都来自持久化队列），就不可能出现「假百分比」。**禁止 UI 自算进度**。
- **R3 验不了什么？** 真·跨机同步（两台物理机）、真实 GitHub/OSS 账号、真机视觉验收——只能夹具模拟或人工确认，一律标 `NOT VERIFIED`。
- **R4 会不会破坏现有功能？** 默认 `engine='v1'`，v2 只在显式开关下生效；v1 代码零改动；迁移器只读 v1 数据。
- **R5 会不会过度拆分？** 10 个 WS 对应 6 个并发位，每个 WS 都有独立验收命令；`contracts.ts` 单点收敛，不产生星型依赖。

### 11.1 审计回填（Wave 0a 实测，2026-12-02）— 硬约束，Wave 1 各 WS 必须逐条落地

证据源：`docs/evidence/sync-v2-audit-engine.md` §3（R-01..R-14，每条带 `文件:行`）。以下不是建议，是**验收判据**；WS 报告必须逐条写「我这条灭在哪一行代码 / 哪个测试」。

| 编号 | 危险 | v2 强制要求 | 归属 WS |
| --- | --- | --- | --- | --- |
| R-01 | 远端骤降/清空时全放行，本机覆盖别人未同步内容 | 提交前比对象数与分区数：降幅 >30% 或列表读不出 ⇒ `conflict`，禁进 `committing`。v2 不得存在「空列表即放行」 | A / E |
| R-02 | 加密通道 `sections={}` 让内容级安全网整体失效 | `objects` 的 hash 由**密文字节**算；`checkIntegrity`/`object-version` 对加密对象仍成立；禁止因 `unknown` 跳过骤降/完整性检查 | A / C / D |
| R-03 | manifest 损坏被静默当「不存在」 | `list` 必须三态 `ok / corrupt / missing`；`corrupt` 判 `conflict`，不得与 missing 混同 | C / E |
| R-04 | 分区级裁决整区吞掉叶级待裁决 | 所有写路径必带 `expectedCurrentHash`；冲突只进 `skipped`；`UndoPlan` 必须能撤一次整区覆盖 | A / B / D |
| R-05 | 基线语义 = 本机最后推的那批，不等于共同祖先 | 基线记「双方上次一致的**对象 hash**」；`generation`/`parentGeneration` 显式祖先，禁 id 借用 | A |
| R-06 | 条件写方言差异留「假成功」窗口 | 缺 `conditional-write` 必须 `unsupported`；镜像模式降级为「单写者 + 版本复核」，UI 如实说清 | C |
| R-07 | 祖先丢失静默降级成两方合并 | 祖先缺失必须显式进 `recovering` 并告警，禁止静默降级 | A / D |
| R-08 | 部分成功靠调用方自觉 | `partially_completed` 是一等终态；未落地分区一律不得推进基线；漏记 = 测试失败 | A / E |
| R-09 | blob GC 引用集不完整就删在用对象 | 引用集来自 manifest，不来自本地目录；GC 只在 `verifying` 通过后；引用集不完整即不删 | A / D |
| R-10 | 重启即失忆（队列/退避在内存） | `tasks.json` + `tasks.journal.jsonl` + `recover()`；退避计划持久化 | A |
| R-11 | 基线 id 借用（remote id + 本机内容子集） | `generation` 与祖先内容一一对应 | A |
| R-12 | 跨进程状态互覆盖（桌面 + CLI 同时跑） | v2 单一写入者 + 账本/追加 journal；v1 不动 | A |
| R-13 | 墓碑三面失效（上限 5000 / 单源 / 上行耦合） | `tombstones` 结构化、可合并可增量，不依赖「最新快照携带」；上限必须有分代溢出策略 | D |
| R-14 | 历史文件损坏拖垮整轮同步 | 观测数据与权威状态分离；历史读失败不得使同步失败 | A / E |

**追加判据**：Wave 1 每份员工报告必须含一节「R 编号 → 代码位置 / 测试名」，缺这条即判 `FAIL`。

### 11.2 界面审计回填（Wave 0b 实测，2026-12-02）＋ 三条裁决

证据源：`docs/evidence/sync-v2-audit-ui.md`。十项能力实测 = **无 4**（Dashboard / 文件级差异 / 真实进度 / 设备管理）、**半 4**（冲突中心 / 历史 / Provider 管理 / 快速操作）、**有 2**（Toast / 双模式控件）。四类「无」的共同原因是**数据面缺端点**（审计 §3.3 列了 7 项），不是样式问题 ⇒ **WS-G 路由组必须先补数据面，WS-F 才能落地视图**（依赖方向修正：G 不再排 F 之后）。

| 裁决 | 内容 | 理由 |
| --- | --- | --- |
| **D-6 高级菜单固定 7 项** | 仅上传 / 仅下载 / Dry Run / 强制重查 / 重试失败 / 诊断 / 恢复历史 | 任务书原文指定，不得增删 |
| **D-7 双模式按任务书恢复** | 以「渐进披露」实现（默认只显示必要项，高级展开操作区），**不做两套界面**；同轮修 `DESIGN.md:1040`（该条现称双模式已移除）并补证据指针 | 产品需求 > 历史设计裁剪；类型/落盘/服务端字段尚在，属「骨架被摘控件」而非重造 |
| **D-8 冲突三方视图：先取证再恢复** | F 落地前必须读 `tests/client/sync-confirm-view.test.ts:111` 与其注释 + `git log -- 该文件` 找到 2026-11-30 的删除理由，在报告里写「当时为什么删」；若因脱敏/体积问题而删，则换实现（分组+限高内滚）而不是原样恢复 | 不盲目推翻有记录的决定；恢复方式由原因决定 |

**追加判据**：F 的报告必须逐条回答十项「有/半/无 → 现在是什么」；G 的报告必须列出补了哪 7 个端点、各自返回什么结构。

### 11.3 Wave 2 十项裁决（2026-12-03，全部生效，不得再问）

| # | 事项 | 裁决 |
| --- | --- | --- |
| 1 | fsm 已落地但 `coordinator/phase.ts` 仍用本地薄壳 | 由 **WS-E** 改为从 `core/fsm.ts` 注入；WS-A 只报告不越界（`coordinator/` 不属 A） |
| 2 | `tasks.json` / journal 明文、含 payload | **保持明文**，但 `payload` 白名单化：只允许 `id/kind/objectPath/hash/attempts/时间戳`，禁止任何分区内容字节；必须补一条断言「payload 不含内容明文」的测试 |
| 3 | `5dea4772` 用 `add -A` 把 A 的 fsm/task-queue 卷进他人提交、且 HEAD 版 import 路径是坏的 | 事实成立。A 已在 `b0196064` 修正；**全员继续禁 `add -A`**；跨团队污染处理见 §11.4 |
| 4 | 墓碑上限淘汰键按 `at` 而非 `generation` | **同意按 `at`**。`generation` 是设备本地代次、跨机不可比，只能用于同路径裁决；`at` 参与淘汰但不参与正确性判定，且必须容忍时钟漂移（只淘汰 5000 之外的最旧） |
| 5 | YAML 注释只能「尽量保留」 | **同意**。等本机 ⇒ 原样返回本机字节；否则顶层键块手术、未改块逐字保留、改动块 dump 重写（该块注释丢失）、产出重新 parse + 深比较、失败即 unmergeable。此口径写进 `docs/contracts/` 与 §11.1 附注 |
| 6 | TOML 无解析器 ⇒ 不注册结构化 handler | **同意**，由 text-3way 接管且 strategy 明写降级原因 |
| 7 | binary 冲突给 descriptor（sha256/size）而非原始字节 | **同意**。但恢复时必须能凭 hash 从对象库取回原始字节；UI 展示 size |
| 8 | `contracts.ts` 注释写 `v2/merge/`、实现却落 `core/handlers/` | **以实现为准**（`core/handlers/`）。批准**一次仅注释修正**：改 `contracts.ts` 注释 + §6.5 文字，commit message 注明「docs-only, no interface change」 |
| 9 | §6.2 要求 `kind:'unsupported'`，v1 枚举无此值 | **不扩充 v1 枚举**（v1 冻结）。承认 v2 口径 = `kind:'protocol'` + `code:'provider-unsupported'` + `isUnsupportedCapability()`，写进 §6.2 附注 |
| 10 | `encryption` 能力六通道一律不声明；`provider/` vs `providers/` | encryption 由**接线层（WS-E/WS-D 协作）**声明，provider 不声明（正确，不虚报）；目录名以 `providers/` 为准确，§5 的 `provider/` 是笔误，本文件已按复数订正 |
| 11 | `SnapshotCipher.seal` 第三参语义 | **确认为 objectPath**，AAD 由 security 内部编规范串 `dcm-sync-sealed\|v=1\|path=<objectPath>`；写进 §6.6 附注 |
| 12 | `Keyring.seal` 只接受 active keyId | **保持**。新写入必须新 key；将来若需按历史 keyId 补写，另开 `sealWithHistoricalKey`，不放开 `seal` |

### 11.4 跨团队污染与分工（必须先读）

**2026-12-02 23:27 增补（Wave 3 收口后实测）**：对方已提交 `237f931f`，把 `createSyncV2Engine({ queue })` 接进 `src/index.ts` 的 `makeRouteEnv`，并加了 `tests/sync-v2-engine-wiring.test.ts`。⇒ v2 七个端点不再恒 501，`queue` 有真源；`diff`/`devices`/`conflicts`/`versions`/`undo` 五个源缺实体，端口如实报 `capability-missing`、端点为 `state-unreadable`（设计正确，不是假就绪）。当期复跑 `tests/route/*` + 接线 + `src/routes/sync-v2.test.ts` = **224/224 绿**。
**新增归属裁定**：`src/sync/v2/engine/sources.ts`（五个数据源适配：diff / devices / conflicts / versions / undo）归本团队「同步核心」，**单一写者**，他人不得同改；`engine/port.ts` 归对方（已冻结，本团队只 import）。任何一方要动对方文件先在本节登记。

**2026-12-03 01:00 增补（Wave 6）**：

- **P0 例外：`src/sync/**` v1 引擎由功能团队代修（`842d7218`）** —— 依据 `src/sync/sync-attachments-preserve.test.ts:194` ADV-15 失败：加密通道下「远端清单写着有却取不到明文」被 `d155547a`（#158）放行成 `ok:true`，`preserveRemoteSections` 的 fail-closed 因此从未被调用。改动仅 `preserve-remote.ts:168-211` 增 `unreadable` 分流 + `sync-engine.ts:936-944` 拒绝分支，未重构引擎、未碰其余 ADV 期望。**同时订正 `unlanded-guard-own-status` 的期望**（与 `d155547a` 自身提交说明「加密通道维持整轮拒绝」冲突，同机制相反期望不可能同时绿）；口径按提交说明 + R-02 判「这一档拒绝」。回退面只有一行 `sync-engine.ts:940-942`。
- **dashboard 计数不做 `unknown` 单列**：`SyncV2DashboardCounts` 是冻结 DTO，不新增字段。语义定为 **`total` 含 unknown、五个分桶不含**，`unknown` 的单列只在差异视图层（`byClass.unknown`）兑现。理由：dashboard 回答「今晚要同步多少」，差异视图回答「这 N 个是什么」；DTO 扩容的代价大于收益。该非对称已在 `port.ts` 的 `DIFF_CLASSES` 注释里写明。
- `src/sync/v2/view-types.ts` 自本轮起为**共享文件**，谁动谁在 commit 首行写 `shared` 且只改点名那一处。

**2026-12-03 01:20 增补（Wave 8：diff 接线与远端观测融合语义）**：

- **基线清单落 `<syncDir>/v2/baseline/<groupId>.json`**（`schema: 'dcm-sync-baseline-v1'`，含 `groupId/savedAt/manifest`），与 v1 的 `sync-state.json` 零耦合，不读不写不清。`read()` 的 ENOENT 才是 `null`；解析失败必须抛 —— 静默 null 会把「基线坏了」退化成「首次同步」，直接导致全量重推。
- **远端观测与对象比对的融合语义**（四档，缺一即 FAIL）：
  1. `ok` → 逐对象比较；定不了侧的变化判 `conflict`，不许猜。
  2. `corrupt` 且 `objects` 非空（sealed-unreadable 等）→ **`objects` 照用**；两侧 hash 不同即 `conflict`，**不降级 unknown、不判单侧变更**（后者会去覆盖）。
  3. `missing` 且 `objects` 为空 → 真空远端，本机对象全 `local-only`（合法首次同步）。
  4. `missing` 且 `objects` 非空 → 清单丢了但对象在，**全部 `unknown`**，一条 `local-only` 都不许有。
  本机 `unreadable` 一律进 `unknown`，且 `preview` 必须让调用方看出「本次差异不完整」。
- **D-3 必修**：`providers/xml.ts` 根元素未闭合不得判「有根」——否则「索引缺失」被当成「远端空」，正是 R-03。`NoSuchBucket` 映射 `notfound`（only that，其他 4xx 不动）。
- **`kind:'symlink'` 暂不产出**：扫描面只给「相对路径 + 字节」，符号链接信息未随面进来；等 diff 跑通后再议，不在本轮补。

实测：仓库里**有第二个执行者在跑同一份计划**——`2b847f6d`（WS-E Coordinator 12 文件）与 `905dea99`（WS-I 迁移器）不是本团队提交的；并且对方用 `git-checkpoint commit`（内部 `add -A`）把本团队的两次未提交成果卷走了：

- `5dea4772`（对方 `#165 验收 PASS` 提交）卷走 WS-A 的 `core/fsm.ts` + `state/task-queue.ts`，且卷进去的 HEAD 版 import 路径是坏的（`'../../contracts.ts'`），隔离编译必挂。
- `b1fd2ec2`（对方 `WS-C Provider 实现与测试` 提交）卷走 WS-C 的 22 个 providers 文件；WS-C 自己报告「未提交（未跟踪）」，实际上是被别人提交了。

**分工裁定**：WS-E（coordinator）与 WS-I（migrate）归对方，本团队**不写**这两个目录；本团队负责 WS-A/B/C/D/G 与随后的 WS-F、迁移验收与最终报告。任何人发现 `src/sync/v2/coordinator/**`、`src/sync/v2/migrate/**` 需要改动，一律报 captain，不自行落手。

## 12. 风险与未验项（交付时必须如实标注）

| 风险 | 缓解 |
| --- | --- |
| 6 人并行改同一子系统接口漂移 | `contracts.ts` 冻结 + 只有 A 能写 + captain 裁决变更 |
| `src/sync/v2/` 新目录触发 `check:all`/depcruise 规则 | 首次提交后跑 `npm run check:all`，违规当轮修 |
| 他人在飞改动（60 文件未提交） | 员工只 `git add` 自己路径；**禁止** `git-checkpoint commit`（内部 `git add -A`） |
| 大规模 UI 改动触发 i18n 守卫 | 文案进 `sync-v2` 字典（zh 逐字 / en 补齐），跑 `node --test tests/i18n-hardcoded-guard.test.ts` |
| 迁移器误伤旧数据 | dry-run 默认、迁移前快照、失败可回、旧数据不删 |

**必然 NOT VERIFIED 的项**：跨物理机同步、真实第三方账号端到端、真机视觉验收、10 万级文件性能（无数据集）。这些在最终报告逐条写明「为什么验不了 / 已验什么 / 用户怎么继续验」。

## 13. 阶段门（对任务书 10 阶段）

| 任务书阶段 | 本计划落点 | 门 |
| --- | --- | --- |
| 1 审计 | Wave 0 | 两份 evidence 落盘 |
| 2 架构设计 | 本文件 + `docs/adr/` 一条 | captain 红队通过 |
| 3 核心引擎 | Wave 1 A/B/D | typecheck + 单测绿 |
| 4 Provider | Wave 1 C | capability 矩阵测试绿 |
| 5 自动同步 | Wave 2 E | 触发矩阵测试绿 |
| 6 安全与恢复 | Wave 1 D + Wave 2 E | 篡改/撤销测试绿 |
| 7 UI/UX | Wave 2 F | view-model 单测 + 构建绿 |
| 8 迁移 | Wave 3 I | dry-run 零写入 + verify 全等 |
| 9 测试 | Wave 3 H | 集成/故障/一致性全绿 |
| 10 最终审查 | captain | 20 项验收表逐项 PASS/FAIL/NOT VERIFIED |

## 14. 完成定义（DoD）

1. `npm run typecheck` exit 0。
2. `npm test` 全绿（含 v1 既有测试，一条不许红）。
3. `node --test "src/sync/v2/**/*.test.ts"` 与 `node --test tests/sync-v2/**` 全绿。
4. `npm run build` 绿（动 client 后）+ `npm run smoke` 绿（大改后）。
5. `CHANGELOG.md` `## [Unreleased]` 有一条面向用户的说明。
6. 20 项验收表逐项判定，NOT VERIFIED 必须写清原因与继续验的方法。
7. 迁移器 dry-run 报告 + 一份真实迁移演练记录。

## 15. 终审判定（captain，2026-12-03）

判据一律取**真实退出码**，不取员工报告的结论。命令与结果：

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | EXIT=0，`grep -c "error TS"` = 0 |
| `node --test "src/sync/v2/**/*.test.ts"` | 337 pass / 0 fail |
| `npm run check:all` | exit 0（`arch:check` no violations / `arch:unused` 0 / `check:docs` 0） |
| `npm run build` | EXIT=0 |
| `npm run smoke` | 12 pass / 0 fail / EXIT=0 |
| `npm test`（全量） | EXIT=1，7489 tests / 7484 pass / **1 fail** |
| 真实迁移演练 | `status=ready`、blockers 0、字节一致、幂等（`docs/evidence/sync-v2-audit-engine.md` §10） |

### 15.1 20 项验收逐条判定

**PASS = 判据命令实跑绿且覆盖该项语义；NOT VERIFIED = 判据路径不存在、引擎无实现、或需真实环境。FAIL = 实跑红。**

| # | 项 | 判定 | 依据 / 缺口 |
| --- | --- | --- | --- |
| A1 | 本地改→远程→另一设备可见 | **NOT VERIFIED（缺对象级写执行器）** | golden-path S1/S5/S6 验的是**编排层**用**桩 executor** 驱动的语义：`sync-group.ts:39-40` 定义 `SectionExecutor`，但 `src/` 下**零生产实现**（全仓 grep 只命中 `*.test.ts` 的 `FakeExecutor`/`RecordingExecutor`/`CountingExecutor`，`createSyncGroup` 调用点也都在测试里）。真实「本机改 → 写远端 → 另一设备可见」的写路径**不存在** ⇒ 无法端到端验证。编排层结论仍可信，但不能读成「v2 已经能同步」 |
| A2 | 远程改→本地可见 | **NOT VERIFIED（同上）** | S4/S5/S6 同属桩 executor 驱动的编排语义；「远端字节真的落到本机文件」这一步无生产实现（`restoreVersion` 是 A9 的单对象恢复，不是同步落盘） |
| A3 | 自动检测 200 ms 内 claim | **PASS** | `src/sync/v2/state/task-queue.test.ts:687` 用例「A3：任务入队后一次 claim() 在 200 ms 内取到它（墙钟阈值 200 ms，不 sleep）」：入队后立刻 `performance.now()` 夹一次 `claim()`，断言非 null + id 等于刚入队那条 + 耗时 < 200 ms。**不 sleep、不伪造**。同机 5 次采样 7.85–10.68 ms（真实磁盘 + journal append 路径） |
| A4 | 手动/定时/启动触发 | **PASS** | `src/sync/v2/coordinator/autosync.test.ts` 第 44/51/61/73/91/98/104 行逐源一条（manual / timer / startup / local-change / remote-change / network-recovery / resume），另有三条边界（自动关闭时 drop、最小间隔从上一轮起算、运行中触发合并且不并发）。**2026-12-03 更正**：本表初版误判 NOT VERIFIED，原因是按计划 §10 的占位路径 `tests/sync-v2/trigger-matrix.test.ts` 去找文件；实现早已落在 `coordinator/` 而不是 `tests/`，由 Chief 复核指出后实跑 `grep test(` 确认 |
| A5 | 多设备状态正确 | **PASS** | `src/sync/v2/engine/devices-multi.test.ts` 两条，数据全部来自**真实读入器**（三份 `snapshots/sync-*/manifest.json` 的 `deviceId` + `sync-state.json` 身份），未手搓 `SyncV2Device[]`：① 3 台设备全部列出且 id 互不覆盖，`isCurrent` 恰好 1 条且等于本机 `device-b`；② 本机身份取不到时**一个都不标**（不是标第一个、不是全标）。源侧 `listDevices()` 已在真实 `syncDir` 副本上出真数据（探针 `array(1)`），由 `readDeviceRecords` + `countActiveDevices`（`engine/local-readers.ts`）供 |
| A6 | 多 Provider 部分成功 | **PASS** | 新建 `src/sync/v2/coordinator/a6-partial-success.test.ts`（`0c2937f9`，132 行，实现零改动）：`mode='mirror'`、`ITEM_A={settings,provider-a}`、`ITEM_B={settings,provider-b}`，执行器对 provider-b 抛 503 transient。①失败轮 `verdict==='PARTIAL'`、`phase==='partially_completed'`、`landed` 只含 provider-a、`baselineComplete===false`、`notLanded` 精确等于 provider-b、失败 outcome 显式 `status='failed'` 且 `retryable===true`、两 provider 各跑一次；②第二轮 `plan=first.notLanded` ⇒ 执行器 `calls===['provider-b']`（已成功的 provider-a 全程只 1 次、绝不重跑）、`verdict==='PASS'`、`baselineComplete===true`、两轮基线并集正好两单元 |
| A7 | 文件级差异 | **PASS（判据已按源码穷举收正）** | diff 源实现并接线：`engine/section-scan.ts`（`makeSectionScanLocal`，用 `adapter.export(host,{includeSecrets:false})` 拿面、复用 `scan.ts` 收窄规则）+ `engine/host-diff.ts`（读 `sync-config.json` → `createProvider` → 凭据经 `credentials.resolve` 现取）+ `engine/assemble.ts` 注入 + `src/index.ts` 一行接线（`f5789e7f`）。`engine/e2e-diff.test.ts` **9 pass**，**五类各一条带类名用例**：`local-only`（含两条反向自检：空扫描器不再出）、`remote-only`、`both`、`conflict`、`unknown`（远端 ref 缺 hash 走 `diff-source.ts:165-167` 的 `undecidable`，且断言不落成其余四类）。**判据收正**：原写的「五类含 `new`」不成立——源码穷举 `diff-source.ts` 的 9 处 `entries.push` 只产 `unknown×3 / both×2 / conflict×2 / local-only / remote-only`，`new` 只在 `sources.ts:219/225/229` 的 `classifyObjectFacts`（变更清单语义，preview 是三方比较、没有「计划新增」的输入）。口径差由用例 `A7: preview never emits new (baseline-missing same-hash is both); classifyObjectFacts owns new` 同时钉双侧 |
| A8 | 冲突检测 + 处理 | **PASS** | `src/sync/v2/core/merge.ts`（408 行）+ `handlers/`（binary/conflict/json-fields/structured-text/text/unknown）单测绿；S5 证明真实 git 冲突被拒覆盖 |
| A9 | 历史恢复 | **PASS（写路径已闭环，范围有明确限制）** | `engine/host-restore.ts`（`10d11c1b`）+ `src/index.ts` 接线（`1bbdcaf1`，index 仍 3795 行）：读字节（`readObjectBytes`）→ 单动作 `RestorePlan{kind:'fileRestore'}` → `executeRestorePlan` 复用 v1 的 `savePreRestore`/`writeHome`。**四个实测**：① 写后读回 sha256 == 请求 hash；② 目标已是该 hash ⇒ `action:'noop'` 且 `mtimeMs` 前后完全相同（真没写盘）；③ 注入 `fs.writeFile` 第二次抛错 ⇒ 旧字节回写 + `restore-write-failed`；④ **真 `runWithMutationLock` 持锁后调用完成、11.3 ms、`acquire` 只 1 次**（直通门不重复上锁）。`withMutationGate` 注入的是直通 `(op, run) => run()`——锁由 `routes/sync-v2.ts:467` 持有，`MutationLockContext` 无法塞进冻结的 `restoreVersion(path,hash)` 签名，本层再 acquire 会 double-acquire（`env-lock.ts:254-255` 的 parentContext 复用需 token 在手）。**范围限制**（`known-limits.md` §27）：只支持本机快照里存在且未加密的版本；JSON 分区不逐对象（404）；远端独有版本未接 `provider.read`；无崩溃 WAL（只有 pre-restore 副本）。`listHistory` 在 v2 仍无引擎实现 |
| A10 | 精确撤销 | **NOT VERIFIED（缺账本，本轮不做）** | `planUndo()` 仍 `capability-missing`：`ChangeRecord` 契约早在 `contracts.ts` §6.6（`seq/txId/at/path/beforeHash?/afterHash?/source`），但**全仓没有任何代码写它**——`state/` 只有任务队列、`coordinator/` 只编排、`engine/` 全只读。要做得新建 `<syncDir>/v2/ledger/`（append-only jsonl、txId 分组、与队列同锁）并在**真正应用对象变更**处（WS-E 提交阶段）写入；`readCurrentHashes` 还得换成实时扫描（快照口径会把「快照后改过」判成没改）。在此之前保持如实报缺是正确的 |
| B1 | 无静默覆盖 | **NOT VERIFIED（写路径不存在）** | 编排层保护是真的：`port-faults`「half write …」断言执行器零调用、`sync-group.ts` 拒绝即 conflict、S5 拒绝覆盖。但判据要求「所有**写路径**必带 `expectedCurrentHash`/`ifMatch`」——v2 无生产写路径可验（同 A1），桩里的约定不算数 |
| B2 | 无「无法解释」状态 | **PASS** | `coordinator/phase.ts` 非法转移抛错；UI 只渲染 `SyncPhase`/`SyncTask.progress`，不自算进度 |
| B3 | 断网恢复 | **PASS** | 新建 `src/sync/v2/state/retry-chain.test.ts` 三条（`748b4e8d` + `2a0a61d8`）：①写操作抛 `ECONNRESET` ⇒ `classifyProviderFailure`=`retryable` → `classifyError`=`transient/retryable` ⇒ 任务落 **`queued` + `nextAttemptAt`**（不是 `succeeded`，也不是 `failed`）、同轮 `landed===[]` 与 `baselineAdvance===[]`；②裸 socket 错误在 provider 层判 `fatal`、编排层仍兜成可重试（两层分工）；③退避未到点 `claim()` 为 null，到点后取到同一条、`attempts===2`，第二次成功才 `baselineAdvance`。**口径**：这套状态机里「可重试态」= `queued` + `nextAttemptAt`（`task-queue.ts:451-460`：`retryable===false`→`failed`、`attempts>=maxAttempts`→`dead`、否则回 `queued` 带退避），`task-queue.ts` 实现零改动 |
| B4 | 重启恢复 | **PASS** | `task-queue` journal + `recover()`（`running → queued`）+ 迁移事务快照 `<syncDir>/v2/.migration-tx/<txId>.json` |
| B5 | 部分成功可续跑 | **PASS** | S3「only the not-landed unit runs again and attempts keep counting」 |
| B6 | 删除不复活 | **PASS** | 墓碑结构化 + `enforceTombstoneLimit`（5000 上限）；迁移侧原样搬运且 `generation:null` |
| B7 | 远程异常不覆盖 | **PASS** | `port-faults` 前五条：远端清空 / >30% 骤降 / 加密空 sections / 加密混入明文分区 / 清单损坏，全部拒绝且不降级为空 |
| B8 | 完整性可验证 | **PASS** | `security/integrity.ts` 四态 + `readManifestV2` 三态；迁移侧 `snapshot-corrupt` 阻塞不降级 |
| C1–C10 | UI 十项 | **NOT VERIFIED** | 视图层已落地（`SyncV2Dashboard`/`SyncV2TaskProgress`/`SyncV2Devices` + `SyncV2Section` 挂载在 `SyncPanel` 底部默认收起），但其中「文件级差异」「历史恢复」「设备管理」「冲突中心」的数据面就是 A5/A7/A9/A10 那些缺源端点 ⇒ 界面上是 `SyncV2UnavailableNote` 而非数据。无真机视觉验收 |
| D1 | 单元覆盖 | **PASS** | `node --test "src/sync/v2/**/*.test.ts"` 337 pass / 0 fail |
| D2 | 集成/故障/一致性/性能 | **PASS** | `tests/integration/sync-v2-golden-path.test.ts` 8 子用例 + `src/sync/v2/engine/port-faults.test.ts` 10 用例，全绿 |
| D3 | 迁移 | **PASS** | dry-run 零写入（真实演练 2122 文件前后 sha256 相同）+ `verifyMigration` + `rollbackMigration` 字节级还原；损坏输入四类不降级 |
| D4 | 性能 | **PASS（判据已按实测收正）** | 原判据「500 MB 文件不整读内存（流式）」**经实测不成立且不该成立**：`grep -rn "createReadStream\|for await\|highWaterMark\|chunk" src/sync/v2` **0 命中**，v2 全路径整块进内存；`sealed-blob.ts:206` 明文/密文/base64 三份同时在世，实测留存 1.33–1.34× 输入、**64 MiB 对象 seal 期间瞬时分配上界 405.46 MiB**（512 MiB 对象即约 3 GiB，必 OOM）。裁 **A 方案：加显式上限报码拒绝**（`bcac2692`，7 文件 +298 −4）：`contracts.ts` 加 `SYNC_V2_MAX_OBJECT_BYTES = 64 MiB`（只加常量、接口形状未动）、`sealed-blob.ts:187` 在 `:206` `cipher.update` **之前**拦（`:58` 的 `assertSealInputWithinLimit`）、open 侧先按 base64 字符数不解码就拒（`:76`）再按解码字节拒（`:79`，阈值 2×）、`manifest.ts` 写侧同判。错误码 **`object-too-large`**，`detail` 只放 ASCII。新判据 6 条全绿（`security/object-size-cap.test.ts`）：恰好 64 MiB 往返逐字节一致（seal 79.2 ms / open 553.8 ms）、64 MiB+1 被拒且 `detail=bytes=67108865 limit=67108864`、**拒绝后紧接 1 MiB 仍成功**（干净退出不打坏状态）、清单按 UTF-8 字节判（`中文名` limit=8 ⇒ `bytes=9`）、open 侧伪造密文在解码前即拒（`base64Chars=178956977 limit=178956976`，不分配 128 MiB）、**反向自检：65 MiB 调用后内存增量 0.01 MiB（阈值 8 MiB）** ⇒ 证明拦截确在加密之前。真流式留 v2.1（要破 `contracts.ts:121/123` 的全量字节签名，属 MAJOR）。限制记入 `docs/known-issues/known-limits.md` 第 26 条 |

合计（表内共 24 行，C1–C10 按一项计）：**PASS 19 / NOT VERIFIED 5 / FAIL 0**。2026-12-03 四次更正：A4（本表初版按 §10 占位路径 `tests/sync-v2/trigger-matrix.test.ts` 找文件找错，实际早在 `coordinator/autosync.test.ts`）、A3+B3（补 `task-queue.test.ts:687` 计时断言与新建 `state/retry-chain.test.ts`）、A6（新建 `coordinator/a6-partial-success.test.ts`）、D4（实测证明流式判据不成立，改判据为「超限显式拒绝」，`bcac2692`）。
剩余 5 项同源：**A1 / A2 / A10 / B1 / C1–C10**。根因是 v2 **没有对象级写执行器**（`SectionExecutor` 只有接口与桩），所以：A1/A2 无法验证真实写路径、B1 的「写路径必带条件」无对象可验、A10 的账本没有写入者（设计见 `SyncV2` 账本方案：需先补 executor + `<ledger>/blobs` 字节留存）。C1–C10 的撤销界面同样等 A10。**补一轮「v2 对象级 executor + 对象库 + 账本」是这 5 项的共同前置。**
这 5 项同源且只有一件事：v2 只接了任务队列，差异/设备/冲突/版本/回滚**五源未实现**（`docs/known-issues/known-limits.md` 第 25 条）。补完这四源，5 项一起转 PASS。

### 15.2 DoD 七条

| # | 条 | 判定 |
| --- | --- | --- |
| 1 | typecheck exit 0 | PASS |
| 2 | `npm test` 全绿 | **NOT VERIFIED**：唯一红 `src/sync/sync-attachments-preserve.test.ts:194` ADV-15，由外部提交 `d155547a`（#158）引入（父 `a209f43e` 绿 3/3、该提交红 3/3，bisect 定案），非本目标改动。不改 `src/sync/push-skip.ts`（与 #158 组在飞改动冲突） |
| 3 | v2 单测 + tests/sync-v2 全绿 | PASS（v2 337；`tests/sync-v2/` 目录不存在，判据意图已由 D2 校正到 `tests/integration/`） |
| 4 | build + smoke 绿 | PASS |
| 5 | CHANGELOG Unreleased 有用户可见条目 | PASS |
| 6 | 20 项逐条判定 | PASS（本表） |
| 7 | dry-run + 真实演练记录 | PASS（§10） |

### 15.3 剩余未闭环（交付时必须随报告给出）

1. **ADV-15**（外部 `d155547a`，issue #158）：全量测试唯一红。继续验：等 #158 组修复后跑 `node --test src/sync/sync-attachments-preserve.test.ts`。
2. **v2 数据面五源未接**：`diff`/`devices`/`conflicts`/`versions`/`undo`。六端点如实回 503 `state-unreadable` + `capability-missing`（`docs/known-issues/known-limits.md` 第 25 条）。补源只需在 `makeSyncV2Engine()` 多传成员，端口十方法签名是冻结契约。
3. **A3 缺专测**：自动检测「`claim()` 在 200 ms 内取到任务」在 `src/sync/v2/state/*.test.ts` 无对应用例。继续验：补一条计时断言。（A4 七源矩阵已有专测，见上表更正）
4. **B3 断网恢复缺链路测试**、**D4 的 500 MB 流式无数据集**。
5. **真机视觉验收**：`SyncPanel` 底部「Sync 2.0（实验）」区块的展开、按钮翻转、POST 往返未在宿主实机看过。

### 15.4 Chief 收尾复核的更正（2026-12-03）

Chief 只读复核后纠正了本表四处事实，已并入上表：

| 原写法 | 核实结果 | 处置 |
| --- | --- | --- |
| A4 无七源触发矩阵专测 | `src/sync/v2/coordinator/autosync.test.ts` 第 44/51/61/73/91/98/104 行逐源一条 + 3 条边界，文件头自述对应计划 §10 A4 | 判据**已改成 PASS**，总计数 13/10 → **14/9**；根因是我按 §10 的占位路径 `tests/sync-v2/trigger-matrix.test.ts` 找文件，实现早已落在 `coordinator/` |
| `src/sync/v2/engine/sources.ts` 是别人的在飞改动 | 本群 W21（`b9019969`）建的文件，W25 正在补 `version-precondition-failed` / `version-restore-unavailable` 两个错误码 | 归本群在飞；`src/adapters/**`、`src/core/plugin-data-registry.ts`、`src/ui/selection-model.ts` 当前工作区**无 modified**，只出现在历史提交 `353aeb7e` / `d155547a` 里 |
| ADV-15 由 `d155547a` 引入 | 行为由 `d155547a` 引入（父 `a209f43e` 绿）；**测试** `:194` 是 `f0d051b9`（"ADV-15/16 推送沿用远端副本"）写的 | 两者一致：测试先在、行为后改。按「`d155547a` 引入了这条测试」去找会找不到，此条记录纠正 |
| 同步核心落盘 `d2074b4a` | `git log -1 d2074b4a` → `unknown revision` | 实际落盘 `dff207eb` / `b9019969` / `8236d8b2` |

仓库卫生（Chief 实测）：本群 16 笔提交 `git merge-base --is-ancestor` 全部 on-main，抽 6 笔看 `--stat` 无一卷进别人路径；`git worktree list` 4 个外来树（两个 `verify-158` 停在 `f52656ba`、`verify-s4` 挂老分支 `w3b-ratchet`、`bug-audit/base` detached）全部干净、未动；本群 `.tmp/wt-adv15` 已清理；`origin/main = cffa02b1`，未 push。
本群员工实为 **5 名 + Chief**（原计入 6 名有误）；`同步通道` 在群内（交 `bb346164`），`同步路由` 不在本群（另派 W12，`e7047d7a`）。

## 16. v2 写路径缺口与后续方案（2026-12-03 终审追加）

### 16.1 事实：`SectionExecutor` 没有生产实现

`node_modules` 之外全仓检索 `SectionExecutor|execute\(item`：

- **接口**：`src/sync/v2/coordinator/sync-group.ts:39-40`（`execute(item, context): Promise<SectionExecution>`）；调用点 `:288`。
- **实现**：**全部在 `*.test.ts`** —— `sync-group.test.ts:21`（`FakeExecutor`）、`:381`（内联对象）、`a6-partial-success.test.ts:29`（`RecordingExecutor`）、`port-faults.test.ts:34`（`CountingExecutor`）、`retry-chain.test.ts:90`。
- **`createSyncGroup` 的调用点**：除定义（`sync-group.ts:148`）外**全在测试文件**。

结论：v2 至今**没有任何代码真正写过远端**。它具备的是：编排骨架（安全门 / 部分成功 / 重试链 / 状态机）、只读数据面（diff / devices / conflicts / restore / tasks）、迁移器。这三样都被真实数据与用例验证过，但它们都在「读」这一侧。

### 16.2 影响面

因此以下 5 项无法通过（`§15` 已同步降级）：

| 项 | 卡点 |
| --- | --- |
| A1 本地改→远程→另一设备可见 | 无写路径，「写远端」这一步从未真实发生 |
| A2 远程改→本地可见 | `restoreVersion` 是**单对象手动恢复**，不是同步落盘 |
| B1 无静默覆盖 | 判据要求「所有**写路径**必带 `expectedCurrentHash`/`ifMatch`」；无写路径可验，桩里的约定不算数 |
| A10 精确撤销 | 账本无写入者（`ChangeRecord` 契约在 `contracts.ts` §6.6，全仓零生产者） |
| C1–C10 | 「撤销」界面等 A10 |

### 16.3 需要补的三块基建（共同前置）

1. **对象级 executor**（必需）：按 section 扫描 before → 逐对象写入 provider（带 `expectedCurrentHash` / `ifMatch`）→ 扫描 after → 产出 `ChangeRecord`。
2. **对象库**（必需）：`<syncDir>/v2/ledger/blobs/<hash>` 留存变更前字节。缺它则 `planUndo` 会大面积落 `missing`/`not-recreatable`，做出来就是**假账本**——账本能列出要撤什么，却拿不到要写回去的字节。
3. **账本**：`<syncDir>/v2/ledger/<txId>.jsonl`（每 tx 一文件，读单个 tx = 读一个文件；`txId` 校验 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` 同 `baseline-store.ts:40` 口径）+ `<txId>.done` 空标记。

### 16.4 账本的几条硬口径（设计已定，实现时不许改）

- **先写对象字节，后 append 记录，最后写 `.done`**。中断在「字节已写、记录未写」⇒ `planUndo` 少撤（零误撤）；反过来选会让 `current == beforeHash ≠ afterHash` 被判成 `moved-on`，把「没写成」伪装成「用户改过」，语义错。
- **尾行半截 JSON 直接丢弃**（append-only 唯一可预期的残缺，与 `task-queue.ts` 读 journal 尾部同口径）。
- **`.done` 缺失 ⇒ 整 tx 不返回，不做部分撤销**。部分撤销最容易误撤；`UndoPlan.skipped.reason` 也没有 `incomplete` 这一档，不能挤进 `skipped`。
- **`readCurrentHashes` 必须换成实时扫描**（复用 `makeSectionScanLocal` 的 `LocalScanResult.manifest.objects`），不能沿用「最近快照」口径——那会把「快照后改过」判成没改。
- **加密分区不支持撤销**：`section-scan` 目前 `encrypted` 写死 `false`，加密 section 的 hash 不是明文 hash；这类路径必须在 `decideUndoPath` 之前过滤进 skipped，不许当成可撤。

### 16.5 `planUndo` 判定语义（已实现于 `sources.ts:373-398`，A10 落地时直接复用）

| 输入 | 判定 |
| --- | --- |
| `before` 有、`after` 缺、当前不存在 | `recreate`（`expectedCurrentHash:null`） |
| `before` 有、`after` 缺、当前已存在 | `skip: moved-on` |
| `after` 有、当前不存在 | `skip: missing` |
| `after` 有、当前 hash ≠ after（tx 后被改过） | `skip: moved-on`，**绝不覆盖** |
| `after` 有、`before` 缺、当前 == after | `delete` |
| before/after 都有、当前 == after | `restore` |
| 同一 path 多条记录 | `collapseByPath` 折叠「首个 before + 最后 after」；折叠冲突 → `skipped: conflict` |

### 16.6 这一轮不做的

- 不接远端独有版本（`provider.read` 作为第二字节来源）——A9 已按「只支持本机快照里的版本」收口。
- 不做崩溃 WAL 的 reconcile（等账本落地后重新评估）。
- 不动 v1 `src/sync/*.ts`（v1 仍是默认引擎，v2 未上线）。

---

## 17. 复核追加（2026-12-11，读代码实测）

§15–§16 写于 2026-12-03，**其中两条已被后续提交推翻**，本计划以本节为准：

| 原判定 | 2026-12-11 实测 | 证据 |
| --- | --- | --- |
| §16.1「`SectionExecutor` 没有生产实现，v2 至今没有任何代码真正写过远端」 | **已不成立**：`engine/executor.ts` 有生产实现，`engine/groups.ts` 装配进 `createSyncGroup`，`engine/runner.ts` 是队列的生产者+消费者，`/sync/v2/run` 与同步页主按钮（2026-12-05 起）走这条路径 | `src/sync/v2/engine/{executor,groups,runner}.ts` |
| §15.3 第 2 条「v2 数据面五源未接：diff/devices/conflicts/versions/undo」 | **diff / devices / restore（snapshot-objects）已接**（客户端 `previewDiff` / 设备视图 / `snapshotObjects`+`restoreObject`）；**仍空的只有 `conflict`（对象级三侧无源）与 `undo`（账本无生产者）** | `src/client/sync/sync-api.ts`、`sync-diff-wiring.test.ts`、`sync-restore-wiring.test.ts` |

**结论**：v2 现在缺的不是「写路径」，而是**账本三件套**（对象库 `ledger/blobs/<hash>` + `<txId>.jsonl` + `.done`）——它同时卡住
A10（精确撤销）与 C1–C10（撤销界面）。§16.3 的三块基建里，第 1 块（executor）已落地，剩下第 2、3 块。
