# 2026-11-28 导入可执行清单折叠、决策分区化、跨页加载态持久化

状态：EXECUTE（红队已过：F1–F21 全部裁决，见 §9）｜队长：lead｜HEAD `ce6eff21`

## 0. Original Intent（用户原话，m00007）

1. 「点击下一步后的加载状态会在我切换页面时消失，我需要你为加载状态持久化；检查所有页面的加载状态并把需要的都持久化」
2. 「导入步骤的分析部分会出现所有的本插件不会执行的文件但是太长了我需要你能优化这个部分，默认会显示总数并且是折叠的用户可手动展开，里面的内容按分区排序，并且添加一个标题为"备份包含可执行文件,本插件不会执行它"，下面的所有文件不需要每个都重复…它这句话」
3. 「更改预览与决策的布局，为需要决策的设置放进属于他们自己的分区，分区可折叠默认状态是展开的，除了包含可执行文件这个分区单独列一个分区并放置到最后面（目前这这个页面没有决策包含可执行文件因为之前被删除了,我需要你重新加上）」

## 1. 已定决策

- **D1 可执行分区的对象（2026-11-28 第二轮用户答复）**：`A`＝**会在目标机启动/安装时执行的文件**（`isDangerousTarget`：boot-critical 启动配置、脚本、带 scripts 的插件清单；个位数条目，有真实计划项）。**不含**图片2 的 114 条归档 `.exe/.dll`（那是只读清单，从不产生计划项，不可选边）。组标题沿用用户措辞「包含可执行文件」。
- **D2 批量语义（同上）**：组内批量只作用本组；**顶部「全部使用备份」也覆盖本组**——但必须写成**逐项 resolution**（`decidedBy` 保持 `'item'`，不改 `types.ts`），不得靠 `strategy:'replace'` 隐式放行。
- **D3「按分区排序」**：归档分区（前缀 → 分区 id），顺序按 `SECTION_IDS`（applyOrder）；组内按路径；未知前缀归 `unknown` 组、排在已知分区之后、可执行组之前。
- **D4 加载态范围**：只保留「离开组件后请求仍在跑、回到页面应继续显示 loading 且按钮禁用」的操作；首屏短 GET、弹窗内 loading、复制/toast、纯 UI 开关不动。同步页排除（另一会话在改），单独报告。
- **D5 组的折叠默认态**：全部默认展开；`包含可执行文件` 组固定排最后。

## 2. 事实基线（红队核验后的 file:line）

- 切页重建节点：`src/client/ConfigManagerSection.tsx:606` `key={panel}`（`:595` 是注释末行）⇒ 页面 `useState` 全丢，模块级单例幸存。
- `planning`：`src/client/import/use-import-wizard-controller.ts:180`（`planningRef` :181）；`:171-179` 注释记录 470 MB / 9231 条目 /plan **104 秒**。同 hook：`:152 unlocking`、`:158 consultLoading`、`:163 previewStage`、`:169 sessionFormatBlocked`。
- busy 传递：`src/client/import/ImportWizardView.tsx:545 busy={planning}`；busy 横幅在 **`ImportWizardView.tsx:223`**（不是 steps.tsx:223，那里是解密密码输入）；按钮 `import-wizard-steps.tsx:188-190`。
- runStore：`toPersistedState()` 在 `src/client/run-store.ts:922`；`src/client/run-store.ts` 实测 **2144 行**，`tests/file-size-ratchet.test.ts:55` 上限也是 **2144**（不得增行）。
- 分析链路：`src/core/analyzer.ts:85 EXECUTABLE_EXTENSIONS`、`:284 zipWarnings`、`:303-309` 扫描并 push `import.executableWarning`、`:422-430` 组装、`:544` 并入 `analysis.warnings`、**`:843 executeImportPlan` 复用同一数组**（结果页也会变）。形状 `src/core/types.ts:974-1029`（`warnings` @977；该文件另一会话在改，禁碰）。
- 文案：`src/core/messages.ts:63`（en @655）；指纹 `src/core/engine-locale.test.ts:378`（取值一字不改即不红）。
- 渲染守卫：`src/client/import/import-wizard-split.test.ts:86` 逐字钉住 `{analysis.warnings.map((w, i) => <div key={i}>{redact(w)}</div>)}`；`src/client/common/plan-text-redaction.test.ts:80-84` 以 `import-analysis-warnings` 登记同一行。⇒ **该行原样保留**，折叠块作兄弟节点旁挂。
- 分区前缀：`src/schema/section-registry.ts:506 SECTION_FILE_PREFIXES`（`src/schema/config.ts` 只再导出）。文件类前缀：`custom/skills/`、`agents/presets/`、`custom/agent-instructions/`、**`plugin-files/`**、`sessions/`、`self/`、`plugin-data/`、`attachments/`、`extras/`、`plugin-assets/`。`meta/` 不在表内（载体目录，必判 unknown）。
- 决策页：`src/client/import/ConflictList.tsx:90-187` 平铺；redact `:133/:136`；批量 `:105-122`；`ConflictsStage` `import-wizard-steps.tsx:243-270`（下一步 `disabled={collector.hasUnresolved}`）。`ConflictCollector` `src/ui/conflict-view.ts:12/22` 只收 `kind==='Conflict'`；`batchEligible` `:32-35` 排除 `severity:'error'`；`resolveAll` `:46-56`。
- 危险目标现状：`src/adapters/extras.ts:917-923 isDangerousTarget`；`:785-797` 降级为 `Update+warning`；写侧许可 `:939-941 overwriteRequested = conflict?.resolution==='useImported' || kind==='Update'`（**这就是红队 F2 的洞**）。全局策略落 `Update` 不带 conflict：`src/core/conflict-decisions.ts:22-33`。
- 删除面：`b150d4ee`（客户端：ConfirmDialog −107 行、`import.extras.danger.*` 4 键、`dangerConflicts` 等分类器）+ `57c7d1b7`（服务端降级 + 文档）。并集 21 文件，含 `src/ui/import-wizard.ts:27,416,540`、`tests/conformance/extras-roundtrip.test.ts:472-481`。旧弹窗标题原文：「这 {count} 个文件会在目标机启动/安装时执行」。
- 原语：`src/client/common/Motion.tsx Collapse`、`Icon.tsx:183 ExpandChevron`、`common/section-labels.ts sectionLabeler`、`ContentPicker.tsx` 分区分组折叠范式。
- 守卫集合：`file-size-ratchet.test.ts`（run-store 2144/2144）、`import-wizard-split.test.ts`（ImportWizardView 802 行 / 上限 810）、`i18n-hardcoded-guard.test.ts`（612 文件 0 命中）、`css-token-guard`、`css-scale-guard`、`plan-text-redaction`、`engine-locale`（385 键）。

