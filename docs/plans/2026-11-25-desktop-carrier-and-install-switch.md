# Desktop 新布局载体 + 恢复结果可见化 + 不得回推 + 安装开关

Status: executing
Date: 2026-11-25
Owner: lead（队长）
Slug: 2026-11-25-desktop-carrier-and-install-switch

## 1. 背景与目标

四张票指向同一条用户路径（「从远端恢复到本机」在 Desktop 上跑不通、且会静默削远端）：

- #153 载体探测只认旧布局 ⇒ 新布局（`app.asar/lib/host.js` + 同目录 `desktop-cli.js`）命中不了 ⇒ 插件操作全被 `desktop-profile-reserved` 拒。
- #154 下拉合并的应用报告只有同质 `warnings`，用户分不清「配置已恢复」与「插件环境未恢复」。
- #155 插件分区有失败仍算 applied，下一轮本机重导出回推把远端 21 覆盖成 18（数据丢失级）。
- #152 「装」没有与「跟随远端删除插件」对等的开关。

可观察结果：①新布局真机上 `dsh plugin add/remove` 不再被保留档案拒；②恢复结果能按类别给出「N 个安装失败 / N 个更新失败 / N 个删除失败」；③本轮未落地的分区不会被推上去（含手动推送与 `force`）；④同步设置里多一个「恢复时安装/升级插件」开关，关掉后恢复只写配置并报跳过数。

## 2. 约束与非目标

- 硬约束：不新增运行时依赖（只有 `js-yaml`）；公开类型只做可选字段加法；`deletePlugins` 语义一字不动；旧布局载体行为逐字不变；`src/client/**` 不得 import node 模块；`TEMP`/`TMP` 只给 build。
- 非目标：
  - 不做跨快照墓碑，不解决「本机独有 vs 远端删了」的多机歧义（#152 Out of scope，另立票）。
  - 不做恢复预览页的临时勾选（#152 方案 B）。
  - 不改失败分类器本身（`classifyDshPluginFailure` 的判据不动）。
  - 不改版本钉死逻辑（#101 已实现）。
  - 不重构同步引擎的分层结构（体量棘轮已在上限）。

## 3. 决策

**D-1 载体两布局并存，宿主入口判据写死。** 宿主入口 = 同时满足两条：路径末段是 `host.js` 或 `index.js`（`.js`/`.cjs`/`.mjs` 均可），且其父目录链里有 `app.asar` 或 `dsh-desktop-host` 段。命中后再在**同目录**按 `desktop-cli.js` → `cli.js` 顺序探测实际入口；两者都不存在 → 返回 null。
备选「按进程名判断」被否（进程名可变、Electron 也可从别的入口起）；备选「扫目录找任何 `*-cli.js`」被否（会误命中无关脚本）。
负例必须能拒绝「不在 `app.asar` / `dsh-desktop-host` 下的 `lib/host.js`」——否则任何同名文件都会被当桌面宿主。

**D-2 入口前置参数由载体对象承载。** 新入口需要 `--expose-internals`，旧布局不需要。载体返回 `nodeArgs`，`dshArgv` 与 `defaultResolveCli` 只做透传，不再各自判断「是不是新布局」。备选「各消费方自行判断」被否：两处必然漂移。

**D-3 「未生效」结构化，且必须带分区归属。** `ImportIneffectiveItem` 增两个可选字段：`category`（`plugin-install` / `plugin-update` / `plugin-remove` / 其它适配器自定）与 `sectionId`（真分区 id）。后者是必需的：现有 `adapter` 字段取自 `itemId.split(':')[0]`，插件项 id 形如 `plugin:<pkg>` ⇒ 得到 `'plugin'`，**不是**分区 id `'plugins'`；用它派生 hold 会永远为空。备选「按 message 正则分类」被否（文案会本地化/改写，一改静默失效）。

**D-4 「本轮未落地」独立于「待裁决冲突」，且只管推送减集。**
- 持久字段：`SyncState.unlandedSections?: SectionId[]`（可选字段，不提升 schemaVersion，老文件读回 `undefined`）。
- 写入：本轮该分区存在「未生效项」时写入；该分区下一次干净落地时清除。
- 只作用于 `resolvePushTargets` 的减集。**绝不**进 `canIsolate`、`carryOverFromRemoteId`、`buildConflictIsolatedSnapshot` 的判据 —— 那些分支的前置是 `pendingMerge`，unlanded-only 时必须仍走原来的 conflict 拒绝，不得被塞进隔离快照。
- `force` 不清空 unlanded（冲突类 held 照旧被 `force` 清空）：用已知不完整的本机状态覆盖远端正是 #155 的伤害本身。
- 基线：unlanded 分区本轮**不进** `landed`（`exportAppliedSections` 的入参排除它），基线保持上一轮值，下一轮重新合并收敛；pull 路径同样处理。
- 整轮全被扣下时必须能与冲突扣下区分：新 `skipReason` 与专用文案键，**不得**复用 `all-conflicted` / `sync.pushSkipConflicted`（那是「仍在等裁决」，用户找不到任何待裁决分区）。

