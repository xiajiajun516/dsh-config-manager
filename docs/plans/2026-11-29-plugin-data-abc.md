# A/B/C：第三方插件数据的三个来源（计划 / ADR）

- 日期：2026-11-29
- 修订：**v31**（v1–v30 见 §8 修订记录；v31 = dsh-ops 移除的全量复核）
- 队长：lead（本文件作者，不下场写实现）
- 状态机：DISCUSS ✅ → PLAN ✅ → **REDTEAM 16/16** ✅（第 16 轮全量复核：block，仅 4 处文本一致性 → v22 修完；红队明示免开第 17 轮）（用户 m00825 把上限提到 **16**；D15 规定第 16 轮强制全量复核；第 10 轮起每轮只审上一轮改法）→ EXECUTE → AUDIT → ADVERSARIAL → SIGN-OFF

## 0. 用户原始需求（原文，不得改写）

> `/plan-captain  你是队长不需要写代码, 你需要派出成员让成员工作`
>
> `我需要你做A,B,C`

> `我希望A 支持 $DSH_HOME 内路径, 然后改变extras让extras 与A兼容`

其中 A/B/C 指上一轮给出的三个方案：
- **A** 清单自述 `dsh.dataDirs`（已落地，本机 0 个插件使用）
- **B** 走 DSH 原生 `storages` 域（`$DSH_HOME/storages/`，按文件/目录收）
- **C** 预留根 `$DSH_HOME/plugin-data/<pkg>/`（未落地，仅约定）

## 1. 目标与非目标

### 目标（本次交付）
1. **A 扩界 + extras 兼容**：A **接受** `$DSH_HOME` 内的路径（用户明确要求，覆盖原 D2），改为让 `extras` 让位 —— 被 A 声明或内置 dshHome 来源认领的 `$DSH_HOME` 顶层项不再进 `extras`，并在 `extras` 报告里如实列出让位清单与归属分区。
2. **B 落地**：`$DSH_HOME/storages/` 里今天无人认领的 unit 归入 `pluginData`，可重建的 `session_projcache` 归 `cache`（永不进包）；`storages/` 下其余无人认领条目**必须被报告列出**（不静默丢失）。
3. **C 落地（读取侧 + 契约）**：按 `$DSH_HOME/plugin-data/<pkg>/` 约定派生区域，`config` / `assets` / `cache` 三个子目录分流；DSH 未落地也不阻塞 —— 目录不存在即空，存在即收。
4. **DS-Bot 内置来源**：它的数据在 `$DSH_HOME/bot`（A 够不到），用内置来源覆盖 —— 直接回答用户最初那个问题（DS-Bot 的配置能不能被导出）。

### 非目标
- 不新增分区 id（保持 19 个），全部落在 `pluginData` / `pluginAssets` 内。
- 不实现 sqlite 后端（`dsh-storage-sqlite` 本机未装）、不求值 `!!js`。
- 不搬运/迁移任何插件数据（备份工具不搬数据）。
- 不向任何远端 push（含 DS-Bot 上游 PR：只产出草案文档）。
- 不动 `mcp_connector_grants_v1/`（语义属 `mcp`，另开票）。

## 2. 决策（Assumption + Reason）

| id | 决策 | Reason |
|---|---|---|
| D1 | `PluginDataArea` 增加必填 `root: 'osHome' \| 'dshHome'`，内置旧条目与 A 的声明恒为 `osHome` | 一个判别字段同时服务 A/B/C，避免再造第二套注册表；`ctx.fs` 已被 confinement 在 `$DSH_HOME`（`src/core/types.ts:691-697` 明示越界即 `host.fsPathEscape`），dshHome 区域无需新门面 |
| ~~D2~~ | ~~A 拒收 `$DSH_HOME` 内路径~~ —— **已作废**，用户要求反向 | 用户直接否决；记录在此以免复审时被当成漏项 |
| D2a | A 接受 `$DSH_HOME` 内路径，但**同一物理目录不得被两个来源同时认领**：内置 dshHome 区域（B/C/DS-Bot）已覆盖的路径，若 A 也声明了 → 丢弃声明 + 码 `adapter.pluginDataDeclaredShadowed`（内置优先，它有取证）。**只有 `sectionOfRole(role) !== null` 的内置区域才产生 shadow**；内置 `cache` 区域不参与重叠消解（它不进任何分区，若参与就会把用户声明的 `config` 挤掉、两边都不收） | 同一分区内双收不会跨分区报错，但包里会出现两份同源字节（体积翻倍、导入冲突） |
| D9 | `extras` 让位 = **结构性**的，与用户勾选无关：只要某顶层项被 pluginData 认领，`extras` 永不收它，并在报告里给 `warning`（名称 + 归属分区 + 「请到该分区勾选」）。**让位前必须算差集**：被认领但最终没有任何区域真正收的路径要单独报 `adapter.extrasYieldedUnclaimed` | 若改成「仅在两边都勾选时让位」，`extras` 的行为会随勾选组合漂移，测试无法穷举、用户无法预测；不算差集就会出现「让位 + 排除 = 谁也不收」的静默缺口 |
| D10 | 让位名单通过**注入的 provider** 传给 `extras`：`ExtrasAdapter(io, { claimedTopLevel })`，组合根用 `pluginData.claimedDshHomeTopLevels(ctx)` 接上（`src/adapters/index.ts:71-86` 已有构造点） | 两个 adapter 直接互相 import 会形成环；注入保持可测（测试塞假 provider） |
| D11 | provider 抛错 → **不 fail-closed 丢数据**，记 `warning` 后继续按未认领处理（可能重复），报告写明「无法判定归属」 | extras 本身是兜底分区，静默少收比多收更难发现；诚实告警优于隐藏缺损 |
| D3 | B 收 `schedule` / `dsh_prompt` / `deep-ptc-project-cards`（config）+ `session_projcache.json` 与其目录（cache）；`workspace.json` / `mcp_connector.json` 保持原归属。`storages/` 下其余条目（如 `mcp_connector.json.bak-*`）本批**只报不収**：`adapter.storagesUncovered`（warning，带条数与最多 10 个名字），后续票再定归属 | 后两者已被 `workspaces` / `mcp` 覆盖（`COVERAGE_ROOTS`），重复收会出现两份同源数据；`storages/` 整片被 `EXTRAS_EXCLUDED_TOP_LEVEL` 排除，不报就真的谁也导不出 |
| D4 | C 的包白名单 = **当前 profile `package.json` 的 `dependencies` 键**（与 `scanDeclaredDataSources` 同一份读取逻辑，抽成 `readProfileDependencies`）；**实际要收的包** = 白名单中 `ctx.fs.exists('plugin-data/<pkg>')` 为 true 的项（按包名整体比对，天然覆盖 `@scope/pkg` 两段路径）。**不做 `node_modules` 遍历**（`FileSystemFacade` 无 `readdir`；且宿主 `listRecursive` 实际**跟随**链接 —— `src/index.ts:1529-1539` → `utils/recursive-walk.ts:121-126` 的 `listRecursiveFollowingLinks`，pnpm isolated 布局下同一份包会经 `.pnpm` 与 `<pkg>` 两条路径被重复遍历，成本与去重都不受控。RT-29 已推翻原「不跟随链接」的错误前提）。`listRecursive('plugin-data')` 只用于「未知包」告警：段感知取包名（`seg[0].startsWith('@') ? seg[0] + '/' + seg[1] : seg[0]`）后与白名单比，未匹配 → `adapter.pluginDataReservedUnknownPackage`；条目数超 `RESERVED_ROOT_MAX_ENTRIES`(=1000) → 停并报 `adapter.pluginDataReservedTruncated`；预留根的链接按**边界语义**（RT-38）：`<pkg>` 是链接且目标在 `$DSH_HOME` 内 ⇒ 收（计数 + 明细两码，见 §3.4）；越界 ⇒ 不收 + `skippedLinks`；白名单本身超 `MAX_DECLARED_PACKAGES`(=300) → 报 `adapter.pluginDataReservedTruncated` 并只取前 N | `$DSH_HOME` 是全局的但安装是 per-profile，白名单必须取本 profile；用 `exists` 逐个确认比列举更稳（不受布局/链接影响），列举只用来发现「磁盘上有、白名单没有」的越权目录 |
| D4b | `plugins` 侧的树骨架与 pluginData 的收集面**用同一份解析结果**：新增 `scanDeclaredDataSourcesPartial(ctx, max)` 返回 `{ sources, dropped }`，`plugins.ts` 切到它；`scanDeclaredDataSources` 仍保留旧语义与签名 | 否则同一插件会出现「骨架说没有区域、包里却有」的自相矛盾，AUDIT 必挂（RT-17） |
| D5 | 单元 id 与包内条目身份**都含 root**：`osHome` → `<section>:<relPath>`（不变）；`dshHome` → `<section>:@$<relPath>`；包内相对路径同理（osHome `<rel>`，dshHome `@$/<rel>`） | 两个 root 共用 rel 命名空间时，同名区域会撞 id/撞 `target.ref`，导出读错根、导入写错根 |
| D6 | `COVERAGE_ROOTS.pluginData` 的联合类型增加 `extraRoots?: readonly string[]`（与 `dynamic` 并存），值 `['plugin-data/']`；新增 `allCoveredRoots(id)`（roots + extraRoots）并让 `EXTRAS_EXCLUDED_TOP_LEVEL` **改用**它；`staticRootsOf` / `classifyPath` / `hasStaticRoots` **保持 roots-only**（体检继续把 `plugin-data/**` 判 `dynamic`，与今日一致 —— 见 §3.6.11 与 RT-20）；`COVERAGE_LANDING.pluginData/pluginAssets` 文案改为「OS home（A/内置 osHome 区域）+ $DSH_HOME（B/C/DS-Bot）」 | 该条目当前是 `{ dynamic: 'os-home-plugin-data' }`；只加字段不改消费者 = 远端行为逐字节不变（`staticRootsOf` 对 dynamic 恒返回 `[]`），`isExtrasEligibleTopLevel('plugin-data')` 仍为 true ⇒ 双收复活、体检仍归无主（RT-16）；**但归属判定保持 roots-only** —— 把 `extraRoots` 喂进 `classifyPath` 会让体检把 C 没收到的那部分判成 `covered`，用户据此以为已备份（RT-20） |
| D7 | 成员只在开工前跑 `git-checkpoint snapshot`，**不各自 commit**；由 S6 集成者做唯一的 `checkpoint:` 提交 | 多成员并发 `git commit` 会抢 `index.lock`；这是对 `AGENTS.md` §3.2 的有意偏离，理由已在此记录 |
| D8 | 版本 `0.13.0 → 0.14.0`（MINOR） | 兼容新增（新来源、新字段、新契约），无公开破坏；四处同步由 S6 承担 |
| D14 | ~~「写 v2 / 读 1..2」用可接受集合实现~~ → **作废**（RT-53/RT-54）：文件类分区的 `version` 不在包内（`exporter.ts:436-450`），导入恒重建 `{version:1,…}`（`analyzer-integrity.ts:445`），且 `FilesSection.version` 是字面量类型 `1`（`types.ts:362`）⇒ 该闸门对 A/B 触碰的分区根本不生效 |
| D16 | **本批不动任何版本号**：`SECTION_DATA_VERSION` / `CURRENT_SCHEMA_VERSION` / 19 个分区 `dataVersion` 全保持 1；0.13 导入新包时 `@$/…`、`plugin-data/<pkg>/…` 会逐条判 `adapter.pluginDataPathNotAllowed`（Error，不落盘、不覆盖、不回滚），该分区数据不恢复（R17 + `known-limits.md`）；`@$` 前缀只作内部身份，不宣称跨版本保护 |
| D17 | 导出成功区（`src/client/export/ExportView.tsx:607` 起的 `<ReportView kind="export">` 分支）加一行静态跨版本提示，键 = client 键 `export.crossVersionHint`（只进 `src/client/locales.ts`，zh 逐字 + en 补齐）；触发条件 = `ExportReport.included` 含 `pluginData` 或 `pluginAssets` 分区（RT-66 选 b：`ExportReport` 只有分区名与计数、拿不到 `@$/` 条目名，过度触发只多一句提示）；不加控件、不进 banner；真条件需改 `src/core/types.ts` / `exporter.ts`（选 a）或恒显示（选 c），本批都不选 |
| D15 | 红队上限提到 **16**（用户 m00825）；第 10–15 轮沿用 D13 的聚焦制，**第 16 轮必须再做一次全量复核** | 继续加压；把全量轮次按固定间隔安排，避免只审增量而漏掉交互型问题（RT-26） |
| D13 | 红队轮次上限由 3 提到 **9**（用户 m00695 直接指令）；第 4 轮起每轮只复审**上一轮改法的窟窿 + 新增面**，不再全量重扫 | 三轮后已零 blocker，余下都是改法自身的二阶问题；全量重扫会把已裁决项反复翻烧饼、把注意力从新窟窿上挪开；**但最后一轮必须固定全量重扫**（全部不变量 + AC + 26 条 findings 的落地复核），SIGN-OFF 前若无「全量轮通过」不得签字（RT-26） |
| D12 | ~~`pluginData`/`pluginAssets` 的 `dataVersion` 改字面量 2~~ → **作废（v15，被 D16 取代）**：文件类分区没有包内版本载体，改了也拦不住 0.13（RT-53 / RT-54） |

## 3. 设计契约（成员照此实现，不另行设计）

### 3.1 `PluginDataArea`、身份与门面分派（`src/core/plugin-data-registry.ts`）

```ts
export interface PluginDataArea {
  readonly root: 'osHome' | 'dshHome';   // 新增，必填
  readonly relPath: string;              // 相对 root 的 POSIX 路径
  readonly role: PluginDataRole;
  readonly envOverrides?: readonly string[];
  readonly excludeRel?: readonly string[];
}
```

- **身份含 root（RT-1）**：`areaOfPath` 的入参从 `(relPath)` 改为 `(areas, root, relPath)`；单元 id：`osHome` → `<section>:<relPath>`（不变）、`dshHome` → `<section>:@$<relPath>`；`ExportUnit.relativePath`（包内条目）与 `PlanItem.target.ref` 用同一规则：osHome 沿用今天的 `<rel>`，dshHome 用 `@$/<rel>`。同一 `relPath` 在两个 root 下**必须**并存且互不覆盖。
- **门面按区域选（RT-2）**：

  | root | 门面 | 缺门面时 |
  |---|---|---|
  | `osHome` | `ctx.homeFs`（以系统 home 为根，`src/core/types.ts:702` 起可选） | 该 root 的 entries 为空 + 一条 `adapter.pluginDataNoOsHome`；**不再整分区早退** |
  | `dshHome` | `ctx.fs`（相对 `$DSH_HOME`，越界抛 `host.fsPathEscape`） | 无此情形（`ctx.fs` 必存在） |

  `collectEntries` / `readMember` / `applyItem` / `analyzeImport` 一律按区域所属 root 取门面与允许表；`plugin-data.ts:218-222` 的全局早退删除。
