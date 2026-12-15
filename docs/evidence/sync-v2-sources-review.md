# `src/sync/v2/engine/sources.ts` 审查（W22 任务 B · 只读）

> 审查对象：`src/sync/v2/engine/sources.ts`（619 行，作者＝「同步核心」/WS-A）与 `src/sync/v2/engine/sources.test.ts`（463 行 / 16 用例）。
> 对照口径：`docs/plans/2026-12-02-sync-2-rearchitecture/implementation_plan.md` §6.2（Provider 能力面）、§6.5（合并）、§11.1 的 R-04 / R-08，另参考 §6.3 状态机与 `src/sync/v2/contracts.ts` 的 `UndoPlan`。
> 方法：整读 `sources.ts` 全部 619 行与 `port.ts` / `view-types.ts` / `contracts.ts` / `coordinator/safety-gate.ts` 的相关片段，`sources.test.ts` 读用例名与 undo/diff 两组正文；**未改任何他人文件**，未跑 `npm test` / `npm run typecheck`（本轮约束：全项目 `npm test` 被 i18n 守卫染红，只跑自己目录；v2 全域测试在我方提交前为 328 pass / 0 fail，`engine/sources.test.ts` 含在这 328 里）。
> 行号＝本次读取的工作副本行号。
> 未确证项一律写「未验」并给出「要看到什么才能确证」，汇总在 §5。

---

## 1 读法

### 1.1 这文件是什么

它不是扫描器、不是通道实现，而是**五个端口数据源的装配器**（文件头 `:1-29` 自述，与 `port.ts:5-14` 的「端口不扫描、不合并、不算差异」对齐）：

| 源 | 产出函数 | 注入的读入器 | 缺读入器的后果 |
| --- | --- | --- | --- |
| diff | `buildDiffSource` `:498` | `readBaseline` + `observeRemote` | 源不出现 → 端口 `capability-missing` |
| devices | `buildDeviceSource` `:542` | `readDeviceRecords` + `countActiveDevices` | 同上 |
| conflicts | `buildConflictSource` `:562` | `readConflict` | 同上 |
| versions | `buildVersionSource` `:575` | `resolveVersion` + `restoreVersion` + `withMutationGate` | 同上（**含只读 resolve**，见 F9） |
| undo | `buildUndoSource` `:606` | `readChangeRecords` + `readCurrentHashes` + `readObjectBytes` | 同上 |

装配纪律本身值得单独记一笔：`createSyncV2Sources` `:482-496` 用「有则挂、无则**不挂键**」而不是「挂一个恒空的源」。这是本文件对「假就绪」的唯一防线，也是 R-04「未知不并进无差异」在装配级的落点。

### 1.2 本文件承担的三份判定（其余都不做）

1. **五分类**：`classifyObjectFacts` `:192` + `computeDiffEntries` `:243`（计划 §10 A7 只给类名，语义在这里定死）。
2. **账本 → 可执行撤销计划**：`collapseByPath` `:279` → `decideUndoPath` `:322` → `buildUndoPlan` `:357`。
3. **三份纯投影**：`projectDeviceRecords` `:418`、`projectConflict` `:450`（六值校验）、`manifestObjects` `:231`。

其余一律抛给注入方：时间戳解析失败降 `null`、空名字保留空串、远端三态由 `RemoteObservation`（`safety-gate.ts:19-22`）表达。

### 1.3 错误模型

单一错误类 `SyncV2SourceError{code, detail}` `:65-79`，六个码 `:57-63`：`diff-undetermined` / `diff-duplicate-path` / `device-record-invalid` / `conflict-record-invalid` / `version-record-invalid` / `undo-ledger-invalid`。码是 ASCII 机器码，没有中文文案 —— 符合本轮「新增代码禁中文字面量」的约束，也符合 `src/routes/sync-v2.ts` 的 detail 约定。

---

## 2 逐源判定

判定口径：**「未知是否并进无差异」/「未裁决冲突是否被当成功」/「写路径是否带条件写」**三条主线，逐源给 PASS / 部分 PASS / FAIL。