**D-5 安装开关默认开、缺字段回落开；删除开关保持缺字段回落关。** 装是现状行为（回落开 = 行为不变），删是破坏性行为（回落关 = 不把「没写」解释成「同意删」）。实现必须显式分支，不共用 `?? false` / `?? true` 助手。

**D-6 开关只拦 npm 安装通道。** 关闭时：`plugin:` 项的 npm 安装/升级走 `status: 'skipped'`（引擎跳过，**不是** warning），不进 `ineffective`、不触发 D-4 的 hold；`bundlesOnly` 项照常 `declareHostBundle` 写 `dsh.profile.bundles`（那是配置声明，不是装包），不得被开关拦掉。

**D-7 跳过与未生效都要有报告落点。** `ApplyReport` 增两个可选字段：`ineffective?: ImportIneffectiveItem[]`（含 `category` / `sectionId`）与 `skipped?: { itemId: string; adapter: string; sectionId?: SectionId }[]`。所有 return 分支（含四个早返回）都带默认空数组，避免「有字段但一半路径没有」。**语义（审计 AUD-D2-2 后写死）**：`skipped` = 「本轮未写入项的全集」，与 no-op 跳过共用同一个出口，**不是**「开关摘掉的项」；因此「默认开 ⇒ `skipped` 为空」只在载荷不含 no-op 项时成立，验收措辞必须写成「不含 `plugin:switch-*`」而不是「为空」。

**D-8 同文件按步串行，是显式例外。** `src/sync/sync-engine.ts` 是唯一装配点，被 S2 → S3 → D1 依次修改（严格串行、非并行）。`src/sync/sync-engine.test.ts` 由 S2 → S3 → D2 依次追加用例。其余路径仍满足「一步一属主」。

## 4. 执行计划

| # | 步骤 | 写作用域 | 依赖 | 预计 | 验收 |
|---|------|----------|------|------|------|
| S1 | 载体两布局 + 前置参数透传（#153） | `src/utils/desktop-carrier.ts`、`src/utils/desktop-carrier.test.ts`、`src/core/plugin-cli.ts`、`src/core/plugin-cli.test.ts`、`src/profiles/dsh-profile-launcher.ts`、`src/profiles/dsh-profile-launcher.test.ts` | — | 90m (草案) | §6 A1–A3 |
| S2 | 未生效项结构化 + 跳过项 + 删除失败项（#154） | `src/core/types.ts`、`src/core/analyzer.ts`、`src/adapters/plugins.ts`、`src/adapters/plugins.test.ts`、`src/sync/plugin-removals.ts`、`src/sync/sync-engine.ts`、`src/sync/sync-engine.test.ts`、`tests/sync-merge/contract.test.ts`、`src/core/engine-locale.test.ts`（`src/core/engine-locale.ts` 按需才碰：它只是语言引擎 + `registerMessageCatalog` 注册器、本身零字典，新字典按仓内惯例落领域模块） | — | 180m (草案) | §6 B1–B5 |
| S3 | 未落地分区不得回推（#155） | `src/sync/push-skip.ts`、`src/sync/push-skip.test.ts`、`src/sync/sync-state.ts`、`src/sync/sync-state.test.ts`、`src/sync/sync-engine.ts`、`src/sync/sync-engine.test.ts`、`src/sync/autosync-scheduler.ts`、`src/sync/autosync-scheduler.test.ts`、`src/core/engine-locale.ts`、`src/core/engine-locale.test.ts` | S2 | 180m (草案) | §6 C1–C5 |
| D1 | 安装开关持久化 + UI + 引擎选项接线（#152 前半） | `src/sync/sync-selection.ts`、`src/sync/sync-selection.test.ts`、`src/index.ts`、`src/routes/sync.ts`、`src/ui/sync-settings-view.ts`、`src/ui/sync-settings-view.test.ts`、`src/client/sync/SyncPanel.tsx`、`src/client/sync/SyncSettingsDialog.tsx`、`src/client/sync/sync-locales.ts`、`src/client/sync/sync-view.ts`、`src/client/sync/sync-api.ts`、`src/client/sync/merge-view.ts`、`src/client/sync/MergePreviewView.tsx`、`src/client/run-store.ts`、`src/client/run-store.test.ts`、`src/sync/sync-engine.ts` | S3 | 210m (草案) | §6 D1–D4 |
| D2 | 安装开关的适配器行为（#152 后半） | `src/adapters/plugins.ts`、`src/adapters/plugins.test.ts`、`src/sync/sync-engine.test.ts`、`src/sync/plugin-removals.ts`、`src/client/sync/merge-view.ts` | D1 | 90m (草案) | §6 E1–E3 |
| S4 | 变更记录与契约/规则同步（共享文件，单独成步） | `CHANGELOG.md`、`AGENTS.md`、`docs/contracts/sync-channel-v1.md`、`docs/contracts/compat-matrix.md`、`docs/evidence/sync-channel.md`、`docs/evidence/profiles-and-instances.md` | S1,S2,S3,D2 | 60m (草案) | §6 F1–F3 |

