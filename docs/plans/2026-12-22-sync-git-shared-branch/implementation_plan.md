# Git 通道 Sync v2 单分支共存与旧分支迁移（阶段 1）

**Goal:** 让 Git 通道的 Sync v2 不再默认另起孤立分支 `dsh-sync-v2`，而是与 v1 共用默认/跟踪分支、在 `<subdir>/objects/` 下存放 v2 对象；同时安全处理已有 `dsh-sync-v2` 的老 v2 用户（自动沿用 + 显式迁移）、`git.branch` 可配置、managed workdir 稀疏/部分克隆、并发非快进失败自动恢复，并明确旧 v1 客户端兼容门槛。

**依据：** 用户确认采用「阶段 1 + 阶段 2」并起计划（规划队长 2026-12-22 派工）；只读可行性评估结论（阶段 1 推荐路线与硬点）；适用规则见 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-channel-v1.md`、`docs/plans/README.md`。

## 0 已核实事实

- **现状死锁**：`GIT_V2_DEFAULT_BRANCH = 'dsh-sync-v2'`（`src/sync/v2/providers/git-provider.ts:89-90`）；`host-diff.ts` 的 git spec 恒传 `branch: GIT_V2_DEFAULT_BRANCH, isolatedBranch: true`（`src/sync/v2/engine/host-diff.ts:201-222`）。`probeRemoteBranchLocked` 在「远端有分支但没有 `refs/heads/<branch>`」时返回 `branch-missing`，`establishPinLocked` 直接抛 `git-remote-branch-missing`（`git-provider.ts:547-577`）——#225 升级死锁的路径。
- **v1 布局与兼容性**：v1 在默认/跟踪分支根（或 `<subdir>/`）写 `snapshots/`、`snapshots-encrypted/`、`blobs/`、`latest/`（`src/sync/git/git-transport.ts:300-342,2038-2040`）。`ADOPT_ROOT_ALLOW` 与 `syncDirs()`（sparse 面）自 **v0.15.0** 起才含 `objects`（commit `5a41a25c`，2026-12-12；核对 `v0.15.0` 含 `OBJECTS_REL`，`v0.13.0` 不含）。旧客户（≤v0.13.0）的 adopt 白名单检查会因顶层出现 `objects` 报 `adoptNotSyncRepo`（`git-transport.ts:1697-1706`）；正常 sparse pull/commit/push 已在系统 TEMP 用一次性 git 原型验证可成功且 `objects/` 不落地、status 干净（临时目录已清理）。
- **v2 workdir 现状**：`GitProvider` 以 `git init` + `remote add` + `fetch --no-tags remote +refs/heads/<b>:refs/remotes/...` 建 `<syncDir>/v2/work`（无 `--filter`、无 sparse）；`fetch` 会拉全量对象并在 `checkout` 落地整棵分支树。managed workdir 的 `work-identity.json` 记录 `{ repoUrlNormalized, branch, objectsRoot, createdAt }`；`prepareManagedWorkdirLocked` 在 `repo-url-mismatch` / `objects-root-mismatch` / `branch-mismatch`（仅当配置了 branch）时隔离重建（`git-provider.ts:585-643`）。
- **并发/恢复现状**：`GitProvider.push()` 是非 force 的 `git push <remote> HEAD:<branch>`（`git-provider.ts:1918-1929`）；push 被拒后本地提交与远端分叉。`reconcileToPinLocked()` 对 managed workdir 只处理 head 为 pin 祖先或 pin 为 head 祖先的情况，二者无祖先关系抛 `nonFastForwardError`（`git-provider.ts:897-944`）；`openRemotePin()` 只在 `GIT_WORKDIR_CORRUPT_CODE` 时隔离重试（`:468-481`）→ 实际可能卡到人工重建 workdir。
- **其它入口**：`src/sync/v2/timeline/remote-timeline.ts:371,489` 默认 `GIT_V2_DEFAULT_BRANCH`，宿主封装 `listHostRemoteV2Timeline`/`readHostRemoteV2VersionObjects`/`readHostRemoteV2ObjectBytes`（`:760-773,812-820,860-866`）未传 `branch`；`src/sync/workdir/v2-workdir.ts:177` 默认同分支、`src/index.ts:1266-1268` 未传 `branch`；`host-diff.ts:911-926` git `providerIdentity` 不含 branch（`:922-926`）；`sync-config.ts:97-99` 当前 `SYNC_CONFIG_SCHEMA_VERSION=4` 支持 1–4，`GitConfig` 只有 `repoUrl`/`subdir`（`:101-110`）；`src/routes/route-support.ts:809-832` `parseSyncBody` 只搬 `subdir`；`src/routes/sync.ts:288-298` 的 `/sync/status` 只回 `subdir`。
- **v2 读面/写面**：`GitProvider.listDetailed` 只读 pin 提交树里 `objectsRoot` 子树（`git-provider.ts:1063-1100`），`commitObjectMutationsLocked` 基于 `prevHead` 全树只更新 `objectsRoot` 下路径（`read-tree prevHead` 临时 index）→ 同分支上的 v1 文件会被保留；`objectsRoot` 缺省 `objects`，`host-diff` 在配置 `subdir` 时把它设为 `<subdir>/objects`（`host-diff.ts:205-206`）。
- **TEMP 原型（v2 sparse/partial）**：`git init -b main` + `remote add` + `fetch --filter=blob:none --no-tags origin +refs/heads/main:refs/remotes/origin/main` + `sparse-checkout set --cone objects` + `checkout -B main refs/remotes/origin/main` 成功；`HEAD` 树含 v1 `snapshots/...`，工作树不出现 v1 文件；随后写 `objects/manifest.json`、commit、push 成功，远端树保留 v1 文件且工作树只剩 `objects/`（临时目录已清理）。说明该方案在本地/现代 git 可行，仍需在实现里测远端不支持 filter 时的回落。
- **迁移相关**：v1→v2 本地迁移（`src/sync/v2/migrate/`）只转化本机 v1 状态与本地快照，不搬运远端 v1 历史；老 v2 用户远端数据只在 `dsh-sync-v2` 分支或 `<syncDir>/v2/work` 身份里能识别。现有 v2 远端对象/清单都相对 `objectsRoot` 概念存储，Git provider 内部负责加 `objectsRoot` 前缀。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **统一布局**：Git v2 写目标分支（默认/跟踪分支或配置分支）下的 `objectsRoot`：缺省 `objects/`，配置了 `subdir` 时为 `<subdir>/objects/`；v1 的 `snapshots/`、`snapshots-encrypted/`、`blobs/`、`latest/` 原地保留不动。v2 只在 `objectsRoot` 子树读写/清理/构建提交树。 | 与 v1 同一分支、不同子树，默认分支可见最新备份；v1 读取/写入/GC 只碰自己的路径；避免任何目录重命名。 |
| 2 | **新增 `git.branch` 可选配置**：`GitConfig.branch?: string`；空白/缺省 = 自动；设置后必须通过分支名校验（拒绝 `-` 开头、空白/控制字符、`..`、`@{`、`~ ^ : ? * [ \` 及空路径段/尾点等；长度上限 200）；schemaVersion 升 **5**，`SYNC_CONFIG_SUPPORTED_VERSIONS=[1,2,3,4,5]`，读取 v4 及更早兼容；写盘恒写 5。 | 旧版插件读 v5 会判不支持（显示未配置），不会静默丢掉 branch 写到错误分支；保留 v4 读兼容避免升级读失败。 |
| 3 | **自动分支解析顺序**（`git.branch` 未配置时）：① 读远端 heads 与默认分支 D（`ls-remote --symref origin HEAD` + `ls-remote --heads origin`）；远端为空 → 使用本地默认分支（`git init` 后的当前 unborn 分支名；必要时可用 `main` 兜底）。② 若 D 存在且 `objectsRoot/manifest.json` 存在 → 选 D（统一模式，已迁移的所有设备自动汇合）。③ 否则若远端旧分支 `dsh-sync-v2` 存在且含 `objectsRoot/manifest.json`，或本机 `work-identity.json` 记录的 branch B 存在且含该 manifest → 选旧分支（legacy continue；本机 identity 优先于泛化 `dsh-sync-v2`）。④ 否则选 D（v1-only 或空 v2 数据，统一模式）。⑤ D 无法确定（无 HEAD symref 且多个 heads）且无旧分支可识别 → 抛 `git-default-branch-unknown`（明确要求配置 `git.branch`）；仅一个 head 时取下它。 | 统一模式优先，保证任一台设备迁移后其余设备自动跟随；旧 v2 用户不会被静默切到另一命名空间产生双份数据；#225 的 v1-only 仓库走了 D，不再报 branch-missing。 |
| 4 | **显式 `git.branch` 语义**：配置了分支就用到该分支；远端非空但该分支不存在 → `git-remote-branch-missing`（配置错误，不自动建）；远端为空 → 建该分支；显式分支即使名字是 `dsh-sync-v2` 也按「用户指定分支」处理（对象仍写 `<objectsRoot>/`），不自动迁移也不自动改配置。 | 不给显式配置加隐式行为；老用户可显式钉住旧分支保持现状。 |
| 5 | **不再为新/已有远端创建 orphan 分支**：非空远端只做 fetch + checkout 目标分支（保留全树含 v1 文件）；空远端才允许新建初始提交/分支（现有 `checkout --orphan` 或等价路径）；`isolatedBranch` 选项保留兼容，仅表示「确保 workdir 签出到目标分支」，不再表示「建孤立分支」。 | 删掉「另起孤立分支」是本次核心；保留公开选项避免调用方破坏。 |
| 6 | **旧 v2 用户默认继续旧分支 + 显式迁移**：自动方案检测到 `dsh-sync-v2` 的 v2 数据时继续用旧分支，不改远端、不产生第二份数据；通过新命名空间 API 提供一次性「合并到默认分支」迁移（见决策 8），旧分支保留不删。`git.branch` 显式配置时迁移不可用（`branch-explicit`），需用户清空或改到目标分支。 | 不静默切分支；迁移可回退；显式配置归用户掌控。 |
| 7 | **迁移 = 把旧分支合入默认分支**：在 GLOBAL 写门 + workdir 锁内，fetch 两分支；若默认分支已有 `objectsRoot/manifest.json`：字节与旧分支一致 → `already-unified`；不同 → `blocked: target-has-different-v2`；默认分支无 `objectsRoot` 数据且旧分支有 → 在工作副本以默认分支为基础 `merge --no-edit --allow-unrelated-histories origin/<legacy>`（两侧文件集应互斥；冲突则 abort 并报 blocked），确认 `objectsRoot/manifest.json` 存在后 `push HEAD:<D>`（非 force），校验 `ls-remote` 指向同一 commit；旧分支保留。 | 保留两条历史（v1 历史 + v2 历史），不重写不删数据；合并冲突可检测；push 失败远端不变；合并后默认分支成为 v2 权威位置，后续自动解析选 D。 |
| 8 | **新增命名空间 API（本计划建立，阶段 2 复用）**：`GET /api/dsh-config-manager/sync/v2/namespace` 只读返回位置/模式/旧数据状态；`POST { action:'migrate-preview' }` 只读计算 planId 与可行性；`POST { action:'migrate-apply', planId }` 过 `withMutationGate('sync-v2-namespace-migrate')` 重算比对执行。planId 绑定通道、from/to 位置、默认分支 tip、旧分支 tip、旧 `objectsRoot/manifest.json` 哈希；不符 409 `invalid-request` detail `plan-changed`；不可迁移 409 `state-unreadable` detail `migration-blocked`；缺 planId/未知 action/未配置或不支持通道 400 或返回 `unsupported` 状态；成功返回 `SyncV2NamespaceMigrationResult`，旧数据保留。**迁移成功后调用 `SyncV2RunHost` 新增的运行时失效入口（如 `invalidateRuntime('namespace-migrated')`），使缓存 runtime 按解析后的分支重建 provider，旧观察句柄随 identity 变化失效**。 | 三段式写门与现有 undo/ledger 模式一致；统一阶段 2 的云端迁移可复用同一路径与类型；UI 可直接接；避免同进程缓存 provider 继续读写旧分支产生第二份数据。 |
| 9 | **非快进 push 自动恢复**：`push()` 失败时 fetch 远端分支① 若远端新 tip 未改变我们基准提交的 `objectsRoot` 子树（并发改动只来自 v1 路径）→ `fetch` 后把远端新 tip 合并进本地（`merge --no-edit`，冲突则 `merge --abort`），重试 push 一次（有界）；② 若远端改动了 `objectsRoot`（并发 v2 写入）或合并/重试仍失败 → 不加 force、不覆盖；managed workdir 重置到远端 pin（`reset --hard <pin>` + `clean -fd -- <objectsRoot>`）并保留镜像自愈，抛 `git-non-fast-forward`（本轮失败，下一轮重新扫描/同步）；非 managed workdir 保持失败报错、不清用户目录。 | v1 并发提交（最常见）可在同轮合并成功；v2 并发写冲突不覆盖对方；managed workdir 只镜像可丢弃，避免永久卡死。 |
| 10 | **分叉 reconcile 自愈**：`reconcileToPinLocked()` 在 managed workdir 遇到 head 与 pin 无祖先关系时不再直接抛错，改为重置工作副本到 pin + `clean -fd -- objectsRoot` 并发出 notice（新增 `/扩展` reason，如 `diverged-recovered`，写入 `GitWorkdirNotice`）；本机源数据与 ledger/baseline 不受影响，下一轮由本机扫描重新产生待推对象；非 managed 仍报 `git-non-fast-forward`。 | 修复 eval 指出的「分叉后卡到人工重建」路径；managed 目录不承载用户数据。 |
| 11 | **managed v2 workdir 稀疏/部分克隆**：初始化/拉取优先 `--filter=blob:none --no-checkout`（`git clone` 或 `init+fetch`，由实现选定但须满足行为）+ `sparse-checkout set --cone <objectsRoot>`，工作树只落地 `objectsRoot`，提交树仍保留整棵 v1+v2 树；远端/旧 git 不支持 filter 时回落全量 clone/fetch（不失败）；非 managed workdir 不改。 | 消除评估指出的「v2 设备把 v1 的全部快照/blob 历史拉进 `<syncDir>/v2/work`」；proto 已验证可行（见 §0）。 |
| 12 | **v1 sparse 面收窄**：`GitTransport.syncDirs()` 改为只含自身写入的四个目录（`snapshots`、`snapshots-encrypted`、`blobs`、`latest`，保留 `<subdir>` 前缀）；`ADOPT_ROOT_ALLOW` 继续包含 `objects` 以接受含 v2 数据的远端。v1 现有 `clone`/pull/`adopt` 测试同步更新。 | 新 v1 设备不再因 sparse 面包含 `objects` 而下载 v2 对象；adopt 仍接受同分支 `objects/`。旧 v1（≥v0.15）行为不变。 |
| 13 | **其它入口统一走有效分支**：`remote-timeline`（含宿主封装）、`v2-workdir`（inspect/rebuild）、`remote-probe`、`host-diff` git identity 都获取/携带同一份「有效分支」；`index.ts` 的 `makeV2GitWorkDir` 读取并传入 `branch`；`probeRemoteTip` 在自动模式下只读解析有效分支。Git identity 纳入配置 branch（`auto` 或字面值）与有效分支解析结果，避免不同分支观测句柄串用。 | 评估列出的硬编码点必须一起改，否则时间线/恢复/工作副本自检还看旧分支。 |
| 14 | **旧 v1 兼容门槛**：文档/发布说明明确同分支 `objects/` 布局要求 v1 客户端 **≥v0.15.0**（adopt 白名单与 sparse 面认识 `objects`）；≤v0.13.0 尽量保留正常 list/pull/upload 但 `adopt` 可能拒绝；配置显式旧分支或保持旧分支的仓库可继续与老客户端兼容。写入 `docs/contracts/sync-channel-v1.md`、`docs/known-issues/known-limits.md`、`docs/architecture/sync-rules.md`、证据文档与 `CHANGELOG.md`。 | 用户知情与升级路径；不谎称对极老客户端完全兼容。 |
| 15 | **网络/错误边界**：分支/旧分支探测只读且受超时/重定向约束；网络/认证失败一律按既有分类报错并停止（不把「探测失败」当作「没有旧数据」去切换命名空间）；planId 重算在写门/workdir 锁内；迁移不改 `sync-config.json` 的 `branch`（自动模式迁移后自然选默认分支；显式模式先 blocked 提示）。 | fail-closed，绝不静默切命名空间；不产生两份数据。 |

## 2 改动面

- `src/sync/sync-config.ts`：`GitConfig.branch?`；`normalizeGitBranch`（校验/归一）；schemaVersion 4→5 与支持版本列表；`parseV1Git`/`parseV2GitNamespace`/`parseSyncBody` 搬运 `branch`；写盘保存 `branch`。
- `src/routes/route-support.ts`：`parseSyncBody` 接受 flat `branch`，非法时抛 `SyncRouteError`（新消息键 `sync.git.branchInvalid`）；不写凭据。
- `src/routes/sync.ts`：`/sync/config` 保存路径（经 `parseSyncBody`/`writeSyncConfig`）；`/sync/status` 返回 `branch`（无凭据/config issue 保留）。
- `src/sync/v2/namespace/git.ts`（新）：自动分支解析器（远端 heads/symref/默认分支/legacy 分支探测/`objectsRoot/manifest.json` 存在性检查/有效分支结果）；供 provider、timeline、v2-workdir、remote-probe 复用。
- `src/sync/v2/namespace/types.ts`（新）或 `src/sync/v2/view-types.ts`：命名空间视图/迁移预览/结果类型；`GitWorkdirNotice` 扩展。
- `src/sync/v2/namespace/api.ts`（新）：`readSyncV2Namespace`、`previewSyncV2NamespaceMigration`、`applySyncV2NamespaceMigration` 的通道分发（本计划仅 git；阶段 2 扩展 webdav/s3）；统一 planId 算法与错误类型。
- `src/sync/v2/namespace/migrate-git.ts`（新）：git 旧分支 → 默认分支合并迁移、预检/幂等/失败安全。
- `src/sync/v2/providers/git-provider.ts`：单分支 checkout（非 orphan 非空远端）、自动/显式分支决策接入、空远端初始化、`push` 非快进恢复、`reconcileToPinLocked` managed 分叉自愈、`probeRemoteTip` 有效分支、managed workdir partial/sparse 初始化/拉取、`work-identity` 有效分支记录/校验。
- `src/sync/v2/providers/git-remote-view.ts`：`GitWorkdirNotice` 新 reason（如需要）。
- `src/sync/v2/engine/host-diff.ts`：git spec 传 `branch: config.git.branch`；`hostProviderIdentity` 纳入分支模式；remote change probe 使用有效分支/namespace 状态。
- `src/sync/v2/timeline/remote-timeline.ts`：宿主封装按配置/有效分支传 `branch`；默认值不再硬编码 `dsh-sync-v2` 作为唯一选择。
- `src/sync/workdir/v2-workdir.ts`、`src/index.ts`：`V2GitWorkDir` 接收 `branch`（配置值或自动解析结果），inspect/rebuild 面向有效分支。
- `src/sync/git/git-transport.ts`：`syncDirs()` 收窄为自身四目录（`ADOPT_ROOT_ALLOW` 不变）。
- `src/routes/sync-v2.ts`：新增 `/api/dsh-config-manager/sync/v2/namespace`（GET / POST preview|apply），写门 op `sync-v2-namespace-migrate`，错误映射；`SYNC_V2_ROUTE_PATHS` 增加路径；`tests/route/route-fence.test.ts`、`route-parity.test.ts` 计数同步。
- `src/sync/v2/engine/host-run.ts`（及必要时的 `coordinator/run-coordinator.ts` 类型导出）：在 `SyncV2RunHost` 上暴露 `invalidateRuntime(reason: string)`（委托既有 `coordinator.invalidateRuntime`，已有内部凭据变更调用点）；`src/index.ts` 生产返回值随之可用；`/sync/v2/namespace` 迁移成功后调用。
- 测试：`src/sync/sync-config.test.ts`、`src/index.sync.test.ts`、`src/routes/sync.test.ts`、`src/sync/v2/namespace/*.test.ts`（新）、`src/sync/v2/providers/git-provider.test.ts`、`git-connect-errors.test.ts`、`git-workdir-recovery.test.ts`、`src/sync/v2/engine/host-diff.test.ts`、`src/sync/v2/timeline/remote-timeline.test.ts`、`src/sync/v2/coordinator/remote-probe.test.ts`、`src/sync/workdir/v2-workdir.test.ts`、`src/sync/git/git-transport.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、`tests/route/route-fence.test.ts`、`tests/route/route-parity.test.ts`。
- 文档面：`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-channel-v1.md`、`docs/known-issues/known-limits.md`、`docs/evidence/sync-channel.md`、`CHANGELOG.md`；界面文案/字段契约见 §6（`src/client/**`、`src/ui/**` 由界面队另派实施，本计划不改）。
- 界面队负责文件（仅契约，见 §6）：`src/client/sync/sync-locales.ts`、`src/client/sync/config-dirty.ts`、`src/client/sync/ChannelConfigDialog.tsx`、`src/client/sync/use-sync-panel-controller.ts`、`src/client/run-store.ts`、`src/client/sync/sync-api.ts`、`src/client/common/infra/routes.ts`、`src/ui/sync-settings-view.ts`（及对应单测/JSX；具体组件若实际结构不同由界面队按现状落点）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `git.branch` 配置：`/sync/config` 接受 `branch` 并落盘；`/sync/status` 回显 `branch`；v4 旧文件可读、写盘为 schemaVersion 5；非法分支名（含 `-` 开头/`..`/`@{`/控制字符/空段等）被 400 拒绝且不回显裸值；空白视为自动，不落字段。 |
| AC2 | 自动分支解析矩阵均有真实 git 测试（见 §7）：空远端、仅默认分支（v1-only）、仅 `dsh-sync-v2` 分支、默认分支含 v2 对象、默认分支无 v2 但 `dsh-sync-v2` 有 v2（含/不含本机 identity）、无 HEAD symref 单/多 head、显式 `git.branch` 存在/缺失；探测失败不切换命名空间并如实报错。 |
| AC3 | v1-only 仓库升级：远端默认分支含 `snapshots/`、`blobs/` 等；`GitProvider.connect()` 成功且选中默认分支（不再 `git-remote-branch-missing`）；写入/推送后 `objects/<path>` 与 v1 文件同在默认分支树，v1 文件字节不变；#225 场景回归通过。 |
| AC4 | 老 v2 用户继续/迁移：默认分支 v1 + `dsh-sync-v2` 有 v2 对象 → 自动继续旧分支、不改默认分支、不产生第二份数据；`GET /sync/v2/namespace` 返回 `mode:'legacy'` 与 `canMigrate`；`migrate-preview` 产出 planId 与计数；`migrate-apply` 通过 `withMutationGate('sync-v2-namespace-migrate')` 合入默认分支并推送（非 force），默认分支含 v1+v2 全树、旧分支保留、远端 tip 校验一致；再次 preview/apply 幂等 `already-unified`；并发变化 → 409 plan-changed；目标已有不同 v2 清单/无默认分支/显式配置了分支 → blocked 且零写入；迁移后自动解析选默认分支。 |
| AC5 | 并发恢复：① v1 并发提交（只改非 `objectsRoot` 路径）期间 v2 push 被拒 → fetch 后合并重试成功，v1 树/提交与 v2 对象都在远端；② v2 并发改动 `objectsRoot` → 不覆盖、不 force，managed workdir 回到远端 pin 并清理 `objectsRoot`，下一轮可正常同步，不再永久 `git-non-fast-forward`；③ 非 managed workdir 仍失败且不清用户目录；④ reconcile 遇到 managed head/pin 分叉自愈并有 notice。 |
| AC6 | managed v2 workdir 稀疏/部分克隆：新 workdir 拉取后工作树不出现 v1 `snapshots/`/`blobs/` 文件（`objectsRoot` 之外不落地），`HEAD` 树仍含全树；通过 v2 写/删/push 后远端树保留 v1 文件；传输层拒绝 `--filter` 时回落全量仍可工作；非 managed 不变。 |
| AC7 | 时间线/恢复/工作副本自检/远端探测：`listHostRemoteV2Timeline`、`readHostRemoteV2VersionObjects`、`readHostRemoteV2ObjectBytes`、`v2-workdir.inspect/rebuild`、`createHostRemoteChangeProbe` 在统一分支与 legacy 分支两种情况下都读/操作有效分支；`git log -- objects/manifest.json` 时间线不被 v1 提交干扰；统一分支历史可恢复版本。 |
| AC8 | v1 sparse 收窄：`GitTransport.syncDirs()` 不再含 `objects`（仍含 `<subdir>` 前缀的四目录）；`ADOPT_ROOT_ALLOW` 仍接受 `objects`；v1 clone 的 sparse 参数、adopt 接受含 `objects` 的远端、旧 sparse 客户端 pull/commit/push 回归全部通过。 |
| AC9 | 命名空间 API 契约：`GET /sync/v2/namespace`、`POST preview/apply` 的字段/状态码/错误码与 `docs/contracts/sync-v2-api-v1.md` 一致；路由路径登记到 `SYNC_V2_ROUTE_PATHS`，route-fence/parity 计数更新；conformance 覆盖 happy path、plan-changed、blocked、unsupported/unconfigured；`withMutationGate` op 名正确。 |
| AC10 | 门禁：相关 node 测试（含既有 git-provider/connect/recovery/timeline/route/conformance）通过；`npm run typecheck`、`npm run check:all`（并行阻断如实记录）、`npm run build`（仅 build 用 `.tmp/buildtmp` TEMP/TMP）、全量 `npm test`（系统 TEMP）按集成阶段口径复验；`git remote -v` 仍为 GitHub 地址；文档面与 CHANGELOG 更新；walkthrough AC 逐条判定。 |

## 4 边界 / 风险

- **旧 v1 客户端**：≤v0.13.0 的 adopt 白名单不认识 `objects`（只影响换仓库/历史合并；正常同步可用）；v0.15.0+ 已兼容。发布说明/已知限制必须写明门槛；对显式保留旧分支的用户不强制升级。
- **并发 v1/v2 写同分支**：v1 与 v2 的 push 都是非快进；本计划只在 v2 侧做自动合并重试与分叉自愈，**不修改 v1 推送协议**；v1 客户端并发冲突仍由 v1 既有失败/重试呈现（用户重试会基于已合并的历史）。两个 v2 设备同轮写同一 `objectsRoot` 时以非快进冲突失败并各自恢复，下一轮基于新远端重新合并，不静默覆盖。
- **v2 workdir 重置**：仅对 managed `<syncDir>/v2/work` 做 `reset --hard`/`clean -fd -- objectsRoot`；镜像内未推送的本地提交会被丢弃，但本机源数据/基线/账本不在 workdir，下一轮重扫；非 managed 目录绝不清理。迁移合并使用工作副本操作时需先确认 workdir 干净/无未提交对象操作（planId 预检与 GLOBAL 写门保证无并发轮次）。
- **迁移冲突/失败**：默认分支与旧分支若在 `objectsRoot` 上同时有不同内容 → 拒绝（不自动合并冲突）；`merge` 冲突则 abort 且远端不变；push 被保护分支/权限拒绝 → 如实报错，旧分支与本地状态不动；成功后旧分支保留（不自动删）；若推送成功后本地 workdir 仍停旧分支，下一轮自动解析选默认分支并签出（identity branch mismatch 仅在显式配置时隔离，自动模式下直接切换/恢复）。
- **分支探测成本与失败**：检查旧分支 `objectsRoot/manifest.json` 可能需要 fetch 树对象；用 partial/filter 尽量轻量；对空/无权限/网络失败 fail-closed（连接报错、零写入）；探测可能比旧逻辑多 1–2 次 ls-remote/fetch。
- **旧版配置降级**：schemaVersion 5 会被旧插件判为未配置（用户看到「升级插件」而不是写错分支）；这是有意的，但需写入已知限制/CHANGELOG。
- **`git.branch` 校验**：用 `git check-ref-format --branch` 等价规则或纯函数规则，必须 argv 传递、不拼 shell；非法值拒绝。
- **性能**：合并/迁移可能涉及大历史；preview 只读；apply 在写门内同步执行（可能耗时），失败可重试且幂等；界面需展示加载态。
- **未验证**：真实 GitHub/GitLab 上的保护分支、巨大历史、旧 git 版本行为需在实现阶段用本地 bare + 真实远端探针验证；本计划的原型只覆盖本地 git。

## 5 非目标

- 不做阶段 2（WebDAV/S3 命名空间统一）——见另一计划；不处理 Gist / github-rest / rest（Gist v2 未启用，rest 无 v1 共存）。
- 不改 `src/client/**`、`src/ui/**`（界面队按 §6 契约另派；本计划实现阶段不动）。
- 不改变 v2 对象格式、manifest schema、内容哈希/加密/分块协议、v1 快照格式与 v1 同步内容；不改 `src/sync/v2/contracts.ts` 的冻结接口；不重写 v1/v2 迁移语义（本机 v1→v2 迁移保持）。
- 不自动删除旧分支 `dsh-sync-v2` 或任何 v1 数据；不自动改写 `sync-config.json` 的分支配置。
- 不改备份队/其他队文件、`.archify/`、全局配置。

## 6 UI 契约（给界面队，另派实施；同步实现不改这些文件）

**宿主 API / 字段（本计划负责实现）**

- `POST /api/dsh-config-manager/sync/config`：git 分支 flat 字段 `branch?: string`（去空白后空串 = 自动，不落字段）；非法返回既有 400 错误信封（`error` 文案），不得回显未校验裸值。
- `GET /api/dsh-config-manager/sync/status`：新增 `branch?: string`（已配置分支；未配置时缺省/空）。`subdir` 及既有字段不变。
- 新端点 `GET /api/dsh-config-manager/sync/v2/namespace`：200 `available(SyncV2NamespaceView)`：

  ```ts
  interface SyncV2NamespaceLocation {
    kind: 'git-branch' | 'webdav-collection' | 's3-prefix'
    label: string          // 展示串：git=分支名；webdav/s3=不含凭据的路径/前缀
    branch?: string        // git
    path?: string          // webdav/s3 或 git 对象子树（如 objects / <subdir>/objects）
  }
  interface SyncV2NamespaceView {
    channel: 'git' | 'webdav' | 's3' | 'gist'
    mode: 'unified' | 'legacy' | 'unsupported'
    reason?: string        // 见下
    active: SyncV2NamespaceLocation | null
    target: SyncV2NamespaceLocation | null   // 统一后的目标位置（git=默认分支）
    configuredBranch: string | null          // git: 显式配置值；null=自动
    legacy: null | {
      present: boolean
      location: SyncV2NamespaceLocation
      canMigrate: boolean
      reason?: string
    }
  }
  ```

  机器码（界面映射文案，未知码按通用失败处理）：`channel-unsupported`、`channel-unconfigured`、`branch-explicit`（显式 `git.branch`，迁移不可用）、`default-branch-unknown`、`target-has-different-v2`、`target-has-other-data`、`legacy-missing`。
- 新端点 `POST /api/dsh-config-manager/sync/v2/namespace`：
  - `{ action: 'migrate-preview' }` → 200 `available(SyncV2NamespaceMigrationPreview)`（只读，不写远端/本地配置；可 fetch 到 workdir）：`{ planId, channel, from, to, status: 'ready'|'already-unified'|'blocked', blockedReason?, objects: number|null, bytes: number|null }`。
  - `{ action: 'migrate-apply', planId }` → 写门内执行；200 `available(SyncV2NamespaceMigrationResult)`：`{ channel, from, to, migrated: boolean, status: 'migrated'|'already-unified', objects, bytes, legacyKept: true }`；409 `unavailable('invalid-request',{detail:'plan-changed'})`、409 `unavailable('state-unreadable',{detail:'migration-blocked'})`、400（缺 planId/未知 action/不支持的通道/未配置）、其他失败沿用现有 failure 信封。失败不破坏旧数据；成功后旧位置保留。
- 客户端类型/请求封装：`src/client/sync/sync-api.ts` 增 `getSyncV2Namespace()`、`previewSyncV2NamespaceMigration()`、`applySyncV2NamespaceMigration(planId)`；`src/client/common/infra/routes.ts` 的 `SYNC_V2_API` 增 `namespace`（指向 `/api/dsh-config-manager/sync/v2/namespace`）。

**界面需要做**

1. **通道配置（git tab）**：新增「分支」输入框（表单字段建议 `gitBranch`，对应 `status.branch`，保存 body 字段 `branch`；留空 = 自动）；placeholder/hint 键建议：`config.gitBranch`（"仓库分支（可选）"/"Branch"）、`config.gitBranchPlaceholder`（"留空 = 自动（推荐）"/"Blank = automatic (recommended)"）、`config.gitBranchHint`（说明：留空自动使用远端默认分支；已有 v2 数据在旧分支时自动沿用；仅在自动无法判断或要固定分支时填写；修改不会搬动已有数据）；加入 `config-dirty` 脏字段；保存校验错误按现有错误条展示；近 784 高窗口布局不挤压已有控件（遵循既有 dialog 规格，界面队自行 mockup/验收）。
2. **同步页数据位置卡片/摘要**：调用 `GET /sync/v2/namespace`，显示 `active` 位置（如 "数据位置：分支 main · objects/" / "分支 dsh-sync-v2 · objects/"）；WebDAV/S3 在阶段 2 接入后显示其位置（同一组件按 `kind/label/path` 通用渲染）。
3. **旧数据提示 + 迁移入口**：当 `mode === 'legacy'` 或 `legacy.present && target` 时显示 warning 条/卡片：说明当前继续使用旧位置（`legacy.location.label`），不会自动删除旧数据；`legacy.canMigrate === true` 时显示按钮「迁移到默认分支」（阶段 2 文案可为「迁移到新位置」，按 `channel` 区分）；点击先 `migrate-preview`，在 ConfirmDialog 中展示 `from → to`、对象数/字节（若为 null 显示未知）、提示「旧位置会保留，不会自动删除；迁移失败不会改动旧数据；完成前请勿在其他设备同步」；确认后 `migrate-apply(planId)`：
   - 进行中：按钮 loading/禁用，文案「正在迁移…」；
   - 成功：toast + 刷新 `namespace` 与 `status`；`already-unified` 显示「已是统一位置」；
   - 409 plan-changed：提示「状态已变化，请重新预览」并自动重新 preview；
   - 409 migration-blocked / 400 / 其他失败：错误条或 toast，展示 `blockedReason`/`reason` 对应文案，不改勾选/配置；
   - 迁移完成后若 `configuredBranch` 仍为旧值（理论上应 blocked），提示用户到通道配置修改/清空分支。
4. 机器码到文案键建议（中文/英文）：`syncV2.namespace.blocked.branchExplicit`、`...defaultBranchUnknown`、`...targetHasDifferentV2`、`...targetHasOtherData`、`...legacyMissing`、`...channelUnsupported`、`...channelUnconfigured`、`...migrate`、`...migrateTitle`、`...migrateMessage`、`...migrating`、`...migrated`、`...alreadyUnified`、`...planChanged`、`...legacyNotice`。
5. **验收口径（界面队）**：分支输入回填/保存/清空自动/非法错误、脏状态不误报；namespace 卡片在 unified/legacy/unsupported/unconfigured 四态渲染正确；迁移预览→确认→loading→成功/失败/409 全路径可用键盘操作且焦点回到触发按钮；不新增组件库，沿用 Card/Badge/Button/ConfirmDialog；覆盖 901×784 与 900×620 窄窗（无整页滚动/无裁切）；zh/en 文案齐全；client 单测覆盖新字段与新请求；真实 mockup 需先经用户点头（按团队流程）。

## 7 迁移/兼容可测场景清单（至少覆盖）

| 场景 | 预期 | 归属任务 |
|---|---|---|
| 全新空仓库（无任何 head） | 选本地默认分支或 `git.branch`，建分支，写 `objects/`，push；非 orphan 语义不破坏空仓初始化 | T2/T3 |
| 远端只有 v1 数据（默认分支有 `snapshots/` 等，无 `dsh-sync-v2`） | 选默认分支，成功 connect（不再 branch-missing），push 后两者共存，v1 文件字节不变 | T3/AC3 |
| 远端默认分支只有 v1 + 存在 `dsh-sync-v2`（含 v2 对象），无本机 identity | 自动继续 `dsh-sync-v2`（legacy），不改默认分支；namespace 显示 legacy | T2/T3 |
| 同上但本机 `work-identity.json` 记录旧分支 | 选 identity 的旧分支；若默认分支已有 v2 对象则选默认（统一优先） | T2/T3 |
| 默认分支已含 `objects/manifest.json`（已迁移/新用户） | 选默认分支；忽略旧分支 | T2/T3 |
| 远端有多个 heads、无 HEAD symref、无 v2 数据 | 显式 `git.branch` 可用；否则 `git-default-branch-unknown` 明确报错，不猜 | T2 |
| 旧 v1 客户端（≤v0.13.0）sparse clone 同分支 | `merge --ff-only`/add/commit/push 成功；`objects/` 不被落地/删除；adopt 在旧客户端可能拒绝 → 文档说明 | T8/AC8 |
| 新 v1 客户端（≥v0.15.0）sparse clone 同分支 | `syncDirs` 不含 objects（本计划收窄后），不下载 v2 对象；adopt 接受 `objects` | T8/AC8 |
| managed workdir 稀疏/部分克隆 | 工作树只落地 `objectsRoot`，`HEAD` 树完整；push 保留 v1 文件；filter 不支持回落全量 | T5/AC6 |
| v1 并发提交期间 v2 push 非快进 | 自动 fetch+merge+重试成功，双方数据都保留 | T4/AC5 |
| v2 并发改动 `objectsRoot` 期间 v2 push 非快进 | 不覆盖不 force；managed workdir 重置到 pin；下一轮成功；非 managed 报错 | T4/AC5 |
| managed workdir head/pin 分叉 | 自动 reset+clean `objectsRoot` 并 notice，不再永久卡 `git-non-fast-forward` | T4/AC5 |
| 迁移 preview/apply 正常 | planId、计数、门内重算；默认分支出现合并提交（v1+v2 全树）；旧分支保留；幂等；旧设备自动跟随 | T7/AC4 |
| 迁移时默认分支被并发推进/已有不同 v2 数据/无 v2 对象/显式 branch | 409 plan-changed 或 blocked；零写入；旧数据不变 | T7/AC4 |
| 时间线/恢复/自检/远端探测：统一分支与 legacy | 都用有效分支；`v1` 提交不污染 `objects/manifest.json` 时间线；恢复旧版本可用 | T6/AC7 |
| `git.branch` 配置读写/校验/schema v5 | round-trip、v4 读兼容、非法拒绝、旧插件读 v5 显示未配置（文档说明） | T1/AC1 |
| 探测失败（网络/认证） | 连接/状态如实报错，不切换命名空间、不写盘 | T2/T3 |
| 命名空间 API 错误码 | preview/apply/GET 400/409/200 与契约一致；写门 op 记录；路由计数更新 | T7/AC9 |

**验证命令（实现交付时）**：新增/相关 node 测试（`namespace/*.test.ts`、`git-provider.test.ts`、`git-connect-errors.test.ts`、`git-workdir-recovery.test.ts`、`host-diff.test.ts`、`remote-timeline.test.ts`、`remote-probe.test.ts`、`v2-workdir.test.ts`、`git-transport.test.ts`、`sync-config.test.ts`、`sync.test.ts`、`routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、route fence/parity）→ `npm run typecheck` → `npm run check:all`（并行阻断如实记录）→ `npm run build`（仅 build 用 `.tmp/buildtmp`）→ 集成阶段全量 `npm test`（系统 TEMP）→ `node scripts/check-plans.mjs` → 收尾 `git remote -v` 仍 GitHub、staged 空；先红后绿证据写入 walkthrough。