- **ref 解码必须成对（RT-15）**：新增纯函数 `splitRootRef(ref): { root: 'osHome' | 'dshHome'; rel: string } | null` —— 以 `@$/` 开头 → `dshHome` 且剥前缀；否则 `osHome`。上述四处**必须**经它取 `root` 与 `rel`，**禁止**把原始 ref 直接交给 `normalizeHomeRel(ref)` 或 `path.join`（`@` / `$` 是合法普通段，没有任何验证器会拒绝它 ⇒ 直接把 ref 传下去会匹配不到区域，或剥前缀后不重选根而写错根）。非法形状（裸 `@$`、`@$/../x`、`@$\\x`、剥前缀后为空）→ 明确拒绝，不猜。**`@$` 是保留前缀**（S1a 实装时发现的身份碰撞：osHome 声明路径若字面以 `@$` 开头，会与 dshHome 的 `@$<rel>` 生成同一单元 id）⇒ `splitRootRef` 只接受 `@$/` 形式，`@$xxx` 一律 `null`；声明解析层对 `path` 以 `@$` 开头的区域整条丢弃并给 `dropped[].reason='reserved-prefix'`。
- **cache 是「挖洞」而不是靠 excludeRel（RT-19）**：注册表层新增 `cacheHolesOf(sources): { root: 'osHome' | 'dshHome'; rel: string }[]`（**洞也带 root**：`$DSH_HOME` 在 OS home 之外时两组同名 rel 会互相误伤），并新增 `isUnderCacheHole(root, rel, holes): boolean`（同 root + 前缀 + 段边界）。规则普适：**任何更浅的 config/assets 区域，遇到落在 cache 区域内的路径，收集与导入都跳过**，报告标注 `cache`。这样 `bot` + `bot/chat-index.sqlite`(cache) 才真的把 sqlite 挡在包外 —— 现有 `areasForSection` 会把 cache 过滤掉，收集侧只按整个 `bot` 区域的 `excludeRel` 逐条筛，嵌套 cache 区域本身不生效。
- `role === 'cache'` 恒不进包（既有不变量，不得放宽），且对更浅区域构成上述挖洞。

### 3.2 A：声明解析（逐区域裁决）+ DSH home 空间换算

```ts
/** 新增：逐区域裁决。非法区域单条进 dropped，合法区域照常保留 */
export function parseDeclaredAreas(pkg: string, manifest: unknown):
  { source: PluginDataSource | null; dropped: { path: string; reason: string }[] }

/** 冻结：仍按旧语义「任一处非法即整条 null」，供 plugins.ts 与既有调用方使用 */
export function parseDeclaredDataDirs(pkg: string, manifest: unknown): PluginDataSource | null
```

`parseDeclaredDataDirs` 改为 `parseDeclaredAreas` 的薄包装（`dropped.length > 0` 时返回 null），**签名与行为逐字节不变**。pluginData adapter 改用 `parseDeclaredAreas`，把 `dropped` 逐条渲染成 `adapter.pluginDataDeclaredAreaSkipped`（带 `pkg` + `path` + `reason`），并在报告里可数。

排查函数（零 I/O）：

```ts
/** $DSH_HOME 在「系统 home 空间」里的相对前缀（如 '.dsh'）；osHomeDir 未给出或 DSH home 不在其下 → null */
export function dshHomePrefixInOsHome(osHomeDir: string | undefined, dshHomeDir: string): string | null

/** home 相对路径 → $DSH_HOME 相对路径；不在 DSH home 内 → null（前缀边界：'.dshx' 不算） */
export function dshHomeRelOfOsHomeRel(prefix: string | null, rel: string): string | null

/** 内置 dshHome 区域已覆盖的路径上出现的声明区域 → 丢弃；只对 sectionOfRole(role) !== null 的内置区域生效 */
export function resolveDeclaredOverlaps(
  builtin: readonly PluginDataSource[], declared: readonly PluginDataSource[], prefix: string | null,
): { kept: PluginDataSource[]; dropped: PluginDataSource[]; shadowed: { pkg: string; path: string }[] }
```

换算口径：两份路径先折 `/`、去尾斜杠，比较用 `rel === prefix || rel.startsWith(prefix + '/')`；Windows 下统一小写后再比（见 R8）。`osHomeDir === undefined` 直接返回 null（与「DSH home 在 OS home 之外」同一出口）。

### 3.3 B：storages 内置来源

```ts
{
  id: 'dsh-storages', packages: [], evidence: 'measured',
  areas: [
    { root:'dshHome', relPath:'storages/schedule.json',               role:'config' },
    { root:'dshHome', relPath:'storages/dsh_prompt.json',             role:'config' },
    { root:'dshHome', relPath:'storages/deep-ptc-project-cards.json', role:'config' },
    { root:'dshHome', relPath:'storages/session_projcache.json',      role:'cache'  },
    { root:'dshHome', relPath:'storages/session_projcache',           role:'cache'  },
  ],
}
```

- `envOverrides` 不设：`ctx.fs` 本身以 `$DSH_HOME` 为根，`DSH_HOME` 已被宿主解析过一次。
- **root 覆盖告警**：用 `readEffectivePatchLines` 做**文本**扫描；出现 `storage-json` 条目且块内出现 `root:` → `adapter.storagesRootOverridden`（warning）。不解析 `!!js`。
- **未认领条目告警（RT-10 / RT-14）**：用 `ctx.fs.listRecursiveDetailed('storages')`（`src/core/types.ts:570` 的可选原语；`listRecursive` **会丢弃 `unreadableDirs`/`skippedLinks` 诊断** —— RT-31，两处枚举都必须走 detailed；它**只截结果、不截遍历**，遍历成本记在 R19）+ 取一层条目，减去本来源认领的文件、减去 `session_projcache*`、减去 `*.lock` → 非空则 `adapter.storagesUncovered`（warning，`{ count, names: 前 10 }`）。条目数超 `STORAGES_LISTING_MAX_ENTRIES`(=500) → `count` 仍精确、`names` 只截 10，`adapter.storagesListingTruncated` **与** `adapter.storagesUncovered` **并列输出**（RT-32：不许用 truncated 替换清单）；`unreadableDirs` **一律不进** uncovered/unknown 的 `count`（RT-31 / RT-36 / RT-43：读到才算「有」）。
- **读不到 ≠ 未认领（RT-36 / RT-43，三分法）**：① **读到的**、白名单/清单外的条目 → 进 uncovered/unknown 的 `count`/`names`（可按名指认）；② **读不出**的目录 → **只**走各面自有码：**区域收集面**沿用 `adapter.dirsUnreadable`（`src/adapters/link-report.ts:76-84`，`{type}` 恒为 `sectionMeta(section).displayName`，两面同值、无法按面区分）；**顶层枚举面**（storages / plugin-data 的一层遍历）没有分区适配器，用自己的 `adapter.storagesUnreadable`（文案自带面别，不拼中文后缀），**绝不**并入任何 ①② 计数 —— 连名字都没读到，把它算成「磁盘上有一个白名单外的包」是无证据断言；③ uncovered/unknown 的 `count` 一律注明「只数成功读到的条目」。S2/S3 各加两条用例：**只有不可读目录、没有多余条目 → uncovered/unknown 不出现、dirsUnreadable 出现**；**既有未认领条目又有不可读目录 → 两码都在、数字不互吞**。本机预期命中 `mcp_connector.json.bak-20261024-143849`（537,782 B）。

### 3.4 C：预留根派生 + 凭据形状过滤

```ts
export function reservedRootSources(packageNames: readonly string[]): PluginDataSource[]
```

- 包名合法形状：`^(@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*$`，且不含 `..`、不含反斜杠；非法 → 跳过该包，汇总 `adapter.pluginDataReservedSkipped`。
- 每个合法包产出 3 个区域（`id: 'reserved:<pkg>'`，`evidence: 'fixture'`）：

```
plugin-data/<pkg>           role:'config'  excludeRel:['assets','cache']
plugin-data/<pkg>/assets    role:'assets'
plugin-data/<pkg>/cache     role:'cache'
```

- **候选包集合（RT-14）**：白名单里逐包 `ctx.fs.exists('plugin-data/' + pkg)` 判存在（`FileSystemFacade.exists` 是必备原语，`src/core/types.ts:562`）；**不做 `node_modules` 遍历**（无 `readdir`；宿主 `listRecursive` **会跟随**链接 ⇒ `.pnpm` 与 `<pkg>` 双路径重复遍历、成本不可控 —— RT-29 / RT-38）。未知包告警：`listRecursiveDetailed('plugin-data')` 取前两段 + 最长前缀匹配白名单，未匹配 → `adapter.pluginDataReservedUnknownPackage`（`{ count, names: 前 10 }`）；条目数超 `RESERVED_ROOT_MAX_ENTRIES`(=1000) → `count` 精确、`names` 截 10，`adapter.pluginDataReservedTruncated` 与 `pluginDataReservedUnknownPackage` **并列**、不互相替换（RT-32）；`unreadableDirs` **不进**这份清单，只走 `adapter.storagesUnreadable`（RT-43 / U-1）；`listRecursiveDetailed` **缺失或抛错**（两种退化：老宿主 / mock 抛错，抛错先例见 `src/adapters/agent-instructions.test.ts:30`）→ 报 `adapter.pluginDataListingUnavailable`（清单不可信），**不得**返回空清单（RT-31 / RT-39）。作用域包按**包名整体**比对：段感知取法 `seg[0].startsWith('@') ? seg[0] + '/' + seg[1] : seg[0]`（`plugin-data/foo/x` 的前两段是 `foo/x`，不是包名），并加 unscoped 用例（I-5）。
- **`exists` 的语义与两侧授权（RT-18 / I-4 / RT-22 修正）**：`FileSystemFacade.exists` 对**非 ENOENT 一律返回 true**（`src/index.ts:1499-1516` 自带注释「读不到 ≠ 没有，一律按存在处理」），所以不可读目录也会被判存在。① **导出侧**：某区域列目录抛错 → 该区域本次不产出单元 + 进 `readErrors`（这是它唯一的作用，不跨进程）；② **导入侧零新增状态**：不引入任何「上次导出」记录 —— 闸门仍是「本机注册表里存在该 `(root, rel)` 区域」+ `splitRootRef` 成功；③ **导入期只有一张决策表**（RT-27，按 `(exists, 本次 readdir)` 三格，全文不许再出现第二种说法）：

   | `exists(dir)` | 本次 readdir | 动作 |
   |---|---|---|
   | `false`（ENOENT；首次恢复到干净机器） | 不适用 | **允许创建目录并写入** |
   | `true` | 成功 | 正常写 |
   | `true` | 抛错 | **计划期**该项 `kind:'Skip'` + `adapter.pluginDataTargetUnreadable`，其余项照写（`applyItem` 不重复判定，否则 `failed` 会把整次导入拖进回滚 —— RT-34 / 不变量 14） |

   - **缺口必须可查（RT-40）**：`kind:'Skip'` 只是「不写」，它**不进缺口清单**（`src/core/import-gaps.ts:179-197` 的非 extras 分支连 `Error` 都不产缺口；`:272` 全文仅一处提到 Skip，是**排除**），结果页照样可以宣布「全部完成」。故本方案必须同时交付：① `ImportGapCode` 增 `'target-unreadable'` + zh/en 文案；② `buildImportGaps` 为「`adapter` 是 `pluginData`/`pluginAssets` 的 `Skip` **且** `target.ref` 存在」开分支 → 落 `skipped` 桶、**`severity:'warning'`**（既有 Skip 全是 `'info'`，照抄会沉到最轻一档）；**字段映射按既有形状写死（RT-44，`ImportGap` 只有 `kind/code/severity/text/path/itemId/sectionId/skipCode/count`，没有 `target`，不得扩接口）**：`kind:'skipped'`、`code:'target-unreadable'`、`severity:'warning'`、`path = item.target.ref`、`itemId = item.id`、`sectionId = item.adapter`；③ parity 不是「每码必须有文案」而是**同一份 corpus 的两条扁平序列 deepEqual**（`src/ui/import-gaps-view.test.ts:69-72`），所以必须往共享 `corpus`（`:33-66`）加两行：pluginData `Skip` 带 `ref` → 出缺口；pluginData `Skip` 无 `ref`（或非 pluginData 的 Skip）→ 不出缺口，并沿用 `:75-79` 的归属表分组断言。写作用域见 S4。

   ④ **禁止以「历史是否读过」为主语**：`exists` 只对 ENOENT 返 false（`src/index.ts:1499-1516`），把它当「读过没有」的代理，会让 C 在干净机器上的首次恢复全部静默跳过（包里有数据、计划里只有 skipped）。
- 共用的读取逻辑放**新增** `src/adapters/plugin-data-packages.ts`：`readProfileDependencies(ctx, max)`、`installedPackageNames(ctx)`、`reservedRootCandidates(ctx, maxEntries)`；带独立单测。`plugin-data-declared.ts` 改为 import `readProfileDependencies`（**签名与行为不变**，`scanDeclaredDataSources` 照旧），另新增 D4b 的 `scanDeclaredDataSourcesPartial(ctx, max)` 供 `plugins.ts` 使用。
- **敏感值过滤（RT-6）**：pluginData 收集侧统一走 `isSensitiveHomeRel`（`src/utils/paths.ts:208`）**加** `isSensitiveFileName`（`src/core/backup-plan.ts:127`），命中即产出 `sensitive` 跳过项（报告可见、带路径、不带值）。C 与 DS-Bot 同一口径 —— `id_rsa`、`token.json`、`*.pem`、`credentials.*` 一律不进包。
- 目录不存在 = 空，不报错、不告警。**链接语义按宿主真实行为写（RT-29）**：`listRecursive` 会跟随 junction/符号链接（`src/index.ts:1529-1539` → `utils/recursive-walk.ts:121-126`，边界 = `$DSH_HOME` / OS home），故 `<pkg>` 是链接时：目标在边界内 ⇒ 收，计数走既有 `adapter.linksFollowed`（`{type,count}`，指纹已冻结在 `src/core/engine-locale.test.ts:552`，**只许沿用不许改字**）、路径明细走新码 `adapter.pluginDataLinksFollowedDetail`（`{type,count,detail}`，与 `linksSkipped`/`dirsUnreadable` **同形**：复用 `MAX_PATHS_PER_REASON`(=5) 与既有 `(+ N)` 拼法，S4 追加入字典；RT-35 / RT-41 —— 不另造 `names` 数组与第二套截断阈值）；越界 ⇒ 不收，记 `skippedLinks`。契约里**不再**出现「不跟随」。

### 3.5 DS-Bot 内置来源

来源：`ds-bot/src/host/skills/ds-bot-maintenance/references/deployment-paths.md`（`evidence: 'documented'`）：

```ts
{
  id: 'ds-bot', packages: ['ds-bot'], evidence: 'documented',
  areas: [
    { root:'dshHome', relPath:'bot', role:'config',
      envOverrides:['DS_BOT_HOME'], excludeRel:['logs','state.lock'] },
    // 不列 DSH_HOME：该区域的根本来就是 $DSH_HOME，列上会让「设了 DSH_HOME 的机器」恒判覆盖（真机实测）
    { root:'dshHome', relPath:'bot/chat-index.sqlite', role:'cache' },
  ],
}
```

