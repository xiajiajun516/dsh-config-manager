# `dsh.dataDirs` 插件数据目录声明协议全量代码符合性审计报告

## 1. 审计摘要

- **协议基准**：[plugin-data-declaration.md](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.md)（`dsh.dataDirsVersion = 1` MVP 公共协议基线）
- **审计范围**：
  - Schema 与离线校验：[plugin-data-declaration.schema.json](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.schema.json)、[check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs)、[doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts)
  - 核心注册表与解析：[plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts)、[plugin-data-drift.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-drift.ts)
  - 运行时扫描、导出、导入与 GUI 集成：[plugin-data-declared.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data-declared.ts)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)、[plugins.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugins.ts)、[file-collection.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/file-collection.ts)、[link-report.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/link-report.ts)、[recursive-walk.ts](file:///d:/Projects/personal/dsh-config-manager/src/utils/recursive-walk.ts)
  - 备份、快照、目标围栏、恢复、回滚与宿主门面：[backup.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/backup.ts)、[analyzer.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/analyzer.ts)、[target-fence.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/target-fence.ts)、[target-safety.ts](file:///d:/Projects/personal/dsh-config-manager/src/utils/target-safety.ts)、[restore.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/restore.ts)、[rollback.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/rollback.ts)、[exporter.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/exporter.ts)、[index.ts](file:///d:/Projects/personal/dsh-config-manager/src/index.ts)
  - 12 套自动化测试（只读执行 `node --test`，共 159 个用例，全部通过，未产生任何工作区写入）
- **Git HEAD**：`9c2b16dbd14b74dd08f3e0de239d6b2c61f0b611`
- **工作区状态**：存在 36 个已修改的跟踪文件（`M`）及 2 个未跟踪路径（`docs/audits/`、`tests/conformance/data-dirs-mvp.test.ts`），审计期间未对任何生产代码、测试代码、Schema 或协议文档做任何修改。
- **审计结论**：**基本符合但存在阻断级安全与一致性缺陷（不建议在修复 P0 及关键 P1 前正式发布）**。主干协议能力（版本门禁、嵌套 `children` 与父子扣除、扫描期剪枝、统一 `backup` 默认公式、`include`/`exclude` 匹配语义、`env`/`resolve` 动态解析、三阶段非父子重叠检测、单包/全局区域上限、`allowOutsideHome` 端到端受限通道、恢复目标冲突检测、自动备份隔离）均已落地且有较强测试覆盖；但在**符号链接/junction 祖先段防护（尤其是离线恢复 `absolute` 路径）**、**三端校验口径一致性（反斜杠、`resolve` 未知键、诊断码、超限截断）**、**GUI 入口与运行时位置解析一致性**以及**POSIX 大小写敏感与绝对路径漂移可见性**方面存在明确缺陷。
- **发现的问题总数**：**12 项**（P0：**1** 项；P1：**5** 项；P2：**5** 项；P3：**1** 项）。

---

## 2. 协议符合性矩阵

状态说明：`PASS`（实现与规范一致）、`PARTIAL`（部分实现或存在局部偏差）、`FAIL`（实现与规范相矛盾或核心防线失效）、`MISSING`（未实现）、`UNVERIFIED`（证据不足）、`N/A`（不适用）。

| ID | 协议要求（含级别） | 对应实现 | 测试覆盖 | 状态 | 证据 |
|---|---|---|---|---|---|
| REQ-01 | **MUST (§2.0 / §5.1.1)** `dsh.dataDirsVersion` 省略默认按 `1` 解释；非 `1`（如 `2`/`"1"`/`0`）整份拒绝并报 `unsupported-protocol-version` | `plugin-data-registry.ts:1939-1949`、`check-plugin-data-declaration.mjs:52-56`、`doctor.ts:158-171`、`schema.json:12-16` | `plugin-data-registry.test.ts`、`data-dirs-mvp.test.ts`、`doctor.test.ts` | **PARTIAL** | 门禁顺序与拒绝逻辑正确，但运行时 `plugin-data.ts:1041` 产出 `declaration.unsupported-protocol-version`，与 §5.11 及离线端 `unsupported-protocol-version` 前缀不一致（见 P1-04）。 |
| REQ-02 | **MUST (§2.1 / §5.1.2,5)** 条目非对象报 `not-an-object`；`path` 必填，拒绝空串/绝对路径/盘符/UNC/`~`/`.`/`..`/空段/尾斜杠/NUL/反斜杠（`invalid-path`）及 `@$` 前缀（`reserved-prefix`） | `plugin-data-registry.ts:476-485, 2006-2025`、`schema.json:17-21`、`check-plugin-data-declaration.mjs:69-75` | `plugin-data-registry.test.ts`、`plugin-data-declaration-schema.test.ts` | **FAIL** | `normalizeHomeRel()`（`plugin-data-registry.ts:478`）将 `\` 静默替换为 `/` 而非拒绝，导致运行时、`doctor.ts`、`check-plugin-data-declaration.mjs` 均接受含反斜杠的 `path`，与 JSON Schema 和 §2.1/§5.1.5 矛盾（见 P1-01）。 |
| REQ-03 | **MUST (§2.2 / §5.4)** `role` 枚举为 `config`（默认）/`assets`/`cache`，不接受内部角色 `memory`；`role` 定类别、`backup` 定进不进包 | `plugin-data-registry.ts:312-338, 2039-2046`、`schema.json:59-63` | `plugin-data-registry.test.ts`、`data-dirs-mvp.test.ts` | **PASS** | `parseDeclaredAreas` 仅接受 `config`/`assets`/`cache`，非法值告警并回退 `config`；`areaSection()` 保证 `config→pluginData`、`assets` 及 `cache+take→pluginAssets`。 |
| REQ-04 | **MUST (§2.3 / §5.10)** `label` 仅影响界面显示（1..40 字符、不含控制字符），不参与身份判定、不进包 | `plugin-data-registry.ts:1803-1816, 2060-2063`、`plugin-data.ts:1774-1788`、`schema.json:79-83` | `plugin-data-registry.test.ts` | **PARTIAL** | 运行时与 `check-plugin-data-declaration.mjs` 均拒绝空白与控制字符且不落入包内；但 `schema.json:79-83` 未禁止纯空白字符串与控制字符（见 P2-02）。 |
| REQ-05 | **MUST (§2.4 / §5.1.4)** `id` 符合 `^[a-z0-9][a-z0-9._-]*$`（1..40 字符）、声明树内唯一（`duplicate-id`）；`allowOutsideHome: true` 必须有手写或派生 `id`（`id-required`）；命名空间带包名 | `plugin-data-registry.ts:1825-1830, 1956, 2064-2072, 2101-2107`、`plugin-data.ts:1731-1735`、`schema.json:27-32, 115-123` | `plugin-data-registry.test.ts`、`plugin-data.test.ts`、`data-dirs-mvp.test.ts` | **PASS** | 全树共享 `seenIds` 去重；子区域可派生 `<父id>/<相对段>`；`unitIdOf` 对声明来源拼接 `id:<pkg>/<areaId>`；`allowOutsideHome` 缺 `areaId` 丢弃并报 `id-required`。 |
| REQ-06 | **MUST (§2.5 / §5.1.4,8 / §5.3)** 嵌套 `children` 最多 5 层（`max-depth-exceeded`）；空数组或非数组报 `invalid-children`；父静态字面 `exclude` 覆盖 `child.path` 报 `child-excluded-by-parent`；位置随父、策略独立；父子所有权扣除不可关闭且扫描期剪枝 | `plugin-data-registry.ts:373-405, 1985-2144`、`plugin-data.ts:823-888, 1583-1587`、`recursive-walk.ts:172-181, 278` | `plugin-data-registry.test.ts`、`data-dirs-mvp.test.ts`、`plugin-data-vectors.test.ts` | **PASS** | 前序 DFS 展开保证 `parentIndex < childIndex`；`parentDeductions()` 扣除全部子区域（含 `cache`/`skip`）；`pruneDirs` 在 `readdir` 前直接剪枝；策略字段均不继承；自带 `env`/`resolve` 搬出父目录时剥离 `parentIndex` 独立生效。 |
| REQ-07 | **MUST (§2.6 / §5.1.6)** `env` 优先级高于 `resolve` 与 `path`；空数组/全未设/全空白继续 `resolve`；非字符串项报 `declaration.pattern-ignored`；首个非空变量失败/越权/禁区即跳过整区不回退；声明 `env` 相对路径与 `~/` 统一相对 `osHome` | `plugin-data-registry.ts:903-964, 1886-1905`、`plugin-data.ts:656-675, 720-812, 1327-1346` | `data-dirs-mvp.test.ts`、`plugin-data-resolve.test.ts` | **PARTIAL** | 核心优先级、失败不回退、基准统一 `osHome`、非字符串告警均成立；但 `env: [""]` / `env: ["   "]` 未在 `collectEnvNames` 告警（见 P2-02），且 `resolveAreaPosition` 在 POSIX 上误做大小写不敏感比较（见 P1-03）。 |
| REQ-08 | **MUST (§2.7 / §5.6)** `resolve` 仅读单普通文件、上限 64 KiB、单层键；`from` 相对 `osHome`、可选 `~/` 首段、拒绝对/穿越/UNC/反斜杠/`@$`；读前逐段 `lstat`+围栏；安全失败（`resolve.unsafe-path`）跳过不回退；普通失败（8 类原因码）回退 `path` 并告警 | `plugin-data-registry.ts:494-509, 564, 2078-2089`、`plugin-data.ts:678-774, 895-970` | `data-dirs-mvp.test.ts`、`plugin-data-resolve.test.ts` | **PARTIAL** | 读盘前逐段 `lstat`、`createTargetSafetyChecker`、64 KiB 上限、安全失败不回退均已实现；但 `parseDeclaredAreas` 未检出 `resolve` 未知键（见 P1-05），超 20 条失败时会截断 `error` 级 `resolve.unsafe-path` 诊断（见 P2-03），非字符串键值报 `empty` 而非 `invalid-value`（见 P2-04）。 |
| REQ-09 | **MUST (§2.8 / §2.9 / §5.5)** `include`/`exclude` 共享匹配规则（普通名精确+子树、无 `/` 通配按 basename、单层 `*` 不跨 `/`、`**` 跨任意层含 0 层）；不支持 `?`/`[]`/`{}`/前导 `!`；`exclude` 恒优先于 `include`；不按 glob 剪枝；非法项丢弃并告警（上限 20 + `+N`） | `plugin-data-registry.ts:1262-1315, 1858-1883, 1912-1916`、`plugin-data.ts:988-1029, 1452-1474, 1617-1623` | `data-dirs-mvp.test.ts`、`plugin-data-registry.test.ts`、`plugin-data-migration.test.ts` | **PARTIAL** | 匹配算法、优先级、不按 glob 剪枝、20 条上限与 `+N` 溢出汇总均正确；但 `collectPatterns()` 依赖 `normalizeHomeRel()` 导致含反斜杠模式被静默折算而非丢弃告警（见 P1-01）。 |
| REQ-10 | **MUST (§2.10)** `required` 缺省 `false`，缺失时产出告警与 `area.required-missing` 诊断；不改变收集范围 | `plugin-data-registry.ts:2055-2059`、`plugin-data.ts:1635-1647` | `plugin-data-improvements.test.ts`、`data-dirs-mvp.test.ts` | **PARTIAL** | 目录不存在时正确产出 `area.required-missing`；但判据为 `areaPushed === 0`，目录存在但为空或文件全被过滤时也会误报“目录缺失”（见 P2-04）。 |
| REQ-11 | **MUST (§2.11 / §5.1.10)** 统一公式 `effectiveBackup = explicitBackup ?? (role === "cache" ? "skip" : "take")`；`skip` 不进包；`cache + take` 进 `pluginAssets` | `plugin-data-registry.ts:322-338, 1189`、`plugin-data-drift.ts:61` | `plugin-data-registry.test.ts`、`data-dirs-mvp.test.ts` | **PASS** | `areaBackup()` 与 `areaSection()` 全局统一复用；`cacheHolesOf()` 仅对 `role === 'cache' && areaBackup(area) === 'skip'` 挖洞。 |
| REQ-12 | **MUST (§2.12 / §5.2 / §5.7)** `allowOutsideHome` 缺省 `false`；未授权或系统禁区/主目录上级一律收集 0 文件且不回落 `path`；已授权+有 `id` 经受限通道（`absoluteFsOf`）端到端导出/恢复/快照/回滚；拒绝符号链接根；跨机路径不一致 0 字节写入；旧宿主无通道安全跳过 | `plugin-data-registry.ts:520-668`、`plugin-data.ts:393-463, 1477-1546, 1981-2009, 2124-2135`、`backup.ts:255-302`、`restore.ts:386-393, 836-845`、`index.ts:1758-1769` | `data-dirs-mvp.test.ts`、`plugin-data-resolve.test.ts` | **FAIL** | 正常路径端到端链路可用，但离线恢复 `restore.ts` 对 `absolute` 目标将 `fenceRoot` 设为 `path.dirname(abs)` 且未校验祖先真实路径禁区，允许经祖先 symlink/junction 写穿至禁区；扫描期也未逐段 `lstat` 祖先目录（见 P0-01）。 |
| REQ-13 | **MUST (§5.1.11 / §5.8)** 非父子重叠跨 `config`/`assets`/`cache` 全分区三阶段检测（词法同路径/未声明嵌套、真实路径 `realpath`、非 ENOENT 判 `realpath-unverifiable`），冲突链所有受影响区域确定性跳过并产 `overlap.conflict` | `plugin-data-registry.ts:983-1123`、`plugin-data.ts:519-557, 1659-1684` | `plugin-data-registry.test.ts`、`data-dirs-mvp.test.ts`、`plugin-data-vectors.test.ts` | **PARTIAL** | 运行时 `PluginDataAdapter` 完整实现三阶段检测与冲突链跳过；但 GUI 入口 `plugins.ts:225` 未传 `resolveRealPath`（缺失阶段二/三）且未先执行 `applyPosition`（见 P1-02）。 |
| REQ-14 | **MUST (§5.9)** 只读当前 profile `node_modules/<pkg>/package.json`；按 `packageName` 码点序 + 包内原序应用单包 100 / 全局 500 上限并产 `declaration.area-cap-exceeded`；内置优先阴影（`overlap.shadowed` 含 `shadowedBy`，内置 cache 不挡声明）；卸载后残留目录可见；自动/定时备份仅收内置 `memory` | `plugin-data-declared.ts:50-151`、`plugin-data-registry.ts:1575-1630, 1688-1691, 1993-1997`、`plugin-data.ts:249-256, 1048-1083, 1138-1223, 1425-1451` | `plugin-data-improvements.test.ts`、`data-dirs-mvp.test.ts`、`plugin-data-migration.test.ts` | **PARTIAL** | 扫描源、排序与上限截断、内置阴影、自动备份仅收 `memory` 均正确；但 Linux/macOS 上 POSIX `absolute` 路径在漂移台账未记 `root`，卸载残留检测会误判不存在（见 P2-01），且台账上限 50 低于单包声明上限 100。 |
| REQ-15 | **MUST (§5.11)** 三层职责分离（Draft 2020-12 Schema / 离线语义校验器 / 运行时）；三端统一 `DataDirDiagnostic` 与稳定 `code`；未知键与非法可选字段在离线报 `error`、运行时不静默接受并告警 | `schema.json`、`check-plugin-data-declaration.mjs`、`doctor.ts`、`plugin-data.ts`、`types.ts:149-158` | `plugin-data-declaration-schema.test.ts`、`doctor.test.ts`、`data-dirs-mvp.test.ts` | **FAIL** | 三端 `code` 命名不统一（运行时带 `declaration.` 前缀而离线端与 §5.11 混用）；离线端忽略 `areasTruncated`/`warningsOverflow`；`check-plugin-data-declaration.mjs` 产出重复诊断；运行时与 `doctor.ts` 静默放行 `resolve` 未知键与非数组 `dataDirs`（见 P1-04、P1-05、P2-04）。 |
| REQ-16 | **MUST (§5.12)** 扫描期默认不跟随 symlink/junction/重解析点（区域根、祖先段及子目录均经 `lstat` 校验）；恢复期本地白名单 + `target-conflict` + 真实路径围栏 + `symlink: 'reject'`；复用快照与 `rollbackOnError` | `recursive-walk.ts:285-289`、`plugin-data.ts:443-463, 1531-1565, 1981-2039, 2095-2169`、`target-fence.ts:98-167`、`file-collection.ts:891-895, 944-951` | `data-dirs-mvp.test.ts`、`recursive-walk.test.ts`、`plugin-data.test.ts` | **FAIL** | 子目录扫描 `followLinks: false`、`target-conflict` 与 `writeFile(..., { symlink: 'reject' })` 均生效；但扫描期对 `osHome`/`dshHome`/`absolute` 均未逐段 `lstat` 祖先目录，且 `restore.ts` 对 `absolute` 目标的围栏被 `fenceRoot = path.dirname(abs)` 架空（见 P0-01）。 |
| REQ-17 | **MUST (§8)** 暂缓能力（自动优先级决胜、通用所有权图、完整 TOCTOU 等）不在 v1 启用或虚假承诺 | `plugin-data.ts:519-557`（未调用 `convergeOwners`） | `data-dirs-mvp.test.ts` | **PASS** | 运行时已停用 `convergeOwners` 自动决胜，统一走 `detectNonParentOverlaps` 保守跳过；`stableIdentity` 仍为 `@internal` 非公共字段。 |

---

## 3. 问题清单

### [P0-01] `absolute` 恢复路径围栏被架空且扫描期未逐段 `lstat` 祖先目录（符号链接/Junction 安全边界漏洞）

- **严重程度**：**P0**（安全漏洞 / 越权写入系统目录风险）
- **问题分类**：实现缺陷
- **对应协议章节**：§2.12、§5.12（扫描期保守链接策略与恢复期安全防线）
- **涉及文件及行号**：
  - [restore.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/restore.ts#L386-L416)
  - [target-fence.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/target-fence.ts#L58-L84)
  - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L443-L463)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1530-L1565)
- **实际代码行为**：
  1. **离线恢复 `restore.ts`**：`resolveActionTarget()`（第 386–393 行）对 `targetRoot === 'absolute'` 仅做词法 `isForbiddenAbsolutePath(abs, osHomeDir)`，然后返回 `{ abs, fenceRoot: path.dirname(abs) }`。随后 `assertPlanTargetsSafe()` 调用 `createTargetSafetyChecker(fenceRoot)(abs)`。由于 `fenceRoot === path.dirname(abs)`，在 `target-safety.ts:101,123` 中 `rootReal = projectedParentReal(path.dirname(abs))` 与 `parentReal = projectedParentReal(path.dirname(abs))` **必然完全相等**，`isPathInside(parentReal, rootReal)` 恒返回 `true`！并且 `restore.ts` 完全未对 `parentReal` 复核 `isForbiddenAbsolutePath()`。
  2. **扫描期祖先段 `lstat` 缺失**：
     - `absoluteAreaSafetyError()`（`plugin-data.ts:443-463`）仅对叶节点 `areaRootAbs` 执行 `lstatSync`；当 `areaRootAbs` 不存在（`ENOENT`，如导入创建新目录）时直接跳过 `lstatSync` 和 `realpathSync`；当 `areaRootAbs` 的某个**祖先目录**是符号链接/Windows junction 时，`lstatSync(areaRootAbs)` 返回非链接，直接放行。
     - `listRelPaths()` 对 `osHome`/`dshHome` 区域（`plugin-data.ts:1546-1565`）仅调用 `createTargetSafetyChecker(rootAbs)(path.resolve(rootAbs, rel))`。该函数只对叶节点 `rel` 做 `lstatSync`，对祖先段仅检查 `isPathInside(parentReal, rootReal)`。若祖先目录（例如 `~/a`）是指向 `osHome` 内部另一路径（例如 `~/other`）的符号链接/junction，扫描期会**直接跟随该祖先链接**收集 `~/other/b` 下的文件。
- **预期行为**：
  - §5.12 要求扫描期对**区域根、祖先段及子目录均经 `lstat` 校验**，遇到任何符号链接/junction 一律安全跳过并产出诊断。
  - 恢复期与导入期对 `absolute` 目标必须校验所有已存在祖先段的 `lstat` 与 `realpath`，拒绝经由符号链接/junction 写穿至禁区（如 `C:/Windows`、`/etc`）或声明区域之外。
- **差异及其影响**：
  - 若目标机上外部绝对路径的父目录或祖先目录被替换为指向 `C:/Windows/...` 或其他敏感目录的 junction/symlink，离线 `restore()` 会通过围栏检查并直接向系统目录写入或删除文件。
  - 若 `osHome` 内存在内部目录 symlink/junction 作为区域路径的祖先段，扫描期会违反 MVP“默认不跟随任何目录链接/junction”承诺并静默收集目标目录内容。
- **可复现条件**：
  1. 在 `D:/Work/link-parent` 创建指向 `C:/Windows/Temp`（或另一隔离目录）的 NTFS junction；对快照中 `targetRoot: 'absolute'`, `target: '//D:/Work/link-parent/sub/file.txt'` 调用 `planRestore()` / `restore()`，围栏不报错。
  2. 在 `osHome` 下创建 `~/alias -> ~/secret-dir` 目录链接，插件声明 `path: "alias/sub"`，导出 `pluginData` 会跟随 `~/alias` 收集 `~/secret-dir/sub` 中的文件。
- **建议修复方向**：
  - 在 `utils/target-safety.ts`（或专用安全助手）中提供统一的逐段 `lstatSync` 祖先校验函数（复用 `readResolveValue` 第 918–929 行的逻辑），应用于 `listRelPaths()` 的 `osHome`/`dshHome`/`absolute` 分支以及 `absoluteAreaSafetyError()`。
  - 在 `restore.ts:assertPlanTargetsSafe()` 中对 `targetRoot === 'absolute'` 增加祖先 `realpath` 禁区校验（与 `target-fence.ts:absoluteTargetForbidden` 同源）及祖先段 `lstat` 链接拒绝。

---

### [P1-01] `normalizeHomeRel()` 静默将反斜杠 `\` 折为 `/` 而非拒绝，导致 Schema 与运行时/离线校验器三端矛盾

- **严重程度**：**P1**（核心校验契约矛盾）
- **问题分类**：实现缺陷
- **对应协议章节**：§2.1、§2.8、§5.1(5)、§5.11
- **涉及文件及行号**：
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L467-L485)
  - [plugin-data-declaration.schema.json](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.schema.json#L20-L25)
  - [check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs#L105-L115)
  - [doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts#L67)
- **实际代码行为**：
  - `normalizeHomeRel()` 的 JSDoc（第 467 行）明确写明“拒绝反斜杠”，但第 478 行实际执行 `const v = value.trim().replace(/\\/g, '/');`，将 `"AppData\\Roaming\\MyPlugin"` 和 `exclude: ["sub\\file.log"]` 静默转换为 POSIX 路径并返回合法值。
  - JSON Schema 的 `RelativeHomePath`（第 20 行）和 `AreaPattern`（第 25 行）包含 `(?!.*\\\\)`，严格拒绝反斜杠。
  - `check-plugin-data-declaration.mjs` 和 `doctor.ts` 依赖 `normalizeHomeRel()` / `parseDeclaredAreas()`，因此对含反斜杠的 `path`/`include`/`exclude` 均返回 `ok: true`（0 错误），与 Schema 校验结果直接相反。
- **预期行为**：`path`、`include`、`exclude` 字段中的反斜杠 `\` 在 JSON Schema、离线校验脚本、`dcm doctor` 与运行时均应按非法路径/模式处理（`path` 丢弃并报 `invalid-path`，`include`/`exclude` 丢弃该项并告警）。
- **差异及其影响**：插件作者通过 `dcm doctor` 与 `check-plugin-data-declaration.mjs` 校验通过的含 `\` 声明，在标准 JSON Schema 校验器下失败；运行时也未按 §2.8 对含 `\` 的 `include`/`exclude` 规则发出告警。
- **可复现条件**：构造 `{ "dsh": { "dataDirs": [{ "path": "foo\\bar", "exclude": ["a\\b"] }] } }`，运行 `node scripts/check-plugin-data-declaration.mjs` 和 `dcm doctor` 均返回退出码 0，而用 Draft 2020-12 Schema 校验失败。
- **建议修复方向**：在 `parseDeclaredAreas` / 声明校验入口（或在 `normalizeHomeRel` 评估兼容性后增加严格开关/直接拒绝 `value.includes('\\')`）显式拒绝声明字段中的反斜杠，与 `normalizeResolveFrom()`（第 496 行 `if (value.includes('\\')) return null`）及 JSON Schema 保持一致。

---

### [P1-02] GUI 插件树入口 `plugins.ts` 绕过 `applyPosition()` 与 `resolveRealPath`，与实际导出/导入不一致

- **严重程度**：**P1**（GUI 与核心运行路径行为分叉）
- **问题分类**：实现缺陷
- **对应协议章节**：§2.6、§2.7、§2.12、§5.8、§5.11
- **涉及文件及行号**：
  - [plugins.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugins.ts#L214-L281)
  - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L512-L558)
- **实际代码行为**：
  - `plugins.ts` 中的 `pluginDataSources()` 仅调用 `scanDeclaredDataSources(ctx)` → `resolveDeclaredOverlaps(...)` → `detectNonParentOverlaps(combined)`，**完全没有调用 `applyPosition()`**（不解析 `env`，不读 `resolve.from` 配置文件，也不过滤 `position.env-invalid` / `position.not-allowed` / `position.forbidden` / `resolve.unsafe-path`）。
  - `plugins.ts:225` 调用 `detectNonParentOverlaps(combined)` 未传入 `resolveRealPath`（缺少 §5.8 阶段二真实路径重叠检查和阶段三不可验证降级），也未包含 `reservedSources`。
- **预期行为**：GUI 导出选择树（`relatedAreasOf`）展示的区域清单、路径、单元 ID 与 `PluginDataAdapter` 实际收集的清单保持一致。
- **差异及其影响**：
  1. 当插件通过 `env` 或 `resolve` 搬移目录（且未手写 `id` 或 `stableIdentity` 为 `false`）时，GUI 树按静态 `path` 生成选择键，而 `PluginDataAdapter` 按解析后的 `relPath` 生成 `unitId`，导致用户勾选状态与实际导出脱节。
  2. 当 `env`/`resolve` 指向未授权主目录外路径、系统禁区或 `resolve.unsafe-path` 时，实际导出 0 文件并跳过该区，但 GUI 树仍显示静态 `path` 为可用区域。
  3. 当两个非父子区域通过符号链接指向同一物理目录时，运行时按 `overlap.conflict` 跳过，但 GUI 树仍将其列出。
- **可复现条件**：安装声明 `{ "path": "AppData/Roaming/p", "env": ["P_DIR"] }` 的插件并设置 `P_DIR=~/custom-p`（或未授权的 `D:/p`），打开导出选择器查看该插件挂接的 `relatedAreas`，仍显示 `AppData/Roaming/p`。
- **建议修复方向**：将 `declaredSnapshot` / `allSources`（含 `applyPosition` 与三阶段 `detectNonParentOverlaps`）抽离为共享解析服务，由 `PluginDataAdapter` 与 `PluginsAdapter` 共用，消除双份实现漂移。

---

### [P1-03] `resolveAreaPosition()` 无条件大小写折叠，在 POSIX 大小写敏感系统上可绕过 `allowOutsideHome`

- **严重程度**：**P1**（跨平台路径边界绕过 / 读写错误目录）
- **问题分类**：实现缺陷
- **对应协议章节**：§2.6（等价比较按目标平台大小写语义执行）、§2.12、§5.2
- **涉及文件及行号**：
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L656-L664)
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L598-L604)
- **实际代码行为**：
  - `resolveAreaPosition()` 第 658–664 行无条件执行 `const lower = (v: string) => v.toLowerCase();`，并以此判断 `isRelWithin(lower(asInput), lower(homeNorm))`。
  - 当 `homeAbs` 为 `/home/alice`（`homeNorm = "home/alice"`），而 `env` 或 `resolve` 返回 `/home/Alice/data`（Linux 上属于另一用户或主目录外目录）时，`lower(asInput)` 与 `lower(homeNorm)` 匹配成功，函数切片得到 `rel = "data"` 并返回 `{ root: 'osHome', relPath: 'data', disposition: 'resolved' }`。
- **预期行为**：仅在 Windows（`platform === 'win32'` 或盘符绝对路径）下做大小写不敏感比较；POSIX 下严格区分大小写，`/home/Alice/data` 必须判定为**主目录外**，受 `allowOutsideHome` 与 `isForbiddenAbsolutePath`（`/home/<其他用户>` 禁区）拦截。
- **差异及其影响**：在 Linux 上，指向 `/home/Alice/data` 的 `env`/`resolve` 不仅绕过了 `allowOutsideHome` 和 `/home` 禁区检查，还会被静默重定向为读写 `/home/alice/data`。
- **可复现条件**：在 Linux 环境下（或单测传 `homeAbs = "/home/alice"`、`value = "/home/Alice/data"`、`allowOutsideHome = false`），调用 `resolveAreaPosition()`，返回 `{ root: 'osHome', relPath: 'data', disposition: 'resolved' }` 而非 `not-allowed` / `forbidden`。
- **建议修复方向**：为 `resolveAreaPosition()` 与 `isForbiddenAbsolutePath()` 引入与 `normalizeEnvPath()` 一致的平台大小写判定（`platform === 'win32' || looksLikeWindowsAbs(...)`），仅在 Windows 形态路径上折叠大小写。

---

### [P1-04] 三端诊断码（`DataDirDiagnostic.code`）与 §5.11 规范不统一，且存在重复诊断与缺失诊断

- **严重程度**：**P1**（对外稳定机器码契约破坏）
- **问题分类**：实现缺陷
- **对应协议章节**：§5.11（诊断结构与常用稳定错误/诊断码）、§2.12
- **涉及文件及行号**：
  - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1004-L1008)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1040-L1046)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1480-L1484)
  - [check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs#L76-L98)、[check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs#L165-L187)
  - [doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts#L188-L236)
- **实际代码行为**：
  1. **丢弃类错误码前缀不一致**：§5.11 列出 `unsupported-protocol-version`、`invalid-path`、`duplicate-id`、`id-required` 等不带前缀；`doctor.ts:195` 和 `check-plugin-data-declaration.mjs:166` 产出不带前缀；但运行时 `plugin-data.ts:1041` 产出 `declaration.<reason>`（如 `declaration.invalid-path`）。
  2. **告警类错误码前缀不一致**：§5.11 列出 `declaration.unknown-key`、`declaration.field-ignored`、`declaration.pattern-ignored`；运行时 `plugin-data.ts:1004-1008` 带 `declaration.` 前缀；但 `doctor.ts:209,219,231` 和 `check-plugin-data-declaration.mjs:78,181` 产出 `unknown-key`、`pattern-ignored`、`field-ignored`（不带前缀）。
  3. **离线脚本产出重复诊断**：`check-plugin-data-declaration.mjs` 在 `validateList()` 将未知键/非法字段推入 `errors`（`severity: 'error'`），随后第 164–170 行又调用 `parseDeclaredAreas()` 将同一字段推入 `warnings`（`severity: 'warning'`），第 172–187 行把两者合并进 `diagnostics`，导致同一个拼写错同时出现两条 `diagnostics`。
  4. **旧宿主无 `absoluteFsOf` 时缺少结构化诊断**：`plugin-data.ts:1480-1484` 仅推送人类可读告警 `adapter.pluginDataAbsoluteUnsupported`，未调用 `this.pushDiagnostic()`。
- **预期行为**：三端（运行时、离线脚本、`dcm doctor`）应按 §5.11 产出完全一致的稳定 `code`，不重复产出同一问题，且宿主门面缺失同样产出机器可读诊断。
- **差异及其影响**：协议明确声明“消费方应按稳定 `code` 判定，不依赖自然语言 `message`”，当前三端 `code` 不一致会导致自动化工具/CI 无法用同一套码表消费三端输出。
- **可复现条件**：对含未知键或 `invalid-path` 的 `package.json` 分别运行 `PluginDataAdapter.export()`、`node scripts/check-plugin-data-declaration.mjs --json` 和 `dcm doctor --json`，比对输出 `diagnostics[].code` 即可复现。
- **建议修复方向**：在 `src/core/plugin-data-registry.ts` 中集中定义诊断码常量并供三端共用（明确统一是否带 `declaration.` 前缀并同步 §5.11）；`check-plugin-data-declaration.mjs` 对已在 `validateList` 报 `error` 的字段去重；为 `pluginDataAbsoluteUnsupported` 补充 `position.absolute-unsupported`（或约定码）诊断。

---

### [P1-05] 离线校验器忽略区域上限/告警溢出，且运行时与 `dcm doctor` 静默放行 `resolve` 对象内的未知键

- **严重程度**：**P1**（离线门禁漏检 + 未知键静默接受）
- **问题分类**：实现缺陷
- **对应协议章节**：§5.1(3)、§5.9（单包 100 上限）、§5.11
- **涉及文件及行号**：
  - [doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts#L187-L238)
  - [check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs#L164-L189)
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L2078-L2089)
- **实际代码行为**：
  1. `doctor.ts:187-237` 与 `check-plugin-data-declaration.mjs:164-170` 调用 `parseDeclaredAreas()` 后，**完全未读取 `parsed.areasTruncated` 与 `parsed.warningsOverflow`**。
     - 当单个插件声明超过 100 个区域时，`parseDeclaredAreas()` 截断第 101+ 条，但 `doctor.ts` 与 `check-plugin-data-declaration.mjs` 不报任何 `area-cap-exceeded` 错误/告警，且第 101+ 条的语义约束（`duplicate-id`、`id-required`、`child-excluded-by-parent`）全部被跳过。
     - 当声明包含超过 20 条非法可选字段/模式时，`parseDeclaredAreas()` 截断 `warnings` 至 20 条，`doctor.ts` 静默丢失第 21+ 条错误。
  2. `parseDeclaredAreas()`（`plugin-data-registry.ts:2078-2089`）仅读取 `rec.resolve.from` 与 `rec.resolve.key`，**未遍历 `Object.keys(rec.resolve)` 检查未知键**。因此 `resolve: { "from": "a.json", "key": "k", "nested": true }` 在运行时和 `dcm doctor` 下均**完全静默通过**（0 告警、0 错误），而 Schema（`schema.json:35`, `additionalProperties: false`）与 `check-plugin-data-declaration.mjs:133` 将其判为错误。
- **预期行为**：
  - 离线校验器必须检出超过单包 100 区域上限的声明并报 `declaration.area-cap-exceeded`；`doctor.ts` 不得静默丢弃超过 20 条的校验错误。
  - `resolve` 对象内的未知键在运行时必须产出 `declaration.unknown-key` 告警，在 `dcm doctor` 中必须报 `error`。
- **差异及其影响**：违背 §5.1(3)“绝不静默接受未知键”与 §5.11“发布前通过离线校验器”的门禁承诺。
- **可复现条件**：
  1. 构造含 105 个合法区域的 `package.json`，运行 `dcm doctor` 与 `check-plugin-data-declaration.mjs`，均输出 `ok: true`、`0 errors`。
  2. 构造含 `"resolve": { "from": "cfg.json", "key": "dir", "extra": 1 }` 的 `package.json`，运行 `dcm doctor` 与 `PluginDataAdapter.export()`，均无任何错误或告警。
- **建议修复方向**：在 `parseDeclaredAreas()` 中补充 `rec.resolve` 的未知键检查（记录到 `warningSink`）；在 `doctor.ts` 与 `check-plugin-data-declaration.mjs` 中消费 `parsed.areasTruncated` 与 `parsed.warningsOverflow`（或为离线模式放开 `MAX_DECLARED_WARNINGS` 上限）。

---

### [P2-01] Linux/macOS 上 POSIX `absolute` 区域在插件卸载后残留检测失效，且漂移台账上限低于声明上限

- **严重程度**：**P2**（跨平台功能缺陷与容量边界不一致）
- **问题分类**：实现缺陷
- **对应协议章节**：§5.9（插件卸载后的残留可见性、单包 100 上限）
- **涉及文件及行号**：
  - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1138-L1149)
  - [plugin-data-drift.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-drift.ts#L23-L28)、[plugin-data-drift.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-drift.ts#L49-L50)
- **实际代码行为**：
  1. `DeclaredAreaRecord` 未记录 `root` 字段；POSIX 绝对路径（如 `/mnt/data/media`）存入 `area.relPath` 时无前导 `/`（`"mnt/data/media"`）。`unclaimedAreaExistsOnDisk()`（`plugin-data.ts:1140`）仅当 `relPath` 匹配 `/^[A-Za-z]:\//` 或以 `/` 开头时才按绝对路径检查磁盘，否则走 `ctx.homeFs.exists("mnt/data/media")`（即检查 `~/mnt/data/media`）。
  2. `LEDGER_MAX_AREAS = 50`（`plugin-data-drift.ts:50`）低于 `MAX_DECLARED_AREAS_PER_PACKAGE = 100`；`LEDGER_MAX_PACKAGES = 200` 低于 `MAX_DECLARED_PACKAGES = 300`。
- **预期行为**：插件卸载后，无论其声明区域在 Windows 还是 POSIX 的绝对路径下，只要目录仍在磁盘上，导出报告都应保留残留可见提示；单包合法上限（100）内的所有区域都应被台账覆盖。
- **差异及其影响**：在 Linux/macOS 上，使用 `allowOutsideHome: true` 的插件被卸载后，即使 `/mnt/data/media` 仍存有大量用户数据，下一次导出也会误判其“已清理”并将其从台账删除，静默丢失残留提示。
- **可复现条件**：在 Linux/macOS 上安装含 `allowOutsideHome: true` 且解析到 `/tmp/ext-data` 的插件，导出一次写入台账后卸载该插件（保留 `/tmp/ext-data`），再次导出时不会产生 `pluginDataDriftUnclaimed` 提示。
- **建议修复方向**：在 `DeclaredAreaRecord` 中增加可选 `root?: PluginDataRoot` 字段（兼容旧台账缺省 `osHome`），`unclaimedAreaExistsOnDisk()` 按 `area.root === 'absolute'` 显式调用 `storedAbsoluteToOsPath()`；将 `LEDGER_MAX_AREAS` 对齐至 `100`、`LEDGER_MAX_PACKAGES` 对齐至 `300`。

---

### [P2-02] `env` 空字符串/纯空白元素与 `label` 空白/控制字符在三端校验口径不一致

- **严重程度**：**P2**（边界条件与三端校验不一致）
- **问题分类**：实现缺陷
- **对应协议章节**：§2.3、§2.6、§5.11
- **涉及文件及行号**：
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L1886-L1905)
  - [plugin-data-declaration.schema.json](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.schema.json#L79-L83)、[plugin-data-declaration.schema.json](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.schema.json#L100-L106)
- **实际代码行为**：
  - `collectEnvNames()`（第 1898–1900 行）遇到 `""` 时静默跳过不告警，遇到 `"   "` 时原样保留不告警；导致 `dcm doctor` 对 `env: ["", "   "]` 返回 `ok: true`，而 `check-plugin-data-declaration.mjs:123` 报错，Schema 对 `""` 报错、对 `"   "` 放行。
  - Schema 对 `label` 仅设 `minLength: 1, maxLength: 40`，未拒绝 `"   "` 或含 `\n`/`\u0000` 的控制字符，而运行时与 `check-plugin-data-declaration.mjs:95` 均拒绝。
- **预期行为**：三端对 `env` 元素与 `label` 的合法性判定保持一致。
- **差异及其影响**：含 `env: [""]` 或 `label: "   "` 的声明在不同校验工具间表现不一致。
- **可复现条件**：对 `env: ["", "   "]` 或 `label: "   "` 分别运行 Schema、`check-plugin-data-declaration.mjs`、`dcm doctor`。
- **建议修复方向**：`collectEnvNames()` 对 `item.trim() === ''` 发出 `env` 项告警并丢弃；Schema 为 `label` 补充 `pattern: "^(?=.*\\S)[^\\u0000-\\u001f\\u007f]+$"`，为 `env.items` 补充 `pattern: "^\\S.*$"`（或不含空白）。

---

### [P2-03] `declaredSnapshot()` 缓存键漏 `osHomeDir`、`reservedDeps` 存在并发竞态、`resolve` 诊断被展示上限截断

- **严重程度**：**P2**（并发隔离与边界可观测性缺陷）
- **问题分类**：实现缺陷
- **对应协议章节**：§5.6、§5.11
- **涉及文件及行号**：
  - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L359)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L574-L584)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L683-L709)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L974)