### 2.1 diff（`:243` / `:498`）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 远端 `missing` / `corrupt` 是否被算成「没有远端对象」 | ✅ 不并 | `:525-531` 只要 `status !== 'ok'` 即抛 `diff-undetermined`；用例 `sources.test.ts:119` 明写「远端 missing + 空本地必须抛，不得返回空数组」 |
| 坏 hash / 重复 path 是否被静默接受 | ✅ 点名抛 | `assertHashShape` `:160-164`、`indexObjects` `:212-228`（同 path 不同 hash → `diff-duplicate-path`） |
| 首次同步（`baseline === null`）是否被当成「基线为空、全无差异」 | ✅ 不当 | `classifyObjectFacts` 用 `baselineHash === undefined` 分支给 `new`/`conflict`，`null` 与「空清单」在类型上就是两件事（`SyncV2BaselineFacts` `:88-95` 注释） |
| 两端都持有且不同、其中一侧等于基线 | ⚠️ 归 `both` | `:198-200`。语义是「可自动收敛」，不是「双方都改」—— 见 F5 |
| 双方都删除（基线与两侧都无） | ⚠️ 不出条目 | `:209` 返回 `null`；用例 `sources.test.ts:101` 钉住「两侧都没了 = 没有可执行差异」。五类里没有 `deleted`（`view-types.ts:33`），删除在 diff 面不可见 —— 见 F6 |
| `status === 'ok'` 但 manifest 运行时缺 `objects` | ❌ 非带码异常 | `manifestObjects` `:231-233` 只挡 `null`，`Object.values(undefined)` 会抛 TypeError —— 见 F8 |

**小结**：主线「未知 ≠ 无差异」成立且被测试钉住；缺陷集中在注入面撒谎与可解释性，不在分类逻辑本身。

### 2.2 devices（`:418`）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 缺名字 | ✅ 保留空串 + `isCurrent` 只认传入的 `localDeviceId` | `:436-441` |
| 时间戳读不出 | ✅ 降 `null`（不是 epoch、不是 now） | `:434-435` |
| 重复 / 空 deviceId | ✅ 抛 `device-record-invalid` | `:425-431` |
| `activeCount` 非法返回 | ✅ 抛 | `:553-556` |
| 排序是否稳定且「不知道」垫底 | ✅ `compareDevices` `:395-416` | 当前设备优先 → 有时间的降序 → 无时间的垫底 → deviceId 字典序 |

**小结**：PASS。这是三个源里口径最干净的一份，可直接被 UI 依赖。

### 2.3 conflicts（`:450` / `:562`）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 契约外 `reason` 是否被默认成某一类 | ✅ 抛 | `:457-467`，六值白名单与 §6.5 完全一致 |
| `null` 是否被读成「读不到」 | ✅ 不 | `:568-570` 注释与实现都把 `null` 限定为「该路径**没有未裁决**冲突」 |
| 能否给出「还有几条待裁决」 | ❌ 不能 | 源码只暴露 `get(path)`（`port.ts:110-112`），没有列表/计数 —— 提交侧无法用它判断「是否还有未裁决」，见 §5 U3 |

**小结**：单条投影 PASS；作为「未裁决冲突不当成功」的证据面**不充分**（缺枚举能力），但这是 `port.ts` 的接口形状，不是本文件的实现缺陷。

### 2.4 versions（`:575`）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 恢复是否过写入门 | ✅ | `:591` `withMutationGate('sync-v2-restore-version', …)`；缺门就**不产出** versions 源 `:577-580`，宁少一个能力也不开无门写路径 |
| 恢复结果是否被校验 | ✅ | `:593-601`：`result.path`/`result.hash` 与请求不一致即抛（「恢复到了别的版本＝比失败更坏」） |
| `resolve` 返回值形状 | ✅ | `:583-589` 非 boolean 抛 `version-record-invalid` |
| 恢复是否是**条件写**（带 `expectedCurrentHash`） | ❌ **无** | 接口 `port.ts:119-122` 只有 `(path, hash)`；`sources.ts` 只能原样透传 —— 见 F1 |
| 只读 `resolve` 是否被写能力的缺失拖死 | ⚠️ 是 | `:577-580` 三个读入器缺任意一个（含 `withMutationGate`）整个 versions 源消失 —— 见 F9 |

**小结**：门与回校验做得比多数代码严格；但 §11.1 R-04 要求的「所有写路径必带 `expectedCurrentHash`」在这一条写路径上**没有落地**，且缺口在冻结契约侧。