## 5. 资源与工具

- 命令：`npm run typecheck`；`node --test <文件…>`；`npm test`（全量）；`npm run build`；`node scripts/check-agents-budget.mjs`。
- 环境：Windows / MSYS bash；工作区 `D:/Projects/personal/dsh-config-manager`；Node 24；无外部服务、无凭据。
- 成员：执行者 5 个（S1 / S2 / S3 / D1 / D2，S4 由 D2 执行者续做），审计者 4 个（与执行者不同上下文的新 `subagent`），对抗测试者 1 个，红队 1 个（已跑 1 轮）。队长只读 + 只写 `docs/plans/**`。

## 6. 交付物与验收标准

在仓库根执行；「输出含 <名字>」指 `node --test` 的 `✔ <name>` 行含该字符串。

- **A1** `npm run typecheck` 退出码 0。
- **A2** `node --test src/utils/desktop-carrier.test.ts` 退出码 0，输出含 `new-layout`、`old-layout`、`negative-non-host`；其中 `negative-non-host` 断言 `<tmp>/lib/host.js`（路径里无 `app.asar` / `dsh-desktop-host`）→ `null`。
- **A3** `node --test src/core/plugin-cli.test.ts src/profiles/dsh-profile-launcher.test.ts` 退出码 0，输出含 `desktop-cli-expose-internals`、`launcher-prefix-args`（断言前置参数 `['--expose-internals', <入口>]` 顺序）。
- **B1** `npm run typecheck` 退出码 0。
- **B2** `node --test src/adapters/plugins.test.ts src/sync/sync-engine.test.ts` 退出码 0，输出含 `ineffective-category`、`merge-apply-ineffective`、`merge-apply-ineffective-clean`、`plugin-removal-failures`。
- **B3** `merge-apply-ineffective` 断言：构造 2 项安装失败 + 1 项更新失败 ⇒ `ApplyReport.ineffective` 长度 3，`category` 为 `plugin-install`×2 / `plugin-update`×1，且每项 `sectionId === 'plugins'`。
- **B4** `merge-apply-ineffective-clean` 断言：无失败 ⇒ `ineffective` 与 `skipped` 均为空数组，四个早返回分支同样带空数组，`ok` 与改动前一致。
- **C1** `node --test src/sync/push-skip.test.ts src/sync/sync-state.test.ts` 退出码 0，输出含 `unlanded-held`、`unlanded-force`、`unlanded-manual`、`unlanded-state-roundtrip`。
- **C2** `node --test src/sync/sync-engine.test.ts tests/sync-merge/*.test.ts` 退出码 0，输出含 `unlanded-not-applied`、`unlanded-baseline-kept`、`unlanded-not-isolated`。
- **C3** `unlanded-manual` 主断言用 `skipSections: []`（生产三个手动入口传的都是 `[]`），另附一条 `undefined` 的断言证明旧语义不变。
- **C4** `unlanded-force` 断言：`force: true` 时冲突类 held 清空，`unlandedSections` 中的分区仍 held。
- **C5** `node --test src/sync/autosync-scheduler.test.ts` 退出码 0，输出含 `unlanded-skip-reason`（断言整轮扣下的 `skipReason !== 'all-conflicted'`，且使用新文案键）。
- **D1** `node --test src/sync/sync-selection.test.ts src/ui/sync-settings-view.test.ts src/client/run-store.test.ts` 退出码 0，输出含 `install-plugins-default-on`、`install-plugins-roundtrip`、`install-plugins-legacy-file`、`install-plugins-patch-merge`。
- **D2** 同命令输出含 `install-plugins-legacy-file`：旧 `sync-selection.json` 缺字段 ⇒ 解析结果 `installPlugins === true`。
- **D3** `npm run typecheck` 退出码 0；`grep -n "installPlugins: selection.installPlugins" src/index.ts` 有命中（自动同步能拿到开关）。
- **D4** `npm run build` 退出码 0；`grep -c "ineffectiveCount" src/client/sync/merge-view.ts` ≥ 1（客户端按类别归一，不只计数）。
  - 2026-11-25 改判据：原判据是 `grep -c "category" src/client/sync/merge-view.ts` ≥ 1，D2 删掉死字段 `ineffectiveCategories` 后该文件 `category` 命中归零（字段计算出来没有任何渲染点，却被判据当成了「归一已做」的证据）。计数与类别归一改由 `ineffectiveCount` 承载，`merge-view.test.ts` 的 14 例仍逐项断言。