- `secrets.json` 交给 §3.4 的敏感判据（不再靠 `excludeRel` 硬编码），这样换名也能挡住；`chat-index.sqlite` 是可重建索引 → 独立的 `cache` 区域，靠 §3.1 的**挖洞规则**（`cacheHolesOf` / `isUnderCacheHole`）把它从更浅的 `bot` config 区域里排掉 —— 不能只写「嵌套 cache 区域自动生效」，现有收集侧根本不看嵌套区域。`.lock` 与 `logs/` 仍走 `excludeRel`（它们不是数据，不需要在调研信息里出现）。
- 让位差集（D9）：`bot` 顶层让给 pluginData 后，`logs/`、`state.lock` 属有意不收（`excludeRel`）、`chat-index.sqlite` 属 cache —— 三者都要进 `adapter.extrasYieldedUnclaimed` 的说明里可区分，不得只报一句「已让位」。

### 3.6 不变量（逐条可测）

（下文「不变量 N」= 本节第 N 条；§5 落点列的 `§3.6.N` 同义，便于 grep（RT-87））

1. `cache` 区域永不进包，也永不出现在导出候选的勾选里（只出现在调研信息）。
2. 写侧白名单只认「本机注册表里存在的区域」；包里的路径不构成授权（A 的既有纪律，B/C 同样适用）。**导入侧不得依赖导出期状态（RT-22）**：跨机导入时目标机上没有任何导出记录，仍必须照常写入；逐项读不出按 §3.4 的 `(exists, readdir)` 决策表处理 —— `exists=false` 是「允许创建」，不是「不写」。
3. 凭据形状文件即使落在区域里也不进包：走 `isSensitiveHomeRel || isSensitiveFileName`，不看 `excludeRel`。
4. 门面缺失按 root 隔离：`homeFs` 缺失只让 `osHome` 区域空并告警，`dshHome` 区域照常工作（反之亦然）。
5. `src/schema/section-registry.ts` 的零依赖铁律不得破坏：本计划的 A/B/C **不碰该文件**（版本号一律不动，RT-53/RT-54），也不得引入新 import（U-5①）。
6. **双 root 同名区域**：`<a>/bot`（osHome）与 `bot`（dshHome）并存 → 单元 id、包内条目、`PlanItem.target.ref` 三者都唯一；导入各写各根。
7. `storages/` 的条目只有三种归宿：被某区域收 / 进 `adapter.storagesUncovered` / 有名字有原因地进 `adapter.storagesSkipped`（`*.lock` 等瞬时文件）—— **不许静默丢弃**（U-5④）。
8. **版本零变更（D16）**：`SECTION_DATA_VERSION` 与 `CURRENT_SCHEMA_VERSION` 均保持 1，19 个分区 `dataVersion` 全为 1；导出包因此不构成对 0.13 的闸门（代价见 R17：分区级不落盘）。将来若真要抬版本，必须先有真实迁移实现（`src/migrations/v1-to-v2.ts:9-12` 今天是占位透传）并同步 §3.8 三处（RT-70 / RT-82）。
9. **ref 编解码对称**：`splitRootRef` 与编码必须互逆（同一 `(root, rel)` 往返不变）；非法形状明确拒绝，不剥前缀猜根；`@$` 是保留前缀，osHome 侧声明以它开头一律丢弃（见 §3.2）。
10. **版本判定保持原样**：`file-collection.ts` / `json-section.ts` / `versions.ts` 的既有判定一行不改；另有一处软失败天花板 `src/core/analyzer-integrity.ts:470-477`（硬编码 `> 1`）不在闸门内，将来抬版本必须同步（RT-55）。
11. **排除表与归属判定分家（RT-20）**：`extraRoots` 只喂 `EXTRAS_EXCLUDED_TOP_LEVEL`（经 `allCoveredRoots`）；`staticRootsOf` / `classifyPath` / `hasStaticRoots` 保持 roots-only —— `plugin-data/**` 在体检里继续 `unknown`（RT-23：`classifyPath` 只有 `profiles` 一支返回 `dynamic`，不得为这条 AC 加特判），**`unknown` 与 `dynamic` 都不得是 `covered`**；C 未收的包只能经 `adapter.pluginDataReservedUnknownPackage` 与 §3.7 的让位清单被看见（体检没有路径级缺口面，RT-24）。landing 文案可与排除表同源（它只说「落在哪」，不说「已覆盖」）。
12. **体检与收集面同义**：任何 `bucket: 'covered'` 的宣称必须与「本次导出真会收这些字节」等价；做不到就给 `dynamic` + 缺口清单，不许用排除表冒充覆盖。
13. **`analyzeImport` 永不抛；`applyItem` 禁吞异常（RT-28 / U-5③）**：ref 解析、候选枚举、白名单查询各自 try/catch，失败降级为该项 `Error`/`skipped` + 一条码。理由：`src/core/analyzer.ts:388-401` 在 adapter 抛错时只记 `import.adapterAnalyzeFailed` 并**丢掉该分区全部计划项**，用户看到的是「没有要导入的东西」。附结论：目录读不出**不会**让 plan 整分区失败（`allowedEntries` 只读注册表与 profile `package.json`，`plugin-data-declared.ts:38-58` 逐包 try/catch），会失败的是抛错。**`applyItem` 层没有 `skipped` 状态**（`analyzer.ts:1362-1385` 只映射 `ok`/`warning`/`failed`），需要跳过一律回计划期由 14 承担（RT-42）。**失败编码固定（RT-37）**：`applyItem` 只能返回 `{ ok:false, message }` 或 `{ warning:true }`；**禁止 `catch → { ok:true }`**（写失败被吞成静默成功，字节没落盘而报告全绿）；写入抛错照旧上抛，由引擎记 `failed` 并按 `rollbackOnError` 处理。
14. **「跳过」只由 `analyzeImport` 产出（RT-34）**：三格判定一律在计划期落成 `kind:'Skip'`（`src/core/analyzer.ts:1348-1358` 的信息项一律不调用 `applyItem`，kind 字面量以 `src/core/types.ts` 的 `PlanItem` 为准）；`applyItem` 不重复判定、绝不返回 `skipped`。理由：`applyItem` 的 `failed` 会置 `hardFailed`（`:967`）→ `rollbackOnError` 逆序补偿整次导入（`:971`/`:1004`/`:1111-1112`），一个不可读的插件目录就能让全部恢复作废。

### 3.7 `extras` 兼容：让位机制

- `PluginDataAdapter` 新增（从**注册表全集**算，不按实例所属分区过滤 —— 两个实例结果相同）：

  ```ts
  claimedDshHomeTopLevels(ctx: HostContext): Promise<readonly string[]>
  ```

  合并三处并去重排序：① 所有来源里 `root === 'dshHome'` 的区域 → `relPath` 首段；② `root === 'osHome'` 的区域经 `dshHomeRelOfOsHomeRel()` 换算非 null → 换算结果首段；③ 换算为 null → 该条不产生认领。
- `ExtrasAdapter` 构造函数新增第二参：

  ```ts
  constructor(io: ExtrasIoPort = NODE_EXTRAS_IO, options: { claimedTopLevel?: (ctx: HostContext) => Promise<readonly string[]> } = {})
  ```

- 顶层筛选顺序：`isExtrasEligibleTopLevel()` → 减 `claimed`。被减项写 `adapter.extrasYielded`（`{ count, names: 前 10, section }`）。
- **差集（RT-8）**：`claimed` 里每一项，检查它是否真被某个区域**实际收集**（区域存在于注册表且 `role !== 'cache'`、且未被全部 `excludeRel` 覆盖）；未命中的写 `adapter.extrasYieldedUnclaimed`（warning，列名字）。两条码都可数。
- **静态表排除项也要进让位清单（RT-25）**：`plugin-data` 的让位来自静态表而不是 provider，所以 `adapter.extrasYielded` 必须显式带 `section: 'pluginData'` 与**实际未收目录**的名字（与 `pluginDataReservedUnknownPackage` 同一份清单），不能让「让位了但没人收」只藏在一条会被截断的 warning 里。
- provider 未注入 = 空集合（既有单测原样跑）；provider 抛错 → 空集合 + `adapter.extrasClaimedUnavailable`。
- 组合根：先建 `pluginData`，再 `new ExtrasAdapter(NODE_EXTRAS_IO, { claimedTopLevel: (ctx) => pluginData.claimedDshHomeTopLevels(ctx) })`。
- **禁止反向 import**：`src/adapters/extras.ts` 不得 import `src/adapters/plugin-data.ts`。

### 3.8 跨版本姿态（D14 作废：文件类分区没有包内版本载体）

原计划用「`pluginData.dataVersion` 写 2 / 读 1..2」给旧版做拒收闸门。红队第 10 轮证明这个前提不成立：

- **文件类分区的 `version` 不在包内任何字节里**：`src/core/exporter.ts:436-450` 只把每个文件 push 成 ZIP 条目（无 JSON 容器）；`src/core/analyzer-integrity.ts:445` 导入时**恒重建** `{ version: 1, files }` —— 0.13 根本读不到 `2`。
- **类型上是死路**：`src/schema/types.ts:362` 是 `export interface FilesSection { version: 1; files: FileEntry[]; }`（字面量类型）⇒ 想写 `2` 必须改 `types.ts`，而改了也仍不被旧版读到。
- **0.13 唯一会因版本硬拒的包内信号是 `manifest.schemaVersion`**：`src/core/analyzer.ts:291` 对 `isTooNew(manifest.schemaVersion)` 直接抛 `import.schemaUnsupported`；其它硬拒出口（`import.readFailed`、ZIP 限额、`import.noManifest` / `manifestParseFailed` / `integrityFailed` / `migrateInvalidManifest`）形状本批一律不改（RT-61 Q1）。

**结论（D16）：本批不动任何版本号** —— `SECTION_DATA_VERSION` 保持 1、`CURRENT_SCHEMA_VERSION` 保持 1、19 个分区 `dataVersion` 全保持 1。`src/schema/section-registry.ts` / `types.ts` / `versions.ts` / `config.ts` / `json-section.ts` / `file-collection.ts` 里与版本相关的行**一行不改**。

**代价（明确记账，RT-61 / RT-66 修正）**：0.13 的**导入通道**不会为这些条目落盘。`src/adapters/plugin-data.ts:340-346` 写明「导入分析 + 写入路径白名单（本分区唯一的越界防线）」，`:372-379` 对 `areaOfPath` 无命中的条目逐条判 `adapter.pluginDataPathNotAllowed`（`kind:'Error'`），`:389-396` 写入前再审一次；`src/core/analyzer.ts:961-968` 的 `hardFailed` 显式排除 `kind==='Error'` ⇒ 不触发 `rollbackOnError`（缺省 true）、不覆盖、不回滚。后果：该分区在 0.13 上显示为一批「路径不允许」错误、插件数据不恢复。记 R17，并在 `docs/known-issues/known-limits.md` 写一行。
**第二重保障（RT-69 / RT-71）**：`src/core/backup.ts:58-64` 的 `planItemWritesTarget` 对 `kind === 'Error'` 直接 `return false`、`:317-322` 的 `collectTargets` 只收「会写目标」的项 ⇒ 导入前快照与回滚都不会碰 `@$/…`，也不会由 rollback 建出 `~/@$`；与不变量 13 相容 —— `Error` 项既不写盘也不进快照。
**口径边界（RT-66 / RT-73）**：只能说「**导入通道**不落盘」。已复核的四条通道：① 导入（`executeImportPlan` → `PluginDataAdapter` 白名单）；② 同步（`src/sync/sync-engine.ts:1990` 与 `:2149` 都走 `executeImportPlan`；`apply-bundle.ts:62-83` 只组装临时 ZIP）；③ 离线 CLI（`grep "executeImportPlan|createImportPlan|createAdapters|analyzeBundle" src/cli/*.ts` 零命中）；④ **第四条入口 = `src/core/restore.ts`（snapshot 回放：`path.relative` → `path.join(homeDir, rel)` + `atomicWriteFile`）**，它按 rel 写系统主目录，但输入是 `snapshot.json`，而 `planItemWritesTarget`（`src/core/backup.ts:58-64`）已排除 `Error` 项 ⇒ 今天没有通路把 `@$/` 塞进去。另：除门面实现 `src/index.ts:1441-1520`（`atomicWriteFile` / `writeFile`）外，全仓无 `homeFs.write*` 调用；`src/utils/zip.ts` 的 `safeExtract` 无生产调用者，仅剩定义与测试（RT-73）。

**`@$` 前缀的正当性改口**：它只承担「内部身份可区分 + `splitRootRef` 编解码对称」（不变量 9），**不再宣称跨版本保护**。

**可选后续（不在本批）**：条件式 `schemaVersion: 2`（仅当包内含 `@$/` 或 `plugin-data/` 条目时写 2），让 0.13 整包硬拒、普通备份仍保持 v1 兼容。落地前必须同时满足三条（RT-70：1→2 步骤**已存在**，是占位实现，别再当它不存在）：
- `src/migrations/v1-to-v2.ts:9-12` 已是 1→2 占位步骤、`src/migrations/index.ts:27` 已注册进 `MIGRATIONS`（`CURRENT=1` 时不触发，走占位即原样透传）。真正落地 = 把占位实现成真实转换并**把 `schemaVersion` 写成 2**，**同一 commit** 改写 `tests/conformance/roundtrip.test.ts:806`（它现在钉的正是「占位透传、不谎报已升版」），否则运行期认为 v2、包里写着 1（RT-70）；
- `CURRENT_SCHEMA_VERSION` 必须同步改 2（`src/schema/versions.ts:18`），否则 `isSupported(2)` 为假、新版读不了自己产的包；
- `tests/conformance/` 覆盖「同一导出器产出两种 `schemaVersion`」+「v1 旧包迁移后**除 `schemaVersion` 外**逐字节等价」；既有断言 `roundtrip.test.ts:185` / `:246` / `:249`（写死 1）需分 v1/v2 两支，`:648` / `:834` / `:853`（正向解析 v2 的用例）保持不动（RT-70 Q3）；

- **决策（RT-68）**：`MIN_SUPPORTED_SCHEMA_VERSION` 保持 1 —— 旧包继续可读并走迁移；一旦抬到 2，`isSupported(1)` 变假、v1 旧包直接 `import.schemaUnsupported` 硬拒（`src/core/analyzer.ts:291`），本后续不得默认抬 MIN；
**顺带记下、本批不改的两处**：
- 第五个版本判定在 `src/core/analyzer-integrity.ts:470-477`（JSON 分区软失败天花板，硬编码 `> 1`，语义是「跳过分区」）；它不属于载荷闸门，但将来若抬任一分区 `dataVersion` 必须同步这里（RT-55）。
- `src/sync/sync-state.ts:150` / `blob-store.ts:80` / `snapshot-json.ts:25` 三处 `version === 1` 鸭子类型把「file 分区 = 1」写死；对 `pluginData` 不可达（同步面不含该分区），本批不动（RT-58）。

## 4. 步骤（含写作用域与验收命令）

> 写作用域均相对工作区根；**同一路径同一时间只有一个成员**；**同一 wave 内成员互不依赖** —— 验收断言落在别人写作用域里就串到下一 wave（RT-47）。