### 2.5 undo（`:279` / `:322` / `:357`）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 同一路径在一个 tx 内多次写 | ✅ 取最早 `before` + 最晚 `after` | `collapseByPath` `:279-312`，用例 `sources.test.ts:367` |
| 当前 hash 已不等于 `after` | ✅ 进 `skipped: 'moved-on'`，不撤销 | `:341-343` |
| 目标字节已不在本地 | ✅ 降 `skipped: 'missing'`，不造「假可执行」 | `:380-382`；`UndoPlan.restores[].bytes` 在契约里是可选（`contracts.ts:385`），这里反而更严格 |
| 新建对象撤销 = 删除 | ✅ 带 `expectedCurrentHash` | `:345-348` |
| 修改对象撤销 = 恢复旧字节 | ✅ 带 `expectedCurrentHash` + 目标字节 | `:350`、`:384-388` |
| **tx 删除的对象能否被撤销重建** | ❌ **不能** | `:329-337` 在 `after === undefined` 时直接 `skip`；原因写在注释里：`UndoPlan` 两张可执行表都要求「当前 hash 必须等于某值」，而「当前不存在」没有 hash 能表达 —— 见 F2 |
| 删除类 skip 的 reason 是否正确归因 | ❌ 用 `'missing'` | `:336` 把「撤销无法重建」说成「文件缺失」，UI 按 reason 出文案会误导用户 —— 见 F2 |
| 账本自相矛盾（before/after 双缺） | ⚠️ 整份 plan 抛错 | `:325-327`；契约 `UndoPlan.skipped` 里本有 `'conflict'` 一档（`contracts.ts:388`）却从未产出 —— 见 F3 |
| 「tx 不存在」与「tx 存在但零改动」 | ⚠️ 合并成同一响应 | 空账本 `return null` `:360` → 端口报 `SyncV2NotFoundError`（`sources.test.ts:379-407` 断言）；见 F10 |

**小结**：**部分 PASS**。条件写纪律、`moved-on` 检测、字节缺失降级三件事都做对了；但 R-04 的验收句是「`UndoPlan` 必须能撤一次**整区覆盖**」，而一次整区覆盖（导入式覆盖）必然包含删除 —— 这些路径永远撤不回来，且被标成 `missing`，用户看到的归因是错的。这是本次审查最重的两条之一（另一条是 F1）。

---

## 3 发现

按严重度排序。每条给「位置 / 现象 / 为什么算问题（对照条款）/ 建议 / 归属」。

### F1（高 · R-04）版本恢复不是条件写

- **位置**：`sources.ts:586-604`；接口 `port.ts:119-122`；契约 `view-types.ts:89-95`。
- **现象**：`restore(path, hash)` 的入参里没有「调用方看到的当前 hash」。`sources.ts` 把调用包进 mutation gate 后原样执行；执行端只能无条件写。
- **为什么算问题**：§11.1 R-04 原文＝「**所有写路径**必带 `expectedCurrentHash`」。从「用户在预览里看到 `a.json` 当前是 v3」到「点击恢复 v2」之间存在窗口，本机若被同步/其他入口改成 v4，恢复会静默覆盖 v4。门只保证「同时只有一个写者」，不保证「写的前提没变」。
- **建议**：`SyncV2VersionSource.restore(path, hash, expectedCurrentHash?: ContentHash)`（契约变更，须队长裁决）；裁决前，路由/端口层应在 restore 前用一次 `readCurrentHashes()` 复核并在不匹配时拒绝（fail-closed 成「请刷新后再试」），不要把这个窗口留给执行端。
- **归属**：契约（冻结，W22 不动）→ 报队长；复核动作可落在 WS-A 的端口/路由。

### F2（高 · R-04）被删除对象不可撤销，且归因错误

- **位置**：`sources.ts:329-337`（`after === undefined` 分支 + `skip 'missing'`）；`contracts.ts:383-389`。
- **现象**：一次事务删除的对象，撤销时一律 `skip`。代码注释已诚实说明原因是「契约装不下『当前必须不存在』」。同时 reason 复用 `'missing'`。
- **为什么算问题**：R-04 的验收句就是「`UndoPlan` 必须能撤一次整区覆盖」。整区覆盖（覆盖式导入/镜像同步）必然删掉远端已不存在的文件 ⇒ 撤销后这些文件不回来，用户点「撤销」得到的是「部分撤销 + 一堆名为 missing 的跳过」，而 missing 在 UI 语义里读作「文件丢了」，正好与事实相反（是撤销没能力重建）。
- **建议**（需队长裁决，二选一）：
  1. 契约扩一格：`restores[].expectedCurrentHash: ContentHash | null`（`null` = 仅在当前不存在时创建，即 if-none-exists），执行端映射为条件创建；
  2. 或新增 `creations[]` 表，同样带 `expected: 'absent'`。
  裁决前的最低要求：`decideUndoPath` 为删除类 skip 单独给 reason（例如 `'not-reconstructible'`，需契约扩枚举）或至少在 UI 侧按 `before !== undefined && after === undefined` 出「该事务删除了此文件，当前不支持重建」的文案，不允许沿用 `missing`。