## 3. 外部在途（另一会话，一律不碰）

`src/client/sync/**`、`src/sync/**`、`src/routes/**`、`src/core/types.ts`、`src/index.ts`、`tests/route/**`、`src/client/common/routes.ts`、`docs/contracts/sync-channel-v1.md`、`docs/plans/2026-11-28-sync-auto-apply-*`。
可改但同文件共存：`AGENTS.md`（:44 路由计数 77/84）、`CHANGELOG.md`（对方在 `## [Unreleased]` 加了 sync 条目）。提交只 add 自己文件/自己 hunk，不 push。

## 4. 实现设计（队长定稿，执行者不得改方向）

### A1 内存瞬态：新模块 `src/client/in-flight.ts`

不用 run-store（2144/2144 棘轮）。模块级注册表 + `useSyncExternalStore` + 纯逻辑可测：

```ts
export type FlightKey = 'import.plan' | 'import.unlock' | 'import.consult' | 'import.foreign' | 'home.backup' | 'schedule.backup'
beginFlight(key: FlightKey): () => void   // 返回幂等 end
isInFlight(key: FlightKey): boolean
subscribeFlights(listener: () => void): () => void
useFlight(key: FlightKey): boolean         // React hook，服务端渲染回 false
```
- 不进 sessionStorage；刷新即清（明确非目标）。
- `beginFlight` 重入返回新 token，但 UI 只读布尔；重复点击由调用点自己 guard。
- 迁移清单（布尔 in-flight）：`import.plan`（planning）、`import.unlock`（unlocking）、`import.consult`（consultLoading）、`home.backup`、`schedule.backup`；`import.foreign` 仅在审计判定「离页仍在跑」时接。`previewStage` / `sessionFormatBlocked` **保持本地**（不是请求，是子页/门禁态），审计表写明理由。

### A2 可执行清单：新模块 `src/core/executable-entries.ts`

```ts
export interface ExecutableEntry { section: SectionId | 'unknown'; path: string }
export const EXECUTABLE_EXTENSIONS: readonly string[]   // .exe .bat .cmd .sh .ps1 .dll .so .dylib .bin .jar
export function sectionOfArchivePath(path: string): SectionId | 'unknown'
export function executableEntriesOf(names: readonly string[]): ExecutableEntry[]
export function executableEntriesFromAnalysis(a: unknown): readonly ExecutableEntry[]  // 旧宿主/旧结果回退 []
```
- `sectionOfArchivePath` 规则：**精确 JSON 文件优先**（`SECTION_JSON_PATHS`）→ **最长目录前缀**（`SECTION_FILE_PREFIXES`）→ `'unknown'`。反例单测：`custom/prompts.json`（不是 skills）、`plugins/plugins.json`、`meta/extras/symlinks.json`（unknown）。
- analyzer：`:303-309` 不再 push 警告字符串，改为收集 `executableEntries`；`analyzeImport` 返回类型加该字段（`ImportAnalysis & { executableEntries: ExecutableEntry[] }`），**不改 `src/core/types.ts`**。`executeImportPlan` 的 result 里同名字段供结果页用；`warnings` 不再含可执行条目（行为变化进 CHANGELOG）。
- `src/security/zip-security.ts:29` 的第二份扩展名表改为 import 本模块（单一来源）。