### S1a — 注册表：root 判别 + 身份 + B/C/DS-Bot 来源 + 空间换算
- 写作用域：`src/core/plugin-data-registry.ts`、`src/core/plugin-data-registry.test.ts`
- 依赖：无
- 验收：
  ```
  node --test src/core/plugin-data-registry.test.ts   → 全绿，新增用例覆盖：
    · 所有内置条目断言 root==='osHome'
    · dshHomePrefixInOsHome：'C:/Users/x' + 'C:/Users/x/.dsh' → '.dsh'；OS home 外 → null；osHomeDir=undefined → null
    · dshHomeRelOfOsHomeRel 边界：'.dsh/bot' → 'bot'；'.dshx/bot' → null；'.dsh' → ''
    · resolveDeclaredOverlaps：内置 'bot'(config) 覆盖声明 '.dsh/bot' → 丢弃且 shadowed 含该路径
    · 内置 cache 区域（storages/session_projcache）不当 shadow：同路径的声明 config 保留
    · 双 root 同名：areaOfPath(osHome,'bot') ≠ areaOfPath(dshHome,'bot')，单元 id 分别为 ':bot' 与 ':@$bot'
    · splitRootRef 编解码对称：'@$/bot/x' → {dshHome,'bot/x'}、'bot/x' → {osHome,'bot/x'}；编码回同一串
    · splitRootRef 非法：'@$'、'@$/…'、'@$/../x'、'@$\\x'、'@$//x' → null（四例以上）
    · cacheHolesOf / isUnderCacheHole：'bot' config + 'bot/chat-index.sqlite' cache → 该文件命中洞；
      'bot/chat-index.sqlite.bak' 不命中（段边界）；'botx/chat-index.sqlite' 不命中
    · reservedRootSources 合法/非法包名各 2 例；role:'cache' 的 section 归属为 null
  npm run typecheck                                    → 此步允许红（adapter 未适配），报错必须只指向 root 字段缺失
  ```

### S2 — adapter：双 root I/O + 身份编解码 + 敏感过滤 + 挖洞 + 认领集 + 告警
- 写作用域：`src/adapters/plugin-data.ts`、`src/adapters/plugin-data-declared.ts`、`src/adapters/plugin-data-packages.ts`（新）、`src/adapters/plugin-data-packages.test.ts`（新）、`src/adapters/plugins.ts`、`src/adapters/plugins.test.ts`、`src/adapters/plugin-data.test.ts`
- 依赖：S1a
- 验收：
  ```
  node --test src/adapters/plugin-data.test.ts          → 全绿，新增用例：
    · dshHome 区域经 ctx.fs 读写；homeFs 缺失时它照常导出+可导入（反向：只有 osHome 区域 + 无 homeFs → 该区域空 + 一条 adapter.pluginDataNoOsHome）
    · 双 root 同名区域：包内条目 '@$/bot/state.json' 与 'bot/state.json' 并存，导入各写各根（dshHome→ctx.fs，osHome→homeFs）
    · 单元 id：dshHome → '<section>:@$<rel>'，osHome → '<section>:<rel>'
    · ref 非法形状（'@$'、'@$/../x'、'@$\\x'）→ 导入明确拒绝，绝不剥前缀后写另一个根
    · A 声明 '.dsh/bot' 被接受；与内置 'bot' 重叠 → 声明丢弃 + adapter.pluginDataDeclaredShadowed（带被丢路径）
    · 同插件部分区域非法：合法区域保留、非法区域逐条 adapter.pluginDataDeclaredAreaSkipped（可数）
    · <pkg>/id_rsa、<pkg>/token.json、<pkg>/cert/server.pem → 三例进包字节 0，且报告有 sensitive 项
    · bot + bot/chat-index.sqlite(cache)：该 sqlite 不进包、导入被判非法目标、报告标注 cache
    · claimedDshHomeTopLevels：prefix='.dsh' → 含 'bot','storages','plugin-data' 且排序稳定；prefix=null → 只含 dshHome 首段
  · 跨机导入（RT-22）：目标机区域都存在但从未有过任何导出记录 → 必须照常写入
  · 决策表三格（RT-27）：目标目录不存在但父目录存在 → **创建并写入**；存在且可读 → 写；存在但读抛错 → **计划期**该项 `kind:'Skip'` + `adapter.pluginDataTargetUnreadable`，其余项照写
  · 计划期判定（RT-34）：断言该 item `kind === 'Skip'`、`applyItem` 调用计数 0（mock 计数）、同计划另一正常项仍被写入、未触发整体回滚
  · 写失败不吞（RT-37）：写入抛错 → 该 item `failed`、其余仍 `ok`、全计划**没有** `ok:true` 的静默成功
  · 不可读归属（RT-36 / RT-43）：同一次遍历既有未认领条目又有不可读目录 → 两码都在、数字互不含对方；**只有**不可读目录时 uncovered/unknown 不出现（S3 的 storages 部分同款两条）
  · （缺口断言不在此步：它依赖 `import-gaps.ts`，已整体移到 S4 验收 —— RT-47）
  · 不抛不变量（RT-28）：注入必抛的候选枚举 / `splitRootRef` → `analyzeImport` 仍返回原有条目，只多一条码
  · 清单不可信（RT-31）：mock 掉 `listRecursiveDetailed` → `adapter.pluginDataListingUnavailable` 出现，不返回空清单
  · 截断并列（RT-32）：超上限时 `count` 仍精确、`names` ≤10，truncated 与 unknown 两条码同时存在
  node --test src/adapters/plugin-data-packages.test.ts → 全绿：
    · readProfileDependencies 读到 dependencies 键、读不出 → []、上限生效
    · reservedRootCandidates：plugin-data/ 首段 ∩ 白名单；白名单外 → adapter.pluginDataReservedUnknownPackage；
      条目超上限 → adapter.pluginDataReservedTruncated；<pkg> 是链接 → 目标在 `$DSH_HOME` 内则收（`adapter.linksFollowed` 计数 + `adapter.pluginDataLinksFollowedDetail` 明细，形状 `{type,count,detail}`、截 5），越界不收（`skippedLinks`）（RT-38：本文与契约都不许再出现「不跟随」）
  node --test src/adapters/plugins.test.ts              → 全绿（既有断言不改）
    · 新增：scanDeclaredDataSourcesPartial 返回 { sources, dropped }；树骨架 ⊆ pluginData 实际收集面
  ```

### S3 — extras 让位 + coverage 派生 + 组合根接线
- 写作用域：`src/schema/coverage-map.ts`、`src/adapters/extras.ts`、`src/adapters/index.ts`、`src/adapters/extras.test.ts`、`src/schema/coverage-map.test.ts`
- 依赖：S1a（纯函数）、S2（`claimedDshHomeTopLevels` 签名）
- 验收：
  ```
  node --test src/adapters/extras.test.ts        → 全绿
  node --test src/schema/coverage-map.test.ts    → 全绿（文件已确认存在，不得留「跳过」口子）
  npm run typecheck && npm run typecheck:tests   → exit 0（RT-9）
  · provider 返回 ['bot'] → extras 候选不含 bot，报告含 adapter.extrasYielded（count=1, names=['bot']）
  · provider 未注入 → 行为与今日逐字节一致（既有用例不改即证明）
  · provider reject → 仍收 bot，报告含 adapter.extrasClaimedUnavailable
  · 认领项实际未被任何区域收（如只声明 cache）→ adapter.extrasYieldedUnclaimed 出现
  · `isExtrasEligibleTopLevel('plugin-data') === false`，且**只经** `EXTRAS_EXCLUDED_TOP_LEVEL` ← `allCoveredRoots` 生效（不是只加字段）
  · extraRoots 与 dynamic 并存：`allCoveredRoots('pluginData')` = ['plugin-data/']；**而** `classifyPath('plugin-data/x')` 仍 `unknown`（既不是 `dynamic`，也不是 `covered`）、`hasStaticRoots('pluginData')` 仍 false（RT-20：覆盖宣称与收集面必须同义）
  · COVERAGE_LANDING.pluginData 文案含「$DSH_HOME」与「OS home」（说清落在哪，不说已覆盖），并连带更正 `coverage-map.ts:61` 那句「{ dynamic }：落点不在 home 里」的过期注释（I-2 / I-6）；`coverage-map.ts:117` 现文案「OS home dir/<plugin data dir> (HostContext.osHomeDir)」必须改成**双 root** 描述（`osHome: <dir>` / `dshHome: plugin-data/<pkg>`），不许留给执行者自由裁量（RT-33）
  · claimed 里含 STRUCTURAL_SKIPS 名字（如 'cache'）不产生 warning 噪音
  · storages 只有不可读目录 → `adapter.storagesUnreadable` 出现、uncovered/unknown 不出现；两者并存 → 两码都在且 count 不互吞（U-1）
  grep -c "from './plugin-data.ts'" src/adapters/extras.ts   → 0
  ```

### S4 — 字典（engine + UI）与来源种类展示
- 写作用域：`src/adapters/messages.ts`、`src/core/messages.ts`、`src/ui/**`、`src/client/**`、`src/core/import-gaps.ts`（仅 `ImportGapCode` 联合 + 新分支）、`src/core/import-gaps.test.ts`、`src/ui/import-gaps-view.ts`（parity）、`tests/i18n-hardcoded-guard.test.ts` 白名单（如需）、`src/client/common/report-view-cross-version.test.ts`（新守卫测试，RT-80）
- 依赖：S1a（仅需 id 清单与 role 语义）
- 验收：
  ```
  node --test src/core/engine-locale.test.ts          → 全绿（RT-7：既有键指纹只许追加）
  node --test tests/i18n-hardcoded-guard.test.ts      → exit 0
  · 新增码全部在 src/adapters/messages.ts 的 zh+en 双表：adapter.pluginDataDeclaredShadowed /
    adapter.pluginDataDeclaredAreaSkipped / adapter.pluginDataReservedSkipped /
    adapter.pluginDataNoOsHome(既有) / adapter.storagesRootOverridden / adapter.storagesUncovered / adapter.storagesUnreadable /
    adapter.extrasYielded / adapter.extrasYieldedUnclaimed / adapter.extrasClaimedUnavailable /
    adapter.pluginDataLinksFollowedDetail / adapter.pluginDataListingUnavailable / adapter.pluginDataTargetUnreadable
  · 缺口码 target-unreadable 进 ImportGapCode + zh/en；buildImportGaps 的 Skip 分支按 RT-44 的字段映射落盘（不新增 target 字段）
  · parity 靠共享 corpus：`src/ui/import-gaps-view.test.ts:33-66` 加两行（带 ref 的 pluginData Skip → 出缺口；缺 ref 或非 pluginData 的 Skip → 不出），沿用 `:75-79` 归属表分组断言（RT-45）
  · 从 S2 移入的两条断言（RT-47）：`kind:'Skip'` + 有 ref ⇒ 必产 `target-unreadable`；无 ref ⇒ 不产
  · 命名空间纪律：adapter 侧用 adapter.*，report.* 只留给 UI 字典 —— 不得混用
  · UI 侧只消费这些码，不渲染裸枚举；zh 逐字 + en 补齐
  · 导出成功区一行静态提示（D17 + RT-66 / RT-67 / RT-71），分三层落地：① 判定抽成纯函数 `shouldShowCrossVersionHint(report: ExportReport): boolean` 进 `src/ui/export-flow.ts`（条件 = `included` 含 `pluginData` 或 `pluginAssets`），单测进 `src/ui/export-flow.test.ts`；② 渲染位 = `src/client/common/ReportView.tsx:246` 的 `kind === 'export'` 分支（`:248` 调 `ExportSummary`），只加一行 `t('export.crossVersionHint')`，**不写 DOM 断言**（仓库无 jsdom / RTL）；③ 字典只进 `src/client/locales.ts` 的 `zh` 与 `en`（client locales 无指纹表，engine / UiT 指纹不动；`tests/i18n-hardcoded-guard.test.ts` 不因 `t()` 键触发）。正文「第三方插件数据只在本版本内保证可回灌；更早版本会把它们判为路径不允许并跳过」；不加控件、不进 banner；**不得**为此改 `src/core/types.ts` / `exporter.ts`
  ```

### S5 — 文档/契约/CHANGELOG/DS-Bot 草案
- 写作用域：`docs/contracts/**`、`docs/known-issues/**`、`docs/proposals/**`、`CHANGELOG.md`
- 依赖：无（按 §2/§3 写）
- 验收：
  ```
  node scripts/check-doc-versions.mjs     → exit 0
  node scripts/check-agents-budget.mjs    → exit 0
  · docs/contracts/plugin-data-declaration.md 增补：root 语义、$DSH_HOME 内路径**接受**、身份（单元 id/@$）规则、版本零变更（D16：本分区载荷 `version` 由接收侧重建、不在包内，RT-62）
  · 新增 docs/contracts/plugin-data-reserved-root.md（C 契约，明示「DSH 未落地」）
  · 新增 docs/proposals/ds-bot-data-dirs.md（不推送，只草案）
  · CHANGELOG.md 的 ## [Unreleased] 加一条用户可读说明
  ```

### S6 — 集成：版本零变更核验 + 全量验证 + 唯一提交
- 写作用域：`package.json`、`package-lock.json`、`src/index.ts`、`docs/contracts/compat-matrix.md`、`docs/known-issues/known-limits.md`（新增一行：0.13 无法恢复第三方插件数据，逐条判路径不允许、不落盘）、`CHANGELOG.md`（版本号行）
- 依赖：S1a、S2、S3、S4、S5
- 验收：
  ```
  npm run typecheck            → exit 0
  npm run typecheck:tests      → exit 0
  npm test                     → 全绿（系统 TEMP，不设 TEMP=.tmp）
  TEMP=.tmp/buildtmp TMP=.tmp/buildtmp npm run build → exit 0
  npm run smoke                → 全绿
  node scripts/check-doc-versions.mjs → exit 0
· 版本零变更（D16 / RT-53 / RT-54）：`CURRENT_SCHEMA_VERSION === 1`、`SECTION_DATA_VERSION === 1`、19 个分区 `dataVersion` 全为 1 —— 既有 `src/schema/registry.test.ts:178-190` **一字不改**并保持全绿
  · 真往返（RT-13）：pluginData 实例 export() → validate()/analyzeImport() 必须通过（不是只断言注册表数字）
· 跨版本姿态：不写 v2、不动 `schemaVersion` ⇒ 计划里**不得**再出现「旧版读到 2 会拒收」的断言；旧版把 `@$/` 判路径不允许、不落盘的风险按 R17 记账
  · 三入口同口径（RT-21）：`isSupportedSectionDataVersion('pluginData',1)===true`、`sectionDataVersionIssue('pluginData',1)===null`、`parseSectionJson` 与 adapter 对同一份 v1 包结论一致
· 契约同步：`docs/contracts/bundle-format-v1.md:497/498/573/581/1158/1301/1303` 六处「version 恒为 1」的表述补一句「文件类分区的 `version` **不在包内**、导入侧重建，故它不构成跨版本闸门」（RT-57）
  git log -1 --pretty=%s       → 以 "checkpoint: " 开头
  ```

## 5. 里程碑

| 波次 | 成员 | 预计 |
|---|---|---|
| W1 | S1a | 120–150 min（身份编解码 + 挖洞 + 逐区域解析 + 3 个纯函数） |
| W2（并行） | S2 / S4 / S5 | 150–180 min（受 S2 限制） |
| W3 | S3 / S6 | S3 60–90 min（要 S2 的 `claimedDshHomeTopLevels` 落地，U-3）；S6 40–60 min（含版本零变更核验与真往返） |