- **归属**：契约 + UI 文案；`sources.ts` 单独修不了归因（reason 枚举在契约里）。

### F3（中 · 口径差）`UndoPlan.skipped` 的 `'conflict'` 档从未产出，单条坏记录升级成整份失败

- **位置**：`sources.ts:325-327`；`contracts.ts:388`。
- **现象**：契约给了 `'conflict'`（注释：「hash 已被后续修改改变的路径，不撤销，进这里交给用户裁决」），实现却把「before/after 双缺」当数据损坏抛 `undo-ledger-invalid`，整份 `UndoPlan` 拿不到。
- **为什么算问题**：与 R-04「叶级裁决不得整区吞掉」同向 —— 一条读不懂的 record 让用户连其他 99 条路径都撤不了。且契约里的 `conflict` 档成了死枚举，读者会以为有实现。
- **建议**：坏 record → 该路径进 `skipped: 'conflict'`，其余照常产出；真正无法继续的（`path` 为空、records 读入器抛错）才抛。
- **归属**：`sources.ts`（WS-A 自己就能改）。

### F4（中 · R-08）`preview` 的 cache-miss 分支绕过安全门

- **位置**：`sources.ts:522-531`。
- **现象**：`preview` 在没有 `observe` 记录时自己调 `readBaseline()` + `observeRemote()`，只校验 `status === 'ok'`，不跑 `safety-gate` 的骤降（默认 0.3）/ 加密空集判定。`sources.test.ts` 里就有直接 `preview` 的用例（`:126`、`:150` 附近）。
- **为什么算问题**：本层不推进基线（R-08 的主判据在端口/提交），但「预览能被绕过」意味着存在一条入口，它能看到一份**没经过安全门**的世界，而 `observe` 侧同一份数据会被拒。R-08 的核心是「部分成功 / 未判定状态不得被调用方当成正常完成」，这里属于「未判定状态被当成正常差异集」。
- **建议**：cache miss 一律拒绝（要求先 `observe`，抛 `diff-undetermined: preview-before-observe`）；或在 `preview` 内联跑一次 `evaluateRemoteSafety` 并把拒绝态转成带码错误。
- **归属**：`sources.ts`（WS-A）；若要改端口契约，报队长。

### F5（中 · 可解释性）`both` 同时表示「已一致」与「单侧改动」

- **位置**：`sources.ts:192-210`（尤其 `:198-200`）；类名定义 `view-types.ts:33`。
- **现象**：`both` 覆盖三种情形：两侧 hash 相同且基线有（`both`）、只有本机改（`both`）、只有远端改（`both`）。`new` 覆盖两种：两侧都新增且已一致、单侧新增。
- **为什么算问题**：§6.5 要求「合并结果必须可解释」。UI 若按类名直译，`both` 会被读成「双方都改了，需处理」，而它实际上大多是「可以自动收敛」；真正的冲突在 `conflict` 里。这一条不会造成数据错误，但会让冲突计数与用户判断同时失真。
- **建议**：在 `view-types.ts:32-36` 的注释与 UI 字典里把口径写成「`both` = 两侧持有且可自动收敛；`conflict` = 需人工裁决」；若允许扩 view-types，加一个正交字段 `converge: 'already-equal' | 'fast-forward'` 比给 `both` 加子类更稳。
- **归属**：view-types / UI 文案（非本文件）。

### F6（低 · 可解释性）双方都删除在 diff 面不可见

- **位置**：`sources.ts:209`；用例 `sources.test.ts:101`。
- **现象**：基线与两侧都没有的对象不产出条目，五类里也没有 `deleted`。
- **为什么算问题**：语义上「没有可执行差异」是对的（双方都删了不需要动作），但 UI 无法说「双方都删除了 N 个文件」。属于「可解释」而非「正确性」。
- **建议**：作为已知口径写进 UI 文案依据；真要展示就在 view-types 扩一类（需裁决），不要在本文件里偷偷补。

### F7（低 · 资源）observe 缓存无上限且永不失效