### A3 分析页折叠块：新组件 `src/client/import/ExecutableEntriesBlock.tsx`

- 标题字典键（zh 逐字）：`备份包含可执行文件，本插件不会执行它`；计数后缀同一行 `（{count} 个）`；默认折叠（`Collapse` + `FoldToggle` 或整行按钮 + `ExpandChevron`，带 `aria-expanded`/`aria-controls`）。
- 展开：按 D3 排序分组，组头 `sectionLabeler` + 小计数；组内只列路径（等宽 + `redact()`）；整块 `maxHeight` 内滚（新建 `executablesScroll`，参照 `*Scroll` 系列）。
- 空数组不渲染。主文件只加 2 行（import + `<ExecutableEntriesBlock …/>`），保持 ≤810。

### A4 决策页分组：新模块 `src/ui/conflict-groups.ts` + `ConflictList` 改造

```ts
export interface ConflictGroup { key: SectionId | 'danger' | 'unknown'; title: string; items: ConflictViewItem[]; danger: boolean; collapsible: true }
export function groupConflictViews(items: ConflictViewItem[]): ConflictGroup[]  // 已知分区按 SECTION_IDS，unknown 其后，danger 最后
```
- `CollaborationCollector` 不动语义；`ConflictList` 渲染分组容器（组头 = 标题 + 计数 + chevron；默认 open）。
- **危险组（后台恢复 `Conflict+severity:'error'` 的条目，`adapter==='extras'` 且 `description` 命中 `core.extras.dangerousTarget*` 或 `bootCritical` 标记）**：标题「包含可执行文件」，组内逐文件 radio（保留当前 / 使用备份）+ 组内两个批量按钮（只作用本组）；徽章沿用新键 `import.extras.danger.bootCritical`。
- 顶部「全部使用备份 / 全部保留当前配置」改为**显式写每项 resolution**（含危险组），通过 `collector.resolve(id, …)` 逐项调用，`decidedBy` 仍 `'item'`。
- 未决策仍由 `hasUnresolved` 阻断下一步（不加新机制）。

### A5 安全门闭合（必须）

- `src/adapters/extras.ts:939-941`：`overwriteRequested` 改为 **只看 `item.conflict?.resolution === 'useImported'`**，删掉 `kind === 'Update'` 分支 ⇒ 全局 `strategy:'replace'` 不再能隐式写启动关键文件。
- `src/adapters/extras.ts:785-797`：危险目标恢复 `kind:'Conflict'`、`severity:'error'`、`description` 用既有 `core.extras.dangerousTarget`（值不改，指纹不动）；本机不存在时维持 `Create`（无选边）。
- 删 `src/ui/import-extras-view.ts:89-114 normalizeLegacyDangerItems()` 与三处调用（`src/ui/import-wizard.ts:416,540`、`use-import-wizard-controller.ts:482`）；旧计划里已降级项按普通 `Update` 处理（保留现状，不反向升级）。

## 5. 任务与写域

| 任务 | 内容 | 写域 | 依赖 |
|---|---|---|---|
| **T1** 加载态 | A1 模块 + 导入 hook 迁移（planning/unlocking/consultLoading/previewStage）+ `HomePanel` 备份 + `BackupScheduleCard` + 全站审计表 + 测试 | `src/client/in-flight.ts(+test)`、`use-import-wizard-controller.ts(+test)`、`src/client/home/HomePanel.tsx`、`src/client/home/BackupScheduleCard.tsx`、`src/client/import/ForeignImportView.tsx`、`docs/plans/*-loading-audit.md` | 无 |
| **T2** 分析清单 | A2 + A3 + 文案 + 守卫测试 | `src/core/executable-entries.ts(+test)`、`src/core/analyzer.ts(+test)`、`src/security/zip-security.ts`、`src/client/import/ExecutableEntriesBlock.tsx`、`src/client/import/ImportWizardView.tsx`、`src/client/api.ts`、`src/ui/types.ts`、`src/ui/test-helpers.ts`、`src/client/locales/import.ts`、`src/client/import/import-wizard-split.test.ts` | 无（与 T1 文件不相交） |
| **T3** 决策分组 | A4 + A5 + 文档/契约 | `src/ui/conflict-groups.ts(+test)`、`src/ui/conflict-view.ts(+test)`、`src/client/import/ConflictList.tsx`、`src/client/import/import-wizard-steps.tsx`、`src/adapters/extras.ts(+test)`、`src/ui/import-extras-view.ts(+test)`、`src/ui/import-wizard.ts`、`src/client/import/use-import-wizard-controller.ts`（仅删 normalize 调用）、`src/client/locales/import.ts`、`tests/conformance/extras-roundtrip.test.ts`、`docs/contracts/bundle-format-v1.md`、`docs/evidence/coverage-audit.md` | T2 完成（共享 locales + steps/view） |