串行上限约 6.5 小时，并行后约 5 小时（S3 必须排在 S2 之后，不能与它同波）。

## 6. 风险（触发条件 → 动作）

| id | 触发条件 | 动作 |
|---|---|---|
| R1 | S2 发现 `ctx.fs` 实际不锁在 `$DSH_HOME`（绝对路径断言失败） | 停 S2，改走等价门面；无门面则记 `docs/known-issues/known-limits.md` 并降级为「B/C 只读不写」 |
| R2 | 某 dshHome 区域在真实 `$DSH_HOME` 下不存在 | 不视为失败；测试用夹具目录，不用本机真实目录 |
| R3 | `readEffectivePatchLines` 的返回形态不足以做文本扫描 | 改读两层 `cordis.patch.yml` 原文；仍不做 YAML 求值 |
| R4 | i18n 指纹测试因新增键的红 | 只许**追加**键；改既有键 value 视为破坏，退回 S4 |
| R5 | 两成员改到同一文件 | 停后者，改由前者带一次性补丁；记入 state.json |
| R6 | `npm test` 出现与本计划无关的既有失败 | 开工前记录基线，只对本计划引入的失败负责 |
| R7 | `$DSH_HOME` 不在 OS home 下（前缀 null） | 认领集只含 dshHome 首段；`extras` 不为 osHome 声明让位；专门用例锁死，不许猜前缀 |
| R8 | Windows 路径形态（大小写、8.3、`\\` vs `/`）让前缀比较失败 ⇒ 让位失效 ⇒ 双收复活 | 比较前 normalize（折 `/`、去尾斜杠、Windows 下小写）；失败时在 extras 报告打印实际 prefix |
| R9 | `pluginAssets` 与 `pluginData` 实例认领不一致 | 认领集从注册表全集算，两实例结果必须相同（用例断言） |
| R10 | `claimed` 混进 `cache`/`node_modules` 等结构性跳过项 ⇒ warning 噪音 | 先过 `isExtrasEligibleTopLevel` 与 `STRUCTURAL_SKIPS` 再做差 |
| R11 | 老用户既有 v1 包在新版读不了 | **不做版本判定**，读写路径一行不改 ⇒ 天然兼容（原区间方案随 D14 作废） |
| R12 | 双 root 同名区域在某处仍只按 rel 取门面（漏改一处） | S2 用例强制两 root 同名并存；code review 搜 `areaOfPath(` **与** `normalizeHomeRel(` 全部调用点 |
| R13 | 作用域包（`@scope/pkg`）被按首段切成 `@scope` ⇒ 预留根漏包 | §3.4 规定按包名整体 `exists` 判断；S2 加 `@scope/pkg` 夹具 |
| R14 | 有人误以为「抬 `dataVersion` 就能拦旧版」，把版本号改回去 | §3.8 写明三条证据（`exporter.ts:436-450` / `analyzer-integrity.ts:445` / `types.ts:362`）；D16 与不变量 8 明确零变更；S6 验收含「`src/` 内 `dataVersion: 2` 命中 0」 |
| R15 | 体检 `classifyPath` 被误改成吃 `extraRoots` ⇒ 未收的 `plugin-data/**` 被判 covered | 只许 `EXTRAS_EXCLUDED_TOP_LEVEL` 用 `allCoveredRoots`；S3 用例断言 `classifyPath('plugin-data/x')` 仍 `unknown` |
| R17 | 0.13 导入 0.14 包 ⇒ 第三方插件数据逐条判 `adapter.pluginDataPathNotAllowed`、不落盘、该分区不恢复（分区级后果，不是整包拒收） | 写进 `docs/known-issues/known-limits.md`；导出成功区加一行静态提示（D17）；`@$` 前缀不再宣称保护作用（§3.8）；R16 已并入本条（RT-72） |
| R18 | 条件式 `schemaVersion: 2` 未做 ⇒ 本批不设闸门；旧版行为以 R17 为准（实测：逐条判路径不允许、不落盘） | 作为独立计划（§3.8 末段），本批只记账（RT-72） |
| R19 | `listRecursive` 只截结果不截遍历 ⇒ 超大目录拖慢导出 | 预留根与 storages 都先 `exists` 探、清单仅做告警；遍历成本记进 `docs/known-issues/known-limits.md`（S5） |

## 7. 验收总表（SIGN-OFF 用）

| # | 判据 | 命令 | 预期 |
|---|---|---|---|
| AC-1 | A 接受 `$DSH_HOME` 内路径并换算 | `node --test src/core/plugin-data-registry.test.ts` | 全绿，含 `.dsh/bot → bot`、`.dshx/bot → null`、prefix=null、osHomeDir=undefined |
| AC-2 | B 的 unit + cache 区域注册 + 未认领告警 | `node --test src/core/plugin-data-registry.test.ts src/adapters/plugin-data.test.ts` | 全绿，含 `dsh-storages`、`adapter.storagesUncovered` 与 `adapter.storagesUnreadable`（RT-46） |
| AC-3 | C 派生按包名 + 三子目录 | 同上 | 全绿，含非法包名跳过 |
| AC-4 | 双 root I/O 互不牵连 | `node --test src/adapters/plugin-data.test.ts` | 全绿，含双向缺门面用例 |
| AC-4b | 双 root 同名区域身份唯一、导入各写各根 | 同上 | 全绿 |
| AC-5 | `extras` 让位 + 差集告警 | `node --test src/adapters/extras.test.ts` | 全绿，含让位/未注入/抛错/未认领四例 |
| AC-5b | 同分区重叠：内置优先且 cache 不 shadow | `node --test src/adapters/plugin-data.test.ts` | 全绿 |
| AC-5c | `extras` 无反向 import | `grep -c "from './plugin-data.ts'" src/adapters/extras.ts` | `0` |
| AC-6 | 凭据形状三例不进包 | `node --test src/adapters/plugin-data.test.ts` | 全绿，字节 0 + 报告可见 |
| AC-7 | 预留根候选 = 磁盘 ∩ 白名单（不遍历 node_modules） | `node --test src/adapters/plugin-data-packages.test.ts` | 全绿，含上限、白名单外、链接两分支（目标在界内 ⇒ 收 + `adapter.linksFollowed` 计数 + `adapter.pluginDataLinksFollowedDetail` 明细（截 5）；越界 ⇒ 不收 + `skippedLinks`；RT-29 / RT-35 / RT-41） |
| AC-7b | 树骨架 ⊆ 实际收集面 | `node --test src/adapters/plugins.test.ts` | 全绿 |
| AC-8 | 文案 zh+en 齐全、命名空间正确 | `node --test src/core/engine-locale.test.ts && node --test tests/i18n-hardcoded-guard.test.ts` | 全绿 / exit 0 |
| AC-9 | 类型与构建 | `npm run typecheck && npm run typecheck:tests && npm run build` | exit 0 |
| AC-10 | 全量测试 | `npm test` | 全绿（除 R6 基线） |
| AC-11 | 版本零变更 | `node --test src/schema/registry.test.ts && node --test src/adapters/file-collection.test.ts` | 全绿且**未修改既有断言**：`CURRENT_SCHEMA_VERSION===1`、`SECTION_DATA_VERSION===1`、19 个分区 `dataVersion===1`；真往返 export→validate 仍通过（RT-13） |
| AC-14 | ref 编解码对称、非法形状拒绝 | `node --test src/core/plugin-data-registry.test.ts && node --test src/adapters/plugin-data.test.ts` | 全绿 |
| AC-15 | cache 挖洞：嵌套 cache 挡在包外且导入判非法 | `node --test src/adapters/plugin-data.test.ts` | 全绿 |
| AC-16 | `extraRoots` 只进排除表；体检不得报 covered | `node --test src/schema/coverage-map.test.ts` | 全绿：`isExtrasEligibleTopLevel('plugin-data')===false`（**唯一有判别力的断言** —— 今天为 `true`）、`hasStaticRoots('pluginData')===false`、`classifyPath('plugin-data/x').bucket==='unknown'`（后两条今天已成立，属回归护栏而非落地证据，RT-86） |
| AC-17 | 未收的预留根目录可见（仅 warning 面） | `node --test src/adapters/plugin-data-packages.test.ts` | 全绿：白名单外目录 → `adapter.pluginDataReservedUnknownPackage`（count + names≤10）+ §3.7 让位清单；**不声称**路径级缺口清单（体检报告没有该面，RT-24） |
| AC-18 | 版本零变更（反断言，v25 收窄） | `grep -rn --include='*.ts' --exclude='*.test.ts' "dataVersion: 2\|minReadableDataVersion" src/ \| wc -l` **与** `grep -rn --include='*.ts' --exclude='*.test.ts' "schemaVersion: 2" src/schema src/core src/adapters src/migrations src/ui src/client \| wc -l` | 两条都输出 `0`（**生产面**一处都不许出现；**排除 `*.test.ts`** —— 既有同步测试种子含 `schemaVersion: 2`，今天实测 18 处全在测试里，不属于生产面）；计划文本里的历史叙述不计入（RT-83） |
| AC-18b | 已知限制可见 | `grep -n "pluginDataPathNotAllowed\|第三方插件数据" docs/known-issues/known-limits.md` | 命中 ≥1 行，写清「0.13 无法恢复第三方插件数据（逐条判路径不允许、不落盘）」；**不得**再出现「新建垃圾目录 / 不覆盖既有文件」（R17 / RT-61） |
| AC-19 | 跳过的目录在结果页可见 | `node --test src/core/import-gaps.test.ts src/ui/import-gaps-view.test.ts` | `target-unreadable` 出现且 `severity==='warning'`；`path === 'storages/schedule.json'`、`itemId` 非空、`kind==='skipped'`；缺 `ref` 的 Skip 不产缺口；parity 在新增 corpus 行上仍 deepEqual（RT-40 / RT-44 / RT-45） |
| AC-20 | 「读不到」不计成「未认领」 | `node --test src/adapters/plugin-data.test.ts src/adapters/extras.test.ts` | 只有不可读目录 → uncovered/unknown 不出现；两者并存 → 两条码都在、count 不互吞（RT-43） |
| AC-21a | 跨版本提示判定是纯函数（D17） | `node --test src/ui/export-flow.test.ts` | 新增 `shouldShowCrossVersionHint(report)`：含 `pluginData` → true、含 `pluginAssets` → true、都不含 → false（三条用例，RT-71；接线由 AC-21b 兜，RT-74） |
| AC-21b | 提示挂在只有导出分支才渲染的子组件里、且由那个纯函数决定（源码守卫，仓库无渲染测试设施） | `node --test src/client/common/report-view-cross-version.test.ts` | 读 `src/client/common/ReportView.tsx`：区间 = `[indexOf("function ExportSummary"), indexOf("function ExportDetails")]`（端点缺失即 fail；`:248`/`:251` 保证两者只在 `kind === 'export'` 内渲染）；区间内 `shouldShowCrossVersionHint(` **恰好 1 次**、带引号键 `'export.crossVersionHint'` **至少 1 次**；全文件带引号键次数 === 区间内次数；裸名 `shouldShowCrossVersionHint` 首次出现 < `indexOf("export type ReportViewKind")`（首个非 import 语句；文件 `:15-24` 已有跨行 import，故不得写成「同行含 import」）；两个 token 不得混用（RT-74 / RT-78 / RT-79 / RT-81） |
| AC-21c | 该键只许出现在三个文件里（字典 / 渲染点 / 守卫测试），不许硬编码到别处 | `test "$(grep -rn "'export.crossVersionHint'" src/ \| grep -v "src/ui/i18n.ts" \| grep -v "src/client/common/ReportView.tsx" \| grep -v "src/client/common/report-view-cross-version.test.ts" \| wc -l \| tr -d ' ')" = "0"` | 命令退出码 0（不用 `grep -c`；不依赖 `grep -v` 的退出码——零命中时它是 1，RT-80）；en 完整性由 `Record<keyof typeof zh, string>` + `npm run typecheck` 强制；engine / UiT 指纹文件零改动（RT-67 / RT-76 / RT-80）。**v24 修正**：v23 的行里写的是 `src/client/locales.ts` 与 `src/ui/export-flow.ts`，实际这个键只活在 `src/ui/i18n.ts`（zh+en 两张表）与 `ReportView.tsx` 的 `t()`（`t: UiT` 由调用方注入），`export-flow.ts` 只有一句注释、已改成不带引号的写法 |
| AC-12 | 版本四处一致 | `node scripts/check-doc-versions.mjs` | exit 0 |
| AC-13 | 契约与提案落盘 | `ls docs/contracts/plugin-data-reserved-root.md docs/proposals/ds-bot-data-dirs.md` | 两文件存在 |

## 8. 修订记录