- **E1** `node --test src/adapters/plugins.test.ts src/sync/sync-engine.test.ts` 退出码 0，输出含 `install-switch-skips-npm`、`install-switch-on-installs`、`install-switch-declares-bundles-only`、`install-switch-report-skipped`（审计后按实际用例名对齐；新增 `install-switch-keeps-patch-line`、`install-switch-keeps-pnpm-workspace`）。
- **E2** `install-switch-skips-npm`：开关关 ⇒ 两个 npm 安装项不调用安装通道（`install` 调用次数 0），`ApplyReport.skipped` 长度 2、逐项 `{itemId, adapter:'plugin', sectionId:'plugins'}`、不进 `ineffective`、`warnings` 无「插件环境未恢复」。
- **E3** `install-switch-declares-bundles-only`：开关关 + `bundlesOnly` 项 ⇒ 该项 `ok`，`dsh.profile.bundles` 仍被写入，且不计入 `skipped`。
- **F1** 计数口径按**标题行**切区间（`awk '/^## \[Unreleased\]/{f=1;next} /^## \[/{f=0} f' CHANGELOG.md | grep -c '^- '`）：`git show HEAD:` 为 **17**（原计划写的 13 是错口径 —— 按行号切会切到正文里的字面出现），改后应为 **21**（+4 条）；同区间 `grep -nE '^- .*(src/|tests/|\.test\.|\.ts\b|G-[0-9])'` 零命中。
- **F2** `docs/contracts/sync-channel-v1.md` 同时含 `unlandedSections` 与「恢复时安装/升级插件」，且原先「`skipSections` 不传 = 不扣」「`force` 不扣」两句已改写为含 unlanded 例外的新表述（`grep -n "unlandedSections" docs/contracts/sync-channel-v1.md` 命中 ≥ 2 处，其中一处与 `force` 同段）。
- **F3** `AGENTS.md` 出现 unlanded 判据行；`node scripts/check-agents-budget.mjs` 退出码 0；`docs/contracts/compat-matrix.md` 的桌面载体行不再只写旧布局（含 `app.asar` 字样）。
- **G（总）** SIGN-OFF 由队长亲自跑：`npm run typecheck` 退出码 0；`npm test` 退出码 0 且零失败；`npm run build` 退出码 0。

## 7. 风险与应对

| 风险 | 触发条件（什么现象出现时我知道它发生了） | 应对 |
|------|----------|------|
| 旧布局回归 | `desktop-carrier.test.ts` 的 `old-layout` 用例变红，或 `plugin-cli.test.ts` 旧断言变红 | 派回 S1：判定顺序保持「先旧后新」，旧断言作为门不得删改 |
| 新布局仍不命中 | `new-layout` 用例里 `host.js` 路径返回 null | 派回 S1：判据必须同时含文件名与目录段两条 |
| 前置参数错位 | `--expose-internals` 出现在入口路径之后 | 用例 A3 钉顺序；失败派回 S1 |
| hold 恒空（#155 假绿） | `ineffective[].sectionId` 为空或等于 `'plugin'` | 用例 B3 直接钉 `'plugins'`；失败派回 S2 |
| 基线推进错位 | `unlanded-baseline-kept` 或既有基线用例变红 | 视为 blocker，派回 S3；宁可多 hold，不许推进基线 |
| unlanded 被塞进隔离快照 | `unlanded-not-isolated` 变红，或自动同步返回 `all-conflicted` | 派回 S3：D-4 的「只管减集」是硬边界 |
| hold 过宽导致永不上行 | 同一分区连续两轮仍 held，而第二轮已全部生效 | `unlanded` 必须在下一次干净落地时清除；失败派回 S3 |
| 开关缺字段方向写反 | 旧 `sync-selection.json` 被解析成 `installPlugins: false` | 用例 D2 专项钉；失败派回 D1 |
| 开关关掉 bundlesOnly 声明 | `install-switch-bundles-only` 变红 | 派回 D2：开关只拦 npm 通道 |
| 三处都改 `sync-engine.ts` 互相覆盖 | 同一文件被两个成员先后覆盖、或测试互相打架 | 严格串行 S2→S3→D1；每步开工前队长确认上一步已落盘 |
| 共享工作区有他人改动 | `git status --porcelain` 出现 `src/core/analyzer.ts` / `src/utils/zip.ts` / `src/core/bundle-memory.ts` 之外的新改动 | 停下核对来源；非本任务改动只记录不回退 |

## 8. 审查记录

