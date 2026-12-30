# Walkthrough — issue #276 阶段 A：`resolve.fromSetting` 按真实设置命名空间读取

> 状态：done

## 1 改动

- `src/core/patch-chain.ts`：新增纯函数 `patchChainNamespacesOfPackage(index, packageName)`，按生效 patch 链（bundle → profile → home）的 `name → id` 返回归属该包的设置命名空间候选（`name === pkg` 或 `pkg/` 子路径导出），保持链序。
- `src/adapters/plugin-data/resolve-reader.ts`：`applyPosition` 每轮至多读一次 `ctx.patchFile.readPatchChain()`，只为带 `resolve.fromSetting` 的声明来源计算候选；`readPluginSettingValue` 支持多命名空间候选、按 `(namespace, key)` 缓存、聚合采用；新增 `readSettingInNamespace` 承载单命名空间读取与校验；`ctx.readPluginSetting` 端口改为按命名空间调用。
- `src/adapters/plugin-data/types.ts`、`src/adapters/messages.ts`：新增失败原因 `ambiguous-namespace` 与中英文提示（诊断码 `resolve.ambiguous-namespace`，warning 级，回退声明 `path`）。
- `src/core/types.ts`：`readPluginSetting` 注释改为「设置命名空间（profile 插件条目 id）」语义，压缩为原行数（避开 `tests/file-size-ratchet.test.ts` 的 1826 行上限）。
- `src/core/patch-chain.test.ts`：新增 3 个单测（bundle `insert.id` ≠ 包名、非 bundle 激活行、scoped/子路径/前缀不误配、同包多条目）。
- `tests/conformance/data-dirs-v3.test.ts`：新增 V3-04（包名 ≠ 命名空间）、V3-05（非 bundle 激活行 + 链读取失败回退）、V3-06（跨插件隔离）、V3-07（多候选一致/单有效采用、冲突回退并诊断）。
- `docs/contracts/plugin-data-declaration.md`、`docs/contracts/plugin-data-declaration.en.md`：补充 v3 `resolve.fromSetting` 的命名空间解析口径。
- `docs/audits/agent-context-inventory.generated.md`：docs 改动后按仓库要求重生成（`node scripts/audit-agent-context.mjs`）。
- `CHANGELOG.md`：`[Unreleased]` → Fixed 增加一条用户可见修复（`#276`）。
- `docs/plans/2026-12-30-issue-276-setting-namespace/`：三件套 + `phase-b-schedule.md`（阶段 B 排期，仅排期不实现）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 基线 | `node --test tests/conformance/data-dirs-v3.test.ts src/core/patch-chain.test.ts` | PASS（9/9，分支 `fix/issue-276-setting-namespace` 基线 `origin/main@bd3c3568`） |
| 新增单测 | `node --test src/core/patch-chain.test.ts` | PASS（9/9，含新增 3 例） |
| 相关集成 | `node --test src/adapters/plugin-data.test.ts src/adapters/plugin-data-improvements.test.ts src/adapters/plugin-data-packages.test.ts src/adapters/plugin-data-resolve.test.ts tests/conformance/data-dirs-v3.test.ts tests/conformance/data-dirs-mvp.test.ts tests/conformance/data-dirs-dsh-home.test.ts tests/conformance/dsh-data-dirs-upstream.test.ts tests/conformance/plugin-data-vectors.test.ts` | PASS（126/126） |
| 体量棘轮 | `node --test tests/file-size-ratchet.test.ts` | PASS（4/4；首轮全量测试暴露 `src/core/types.ts` 超 3 行，已压缩注释回原行数） |
| 全量测试 | `npm test` | PASS（8650 tests：8646 pass / 0 fail / 4 skipped；首轮 F-01 失败已修复并复跑） |
| 全量门禁 | `npm run check:all` | PASS（shape OK；depcruise 959 + 846 模块 0 违规；knip 114/114、103/103；docs lint 0 issue；plans 19 OK；changelog OK；layout OK；typecheck 通过） |
| 计划/路径守卫 | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs` | PASS（plans OK；missing=0、unlisted=0） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | V3-04：`dsh-memory-palace` + 链上 `insert: { id: memory-palace, name: dsh-memory-palace }`，设置命名空间 `memory-palace` 被读取并跟随自定义路径 |
| AC2 | PASS | 既有 V3-01 保持通过（空链回退包名）；V3-05 覆盖链读取抛错回退包名且不报 `resolve.unreadable` |
| AC3 | PASS | V3-06：链上 name 不属本包的 `memory-palace` 命名空间从未被查询，回退声明默认位置 |
| AC4 | PASS | V3-07：冲突时产出 `resolve.ambiguous-namespace` 并回退默认位置；值一致/仅一个有效时采用；单轮 `describeAll` 次数沿用 V3-01 断言 |
| AC5 | PASS | 上述测试、typecheck、`npm run check:all`、全量 `npm test` 均通过 |
| AC6 | PASS | `docs/plans/2026-12-30-issue-276-setting-namespace/phase-b-schedule.md` 已落地（G1–G4 gate、上游 v4 要点、DCM 改动清单、测试矩阵、相对排期、风险回退） |

## 4 决策 / 偏差（Ruling）

- Ruling: 用生效 patch 链的 `name → id` 作映射来源（而非只解析包自己的 `dsh.bundle.patch`）— 覆盖非 bundle 激活行（`pm-<slug>`）与 profile/home 层插行，且与宿主组合口径同源 — 只读包内 patch 会让这些插件的 `fromSetting` 继续读不到设置。
- Ruling: 同包多条目取值冲突新增 `ambiguous-namespace` 失败原因与诊断 — 静默取第一个会把区域指到另一实例的数据 — 用户会看到数据从错误目录收/漏收且无提示。
- Ruling: 映射失败（链不可用/无归属条目/仅 group 或 overlay 提供）一律回退包名 — 保持旧宿主与现有夹具兼容（V3-01 依赖） — 若改为硬失败会破坏旧行为且阻断收集。

## 5 未验证 / 遗留

- 阶段 B（`resolve.dirname`）未实现，仅排期；阻塞于上游 `dsh-data-dirs` 协议 v4（见 `phase-b-schedule.md` G1–G4）。
- 真机 `dsh-memory-palace` 端到端未验证（本机未安装该插件）；已用同构 fixture（包名 `dsh-memory-palace`、条目 id `memory-palace`、设置命名空间 `memory-palace`）覆盖同一路径，DSH SettingsForms 的命名空间口径依据 `node_modules/@deepseek-ai/dsh-settings@0.4.0-alpha.1` 源码核实。
- 已知边界：经 `group` 嵌套或命令行 overlay 提供的条目不进 `patchChainIndex`，此时回退包名（已在 implementation_plan §4 登记）。