- **位置**：`sources.ts:498-520`（`observed` Map，key = `groupId ?? ''`）。
- **现象**：同 groupId 复用是为了「observe 与 preview 看到同一瞬间」（设计正确），但缓存永久保留，条目内容是整份 `ManifestV2`（大仓库可达 MB 级），桌面常驻进程 + 多 group 会线性累积。
- **建议**：给 Map 一个 LRU 上限（例如 8 个 key），或在端口 run 结束后显式释放。
- **归属**：`sources.ts`。

### F8（低 · 健壮性）注入面撒谎时变成非带码异常

- **位置**：`sources.ts:231-233`。
- **现象**：`manifestObjects` 只判 `null`；`RemoteObservation` 的 `ok` 分支类型上必带 `manifest`，但读入器是注入的（可能来自反序列化/适配器），`manifest.objects === undefined` 时 `Object.values(undefined)` 抛 TypeError。
- **为什么算问题**：文件头 `:14-16` 自述的纪律是「不可判定的数据 ⇒ 抛带码错误并点名路径」。TypeError 无法被路由翻成 `state-unreadable`，会变成 500。
- **建议**：`if (manifest.objects === undefined || manifest.objects === null) throw new SyncV2SourceError('diff-undetermined', 'remote manifest has no objects')`。
- **归属**：`sources.ts`。

### F9（低 · 可用性）只读 `resolve` 被写门拖死

- **位置**：`sources.ts:575-580`。
- **现象**：缺 `withMutationGate` ⇒ 整个 versions 源不出现 ⇒ 连 `resolve(path, hash)`（纯读）也报 `capability-missing`。
- **建议**：`resolve` 与 `restore` 分别判定；`restore` 无门时该调用抛 `unsupported`（需端口接口允许，属契约外的小改）—— 或至少在注释里写明这是有意的取舍。
- **归属**：`sources.ts` / `port.ts`。

### F10（低 · 语义）「账本为空」与「不知道这个 tx」合并

- **位置**：`sources.ts:358-360` + `:606-617`；用例 `sources.test.ts:379-407`。
- **现象**：`readChangeRecords` 返回 `[]` ⇒ `plan` 返回 `null` ⇒ 端口统一报 `not-found`。若读入器因故返回空数组而不是抛错，用户看到的是「没有这个事务」，不是「读不出」。
- **建议**：在 `SyncV2SourcesInput.readChangeRecords` 的注释里写死约定「tx 不存在必须抛，不得返回空数组」；或让 `plan` 区分 `empty` 与 `unknown`（需端口接口配合）。
- **归属**：`sources.ts`（注释级即可先落地）。

### F11（正向 · 不是缺陷）装配纪律

`:482-496` 的「缺读入器就不挂键」是本文件最有价值的一条：它让「能力缺失」在端口层以 `capability-missing` 显式出现，而不是变成一个永远返回空数组的源。R-04 的「未知不并进无差异」在这里有第二道落点，建议后续 WS 复用这条模式，不要各自实现「空源兜底」。

---

## 4 可复用

给其他 WS（尤其 A/D/E 与路由层）可直接引用的点：

1. **五分类唯一实现**：`classifyObjectFacts` `:192-210` + `computeDiffEntries` `:243-277`。谁要在别处再写一份「本机/远端/基线」比较，就是在长第二份口径。含「双方都删 → 不出条目」的定死语义（`:209`）与 path 升序（`:274-276`）。
2. **对象索引的守卫**：`indexObjects` `:212-228` —— 空 path、坏 hash 形状、同 path 不同 hash 三种伪数据全在这里变带码错误，可直接用于任何 `ObjectEntry[]` 入参校验。
3. **撤销判定的纯函数**：`decideUndoPath` `:322-353` 无 IO、可单测、返回三态（restore/delete/skip+reason），执行端可以直接拿它做「干跑」。
4. **账本折叠**：`collapseByPath` `:279-312` 的「最早 before + 最晚 after」是 undo 语义的正确抽象，任何「一个 tx 一写多行」的账本都要用它。
5. **写路径的门纪律**：`buildVersionSource` `:577-580`「没有门就没有写能力」+ `:593-601`「返回值与请求不一致即抛」。这是本仓 R-04/R-06 族最省事的落法：能力缺失优于无门写入。
6. **一致性观测缓存**：`observed` Map（`:504-536`）解决「observe 与 preview 之间远端变了导致差异自相矛盾」，比在 UI 侧重读一次远端更可靠（但需要 F7 的上限）。
7. **设备排序与「不知道」表达**：`compareDevices` `:395-416` + `lastSeenAt: null`。这是「未知与确知分开」在数据面的样板，UI 文案可直接挂 reason。