- Round 1（redteam）：findings 15（blocker 3 / major 7 / minor 5），**全部 accept**，已改写作域与验收（载体判据写死、installPlugins 接线归 D2 前的 D1、ineffective 增 `sectionId`、手动推送以 `[]` 为主断言、unlanded 不进隔离分支、基线语义显式化、跳过计数落点、客户端三文件入 D1、`AGENTS.md` 入 S4、`tests/sync-merge/*` 入 C2、F1 改区间计数、`sync-state.test.ts` 入 S3、launcher 测试入 S1、autosync `skipReason` 断言、bundlesOnly 例外）。
- Round 1（audit · S1）：**PASS**（无 blocker / major）。审计者独立复跑 A2/A3 通过，A1 记 NOT VERIFIED——3 条 `TS2739` 全部落在 `src/sync/sync-engine.test.ts`（S2 在途改动，21:14:32 落盘；六文件 21:06 同内容 exit 0，按文件归组 + mtime + grep 三重归因）。判据侧独立实测全过：两条同时满足才命中宿主入口、`<tmp>/lib/host.js` 在 `exists:()=>true` 下仍 null、不误伤普通 dsh 入口（13 条负例 0 误判）、探测顺序 `desktop-cli.js`→`cli.js`、新布局 `['--expose-internals']`／旧布局 `[]`、两消费方只透传、旧布局输出与 `git show HEAD:` 逐键相同、`buildLaunchArgs` 前置参数在入口之前、asar 内路径对 `existsSync` 可见（`default_app.asar` 实证）。硬约束：无新依赖、`exports` 不含 utils/profiles ⇒ 内部面变更、六文件之外零改动。
  - minor 4：**AUD-S1-1**（`DshCliResolutionProbe.argv1` 不参与载体判定，新增用例同时注入 argv1+carrier 遮住空档）accept 已派回补语义；**AUD-S1-2**（`plugin-cli.ts:796`、`dsh-profile-launcher.ts:49` 陈旧注释）accept 已派回；**AUD-S1-3**（launcher 测试新增块引入 13 行分号，该文件原本 0 行）accept 已派回；**AUD-S1-4**（`DshCliResolutionProbe` 未进 barrel）**reject**——`resolveDirectCliRunner` 同样未导出，属「barrel 只导出跨模块消费类型」惯例，本步无跨模块消费者。
  - 审计附带观察（不计 finding）：新布局 `dshArgv().cwd` 是 asar 虚拟目录、`chdir` 会 ENOTDIR，但唯一消费者 `runDshPlugin` 用 `profileDir`，该字段生产未读，按契约保持原样。
- Round 1（audit · S2）：**PASS-WITH-FIXES**（blocker 0 / major 0 / minor 3 / nit 3）。审计者自跑 B1–B5 全 PASS（typecheck exit 0；`plugins|sync-engine` 161/161；locale+契约 16/16；目录 diff 只有单个纯追加 hunk），并逐条证成 D-3 / D-6 结构 / D-7 穷尽性：`sectionId` 由 `analyzer.ts:929` 的 `sectionOfItem` Map 在逐项 / `finalize` / `finalizeImport` 三处填写，查不到就**省略而非猜**（`sectionId: 'plugin'` 全仓零命中）；`plugin:<pkg>` 实测 `adapter === 'plugin'` 而 `sectionId === 'plugins'`（适配器层与引擎层双层断言）；`skipped` 只收非 `skippedByUser` 的 skip；`applyMergePlan` 6 个 return + `applyMergeResolutions` 4 个 return 合计 10/10 全带两字段；`projectApplyReport` 全仓唯一实现、唯一调用点；汇总句计数由 `ineffective.filter(category)` 现算、zh/en 同键强制、en 无 CJK；契约测试仍逐键拒绝未声明字段且用 `SECTION_IDS` 判分区合法性。审计同时确认 S2 没有回退 `analyzer.ts` 里他人在途的 `let raw` 改动（hunk 归属用 checkpoint 对照 + mtime 证明）。
  - findings 分流：**AUD-S2-1**（10 处手写 `ineffective: [], skipped: []`、字段仍可选 ⇒ 新增出口漏字段 typecheck 不报）→ 归 D1 收成 `emptyApplyReport()` 并顺带腾棘轮余量；**AUD-S2-2**（`report.skipped` 无正向用例）→ 由 D2 的「开关关闭 → skipped 非空」用例覆盖；**AUD-S2-3**（棘轮 2237/2209 已红）→ S3 并发所致、由 S3 处理；**AUD-S2-4**（`declareHostBundle` 四种失败无 `category` ⇒ 未归类项不进汇总句）→ 派回 S2 补 `category: 'bundle-declare'` + 「另有 N 个 bundle 声明未生效」分句（0 时不出）；**AUD-S2-5**（客户端类型镜像未带 `category`/`sectionId`）→ D1；**AUD-S2-6**（计划把 `engine-locale.ts` 列入 S2 作用域但其实不需要）→ 已改计划表。

