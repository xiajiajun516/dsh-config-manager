# issue #276 阶段 A：`resolve.fromSetting` 按真实设置命名空间读取（implementation plan）

**Goal:** 让 `dsh.dataDirs` 的 `resolve.fromSetting` 不把「npm 包名」当成「DSH 设置命名空间」，而是按该包在 profile 插件组合中的实际条目 id 查找并读取设置；找不到映射或旧宿主时保留按包名读取的兼容回退。

**依据：** issue #276（<https://github.com/xiajiajun516/dsh-config-manager/issues/276>）；`docs/contracts/plugin-data-declaration.md`（DCM 专属实现口径）；上游协议规范 <https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/SPECIFICATION.zh-CN.md> §2.14；`AGENTS.md`；`docs/plans/README.md`；`.dsh/skills/plan-writing/SKILL.md`。

## 0 已核实事实

- `src/adapters/plugin-data/resolve-reader.ts:75-77` 在 `applyPosition` 里把 `pkgName`（声明来源的 npm 包名）传给 `readPluginSettingValue`；后者在 `:338-353` 用 `allMap.get(packageName)` 或 `ctx.settings.describe(packageName)` 查设置，整个查找只认包名。
- `src/adapters/plugin-data/resolve-reader.ts:334-335` 的 `ctx.readPluginSetting(packageName, settingKey)` 端口在本仓 `ConfigManagerHostContext`（`src/index.ts`）从未赋值，实际路径恒走 `settings` 门面；`src/core/types.ts:817-823` 的注释也把它写成「`packageName` 自身命名空间」。
- `node_modules/@deepseek-ai/dsh-settings`（0.4.0-alpha.1，与本仓 devDependencies 一致）的 `src/index.ts:304-330`：`SettingsForms.describe()` 以 `entry.options.id` 作为 `ns`；`src/types.ts:6-7,72-75` 明确 `SettingsNamespace` 是 "Nominal id of one profile plugin entry"（profile 插件条目 id）。
- 条目 id 由 patch 组合决定：bundle 插件来自自身 `dsh.bundle.patch` 的 `insert.id`（`dsh-memory-palace` 包名 `dsh-memory-palace`、`insert.id: memory-palace`，见其 `cordis.patch.yml`；本仓自身也是包名 `dsh-config-manager`、`insert.id: config-manager`）；非 bundle 插件由 `src/host/dsh-plugins-facade.ts:89-121` 写入 `{ id: 'pm-<slug>', name: <pkg> }` 激活行。
- 生效 patch 链已可经 `ctx.patchFile.readPatchChain?.()` 读取（`src/core/types.ts:600-606`；宿主实现 `src/utils/patch-chain-read.ts:109-131`，按 bundle → profile → home 合并且带 installAnchor；测试替身 `MemPatch.readPatchChain` 见 `src/adapters/test-helpers.ts:246-255`）。`src/core/patch-chain.ts:71-91` 的 `patchChainIndex` 产出 `id → { name, layers, insertLayers }`。
- 现有 `tests/conformance/data-dirs-v3.test.ts:94-168` 的夹具设置命名空间等于包名（`dsh-imagegen`），且默认 `MemPatch.chain = null`（空链）；`readPatchChain()` 返回空链。新逻辑必须保留「无映射时按包名」的回退，否则这些用例会回归。
- issue #277（v3 声明 `protocolVersion` 透传、resolve 归类）已由 `origin/main`（`bd3c3568`，PR #279）修复并带 `V3-03` 回归测试；本计划不再改它。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 命名空间候选来自**生效 patch 链**的 `name → id` 映射，而非只读该包自己的 `dsh.bundle.patch` | 生效链覆盖 bundle 的 `insert.id` 与非 bundle 的 `pm-<slug>` 激活行，和宿主组合口径同源；只解析包内 patch 会漏掉 profile/home 层插行 |
| 2 | 匹配规则：`entry.name === packageName` 或 `entry.name.startsWith(packageName + '/')`（子路径导出）；只允许链上 name 归属本包的条目 id | 保持跨插件隔离；`/` 边界避免 `dsh-foo` 误配 `dsh-foobar`；子路径导出仍归属本包 |
| 3 | 链不可用/抛错/链上无本包条目 → 回退 `[packageName]`（等价旧行为） | 旧宿主、CLI 替身、现有 V3-01 夹具都依赖该兼容口径；映射只是加强，不能阻断收集 |
| 4 | 多候选聚合：所有有效值一致 → 采用；仅一个候选有有效值 → 采用；多个候选给出不同有效值 → 新失败原因 `ambiguous-namespace`（诊断码 `resolve.ambiguous-namespace`，warning 级，回退声明 `path`） | 同包多实例时静默取第一个会把用户数据指到另一个实例；显式失败并保留诊断符合「问题显性暴露」 |
| 5 | 设置读取缓存按 `(namespace, key)` 记忆；`describeAll` 单轮快照缓存与 `scope.settingsAllPromise` 继续复用；`ctx.readPluginSetting` 改为接收已解析命名空间 | 多候选不能共用旧 memo；不增加全量序列化次数 |
| 6 | 协议层不改；同步 DCM 契约页说明「命名空间 = profile 插件条目 id，由生效 patch 链表条目的 name→id 解析」 | 这是消费端对 v3「当前插件命名空间」的正确实现；上游规范文案澄清另提，不阻塞本阶段 |