| 版本 | 变更 |
|---|---|
| v31 | **dsh-ops 移除的复核**：全套 `npm test` → 6965 tests / 6961 pass / **0 fail** / 4 skipped / 249 s；`npm run build` PASS（`.tmp/buildtmp`）+ 构建后 bundle 守卫 1/1；双 `tsc` 干净；`plugin-data-registry` + `plugin-data` + `units` + `plugins` 四套 99/99。内置来源表 7 → 6 条（`dsh-storages` 是 DSH 自身，第三方只剩 5 条），`~/.fastctx` 不再出现在任何导出预览里 | 未做：5 家插件 issue（等用户说「全开」） |
| v30 | **dsh-ops 按 A 方案处理（用户裁决 m02271）**：`~/.fastctx/` 是已移除的 FastCtx 后台组件遗留态 —— README 只说「默认不删」，当前 dsh-ops 没有任何读写路径，收进备份只是搬运一份永不更新的旧数据。执行：① 删掉 `BUILTIN_PLUGIN_DATA_SOURCES` 里的 `dsh-ops` 来源（表头「未收录」清单补上它，写明依据与「重新启用再按实测加回」）；② `src/core/plugin-data-registry.test.ts` 的 legacy 集合去掉 `dsh-ops`、`.fastctx` 映射断言换成 `.mnemon`，并新增「dsh-ops 不得再出现在内置表」的守卫；③ `src/core/types.ts` 的 `osHomeDir` 注释举例换成仍在表内的目录；④ 证据表那一行改为「已移除」并写清判据；⑤ `CHANGELOG [Unreleased]` 新增「🗑️ 移除」组一条。验证：双 `tsc` 干净；`plugin-data-registry` + `plugin-data` + `units` + `plugins` 四套 99/99；全量 `npm test` 与 build 见 v31 复核行 | 未做：5 家插件 issue（等用户说「全开」） |
| v29 | **三处修正的复核与提交**：全量 `npm test` → 6965 tests / 6961 pass / **0 fail** / 4 skipped / 222 s（**必须用系统 `TEMP`**）；`npm run build` PASS（`TEMP=TMP=.tmp/buildtmp`）；构建后 `src/client/bundle-selfcontained.test.ts` 1/1；`tsc -p tsconfig.json` 与 `-p tsconfig.tests.json` 干净；`src/adapters/units.test.ts` 的「按插件看」期望补上 `.mnemon/skills`（v28 的连带更新），11/11 通过。**环境教训**：① `unset TEMP TMP` 会让 Node 临时目录创建异常、把全量测试挂死在半途（20 分钟零输出），而设置成 MSYS 形态 `/d/...` 又会让 `tests/cli/lock-recover-dir.test.ts:66` 与 `src/foreign/qoder.test.ts:128` 因路径形态不符失败 —— 三条命令都只按 AGENTS.md 口径（`npm test` 用系统 `TEMP`，build/install 用 `.tmp/buildtmp`），别自己改；② 构建与全量测试**不要并发**（会互相拖死）。状态账本 `…abc.state.json` → version 29 / findings 116（AMEND-TOKEN / AMEND-MNEMON-SKILLS / AMEND-AB-ASSETS / AMEND-VERIFY） | 未做：dsh-ops 的 A/B 待用户选择；5 家插件 issue 待用户说「全开」 |
| v28 | **收口后的三处修复（用户指令 m02082「按这 3 条修」）**：① **令牌形态拦截**：`src/utils/paths.ts` 的 `SENSITIVE_HOME_BASENAMES` 增 `/^(.*[._-])?tokens?\.(txt\|json\|ya?ml\|ini\|conf\|cfg)$/` 与 `/\.token$/` —— 覆盖 opencode2dsh 真机的 `~/.opencode2dsh/agent-token.txt`（源码 `lib/index.js:2081` 的 `tokenPath`），同时用「前缀必须落在分隔符」的写法避开 `tokenizer.json` 误伤；② **mnemon `skills` 收录**：`skills/ledger.json`（已安装技能 / 草稿 / 评审 / 版本轨迹，实读确认）作 `assets` 进包，`skills/market`（官方市场清单缓存）按 `excludeRel` 排除；③ **any-background 改判**：源码 `lib/index.js:318-345,551-555,1217` 证明该目录是 `theme-config.json` + 壁纸 + 视频（≤2GB）+ 字体 + `rotation/` 的用户资产 ⇒ `role` 由 `config` 改 `assets`，并给 `isExcludedRel` 加**单段通配**（`*` 不跨 `/`，无 `/` 的模式同时按 basename 比对）以排除 `*.upload.tmp` / `*.download.tmp`（上传下载中途可能半截且巨大）。测试：`paths.test.ts` 增 5 正 3 负、`plugin-data-registry.test.ts` 增通配与角色用例、`plugin-data.test.ts` 增「tmp 不入包 / ledger 入包 / 令牌不入包」端到端用例；文档：`docs/evidence/plugin-data-migration.md` 三行改 measured 并写源码行号、`CHANGELOG [Unreleased]` 增「变更 / 安全」两条 | 全量 `npm test` 与 `tsc` 结果见 v29 复核行；未做：dsh-ops 的 A/B 待用户选择 |
| v27 | **验证、对抗、签字（SIGN-OFF）**：① 全量 `npm test` → **6963 tests / 6959 pass / 0 fail / 4 skipped / 237.6 s**（新增用例：root-resolution 4、packages 4、plugin-data +2、registry +1、extras 逐条告警、storages 三条）；② `npm run build` **PASS**（`TEMP=TMP=.tmp/buildtmp`，13.8 s），构建后 `src/client/bundle-selfcontained.test.ts` 1/1；③ 双 typecheck 干净；④ 棘轮：`src/core/analyzer.ts` 1368 → 1402（AU-2 修复本体）按测试要求重新登记 CEILINGS 并从 DEMOTED 移出，`tests/file-size-ratchet.test.ts` 3/3；⑤ 对抗探针 4/4（`.tmp/adversarial.test.ts`，不进仓库）：伪造 plan 的 `@$/sessions/*` 与 `@$/../escape` 均拒写、本机已有不同内容判 Conflict 且不写、同长不同内容的旁路条目仍判 Conflict；⑥ 版本零变更复核同 v25。**残余（已在本文登记）**：`storagesRootOverridden` 未做（需解析 patch 层，单列后续票）—— 其余 storages 三条留痕已实现 | `npm test` / `npm run build` / 探针日志见本次会话 |
| v26 | **审计（audit-abc，104 用例）的 8 条 findings 全部落地**：
① **AU-2（blocker）**：带根 ref 的读写/快照/回滚不再落到系统 home —— 新增 `resolveFileTargetWithFs(ctx, adapter, ref)`（`src/core/backup.ts`，按 `sectionFileRoot` 决定是否解根：`@$/…` → `ctx.fs` + `$DSH_HOME/rel`，其余 → `fsForSection` + 原 `resolveFileTarget`），`engineSnapshotEntry` / `createSnapshot` 的 lazy blob / `src/core/rollback.ts` file 分支 / `src/core/analyzer.ts` 的 `fileTargetFor` 四处全改用它；新测试 `tests/core/plugin-data-root-resolution.test.ts` 4/4。
② **AU-1（high）**：`applyItem` 把旁路大条目表按根内相对路径重映射（`externalEntries` 原键带 `@$/`），并按根把基类用的 `osHomeDir` 指回 `$DSH_HOME`；回归用例写真临时文件、断言写入的是真实字节（21/21）。
③ **AU-3（blocker）**：`$DSH_HOME/plugin-data/<pkg>` 不再静默丢弃 —— `readProfileDependencies()` 读 profile 的 `dependencies` 作白名单，`reservedSources()` 逐包 `exists` 判存在后生成 C 的区域，`reservedWarnings()` 用 `listRecursiveDetailed` 报白名单外包（`pluginDataReservedUnknownPackage`，名字只列 10 个）与超限（`RESERVED_ROOT_MAX_ENTRIES=1000`）；新测试 `src/adapters/plugin-data-packages.test.ts` 4/4（含 `@scope/pkg` 整名判定、预留根内 `token.json`/`id_rsa` 剔除）。
④ **AU-4（high）**：`claimedDshHomeTopLevels(sources, prefix)` 支持把 osHome 区域经 `dshHomeRelOfOsHomeRel()` 换算进 dshHome 命名空间；extras 的认领集改为 `readonly string[] | (ctx) => readonly string[]`，组合根按本机 `dshHomePrefixInOsHome()` 现算 ⇒ `$DSH_HOME=~/.dsh` 时不再与 pluginData 双收；registry 测试 16/16。
⑤ **AU-5（medium）**：让位告警逐条化 —— 认领者本次参与导出 → `extrasYieldedUnclaimed`（`{path,section}`），未参与 → `extrasClaimedUnavailable`（「这块数据这次谁都没导」），最多 10 条，聚合行保留；extras 25/25。
⑥ **AU-6（medium）**：storages 顶层枚举补三条留痕 —— 未认领条目 `storagesUncovered`（只列名字、计数精确）、`*.lock` → `storagesSkipped`、读不出的目录 → `dirsUnreadable`；`listRecursiveDetailed` 缺失时静默返回（不猜、不假装空）；新增 zh/en 两条文案与 `STORAGES_LISTING_MAX_ENTRIES=500` 截断提示。**残余**：`storagesRootOverridden`（patch 文本里 `storage-json` 改 root）本批未做，需解析 patch 层，单列后续票。
⑦ **AU-7（low）**：`known-limits.md` §24 的拒绝点行号按源码复核改为 7 处实号（`:429` / `:532` / `:538` / `:549` / `:636` / `:640` / `:654`）。
⑧ **AU-8（low）**：`applyItem` 的白名单补上与 `analyzeImport` 同口径的 `dshHome && isReservedInternalRel(...)` 纵深防御。
验证：受影响五套 69/69（后扩到 70）→ 全量见下一条 | 读 `src/core/backup.ts` / `rollback.ts` / `analyzer.ts` / `plugin-data.ts` / `extras.ts` 全文与审计报告 |
| v25 | **S6 集成验收完成 + 三条回写**：① `target-unreadable` 端到端接通 —— 目标目录读不出时产出的 `kind:'Skip'` 补 `target:{adapter,ref}`（Skip 永不写，`planItemWritesTarget` 对 Skip 恒 false），缺口清单才有 `path/itemId` 可指；`src/adapters/plugin-data.test.ts` 的「目标存在但读不出」用例扩成三条断言（kind / `target.ref` / `buildImportGaps` 出 `code:'target-unreadable'`）；② 版本零变更核验通过：`package.json` 与 `package-lock.json` 均 `0.13.0` = HEAD，`src/` 内 `dataVersion: 2` / `schemaVersion: 2` 零命中；③ 全量验证：`npm test` **6952 tests / 6948 pass / 0 fail / 4 skipped / 242 s**、`npm run build` **PASS**（`TEMP=TMP=.tmp/buildtmp`；exec-s4 报的 `mkdir …\\Projects: Access is denied` 是系统 Temp 的 ACL，改本地临时目录即过）、构建后 `src/client/bundle-selfcontained.test.ts` 1/1、`tests/conformance/ssr-export.test.ts` 517 断言、`npx tsc -p tsconfig.tests.json --noEmit` 干净。**S6-D（v25 自查）**：AC-18 原命令会命中 `src/sync/sync-config.ts` 与 `src/routes/route-support.ts` 里**同步通道自己**的 `schemaVersion: 2`（17 处，与本包结构无关、预置已久）⇒ 原写法恒红、不可满足；收窄为「`dataVersion:2`/`minReadableDataVersion` 全仓生产面 0」+「`schemaVersion: 2` 只在 `schema/core/adapters/migrations/ui/client` 六个包结构域内 0」，实测两条均 0 |
| v1 | 首版：A 拒收 `$DSH_HOME`（D2）、extras 不动 |
| v2 | 用户否决 D2：A 接受 `$DSH_HOME` 内路径，新增 §3.7 extras 让位（D9/D10/D11、§3.7） |
| v3 | 吸收红队第一轮 12 条 findings |
| v4 | 吸收红队第二轮 6 条 findings（RT-13/14/15/16/17/19）；C 的枚举改走数据侧、身份补解码、cache 变挖洞、dataVersion 单源 |
| v5 | 吸收红队第三轮（上限轮）2 条 high + 6 条 inventory；体检口径退回 roots-only、版本闸门落到 `versions.ts`、cache 洞带 root、`exists` 语义补写侧授权、未知包段感知 |
| v24 | **S6 集成验收的两处回写**：① `decide()` 取代「逐条 delegate 基类 `analyzeImport`」—— 基类把包内 `relativePath` 当本机根内相对路径喂给 `ctx.target.fs`，而本分区身份带根（dshHome 以 `@$/` 为前缀），于是**所有条目都被判 Create**、目标机既有文件不再判冲突（E2E 3 实测）；改为按 (root, rel) 自己换门面判定，其余语义与基类逐条对齐，`tests/e2e/plugin-data-migration.test.ts` 5/5 绿。② ds-bot 区域 `envOverrides` 收窄为 `['DS_BOT_HOME']` —— 该区域的根就是 `$DSH_HOME`，列上 `DSH_HOME` 会让「设了 DSH_HOME 的机器」（真机几乎都有）恒判覆盖并跳过（exec-s5 真机复现），补 19/19 的回归测试 | 读 `src/adapters/file-collection.ts:1265-1310`（基类读盘走 `ctx.target.fs`）、`src/adapters/plugin-data.ts:451`；跑 E2E、plugin-data/registry/extras/ssr 四套 |
| v23 | **S1a 落地回写**（执行成员 `exec-s1a`，2 文件 +723/−33）：① 三处签名以实装为准回写 —— `dshHomeRelOfOsHomeRel(prefix, rel)`、`resolveDeclaredOverlaps` 返回 `{kept, dropped, shadowed}`、`cacheHolesOf(sources)`；② 新增 `@$` **保留前缀**规则（`splitRootRef` 只认 `@$/`；声明层 `path` 以 `@$` 开头 → `dropped[].reason='reserved-prefix'`），堵掉 osHome 声明与 dshHome 身份撞车；③ 验证：`node --test src/core/plugin-data-registry.test.ts` 15/15 绿、`npm run typecheck` 仅剩预期的 `plugin-data.test.ts(293) TS2741`、两文件 ZWSP=0 | 读 `src/core/plugin-data-registry.ts:1-682`、`plugin-data-registry.test.ts:1-384` |
| v22 | 红队第 16 轮（上限轮全量复核：2 high + 2 medium + 2 low，全接受）：**RT-82** §3.6 第 8 条正文在 v17 编辑中丢失、编号 7→9（只剩一句注脚），而 D16 / §3.8 / U-2 / AC-11 / AC-18 全引用「不变量 8」 ⇒ 补回完整条文 + 加「§3.6.N = 第 N 条」的口径行；**RT-83** AC-18 的 grep 会命中 `src/**/*.test.ts` 里既有的 `schemaVersion: 2`（实测 18 处，`src/index.sync.test.ts` 10 处、`src/sync/*.test.ts` 5 处等）⇒ 无论落地前后恒红，命令加 `--include=*.ts --exclude=*.test.ts`；**RT-84** U-2 行仍写「blocker｜待用户裁决」与账本 0 open 冲突 ⇒ 改成「已裁决 A（v14）→ v15 起被 D16 取代（作废）」并删掉 A/B 选项；**RT-85** RT-13/RT-21 落点仍指向作废的 D12 与 v16 后不存在的 `isAcceptedSectionDataVersion` ⇒ 改指 D16 + AC-18 + R17；**RT-86** AC-16 三条断言里两条今天已成立 ⇒ 加注「唯一有判别力的是 `isExtrasEligibleTopLevel===false`」；**RT-87** §5 用 `§3.6.N` 交叉引用但 §3.6 无 3.6.x 标题 ⇒ 加口径行 | 实测：`grep -c "schemaVersion: 2"` 命中 18 全在 `*.test.ts`；`isExtrasEligibleTopLevel('plugin-data')=true`；`hasStaticRoots('pluginData')=false`；`classifyPath('plugin-data/x')` 的 bucket=`unknown`；`sed -n 184,204p` 确认第 8 条正文缺失但编号 9…14 未错位 |
| v21 | 红队第 15 轮（2 high + 1 medium + 1 low，全接受）：**RT-78** `to = indexOf("kind === 'import'")` 在真实文件里先命中 `:234`（布尔表达式，非 JSX 分支）⇒ `slice(from,to)` 恒为空串、AC 必红；改走 (b) 方案 —— 提示写进只有导出分支才渲染的 `ExportSummary`（`:51`，在 `:248` 被调用），区间端点改用 `function ExportSummary` / `function ExportDetails`（端点语义固定、不受分支写法影响）并加 `to > from` 断言；**RT-79** 「全文件 `crossVersionHint` 次数 === 区间内次数」被 import 行里的函数名污染（`shouldShowCrossVersionHint` 含该子串，必然多 1）⇒ 拆两个 token：键用带引号的 `'export.crossVersionHint'` 走 union 断言，函数用调用形状 `shouldShowCrossVersionHint(` 计数；**RT-80** AC-21c 的负向 grep 会命中守卫测试文件自身、且零命中时最后一个 `grep -v` 退出码 1 ⇒ 排除表补 `report-view-cross-version.test.ts`、改用带引号键、外面套 `test "$(… | wc -l | tr -d ' ')" = "0"`；**RT-81** 「最早出现位于 import 区」在 `:15-24` 的跨行 import 下会误判 ⇒ 改索引比较锚 `indexOf("export type ReportViewKind")`（`:29`，首个非 import 语句） | 读 ReportView.tsx:51,76,234,246,248,251,262,14-24,29；实测 `grep -c` —— `kind === 'export'`=1、`kind === 'import'`=2；**v20 的 `to = indexOf("kind === 'import'")` 方案作废** |
| v20 | 红队第 14 轮（2 medium + 2 low，全接受）：**RT-74** AC-21a 与 AC-21b 之间原先没有接线断言 —— 纯函数可以写成死代码而两条 AC 各自绿，故 AC-21b 改成「区间内同时出现函数调用与提示串 + 全文件出现次数等于区间内次数 + 函数名最早出现在 import 区」三合一；**RT-75** 原「`:246` 之后」只有下界，挪到 import 分支尾部仍能过，改为 `slice(from, to)` 显式区间（`from<0` 即 fail、`to<0` 取长度）；**RT-76** AC-21c 的 `grep -c ≥2` 是近同义反复（en 由 `Record<keyof typeof zh, string>` 强制）且数行不数键，改成负向断言「除 locales / ReportView / export-flow 外零命中」；**RT-77** §5 映射表 `:500` 的悬空 `R16` 改 `R17` | 读 ReportView.tsx:246/248/251 / locales.ts:26,44 / export-flow.test.ts:6,10,65 / package.json scripts.test / tsconfig.tests.json include；核实 `needsMigration` 恒 false（`src/schema/versions.ts:44-45`、`CURRENT_SCHEMA_VERSION` 与 `MIN_SUPPORTED_SCHEMA_VERSION` 都是 `1 as const`）、生产侧唯一调用点在 `src/core/analyzer.ts:301` 的守卫块内、`tests/conformance/roundtrip.test.ts:797` 是唯一真正驱动 1→2 的地方 |
| v19 | 红队第 13 轮（1 high + 1 medium + 2 low，全接受）：**RT-70 修掉我自己写错的前提** —— 1→2 迁移步骤**已存在**（`src/migrations/v1-to-v2.ts:9-12` 占位、`index.ts:27` 已注册），真实后果是「运行期认为 v2、包里写着 1」，落地须同 commit 改写 `tests/conformance/roundtrip.test.ts:806`；删掉无据的 `migrations.noPath` 失败路径；**RT-71 AC-21 拆成三层可执行**（纯函数 + 源码守卫 + 字典 grep，仓库无渲染测试设施）；**RT-72** R16 并入 R17、R18 去掉「不可控」自相矛盾；**RT-73** 「零命中」改成「零调用、门面实现在 `src/index.ts:1441-1520`」并补第四条入口 `restore.ts` | 读 v1-to-v2.ts:9-12 / migrations/index.ts:10,26,27 / roundtrip.test.ts:185,246,249,806 / ReportView.tsx:233-248 / locales.ts:26,44 / restore.ts:286,523 / zip.ts:1268-1288 |
| v18 | 红队第 12 轮（1 high + 2 medium + 1 low，全接受）：**RT-66 D17 触发条件不可得** —— `ExportReport` 只有分区名与计数（`src/core/types.ts:1487-1500`），选 (b) 降级为「`included` 含 `pluginData` / `pluginAssets`」；**RT-67 键改 client 命名空间** `export.crossVersionHint`（渲染点走 `t()`，UiT 前缀会看不见）；**RT-68** 迁移步骤必须把 `schemaVersion` 改写成 2 + 补「`MIN_SUPPORTED_SCHEMA_VERSION` 保持 1」的决策；**RT-69** 补第二重保障（`backup.ts:58-64` / `:317-322`）与「只有导入通道不落盘」的口径边界 | 读 ExportView.tsx:607-616 / types.ts:1487-1500 / manifest.ts:159-161 / versions.ts:40-45 / backup.ts:58-64,317-322 / sync-engine.ts:1990,2149 |
| v17 | 红队第 11 轮（2 high + 2 medium + 2 low，全接受）：**RT-61 代价记账改成事实** —— 0.13 的 pluginData 导入有写入白名单，未命中逐条判 `adapter.pluginDataPathNotAllowed`（Error、不落盘、不计入 `anyFailed`）⇒ 风险比原写法小，R17/R16/AC-18b 同步重写、R18 前提作废；RT-62 清掉三处 `dataVersion 2` 残留；RT-63 给条件式 `schemaVersion: 2` 补三条硬前提；RT-64 文件头改 v17 / 11-16；RT-65 重复编号 R17→R19；新增 D17 + AC-21；Q1 措辞收窄为「因版本硬拒」 | 读 plugin-data.ts:340-396 / analyzer.ts:955-970 / migrations/index.ts:55-65 / versions.ts:18-45 |
| v16 | D14 作废收尾：D12 一并作废（它与 D16 冲突）、R14 改为「防误改回」、AC-18 改成只扫 `src/` 的反断言（原写法会把自己文档里的叙述算成命中）、U-2 裁决行标注作废、契约待改点补 `:573` | 自查 5 处残留引用 |
| v15 | 红队第 10 轮（2 blocker + 2 high + 3 medium + 1 low，8 条全接受）：**D14 作废** —— 文件类分区的 `version` 不在包内、`FilesSection.version` 是字面量 `1`，跨版本闸门对 A/B 触碰的分区无效；新增 **D16 版本零变更** + §3.8 整段重写 + R17/R18 + AC-11/AC-18/AC-18b 重写 + S6 作用域收窄到「文档 + 版本号行」 | 读 types.ts:362 / exporter.ts:436-450 / analyzer-integrity.ts:440-480 / analyzer.ts:285-295 |
| v14 | 落地前自查：`registry.test.ts:180-183` 的『全部 === SECTION_DATA_VERSION』循环会被 dataVersion=2 打破；`sectionDataVersionIssue` 的 `{expected}` 无法表达区间 ⇒ §3.8 定文案规则、S6 明写改循环、AC-18 加文案断言 | 读 registry.test.ts:170-195 |
| v13 | 第 10 轮自检（子代理崩溃后自取证）：闸门入参改 `unknown` + `Number.isInteger` 守卫；§3.8 补类型归属 / 单码语义 / fail-closed / 写读分职四条；S6 作用域去掉 `types.ts`；AC-18 补五个边界断言；把「待裁决」段替换为自检表 | 全仓 grep + 读 versions.ts 全文 |
| v12 | 用户裁决 **U-2 = A**、并把红队上限提到 **16**（m00825）：新增 D14（可接受集合 `minReadableDataVersion`）与 D15（上限 16、第 16 轮全量）、§3.8 闸门代码与四入口、不变量 8/10 改区间读入、R11/R14、AC-11/AC-18、S6 作用域同步 |
| v11 | 收口红队第九轮（全量）：U-1 `unreadableDirs` 两套说法归一到「各面自有码」、U-3 S3 移出 W2 且 `plugins.test.ts` 进 S2 作用域、U-4 三条 AC 的命令/文件归位、U-5①③④⑤ 五项自相矛盾、U-6 账本口径与 NOT VERIFIED 标注；**U-2（dataVersion 兼容模型）待用户裁决，未动** |
| v10 | 吸收红队第八轮 4 medium（RT-44…RT-47）：缺口字段按 `ImportGap` 既有形状映射（不扩接口）、parity 靠 corpus 加行、顶层枚举面独立新码 `adapter.storagesUnreadable`、S2 的缺口断言移进 S4 并补「同 wave 互不依赖」规则 |
| v9 | 吸收红队第七轮 1 high + 2 medium + 1 low（RT-40…RT-43）：Skip 补缺口码与两条硬约束（severity 必须 warning、必须带 target.ref）、明细码统一为 `{type,count,detail}` 截 5、`unreadableDirs` 改三分法（读不到 ≠ 未认领）、不变量 13/14 换序并互引 |
| v8 | 吸收红队第六轮 1 high + 4 medium + 1 low（RT-34…RT-39）：跳过判定归计划期（新增不变量 14）、`applyItem` 禁 `catch→ok:true`、`linksFollowed` 只报计数并新开明细码、`unreadableDirs` 双出口归属规则、三处「不跟随」全部改写（含 S5 契约句）、detailed 缺失或抛错同码 |
| v7 | 吸收红队第五轮 3 high + 3 medium + 1 low（RT-27…RT-33）：导入决策表三格、analyzeImport 不抛不变量、链接语义按真实行为（推翻「不跟随」错误前提）、AC-18b 改源码守卫、枚举走 `listRecursiveDetailed`、截断与清单并列、landing 双 root |
| v6 | 吸收红队第四轮 1 blocker + 2 high + 2 inventory（RT-22/23/24/25/26）：`listedAreas` 降级为纯导出侧（导入零新增状态）、体检改判 `unknown`、体检无路径级缺口面（AC-17 只留 warning）、静态让位进清单、最后一轮固定全量重扫 |