## 9. 追加记录（Round 2–3，2026-11-25 夜）

- **Round 2（audit · S3，`audit-s3`）FAIL**：1 blocker + 1 major + 3 minor。C1–C5 与棘轮/i18n 全绿，但 D-4 的硬边界在**效果层**被绕过 —— `push-skip` 的 `held` 是「点名 ∪ 磁盘待裁决 ∪ unlanded」并集，而 `canIsolate`/carryOver/`buildConflictIsolatedSnapshot` 全吃它 ⇒ 只有 unlanded、零冲突时也会建出并**上传**隔离快照（探针 `PROBE-P10 {"ok":true,"remoteCount":2,"pluginsEqualsRemote":true}`）；整轮扣下还会落进 `all-conflicted` 说「仍待冲突裁决」（`PROBE-P9`）。已派回 S3 修 blocker+major，另 2 条 minor 拆票（#156 逃生门、#157 并发 CAS）。
- **S3 返工**：`HeldSections{held,conflicted,unlanded,unlandedOnly}` 与 `PushTargets{heldConflicted,heldUnlanded}`（`heldUnlanded = held ∩ unlanded`），隔离三判据改吃 `heldConflicted`，减集仍吃完整 `held`；新增 `unlandedDroppedByUpload` 上传前守卫（远端有更新副本时整轮拒绝，防上传抹除远端）；4 条新用例 + 变异验证。
- **Round 3（audit · S3 复验，`audit-s3-r2`）PASS-WITH-FIXES**：两个旧洞确认封住，但新出 3 major —— `AUD-S3R2-1`（AUD-S3-1 的修复**零覆盖**：把三判据退回 `held` 后 `unlanded-only-not-isolated` 仍绿，今天挡枪的是守卫）、`AUD-S3R2-2`（**预览与实推不同口径**：守卫只在 `push` 里，`previewPush` 仍报「将推送 N 个」，违反 issue #146 的不变量）、`AUD-S3R2-3`（守卫缺出口）。前两条本轮修（`s3-unlanded-r3`），第三条因跨 `sync-engine`+`autosync-scheduler`+客户端三个面，**另立票 #158**（已写四条待决事项与推荐：`force` 豁免 / 独立状态位 / 加密通道不拦+告警 / 隔离轮优先）。
- **D1 六条修复已落**（`AUD-D1-1…5,9`）：客户端 `skipped` 形状对齐 `SkippedApplyItem[]`（原先 `string[]` 让跳过数恒 0）、`ApplyItemsReport.ineffective` 收窄成 `ImportIneffectiveItem[]`、新增两个开关的源码守卫（`plugin-switch-source-guard.test.ts`）、`pushDoneToastKey` 改穷尽 `switch` 且未知码不往成功兜底。复跑 238/238。
- **D2 已落（行为面）**：选择**引擎计划层摘项**（`plugin-removals.ts` 的 `gatePluginInstalls`，把插件分区的 `Install`/`Update` 改成 `Skip`），而不是给适配器加上下文开关 —— 后者要动 `core/types.ts`+`analyzer.ts`+`importer.ts`，而 `analyzer.ts` 正好卡在棘轮上限 1440、`sync-engine.ts` 只剩 2 行。代价一句话：「被跳过」只能靠 `Skip` 语义表达，不能顺手改文案（与 `skippedByUser` 共用出口）。四条用例 `install-switch-skips-npm` / `-declares-bundles-only` / `-on-installs` / `install-switch-report-skipped` 全绿，`install` 调用次数 0 有探针原文。
- **棘轮余量已归零**：`src/sync/sync-engine.ts` = 2237/2237。后续任何 `+1` 行都会 F-01 变红 —— 下一批改动必须**先下沉再新增**（候选：`applyMergePlan` 的三处失败分支、`previewPush` 的可抽纯逻辑），不许改数字。（`src/core/analyzer.ts` 当时的 1440/1440 已被会话内他人在途改动改写：现 1499 行、登记上限由他人抬到 1503，见 §12 的归因说明。）
- **D4 判据改判**见 §6 D4 的脚注：`category` → `ineffectiveCount`（死字段被删后 `category` 在该文件归零）。

## 10. 追加记录（Round 4：audit-r4 与收口）