## 2 改动面

- `src/core/patch-chain.ts`：新增纯函数 `patchChainNamespacesOfPackage(index, packageName)`（按链顺序返回归属本包的条目 id）。
- `src/core/patch-chain.test.ts`：覆盖 bundle insert id、scoped 包、子路径导出、前缀不误配、空链与顺序。
- `src/adapters/plugin-data/resolve-reader.ts`：`applyPosition` 每轮读一次 `readPatchChain`，按源计算候选命名空间；`readPluginSettingValue` 支持多候选、按 `(ns, key)` 缓存、`ambiguous-namespace` 聚合；`readPluginSetting` 端口按命名空间调用。
- `src/adapters/plugin-data/types.ts`、`src/adapters/messages.ts`：新增 `ambiguous-namespace` 失败原因与中英文提示。
- `src/core/types.ts`：`HostContext.readPluginSetting` 注释改为命名空间语义。
- `tests/conformance/data-dirs-v3.test.ts`（或新增同目录测试文件）：端到端覆盖包名≠命名空间、非 bundle 激活行、无映射回退、跨插件隔离、多候选冲突/一致。
- `docs/contracts/plugin-data-declaration.md`、`docs/contracts/plugin-data-declaration.en.md`：补充 v3 能力行的命名空间解析口径。
- `CHANGELOG.md`：`[Unreleased]` → Fixed 加一条用户可见修复。
- 文档面：`docs/contracts/plugin-data-declaration.md`, `docs/contracts/plugin-data-declaration.en.md`, `CHANGELOG.md`, `docs/plans/2026-12-30-issue-276-setting-namespace/phase-b-schedule.md`
- 阶段 B 排期：`docs/plans/2026-12-30-issue-276-setting-namespace/phase-b-schedule.md`（仅排期，不实现 `resolve.dirname`）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 夹具 `dsh-memory-palace`：patch 链 insert `{ id: memory-palace, name: dsh-memory-palace }`，设置命名空间 `memory-palace` 下 `localStoragePath`/自定义路径被读取，导出跟随该路径且不回退默认 `path` |
| AC2 | 无 patch 链（空链）或链上无本包条目时，仍按包名查找（现有 `V3-01` 保持通过）；空链/链读取抛错不抛异常、不阻断收集 |
| AC3 | 仅链上 name 归属本包的条目 id 会被查询；另一个插件的命名空间即使含同名键也不会被本包读取（隔离） |
| AC4 | 多候选：值一致或仅一个有效时采用；值冲突时产出诊断 `resolve.ambiguous-namespace` 并回退声明 `path`；单轮 `describeAll` 只调用一次 |
| AC5 | 新增测试与相关既有测试通过；`npm run typecheck`、`npm run typecheck:tests` 0 错误；`npm run check:all` 0 违规 |
| AC6 | `phase-b-schedule.md` 落地：含上游依赖与 gate、协议版本决策、改动清单、测试矩阵、相对排期与回退路径 |

## 4 边界 / 风险

- `readPatchChain` 读不出的层已由 `failures` 登记；本计划只把它当「该层没有可用映射」，找不到本包条目时回退包名，不新增收集诊断。
- 同包多实例：按 AC4 显式歧义失败，不静默挑一个。
- scoped 包（`@scope/pkg`）、子路径导出（`pkg/sub`）、非 bundle 激活行（`pm-<slug>`）、profile/home 层覆盖行都要在单测或端到端用例里覆盖。
- 性能：`readPatchChain` 每轮 `applyPosition` 至多读一次，配合门面缓存；`describeAll` 次数不增加。
- 安全：不遍历全部命名空间猜键；候选严格来自链上 name 归属本包的条目。
- 映射复用 `patchChainIndex`（顶层行与 `insert` 块成员）；经 `group` 嵌套或命令行 overlay 提供的条目不在链索引里，映射不到时回退包名，不猜、不误读。

## 5 非目标

- 不实现 `resolve.dirname`（协议字段需上游 v4；只写排期文档）。
- 不改上游 `dsh-data-dirs` 仓库。
- 不修 #277（已在 `origin/main` 合并）。
- 不改界面与客户端产物。