| finding | 严重度 | 处置 | 落点 |
|---|---|---|---|
| RT-1 双 root 共用 rel 命名空间 → id/ref 撞车、读写错根 | blocker | 接受 | D5、§3.1 身份含 root、§3.6.6、S2 两组用例、R12 |
| RT-2 `homeFs` 缺失即整分区空 ⇒ 不变量 4 不可达 | blocker | 接受 | §3.1 门面分派表、§3.6.4、S2 双向用例 |
| RT-3 声明解析整条 null + S4 仍列已作废码 | high | 接受 | §3.2 `parseDeclaredAreas`（逐区域）+ 冻结包装、`adapter.pluginDataDeclaredAreaSkipped`、S4 删旧码 |
| RT-4 `scanDeclaredDataSources` 无目录遍历，改它会打断 plugins | high | 接受 | D4、新增 `plugin-data-packages.ts` + 单测进 S2 作用域、AC-7 |
| RT-5 重叠消解只比路径不比 role ⇒ 内置 cache 挤掉声明 config | high | 接受 | D2a、§3.2 `resolveDeclaredOverlaps` 只认可收集角色、S1a 用例、AC-5b |
| RT-6 pluginData 只过 5 个 basename，私钥/令牌会明文进包 | high | 接受 | §3.4 双过滤（`isSensitiveHomeRel` + `isSensitiveFileName`）、§3.6.3、AC-6 |
| RT-7 新码属 engine 字典，S4 作用域没含 `messages.ts` | high | 接受 | S4 作用域加两处 messages、码名统一 `adapter.*`、AC-8 |
| RT-8 让位 + `excludeRel` 叠加 ⇒ 谁也不收且无码 | medium | 接受 | D9 差集、`adapter.extrasYieldedUnclaimed`、§3.5 三态说明 |
| RT-9 `COVERAGE_ROOTS` 是联合类型，塞 `roots` 类型错 | medium | 接受 | D6 改 `extraRoots?`、S3 加 typecheck、AC-9 |
| RT-10 `storages/*.bak` 等无人认领字节导不出 | medium | 接受（本批只报不収） | D3、§3.3 `adapter.storagesUncovered`、§3.6.7 |
| RT-11 新 ref 仍标 v1 ⇒ 0.13 照收并可能写错根 | medium | 接受（D12 已于 v15 作废，改由 D16 版本零变更 + RT-61 事实口径） | S6 用例、AC-11、R17 |
| RT-12 `osHomeDir?: string` 与签名不一致 | low | 接受 | §3.2 签名 `string \| undefined`、S1a 用例 |

第二轮（v4）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-13 `file-collection.ts` 硬编码 `version: 1` ⇒ 新版自拒自产包 | blocker | 接受 | **D16 版本零变更（接受不修）** + §3.6 第 8/10 条 + AC-18 + R17（代价：0.13 不恢复第三方插件数据）（RT-85） |
| RT-14 无 `readdir`、`listRecursive` 不跟链接 ⇒ `node_modules` 枚举必然漏包 | blocker | 接受（改法强于建议） | D4：候选改由 `listRecursive('plugin-data')` 首段 ∩ profile `dependencies` 白名单，不做 node_modules 遍历；§3.3 storages 清单同走 `listRecursive` + 上限；AC-7 |
| RT-15 `@$/` 只定义编码、没定义解码 ⇒ 导入匹配不到区域或写错根 | high | 接受 | §3.1 `splitRootRef` + 四处必经、§3.6.9、S2 非法形状用例、R12 搜索面扩到 `normalizeHomeRel(` |
| RT-16 `extraRoots` 无消费者（`staticRootsOf` 对 dynamic 恒 []） | high | 接受 | D6 改 `allCoveredRoots` + 三个消费者 + landing 文案、§3.6.11、AC-16 |
| RT-19 嵌套 cache 区域不生效 ⇒ `chat-index.sqlite` 反被 `bot` 收走 | high | 接受 | §3.1 `cacheHolesOf`/`isUnderCacheHole` 普适挖洞、§3.5 改措辞、AC-15 |
| RT-17 `plugins` 树骨架与收集面分叉（冻结的整条 null 解析） | medium | 接受 | D4b `scanDeclaredDataSourcesPartial` + `plugins.ts` 进 S2 作用域 + AC-7b |

第三轮（v5，上限轮，verdict 仍 block，**零 blocker**）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-20 `extraRoots` 进 `staticRootsOf` ⇒ 体检把未收的 `plugin-data/**` 判 covered | high | 接受 | D6、§3.6.11-12、S3 用例、AC-16/AC-17、R15 |
| RT-21 版本闸门真身是 `versions.ts`，只改 `json-section` 会与 `parseSectionJson` 矛盾 | high | 接受 | **D16（不改闸门）** + AC-18 + R17（RT-85） |
| I-1 `cacheHolesOf` root-blind | medium | 接受 | §3.1 签名改 `{root, rel}[]` |
| I-2 `collectSharedCarrierRoots` 只认 `roots` | medium | D6 后 pluginData 保持 dynamic，半吊子消失；`coverage-map.ts:61` 注释由 S3 更正 |
| I-3 `listRecursive` 无流式上限（只截结果不截遍历） | medium | 接受，记已知限制 | R19 |
| I-4 `exists` 对非 ENOENT 返 true ⇒ 可写进从没读通的目录 | medium | 接受 | §3.4 `listedAreas` 写侧授权、§3.6.2 |
| I-5 未知包取前两段只对 scoped 成立 | low | 接受 | §3.4 段感知取法 + unscoped 用例 |
| I-6 `coverage-map.ts:61` 注释过期 | low | 接受 | S3 作用域连带更正 |

红队曾按 3/3 上限收口；**用户 m00695 把上限提到 9 并点名复审 v5**（重点：RT-20/RT-21 的改法、`listedAreas` 写侧授权）⇒ 第 4 轮进行中，v5 冻结待审。

第四轮（v6，用户把上限提到 9 后的第一轮，verdict 仍 block）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-22 `listedAreas` 是导出期状态却被当作导入写白名单 ⇒ 跨机恢复空写 / 或与不变量 2 冲突 | blocker | 接受（按它给的最小语义） | §3.4 四段式：导出侧只做 `readErrors`、导入零新增状态、读不出记 `skipped`、只用导入期事实；§3.6.2 补「不得依赖导出期状态」；S2 加跨机导入用例 |
| RT-23 `classifyPath('plugin-data/x')` 只会是 `unknown`（`dynamic` 仅 `profiles` 一支） | high | 接受 | AC-16 改判 `unknown`；不变量 11 改「`unknown` 与 `dynamic` 都不得是 covered」，禁止特判 |
| RT-24 体检报告没有路径级缺口清单（`buckets` 全是数字、0 处 gaps） | high | 接受（选①，不新造报告面） | AC-17 只断言 warning（count/names）+ 让位清单；明文写「不声称路径级清单」 |
| RT-25 静态表让位不产生 `extrasYielded` 名字 | medium | 接受 | §3.7 新增：静态让位必须带 `section:'pluginData'` 与实际未收目录名 |
| RT-26 D13 的「只审上轮窟窿」可能让交互型问题逃过 SIGN-OFF | low | 接受 | D13 追加「最后一轮固定全量重扫 + findings 落地复核，否则不得签字」 |