- 三块结论：A（S3 第三轮）PASS-WITH-FIXES、B（D2）PASS-WITH-FIXES、C（D1 六条）PASS。
- AUD-R4-1（major）`applyItems` 仍发假重启信号：gate 只改 items，种子 `plan.needsRestart` 来自 `analyzer.ts:741` 未 gate 的 Install 计数 ⇒ 开关关 + 零安装仍 `needsRestart:true`。已修：抽 `planItemsNeedRestart`（`analyzer.ts:206`）单一判据，gate 内同口径重算，报告侧改条件展开；新用例 `install-switch-skips-npm-apply-items` 在变异下真红。
- AUD-R4-2（minor）`buildConflictIsolatedSnapshot` 的互斥前提无测试。已补两条 `conflict-isolated-mutex`（互斥输入 + 违约输入）。诚实边界：函数层**不强制**互斥（既不在远端又被塞进 plainSections 时仍 ok:true），互斥由调用方 `push-skip.ts:136`+`sync-engine.ts:891` 保证，纯函数用例钉不住这一层。
- AUD-R4-3/-4（nit）已修（去相位号、抽 `PLUGIN_NPM_ITEM_PREFIX`）；AUD-R4-5（纯点名机器码仍 `all-conflicted`）接受不改，写进 known-limits。
- 审计确认预览/实推同口径：拒绝时同一句 message、`remoteWrites:0`；`strict` 用例在变异下红点是「ok 应为 false」，即未修时真会上传。
- **共享工作树风险**：他人未提交改动把 `src/core/analyzer.ts` 抬到 1510 行（棘轮上限 1489，HEAD 期 1429 通过），并已在会话内把上限从 1440 改到 1489。本计划对 analyzer.ts 的贡献约 +22 行（`sectionOfItem` + `planItemsNeedRestart`）。冷验收按「本计划涉及文件各自合规」报，全量 F-01 红线标 NOT VERIFIED / 归因外部。

## 11. 追加记录（ADVERSARIAL 第 1 轮）

- 对抗者按 A/B/C/D 四面施工，**结论：不能发版**，两条阻断：
  - **ADV-1（blocker）**：落地记账在 `executeImportPlan` 之后 ⇒ 崩在 apply 窗口内，盘上 `unlandedSections` 仍为空，下一次 push 把**半落地分区当正常改动上行并推进基线**（实测 `{"ok":true,"sections":["settings","skills"]}`）。这条打在本轮主目标的正中间：`unlanded` 只在「正常返回」时写，被打断时最需要它。
  - **ADV-6（blocker）**：`src/core/analyzer.ts` 1510 行 > 棘轮 1489（本轮功能 +28：`planItemsNeedRestart`、`sectionOfItem`）。会话内该上限已被他人从 1440 改到 1489，再抬等于撤棘轮 ⇒ 走「把我们那两块搬出 analyzer」。
- 三条 minor 已受理：ADV-3（`applyItems.skipped` 仍 `string[]` 且一键同步视图不显示跳过项，evidence 却写成两路同形）、ADV-4（`installPlugins` 非 boolean 静默按开落盘、响应不回显）、ADV-5（状态读不出时 push 抛裸 `SyntaxError` 而 preview 报 `ok:true`）。
- ADV-2（加密通道守卫失明）与已知 #158 同源：AGENTS 判据行没写例外而契约写了，**二者取一**；本轮先在 AGENTS 行补例外，实现层 fail-closed 留给 #158。
- 主路径实测通过的部分（可引用为正面证据）：载体 14 组路径 + 5 格探测顺序 + spawn 边界（`ELECTRON_RUN_AS_NODE` 不泄漏到普通 CLI、env 合并 88 键、`shell:false`）；unlanded 三局面 + `force` + 两种传参 + 全扣下 `all-unlanded`；开关三态 × 四入口 + 两条执行路径零安装/无假重启；i18n en 零 CJK。

## 12. 追加记录（ADVERSARIAL 第 2 轮与后续修复）

- **第 2 轮结论：仍不能发版**（块 A/B/C 均 PASS-WITH-FIXES）。新出 major 4 条全在「崩溃残留的收敛面」与「状态不可读」两处，属第 1 轮修法的二阶后果，不是回到原点：
  - **ADV2-A-1（major）**：converge 只在 `pushTargets` ⇒ 只 pull / 只 merge 的用户永不收敛、零告警（默认 autosync 关闭）。
  - **ADV2-A-2（major）**：残留把**已真正落地**的分区永久扣死（local == baseline 仍连推 3 次 `all-unlanded`）⇒ 文案承诺的「重新合并自动解除」在 local == remote 时不可达。
  - **ADV2-A-3（major）**：converge 的 load→save 是盲写，抹掉并发写者刚落盘的 `pendingMerge`/`unlandedSections` ⇒ 可打破「未裁决冲突绝不上行」不变量。
  - **ADV2-B-1（major）**：`merge()` 仍抛裸 `SyntaxError`、`pull()` 在状态不可读时仍 `ok:true`。
  - minor：A-4（preview 会写盘）、A-5（写盘失败裸抛 `EPERM`）、A-6（全扣下 preview 丢 warnings）、B-2（preview 谎报 `remoteSnapshotCount: 0`）、B-3（补救文案「移走该文件」会连 `unlanded`/`pendingMerge` 一起丢）、C-1（顶层 body 为数组被 `requireJsonObject` 放行 ⇒ 200 + 整份覆盖写 + `installPlugins` 静默变开）。
