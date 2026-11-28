# 远程同步默认随历史会话携带附件对象（写死，无开关）

- 日期：2026-11-28
- slug：`2026-11-28-sync-attachments`
- 状态：PLAN（待红队）
- 关联 issue：[#159](https://github.com/xiajiajun516/dsh-config-manager/issues/159)

## 1. 用户原始需求（原文）

> /plan-captain  我需要你为远程同步适配导出附件对象本身的功能, 默认伴随历史会话导出写死在代码, 顺便你回复一下这个issue: https://github.com/xiajiajun516/dsh-config-manager/issues/159

DISCUSS 已定两项产品取舍（用户明确选择）：

| 问题 | 用户选择 |
|---|---|
| 范围 | **同步 + 定时备份**；离线 CLI 备份不动 |
| 体积 | **不设硬上限**；超阈值告警 + 预览显体积；不静默截断 |

## 2. 目标 / 非目标

**目标**

1. 远程同步（手动 push、一键同步、自动同步、pull）在同步历史会话时，**自动**携带这些会话真正引用过的附件对象字节，不需要用户勾任何东西，也没有开关可关。
2. 定时备份默认包含历史会话与它们引用的附件（现状两者都不带）。
3. 预览与报告显示附件体积；单对象 >100 MB 或单次 >500 MB 时告警（不截断）。
4. 目标机导入后，会话里 `attachmentId` 引用能落到真实文件，模型不再因缺文件报错。

**非目标**

- 不带孤儿附件（无任何会话引用）；只有被引用对象才走（沿用既有判据，见 §3）。
- 不改离线 CLI 备份的分区面（`OFFLINE_UNAVAILABLE_SECTIONS` 里的 `attachments` 保持）。
- 不给 UI 增加「是否同步附件」的开关；不改 `SyncSelection` schema。
- 不改附件判据本身（`"attachmentId":"sha256:<hex>"`）与 zstd 扫描实现。
- 不做附件的文本级三方合并（附件按二进制处理，冲突走既有 binary 规则）。

## 3. 现状证据（全部来自本仓库代码）

| 事实 | 证据 |
|---|---|
| attachments 分区为设备专属、同步不认领、默认不导出 | `src/schema/section-registry.ts:411-424`（`portability:'deviceSpecific'`、`syncOptIn:'off'`、`defaultIncluded:false`） |
| 同步 catalog 只收 portable + 可选分区 | `src/index.ts:2174-2176`；`src/sync/sync-selection.ts:99`（`OPT_IN_SYNC_SECTIONS = ['mcp','workspaces','sessions']`） |
| PUT 选择塞 `attachments` → 400 | `src/routes/sync.ts:1309-1318` |
| pull/export/plan 三处用 `pullSectionIds()` 转临时 ZIP | `src/sync/sync-engine.ts:696-698`、`:1330-1331`、`:1390-1391`、`:1538-1539` |
| 快照布局的分区白名单从注册表派生 | `src/sync/layout.ts:14`、`:82`（`LAYOUT_SECTION_IDS` 逐项同序派生）；文件类分区按 `SECTION_FILE_PREFIXES` 写目录（`:215-233`） |
| 外置 blob 只对 `BLOB_SECTIONS`（缺省 `sessions`）生效 | `src/sync/layout.ts:49`、`:213-219`；`src/sync/blob-store.ts` |
| 老客户端读含未知分区的 manifest 会**硬失败** | `src/sync/layout.ts:288-292`（`sync.layoutManifestSectionUnsupported`） |
| 附件适配器只带被引用对象，且**不复刻** sessions 的 `limit` | `src/adapters/attachments.ts`（头注释与 `loadRefIndex`；告警「按全部会话收集，未按最新 N 个收窄」） |
| 会话「最新 N 个」由 `restrictUnits` + `groupSessionUnits` + `pickLatestSessionUnits` 决定 | `src/adapters/sessions.ts:422-459`；`listAllUnitIds`（`:461+`） |
| 文件类分区有单单元 2 GiB 闸门，超限整单元剔除并告警 | `src/adapters/file-collection.ts:60`、`:324-330`（`MAX_FILE_SECTION_BYTES = BUNDLE_MAX_BYTES = 2 GiB`） |
| 定时备份调导出时不传 only/会话 | `src/sync/backup-scheduler.ts:285-288`；`src/core/exporter.ts:277-302`（`sessions`、`attachments` 的 `defaultIncluded=false`） |
| 导出会话必连带工作区 | `src/core/exporter.ts:240-271` |
| 同步预览已有会话体积读数 | `src/client/sync/SyncPanel.tsx:460`（`sessionInv.sizeBytes`） |

## 4. 设计决策

### D1 用「声明式伴随分区」而不是把 attachments 改成 portable

注册表为 attachments 增加 `syncCompanionOf: 'sessions'`。引擎在计算本轮同步分区集合时，若集合含 `sessions`，就把 attachments 派生进来；`SyncSelection`、PUT 校验、UI 勾选面都不出现 `attachments`。

理由：改成 `portable` 会让它出现在同步分区清单里，用户可取消勾选 —— 与「写死」冲突；而派生逻辑放在引擎里又会被下一处调用点漏掉，所以让注册表当唯一事实源。

`Assumption`：`syncCompanionOf` 只允许指向同为「会话派生物」的分区，暂只填 `sessions`。`Reason`：本轮只有一个伴随分区，避免过度抽象。

### D2 会话集合口径必须与 sessions 完全一致

新增 `src/adapters/session-units.ts`，把 `groupSessionUnits` / `pickLatestSessionUnits` / mtime 归一这套逻辑从 `sessions.ts` 收敛成可复用函数，签名形如：

```ts
export async function resolveSessionUnitIds(ctx: HostContext, options: ExportOptions): Promise<{ ids: Set<string> | null; warnings: string[] }>
```

`null` 表示「不筛选 = 全部会话」。`sessions.ts` 改为调用它（行为不变，测试钉住），sync-engine 与定时备份在导出前算一次，作为 `includeItems.sessions` 传给 attachments。

理由：attachments 现在只认「全库或显式白名单」，不给白名单就会把没同步的会话的附件一起带走；而 `limit` 的解析在 sessions 适配器内部，引擎拿不到结果。

### D3 非加密快照把 attachments 加进 `BLOB_SECTIONS`

附件本体走内容寻址外置（git 仓库 `blobs/`、WebDAV 集合、S3 前缀），快照目录只写 `<section>.blobs.json`。加密快照保持「永不外置」（既有不变量），附件整体进密文。

理由：附件是二进制大块，混进 ZIP/JSON 会撞 `MAX_OWN_PAYLOAD_JSON_BYTES` 与通道大小限制；而外置机制已为 sessions 验证过。

### D4 体积策略：不设硬上限，只加可见性

- 保留基线闸门 `MAX_FILE_SECTION_BYTES`（2 GiB / 单元）不动 —— 它是内存保护，不是产品开关。
- 新增常量 `ATTACHMENT_WARN_UNIT_BYTES = 100 MiB`、`ATTACHMENT_WARN_TOTAL_BYTES = 500 MiB`，超阈值写入 `ExportSection.warnings`（新 engine 文案键，zh/en 双份）。
- 同步预览、push 报告、定时备份报告显示「附件 N 个 / X MB」。

### D5 老客户端兼容：显式声明为破契约点

0.13.0 的读端遇到 manifest 里未登记的分区会抛 `sync.layoutManifestSectionUnsupported`。因此：

- 本改动按 MINOR 发版（0.13.0 → **0.14.0**），`docs/contracts/sync-channel-v1.md` 增一节说明「含 attachments 的快照需要 0.14.0+ 才能读，旧版会明确失败而不是静默少带」。
- CHANGELOG 写清「先升级全部设备再同步会话」。
- 不改 0.13.x 的容错行为（不可能改已发出的版本）。

`Assumption`：接受「旧版读新快照硬失败」。`Reason`：静默少带附件正是 issue #159 的症状；明确失败比静默更可控，且失败信息可定位。

## 5. 执行清单

写作用域互不重叠；同一路径同一时间只有一个成员写。

| id | 目标 | 写作用域 | 依赖 | 验收 |
|---|---|---|---|---|
| S1 | 注册表加 `syncCompanionOf:'sessions'`（attachments），导出派生表 | `src/schema/section-registry.ts`、`src/schema/config.ts` | — | `A5` |
| S2 | 抽出会话单元解析可复用函数，sessions 改调用（行为不变） | `src/adapters/session-units.ts`、`src/adapters/sessions.ts` | — | `A6` |
| S3 | attachments 适配器接受显式会话白名单 + 体积统计/告警 | `src/adapters/attachments.ts` | S2 | `A7` |
| S4 | 快照布局：attachments 进 `BLOB_SECTIONS`；manifest 派生布尔表 | `src/sync/blob-store.ts`、`src/sync/layout.ts` | S1 | `A5`、`A8` |
| S5 | 引擎：伴随分区派生、附件白名单注入、pull 侧认领、体积告警上行 | `src/sync/sync-engine.ts` | S1、S3、S4 | `A3` |
| S6 | 定时备份默认带会话 + 引用附件 | `src/sync/backup-scheduler.ts` | S5 | `A9` |
| S7 | 同步/备份界面显示附件体积与阈值告警（zh/en 文案） | `src/client/sync/**`、`src/ui/**`（字典） | S5 | `A10` |
| S8 | 测试：端到端字节一致、limit 一致性、外置与加密、阈值、旧快照硬失败 | `src/sync/*.test.ts`、`src/adapters/*.test.ts`、`src/sync/backup-scheduler.test.ts` | S1–S6 | `A2`、`A3` |
| S9 | 文档与发版口径：契约增节、证据补条、CHANGELOG、四处版本号 | `docs/**`、`CHANGELOG.md`、`package.json`、`package-lock.json`、`src/index.ts` | S5、S6 | `A11`、`A12` |

预计时长（草案，可调）：S1–S4 各 0.5 h，S5 2 h，S6 0.5 h，S7 1 h，S8 1.5 h，S9 0.5 h；里程碑 = S5 合并后可跑端到端用例。

## 6. 验收（命令 + 预期）

| id | 命令 | 预期 |
|---|---|---|
| A1 | `npm run typecheck` | 退出 0，无 `error TS` |
| A2 | `npm test` | 退出 0，`fail 0` |
| A3 | `node --test src/sync/sync-engine.test.ts` | 退出 0；新增用例「attachments 随 sessions 入快照」与「目标机读回字节一致」出现并 PASS |
| A4 | `npm run build` | 退出 0，生成 client bundle |
| A5 | `node -e "import('./src/schema/section-registry.ts').then(m=>{const a=m.SECTION_REGISTRY.attachments;if(a.syncCompanionOf!=='sessions')throw new Error('no companion');const b=require('./src/sync/blob-store.ts'); })"`（落地时改用仓库既有测试入口断言） | 退出 0；`BLOB_SECTIONS` 含 `attachments` |
| A6 | `node --test src/adapters/sessions.test.ts` | 退出 0（重构后既有用例不改语义） |
| A7 | `node --test src/adapters/attachments.test.ts` | 退出 0；显式白名单下只带命中对象；空数组零对象 + 告警；阈值命中产生 warning |
| A8 | `node --test src/sync/layout.test.ts` | 退出 0；含 attachments 的目录布局往返一致；manifest 未登记分区仍抛 `layoutManifestSectionUnsupported` |
| A9 | `node --test src/sync/backup-scheduler.test.ts` | 退出 0；定时备份产物 `included` 含 `sessions` 与 `attachments` |
| A10 | `node --test tests/i18n-hardcoded-guard.test.ts` | 退出 0（新增文案全进字典） |
| A11 | `node scripts/check-doc-versions.mjs` | 退出 0（四处版本号一致） |
| A12 | `git diff --stat` + 人读 | 无新增用户开关：`SyncSelection` 未加字段、`src/client/sync/**` 无 attachments 勾选框 |

## 7. 风险（触发条件 → 动作）

| 风险 | 触发条件 | 动作 |
|---|---|---|
| 旧客户端硬失败 | 出现 0.13.x 设备拉含 attachments 的快照 | 保留明确错误信息；文档与 CHANGELOG 写明「全部设备先升级」；不做自动降级 |
| 加密快照体积暴涨 | 加密通道 + 数百 MB 附件 | 预览显体积 + 500 MB 阈值告警；超阈值仍允许，靠用户判断 |
| 附件引用面与同步会话集合不一致 | `resolveSessionUnitIds` 与 sessions 实际导出单元不同（例如 sessions 因 2 GiB 闸门剔除了某单元） | sessions 导出报告里被剔除的单元必须自动从附件白名单里扣掉；实现方式：附件白名单取「sessions 实际入包单元」而不是「计划单元」 |
| 上传耗时/超时 | 单次附件总量大 | 沿用通道既有超时与重试；若实测超时，记入 `docs/known-issues/known-limits.md` 并给告警文案，不加新开关 |
| blob 仓缺对象 | 目标机 pull 时 blob 缺失 | 沿用现有「硬失败不降级」；错误信息指明分区与 hash |
| 定时备份体积突变 | 用户升级后第一次自动备份 | 报告里显式列出 sessions/attachments 体积；CHANGELOG 提示首次备份会明显变大 |

## 8. 待裁决

无（§1 两项已由用户拍板）。