C 项证伪失败（RT-21 落地可行）：`src/schema/versions.ts:14-16` 已值导入 `SECTION_REGISTRY`、`section-registry.ts:68` 只 `import type` ⇒ 无环、不碰零依赖铁律；除 `json-section.ts:63-64` 外无第二处 payload version 比较。据此新增 AC-18b 源码守卫。

第五轮（v7，verdict 仍 block，零 blocker）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-27 ③④ 同一决定写两遍，且 ④ 的历史主语会把 C 的首次恢复判成「不写」 | high | 接受 | §3.4 三格决策表（exists=false ⇒ 允许创建并写入）；§3.6.2 引用同一张表；S2 加三格用例 |
| RT-28 未立「analyzeImport 永不抛」不变量 ⇒ 抛错时 analyzer.ts:388-401 丢掉该分区全部计划项，界面显示「没有要导入的东西」 | high | 接受 | §3.6.13 新不变量 + S2 注入必抛用例；并写明「目录读不出不会让 plan 失败、抛错会」 |
| RT-29 计划把「listRecursive 不跟随链接」当三条决策的共同前提，实测宿主跟随（src/index.ts:1529-1539 → recursive-walk.ts:121-126） | high | 接受（前提被推翻） | D4 换真实理由（.pnpm 重复遍历与成本）；§3.4 契约改边界语义（界内收 + linksFollowed、越界不收 + skippedLinks）；AC-7 改两分支 |
| RT-30 AC-18b 的 grep "version !=" src 实测 45 命中 | medium | 接受 | 改成源码守卫测试（stripComments + 窄扫 + 窄正则），并把实测数字写进 AC |
| RT-31 listRecursive 丢弃 unreadableDirs ⇒ 读不出的子目录无痕，「清单完整」是假象 | medium | 接受 | 两处枚举改 listRecursiveDetailed；unreadableDirs 并入同一份清单；detailed 缺失 → pluginDataListingUnavailable |
| RT-32 截断语义两处不一致（storages 用 truncated 替换清单） | medium | 接受 | 统一「count 精确、names 截 10、truncated 与 unknown 并列」 |
| RT-33 COVERAGE_LANDING.pluginData 只说 OS home，C 的 dshHome 区域落点说错 | low | 接受 | S3 明写改双 root 描述，不许留给执行者裁量 |

核查结论（它证伪失败、无新窟窿）：pluginAssets 今天已是 unknown，不变量 11 新措辞不改变它；COVERAGE_LANDING 无渲染点所以 RT-33 最高只到 low。

第六轮（v8，verdict 仍 block，零 blocker）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-34 三格表写「skipped」但没写判定在计划期；若在 applyItem 里表达，`failed` 会触发 `rollbackOnError` 把整次导入逆序补偿 | high | 接受 | §3.4 第三格改「计划期 kind:Skip」+ 不变量 14 + S2 断言（kind/applyItem 计数 0/另一项仍写/未回滚） |
| RT-35 `adapter.linksFollowed` 只有 {type}/{count} 且指纹冻结在 engine-locale.test.ts:552，「带目标」做不到 | medium | 接受（选 ②） | 计数沿用旧码；明细新码 `adapter.pluginDataLinksFollowedNames`（S4 追加入字典）；§3.4 与 AC-7 同步 |
| RT-36 区域收集面已有 `adapter.dirsUnreadable`，v7 又要求并入 count ⇒ 同一批目录两条码两个数字 | medium | 接受 | §3.3 新增归属规则（区域面 → dirsUnreadable；枚举面 → count/names；两码并列、count 互不含）；S2/S3 同款用例 |
| RT-37 不变量 13 只说「不抛」没说失败编码 ⇒ 最省事实现是 catch→ok:true 静默成功 | medium | 接受 | 不变量 13 补「只能 {ok:false,message} / {warning:true}，禁 catch→ok:true」；S2 加「写抛错 → failed、无静默成功」 |
| RT-38 RT-29 只改了两处，`:47`/`:147`/`:264` 仍写「不跟随」，其中 `:264` 是 S5 要交付进 docs/contracts 的契约句 | medium | 接受 | 三处改写；改完 `grep 不跟随` 只允许剩 §3.4 的元叙述那一句 |
| RT-39 `listRecursiveDetailed` 只写「缺失」，没写「存在但抛错」 | low | 接受 | 改「缺失或抛错」同码；S2 覆盖两态 |

核查结论（本轮它逐条回答了队长点的四件事）：三格表与真实控制流的接缝在 `analyzer.ts:967`/`:971`/`:1004`/`:1111-1112`（漏的不是「写失败没兜底」而是「错载体拖回滚」）；`linksFollowed`/`skippedLinks` **有**真实渲染落点（`src/client/common/ReportView.tsx:138-141`/`:278-282`）不是死码；四个新码与 `adapter.pluginData*` 同构、两根不互吞；上轮三条「证伪失败」本轮用 `--experimental-strip-types` 实跑确认（`classifyPath`/`hasStaticRoots`/`COVERAGE_LANDING` 无消费者/`section-registry.ts:68` 仅 import type 无环）。

自查教训：RT-29 那次改完没 grep 旧措辞（「不跟随」还剩三处），本轮起**每次语义反转必须 grep 旧词全仓收尾**，并把结果贴进修订记录。

第七轮（v9，verdict 仍 block，零 blocker）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-40 `Skip` 不进缺口清单（import-gaps 只把 Skip 当排除）⇒ 目录没写、页面仍宣布「全部完成」 | high | 接受 | 新增缺口码 `target-unreadable`（severity 必须 warning、必须带 `target.ref`）；S4 写作用域扩到 `import-gaps.ts`/`import-gaps-view.ts`/测试；S2 加「Skip 必须产缺口、缺 ref 不产」；AC-19 |
| RT-41 明细码 `{count,names}` 截 10 与既有 `{type,count,detail}` 截 5 三形态两阈值 | medium | 接受（选 ①） | 改 `adapter.pluginDataLinksFollowedDetail`，复用 `MAX_PATHS_PER_REASON`(=5) 与 `(+ N)` 拼法；S4 清单与契约句同步 |
| RT-43 把「读不出」并进「未认领」是无证据断言 ⇒ 三分法 | medium | 接受 | §3.3 改三分法：读到的才算条目、读不出只走 `dirsUnreadable`、count 注明「只数读到的」；S2/S3 各两条用例；AC-20 |
| RT-42 不变量 13/14 顺序倒置且不互引 ⇒ 照 13 写会绕开 14 | low | 接受 | 换序为 13→14；13 补「`applyItem` 层没有 skipped 状态（只映射 ok/warning/failed）」并指向 14 |

它本轮确认的事实（对执行者有用）：`PlanItemKind` 字面量含 `Skip`（`src/core/types.ts:777-779`），且 adapter 的 `analyzeImport` 直接返回该 kind（`:888`/`:1624`），仓库已有 10 处 adapter 直接产出 Skip 的先例；`src/core/backup.ts:58-62` 证明 Skip/Warning/MissingDependency/Error 一律不进 `applyItem`；`report.warnings` 无去重（`link-report.ts:54-84` 顺序 push）。

第八轮（v10，verdict 仍 block，零 blocker）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| RT-44 `ImportGap` 没有 `target` 字段 ⇒ 按 v9 写会 typecheck 红或擅自扩接口 | medium | 接受 | §3.4 改字段映射（kind/code/severity/path/itemId/sectionId，明写不扩接口）；AC-19 断言改 `path==='storages/schedule.json'` |
| RT-45 parity 是共享 corpus 的 deepEqual，corpus 里没有 pluginData 变体 ⇒ 两侧都漏映射也全绿 | medium | 接受 | S4 验收改为往 `import-gaps-view.test.ts:33-66` 的 corpus 加两行 + 沿用 `:75-79` 归属表；AC-19 跑两侧测试 |
| RT-46 `{type}` 是 `sectionMeta(section).displayName`，同一分区两面同值，「取分区名区分面」不可实现 | medium | 接受 | 区域面沿用 `dirsUnreadable`；顶层枚举面新码 `adapter.storagesUnreadable`（文案自带面别）；S4 清单、AC-2 同步 |
| RT-47 S2 的缺口断言依赖 S4 产物却与 S4 同 wave 并行 | medium | 接受 | 两条 Skip 断言整条移进 S4 验收；§4 头补「同一 wave 内成员互不依赖」 |

它本轮确认：`severity` 取值域 `'info'|warning|error'` 且 `skipped` 桶已有 `unreadable-symlinks`(warning) 先例；`ReportView` **不做**参数替换，参数替换在 `src/core/engine-locale.ts` 的 `interpolate`（`/{(\w+)}/g` 无固定键白名单，漏键渲染字面键名，RT-41 成立）；v9 无措辞残留，唯一不一致是 RT-47 的依赖倒挂。

第九轮（v11，全量复核，verdict 仍 block，零 blocker）：

| finding | severity | 处置 | 落点 |
|---|---|---|---|
| U-1 §3.4 仍写「`unreadableDirs` 并入同一份清单」，与 §3.3 的「绝不并入计数」冲突 | blocker | 接受（已修） | §3.4 改为只走 `adapter.storagesUnreadable`；S3 补「只有不可读目录」用例 |
| U-2 「新版同时接受 1 与 2」在精确等值闸门下不可成立 | blocker | **已裁决 A（v14）→ v15 起被 D16 取代（作废）**；现口径 = 版本零变更，不再有可接受集合 | 不变量 8/10（现状：全保持 1）、AC-11/AC-18、R17（RT-84） |
| U-3 S3 与 S2 同波却依赖 S2；S2 验收要跑 `plugins.test.ts` 而作用域里没有 | high | 接受（已修） | S3 移入 W3；`plugins.test.ts` 进 S2 作用域；里程碑与总时长同步 |
| U-4 AC-2/AC-17 的命令产不出其所断言的 adapter 码；AC-18b 的新测试文件不在任何作用域 | high | 接受（已修） | AC-2 改跑 registry + plugin-data 两个测试；AC-17 改跑 packages 测试；`version-gate-guard.test.ts` 进 S6 |
| U-5①③④⑤ 不变量 5 自相矛盾、13 标题与正文冲突、7 漏第三种归宿、S3/R15 的 `classifyPath` 预期错 | medium | 接受（已修） | 四处正文改口径；②项（不变量条数 14 而非 15）只有账本与状态串受影响，同步修正 |
| U-6 修订表 46 行≈42 条被点名、RT-18 无表行、AC-11 第三项不可验 | medium | 接受（已修） | AC-11 标 NOT VERIFIED；RT-18 与 RT-31 合并记录；账本口径写明「RT-18 并入 RT-31」 |

**待裁决（U-2）**：`dataVersion` 兼容模型。A = 注册表加可选 `minReadableDataVersion`（写 2、读 1..2），闸门按区间判定 —— 保住「旧版拒收新包、新版读旧包」；B = 维持 `dataVersion: 1`，在契约明写「旧版会把 `@$/` 当普通目录写进 home」，等于撤回 RT-13 的修复。

| RT-53 `FilesSection.version` 是字面量类型 `1`（types.ts:362）⇒「写 2 又不改 types.ts」两不可能 | blocker | 接受（已修） | D14 作废 + D16（版本零变更）；不变量 5 改回「不碰注册表」 |
| RT-54 文件类分区 `version` 不在包内（exporter:436-450、analyzer-integrity:445）⇒ D14 的跨版本保护不成立 | blocker | 接受（已修） | §3.8 整段重写为「跨版本姿态」+ R17 记账 + AC-18 反断言 |
| RT-55 第五个版本判定在 analyzer-integrity:470-477（软失败、硬编码 >1），AC-18b 的守卫扫不到 | high | 接受（已修；守卫测试随 D14 一并撤掉） | §3.8 末段记录 + 不变量 10 写明该处 |
| RT-56 「单码语义」是错的：`adapter.validate.version` 硬编码「必须为 1」（messages.ts:436） | high | 接受（随 D14 作废自动消解） | 不改任何版本判定 ⇒ 该文案保持真话 |
| RT-57 `bundle-format-v1.md` 六处与实现相反且不在作用域 | medium | 接受 | S6 作用域加该文件 + 验收加契约同步一条 |
| RT-58 三处 `version === 1` 鸭子类型（sync-state:150 / blob-store:80 / snapshot-json:25） | medium | 接受（本批不改，记账） | §3.8 末段 + 不变量 10 |
| RT-59 `registry.test.ts:179` 的断言消息在改版本后为假 | low | 接受（随 D14 作废自动消解） | 一步不改该文件 |
| RT-60 §3.8 让 `validateSectionData` 直调闸门是冗余 | low | 接受（随 D14 作废自动消解） | §3.8 不再引入新闸门 |

**第 10 轮自检（原定红队子代理崩溃、无输出 ⇒ 四项事实由队长自取，judgment 留给重派的复审）**：

| 项 | 结论 | 证据 |
|---|---|---|
| 字段归属 | `SectionMeta` 在 `src/schema/section-registry.ts:122-138`（`readonly dataVersion: number` 在 :138），注册表与 `sectionMeta()` :472 同文件 ⇒ `src/schema/types.ts` 不用动，也不触发别处穷尽 switch（该接口只被 registry 与 config 消费） | 全仓 grep `SectionMeta` / `sectionMeta` |
| 比较点总数 | 恰好四处：`versions.ts:69`（返回写入版本）、`:78`（布尔）、`:83`（文案）+ `json-section.ts:63`；`config.ts:86` 经 `sectionDataVersionIssue` 复用，不是第五处；非测试文件里再无 `dataVersion` 比较 | 全仓 grep `sectionDataVersionIssue\|isSupportedSectionDataVersion\|sectionDataVersion(`，命中仅 versions.ts + config.ts |
| 边界一致性 | 今天只有一条码 `schema.sectionDataVersionMismatch`，缺失 / null / 字符串 / 小数 / 负数全走它 ⇒ 区间闸门保持单码；但入参必须收 `unknown`（`json-section.ts:63` 传的是 `obj['version']`，签名写 `number` 会当场 TS2741） | 读 `src/schema/versions.ts` 全文 86 行 |
| `min > max` | 闸门天然 fail-closed（空区间全 false）；`registry.test.ts` 加结构断言兜住配置错 | D14 + AC-18 新增三条 |

第十轮前的裁决记录：

| 项 | 决定 | 依据 |
|---|---|---|
| U-2 | **选 A（v15 起作废）**：原意是 `sectionMeta` 增可选 `minReadableDataVersion`、写 2 / 读 1..2；红队第 10 轮证明该载体不存在于文件类分区 ⇒ 由 D16「版本零变更」取代（RT-53 / RT-54） |
| 红队上限 | **16** | 用户 m00825；第 16 轮强制全量复核（D15） |