- **实际代码行为**：
  1. `declaredSnapshot()` 第 974 行缓存键为 `ctx.homeDir + '|' + declaredProfileName(ctx.profile)`，未包含 `osHomeDirOf(ctx)`，而快照结果中的 `applyPosition()` 强依赖 `osHomeDirOf(ctx)`。
  2. `this.reservedDeps`（第 359/574/584 行）存放在适配器实例字段而非 `CollectScope` 上，与同文件第 261 行（审计 P2-7）禁止用实例字段传话的并发隔离设计相违背。
  3. `applyPosition()` 第 683–709 行（及 751–770 行）将 `positionDiagnostics.push(...)` 放在 `if (resolveWarnings.length < MAX_DECLARATION_WARNINGS)` 内，导致第 21 条及以后的 `resolve.unsafe-path`（`severity: 'error'`）结构化诊断被静默丢弃（对比第 1040 行 `declDiagnostics` 刻意完整保留所有 `error` 级诊断）。
- **预期行为**：缓存键覆盖全部影响因素；单次调用状态全部隔离在 `CollectScope` 中；`error` 级结构化诊断不被 20 条展示上限丢弃。
- **差异及其影响**：多 `osHomeDir` 切换测试/宿主调用在 5 秒内会命中过期位置解析；并发导出不同 profile 时 `reservedWarnings()` 可能误报未授权预留包；大量 `resolve` 失败时自动化消费方漏掉 `resolve.unsafe-path` 安全错误。
- **可复现条件**：同一 `PluginDataAdapter` 实例 5 秒内传入不同 `osHomeDir` 的 `ctx`；或单个插件配置 21 个 `resolve` 区域且第 21 个为符号链接 `unsafe-path`。
- **建议修复方向**：`memoKey` 追加 `'|' + osHomeDirOf(ctx)`；将 `reservedDeps` 移入 `CollectScope`；将 `positionDiagnostics.push(...)` 移出 `if (resolveWarnings.length < MAX_DECLARATION_WARNINGS)` 之外。