---

## 5 未验

| 编号 | 未验内容 | 为什么验不了 | 要看到什么才能确证 |
| --- | --- | --- | --- |
| U1 | `restoreVersion` 执行端是否真做条件写 / 安全副本 | 实现在执行端（WS-D/路由），不在本文件；本文件只见到门与返回值校验 | 执行端源码里的 `ifMatch`/`expectedCurrentHash` 用法，或一次并发改动下的真机用例 |
| U2 | F4 的实际暴露面：是否所有 `preview` 入口都先 `observe` | 需读端口 `requireSource` + `src/routes/sync-v2.ts` 的调用顺序 | 路由层调用链（若无 explore 门，则 F4 是真实可达路径） |
| U3 | 提交路径是否把「还有未裁决冲突」计入可提交性（R-04「未裁决冲突不当成功」） | 本文件没有冲突枚举能力，判据在端口/提交状态机 | `core/fsm.ts` 的 committing 前置条件 + 一次「有冲突但 diff 非空」的端到端用例 |
| U4 | `readChangeRecords` 与 `readCurrentHashes` 两次读之间被写入时的表现 | 两次读由读入器实现，本层无法原子化 | 读入器是否在同一把锁/同一快照内取两个事实 |
| U5 | 加密通道 `objects` hash 由密文字节算（R-02） | 在 adapter/transport 层 | 加密路径的 hash 计算点 + 一条 `sections={}` 的拒绝用例 |
| U6 | 大 manifest（10 万对象）下 `computeDiffEntries` 与缓存的内存表现 | 本轮无真机装载 | 一次 10 万对象的基准或内存采样 |
| U7 | `sources.test.ts` 的 16 个用例是否覆盖 F2/F3/F10 | 用例名与 undo 正文明读：删除类 skip 只断言了 `reason: 'missing'`，**没有**断言「应当说成不可重建」；F3 的 `conflict` 档无用例 | 若要修 F2/F3，须同时补用例（改别人的测试要队长派回） |

---

## 6 R 编号 → 代码位置 / 测试名（本审查的判定落点）

| R | 判定 | 代码位置 | 测试名 |
| --- | --- | --- | --- |
| R-04（写路径必带 `expectedCurrentHash`） | **FAIL**（F1）+ **FAIL**（F2） | `sources.ts:591`（restore 无条件参数）；`sources.ts:329-337`（删除不可重建）；正向：`sources.ts:384-388` | `sources.test.ts:336`「undo：真实账本 → restores 带字节、新建走 deletions、moved-on 进 skipped」；`sources.test.ts:367`「同一路径多次写取最早 before / 最晚 after」 |
| R-04（叶级裁决不吞整区） | **部分 PASS**（F3：坏 record 抛整份） | `sources.ts:325-327` | `sources.test.ts:379`「账本缺 afterHash 抛错，空账本 → null」 |
| R-08（部分成功是一等终态 / 不得把未判定当完成） | **部分 PASS**（F4：preview 绕过门；F10：空账本折成 not-found） | `sources.ts:522-531`；`sources.ts:358-360` | `sources.test.ts:119`「远端缺失不并进无差异，坏 hash 与重复路径点名抛」；`sources.test.ts:409`「空输入不产出任何源，端口逐个报 capability-missing」 |
| §6.2（能力面：不得静默成功） | **PASS（本层）** | `encrypted` 仅透传 `:512-519`，无任何 `if (encrypted) skip`；能力缺失 ⇒ 源不产出 `:482-496` | `sources.test.ts:409`、`:431`、`:448` |
| §6.5（合并原因枚举不得默认分类） | **PASS（本层）** | `projectConflict` `:450-470` 六值白名单，超集即抛 | `sources.test.ts:236`「契约外 reason 抛错」 |

**总体结论**：`sources.ts` 在「未知不并进无差异」这条主线上的实现质量高于 v1 平均水平（三类伪数据全部带码点名、缺源不造假源、写路径有门）；**两条高风险缺口都不在本文件的实现内部，而在它必须遵守的冻结契约表达力上**（F1 恢复无条件前提、F2 撤销无法表达「仅在不存在时创建」）。F3/F4/F8/F9 是可以在 WS-A 内部修掉的（不触碰契约），建议按此优先级派回。