T1 ∥ T2；T2 → T3。

## 6. 非目标

- 刷新后恢复在途态（sessionStorage 不落盘）。
- 折叠状态本身持久化。
- 图片2 的 114 条归档条目做逐文件选边（无计划项，不可写）。
- 结果页/CLI 的可执行条目展示改造（只保证 warnings 不再重复，字段可用）。
- 同步页（另一会话）。

## 7. 验收（逐条命令 + 判据）

1. `npm run typecheck` → exit 0
2. `npm run typecheck:tests` → exit 0（本轮改 `tests/conformance/`）
3. `npm test` → exit 0；新增：`in-flight.test.ts`、`executable-entries.test.ts`、`conflict-groups.test.ts`、`extras.test.ts`（危险目标 + 写门）、`conflict-view.test.ts`（批量含危险项）
4. `node --test tests/i18n-hardcoded-guard.test.ts` → `hits=0`
5. `TEMP=.tmp/buildtmp TMP=.tmp/buildtmp npm run build` → exit 0；随后 `node --test src/client/bundle-selfcontained.test.ts` → exit 0
6. `npm run smoke` → exit 0
7. 人工复现（写入交付报告）：下一步→切页→切回：横幅仍在、按钮禁用；分析页折叠块显示总数；决策页分组默认展开、可执行组在最后、未抉择时下一步禁用。

## 8. 红线

- 不碰 §3 文件；不改 `src/core/types.ts`；不加依赖；不改 `engine-locale.test.ts` 指纹；不合并 `import-wizard-split.test.ts:86` 那一行；样式只进 `config-manager.module.css`；文案只在字典。
- `run-store.ts` 不增行；`ImportWizardView.tsx` ≤810 行。
- 每任务完成前自查 `git diff --numstat` 只含自己写域。

## 9. 红队裁决（F1–F21）

- **F1 对象认错** → 用户拍板 A（见 D1）；组标题用「包含可执行文件」，语义在 §1 写明。
- **F2 安全门** → A5 收紧 `overwriteRequested`；顶部批量改为逐项 resolution（D2）；补 `strategy='replace'` 不写的单测。
- **F3 批量互斥** → `batchEligible` 保留原义（全局批量按钮绕开它，改走逐项 resolution）；组内批量只作用本组。
- **F4 验收不可执行** → 改纯模块测试 + 源码断言 + 人工复现（§7）。
- **F5 DAG** → T1∥T2，T2→T3；T3 写域补 `src/ui/import-wizard.ts`、conformance、`conflict-view`。
- **F6 棘轮** → A1 新模块；A3 只加 2 行；T2 若需 >8 行则把 `CompatibilityStep` 内联块下沉为 `ExecutableEntriesBlock` 而不是改守卫。
- **F7 两个 commit** → 回退面按并集 21 文件核对（§2）。
- **F8 normalize 方向** → 删除该函数与调用（A5）。
- **F9 needsConfirm 桶** → 不造新桶；危险目标进既有 `needsManual` + `executable-surface`。
- **F10 warnings 三处穿参** → A2 显式三处 + CHANGELOG。
- **F11 未知分区** → `SectionId | 'unknown'`；`plugin-files/` 笔误已改。
- **F12 前缀歧义** → 精确文件 → 最长前缀 → unknown，带反例测试。
- **F13 typecheck:tests** → §7-2。
- **F14 标题进字典** → A3、A4。
- **F15 双守卫** → 原行不动，旁挂。
- **F16 行号漂移** → §2 已更正（606 / section-registry.ts / ImportWizardView:223）。
- **F17 注释反转** → T1 同轮改写 `:171-179` 注释。
- **F18 previewStage** → 不迁移（不是请求）；审计表写明理由，`sessionFormatBlocked` 同理。
- **F19 danger 4 键** → T3 恢复 4 个 locale 键（zh/en）。
- **F20 文档口径** → T3 同轮改 `bundle-format-v1.md:539`、`coverage-audit.md:150-178`。
- **F21 命令拆分** → §7 逐条判据。