---

### [P2-04] 若干运行时边界语义与诊断精细度偏差（`required` 空目录、非数组 `dataDirs`、跨机绝对路径提示、`resolve` 非字符串值）

- **严重程度**：**P2**（边界语义与用户可诊断性偏差）
- **问题分类**：实现缺陷
- **对应协议章节**：§2.7、§2.10、§4、§5.6、§5.7
- **涉及文件及行号**：
  - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L963-L966)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1635-L1647)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts#L1981-L1992)
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L1950-L1951)
- **实际代码行为**：
  1. `required: true` 判据为 `areaPushed === 0`（`plugin-data.ts:1635`），未检查目录本身是否存在。目录真实存在但为空、或文件全被 `exclude`/`include`/敏感规则过滤时，仍报 `area.required-missing`。
  2. `dsh.dataDirs` 写成非数组（如 `"foo"`、`{}`）或空数组 `[]` 时，`parseDeclaredAreas()` 第 1951 行直接返回空结果，运行时无任何告警或诊断（而离线校验器报 `invalid-data-dirs`）。
  3. 跨机恢复绝对路径不一致时，`analyzeImport()` 第 1990 行统一报通用 `adapter.pluginDataPathNotAllowed`（“路径不在允许范围内”），未区分“换机器后路径对不上”（§4 失败表）。
  4. `readResolveValue()` 第 964 行对配置文件中非字符串键值（如 `123`、`true`、`{}`）返回 `reason: 'empty'` 而非 `reason: 'invalid-value'`。