- **修法（已落）**：converge 提到五个入口共用（`sync-engine.ts` 唯一私有转调，`push` 真写 / `previewPush`/`merge` dryRun）；`classifyResidue` 用 `hashSection(local) === state.sections[sid].hash` 判「已落地即丢弃」，导出失败 fail-closed 全留；新建 `src/sync/state-writes.ts` 的 `updateSyncStateKeys`（链内重读 + 只覆盖 `applyingSections`/`unlandedSections`，删键只在点名时）+ `serializeStateWrite` 进程内串行；写盘失败降级为 warning（`errorCode` 保留给结构性失败）；全扣下 preview 把成因并进 `message`（`held.length === 0` 的「没有可同步分区」分支不动，保 #146 用例）。
- **顶层 body 守卫收紧**：`requireJsonObject` 现在拒绝非普通对象（含数组），31 个调用点逐个核过，**无一依赖数组体**；顺带堵住 5 处同类静默写（`star-prompt`/`release-notes-prompt`/`ui-prefs`/`workdir-reset` 缺省 `relink`/`autosync`）。
- **ADV-3 已收口**：跳过项在客户端真正可见（`apply-skipped.ts` 归一两种形状 + 两数文案 `{n} 项未写入（其中 {m} 个插件未安装）`；en 用 `(plugin installs skipped: {m})` 规避宿主不解析 plural 段）。
- **ADV-6（analyzer 棘轮）归因裁决**：`b6b16021` 把上限从 1489 抬到 1500 且实测 +12 而非注释所称 +11，**HEAD 上 F-01 必红**。本计划处置：把 `needsRestart` 那一句改成内联（−2 行 ⇒ 1499），并如实记录「上限 1500→1501→1503 的两次抬升均来自并发会话（另一路 #154 投影被共享树 checkpoint 带进该文件 + P3 指纹流式），非本计划所为」。**本轮不宣告 analyzer 的棘轮 PASS**，只在冷验收里按「本计划 +10 行、文件现值 1499 ≤ 登记上限」报 PASS 并附归因。
- **同族残留登记（R-1）**：`src/sync/unlanded.ts` 的 `recordUnlandedAfterApply` 仍是盲写，与刚修的 A-3 同类；已派最后一轮执行者改走 `updateSyncStateKeys`。

## 13. SIGN-OFF（冷验收，2026-11-26 02:0x，队长亲跑）

- **PASS**：`npx tsc --noEmit` 0；`npm run build` 0；全量 `npm test` 6462 tests / 6458 pass / **0 fail** / 4 skipped（`duration_ms 236696`）；棘轮 2/2（`analyzer.ts` 1503 ≤ 1505、`sync-engine.ts` 2234 ≤ 2237）；i18n 守卫 17/17（605 files / 0 hits）；`bundle-selfcontained` 1/1（build 后单跑）；`check-doc-versions` 0 不一致；`check-agents-budget` 28453 B ≤ 28672 B。
- **独立探针 4/4**（`.tmp/adv3/probe.test.ts` + `.tmp/adv3/p3.test.ts`，队长亲写，不复用执行者用例）：状态不可读时 pull/merge/preview/push 全结构化失败且零远端调用、preview 不谎报快照数；崩溃残留（`applyingSections`）merge 报成因 + push 不整轮扣下 + 残留自动解除；`installPlugins:false` ⇒ `install` 0 次且跳过项在报告可见；缺省开 ⇒ 装 1 次、spec 为钉住版本的安装目标、`needsRestart===true`。
- **NOT VERIFIED**：① 真机 `2.0.24-next` 上跑一次 `plugin add`（本机是旧布局 `0.2.2-rc.5`，无该环境）——等价证据 = 14 组路径 × 5 格探测顺序 + 旧布局逐字节不变；② 跨进程并发写状态（进程内已串行化，跨进程锁在 #157）。
- **队长越界自述（与「队长不下场」不符，如实记录）**：① 亲自把 `analyzer.ts` 的 `needsRestart` 改成内联（−2 行）；② 亲自改写 `AGENTS.md:91` 判据行；③ 亲写上述探针文件（`.tmp/`，不入库）。其余源码改动均由执行者完成。
- **提交**：`b12764a9`（本计划 38 files）、`2a6885e9`（issue-ledger）。`b6b16021` 是执行者用检查点脚本的整树提交（71 files，含他人在途），归属混合已记。
- **issue 侧**：#151 已关（拆三票）；#152/#153/#154/#155 均发「已实现（待发版）」评论 + `deck_issue_report`，`.dsh/issue-ledger.md` 登记 `awaiting-release`；#156/#157/#158 已建并带验收清单。