- **预期行为**：仅当目录/文件不存在时触发 `area.required-missing`；非法形状的 `dsh.dataDirs` 在运行时可见诊断；跨机绝对路径不一致给出明确原因提示；非字符串 `resolve` 键值报 `resolve.invalid-value`。
- **差异及其影响**：空目录或全过滤目录误报缺失会误导用户环境异常；写错 `dsh.dataDirs` 类型在运行时无提示；排错体验弱于文档承诺。
- **可复现条件**：创建空目录并声明 `required: true` 导出；或在 `package.json` 写 `"dsh": { "dataDirs": "bad" }` 运行导出；或在 `config.json` 写 `{ "mediaPath": 123 }` 触发 `resolve`。
- **建议修复方向**：`required` 结合 `facade.exists(scanRoot)` 判定目录是否真正缺失；`parseDeclaredAreas` 对 `raw !== undefined && (!Array.isArray(raw) || raw.length === 0)` 产出诊断；`readResolveValue` 将 `typeof raw !== 'string'` 归为 `invalid-value`。

---

### [P2-05] `FileCollectionAdapter` 预览体积预取未按 `PluginDataAdapter` 多根切换门面

- **严重程度**：**P2**（多根预览边界缺陷）
- **问题分类**：实现缺陷
- **对应协议章节**：§5.2（三种根隔离）
- **涉及文件及行号**：
  - [file-collection.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/file-collection.ts#L465-L477)
- **实际代码行为**：
  - 基类 `FileCollectionAdapter.collect()` 在 `mode === 'size'` 且候选文件数 > 1 时，直接并发调用 `ctx.fs.statInfo(rel)` / `ctx.fs.statSize(rel)` 预取体积。
  - 对 `PluginDataAdapter` 而言，`ctx.fs` 固定为 `$DSH_HOME`，而 `rel` 可能是 `osHome` 相对路径（如 `foo/a.json`）或 `@$/...` / `//...`。若 `$DSH_HOME` 中恰巧存在与某 `osHome` 区域同名的相对路径（例如 `$DSH_HOME/data/a.json` 与 `~/data/a.json`），预览会误取 `$DSH_HOME` 下的文件大小与 mtime，不再调用 `PluginDataAdapter.readMember()`。
- **预期行为**：预览 `stat` 必须与 `readMember()` 使用同一套按根切换后的门面。
- **差异及其影响**：正常情况下 `$DSH_HOME` 不含同名路径时回退 `readMember()` 不会暴露，但在目录名碰撞时会导致预览体积与实际导出字节不一致。
- **可复现条件**：在 `$DSH_HOME/shared/a.txt`（100 字节）与 `~/shared/a.txt`（1000 字节）同时存在文件，声明 `osHome` 区域 `path: "shared"`（至少 2 个文件），调用 `PluginDataAdapter.preview()`，预览报告的 `sizeBytes` 为 `$DSH_HOME` 文件的大小。
- **建议修复方向**：在 `FileCollectionAdapter` 中提供可覆写的 `prefetchStat(ctx, rel)` 钩子（或在 `PluginDataAdapter` 中覆写它按 `splitRootRef` 切换门面 / 禁用基类单根预取）。

---

### [P3-01] `dcm doctor` 嵌套子项行号缺失、无效 `allowOutsideHome` 提示未实现、`lib*` 禁区列举不全及 `env` 文档轻微歧义

- **严重程度**：**P3**（低风险体验与文档细节改进）
- **问题分类**：实现缺陷 / 文档歧义
- **对应协议章节**：§2.6、§2.12、§4
- **涉及文件及行号**：
  - [doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts#L106-L127)
  - [plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts#L575-L582)
  - [plugin-data-declaration.md](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.md#L225-L236)、[plugin-data-declaration.md](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.md#L391)
- **实际代码行为**：
  1. `doctor.ts` 中 `findItemIndex()` 与 `findItemIndexByPath()` 仅遍历顶层 `rawItems`，对 `children` 嵌套子项的报错/告警 `index` 恒为 `0`。
  2. §4 失败表列出“该字段在此声明上没有作用 | 写了 `allowOutsideHome` 但没有 `env`/`resolve`”，但离线校验器与运行时均未实现此提示。
  3. `FORBIDDEN_ABSOLUTE_SEGMENTS` 仅静态列举 `lib`、`lib32`、`lib64`，未覆盖 `libx32`、`libexec` 等同名前缀（§2.12 写“含 `lib32`/`lib64` 这类同名前缀”）。
  4. §2.6 对 `env: ["VAR1", "VAR2"]` 中 `VAR1` 非空且等价默认路径时“是否继续检查 `VAR2`”存在轻微措辞歧义（第 225 行写“第一个非空变量定胜负”，第 234 行写“等价默认路径则视为未覆盖”；代码 `plugin-data.ts:1343` 在 `sameAsDefault` 时继续检查后续变量）。
- **预期行为**：嵌套子项给出准确定位路径；无 `env`/`resolve` 的 `allowOutsideHome: true` 在离线校验器给出 `warning`；`lib*` 与 `env` 文档表述与实现精确一致。
- **差异及其影响**：不影响核心安全性与功能正确性，但影响插件作者排错体验与规范严谨度。
- **可复现条件**：在 `children` 第 2 项中写非法 `id` 并运行 `dcm doctor`，输出“第 0 条”。
- **建议修复方向**：为 `doctor.ts` 增加递归位置追踪（如 `dataDirs[0].children[1]`）；在 `doctor.ts` / `check-plugin-data-declaration.mjs` 补充 `allowOutsideHome` 无 `env`/`resolve` 的 `warning`；`isForbiddenAbsolutePath` 增加 `^lib` 或补全 `libx32`/`libexec`；澄清 §2.6 中等价默认路径对后续 `env` 变量的影响。

---

## 4. 测试缺口

现有 12 套测试（159 个用例）对基础功能、黄金向量与安全回归覆盖较好，但针对本次审计暴露的问题存在以下关键测试缺口：

1. **祖先段符号链接/Junction 穿透测试（对应 P0-01）**：
   - *缺失场景*：
     - 离线 `restore()` 对 `targetRoot: 'absolute'` 目标，其父目录或祖先目录是指向系统禁区（或隔离外部目录）的 symlink/junction。
     - `PluginDataAdapter.export()` 扫描 `osHome` / `dshHome` / `absolute` 区域时，区域路径的**祖先目录**是 symlink/junction（含指向 `osHome` 内部的 symlink）。
     - `PluginDataAdapter.analyzeImport()` / `applyItem()` 向尚未创建的 `absolute` 子目录写入，而其已存在的祖先目录是指向禁区的 symlink/junction。
   - *推荐测试方式*：在 `tests/conformance/data-dirs-mvp.test.ts` 与 `src/core/restore.test.ts` 中使用真实临时目录 + `fs.symlink(..., 'junction' | 'dir')` 构造祖先链接用例，断言导出跳过并产 `scan.unsafe-path`、恢复/导入拒绝且 0 字节写入。
2. **三端（Schema / `check-plugin-data-declaration.mjs` / `dcm doctor` / 运行时）一致性矩阵测试（对应 P1-01、P1-04、P1-05、P2-02）**：
   - *缺失场景*：
     - 含反斜杠 `\` 的 `path`/`include`/`exclude` 在四端一致拒绝。
     - `resolve` 对象含未知键（`{ from, key, extra: 1 }`）在四端一致报错/告警。
     - 超过 100 区域、超过 20 条告警的 `package.json` 在 `dcm doctor` 与 `check-plugin-data-declaration.mjs` 下校验行为。
     - `env: ["", "   "]` 与 `label: "   "` 在四端一致性。
     - 三端产出的 `diagnostics[].code` 逐一比对 §5.11 规范码表且无重复项。
   - *推荐测试方式*：在 `src/schema/plugin-data-declaration-schema.test.ts` 中新增共享向量表，将同一批合法/非法 manifest 同时喂给 Schema 正则/校验器、`validateDeclarationManifest()`、`inspectDeclaredManifest()` 和 `parseDeclaredAreas()` 断言结果与 `code` 一致。
3. **GUI 入口 `PluginsAdapter.relatedAreasOf` 与 `PluginDataAdapter` 一致性测试（对应 P1-02）**：
   - *缺失场景*：插件声明含 `env`、`resolve`、未授权外部路径、`resolve.unsafe-path` 或真实路径符号链接重叠时，比对 `PluginsAdapter` 产出的 `relatedAreas` 与 `PluginDataAdapter` 产出的区域集合及单元 ID。
   - *推荐测试方式*：在 `src/adapters/plugin-data-packages.test.ts` 或 `tests/conformance/data-dirs-mvp.test.ts` 中新增双适配器一致性测试。
4. **POSIX 大小写敏感路径与 POSIX 绝对路径卸载残留测试（对应 P1-03、P2-01）**：
   - *缺失场景*：
     - `resolveAreaPosition(area, '/home/Alice/data', '/home/alice', 'linux')` 不得判定为 `osHome` 内。
     - Linux/macOS 形态绝对路径（`root: 'absolute'`, `relPath: 'mnt/data/media'`）记录到漂移台账并在插件卸载后触发 `unclaimedAreaExistsOnDisk()` 验证。
   - *推荐测试方式*：在 `src/core/plugin-data-registry.test.ts` 与 `src/adapters/plugin-data-improvements.test.ts` 中补充跨平台单测。
5. **`FileCollectionAdapter` 预览多根同名路径碰撞与并发 `reservedDeps` 测试（对应 P2-03、P2-05）**：
   - *缺失场景*：`$DSH_HOME` 与 `osHome` 存在同名相对路径文件时的 `preview()` 体积准确性；同一实例切换 `osHomeDir` 的 TTL 缓存隔离；并发双 profile 导出时的 `reservedWarnings` 隔离；21+ 条 `resolve` 失败时 `resolve.unsafe-path` 诊断保留。
   - *推荐测试方式*：在 `src/adapters/plugin-data.test.ts` 中补充定向回归用例。

---

## 5. 修复计划（按 P0 → P1 → P2 → P3 排序）

### 阶段 1：P0 阻断级安全修复（发布前必须完成）

1. **修复 P0-01（祖先段 `lstat` 与离线恢复 `absolute` 真实路径禁区围栏）**
   - **修改文件**：
     - [target-safety.ts](file:///d:/Projects/personal/dsh-config-manager/src/utils/target-safety.ts)
     - [restore.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/restore.ts)
     - [target-fence.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/target-fence.ts)
     - [plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)
   - **修改逻辑**：
     - 在 `target-safety.ts` 新增逐段 `lstatSync` 校验工具（拒绝任一已存在祖先段或目标为 symlink/junction，非 ENOENT 错误 fail-closed）。
     - `restore.ts:assertPlanTargetsSafe()` 对 `targetRoot === 'absolute'` 补齐祖先 `realpath` 禁区校验（调用 `isForbiddenAbsolutePath`）与逐段 `lstat` 检查。
     - `plugin-data.ts:absoluteAreaSafetyError()` 与 `listRelPaths()`（`osHome`/`dshHome`/`absolute`）统一接入祖先段 `lstat` 校验，且 `absolute` 目录尚不存在时同样对最近已存在祖先做 `realpath` 禁区校验。
   - **依赖关系**：无前置依赖，应最先落地。
   - **回归测试要求**：补齐“测试缺口 #1”，并在 Windows（junction）与 POSIX（symlink）语义下验证 `npm run typecheck` + `npm test`。

### 阶段 2：P1 协议一致性与边界修复

1. **修复 P1-01（反斜杠 `\` 严格拒绝）**
   - **修改文件**：[plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts)、[check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs)
   - **修改逻辑**：声明入口校验 `path`、`include`、`exclude` 时拒绝包含 `\` 的原始字符串（与 `normalizeResolveFrom` 及 JSON Schema 对齐）。
   - **依赖关系**：需核对现有单测中是否有依赖 `normalizeHomeRel` 折算反斜杠的内部调用点（若内部需要折算，保留独立内部函数，声明路径校验专用严格函数）。
   - **回归测试要求**：三端对 `"a\\b"` 统一返回 `invalid-path` / `pattern-ignored`。

2. **修复 P1-03（`resolveAreaPosition` 与 `isForbiddenAbsolutePath` 平台大小写语义）**
   - **修改文件**：[plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)
   - **修改逻辑**：传入 `platform` 参数（默认 `process.platform`），仅在 `platform === 'win32'` 或 Windows 盘符路径下执行大小写折叠。
   - **依赖关系**：无。
   - **回归测试要求**：补齐 Linux 下 `/home/alice` vs `/home/Alice/data` 单测。

3. **修复 P1-04 & P1-05（三端诊断码统一、离线超限检查、`resolve` 未知键检查）**
   - **修改文件**：[plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)、[check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs)、[doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts)、[plugin-data-declaration.md](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.md)（如需同步规范码表）
   - **修改逻辑**：
     - 统一三端 `DataDirDiagnostic.code` 命名；消除 `check-plugin-data-declaration.mjs` 重复诊断；为 `pluginDataAbsoluteUnsupported` 补充诊断码。
     - `parseDeclaredAreas()` 增加 `rec.resolve` 未知键检查。
     - `doctor.ts` 与 `check-plugin-data-declaration.mjs` 消费 `areasTruncated` 与 `warningsOverflow`。
   - **依赖关系**：建议与 P1-01、P2-02 合并为一轮校验器对齐提交。
   - **回归测试要求**：补齐“测试缺口 #2”。

4. **修复 P1-02（GUI `plugins.ts` 与 `PluginDataAdapter` 共用位置求解与重叠检测）**
   - **修改文件**：[plugins.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugins.ts)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)、[plugin-data-declared.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data-declared.ts)
   - **修改逻辑**：将声明解析 + `applyPosition` + `resolveDeclaredOverlaps` + 三阶段 `detectNonParentOverlaps` 抽为共享解析函数供两处调用。
   - **依赖关系**：在 P1-03 之后落地，确保共享解析逻辑已具备正确跨平台大小写语义。
   - **回归测试要求**：补齐“测试缺口 #3”。

### 阶段 3：P2 边界条件与并发健壮性修复

1. **修复 P2-01（POSIX `absolute` 卸载残留检测与台账上限对齐）**
   - **修改文件**：[plugin-data-drift.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-drift.ts)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)
   - **修改逻辑**：`DeclaredAreaRecord` 增加可选 `root`；`unclaimedAreaExistsOnDisk` 按 `root === 'absolute'` 判定；对齐 `LEDGER_MAX_AREAS = 100`、`LEDGER_MAX_PACKAGES = 300`。
   - **依赖关系**：无。
   - **回归测试要求**：补齐 POSIX 绝对路径卸载残留单测。

2. **修复 P2-02、P2-03、P2-04、P2-05**
   - **修改文件**：[plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts)、[plugin-data-declaration.schema.json](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.schema.json)、[plugin-data.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/plugin-data.ts)、[file-collection.ts](file:///d:/Projects/personal/dsh-config-manager/src/adapters/file-collection.ts)
   - **修改逻辑**：补齐 `env` 空串/空白告警、Schema `label`/`env` 正则、`memoKey` 加 `osHomeDir`、`reservedDeps` 迁入 `CollectScope`、`resolve.unsafe-path` 诊断不受 20 条上限截断、`required` 区分“目录不存在”与“空目录”、`FileCollectionAdapter` 预览多根 `stat` 钩子。
   - **依赖关系**：无。
   - **回归测试要求**：补齐“测试缺口 #5”。

### 阶段 4：P3 体验与文档打磨

1. **修复 P3-01**
   - **修改文件**：[doctor.ts](file:///d:/Projects/personal/dsh-config-manager/src/cli/doctor.ts)、[check-plugin-data-declaration.mjs](file:///d:/Projects/personal/dsh-config-manager/scripts/check-plugin-data-declaration.mjs)、[plugin-data-registry.ts](file:///d:/Projects/personal/dsh-config-manager/src/core/plugin-data-registry.ts)、[plugin-data-declaration.md](file:///d:/Projects/personal/dsh-config-manager/docs/contracts/plugin-data-declaration.md)
   - **修改逻辑**：嵌套项路径定位、无 `env`/`resolve` 的 `allowOutsideHome` 提示、补齐 `libx32`/`libexec`、澄清 §2.6 措辞。
   - **回归测试要求**：`doctor.test.ts` 与 `plugin-data-registry.test.ts` 回归通过，且跑完 `npm run check:all`、`npm run typecheck`、`npm test`。

---

## 6. 最终结论

1. **当前实现是否符合协议？**
   - **部分符合（核心主干已落地，但存在 1 项 P0 安全违约与 5 项 P1 契约不一致）**。协议中 17 个核心要求组里，5 项完全 `PASS`、8 项 `PARTIAL`、4 项 `FAIL`（主要集中在祖先段 symlink/junction 围栏、反斜杠校验三端分裂、三端诊断码与离线校验器漏检）。
2. **是否可以认为协议已经完整落地？**
   - **尚未完整落地**。虽然大部分 MVP 功能（嵌套 `children`、父子扣除与剪枝、统一 `backup` 默认值、glob 规则、`env`/`resolve`、`allowOutsideHome` 主流程、三阶段重叠检测、目标冲突拦截）已经具备生产级实现与 159 个通过的自动化测试，但离线恢复与扫描的祖先链接防护、GUI 与核心位置解析同步、以及三端校验一致性仍有明显缺口。
3. **是否存在阻止正式发布的问题？**
   - **存在**。**P0-01**（`restore.ts` 对 `absolute` 目标的围栏被 `fenceRoot = path.dirname(abs)` 架空且缺少祖先 `realpath` 禁区校验，以及扫描期未逐段 `lstat` 祖先目录）属于明确的安全边界漏洞，必须作为发布阻断项修复；**P1-01 / P1-02 / P1-03 / P1-04 / P1-05** 也强烈建议在正式对外承诺协议稳定前一并收敛。
4. **下一步最应该修复什么？**
   - 第一优先级：立即修复 **P0-01**（统一祖先段 `lstat` 检查并补齐 `restore.ts` 对 `absolute` 目标的祖先 `realpath` 禁区围栏），补齐真实 symlink/junction 回归测试。
   - 第二优先级：统一三端校验与诊断码（**P1-01 / P1-04 / P1-05**），修复 POSIX 大小写敏感绕过（**P1-03**），并将 GUI `plugins.ts` 接入与 `PluginDataAdapter` 同源的位置求解与三阶段重叠检测（**P1-02**）。
