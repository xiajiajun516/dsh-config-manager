# Changelog

本文档记录 dsh-config-manager 的发布亮点（中英双语）。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。
This file records release highlights of dsh-config-manager (bilingual: 中文 + English). Format: [Keep a Changelog](https://keepachangelog.com/).

> **发布流程**：打 tag 发布时 CI（`.github/workflows/publish.yml`）自动抽取**当前版本段**作为 GitHub Release 描述亮点；
> 如果忘记写当前版本段，CI 会 **fail fast** 拒绝发版，避免漏写。
>
> **Release workflow**: on tag push, CI extracts the current version's section as the release notes highlights;
> the build fails fast if the section is missing, so you cannot forget to update it.
>
> **条目落位（按改动性质分组）**：新条目一律先写进 `## [Unreleased]`，并放进对应分组 ——
> `### 🆕 新增 · Added` / `### 🔧 变更 · Changed` / `### 🐛 修复 · Fixed`（`🗑️ 移除 · Removed` / `🔐 安全 · Security` 同理）；
> 没有内容的分组**不写标题**。已发布的历史版本段保留当时写法，不回改。
>
> **一句话一条**：一条 = **一个用户能看懂的更新或修复**（中文一行 + 英文缩进续行），只写「现在能做什么 / 不再怎样」；
> **不写**文件名、测试名、字段与接口细节、根因过程、内部代号、未验证声明（这些留在 commit message 与 `docs/lessons/`）；
> 同一功能的多次迭代**合并成一条**，不为每次提交各写一条。
>
> **Where new entries go (grouped by change type)**: new entries land under `## [Unreleased]` in the matching group —
> `Added` / `Changed` / `Fixed` (and `Removed` / `Security` when applicable); omit empty groups.
> **One line per change**: one bullet = one user-visible update or fix (Chinese line + English continuation) — say what the user
> can now do, or what no longer happens. No file names, test names, field/interface details, root-cause narrative, internal ids
> or "not verified" notes (those belong in the commit message), and merge repeated iterations of one feature into one entry.
> Released sections keep the style they were written in.
>
> 体例细节、分组表、发版两道门禁与写后自检命令见项目 skill `.dsh/skills/changelog-writing/SKILL.md`（DSH 会自动发现并加载）。

## [Unreleased]

## [0.21.0] - 2026-12-31

> **单一对象级同步架构收口与体验修复**：彻底移除旧版同步（v1）引擎并收口为单一对象级同步架构，修复同步 2.0 冲突裁决与插件自定义数据目录解析问题，并在「关于」页新增支持作者与 Discord 社区入口。
>
> **Theme**: Consolidates onto the single object-level Sync 2.0 architecture (removing legacy Sync v1), fixes Sync 2.0 conflict resolution and plugin custom data-directory resolution, and adds Support the Author and Discord community links to the About tab.

### 🆕 新增 · Added

- **新增「支持作者」入口**：可以通过 GitHub Sponsors 或微信赞赏码自愿支持作者；README、「关于」页与仓库 Sponsor 按钮都能到达。
  **Added a "Support the author" entry**: support the project voluntarily via GitHub Sponsors or the WeChat 赞赏码; reachable from the READMEs, the About tab and the repository's Sponsor button.
- **新增 Discord 交流群入口**：可在「关于」页直接打开 Discord 交流群链接，或在 README 扫码加入社区交流与反馈。
  **Added a Discord community entry**: open the Discord community link directly from the About tab, or scan the QR code in the README to join discussions and share feedback.

### 🗑️ 移除 · Removed

- **彻底移除旧版同步（v1）引擎、路由与界面**：统一收口为单一对象级同步架构并扁平化同步模块目录，同步保留本机历史快照的恢复与撤销读取能力。
  **Removed legacy sync v1 engine, routes, and UI**: consolidated onto the single object-level sync architecture with a flattened sync module layout while preserving local snapshot reading for restore and undo.

### 🐛 修复 · Fixed

- **修复依赖锁文件缺少两个会话相关条目导致的全新环境安装失败**（`#270`）。
  **Fixed clean-install failures caused by two missing session package entries in the dependency lockfile** (`#270`).
- **修复 v3 协议声明的插件数据目录在导出、备份与恢复时路径归类错误**：按设置或环境变量解析出的相对路径与位于 `$DSH_HOME` 内的绝对路径现在会正确归到 `$DSH_HOME`，不再落到用户主目录或被跳过。（issue #277）
  **Fixed v3 plugin data-directory declarations resolving to the wrong root during export, backup, and restore**: relative paths from settings or environment variables and absolute paths inside `$DSH_HOME` are now classified under `$DSH_HOME` instead of falling back to the user's home directory or being skipped. (issue #277)
- **修复同步 2.0 冲突裁决在远端清单与实际对象内容不一致时恒报「状态已变化，需要重新确认」、三种裁决都无法提交的问题**（`#281`）：裁决校验现在直接核对远端实际对象内容，双向同步采用远端后也会顺手修正过期清单；若远端对象为未解锁密文或分块损坏，会明确提示无法判定而不是误报状态变化。
  **Fixed Sync 2.0 conflict resolution getting stuck on "state changed, please reconfirm" for all three actions when the remote manifest drifted from the actual object bytes** (issue #281): resolution checks now verify the actual remote object bytes directly and bidirectional sync repairs the drifted manifest in the same round after choosing the remote version; unreadable encrypted objects or missing chunks report an undetermined error instead of a false conflict-changed failure.
- **修复插件的设置命名空间与 npm 包名不一致时，按设置自定义的数据目录在导出、备份与恢复中读不到设置、回退默认位置的问题**（`#276`）：现在会按插件在 DSH 中的实际设置条目读取，改过自定义目录的记忆类插件数据能正确跟随；存在多个设置条目且取值不一致时会给出明确诊断并回退声明的默认位置。
  **Fixed plugins whose settings namespace differs from their npm package name not following a user-customized data directory during export, backup, and restore** (issue #276): settings are now read from the plugin's actual DSH settings entry, so memory-class plugins with a custom path are backed up from that path; when multiple settings entries hold conflicting values, a clear diagnostic is reported and the declared default location is used.

## [0.20.0] - 2026-12-29

> **多 Git 托管方预设、私有仓库选择器与凭据复用加固**：内置常见 Git 托管方预设并将「从我的仓库中选择」面板扩展至 GitCode / Gitee / GitLab，同时彻底修复 partial clone 懒取引发的系统 GCM 凭据弹窗与非 GitHub 仓库的误报提示。
>
> **Theme**: Multi-host Git presets, private repository picker, and hardened non-interactive authentication — adds built-in presets for common Git hosts, extends the repository picker to GitCode / Gitee / GitLab, and fixes GCM prompts and false GitHub sign-in banners on non-GitHub repositories.

### 🆕 新增 · Added

- **「从我的仓库中选择」面板现已支持 GitCode、Gitee 与 GitLab 私有仓库**：抽离统一 `listPrivateRepos` / `createPrivateRepo` 适配器与通用仓库端点，已保存对应平台访问令牌时可直接列出并新建私有仓库（始终只列私有、只建私有），切换托管方时自动清空上一平台列表（`#261`）。
  **"Pick one of my repositories" now supports GitCode, Gitee, and GitLab private repositories**: extracted a unified `listPrivateRepos` / `createPrivateRepo` adapter and generic repository endpoint so saved tokens can list and create private repositories directly (strictly private-only), automatically clearing stale lists when switching hosts (`#261`).
- **Git 同步通道新增 GitCode、Gitee、GitLab、Bitbucket 与 CNB 默认托管方预设**：配置弹窗内可直接选择常见托管方查看地址示例与个人访问令牌指引（不自动保存含占位符的无效地址），并为 Bitbucket（`x-token-auth`）与 CNB（`cnb`）自动使用平台要求的 HTTP Basic 认证用户名（`#261`）。
  **Added built-in Git hosting presets for GitCode, Gitee, GitLab, Bitbucket, and CNB**: you can now select common hosts in the Git channel dialog for URL placeholders and personal access token guidance (without auto-saving placeholder URLs), with automatic HTTP Basic Auth usernames for Bitbucket (`x-token-auth`) and CNB (`cnb`) (`#261`).

### 🐛 修复 · Fixed

- **修复已保存的 GitCode 等 HTTP(S) 访问令牌在后续同步时仍弹出系统凭据管理器并误报「GitHub 登录已失效」的问题**：所有插件发起的 git 子进程现在统一禁用交互提示与 GCM 弹窗，并在存在访问令牌时为全部子命令注入认证头，同时仅在 GitHub 仓库地址下检查与展示 GitHub 登录状态（`#261`）。
  **Fixed saved GitCode and other HTTP(S) access tokens still triggering system Git Credential Manager prompts and false "GitHub sign-in invalid" banners during subsequent syncs**: all git subprocesses spawned by the plugin now disable interactive prompts and GCM, inject authorization headers for all commands when a token is configured, and only validate or show GitHub sign-in UI for GitHub repository URLs (`#261`).

- **修复加密备份在未内嵌凭据或凭据文件为空时被导入误报「凭据清单为空」的问题，并在读取凭据文件出错时直接中止导出**：现在区分「文件分区处理过敏感内容」与「备份内嵌了凭据原文」两种状态，只加密不导出凭据或源机凭据文件缺失/为空时不再于导入阶段误报，同时在明确勾选包含凭据但读取凭据文件失败（如权限不足或被占用）时立即报错中止，避免产出残缺备份（`#265`）。
  **Fixed encrypted backups without embedded credentials (or with an empty credentials file) falsely warning that the credential payload could not be read on import, and failed fast when reading the credentials file errors during secret export**: the archive now distinguishes file-section secret handling from embedded credential plaintext, eliminating false warnings when credentials were intentionally excluded or absent/blank, while aborting exports that explicitly include secrets if reading the credentials file fails due to permissions, locking, or I/O errors (`#265`).
- **目标 profile 尚未安装声明插件时，对应的插件数据导入计划现在会提示需先安装该插件并跳过写入，不再笼统标为 `Error`**：导入 `pluginData` / `pluginAssets` 时若识别到对应插件尚未安装，相关条目会标为依赖缺失告警（不写入目标、不触发回滚），并直接指明需要安装的插件名；若插件已安装但声明路径已变更，也会给出明确提示（`#264`）。
  **When a target profile has not installed the plugin declaring backup data, those plugin-data import items now warn that you need to install the plugin first instead of reporting generic `Error` items**: missing plugins are classified as dependency warnings (zero writes, no rollback trigger) naming the plugin to install, and changed declarations report a dedicated message (`#264`).
- **修复 DSH 0.4.0+ 工作区导出缺少目录路径导致无法恢复自己备份的问题，并对孤立工作区与旧版损坏包给出明确提示**：导出工作区及会话回退归位时现在能从新工作区结构解析主目录；遇到无法解析目录的孤立或损坏工作区会跳过并记录明确告警，不再中断整份备份；导入缺少目录路径的旧版损坏备份时也会直接提示需要升级后重新导出（`#260`）。
  **Fixed DSH 0.4.0+ workspace exports losing directory paths (which blocked restoring self-generated backups), with clear warnings for orphaned workspaces and older broken archives**: workspace export and session fallback attachment now resolve main directories from the new workspace layout; orphaned or unresolvable workspaces are skipped with explicit warnings instead of aborting the entire backup; importing older backups missing workspace paths now explains clearly that you need to upgrade and re-export (`#260`).

## [0.19.3] - 2026-12-27

> **离线与宿主插件数据安全扫描对齐**：使离线备份对插件数据目录的符号链接、Windows Junction 与单文件区域处理与宿主导出完全对齐。
>
> **Theme**: Offline & host plugin-data safety scan parity — aligns offline backup handling of symlinks, Windows junctions, and single-file declared areas with host exports.

### 🐛 修复 · Fixed

- **离线备份的插件数据目录现在与宿主导出一致跳过符号链接与 Windows Junction 并提示告警，同时完整支持单文件声明区域**：跨盘迁移后通过符号链接或 Junction 保留原路径的插件数据在离线与宿主两端都会安全跳过并给出明确提示，不再出现离线端跟随链接而宿主端拒绝的行为差异（`flizzywine/dsh-tavern#2320`）。
  **Offline plugin-data backups now match host exports by skipping symlinks and Windows junctions with warnings, and consistently support single-file declared areas**: plugin data relocated via symlinks or junctions is now skipped with visible warnings on both offline CLI and host exports, eliminating the previous divergence (`flizzywine/dsh-tavern#2320`).

## [0.19.2] - 2026-12-27

> **离线备份与宿主恢复对齐及同步可靠性修复**：修复离线备份对 DSH 主目录插件数据的归档编码并统一收集/装配事实源，同时修复同步「本机为准」重开、本地插件打包哈希漂移与推送冲突提示。
>
> **Theme**: Offline backup & host restore parity and sync reliability fixes — aligns offline plugin-data archive encoding and collection/assembly with the host importer, and fixes Sync "Keep Local" reopening, local plugin tarball determinism, and push conflict warnings.

### 🐛 修复 · Fixed

- **离线备份生成的插件数据归档现在可以直接通过宿主导入恢复**：修复离线备份对 DSH 主目录插件数据的归档路径格式与宿主恢复校验不一致的问题，同时补齐离线收集对内置插件数据来源与预留目录的覆盖（`flizzywine/dsh-tavern#2320`）。
  **Offline backup archives containing plugin data can now be restored directly through the host importer**: fixes the archive path format mismatch for DSH-home plugin data between offline backup and host restore, and aligns offline collection with built-in plugin data sources and reserved plugin directories (`flizzywine/dsh-tavern#2320`).
- **同步冲突选择「本机为准」不再因分区哈希漂移或本机更新而反复重开**：同步配置现在会稳定忽略宿主运行时元数据，且「本机为准」在远端未变时允许以最新本机内容推送收敛。（issue #247）
  **Sync conflict "Keep Local" resolutions no longer reopen repeatedly on section hash drift or local updates**: configuration hashing now ignores volatile host runtime metadata, and "Keep Local" converges with the latest local state whenever the remote side has not changed. (issue #247)
- **本地源插件打包字节跨设备一致，且推送预检弹窗现在会提示未决冲突**：为本地插件的 `.tgz` 归档规范化元数据与条目顺序以消除同步哈希漂移，同时在推送预检存在冲突时显示告警提示。
  **Local-source plugin tarballs are now byte-deterministic across devices, and the push preview dialog surfaces unresolved conflicts**: normalizes `.tgz` metadata and entry order for local plugins to prevent sync hash drift, and displays a warning banner in push previews when conflicts exist.

## [0.19.1] - 2026-12-27

> **离线归档插件数据过滤对齐**：使离线备份归档与运行时导出一致地遵守插件数据目录的排除、白名单、缓存、跳过、资源分区与父子扣除规则。
>
> **Theme**: Offline backup plugin-data filtering parity — aligns offline backup archiving with runtime export for plugin data exclusions, allowlists, caches, skipped areas, asset routing, and parent-child deductions.

### 🐛 修复 · Fixed

- **离线备份归档现在与运行时导出一致地过滤插件数据目录**：离线收集插件数据时会自动跳过缓存与标记跳过的区域，正确区分资源分区，并按插件声明的排除规则、白名单与父子扣除过滤文件。
  **Offline backup archiving now filters plugin data directories consistently with runtime export**: offline collection skips cache and skipped areas, routes asset areas separately, and applies declared exclude/include rules and parent-child deductions.

## [0.19.0] - 2026-12-27

> **支持 `dsh.dataDirs` v3 协议**：新增从插件自身宿主设置读取自定义目录、SQLite WAL 数据库在线一致性快照与恢复清理，并同步上游 `dsh-data-dirs@1.2.0` 规范与一致性向量。
>
> **Theme**: `dsh.dataDirs` v3 protocol support — adds host-proxied plugin setting path lookup, online SQLite WAL snapshot and restore cleanup, and syncs upstream `dsh-data-dirs@1.2.0` schemas and conformance vectors.

### 🆕 新增 · Added

- **插件数据目录支持从宿主设置解析自定义路径与 SQLite WAL 一致性快照**：声明了 v3 协议的插件现在可以由宿主代理读取自身插件设置中的自定义数据目录，并在导出活跃 SQLite WAL 数据库时自动做在线一致快照、恢复时清理残留事务日志碎片，降低热拷损坏风险。
  **Plugin data directories now support host-setting path lookup and SQLite WAL consistent snapshots**: plugins declaring protocol v3 can let the host read their custom data directory from their own plugin settings namespace, capture online consistent snapshots of active SQLite WAL databases during export, and clean up stale WAL sidecar files on restore.

## [0.18.1] - 2026-12-26

> **同步 2.0 落地可靠性与 `dsh.dataDirs` 协议收敛**：修复同步 2.0 拉取 `plugins` 分区遇到告警项失败与桌面端内置补丁层漏读问题，修复 `settings` 未设置命名空间导致的永久未落地问题，并完成 `dsh.dataDirs` 协议外迁与相对路径校验收紧。
>
> **Theme**: Sync 2.0 landing reliability and `dsh.dataDirs` protocol extraction — fixes Sync 2.0 `plugins` pull failures on warning items and missing desktop bundle layers, fixes `settings` getting stuck unlanded on unset namespaces, and extracts the `dsh.dataDirs` protocol with stricter relative path validation.

### 🔧 变更 · Changed

- **`dsh.dataDirs` 协议外迁至独立仓库并收紧插件路径校验**：插件数据目录声明协议规范与 Schema 已拆分至独立仓库 [`dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs)，本仓改作参考实现并通过锁定机器产物防漂移；插件 `package.json` 声明现在严格只接受相对 `path`（本地「自定义数据」规则仍支持主目录外绝对路径）。（[#239](https://github.com/xiajiajun516/dsh-config-manager/issues/239)）
  **`dsh.dataDirs` protocol extracted to standalone repository with stricter plugin path checks**: the specification and schemas now live in [`dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs) while this repository acts as a reference consumer locked to verified machine artifacts; plugin `package.json` declarations now strictly require relative `path` values (local custom-data rules still allow absolute paths outside home). ([#239](https://github.com/xiajiajun516/dsh-config-manager/issues/239))

### 🐛 修复 · Fixed

- **同步 2.0 拉取插件清单不再整体失败，也不会把本机补丁层写坏**：桌面端能正确读到内置插件的补丁层，插件清单与补丁配置可正常从远端落地；补丁链读不全时不再写入第二条同 id 的 insert。（issue [#241](https://github.com/xiajiajun516/dsh-config-manager/issues/241)）
  **Sync 2.0 no longer fails the whole plugins section on pull, and no longer corrupts the local patch layer**: built-in plugin patch layers are read correctly on desktop so the plugin manifest and patch config land from the remote; when the patch chain is incomplete, no second insert for the same id is written. (issue [#241](https://github.com/xiajiajun516/dsh-config-manager/issues/241))
- **设置分区不再因一个「未设置」的命名空间反复卡在未落地**：值为空（undefined）的命名空间导出时按默认值写出 `value`，旧版导出缺 `value` 的载荷也仍能正常读入；本机再导出与远端一致后，设置分区可干净落地。（issue [#242](https://github.com/xiajiajun516/dsh-config-manager/issues/242)）
  **The settings section no longer gets stuck as unlanded because of one unset namespace**: a namespace whose value is undefined is now exported with `value` written as its default, and legacy payloads missing `value` are still accepted; once the re-export matches the remote the settings section lands cleanly. (issue [#242](https://github.com/xiajiajun516/dsh-config-manager/issues/242))

## [0.18.0] - 2026-12-25

> **同步命名空间统一、多规则自定义数据与 DSH 0.4 支持**：同步 2.0 默认与旧版共用分支/命名空间并修复多通道、鉴权与启动抢锁问题，新增多规则自定义数据分区并统一空间清理页，同时支持 DSH 0.4。
>
> **Theme**: Unified Sync 2.0 namespace, multi-rule custom data, and DSH 0.4 support — Sync 2.0 now shares the default branch/namespace with v1 and fixes multi-channel, auth, and startup locking issues; adds multi-rule custom data and a unified Space cleanup page; and supports DSH 0.4.

### 🆕 新增 · Added

- **支持 DSH 0.4（0.4.0-alpha.1）**：插件可通过 DSH 0.4 的兼容性预检并正常加载，同时保留对旧版 DSH（含 0.3 及更早系列）的兼容。（[#228](https://github.com/xiajiajun516/dsh-config-manager/issues/228)）
  **DSH 0.4 (0.4.0-alpha.1) support**: the plugin passes host compatibility preflight and loads on DSH 0.4 while preserving compatibility with earlier releases including the 0.3 line. ([#228](https://github.com/xiajiajun516/dsh-config-manager/issues/228))
- **新增多规则「自定义数据」分区与规则页**：支持按完整 `dsh.dataDirs` 协议创建多条独立命名的自定义数据规则，并在导出、定时备份与同步内容选择器中按规则分组勾选；规则随自身配置导出，导入到缺少对应规则的机器时会生成可确认的「创建规则」项且不覆盖本地同名规则；同步 2.0 也支持在显式勾选后同步主目录外的规则路径。（[#179](https://github.com/xiajiajun516/dsh-config-manager/issues/179)）
  **Multi-rule "Custom data" section and rules page**: define multiple named custom data rules using the full `dsh.dataDirs` protocol, pick them grouped by rule in export, scheduled backup, and sync content pickers, and carry rule declarations across machines (imports prompt to create missing rules without overwriting local ones); Sync 2.0 supports paths outside home when backed by a matching local rule and explicitly selected. ([#179](https://github.com/xiajiajun516/dsh-config-manager/issues/179))
- **环境 › 空间统一为「占用与删除」**：除运行中的环境锁外，所有占用项（含回滚点库、备份文件、同步配置与工作副本、账本与祖先缓存等）均可逐项勾选删除，可重建缓存支持一键勾选，不可恢复项会逐项说明后果并要求确认，部分失败保留失败项以便重试。
  **Environment › Space is now one "Usage & deletion" page**: except the active environment lock, every usage row (rollback points, backup files, sync config and working copies, ledger and ancestor cache, etc.) can be selected and deleted item by item, rebuildable caches support one-click selection, irreversible items explain their consequences and require confirmation, and failed items stay selected for retry.
- **同步页新增「数据位置」与按通道迁移入口**：按已配置通道分别展示数据位置与状态（Git、WebDAV、S3、Gist）；数据仍在旧位置时可逐通道预览并迁移到统一位置（旧数据保留不删）；Git 通道新增可选的「仓库分支」，留空自动使用远端默认分支。
  **Sync page now shows data locations and per-channel migration**: each configured channel displays its own data location and status (Git, WebDAV, S3, Gist); data at a legacy location can be previewed and migrated per channel while keeping old data intact; Git channel settings gain an optional repository branch that defaults to the remote default branch when blank.

### 🔧 变更 · Changed

- **Git 通道同步 2.0 默认与旧版共用同一分支**：新仓库和纯旧版仓库不再另建 `dsh-sync-v2` 分支，同步 2.0 数据落在默认分支 `objects/` 下，从旧版升级不再因缺少该分支卡住；已有旧分支数据的设备继续沿用并可一次性迁移到默认分支（旧分支保留不删）。（[#225](https://github.com/xiajiajun516/dsh-config-manager/issues/225)）
  **Git Sync 2.0 now shares the default branch with v1 backups**: new and v1-only repositories no longer require a separate `dsh-sync-v2` branch — Sync 2.0 writes under `objects/` on the default branch so upgrades from v1 no longer stall on a missing branch; devices with legacy branch data keep using it and can migrate once to the default branch while keeping the old branch. ([#225](https://github.com/xiajiajun516/dsh-config-manager/issues/225))
- **WebDAV / S3 同步 2.0 数据统一落到旧版命名空间的 `objects/` 下**：新用户和纯旧版远端不再与旧版数据分叉；旧 `/v2` 位置的设备继续沿用并可在同步设置里逐通道一次性迁移到统一位置（旧数据保留不删、失败可续跑），Gist 保持现状。
  **WebDAV / S3 Sync 2.0 data now lives under `objects/` in the v1 namespace**: new and v1-only remotes no longer diverge from v1 storage; devices on legacy `/v2` paths continue using them and can migrate once per channel in sync settings (old data kept, resumable on failure), while Gist is unchanged.
- **同步 2.0 通道卡操作与预览按真实能力与目标通道生效**：非活动通道卡上的差异预览、推送、拉取与历史版本恢复均作用于该卡自身通道，弹窗明确标注目标通道，自动同步按各自通道执行；Git / WebDAV / S3 不再显示不生效的「导出密钥」开关或误报「含凭据」（Gist 保留该能力）。（[#223](https://github.com/xiajiajun516/dsh-config-manager/issues/223)、[#226](https://github.com/xiajiajun516/dsh-config-manager/issues/226)）
  **Sync 2.0 channel cards and previews reflect the target channel and real capabilities**: diff, push, pull, and version restore actions from any channel card now target that card's own channel with the target labeled in dialogs and auto-sync running per channel; Git, WebDAV, and S3 no longer show the ineffective "Export secrets" toggle or falsely claim credentials are included (Gist keeps it). ([#223](https://github.com/xiajiajun516/dsh-config-manager/issues/223), [#226](https://github.com/xiajiajun516/dsh-config-manager/issues/226))

### 🐛 修复 · Fixed

- **含本地插件的大备份现在可以正常导入**：不再因内容体积超过旧上限而导入失败，导出预览也会计入本地插件体积以贴近真实大小。（[#219](https://github.com/xiajiajun516/dsh-config-manager/issues/219)）
  **Large backups with local plugins now import normally**: imports no longer fail for exceeding the old size cap, and export previews now include local plugin sizes for more accurate estimates. ([#219](https://github.com/xiajiajun516/dsh-config-manager/issues/219))
- **同步 2.0 技能分区不再因虚拟技能反复失败**：仅同步磁盘上的真实技能文件，远端已有旧虚拟技能条目按普通技能落盘且不再误标为双侧冲突，写入前本机变动如实报为本地状态错误。（[#220](https://github.com/xiajiajun516/dsh-config-manager/issues/220)）
  **Sync 2.0 skills no longer fail repeatedly on virtual skills**: only real files on disk are synced, existing remote virtual-skill entries materialize locally instead of triggering false two-sided conflicts, and local precondition changes report as local state errors. ([#220](https://github.com/xiajiajun516/dsh-config-manager/issues/220))
- **DSH 0.3.0 上通过局域网打开内嵌面板不再 403**：已适配新版宿主信任校验并兼容旧版 DSH；宿主信任服务暂不可用时返回可重试的明确错误。（[#221](https://github.com/xiajiajun516/dsh-config-manager/issues/221)）
  **Embedded panel is no longer rejected with 403 over LAN on DSH 0.3.0**: adapted to the new host trust check while staying compatible with older DSH versions, returning a clear retryable error when the trust service is unavailable. ([#221](https://github.com/xiajiajun516/dsh-config-manager/issues/221))
- **包名含 UUID 的本地插件不再从备份漏掉**：适配新版 npm 的脱敏打包文件名，备份仍能准确收录真实打包产物。（[#222](https://github.com/xiajiajun516/dsh-config-manager/issues/222)）
  **Local plugins with UUID package names are no longer dropped from backups**: backups resolve the real tarball even when newer npm masks the packed filename. ([#222](https://github.com/xiajiajun516/dsh-config-manager/issues/222))
- **Gitee 同步不再因认证头大小写被 401 拒绝**：发往远端的 Basic 认证头改为规范大小写，Gitee 私有仓库可正常连接同步。（[#224](https://github.com/xiajiajun516/dsh-config-manager/issues/224)）
  **Gitee sync is no longer rejected with 401 by auth header casing**: Basic authorization headers now use canonical casing so private Gitee repositories sync normally. ([#224](https://github.com/xiajiajun516/dsh-config-manager/issues/224))
- **启动后的定时备份与自动同步改为延迟 2 分钟执行**：避免插件加载阶段抢锁卡住 DSH 启动，定时与手动执行不受影响。（[#227](https://github.com/xiajiajun516/dsh-config-manager/issues/227)）
  **Startup-triggered backups and auto-sync now defer by 2 minutes**: avoids holding the environment lock during plugin activation on large configurations; scheduled and manual runs are unchanged. ([#227](https://github.com/xiajiajun516/dsh-config-manager/issues/227))
- **环境页启动档案不再因 Electron 运行时指纹失败**：桌面端优先使用 PATH 上的普通 Node 运行 DSH CLI，避免触发原生插件白名单报错；找不到 Node 时再回退 Electron。
  **Profile launch from Environment page no longer fails on Electron runtime fingerprints**: desktop hosts now prefer plain Node on PATH for the DSH CLI to avoid native addon allowlist errors, falling back to Electron only when Node is absent.
- **旧版本留下的虚拟技能冲突不再卡在裁决页**：只存在于技能服务而不在磁盘的旧冲突记录会在打开工作台或重试旧裁决时自动清理，真实技能冲突不受影响。
  **Legacy virtual-skill conflicts no longer block the conflict workbench**: stale conflict records for service-only skills are cleared when loading the workbench or retrying a stale decision, leaving real disk-backed skill conflicts intact.
- **同步 2.0 基线按远端位置隔离**：换仓库、换分支或换通道不再沿用旧位置基线；旧版遗留的无归属基线会明确提示并支持一键归档「重新开始」（不动远端数据）。
  **Sync 2.0 baselines are now scoped to their remote location**: switching repository, branch, or channel no longer inherits an old baseline, and unowned legacy baselines can be archived locally with one click ("Start fresh") without touching remote data.
- **中文或含空格的同步子目录下不再误显示「尚无 v2 数据」**：数据位置卡与旧位置迁移检测现可正确识别被转义的 Git 路径。
  **Sync subdirectories with non-ASCII characters or spaces no longer show "no v2 data yet"**: data location and legacy migration checks now recognize escaped Git paths accurately.
- **环境空间页底部卡片不再重叠**：合并「释放空间」与「同步账本与祖先缓存」为同一张底部清理卡，矮窗口下可内部滚动且按钮全部可达。
  **Space page bottom cards no longer overlap**: "Reclaim space" and "Sync ledger and ancestor cache" now share one scrollable bottom card so all cleanup actions stay reachable on shorter windows.

### 🗑️ 移除 · Removed

- **移除附加文件（extras）分区与覆盖体检**：旧备份中的 `extras/` 导入时自动忽略，覆盖体检命令与界面一并下线；原附加文件可改用新的「自定义数据」规则接管。（[#179](https://github.com/xiajiajun516/dsh-config-manager/issues/179)）
  **Removed the extras section and coverage audit**: `extras/` in legacy backups is ignored on import and coverage audit commands/UI are removed; use the new custom data rules instead. ([#179](https://github.com/xiajiajun516/dsh-config-manager/issues/179))
- **产物库不再显示「远端快照」**：远端历史与版本恢复统一收口到同步页（v1 历史快照下拉与同步 2.0「从某一版恢复对象」），产物库只保留本机快照、备份文件与市场配置。（[#223](https://github.com/xiajiajun516/dsh-config-manager/issues/223)）
  **Removed "Remote snapshots" from the artifact library**: remote history and version restore now live exclusively on the Sync page while the library keeps local snapshots, backup files, and marketplace configs. ([#223](https://github.com/xiajiajun516/dsh-config-manager/issues/223))
- **同步页不再自动执行旧版数据迁移**：打开同步页不再在后台自动迁移旧状态或自动推送；旧状态与本地快照保留不删，纯旧版远端改由正常的首次同步 2.0 写入处理。
  **Removed automatic v1 data migration on opening Sync**: opening the Sync page no longer migrates legacy state or pushes in the background; legacy state and local snapshots are kept, and v1-only remotes are handled by normal first-time Sync 2.0 pushes.


## [0.17.0] - 2026-12-18

> **同步 2.0 更可靠、更好查、更省心**：不丢数据、不假成功、不泄露本机信息——未裁决冲突有了工作台，旧版本恢复改为后台批量执行，活动页如实显示同步进度。
>
> **Theme**: Sync 2.0 is more reliable, easier to review, and lighter on disk — no lost data, no false success, no leaked local details, plus a conflict workbench, background batch restore, and truthful sync progress in Activity.

### 🆕 新增 · Added

- **插件数据目录可以声明在 DSH 自己的主目录下**：插件作者把声明协议升级到第 2 版后，可以把数据目录声明在 DSH 自己的主目录下；换机恢复时会按新机器的位置自动落位，不必再按系统主目录写死路径；协议也重新提供了英文规范，方便国际插件作者阅读和接入。
  **Plugin data directories can live under DSH's own home**: with declaration protocol version 2, plugin authors can declare data directories under DSH's own home, and restoring on another machine places them under that machine's DSH home automatically instead of hard-coding paths relative to the OS home; an English specification of the protocol is available again for international plugin authors.
- **未裁决冲突改为工作台**：同步页只显示冲突数量和类型摘要；进入工作台后可按路径搜索、按类型和分区筛选（搜索在左、筛选在右），查看本机 / 远端 / 共同祖先三侧证据，再逐条或批量选择结果——本机为准、远端为准，两边都有内容时也可以两边都删除；单侧已删除时同样能选本机为准或远端为准，分别删掉另一端。批量操作先确认，再逐项报告失败。
  **Unresolved conflicts now have a workbench**: the sync page shows only a count and type summary; the workbench adds path search, type and section filters (search on the left, filters on the right), three-way evidence, and single or batch target-state choices — Local wins, Remote wins, or Delete both when both sides have content; even when one side was already deleted you can pick Local wins or Remote wins to remove the other side. Batch actions confirm first, then report failures item by item.
- **可撤销的同步操作更易读**：同步页卡片只列最近 5 条，带来源计数和代表路径；点击整行即可展开或收起改动与差异（长内容可横向滚动），撤销和展开按钮固定在每行右上角同一行，展开前后不再位移；撤销确认弹窗里的对象清单留有内边距；全量页支持路径搜索、来源 / 分区 / 时间筛选和分页；撤销仍逐条确认。
  **Undoable sync actions are easier to inspect**: the sync page card lists the latest 5 with source counts and representative paths; click a row to expand or collapse its changes and diff (long content scrolls horizontally), with the undo and expand buttons staying together at the top-right of each row without shifting; the undo confirmation dialog pads its object list away from the border; the full view adds path search, source/section/time filters, and paging; undo still asks for confirmation per operation.
- **同步占用的磁盘空间自动清理**：撤销账本和祖先缓存不再无限增长——默认保留最近 100 次同步操作和 256 MiB，超出后自动回收旧记录和不再需要的对象，并清掉崩溃残留；「环境 › 空间」可查看占用并手动立即清理；超出保留范围的旧版本会明确提示已不在保留范围内。
  **Automatic cleanup for the sync ledger and ancestor cache**: sync no longer lets the undo ledger and ancestor cache grow without bound — it keeps the latest 100 sync operations and 256 MiB by default, then reclaims old records, unneeded objects, and crash leftovers; Environment › Space shows usage and offers manual cleanup; versions outside the retention window clearly report that they are no longer retained.

### 🔧 变更 · Changed

- **DS Bot 的数据改为按区域单独勾选**：团队状态、定时任务、分段交接、协调数据库、台账、记忆、插件存储、浏览器配置与下载、学习状态、IM 连接、旁注卡片、侧栏状态、头像、背景、交接结果与报告等可以各自勾选，不再合在一个单元里；原先误写成「工作区」的名称也改为对应的数据名称。
  **DS Bot data can now be selected area by area**: team state, scheduled tasks, segment notes, the coordination database, ledger, memory, plugin storage, browser profiles and downloads, learning state, IM connections, aside cards, side panel state, avatars, backgrounds, handoff results, and reports can each be selected on their own instead of being one unit, and the old "Workspace" label now names each data area accurately.
- **DS Bot 数据的备份与同步范围收紧**：dsh-mnemon 不再作为内置插件数据采集，改由插件自身声明的数据目录提供，未声明前不会出现在备份、同步与导入白名单里；内置收录范围按 DS Bot 自己的存储清单收紧，凭据、运行锁、可重建缓存与临时文件不再进入普通备份，记忆、台账、协调库、插件数据、浏览器配置（不含 cookies）、头像与背景等持久团队数据照常收录；DSH 自身与 DS Bot 的数据也照旧收录。
  **Tighter backup and sync scope for DS Bot data**: dsh-mnemon is no longer collected as built-in plugin data and now relies on directories declared by the plugin itself, staying out of backups, syncs, and import allowlists until then; built-in collection follows DS Bot's own storage manifest, keeping credentials, runtime locks, rebuildable caches, and temporary files out of regular backups while durable team data such as memory, ledgers, the coordination database, plugin data, browser profiles (without cookies), avatars, and backgrounds is still collected; DSH's own and DS Bot data are still included as before.
- **从某一版恢复对象改为后台批量恢复**：同步页入口如实改名为「从某一版恢复对象」；恢复弹窗只列 Sync 2.0 版本时间线，不再混入旧版快照；新推送的版本会带上设备名，旧记录只存了设备 ID 时显示本机当前设备名，无法识别则显示「设备未知」而不是一串 UUID。确认后弹窗立即关闭，恢复在后台进行：先校验所选版本的清单，再逐项恢复，进度显示在运行中心，失败项不影响其余项；恢复只写入该版本有效归属的路径，校验失败会回滚并报错；恢复前自动留安全副本，可在同一入口查看并退回，并按份数与天数自动清理；打开入口时默认只读本地版本时间线，手动刷新才联网。
  **Restoring from a version now runs as a background batch**: the sync-page entry is renamed to say it restores objects, the restore dialog lists only the Sync 2.0 timeline and no longer mixes in Sync v1 snapshots, and newly pushed versions carry device names while older records that only stored a device ID show this machine's current device name or "Unknown device" instead of a UUID. On confirm the dialog closes immediately and restoring runs in the background: the chosen version's inventory is checked first, then items are restored one by one, progress shows in the Run Center, and a failed item does not stop the rest; restores write only to paths the version validly owns and roll back with an error if verification fails; pre-restore safety copies can be inspected and reverted from the same entry and are pruned by count and age; opening the entry reads the local timeline first and only fetches remotely on manual refresh.
- **自动同步更省、更一致**：自动同步统一走一套带节流、退避与历史记录的调度入口；没有变化时只做一次远端版本探测，不再排任务、不显示「正在同步」也不占用同步锁，只有远端或本地确有变化才执行完整同步；一轮里已同步过的对象不再重复回读远端文件；没有变化的轮次不会写入远端、生成新版本，也不会改动后续差异的比较基准；自动同步的历史、失败计数、退避与空轮成功时间也与手动同步一致。
  **Autosync does less work when nothing changed**: autosync now runs through one scheduling path with throttling, backoff, and run history; when nothing changed it performs a single lightweight remote version probe without queuing tasks, showing a "syncing" card, or taking the sync lock, and only runs a full sync when the remote or local side actually changed; objects already synced in a round are not read back from the remote again; no-change rounds write nothing to the remote, create no new version, and do not advance the comparison baseline; autosync history, failure counts, backoff, and empty-round success time now match manual sync.
- **S3 / WebDAV 历史版本真正保留旧对象**：每次推送都会归档对象副本（复用未变化内容、按约定保留最近 50 版并回收不再被引用的副本），旧版本对象被后续同步覆盖后仍能按该版本恢复；旧格式的归档清单也仍能正常列出。
  **S3 / WebDAV history versions now really keep old objects**: each push archives object copies (reusing unchanged content, keeping the latest 50 versions, and reclaiming unreferenced copies), so old objects remain restorable after later syncs overwrite them; legacy archive manifests still list correctly.

### 🐛 修复 · Fixed

- **同步失败不再假装成功**：远端元数据损坏、恶意的 WebDAV 路径、GitHub 多级目录列举不完整、超长对象标识混淆、Gist 非法编码等异常现在会被识别并拒绝，不再静默忽略或误报成功；重复、空、未知或不允许同步的分区会明确报错；差异预览与只读查询并发时不再串结果，过期或伪造的预览请求会被拒绝；写入串行进行，取消只影响目标任务，提交前后的竞态不再误报失败或留下永远运行中的任务；Git 通道只读取固定的远端提交，不把未提交改动、共享工作树或当前检出的切换当成远端内容；中断后残留且可证明失效的同步锁可以明确回收，仍被占用的锁不会被删除。
  **Sync failures no longer masquerade as success**: corrupt remote metadata, malicious WebDAV paths, incomplete GitHub multi-level listings, colliding overlong object ids, and invalid Gist encodings are now detected and rejected instead of silently ignored or reported as success; duplicate, empty, unknown, or non-syncable sections return a clear error; concurrent diff previews and read-only queries no longer mix results and stale or forged previews are rejected; writes run one at a time, a cancel affects only its target task, and commit-window races no longer report false failures or leave tasks running forever; the Git channel reads only a pinned remote commit and no longer treats uncommitted changes, a shared working tree, or a changed checkout as remote content; stale sync locks that are provably abandoned can be explicitly reclaimed without touching locks held by a live owner.
- **同步不再改写换行符**：Git 同步通道按原始字节写入远端，Windows 的 CRLF / LF 差异不再让「本机删除、远端未改」被误判为冲突；写入前核对对象内容与清单记录，不一致就中止且不推送；已有的仅换行差异冲突可以一次性修复。
  **Sync no longer rewrites line endings**: the Git sync channel stores object bytes exactly as written, so Windows CRLF/LF differences no longer turn a local deletion into a false conflict; writes verify the object contents against the manifest and abort without pushing on mismatch, and existing line-ending-only conflicts can be repaired in one pass.
- **未裁决冲突的裁决真正落地**：保留本机、采用远端、删除等裁决即使失败或中断也能恢复并最终生效，不再清掉记录后下一轮又冒出来，也不会误动其他分区的冲突；本机旧快照损坏或读不出时，只要远端仍有可用版本，「采用远端」照样能恢复；冲突记录已经不存在时会给出明确原因并刷新列表；从远端合并遇到对象冲突不再停在第一个，同一分区其余可合并对象继续应用，并把所有冲突逐条列进未裁决冲突。
  **Conflict resolutions now stick**: keep-local, use-remote, and delete resolutions recover after failures or interruptions and converge for good, no longer reappearing next round or touching conflicts from another section; when old local snapshots are damaged or unreadable but the remote still has a usable version, "Use remote" still restores it; a conflict record that no longer exists shows a clear reason and refreshes the list; merging from remote no longer stops at the first object conflict — the rest of the section is applied and every conflict is listed under Unresolved conflicts.
- **损坏的本地同步状态不再被当成空数据覆盖**：待执行队列、尚未应用的分区数据或冲突记录损坏时保留原内容并明确报错；崩溃或中途失败后任务不丢失、不重复，终态保持一致。
  **Corrupt local sync state is no longer overwritten as empty**: when the pending queue, unapplied section data, or conflict records are corrupt, the original content is preserved and an explicit error is reported; after crashes or partial failures, tasks are neither lost nor duplicated and end states stay consistent.
- **加密同步更可靠**：加密通道写入远端记录前会校验要写入的远端对象，损坏、缺失或无法验证时拒绝提交，原有远端版本与本机比对记录保持不变，失败提示明确且不含敏感信息；只有解密密码时也能正常拉取明文远端（写入方向仍会被拒绝）；改密以及有密码与无密码之间切换会重建运行时，被拒绝或无权访问不再被误判为数据损坏。
  **Encrypted sync is more reliable**: before writing remote records, the encrypted channel verifies the remote objects it will reference and refuses to commit when an object is corrupt, missing, or unverifiable, leaving existing remote records and the local comparison baseline untouched, with a clear failure notice free of sensitive details; with only a decrypt password, plaintext remotes can still be pulled while writes remain refused; password changes and switching between password and no-password rebuild the runtime, and rejected or unauthorized access is no longer misread as data corruption.
- **非默认档案的同步设置与凭据不再丢失**：在 desktop 等非默认档案下，同步的差异、推送、拉取与自动同步会读取该档案自己的凭据，不再报缺少凭据或误用默认档案的凭据；首次启动会把历史同步设置与已保存凭据带入该档案，且不覆盖它已有的配置或用户自己填过的凭据。（[#207](https://github.com/xiajiajun516/dsh-config-manager/issues/207)）
  **Sync settings and credentials no longer lost on non-default profiles**: in non-default profiles such as desktop, Sync v2 diff, push, pull, and autosync read that profile's own credentials instead of reporting missing credentials or using the default profile's, and the first launch carries over legacy sync settings and saved credentials without overwriting profile-specific configuration or credentials the user already entered.
- **空 WebDAV 远端首次同步不再误报清单损坏**：远端同步目录尚未创建时会识别为首次同步并允许继续，首次推送会自动建好远端目录再写入清单，不再把普通目录缺失当成数据损坏；已知的远端读取失败也会给出明确提示。（[#213](https://github.com/xiajiajun516/dsh-config-manager/issues/213)）
  **First sync on an empty WebDAV remote no longer reports a corrupt manifest**: when the remote sync directory has not been created yet, it is recognized as a first sync and allowed to proceed; the first push creates the remote directory before writing the manifest, so a missing directory is no longer mistaken for data corruption, and known remote read failures show clear messages.
- **插件背景跟随宿主底色**：页面和任务面板改为透明，直接透出 DSH / DS Bot 自己的背景；打开任务面板时底页连同展开的折叠内容一起隐藏，不再穿透到面板里，关闭后面板消失、底页淡入还原；卡片仍用宿主表面色并靠描边区分层次。
  **Plugin background follows the host**: the page and task panel are transparent and show the DSH / DS Bot background directly; while a task panel is open, the page underneath, including expanded collapsible content, is hidden so it no longer shows through, and it fades back in after the panel closes; cards keep the host surface color and rely on borders for separation.
- **列表行项不再撑出卡片边框**：同步页的最近同步操作、未裁决冲突卡片以及迁移历史里，按钮与卡片右边框留出与左侧正文一致的间距，行间分割线收在卡片内，不再贴边或越界。
  **Row list items no longer overflow their cards**: in the recent sync operations, unresolved conflicts cards, and migration history, action buttons keep the same inset from the right border as body text does from the left, and dividers stay inside the card instead of touching or spilling past the edge.
- **活动页如实显示同步过程和结果**：同步在跑时显示带对象进度的「自动同步」卡片，结束后只保留手动 / 重试发起、确实有改动或失败的轮次 30 分钟，后台空转轮不占卡片；存在失败分区或未裁决冲突时卡片显示「失败」并列出失败分区与冲突数，不再把截断的同步日志当成成功 / 失败 / 跳过计数，也不再误显示「已完成」；任务结束后卡片与「运行中」提示不再残留约 1 秒。
  **Activity shows sync progress and outcome truthfully**: while a sync runs, the Activity page shows an Autosync card with live object progress; after it finishes, only manually triggered or retried rounds, or rounds that actually changed data or failed, stay for 30 minutes, while idle background polls leave no card; when a sync has failed sections or unresolved conflicts the card shows "Failed" with the failed sections and conflict count instead of counting truncated logs as success/failure/skip or claiming "Done"; finished tasks clear from cards and the running indicator promptly instead of lingering for about a second.

### 🔐 安全 · Security

- **同步报错不再带出本机细节**：同步接口报错、快照对象详情、撤销失败原因与界面错误统一脱敏，保留可判别的机器码，不再出现绝对路径、盘符、堆栈或凭据；跨域重定向也不再转发敏感请求头。
  **Sync errors no longer leak local details**: sync endpoint errors, snapshot object details, undo failure reasons, and UI errors are sanitized at the exit, keeping the machine-readable code while removing absolute paths, drive letters, stack traces, and credentials; cross-origin redirects no longer forward sensitive request headers.
- **插件数据目录不能再认领 DSH 控制面**：配置、会话、凭据、插件档案、本插件控制面或噪声目录都不能再作为插件数据目录声明；这类声明会在离线校验、导出与导入时被拒绝并给出原因。
  **Plugin data directories can no longer claim DSH control-plane paths**: configuration, sessions, credentials, plugin profiles, this plugin's control plane, and noise directories can no longer be declared as plugin data directories; such declarations are rejected with a reason during offline validation, export, and import.

## [0.16.0] - 2026-12-15

> **同步更稳更快，共享 Agents 目录可按需同步**：新增默认关闭的共享 Agents 目录分区；同步推送连点、升级迁移与冲突裁决的误报和失败得到修复，同步概览与推送拉取更快，页面底色与 DS Bot 设置页适配更统一。
>
> **Theme**: More reliable, faster sync plus an opt-in Shared Agents directory: sync no longer shows false double-click or migration/conflict alarms, the overview and pushes/pulls are faster, and pages share a unified background with better DS Bot settings fit.

### 🆕 新增 · Added

- **共享 Agents 目录同步**：新增默认不勾选的「共享 Agents 目录」分区，勾选后可手动或自动同步系统主目录下的整个 `~/.agents` 目录（含 `skills/` 完整技能包、`AGENTS.md` 等共享文件，自动排除系统垃圾与敏感凭据文件）。（[#175](https://github.com/xiajiajun516/dsh-config-manager/pull/175)）
  **Shared Agents directory sync**: Added an opt-in "Shared Agents (~/.agents)" section (off by default; supports both manual and auto-sync once enabled) to sync your home `~/.agents` directory (including full skill bundles, `AGENTS.md`, and other shared files, excluding OS junk and sensitive credential files).

### 🔧 变更 · Changed

- **同步页概览更快显示**：进入同步页时先显示上次的差异四格，随后自动重新校验并更新；重新校验完成前不会显示「已是最新」或待推徽章，刷新状态可见。（[#200](https://github.com/xiajiajun516/dsh-config-manager/pull/200)）
  **Faster sync overview**: entering the Sync page now shows the previous diff tiles immediately and revalidates in the background; until revalidation finishes it does not claim "up to date" or pending counts, and refresh state stays visible.

- **Sync v2 推送与拉取提速**：减少任务队列的重复日志回放与日志膨胀开销，多分区同步不再被队列写放大拖慢。（[#200](https://github.com/xiajiajun516/dsh-config-manager/pull/200)）
  **Faster Sync v2 pushes and pulls**: reduced repeated journal replay and journal growth in the task queue so multi-section syncs are no longer slowed by queue write amplification.

- **页面底色**：彻底移除所有页面中的 #2c2c2e 灰色背景，页面与卡片统一使用宿主页面底色、只靠描边区分层次。（[#201](https://github.com/xiajiajun516/dsh-config-manager/pull/201)）
  **Page backgrounds**: Removed the #2c2c2e gray background from every page; pages and cards now share the host base background and rely on borders for separation.
- **DS Bot 设置页兼容**：在 DS Bot 的设置页中，插件页面按面板高度自适应，最近活动等列表可独立滚动，底部状态栏固定可见。（[#201](https://github.com/xiajiajun516/dsh-config-manager/pull/201)）
  **DS Bot settings compatibility**: In DS Bot's settings page, the plugin now fits the panel height, list scrolling stays inside the activity table, and the status bar stays visible at the bottom.
- **导出页插件计数说明改为悬浮提示**：导出页「本次将导出」里插件分区的口径说明不再占一行正文，改为把鼠标悬浮在插件行上查看 title。
  **Export plugin-count note moved to a hover title**: the note explaining why the backups plugin count excludes the backup plugin itself no longer takes up a visible line on the export page; hover the plugins row to see it as a title tooltip.

### 🐛 修复 · Fixed

- **修复同步推送连点时的误报提示**：推送确认按钮重复点击不再发出两次请求，页面只会提示「已有一轮 v2 同步正在跑」而不会同时先提示「已在后台开始执行」；已有同步轮次在跑时也不会再把本次任务留在队列里。（[#202](https://github.com/xiajiajun516/dsh-config-manager/pull/202)）
  **Fix misleading toasts on sync push double-click**: confirming a push twice no longer sends two requests, so the page no longer claims both "started in the background" and "a v2 sync is already running"; an already-running round also no longer leaves the new tasks queued.

- **修复后台自动同步占用时手动合并/推送被立即拒绝**：手动点击「从远端合并到本机」或「推送到远端」时若后台自动同步轮次正在跑，会等它自然结束后继续执行本轮，不再立即提示「已有一轮 v2 同步正在跑」。（[#202](https://github.com/xiajiajun516/dsh-config-manager/pull/202)）
  **Manual merge/push waits for a running background auto-sync round**: clicking merge or push while an automatic background sync round is running now waits for it to finish and then runs the requested round instead of immediately showing "a v2 sync is already running".

- **同步升级不再卡在「target-conflict」**：旧的升级交接文件在同步数据变化后会自动更新；需要人工处理时，同步页会给出明确的「归档并重置升级产物」入口，不再每次进入页面都弹出机器码提示。（[#199](https://github.com/xiajiajun516/dsh-config-manager/pull/199)）
  **Sync upgrade no longer gets stuck on "target-conflict"**: an old upgrade handoff file now refreshes automatically when sync data changes, and when manual action is needed the Sync page offers a clear "Archive and reset upgrade artifacts" action instead of showing a raw machine code on every visit.
- **同步页不再误报「待裁决」与「同步中」**：非 Gist 通道不再显示旧版遗留的待裁决分区；查看历史版本、快照等只读操作占用工作副本时，也不会再把按钮置成「同步中…（等占用结束）」。（[#199](https://github.com/xiajiajun516/dsh-config-manager/pull/199)）
  **The Sync page no longer falsely reports "awaiting decision" or "syncing"**: channels that no longer use the legacy sync engine stop showing its leftover pending sections, and read-only work such as loading versions or snapshots no longer disables the buttons as "Syncing… (waiting for lock)".

- **技能分区不再误捞 `~/.agents/skills`**：导出或同步「技能」分区时，不再把 `~/.agents/skills` 下的共享技能以残缺副本（丢失脚本与附属文件）错误写进 `~/.dsh/skills`。（[#197](https://github.com/xiajiajun516/dsh-config-manager/pull/197)）
  **Stop shadowing `~/.agents/skills` in the Skills section**: Exporting or syncing the Skills section no longer copies shared skills from `~/.agents/skills` as incomplete shadow files (missing scripts and assets) into `~/.dsh/skills`.

- **未裁决冲突的「采用远端」恢复可用**：本机同步目录里存在旧版备份快照时，不再把可用的远端版本误判为无法读取，冲突面板点「采用远端」现在能正常应用。（[#198](https://github.com/xiajiajun516/dsh-config-manager/pull/198)）
  **Conflict resolution "Use remote" works again**: when legacy backup snapshots sit alongside sync snapshots on the machine, an available remote version is no longer misreported as unreadable and "Use remote" now applies successfully.

- **JSON 分区的「删除本机」改为结构化清空**：设置、界面偏好、模型提供方、提示词、MCP、工作区与插件等以 JSON 保存的分区，在冲突裁决中选择「删除本机」时会按各自分区语义清空本机数据（插件分区会卸载本机已装插件），不再因不支持按原始文件删除而失败。（[#198](https://github.com/xiajiajun516/dsh-config-manager/pull/198)）
  **"Delete local" now clears JSON sections structurally**: conflict resolution's "Delete local" on JSON-backed sections such as settings, UI preferences, providers, prompts, MCP, workspaces and plugins now clears the local data through each section's own semantics (plugins uninstall locally installed plugins) instead of failing because no raw file can be deleted.

- **同步错误提示说清具体原因**：未裁决冲突裁决失败、同步页读不出数据或同步操作未能执行时，提示会显示具体是写入失败、版本内容读不出、冲突状态已变化还是权限/超时等原因，而不再只剩一个笼统的失败码；冲突列表读取失败也不再静默忽略。（[#198](https://github.com/xiajiajun516/dsh-config-manager/pull/198)）
  **Clearer sync error messages**: when a conflict resolution fails, sync data cannot be read, or a sync operation does not run, the message now names the concrete cause (write failed, version content unreadable, conflict state changed, permission or timeout, and so on) instead of only a generic failure code, and a failed conflict list read is no longer silently ignored.

- **导入、市场与恢复等非同步页面的错误提示按界面语言给出可读说明**：上传、下载、备份导入、市场刷新与下载、我的配置上传、外部来源导入、恢复与会话修复、档案与快照操作、覆盖面体检和迁移咨询失败时，宿主不再返回写死的英文技术句子或裸机器码；恢复前副本导出也返回可读原因并保留稳定错误码。（[#198](https://github.com/xiajiajun516/dsh-config-manager/pull/198)）
  **Readable, localized errors on import, market, and recovery pages**: when uploads, downloads, backup imports, market refresh/download, My Configs uploads, foreign-source imports, recovery and session repair, profile or snapshot operations, coverage audits, or migration consultations fail, the host now returns a localized explanation instead of hardcoded English technical text or a bare machine code; pre-restore copy export also returns a readable reason while keeping its stable error code.

## [0.15.0] - 2026-12-14

> **同步迈入 2.0，恢复可反悔，数据与进度都说清楚**：Sync v2 成为日常同步与后台自动同步的默认通道，带来多版本时间线、对象级冲突裁决、大对象分块与 v1 → v2 自动迁移；恢复可一键反悔，插件数据可按自身声明精确勾选且记忆默认进包，DSH 0.3 适配与全站界面、进度条也一并落地。
>
> **Theme**: Sync 2.0 becomes the default — with multi-version timelines, object-level conflict resolution, chunked large objects and an automatic v1 → v2 migration — while restores can be undone, plugin data is declared and picked precisely with memory included by default, and DSH 0.3 support plus a refreshed, progress-aware interface land together.

### 🆕 新增 · Added

- **Sync v2 远端多版本时间线（Git / S3 / WebDAV 通道）**：「回到某一版」现在能浏览并恢复多代历史——Git 通道直接从推送历史读出多代版本与逐版本清册，S3 / WebDAV 通道在每次推送后自动归档一份不可变的历史清册（加密通道同样以密文保存、不干扰差异观测，自动保留最近 50 版）；明文、加密与分块对象都能逐版恢复。
  **Sync v2 remote version timeline (Git, S3, and WebDAV channels)**: "Restore to a version" now browses and restores generations of history — on Git it reads multi-generation commits and per-version inventories straight from the push history, while S3 and WebDAV archive an immutable inventory after every push (ciphertext on encrypted channels, excluded from diff observation, keeping the latest 50 versions) — and plaintext, encrypted, and chunked objects all restore version by version.

- **Sync v1 → v2 后台主动迁移闭环**：检测到非 Gist 通道存在 v1 同步状态但尚未完成 v2 迁移时，插件在后台自动执行三段式迁移（将本机 v1 状态安全转化且完整保留原 v1 文件；若远端 v2 尚为空则自动完成首轮批量推送对齐，若他机已迁则不覆盖并交给正常 v2 合并），完成后自动刷新同步页概览，异常或受阻时显式提示并提供受控归档重建出口。
  **Automatic background v1 → v2 migration**: when a non-Gist channel has legacy v1 sync state not yet migrated to v2, the plugin automatically runs a three-phase migration in the background (converting local v1 state while preserving original v1 files intact, bootstrapping the remote v2 store with a single batch push when empty, or yielding to normal v2 merge without overwriting if another device has already migrated), refreshing the Sync overview on completion and surfacing explicit errors with archived reset recovery if blocked.

- **同步、档案、外部导入与环境维护操作全面补齐在途进度条**：Sync v2 同步与推送在对象数较少时也会按时间节流实时推进确定态进度条，推送与重试未落地分区现均展示统一活动条与取消入口；配置档案复制、从其它 Agent 打包导入、磁盘空间清理与批量会话修复均接入真实确定态进度条并同步至「运行中」面板，档案启停/改名/删除、布局归位与回滚操作在执行期间均展示清晰的在途进度反馈。
  **Progress bars across Sync, Profiles, Foreign Import, and Environment operations**: Sync v2 pulls and pushes now time-throttle progress flushes so determinate progress updates even on small sections, while pushes and unlanded retries display the unified activity bar with cancellation; profile duplication, foreign-agent bundle packing, disk space cleanup, and batch session repair now report real determinate progress both inline and in the Running panel, and profile lifecycle, layout repair, and rollback actions display clear in-flight progress feedback.

- **「运行中」页面的任务卡片支持点击直达详情页或迁移历史**：点击运行中的任务卡片（如导入、导出、同步、快照恢复、档案或健康修复等）会直接跳转到对应的执行/详情页查看完整进度，点击已结束且留有迁移历史记录的卡片会跳转到「迁移历史」；无专属详情页或无迁移历史的操作不可点击，点击卡片内的操作按钮（展开日志、跳过插件、去选择、终止）不会误触发整卡跳转。
  **Clickable task cards in the Running panel**: clicking an in-progress task card (such as import, export, sync, snapshot restore, profile, or health repair) now jumps straight to its detail/progress view, and clicking a finished card with a migration history entry opens Migration History; tasks without a dedicated detail view or history entry remain non-clickable, and clicking card buttons (toggle log, skip plugin, decide, terminate) does not trigger card navigation.

- **Sync v2 新增对象级冲突三段式裁决入口，并补齐三方合并祖先仓、重命名对齐与恢复/撤销前置条件校验**：同步页现会直接列出未裁决的对象级冲突，支持在预览核对后选择「保留本机」「采用远端」或「删除本机」（盘面变化时自动拦截并刷新）；双向同步在收敛后自动保留共同祖先副本（加密通道仅落密文）以支持后续自动三方合并，文件单侧重命名叠加对侧编辑时不再误报冲突；同步任务中途失败或取消后仍可撤销已落地改动，差异预览、单对象恢复与精确撤销均严格核验当前文件状态，避免误报冲突或覆盖中途修改。
  **Sync v2 adds three-phase object-level conflict resolution, ancestor storage for 3-way merges, rename alignment, and restore/undo precondition checks**: the Sync page now lists unresolved object conflicts with preview-verified actions ("Keep local", "Use remote", or "Delete local", automatically blocking and refreshing if state changes); converged syncs persist common-ancestor copies (ciphertext-only on encrypted channels) so subsequent non-overlapping edits auto-merge, and one-sided renames paired with edits on the other side no longer raise false conflicts; partial writes from failed or cancelled runs remain undoable, and diff preview, single-object restore, and precise undo now verify current file state to avoid false conflicts or overwriting concurrent edits.

- **Sync v2 通道安全、跨进程互斥与系统主目录恢复路径加固**：Sync v2 的四类状态写入统一走跨进程环境锁，并与旧版自动同步互斥（启用 v2 后旧定时调度自动停用，改用独立工作副本）；并发写入改为条件写，出现降级会明确提示；HTTP 写入拒绝跳转降级与跨域重定向，跨域读取自动剥离凭据；推送失败会回滚尚未推送的本地提交，批量删除遇到部分失败整批拒绝，限流与无权限会自动重试；恢复插件数据与插件资产时落位到系统主目录，不再写进配置目录。
  **Sync v2 transport safety, cross-process locking, and OS-home restore routing**: all four Sync v2 state stores now serialize through the cross-process environment lock and mutually exclude legacy auto-sync (which stops once v2 is active, using an isolated working copy); concurrent writes are conditional and say so when they degrade; HTTP writes refuse redirect downgrades and cross-origin redirects while cross-origin reads strip auth headers; a failed push rolls back unpushed local commits, a partially failed batch delete is rejected wholesale, and rate limits or missing permissions retry; restoring plugin data and plugin assets lands in your home directory instead of the config directory.

- **同步设置支持按插件与目录细选「插件数据」与「插件资产」**：在「同步内容」弹窗中可直接分别展开「插件数据」与「插件资产」行，按插件与数据目录逐项勾选要手动同步的范围（首次启用时自动沿用定时备份的勾选，后续与备份互不影响；自动同步仍不带插件数据与资产），并移除底部重复的旧占位入口。
  **Per-plugin and per-directory selection for Plugin Data and Plugin Assets in Sync settings**: the "Sync content" dialog now expands the "Plugin data" and "Plugin assets" rows inline into separate plugin-to-directory trees for manual sync (seeding once from scheduled backup selections on first enable while evolving independently thereafter, and staying excluded from auto-sync), replacing the old bottom placeholder entry.
- **Sync v1 → v2 升级隔离与兼容性护栏**：v2 默认使用独立的远端命名空间（Git 用独立分支、WebDAV/S3 用独立前缀、Gist 用独立后缀），老版本不会误采纳，两台机器也不会各写一份数据面；v2 支持密码加密通道与 16 MiB 大对象自动分块，超过 64 MiB 的单个对象也能同步；同时新增前后端版本不一致的重启提醒、Gist 通道附件分区前置禁选、迁移受阻时的受控重建出口与多设备旧版兼容过滤。
  **Sync v1-to-v2 upgrade isolation and compatibility guardrails**: v2 uses a dedicated remote namespace by default (its own Git branch, WebDAV/S3 prefix, and Gist suffix) so legacy clients never adopt it and two machines never write two data planes; v2 supports password-encrypted channels and automatic 16 MiB chunking, so objects beyond 64 MiB sync too, alongside host/UI version mismatch banners, upfront Gist attachment guards, controlled reset exits when migration is blocked, and multi-device legacy peer checks.

- **同步 v2 单对象恢复现已支持 JSON 配置分区与远端拉取，同步页新增「最近同步操作」三段式精确撤销**：在「回到某一版」弹窗中可直接勾选明文 JSON 配置分区（如设置文件）与文件类对象逐项恢复，并在本机缺失时按校验和从远端通道拉取；同步页底部新增「最近同步操作」撤销入口，支持预览待恢复/删除/跳过清单后加锁执行，自动跳过同步后被修改的文件并保留恢复前安全副本。
  **Sync v2 single-object restore now exposes JSON config sections with remote fallback, plus a Recent Sync Operations three-phase undo entry**: the "Restore an earlier version" dialog now lists plaintext JSON config sections alongside file objects and falls back to verified remote reads when local snapshots are absent; the Sync page adds a Recent Sync Operations undo card that previews restores/deletions/skips and applies under lock without overwriting files modified since the sync.

- **二进制/不可读冲突详情现展示三侧只读内容指纹**：当冲突文件无法按文本预览时，详情区在诚实提示的基础上展示本地、远端与共同祖先的截断内容哈希，便于辨别版本差异。
  **Read-only content hashes for unreadable/binary conflict details**: when a conflicted file cannot be rendered as text, the detail panel now displays truncated content hashes for local, remote, and ancestor sides alongside the unreadable notice.

- **「为什么没删这个插件」在结果里逐条说清**：恢复/同步的应用结果新增「保留的插件（N）」一节，按原因逐条列出（本机改过版本、备份插件自身、外壳层条目、开关没开、本机没装），版本改过的还能看到 `0.5.1 → 0.5.3` 的方向；远端仍装着的折成一句汇总；整节可一次复制核对。（issue [#176](https://github.com/xiajiajun516/dsh-config-manager/issues/176)）
  **"Why wasn't this plugin removed" is now answered line by line**: a restore/sync result gains a "Plugins kept (N)" section listing each one with its reason (changed locally, the backup plugin itself, shell-layer entry, switch off, not installed here), with the `0.5.1 → 0.5.3` direction when the version really moved; plugins still installed remotely fold into one summary line, and the whole section copies in one go.

- **插件数据目录声明（v1）**：插件作者可以给每个数据目录起名、给一个稳定编号、只挑几个子目录备份、标成「必须有」；子目录可以嵌套，也可以用配置文件或环境变量搬到父目录之外甚至另一块盘，系统目录、符号链接根与跨机器路径不匹配一律拒绝。
  **Plugin data-directory declarations (v1)**: plugin authors can name each data directory, give it a stable id, back up only chosen subfolders and mark one as required; child entries nest, and a child can be relocated outside its parent — or onto another drive — via config or an environment variable, while system directories, symlink roots and cross-machine path mismatches are refused.

- **声明变了、写坏了、插件不在了，都会点名**：插件数据区域改名仍算同一份数据，导出报告会点明「这次的声明和上次不一样」；某条规则写错（多一个斜杠、以斜杠开头、含 `..`、把 `~/.xxx` 当路径）只跳过它自己，报告点名是哪条、为什么；插件卸载后声明目录仍留在磁盘上会提示「数据仍在但没进本次备份」，按插件配置解析目录失败也会说清原因并回退到声明路径继续收集。
  **A changed declaration, a malformed one, or an uninstalled plugin is always named**: a renamed area still counts as the same data and the export report says the declaration changed; a malformed rule (a trailing slash, a leading slash, `..`, or `~/.xxx` written as a path) is skipped on its own while the rest of the declaration still applies, with the report naming which entry and why; an uninstalled plugin whose data directory is still on disk is reported as "data still there but not in this backup", a failed dynamic-path read falls back to the declared path with its cause stated.

- **定时备份可以按树勾选到底**：可按分组勾选分区、一键恢复默认，展开「插件数据目录 / 插件大文件」后能精确选某个插件的特定目录（例如只备份记忆数据而不带走其他插件配置）；勾上历史会话后还能同时带上被引用的附件并限制最近会话数量。
  **Scheduled backups can be picked down to the leaf**: tick sections by group or reset to defaults, expand plugin data dirs / plugin large files to choose one specific area (memory data without other plugins' configs), and when sessions are included you can also take the attachments they reference and cap how many recent sessions to keep.

- **记忆数据默认跟着备份走**：记忆与文档现在随定时备份和默认导出一起走，不再需要手动勾「第三方插件数据」才带上——以前勾了又会顺带把壁纸、机器人工作区一起带走。（issue [#163](https://github.com/xiajiajun516/dsh-config-manager/issues/163)）
  **Memory data now travels by default**: memory and documents go with a scheduled backup and a default export instead of needing "third-party plugin data" ticked by hand — which used to drag wallpapers and the bot workspace along with them. (issue [#163](https://github.com/xiajiajun516/dsh-config-manager/issues/163))

- **备份勾选按数据身份记（默认关闭）**：打开后目录改名或搬家不再丢勾选；切换前会先预览「多少旧勾选跟着走、多少无法映射」，旧的路径勾选会自动映射到新身份。
  **Backup selections keyed by data identity (off by default)**: once enabled, renaming or moving a directory no longer drops your selection, and the switch first previews how many saved selections move with the data or cannot be mapped; existing path-based selections migrate to the new identities automatically.

- **离线命令行补了两件事**：`dcm backup` 能收插件数据目录并按插件自己声明的区域收集，非法或越界的声明跳过并逐条告警、绝不静默少收；`dcm doctor` 让插件作者在发布前离线体检数据目录声明，逐条给出第几条、哪个字段、原因与改法。
  **Two additions to the offline CLI**: `dcm backup` now collects plugin data directories by each plugin's own declared areas — skipping invalid or out-of-bounds declarations with a warning per item instead of quietly collecting less — and `dcm doctor` lets authors audit declarations before release, naming the entry index, the field, the reason and the suggested fix.

- **没进备份的东西会当场说清**：导出界面直接列出三类可动作提示——规则写错了、位置被环境变量改写、主目录外的位置还没授权——并说明怎么改配置才生效。
  **What did not make it into a backup is stated right there**: the export view lists three actionable cases — an invalid rule, a location overridden by an environment variable, a path outside your home directory that is not authorized — with the fix that makes it take effect.

- **备份包带一份插件数据归属清单**：导入前自动核对本机是否装了对应插件、声明位置是否已经改变，并逐条提示未匹配项；没有这份清单的旧包照常导入。
  **Backup bundles carry a plugin-data inventory**: before importing, the tool checks whether each plugin is installed locally and whether its declared path has changed, listing every mismatch — while older bundles without the inventory still import as before.

- **恢复可以一键反悔**：恢复快照时会同步写出一份不含文件内容明文的回退计划，误恢复能一步还原到恢复前；恢复还会保存并还原文件权限位与修改时间，旧快照照常通过完整性校验。
  **A restore can be undone in one step**: restoring now writes a revert plan with no plaintext file contents so a mistaken restore rolls back in one step, and snapshots preserve and restore file permissions and modification times while older snapshots still pass integrity checks.

- **恢复中途失败不再留半新半旧（默认关闭）**：打开后先在暂存区写完并校验每一块内容，提交时同一区域内一旦中途失败即整体回退；代价是恢复期间会临时多占一份待恢复数据的磁盘空间。
  **A restore that fails midway no longer leaves half-new, half-old state (off by default)**: once enabled, payloads are staged and verified before commit and any mid-area failure rolls that area back cleanly, at the cost of temporarily using up to double disk space for the restored files.

### 🔧 变更 · Changed

- **现已支持 DSH 0.3（0.3.0-rc.1）**：插件可通过 DSH 0.3 的兼容性预检并正常加载，同时保留对旧版 DSH（含 0.2 系列）的兼容范围。
  **DSH 0.3 (0.3.0-rc.1) support**: the plugin passes the host compatibility preflight and loads on DSH 0.3 while keeping its compatible range for earlier releases, including the 0.2 line.

- **「本地改动即时同步」不再刷屏「运行中」与底部状态栏**：开启这一项后，每保存一次配置就会跑一轮自动同步；这类由你自己的改动直接触发的轮次不再占一张任务卡片、也不在底部状态栏闪「同步执行」。定时兜底、远端轮询与手动重试的轮次照常显示，失败与冲突仍会在同步页的自动同步状态、迁移历史与首页健康提示里说清。
  **Local-change sync no longer floods the Running panel or the status bar**: with "sync local changes immediately" on, every config save runs a round; those rounds no longer add a task card or flash "sync running" in the status bar, while scheduled, remote-poll, and manual rounds still appear and failures or conflicts are still reported on the Sync page, in Migration History, and in the Home health notice.

- **同步推送与拉取大幅提速：对象改为并发搬运，且每个对象只走一次网络往返**：同步页的推送与拉取不再一个对象一个对象地排队等网络，也不会为每个文件先读一遍「确认远端没有它」再写；通道支持条件写时，覆盖与新建都直接用远端版本做一次断言（远端已被别人改过仍会如实报冲突、绝不覆盖）。文件越多、链路延迟越高，提速越明显（本机基准：200 个对象、50 ms 往返，首次推送 20 s → 1.6 s、覆盖推送 40 s → 1.6 s、拉取 10 s → 1.6 s）。并发上限缺省 8，可用环境变量 `DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY`（1–32）调整。
  **Much faster sync push and pull: objects move concurrently and cost one network round trip each**: the Sync page no longer waits on files one at a time or reads every remote object first just to confirm it is absent; on channels with conditional writes, both creates and overwrites assert against the remote version in a single request (a remote changed by another device still reports a conflict instead of overwriting). The gain grows with object count and link latency (local benchmark: 200 objects at 50 ms RTT — first push 20 s → 1.6 s, overwrite push 40 s → 1.6 s, pull 10 s → 1.6 s). Concurrency defaults to 8 and can be tuned with `DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY` (1–32).

- **Git 工作副本自检与重建默认对齐 Sync v2**：同步页的工作副本自检、占用提示与「重建工作副本」（重新串联 / 采纳现有 / 重新克隆）现在都面向 v2 的独立工作副本与隔离分支：换了仓库地址可以直接更新或重建，首屏也不再触碰或争抢旧版工作副本的锁。
  **Git working copy inspection and reset now target Sync v2 by default**: the Sync page's working-copy diagnostics, lock reporting, and "Rebuild working copy" (reconnect / adopt / re-clone) now operate on the isolated v2 working copy and branch, so a changed repository URL repairs the active copy directly and the first paint no longer touches or contends with the legacy lock.

- **自动同步与重试默认统一走 Sync v2**：后台自动同步（定时轮次、文件实时监听、手动「重试未落地」）在非 Gist 通道下默认驱动 Sync v2 双向同步，只会同步允许自动同步的分区——会话、工作区与插件数据一律不碰；SAFE MODE 守卫与「运行中」进度照旧。Gist 通道保留旧版兜底。
  **Auto-sync and unlanded retries now default to Sync v2**: background auto-sync (scheduled rounds, realtime file watching, manual retries) now drives Sync v2 bidirectional runs by default on every non-Gist channel and only syncs sections allowed to sync automatically — sessions, workspaces, and plugin data are never touched — with SAFE MODE guards and Running panel progress unchanged; Gist keeps the legacy fallback.

- **同步页日常读写操作（推送预览、确认推送、从远端合并）默认统一走 Sync v2**：除暂不支持对象观测的 Gist 通道与显式浏览旧版快照外，推送预览直接按 Sync v2 的差异来算（与顶部「同步概览」的待推数完全一致），确认推送直接写入 v2 而不再重复走一遍旧版推送，加密通道的合并也默认走 v2；首屏不再自动拉取旧版远端快照列表，改为打开「回到某一版」或手动刷新时按需加载。
  **Push preview, push execution, and merge now default to Sync v2**: for every channel except Gist and explicit legacy snapshot browsing, push preview is computed from the Sync v2 diff (matching the overview's pending count exactly), confirming a push writes v2 directly instead of also running a legacy push, and merges on encrypted channels go through v2 as well; legacy remote snapshot lists load on demand instead of on first paint.

- **可后台执行的确认弹窗改为点击确认后立即关闭并转入后台运行**：产物库（快照恢复、删除快照/备份文件）、同步页（推送确认、重置工作副本、Sync v2 单对象恢复与精确撤销）、环境档案（复制/重命名/删除档案）及环境健康（事故恢复执行/放弃、回滚点回退/清理/删除）的确认弹窗在点击确认后不再锁住界面，立即关闭并提示可在「运行中」查看进度，完成后通过通知反馈结果。
  **Background-capable confirmation dialogs now close immediately and run in the background**: confirmation modals across Library (snapshot restore, snapshot/backup deletion), Sync (push confirm, working copy reset, Sync v2 object restore and precise undo), Environment Profiles (duplicate/rename/delete), and Environment Health (recovery execute/dismiss, rollback rewind/cleanup/delete) now close right on confirm instead of blocking the UI, notify that progress is visible in the Running panel, and report completion via toast.

- **导出内容选择器加载态改为分区节点行内展示**：展开未读分区（如历史会话或插件数据区域）拉取条目清单时，不再用半透明模糊遮罩盖住整个弹窗，改为在对应展开节点的树形子行内就地显示加载旋转指示器（与定时备份选择器的行内加载样式一致），读取期间仍可顺畅浏览与勾选其他分区。
  **Inline node-level loading spinner in the export content picker**: expanding an unread section (such as Sessions or plugin data areas) no longer blurs and blocks the whole modal with an overlay; instead it renders an inline spinner row inside the expanded tree node (matching the scheduled backup picker), keeping other sections browsable and selectable while loading.

- **所有持锁写操作统一收口至「运行中」页面展示，环境页不再单独显示「正在执行的操作」**：手动同步推送/合并、Sync v2 执行、配置档案增删改复制、磁盘清理、回滚点回退/清理、会话修复、插件更新以及 Agent 工具发起的配置写操作均已接入运行中心并展示操作名称与占用状态（含外部进程占用）；环境页移除「正在执行的操作」卡片，聚焦异常与恢复处置。
  **Unified all running write operations in the Running panel and removed the live-operations card from the Environment page**: manual sync push/merge, Sync v2 runs, profile mutations, disk cleanup, rollback rewind/cleanup, session repair, plugin self-updates, and Agent tool writes are now registered in the Running panel with descriptive labels and unconditional active-lock visibility (including external holders), while the Environment page no longer shows transient live-operation cards such as auto-sync.

- **插件数与备份里的条数差 1，现在有句话解释**：分区构成里插件那一行注明「插件数不含备份插件自身（dsh-config-manager）」，市场「已安装 (N)」与备份 N−1 条的口径差异当场可见，不必再自己对着三种数字排查。（issue [#177](https://github.com/xiajiajun516/dsh-config-manager/issues/177)）
  **The one-plugin gap between the Market count and a backup now explains itself**: the plugin row of the section composition notes that the count excludes the backup plugin itself (dsh-config-manager), so the Market's "installed (N)" against a backup's N−1 is visible at a glance instead of three numbers compared by hand.

- **内容选择树半选状态优化**：导出/导入等分区选择弹窗中，当仅选中部分子项时，父级复选框现在显示居中品牌色正方形点（对齐树选择器半选视觉），全选、部分选中与未选中三态一目了然。
  **Improved indeterminate state in the content picker tree**: when only part of a subtree is selected in the export/import content picker modal, parent checkboxes now display a centered brand-colored square dot so checked, partially selected, and unchecked states are immediately distinguishable.

- **环境页「健康」4 个下钻详情页布局统一优化**：布局归位、覆盖面体检、会话体检与工作区+会话回滚统一顶栏分隔线与右侧刷新/操作入口，消除重复标题与多层卡片嵌套；覆盖面体检升级为顶部指标摘要与单行翻页工具条，会话体检清理双倍留白并收起次级离线命令，明细表格与回滚分栏自适应填满画布剩余高度，消灭底部空洞。
  **Unified layout across all four Environment Health drill-down pages**: standardized the header divider and top-right actions across Layout Repair, Coverage Audit, Session Health, and Workspace + Session Rollback, removed duplicate headings and nested card wrappers, upgraded Coverage Audit to a top metrics summary with a single-line pagination bar, eliminated double spacing and folded secondary offline commands in Session Health, and made tables and the rollback split pane fill remaining canvas height to eliminate bottom dead space.

- **环境页布局归位与会话体检大幅提速**：消除重复读盘、重复解码与串行扫描瓶颈，并引入按文件变更自动失效的增量缓存与请求级缓存，切回环境页可秒开，手动刷新只重扫发生变动的会话。
  **Dramatically faster layout repair and session health loading on the Environment page**: eliminated duplicate file reads, redundant JSON decoding, and serial scanning bottlenecks, and added incremental file-level caching (auto-invalidated on change) plus request-level caching so revisiting the Environment page opens near-instantly and manual refreshes only rescan modified sessions.

- **全量页面与流程面板样式布局统一**：首页、产物库、同步、环境及导出/导入/外部导入/远端合并/市场等全部面板统一收口到同一套页面骨架（紧凑顶栏/工具栏、统一区块卡片、共享搜索框与筛选器、固定底栏），并消除环境子视图的双层容器嵌套与重复标题行。
  **Unified layout and visual structure across all pages and task panels**: Home, Library, Sync, Environment, and all task panels (Export, Import, Foreign Import, Remote Merge, Market) now share one consistent page skeleton (unified toolbars, section cards, search inputs, filters, and fixed footers), removing nested page containers and duplicate page titles.

- **环境页重构为「健康 / 档案 / 空间」三子视图**：默认进入「健康」总览，顶部提供精简状态条与上次体检时刻，主体以 2×2 卡片直览布局归位、覆盖面体检、会话体检与工作区+会话回滚摘要并支持页内下钻；异常与救援态自动置顶展示；「空间」子视图拆分为「磁盘占用」自适应明细卡（按体积降序、三列对齐、精简策略标签、遗留数据独立分隔）与底部「释放空间」独立操作卡，档案页同步收紧布局。
  **Redesigned Environment page into Health / Profiles / Space**: opens on a clean Health dashboard with a top status bar (last check time, refresh, and low-profile rescue entry) and a 2×2 diagnostic summary grid (layout repair, coverage audit, session health, and workspace + session rollback) with in-page drill-down views; incidents and active rescue states surface at the top; the Space tab separates disk usage (size-descending, three-column aligned rows, concise policy labels, and a visually separated legacy block) from a dedicated bottom reclaim card, and Profiles is visually aligned.

- **同步差异预览弹窗样式优化**：移除嵌套滚动框导致的双层边框与底部露底暗条，改由弹窗正文统一滚动；按类别分组呈现带语义状态点与浅底标题栏的紧凑文件列表，弱化目录前缀突出文件名，并将冲突对象详情收拢为带边框的键值卡片。
  **Sync diff preview modal polish**: removed the nested scroll box that caused double borders and a dark bottom strip so the modal body scrolls cleanly; grouped entries into bordered cards with semantic status dots, subtle headers, directory/filename visual hierarchy, and a framed key-value card for object-level conflict details.

- **前端页面与面板切换过渡更流畅**：切换顶栏主页面时内容区按页签左右顺序方向感知轻滑淡入，与顶栏弹簧滑块方向一致且自动回顶；打开/关闭侧滑任务面板补齐右滑退场动画并在面板内切换视图时柔和过渡；环境页与市场页的分段子视图也接入方向感知切换动画，减弱动效偏好下自动退化为瞬时切换。
  **Smoother frontend page and panel transitions**: switching top-level pages now glides content in directionally to match the sliding tab indicator and resets scroll position; task slide-over panels gain a smooth slide-out exit animation and gentle body transitions when switching views in place; segmented subviews in Environment and Market adopt directional transitions as well, all degrading to instant switches under reduced motion.

- **同步页首屏更快**：进页面只做必要的工作副本摘要检查，其余细节放到后台补齐后原位替换；概览的四格计数改为本机与远端同时取，同一瞬间的重复刷新合并成一次请求，不再各发一份。
  **Sync page first paint is faster**: entering the page now runs only the essential working-copy summary check and fills the rest in the background in place; the overview's four counts fetch local and remote side by side, and rapid duplicate refreshes are coalesced into a single request.

- **导入与向导步骤时间线与切步体验升级**：步骤条改版为横向时间线（已完成节点主色填充并描出白色对勾、当前节点主色描边加中心圆点与呼吸光环、待开始节点灰描边序号，并保证节点始终是正圆不被宿主样式压成方圆）；推进或回退时连线依次点亮或熄灭沿途节点，页面正文按前进/回退方向柔和滑入；导入向导各步骤统一改为「上一步」逐步回退（不再一律重置回选文件），减弱动效偏好下直接切换。
  **Import & wizard stepper timeline and step transitions upgraded**: the stepper is a horizontal timeline now (completed nodes fill with accent and stroke-draw a white check, the current node shows an accent ring with a center dot and breathing halo, upcoming nodes show muted numbered circles that stay true circles); connectors light or extinguish intermediate nodes in sequence as you move forward or back, step views glide in directionally, and all import steps now use "Back" to step back cleanly instead of resetting to file selection (immediate switching under reduced motion).

- **导入页「选择备份文件」改版为拖放上传卡**：采用 16px 圆角表面卡片承载上方虚线拖放区（上传图标、提示文案与胶囊选择按钮，拖入文件时边框高亮主色并伴随图标轻跳）与下方固定高度任务行（显示文件名、真实上传百分比与进度条，传完 100% 时绿字提示「已完成 ✓」并自动进入下一步，取消选择可随时中止上传）。
  **Import "Select Backup File" redesigned as a drag-and-drop upload card**: wrapped in a 16px-radius surface card combining an upper dashed drop zone (upload icon, prompt copy, and pill button, highlighting in accent color with a subtle icon hop on drag-over) and a fixed-height task row showing the file name, live upload percentage, and progress bar that turns green ("Completed ✓") at 100% before advancing, with cancellation aborting the in-flight upload.

- **顶部导航栏与命令面板交互优化**：去掉灰色胶囊页签框，改为 42px 底线式顶栏并在激活页签下方加入 0.38s 弹簧滑动的主色短条，右侧保留命令面板（`⌘K`）与菜单图标以展开快捷下拉面板收纳活动记录、迁移历史与关于入口；同时调整命令面板（`⌘K`）浮层位置使其完整落在设置弹窗内，并为搜索栏补齐前置放大镜图标、清空按钮与底线聚焦态，消除原先紧贴圆角卡片的直角蓝框。
  **Top navigation bar and command palette polish**: replaced the pill-box tab strip with a 42px bottom-bordered bar featuring a 0.38s spring-sliding accent indicator and a right-side quick menu dropdown for Activity, History, and About; repositioned the `⌘K` command palette cleanly inside the settings dialog and refined its search bar with a leading search icon, clear button, and bottom-line focus state without the harsh rectangular focus ring.

- **产物库行内操作合并为分割下拉按钮**：将每行右侧的主操作按钮与「更多操作」收拢为一体式分割按钮，左侧一键直达主操作，右侧箭头展开浮层菜单并在分隔线下方红字高亮删除项。
  **Library row actions merged into a split dropdown button**: each row's primary action and "More actions" menu now sit in a single split button — click the left half for the primary action or open the right chevron for secondary actions with a divider above the danger delete item.

- **「从其它 agent 导入」页改版为紧凑表格卡片**：顶部接入 6 步导入步骤条与只读副标题，检测到的来源收进单张带表头（含计数）的简洁单行列表（左勾选框 + 来源名、右等宽主路径，悬停看完整命中路径），未检测到项与已知有损默认折叠，底部左右分布「重新检测」与「开始导入」。
  **"Import from another agent" redesigned as a compact table card**: added the 6-step import stepper and read-only subtitle, consolidated detected sources into one clean single-row list card with header count (checkbox + name on left, primary path on right, full paths on hover), collapsed undetected sources and lossy notes by default, and aligned "Re-detect" / "Start import" at the bottom.

- **三处分区选择弹窗样式与布局统一**：导出内容选择、定时备份分区选择、同步内容选择三个弹窗统一为同一套固定高度容器、顶部搜索与批量操作栏（含已选计数）、带边框的分组单行勾选树及底部固定操作栏，同步内容弹窗的分组标题同步中英双语化，定时备份分区选择不再叠套内层卡片。
  **Unified layout across all three section-picker modals**: the Export content picker, Scheduled Backup section picker, and Sync content picker now share the same fixed-height container, top search + bulk-action toolbar with selected count, bordered single-row grouped tree, and unified modal footer; Sync content group headings are now properly localized and Scheduled Backup no longer wraps the tree in an inner card.

- **首页定时备份弹窗布局收拢**：去掉弹窗内多余的嵌套卡片边框与重复标题，将状态/备份间隔/上次运行合并为单行三列摘要，启用开关与频率选择左右对齐，保留策略四格输入框铺满对齐，并将「立即备份 / 完成 / 保存设置」统一收口到弹窗底栏。
  **Home scheduled-backup modal layout tightened**: removed the redundant inner card frame and duplicate heading, condensed status / interval / last-run into a single 3-column summary row, aligned the enable toggle and interval controls, filled out the four retention input cards cleanly, and unified "Back up now / Done / Save" in the modal footer.

- **首页状态条窄屏防折行**：宽度放不下全部相对时间附注时自动收起次要时间文字（悬停仍可查看完整时间），告警附注保持可见，让健康状态与四项指标稳在同一行。
  **Home status strip stays single-row on narrower widths**: secondary relative-time notes collapse automatically when the strip is too narrow (still shown on hover), while warning notes remain visible so the health status and all four metrics stay on one line.

- **首页「最近活动」标题栏精简**：移除卡片右上角的「来自迁移历史」提示文字与「查看全部」按钮，保持标题栏简洁。
  **Home "Recent activity" header simplified**: removed the "From migration history" label and "View all" button from the top-right of the card header.

- **弹窗尺寸与内距统一**：确认框与轻量选择改用紧凑宽度不再拉宽留白，常规与预览弹窗的正文高度随卡片自动填满，标题与正文边缘对齐，确认说明与输入控件之间补齐统一间距。
  **Dialog size tiers and inner spacing unified**: confirmations and compact pickers use a tighter width instead of stretching wide, scrollable bodies fill the available height rather than truncating early, headers align with body padding, and confirmation text sits a consistent gap above its inputs.

- **界面动效统一节奏**：状态过渡与位移动效改用快启柔落曲线，入场减速落位、退场加速离场，界面过渡时长收口在 150–300ms，只有连续加载转圈保留匀速。
  **Motion timing unified**: state transitions and moves use a fast-start soft-landing curve, entrances decelerate and exits accelerate, interface transitions stay within 150–300ms, and only continuous loading spinners keep linear timing.

- **加载与进度的无障碍语义统一**：导出、导入、运行中心、同步活动条与远端拉取改用原生线性进度条，有真实进度时界面与读屏拿到同一个百分比；已知布局的卡片用同几何骨架占位并在加载期间标注忙碌，无固定形状的等待统一用带状态角色的转圈，数据到达后原位替换。
  **Loading and progress semantics unified**: export, import, runs center, the sync activity bar and remote pull use native linear progress bars that expose the same percentage visually and to assistive tech; regions with known card layouts hold geometry-preserving skeletons marked busy while loading, shapeless waits use a spinner with a status role, and either is replaced in place once data arrives.

- **同步页收敛为紧凑单屏**：顶部四格收进一张概览卡，每个通道合并为单卡并把拉取 / 推送 / 先看差异与快照控件收到同一动作行，「回到某一版」移进 `⋯` 菜单，Git 工作副本只在异常或积压时出现，零通道空态直接平铺全部选项，底部的同步历史表与 Sync 2.0 折叠区已移除。
  **Sync page condensed into one screen**: the four-tile overview becomes a single card, each channel is one card with pull / push / preview-diff and snapshot controls on one action row, "Restore from a version" moves into the `⋯` menu, the Git working copy appears only when attention is needed, the empty state lists all channels inline, and the bottom history table and Sync 2.0 section are gone.

- **三处等待消失**：首页切走再回来立刻有数（骨架从 520 ms 降到 0），「选择要导出的内容」打开从约 1.1 秒降到 0.1 秒（只画你点开的分区），环境页的磁盘占用与覆盖面体检改由宿主缓存、回来立刻出数并在打开环境页时才开始准备。
  **Three waits are gone**: the home page shows numbers the moment you come back (520 ms of skeleton down to none), "Choose what to export" opens in about 0.1 s instead of 1.1 s by drawing only the sections you expand, and the Environment page's disk usage and coverage audit are cached by the host so returning shows numbers immediately and startup scans nothing.

- **迁移历史页只读最近 1000 条**：首屏不再为几千条历史等十几秒，窗口小于总量时会明说；导出仍按全量走，不受这个窗口限制。
  **The migration history page reads at most the most recent 1000 entries**: the list no longer waits on thousands of records and says so when the window is smaller than the total, while export still runs over the full history.

- **插件数据的两处呈现更贴实际**：分区与目录不再用「数据目录 / 大文件」这类泛称，内置插件与第三方声明都能有自己的名字（没起名的显示路径、悬停补全来源）；插件的声明可以指向 DSH 配置目录之内，DSH 的存储区与 ds-bot 工作区自动落到正确分区；分类也更准——技能台账跟着走，壁纸、视频与字体按资产收录而不是配置，上传下载到一半的临时文件不再进包。
  **Two parts of how plugin data is presented now match reality**: no more "data dir / large files" placeholders — built-in plugins and third-party declarations can each have a real name (unnamed ones show their path, with the origin on hover); declarations may point inside DSH's config directory, DSH storage and the ds-bot workspace land in the right section automatically. Classification is more accurate too: the skill ledger travels with your backup, wallpapers, videos and fonts count as assets rather than settings, and half-finished upload/download temp files are no longer packed.

- **「从远端合并到本机」每次走同一套分步向导**：逐项确认 → 确认 → 执行 → 完成，顶部有步骤条；逐项确认按分区归组、每组可折叠、可整组一次定夺；整套向导改成整页外壳，长清单随页面滚动，每个冲突项只留一行勾选；确认页还能关掉「任一项失败时整体回滚」——关掉后已成功写入的分区保留、失败的分区留到下一轮重试，失败项逐条列出名称与原因，不再只有一句「导入失败」。
  **"Merge from remote" always runs the same step-by-step wizard**: review → confirm → apply → done with a step indicator; review groups items by section with collapsible groups settled all at once, the wizard is a full page now so long lists scroll with it, each conflict is a single tick, and the confirmation step can turn off all-or-nothing rollback — after which successfully written sections are kept, failed ones retry next round, and each failure is listed with its name and reason instead of a single "import failed".

- **插件数据的采集口径固定下来**：声明里的环境变量决定位置而不再一律跳过（同一区域既有变量又有配置路径时以变量为准）；同一份数据既落在父目录又落在子目录时只保留一个副本，同一物理目录被多条来源认领时按内置优先收敛并点名胜出方，报告会写出有多少文件因归属收敛不再重复；指到主目录之外又没授权的位置跳过并在报告里点名，也不会在恢复时被塞回默认目录。
  **How plugin data is collected is now fixed**: an environment variable in a declaration decides the location instead of skipping the area (it wins over a config-file path), data sitting in both a parent and a child directory keeps a single copy, a directory claimed by several sources converges with built-in first and the winner named, the report states how many files are no longer duplicated, and a location outside your home directory without opt-in is skipped and named rather than restored into the default directory later.

- **备份与恢复跑起来能停、能看住内存**：导出报告除人话警告外还带一份可按原因码检索的结构化诊断；导出期间内存吃紧会在读取单个分区的过程中就停下，不等整块读完；目录扫描、导出与恢复都支持按需超时、取消，扫描中断后还能接着走。
  **Backups and restores can be stopped and kept within memory**: alongside plain-language warnings, the export report carries a structured diagnosis you can search by reason code; a memory squeeze now halts mid-section instead of after buffering a whole section; and directory scanning, export and restore support optional timeouts, cancellation, and resuming a scan where it stopped.

- **大对象不再被 64 MiB 卡住**：超过 16 MiB 的对象在 Sync v2 通道自动切成小块上传，单个文件再大也不会被整块塞进内存；仍在走旧通道时，超过 64 MiB 的对象会当场报错并写明超了多少。
  **Large objects are no longer capped at 64 MiB**: on a Sync v2 channel anything above 16 MiB is uploaded in chunks so a huge attachment is never buffered whole; on the older channel an object above 64 MiB is still refused right away with the actual size.

### 🐛 修复 · Fixed

- **同步进度到 100% 后不再长时间卡住**：大分区对象搬运完成后，收尾阶段不再为了算摘要把整个分区**再读一遍**，同时后台进度落盘会合并高频状态更新、不再在千余个文件上排队阻塞；无论是推送还是拉取，进度满格后都能立即进入核对、提交与完成。
  **No more long stall right after sync progress reaches 100%**: once object transfers finish on large sections, wrap-up now reuses the scan digest instead of re-reading every file and coalesces high-frequency progress writes instead of queueing thousands of disk flushes, so both pushes and pulls move straight into verification, commit, and completion.

- **同步页推送与拉取进度条不再长时间停在 100%**：多分区同步时会优先展示仍在传输中的当前分区进度，不再卡在已完成分区的 100%；对象读写完成后进入本地校对或远端批量提交推送时，进度条自动切换为明确阶段提示（「正在校对并更新本地状态…」「正在提交并推送到远端…」）并保留取消入口。
  **Sync page push and pull progress bars no longer stay stuck at 100%**: multi-section runs now prioritize the section actively transferring objects instead of locking onto an already-finished section at 100%, and once object transfers finish, the activity bar transitions to explicit phase feedback ("Verifying and updating local state…" / "Committing and pushing to remote…") while keeping cancellation available.

- **底部状态栏现实时展示全部运行中的事件**：不再只看界面内发起的少数操作，同步执行、配置写操作、自动同步、定时备份、档案与维护操作等所有后台运行中的任务都会实时汇总并全部显示在底部栏（多任务同跑时并列展示、过长时自动省略并支持悬停查看全称），不再出现「运行中面板有任务在跑，底部栏却显示就绪」的漏报。
  **Bottom status bar now displays all currently running events in real time**: instead of tracking only a few UI-initiated actions, all active background tasks (including sync runs, config write operations, auto-sync, scheduled backups, and profile/maintenance operations) are now aggregated and listed together in the bottom bar (with ellipsis and full tooltip when narrow), eliminating cases where the Running panel showed an active task while the bottom bar still said Idle.

- **Git 通道同步页不再报「差异读不出」、不再卡在「等占用结束」，且推送后待推计数正常归零**：首次打开 Git 通道的同步页会自动准备好独立的 v2 工作副本（含远端地址与私有仓库认证），差异概览正常加载；推送把整轮对象与清单合成一次提交、一次推送，失败整体回滚，也不会再因为还留着旧版加密密码而整轮跳过，推送后不再显示大量待推；页面加载时自己撞上的锁一并消除，遇到短暂占用会自动轮询恢复。
  **Git Sync page no longer fails with unreadable diff, gets stuck waiting for lock, or leaves pending push counts after pushing**: opening the Sync page on a Git channel now prepares the isolated v2 working copy with the configured remote URL and private-repo authentication so the diff overview loads; a push combines the round's objects and manifest into one commit and one push that rolls back cleanly on failure, no longer skips the whole round because a legacy encryption password is still around, and no longer leaves large pending counts afterwards; a self-inflicted lock on page load is gone and short-lived locks are polled away.

- **远端已有密文时不再往里传明文**：密码被清空，或换了机器没把加密凭据一起迁移过来时，同步不再把它当成「未配置加密」照常明文上传，而是在任何远端写入之前就拒绝，并在任务里留下可分辨的「远端已有密文但没有密码」提示；远端本来就没有密文的明文通道照旧工作。
  **Sync no longer pushes plaintext into a remote that already holds ciphertext**: when the password was cleared, or a new machine arrived without the encryption credential, sync no longer treats the channel as unencrypted and uploads plaintext — it refuses before any remote write and records a distinguishable "remote has ciphertext but no password" notice, while a plaintext channel whose remote holds no ciphertext keeps working as before.

- **跨机路径映射与同步搬迁后，会话不再漏挂到工作区变成「未分组」**：跨路径映射或自动重定基导入时，会话归位后的目标目录键现已同步用于工作区登记，且同步推送时也会自动把本轮带走的会话补声明到所属工作区（未归位成功或登记失败仍如实提示）。
  **Sessions migrated across path mappings or via Sync no longer fall into "Ungrouped"**: workspace attachment after import now follows the relocated session directory key produced by path mapping or automatic rebasing, and Sync pushes now declare bundled sessions in their owning workspaces automatically (while still reporting any failed relocation or attachment honestly).

- **插件数据与插件大文件分区现在真的会同步**：此前这两类分区一直显示「没有改动」，实际从未上传过一个对象；现在会按声明目录逐个对象比对。
  **Plugin data and plugin large-file sections now actually sync**: these sections used to scan as zero files, so the UI showed "no changes" while nothing was ever uploaded; objects are now compared one by one against the declared directories.

- **四个同根分区的对象不再互相串台**：插件数据、插件大文件、插件资产与第三方插件数据这四个分区共用同一个对象根，以前只推其中一个会把别的分区的对象当成「本机已删」删掉；现在每个对象带着自己的分区身份，各归各的。
  **Objects in the four same-root sections no longer get mixed up**: plugin data, plugin large files, plugin assets and third-party plugin data share one object root, so pushing one of them used to delete another's objects as "missing locally"; each object now carries its own section identity.

- **只同步了一部分时，没同步的对象不会被记成「已同步」**：只有本轮真正落地的对象才算已同步，其余下一轮仍会列为差异，不再出现「界面说已同步、远端却没有」。
  **A partial sync no longer marks untouched objects as synced**: only objects that actually landed this round count as synced, so the rest still show up as differences next time instead of looking synced while missing remotely.

- **远端对象消失不会连本机文件一起删**：只有当远端清单里确实记着「这个对象被删了」时才跟随删除；远端因观测或清理短暂看不到时，本机文件保留并报冲突。
  **A vanished remote object no longer deletes your local file**: deletion is followed only when the remote manifest actually records that the object was deleted; if the object is merely invisible for a moment, the local file stays and a conflict is reported.

- **两个人同时推送不再互相覆盖**：推送以开始那一刻的远端版本为准，冲突时最多重试三次，仍不成功就明确报冲突、绝不改成无条件覆盖；任务也只在清单真正写成功之后才算完成。
  **Two people pushing at once no longer overwrite each other**: a push is conditional on the remote version seen when it started, retries at most three times, then reports a conflict instead of falling back to an unconditional write; tasks are also marked done only after the manifest really landed.

- **崩溃后某个分区不会再永久停止同步**：进程中断留下的「运行中」任务会在下次启动时自动回收重排，不再让该分区一直显示空闲却什么也不同步。
  **A crash no longer parks a section forever**: tasks left "running" by an interrupted process are recovered and requeued on the next start, instead of leaving that section idle and silently unsynced.

- **加密通道不再「每次都判冲突」，撤销记录也按加密分区记账**：判断「是不是同一个对象」改为比较明文内容，密文只用于排查问题；加密通道上的分区也会如实标成「已加密」。
  **Encrypted channels no longer report a conflict every round, and undo records the encrypted section correctly**: object identity is compared on plaintext content while ciphertext is kept for diagnostics only, and sections on an encrypted channel are marked as encrypted.

- **换一台机器不再因为本机易变字段每轮重复同步**：本机独有的易变值（如设置修订号与密钥占位）不再算进「内容有没有变」，它们缺失也算正常。
  **Switching machines no longer re-syncs every round because of machine-local fields**: machine-local volatile values (such as the settings revision and secret placeholders) no longer count towards "did the content change", and their absence is accepted.

- **插件数据恢复到正确目录，符号链接与内部保留路径一律拒绝**：插件数据与插件大文件回到系统主目录而不是配置目录，目标路径上的符号链接（含祖先目录）与保留的内部路径不再被穿透写入。
  **Plugin data restores to the right directory, and symlinks or reserved internal paths are refused**: plugin data and large files land in the system home rather than the config directory, and symlinks anywhere on the target path (including ancestors) plus reserved internal paths are no longer written through.

- **同步页「取消」真正能中止本轮同步**：点下去按钮立刻转为「正在取消…」并停用，不再被正在跑的那一轮挡住；中止后如实提示「已取消」（写出过几个分区会说数量、已写入的不回滚），取消请求没送达时给出明确错误而不是静默无反应。
  **Sync page "Cancel" now actually stops the running round**: the button switches to "Cancelling…" and disables immediately instead of being blocked by the round it is meant to stop; cancellation reports "cancelled" honestly (with the number of sections already written, and no rollback), and a cancel that does not reach the host raises an explicit error instead of looking like nothing happened.

- **同步合并逐项确认不再对非冲突警告误显示「三方内容读不出」，冲突项缺祖先时自动展示本机与远端两方对比**：MCP、设置、模型提供商、工作区、提示词及文本文件类（如全局指令、配置管理器设置、技能与预设）冲突项现在直接展示脱敏后的本机与远端内容（不再出现冗余的「对象级逐字段对比：暂无数据源」占位块），警告类提示不再被误套冲突对比框。
  **Sync merge review no longer shows "three-way content unreadable" on warnings and falls back to two-way local vs. remote comparison**: MCP, settings, provider, workspace, prompt, and text-file conflicts (such as global instructions, config-manager settings, skills, and presets) now display redacted local and remote values directly without redundant placeholder blocks, and non-conflict warnings no longer render a conflict comparison box.

- **导入预览页的「插件」树现在完整展示各插件声明的数据目录与资产**：导入分析阶段会一并带出插件关联的数据区域，导入内容选择器能把备份包里的插件数据与插件资产挂到所属插件下，支持逐区域展开与独立勾选。
  **The import preview plugin tree now shows each plugin's declared data and asset areas**: import analysis now carries plugin area references, so the import content picker nests the bundle's plugin data and plugin assets under their owning plugin for per-area expansion and toggling.

- **同步页与 Sync v2 全链路安全与可靠性加固**：推送遇到无基线或远端已变更的对象不再静默覆盖，统一报冲突待处理；开启加密备份时不再明文上行 v2 对象，Gist 与加密通道自动沿用安全的快照合并路径；修复 WebDAV 漏扫子目录、认证 WebDAV/私有 Gist 概览报错、首次推送后概览计数恒为 0、切换通道沿用旧配置缓存、JSON 分区半写及 home 根分区跨分区误删等问题；工作副本的占用与检出行为与旧版保持一致；修复非当前通道卡推送串台、顶部冲突条「去处理」失效及「回到某一版」无加载反馈等问题。
  **Hardened Sync page and Sync v2 end-to-end safety and reliability**: push now refuses to silently overwrite diverged or baseline-less remote objects and records conflicts; encrypted channels fail closed instead of uploading plaintext v2 objects while Gist and encrypted channels route through the snapshot merge flow; fixed WebDAV missing nested subdirectories, authenticated WebDAV/private Gist overview failures, overview counts sticking at zero after first push, stale channel config caching across switches, partial JSON section writes, and cross-section deletion of home-root files; working-copy locking and checkout behavior now match the legacy channel; and fixed wrong-channel push from inactive cards, broken top conflict-banner resolve action, and missing loading feedback in version restore.

- **同步页「从远端合并到本机」与「推送到远端」全面打通 Sync v2 双向能力、对象级冲突查看与撤销账本**：修复点击合并时设置、界面偏好、模型提供商等 JSON 配置分区一律报错导致「部分落地」的问题，所有勾选分区都能从远端拉取合并或推送上去；差异预览中的冲突项可直接查看本机、远端与共同祖先三侧摘要，每次写入都会留下可撤销的记录。
  **Sync "Merge from remote" and "Push to remote" now complete Sync v2 pull/push, conflict inspection, and undo ledger**: fixed JSON config sections failing with partial-landing errors during v2 sync; every selected section can now be pulled with a three-way merge or pushed, diff conflict items expose local/remote/ancestor summaries, and each write leaves an undoable record.

- **产物库三处毛病一起收**：行内时间线竖轴与悬停高亮完整覆盖整行；每一行都能展开详情（以前展开键被「导入」按钮压住，点它就是点导入）；空着时的说明改成「暂无产物」并说清这一页汇总了什么。
  **Three artifact-library fixes**: the vertical timeline axis and row hover shading span each row cleanly, every row expands its details (the control used to sit under the "Import" button, so clicking it ran an import), and the empty state now says there are no artifacts yet and what this page gathers.

- **导出选择器不再把错误横幅压在分区树上**：另一个导出或导入正在跑时，失败只落在对应分区行上（「读取失败 · 将整体导出」），弹窗布局保持不动，也不会再把「另一项操作正在跑」说成一次读取失败。
  **The export picker no longer puts an error banner over the section tree**: when another export or import is running, the failure shows only on the affected section rows and the dialog layout stays put, instead of reporting "another operation is running" as a read error.

- **恢复面板的写盘不再互相堵死，也不再假报**：互斥从一把全局锁改为按目标分组——磁盘清理在跑时仍能回收残留锁，反过来也一样，而写同一处的动作仍严格排队，每个按钮只在自己那组在跑时转圈；残留锁没真正移除时不再报「已回收」，崩溃归因或救援状态读不到时改为可见错误加重试。
  **Recovery-panel writes no longer block each other, and no longer overstate success**: exclusion is per target group — disk cleanup and stale-lock recovery can run side by side while actions writing the same place still queue, and each button shows progress only for its own group; a lock that was not actually removed no longer reports success, and failing to read crash attribution or rescue status surfaces a visible error with retry.

- **关于页三处**：「已更新到 vX，待重启」的提示跨挂载保留，重开不会再走一遍注定失败的安装；CLI 安装命令与四条救援命令都能复制；「检查更新」会说明上次检查时间以及是否来自缓存。
  **Three About-page fixes**: the "updated to vX, restart pending" notice survives closing the panel instead of re-offering an install that cannot succeed, the CLI install command and the four rescue commands are copyable, and "Check for updates" says when it last checked and whether the answer came from cache.

- **档案页五件事说清楚**：档案名不合法时给出具体判据而不是英文码；详情里的档案目录可一键复制；复制失败说「已回滚，磁盘上不留半套副本」、删除失败说「档案仍在磁盘上」；当前运行中的档案不再给「重命名」入口（宿主的改名一律拒绝它），但只读详情与删除自己的出口照旧保留；勾了「仍要删除当前档案」就真的能删，删其他运行中的档案仍被拒。
  **Five things on the profiles page are now stated plainly**: an invalid name gives the concrete rule instead of an error code, the profile directory is copyable, a failed copy says it was rolled back and a failed delete says the profile is still on disk, the running profile no longer offers "Rename" (the host always refuses it) while read-only details and the "delete this profile" path stay available, and deleting the current profile actually works once you tick the confirmation (other running profiles are still refused).

- **几处界面数字不再写死或藏起来**：回滚点台账的保留上限提示跟随宿主的真实配置，不再显示写死的数字；环境页里插件已不再读取的遗留目录单独成组列出，并说明清理不会删除它们、也不计入合计。
  **Several on-screen numbers no longer hardcode or hide**: the rollback ledger's retention hint follows the host's real configuration instead of a hard-coded value, and directories plugins no longer read (such as the old checkpoints store) are listed as their own group with a note that cleanup does not remove them and they are excluded from the total.

- **迁移历史页的导出真的生成文件，而且和屏幕一致**：导出会下载带时间戳的文件，失败当场报错可重试；屏幕上的「最近 N 条」与搜索词一起带进导出；损坏条目逐条列出文件名，并说明插件不读取也不删除、需要手动清理。
  **Migration-history export produces a real file and matches the screen**: it downloads a timestamped file with an in-page error and retry on failure, the "recent N" window and search term travel with the export, and corrupted entries are listed by name with a note that the plugin neither reads nor deletes them.

- **崩溃横幅不再在你回滚时瞎指路**：拿不到具体归因时改为引导先看诊断与日志，不再推一个可能丢数据的操作；启动检查卡住也不再把这回正常启动记成崩溃——超时会把启动状态落成成功，并把卡在哪一步写进日志。（issue [#162](https://github.com/xiajiajun516/dsh-config-manager/issues/162)）
  **The crash banner no longer points at a rollback it cannot justify**: without a specific diagnosis it points you at diagnostics and logs instead of pushing an operation that can lose data, and a stalled startup check no longer records a healthy start as a crash — on timeout the boot state settles as successful and the stuck step goes into the log. (issue [#162](https://github.com/xiajiajun516/dsh-config-manager/issues/162))

- **同步不再假成功，也不再假报故障**：上一轮有分区没落地而远端已有新版本时，不再说成「仍在等冲突裁决」，自动同步不把它记成通道故障，手动强制推送真的推得动并说明覆盖了哪些分区（issue [#158](https://github.com/xiajiajun516/dsh-config-manager/issues/158)）；自动同步或代理推送遇到网络抖动、超时、鉴权失败这类纯外部故障时，不再生成必须人工结案的恢复事项、也不会把下次启动锁进保护模式，顶部横幅不再误报「配置修改已被保护」。（issue [#169](https://github.com/xiajiajun516/dsh-config-manager/issues/169)）
  **Sync no longer half-succeeds or invents incidents**: when sections did not fully land last round while the remote already has newer copies, it is no longer described as waiting for conflict review, automatic sync does not record it as a channel failure, and a forced push actually goes through and names the sections it overwrote (issue [#158](https://github.com/xiajiajun516/dsh-config-manager/issues/158)); a network drop, timeout or auth failure on an automatic or agent-triggered push no longer leaves an incident requiring manual dismissal or escalates to write-blocking protection on the next start, and the banner stops claiming writes are paused when they are not. (issue [#169](https://github.com/xiajiajun516/dsh-config-manager/issues/169))

- **加密通道下拿不到明文副本的分区，推送整轮拒绝**：远端已有某分区、本轮却读不到它的明文（加密、清单不可见）时，推送不再「成功」得静默——整轮拒绝、点名分区并给出两条出路，不会再上传一份少了它的快照把远端那份抹掉。（issue [#166](https://github.com/xiajiajun516/dsh-config-manager/issues/166)）
  **On an encrypted channel a push refuses the whole round when a section's plaintext cannot be obtained**: it no longer half-succeeds silently — it refuses, names the sections and offers two ways out, so a snapshot missing that section can never overwrite the remote copy. (issue [#166](https://github.com/xiajiajun516/dsh-config-manager/issues/166))

- **大备份包不再被自检误判成损坏**：自检改用整包自己的上限（2 GiB）而不是旧的固定尺子，此前被判成「备份坏了」的大包现在正常通过；截断包仍报损坏、缺文件仍报缺失，市场包与外部来源照旧守更严的限额。
  **Large backups are no longer reported as corrupt by the self-check**: it now measures against the bundle's own 2 GiB ceiling instead of the old fixed ruler, so packages that used to read as "the backup is corrupt" pass; a truncated archive still reports corruption, a missing file still reports missing, and market bundles and external sources keep their stricter limits.

- **两个插件用同一个标识时勾选不再串台，声明观测也不再丢**：勾选状态按「包名 + 标识」区分；插件声明记录不再丢掉靠后的条目、写满时按时间淘汰最旧记录，超量告警改成「另有 +N 条」汇总；仅在 Unicode 组合形态上不同的同名文件在 macOS 与 Linux 之间能认出是同一份配置，网络共享路径与跨平台越界判定也统一了口径。
  **Two plugins sharing one id no longer share a tick box, and declaration tracking stops losing entries**: selection is keyed by package plus id, the declaration ledger keeps later areas instead of dropping them and evicts the oldest by time when full, with a "+N more" summary, files differing only in Unicode normalization match across macOS and Linux, and UNC shares and cross-platform containment now apply one consistent rule.

- **恢复与安全模式的收尾更严**：恢复崩溃或部分失败后，即便目标文件看起来完好也会保持待核查与保护状态，直至明确排除异常项；离线救援台的恢复也记进同一份台账，不再留下无记录的半恢复现场。
  **Recovery and safe-mode settlement are stricter**: after an interrupted or partially failed restore, protection stays on until outstanding items are explicitly cleared even when files look intact, and offline rescue-console restores now record into the same journal instead of leaving untracked half-restored state.

- **同步被写入门挡下时说出真实原因，不再只说「无效的 JSON 响应」或「另一个任务在跑」**：另一个同步/推送正在跑、安全模式在保护、残留锁没回收、或上次写操作没收敛时，点「从远端合并到本机」会说清是哪一种挡住的，并分清「马上能过」（持有者一释放就会成功，可立即重试）与「不要干等」（要先去「环境」页回收残留锁或解除安全模式）；只有真正的反向代理兜底页或空应答才仍报「无效的 JSON 响应」。
  **A blocked sync now names the real reason instead of "invalid JSON response" or "another task is running"**: when another sync or push is running, SAFE MODE is protecting the environment, a stale lock was never reclaimed, or a previous write never settled, "Merge from remote" says which one blocked it and separates "try again now" (the holder is alive and will release it) from "do not sit and wait" (go to the Environment page to reclaim the stale lock or clear SAFE MODE); only a genuine reverse-proxy page or an empty body still reports "invalid JSON response".

- **「读不出工作副本状态」的明细不再把状态文案当数据填两遍**：弹窗直接给出读不出的真实原因，并给一个「重试探测」按钮；路径与 origin 两行只在真的读到工作副本时出现。
  **The working-copy "state unreadable" detail no longer fills both rows with the status label**: the dialog states the actual reason and offers "Probe again", while the path and origin rows appear only when the working copy was really read.

- **大工作副本上「先看差异」不再把超时误报成文件损坏**：约两分钟读不完时会说清「读取超时，稍后重试」，而不是「本机同步状态读不出来（文件损坏或权限不足）」；权限不足、路径不对、真读不出仍各自照实说，并保留错误码。
  **A timed-out diff on a large working copy no longer claims the files are corrupt**: running past the two-minute budget now says the read timed out and can be retried, instead of "local sync state cannot be read (corrupt file or insufficient permission)"; permission failures, bad paths and genuinely unreadable state still report their own cause, with the error code kept.

- **两台机器之间同步后，归档与置顶状态不再静默丢掉**：远程同步勾选「工作区」分区后，另一台机器上新增的归档与置顶会一起过来，落地后归档列表与置顶顺序都对得上，不再出现「本机归档 78 条、拉过来还是 0 条」。（issue [#180](https://github.com/xiajiajun516/dsh-config-manager/issues/180)）
  **Archived and pinned sessions now survive a cross-machine sync**: with the workspaces section selected for remote sync, sessions archived or pinned on the other machine arrive as well, so the archive list and pin order match after landing instead of "78 archived here, still 0 there".

- **基线太旧时，「跟随远端删除插件」不再一声不响**：有分区连续两轮没落地，同步面板就直接说「基线过期：本轮不会执行跟随远端删除」，并列出是哪几个分区、各几轮，不再让人以为删除指令已经生效。（issue [#178](https://github.com/xiajiajun516/dsh-config-manager/issues/178)）
  **A stale baseline no longer makes follow-remote deletion fail silently**: once sections have gone two consecutive rounds without landing, the sync panel states that the baseline is stale and that follow-remote deletion will not run this round, naming which sections and for how many rounds.

- **目标机现在能分清「文件被剥空」和「本来就没有」**：源机因为文件命中凭据而脱敏、或整份不带出时，同步下行结果会逐条说明是哪个分区、哪个路径、属于脱敏还是排除及原因码；加密快照本来就不携带这份清单，如实报「未知」而不推测。本机保存的快照副本与祖先副本也不再把这个清单弄丢。（issue [#168](https://github.com/xiajiajun516/dsh-config-manager/issues/168)）
  **The receiving machine can now tell "stripped for credentials" from "never there"**: when the source machine redacts a file or leaves it out because it matched a credential, the sync result names the section, the path, whether it was redacted or excluded, and the reason code; encrypted snapshots never carry that list and are reported as unknown instead of guessed. The local snapshot copy and the baseline copy no longer lose the list either.

- **新同步引擎也补齐了工作区、插件删除与基线过期这几处修复**：默认同步链路下，两台机器同步后工作区的归档与置顶同样能落地；开启「跟随远端删除插件」后远端删掉的插件会真正从本机卸载，同步结果里还会列出保留的插件及原因（备份插件自身、本机改过版本、开关未开等）并可一次复制核对；分区连续两轮没落地时，面板照常提示基线过期。（issue [#180](https://github.com/xiajiajun516/dsh-config-manager/issues/180)、[#178](https://github.com/xiajiajun516/dsh-config-manager/issues/178)、[#176](https://github.com/xiajiajun516/dsh-config-manager/issues/176)）
  **The new sync engine now carries the same workspace, plugin-removal, and stale-baseline fixes**: on the default sync path, archived and pinned sessions merge and land across machines; with "delete plugins to follow the remote" enabled, plugins removed remotely are actually uninstalled here, the result lists the kept plugins with their reasons (the backup plugin itself, a locally changed version, the switch being off, and so on) with one-click copy, and the panel still warns when sections have gone two rounds without landing. (issues [#180](https://github.com/xiajiajun516/dsh-config-manager/issues/180), [#178](https://github.com/xiajiajun516/dsh-config-manager/issues/178), [#176](https://github.com/xiajiajun516/dsh-config-manager/issues/176))

### 🗑️ 移除 · Removed

- **产物库里不再出现「置顶」**：快照行没有置顶徽章、展开后也没有「置顶：是/否」那一行——这个动作早就下线了，留着痕迹只会让人以为点了有用。
  **The artifact library no longer shows "Pinned"**: snapshot rows carry no pinned badge and the expanded details no longer list a pinned state, because the action itself was retired long ago and the leftover traces only suggested it still did something.

- **不再把 dsh-ops 的 `~/.fastctx/` 当作插件数据采集**：那是它早期后台组件留下的旧目录，当前版本从不读写它，收进备份只会带上一份永不更新的旧数据。
  **`~/.fastctx/` is no longer collected as dsh-ops plugin data**: it is a leftover from its earlier background component, the current version never reads or writes it, and packing it only carried a copy of stale data.

- **wallpaper-engine、dsh-any-background 与 @opencode2dsh/dsh-plugin 不再作为内置插件数据采集**：这三个插件的数据目录改由插件自身声明提供，未声明前不会出现在备份与同步的插件数据里。
  **Wallpaper Engine, dsh-any-background, and @opencode2dsh/dsh-plugin are no longer collected as built-in plugin data**: their data directories are now supplied by each plugin's own declaration and stay out of backups and syncs until then.

### 🔐 安全 · Security

- **明文备份与同步快照都不再带可用令牌**：技能等目录里的文本文件在进包或上行之前先把密钥值换成占位符，无法安全改写的纯文本文件只要命中就整份不进包，凭据库与 OAuth 凭据默认不进包；无论走哪条同步入口（推送、合并落地、本地改动比对），实际传上去的字节与报告一致。（issue [#164](https://github.com/xiajiajun516/dsh-config-manager/issues/164) / [#165](https://github.com/xiajiajun516/dsh-config-manager/issues/165)）
  **Plaintext bundles and sync snapshots no longer carry usable tokens**: text files inside skills and other folders get their secret values replaced with placeholders before packing or upload, plain-text files that cannot be rewritten safely are left out entirely when they match, and credential stores and OAuth credentials stay out by default, and whichever sync path runs — push, landing a merge, or the local-changes comparison — the bytes that travel match what the report says. (issue [#164](https://github.com/xiajiajun516/dsh-config-manager/issues/164) / [#165](https://github.com/xiajiajun516/dsh-config-manager/issues/165))

- **私钥与凭据文件无论放在哪都不进包，顶着链接名义也不行**：SSH 私钥、证书与密钥库、环境变量配置与各类凭据文件在哪个分区都排除，目录里指向它们的符号链接与快捷方式整条跳过（普通链接照旧跟随），界面导出与离线备份共用同一份判据和链接清单；加密包里「按文件名就知道是私钥」的文件会让报告如实写明含敏感内容；导入也不再把这类型私钥写回本机。
  **Private keys and credential files stay out of bundles wherever they sit, including under a link's name**: SSH private keys, certificates and keystores, environment files and credential files are excluded from every section, a symlink or shortcut pointing at them is skipped at collection time (ordinary links are still followed) with the GUI export and the offline backup sharing one criterion and one link inventory; a file that is a private key by name now makes an encrypted bundle's report say it contains secrets; and import no longer writes such keys back to this machine.

- **恢复与导入的写盘保护**：恢复在写盘那一刻复查目标及中间目录是否被换成链接，命中风险立即中止该项并标记待处理；导入文件类配置时同样拒绝写入链接目标；导入与恢复都不再能覆盖同步设置与云同步配置；手动与定时导出、离线备份（只读预演除外）、备份计划与同步配置的写入共用一个环境互斥锁，导出超时也会等后台写完并清掉临时明文包再放锁。
  **Write-time protection for restore and import**: restore re-checks right before writing that neither the target nor an intermediate directory was swapped for a link, halting and flagging that item if unsafe; importing file collections also rejects symlink targets; neither import nor restore can overwrite sync and cloud-sync configuration; and exports, offline backups (except read-only dry runs), backup schedules and sync-config writes share one environment lock, where a timed-out export waits for its background write and cleans up temporary plaintext archives before releasing it.

## [0.13.0] - 2026-11-29

> **备份装得下、同步不误推、每处都看得清**：整包上限从 256 MiB 抬到 2 GiB，大包导入改流式解压（单条目 2 GiB 的会话包导入峰值从约 8.5 GiB 降到 0.6 GiB 以内），两端等待上限放宽到 15 分钟；同步会把对话真正用过的附件一起带到另一台机器，读不出或上一轮尚未落地的分区改为沿用远端最新副本而不是从远端删掉，并在通道卡上直接给出「未落地」入口与「立即重试」；新增只读 `dcm audit` 与 `dcm audit --compare`，迁移前后的取舍可对账。界面上常驻说明收掉、同步控件按类型归位，导入的冲突与可执行文件改为按分区、按组决策。
>
> **Theme**: Bigger backups, sync that never pushes back, and every step stated plainly: the whole-package limit rises from 256 MiB to 2 GiB and large imports stream to disk (a 2 GiB session log now peaks near 0.6 GiB instead of 8.5 GiB), with 15-minute waits on both sides; sync carries the attachments your conversations actually used, keeps the remote copy of sections it cannot read or that never landed instead of deleting them, and puts an "unlanded" entry with a one-click retry on the channel card; new read-only `dcm audit` and `dcm audit --compare` reconcile what a migration would take; standing explanation text is gone, sync controls are grouped by type, and import conflicts are decided by section and group.

### 🆕 新增 · Added

- The offline CLI `backup` can now collect plugin data directories: `--sections pluginData` gathers the areas declared by installed plugins' own `dsh.dataDirs` (same scanner as the GUI), `--profile` picks which profile's plugins (backup accepts that flag from now on) and `--include-items pluginData:<relPath>` narrows to chosen areas (a bare relPath gets the prefix added), archived under an `osHome/` or `dshHome/` segment so identical paths in the two roots never collide; invalid, absolute, and env-located areas are skipped with one warning each instead of silently dropping content.

- 导出会话日志时按 4 MiB 明文块重打包（首帧逐字节原样、其余重编码），同样的历史对话占的 ZIP 体积大约减半；压不动或形状不可判的日志原样保留并附一条告警，降级的还会逐条说明原因并点名到具体文件。
  Session logs are now repacked in 4 MiB plaintext blocks on export (header frame kept byte-identical, the rest re-encoded); the same history takes roughly half the ZIP size, and logs that cannot be shrunk or are not safely repackable are kept as-is with a warning — each degraded log is now named with its reason.
- 导入这类备份时，本机已经一致的会话不再被报成冲突，而是显示「已有同一份会话」并跳过写入。
  Importing such a backup no longer reports already-identical sessions as conflicts: they show as "the same session is already here" and nothing is written.

- 新增只读命令 `dcm audit`：不启动面板也能看清哪些文件已被迁移带走、哪些被跳过（敏感/超大/链接/缓存等）以及哪些还没归属，并在被扫描预算截断时如实说明。
  New read-only `dcm audit` command: see which files a migration would carry, which are skipped (sensitive, too large, links, caches…) and which are still unaccounted for — and it says so when a scan budget cut the run short.
- 新增 `dcm audit --compare`：拿两台机器的体检报告直接对账，分「新增 / 移除 / 变更 / 未变」四桶，没有内容摘要时只报「判不了」而不冒充「没变」。
  New `dcm audit --compare`: diff two machines' audit reports into added / removed / changed / unchanged, and says "cannot tell" instead of pretending "unchanged" when no content digest is available.
- 导出时可以勾选 extras 分区里的顶层目录，行里直接标出它包含多少文件、共多大；勾上这类整棵目录不再悄悄生效，而是弹窗说明「这一次会带走 N 个文件 / M 字节」并要求确认，取消只退回这一次勾选。
  Extras top-level directories are now pickable on export and each row states how many files and how much data it covers; checking such a whole-directory row no longer takes effect silently — a dialog says this single click carries N files / M bytes and asks for confirmation, and cancelling undoes only that one check.
- 导入 extras 时，结构上根本写不进去的条目（撞 key、越出主目录、非法文件名、链接出界）只作为只读清单展示，界面上没有任何开关；会改启动行为或带可执行脚本的目标（启动配置、含 scripts 的插件清单、bat/cmd/ps1/exe）在「预览与决策」里单独成组「包含可执行文件」并排在最后，组内每一项都要自己选「保留当前 / 使用备份」，有未决项时「下一步」不可点；组内提供一键「全部使用备份」，顶部「全部使用备份」也会逐项把它们一起定下来。敏感文件名（精确 `.env`、私钥）另按只读错误显示，不进这个组 —— 它们仍然任何决议都不写。
  On import, extras entries that structurally cannot be written (key collisions, paths escaping the home directory, illegal names, out-of-bound links) are shown as a read-only list with no control at all; targets that change boot behavior or carry executable scripts (boot config, plugin manifests with scripts, bat/cmd/ps1/exe) now form their own "Includes executable files" group at the end of the preview-and-decide step, where each item has to be decided as keep-current or use-backup one by one and "Next" stays unclickable while any item is undecided; that group offers a one-click "Use backup for all", and the top-level "Use backup for all" settles them one by one too. Sensitive file names (literal `.env`, private keys) show up as read-only errors instead and never enter that group — they are still never written under any decision.
- 导入结果页尾部新增「还有这些没到位」清单：需要重启才生效的插件、需要重填的凭据、需要手工安装的外部工具与插件、只做了部分覆盖或目标机已有同名内容的条目都逐条列出；有缺口时不再显示「全部完成，无需额外处理」。
  The import result page now ends with an "still outstanding" list naming what needs a restart, credentials to re-enter, external tools and plugins to install by hand, and items only partially covered or already present on this machine; when anything is outstanding, "All done — nothing else to handle" no longer appears.
- 同步设置新增「恢复时安装/升级插件」（默认开启）：关掉后应用远端配置只写配置、不装插件，插件分区照常恢复，插件环境留给你之后自己装；开着时安装成功会提示需要重启 DSH 才生效。（issue [#152](https://github.com/xiajiajun516/dsh-config-manager/issues/152)）
  Sync settings gain "install/upgrade plugins on restore" (on by default): switching it off writes the config without touching the plugin environment — the plugins section is still restored and you install the plugin environment yourself afterwards — while leaving it on says a DSH restart is still needed once the install succeeds. (issue [#152](https://github.com/xiajiajun516/dsh-config-manager/issues/152))
- 同步设置新增「失败时整体回滚」（默认开启）：关掉后自动同步里某个分区写入失败不再让整轮白做 —— 只有失败的分区整块记为「未落地」（不推进基线、绝不上行，下次同步自动重试），其余分区照常落地并推送；通道卡上会写「N 个分区未落地 · 查看」，可就地点「立即重试一次」。手动「一键同步」不受这个开关影响，仍是整笔回滚。
  Sync settings gain "Roll back on failure" (on by default): switching it off stops one failed section from making the whole automatic run a write-off — only the failed sections are recorded as not landed (the baseline does not advance and they are never pushed, and the next sync retries them), while the rest land and push normally; the channel card then shows "N sections not landed · View" with a one-click "Retry once now". A manual one-click sync is unaffected and still rolls the whole run back.
- 导入分析页里「备份包含可执行文件，本插件不会执行它」的那些文件不再一条条刷屏：只显示一个标题加总数，默认收起，展开后按分区（技能、Agent 预设、全局指令、会话、附件、extras 等）分组，每组只列文件路径；这些条目本身仍是只读的，不参与任何决策。
  Import analysis no longer floods the page with one row per "the backup contains executable files, this plugin will not run them" entry: it shows a single title with the total, collapsed by default, and expanding it groups the files by section (skills, agent presets, global instructions, sessions, attachments, extras and so on) with only file paths listed per group; these entries stay read-only and take no part in any decision.
- 界面上的「正在运行」不再因切换页面而消失：导入的「分析 / 咨询 / 解锁」、首页「立即备份」、备份计划的手动运行、外部来源导入，切到别的页面再切回来仍显示为进行中，运行结束才恢复可点。
  Running operations no longer disappear when you switch pages: import analysis, consult and unlock, the home page's "Back up now", a manual run of a backup schedule, and external-source import still show as in progress after leaving the page and coming back, and only become clickable again once the run ends.
- **远程同步会随历史对话带上它真正用过的附件**：同步哪条对话，就把它引用到的图片与文件一起带到另一台机器，落地后仍能打开；附件体积只在同步预览里如实标出（单个对象超过 100 MiB、一次超过 500 MiB 各给一条提示），不挡下整次同步；gist 通道装不下附件，遇到时直接说明并拒收，而不是「同步成功却发现图没了」。定时备份与自动同步维持原样，不带附件。（issue [#159](https://github.com/xiajiajun516/dsh-config-manager/issues/159)）
  **Remote sync now carries the attachments your conversations actually used**: syncing a conversation brings along the images and files it referenced, and they still open on the other machine; attachment size is only called out in the sync preview (a note above 100 MiB for a single object and above 500 MiB for one run) and never blocks the sync, while the gist channel — which cannot hold attachments — says so and refuses instead of "succeeding" with files missing. Scheduled backups and automatic sync stay exactly as they were, without attachments. (issue [#159](https://github.com/xiajiajun516/dsh-config-manager/issues/159))

### 🔧 变更 · Changed

- 备份整包上限从 256 MiB 提高到 2 GiB：一次导出就能覆盖更大的会话与附加文件，导入端（界面、导入执行、agent 的导入计划/执行）按同一套限额接收；超出本机可用内存时会提前说明需要多少内存并建议分卷，而不是让导出跑到一半失败。
  Whole-backup size limit is raised from 256 MiB to 2 GiB: one export now covers much larger sessions and extra files, and every import path accepts them on the same limits (UI, import execution, and the agent's import plan/apply); when memory would not be enough, it says how much is needed and suggests splitting the export instead of failing halfway.
- 大包与慢盘下的等待上限从 5 分钟放宽到 15 分钟：导出两侧同值（宿主超时后仍等后台写到盘上再清理，不会留下半个文件）；导入由客户端兜底 15 分钟、宿主不设墙钟（可随时取消），只读的导入检查也给了 15 分钟。分钟级的操作不再被界面提前判死。
  The waiting limit under large bundles and slow disks is raised from 5 to 15 minutes: export uses the same value on both sides (after a host-side timeout it still waits for the background write to land before cleaning up, so no half file is left behind); import is bounded by the client's 15 minutes while the host deliberately sets no wall clock (it stays cancellable), and the read-only import checks also get 15 minutes. Minute-scale operations are no longer cut off early by the UI.
- 会话日志重打包的单文件阈值提高到 512 MiB：更大的单条日志也能享受体积减半，仍然超出时照样原样保留、不丢数据。
  The per-file threshold for session-log repacking is raised to 512 MiB, so larger single logs also get the size reduction; anything still over the limit is kept as-is with no data loss.
- 大备份导入不再把整包解压进内存：超过 64 MiB 的条目（含会话日志）改为流式解压并落临时文件，导入结束自动删除；单条目 2 GiB 的会话日志包导入峰值从约 8.5 GiB 降到 0.6 GiB 以内。
  Large imports no longer hold the whole archive and its entries in memory: entries above 64 MiB — session logs included — are streamed to temporary files and removed when the import ends, so a bundle with one 2 GiB session log peaks below 0.6 GiB instead of ~8.5 GiB.
- 导入大备份明显更快：逐分区比对不再把整包重复解压一遍，条目查找也从逐条线性扫描改成索引，导入期间最长的那次界面卡顿从接近 1 秒降到 0.2 秒左右。
  Importing a large backup is noticeably faster: per-section comparison no longer re-inflates the whole archive and entry lookup uses an index instead of a linear scan, cutting the longest UI stall during an import from just under a second to around 0.2s.
- 自动应用的范围不再只有「仅低风险分区 / 含 plugins 与 mcp」两档：改成点开「自动应用分区」逐个分区勾选，每行标着低风险或中风险，没在「同步内容」里放行的分区置灰点不了并说明要先勾它，全选与全不选一键到位；一个都不勾就等于远端改动一律停下等你手动合并，还没设置过白名单时仍按原来的风险等级自动应用。
  Auto-apply scope is no longer a two-option dropdown ("low-risk sections only" / "include plugins and MCP"): opening "Auto-apply sections" now lets you check sections one by one — each row carries its low or medium risk label, sections not allowed under "Sync content" are greyed out and say to check that section first, and select-all / select-none are one click. Checking nothing means every remote change waits for you to merge by hand, and until you save a whitelist the old risk tier still decides.
- 导入的「预览与决策」不再把所有冲突平铺成一长列：按所属分区分组，每组可折叠（默认展开），组头带该组条数、有未决项时再标出未决数；每个分区组都带两个一键按钮「本组全部保留当前配置 / 本组全部使用备份配置」，危险组（会改启动行为或带可执行脚本的目标）不再单独特判，「包含可执行文件」仍单独成组排在最后。
  The import preview-and-decide step no longer flattens every conflict into one long column: items are grouped by their section, each group can be collapsed (expanded by default), each group header carries the group's item count and, while anything is still undecided, the undecided count; every section group now carries two one-click buttons, "Keep all current in group" and "Use backup for all in group", with no special case for the risky group (targets that change boot behavior or carry executable scripts), and "Includes executable files" stays its own group at the end.
- 导入的确认页不再铺一段会话比对说明（一致 / 包内更新 / 本机更新 / 分叉各多少）：只有真要覆盖本机的新消息，或备份包缺附件时，才用一条告警点名数量。
  The import confirmation page no longer lays out a session-comparison breakdown (identical / newer in the bundle / newer here / diverged): only when the import would really overwrite newer local messages, or the bundle is missing attachments, does a single warning state how many.
- 同步设置里的常驻解释文字收掉：「失败时整体回滚」那一段整块说明与「自动应用分区」里的两段白名单说明不再占版面，界面只留能改变决定的部分；手动「一键同步」始终整体回滚这条边界改为悬停在开关标签上可读，自动应用分区弹窗只保留一句范围摘要与每行的状态。
  Standing explainer paragraphs in sync settings are gone: the block under "Roll back on failure" and the two whitelist paragraphs inside "Auto-apply sections" no longer take up space, so only what changes a decision stays on screen; the "manual sync always rolls back as a whole" boundary is now readable by hovering the switch label, and the auto-apply dialog keeps just one scope summary plus each row's state.
- 同步设置里的控件按类型排在一起：开关（本地改动即时同步、失败时整体回滚、加密备份、导出密钥）集中成一组，下拉（兜底轮询间隔、双侧都改时）紧跟其后，需要点开弹窗的「自动应用分区」单独一行；「自动同步」与「加密与密钥导出」两段的语义不变，变的只是每段内控件的顺序。
  Controls in sync settings are now grouped by kind: the switches (instant sync on local changes, roll back on failure, encrypt backup, export keys) sit together, the dropdowns (fallback polling interval, when both sides changed) follow, and "Auto-apply sections" — the one row that opens a dialog — gets its own row; the "Auto sync" and "Encryption and key export" sections keep their meaning, only the order of controls inside each changed.

### 🐛 修复 · Fixed

- 深色主题下导入、导出、恢复、市场这些流程页不再比设置面板更暗一档：页面底色改用 DSH 原生的面板色，卡片靠描边分界，与四个主页面和原生设置页一致。
  In the dark theme, flow pages (import, export, restore, marketplace and so on) are no longer one shade darker than the settings panel: the page surface now uses DSH's native panel color, cards are separated by their border, and the pages match both the four main pages and native settings screens.
- 点「自动应用分区」不再先关掉设置弹窗再开一个新的：分区目录、会话逐项勾选与自动应用分区现在共用同一个弹窗，切换只换内容，遮罩与卡片的入场动画不再重播，也就不再闪一下。
  Opening "Auto-apply sections" no longer closes the settings dialog and opens another one: the section list, per-session picking and auto-apply now share a single dialog, so switching only swaps its content — the overlay and card no longer replay their entrance animation, and the flicker is gone.
- 备份里大小写写法不同的启动配置文件（例如 `Settings.JSON`）不再被当作普通文件直接覆盖：它落到本机就是同一份启动配置，照常进决策页要求逐项选「保留当前 / 使用备份」。
  A boot config file whose name differs only in letter case (say `Settings.JSON`) is no longer treated as an ordinary file and overwritten outright: on this machine it lands as the same boot config, so it still goes to the decision page and asks keep-current or use-backup item by item.
- 导入时没有真正写入的条目不再显示成「已应用」：结果里标为告警，缺口清单只说「未写入，需在决策页逐项选择」，不再声称已按原样写入或需要重启。
  Entries that were not actually written are no longer shown as applied: the result marks them as warnings and the outstanding list says only that nothing was written and the item still needs a per-item choice on the decision page, instead of claiming a raw write or a pending restart.
- 迁移前咨询不再把整包读两遍：470 MB 备份上耗时从 39–42 秒降到 29–30 秒，结论与理由逐项不变。
  Consult before migrating no longer reads the entire bundle twice: on a 470 MB backup it drops from 39–42 s to 29–30 s, with identical verdict and reasons.
- 导出时如果某条会话日志正被写入（末尾一帧还没写完），不再把半截日志装进备份：先重读几轮拿完整字节，仍拿不到就这一次不带该会话并说明是哪几条 —— 宁可这次不带，也不带半截让别人导入后永久缺一段对话。
  When a session log is still being appended to (its last frame unfinished), export no longer packs the truncated log: it re-reads a few times to get the complete bytes, and if that still fails it leaves those sessions out of this export and names them — better to carry nothing than to carry half a log and leave a permanent hole on the other machine.
- 导入检查遇到包里末尾被截断的会话日志时，不再判成「内容一致」或「远端更新」，而是明确标成读不出来。
  The import check no longer calls a truncated session log identical or ahead: it reports it as unreadable instead.
- 会话分区只能整边落地时（同一会话在两台机器都追加过），报告写明这次按哪一侧落地、另一侧的多少个会话共多少条消息没有进来，不再显示成「已同步，两边一致」。
  When a sessions section can only land one whole side (the same conversation was appended on both machines), the report now states which side landed and how many conversations and messages from the other side did not make it, instead of presenting the sync as complete and consistent.
- Windows 上 DSH 正在使用会话日志导致写入失败时，重试窗口从几十毫秒放宽到约 3.8 秒，失败时明确说「文件被占用，关掉后重试」，不再只抛 operation not permitted 并连带整笔导入回滚。
  When Windows holds a session log open and the write fails, retries now span about 3.8 seconds instead of tens of milliseconds, and the failure says the file is in use and to retry after closing it, instead of surfacing a bare operation-not-permitted and rolling the whole import back.
- 导入超大条目时改为先写临时文件再原子替换，中途失败不会留下写坏的目标文件。
  Very large imported entries are now written to a temporary file and moved into place, so a failure halfway never leaves a corrupted target file.
- 会话归位或改写成功但列表索引没刷新时，结果里会明确说明「重启 DSH 后才会更新」，不再一声不响。
  When a session moved or was rewritten successfully but its listing index could not be refreshed, the result now says a DSH restart is needed for it to show up, instead of staying silent.
- 恢复或同步后能看清「哪些项没生效」：插件安装、升级、卸载失败逐条列在结果里，每条带项名与原因，不再只留一句笼统的告警。（issue [#154](https://github.com/xiajiajun516/dsh-config-manager/issues/154)）
  After a restore or sync you can see exactly which items did not take effect: failed plugin installs, upgrades and removals are listed one by one with the item and its reason instead of a single generic warning. (issue [#154](https://github.com/xiajiajun516/dsh-config-manager/issues/154))
- 桌面端 2.0.24-next 的新安装布局上，插件安装、升级与卸载恢复可用：以前认不出这种启动方式，操作会停在「desktop 是桌面端独占管理的保留档案，普通 dsh CLI 拒绝操作它」。（issue [#153](https://github.com/xiajiajun516/dsh-config-manager/issues/153)）
  Plugin install, upgrade and uninstall work again on the newer desktop layout shipped with 2.0.24-next: that launch layout was not recognized, so the action stopped at "the desktop profile is managed exclusively by the Desktop application and the plain dsh CLI refuses to touch it". (issue [#153](https://github.com/xiajiajun516/dsh-config-manager/issues/153))
- 上一轮没落地完的分区不再被推回远端：上一轮已应用、但有插件项没生效的分区，这一轮推送会把它扣下；如果远端已经有这些分区的新版本，整轮推送直接停下并点名是哪些分区，不会覆盖别人刚推的那份。（issue [#155](https://github.com/xiajiajun516/dsh-config-manager/issues/155)）
  Sections left unlanded by the previous round are no longer pushed back: a section that was applied but still has plugin items that did not take effect is held out of the next push, and when the remote already carries a newer version of those sections the whole push stops and names them instead of overwriting what someone else just pushed. (issue [#155](https://github.com/xiajiajun516/dsh-config-manager/issues/155))
- 某个分区这一轮读不出来、或上一轮还没真正落地时，推送不再把它从远端删掉：新快照里沿用远端最新那份副本，本机基线不动，等修好权限或磁盘后下一轮照常推过去。把同步范围收窄成只推选中的分区时，会明确报出「远端最新快照将不再包含这些分区」，并说明历史快照仍然保留。
  When a section cannot be read this round, or did not actually land last round, pushing no longer drops it from the remote: the new snapshot keeps the copy from the latest remote snapshot and the local baseline stays where it was, so the next run pushes it as usual once the permission or disk problem is fixed. Narrowing the sync scope to just the selected sections now says outright that the latest remote snapshot will no longer contain those sections, and that historical snapshots still keep them.
- 覆盖面体检不再因为「这台机器上的文件太多」直接报错：条目再多也能正常打开报告，界面照旧只显示一页并如实标出总条数与剩余条数。
  The coverage check no longer fails just because this machine has a lot of files: any number of entries now opens the report normally, still paginated, with the true total and how many are left.
- 打开「历史对话」与「附件」分区不再要等近十秒：文件体积改为有界并发统计，附件引用面在启动后后台预热一次，首次打开由 8.7 秒降到 0.7 秒左右，之后即时。
  Opening the Sessions and Attachments sections no longer takes the better part of ten seconds: file sizes are now measured with bounded concurrency and the attachment reference index is warmed once in the background after startup, taking the first open from 8.7s to about 0.7s and later opens down to instant.
- 打开「附加文件」的选择器不再干等几秒：整棵目录的枚举与体积统计改为并行，重复打开时直接复用刚刚算过的结果。
  Opening the extras picker no longer stalls for seconds: directory enumeration and size accounting now run in parallel, and reopening reuses the result computed moments ago.
- 导出完成后，报告顶部的「已包含 / 未包含 / 不含密钥 / 已脱敏」标签不再贴着面板左边框，与下方正文左缘对齐。
  After an export finishes, the "included / excluded / no secrets / redacted" badges at the top of the report no longer stick to the panel's left border — they line up with the body text below.
- 导入时如果某个本机文件读不出来（被占用或没权限），不再把它当成「本机没有」直接覆盖，而是明确报出错误码并跳过写入。
  When a local file cannot be read during an import (locked or permission denied), it is no longer treated as missing and overwritten: the item is reported with its error code and nothing is written.
- 导出超时后不再在临时目录留下含明文的备份文件：清理会等后台任务真正结束再进行，最多等 2 秒。
  A timed-out export no longer leaves a plaintext backup behind in the temp directory: cleanup waits for the background job to finish (up to 2 seconds) before deleting it.
- 导入大备份时点「下一步」不再像卡死：这一步现在显示「正在生成导入计划」并锁住按钮、提示大备份可能要几分钟，重复点击也不会再并发发出多份请求。
  Large backups no longer look frozen after clicking "Next": the step now shows "Building the import plan" with the button locked, warns that a big backup can take minutes, and repeated clicks no longer fire duplicate requests.
- 导入流程里「操作失败」的提示不再跟着你一路走到确认页：换阶段就清掉，只保留当下这一步真实的失败；刷新页面后接着点「确认导入」也不会再被拦下说「尚未完成分析」。
  An "operation failed" message from an earlier import step no longer follows you all the way to the confirm page — advancing a step clears it, so only a real failure of the current step shows; clicking "Confirm import" after refreshing the page is no longer rejected with "analysis not finished".
- 换一份备份重新导入时，界面不再先摆着上一份备份的分区与条目：选好新文件就清空旧结果，上一份的分析与计划不会残留到新流程里。
  Picking a different backup no longer leaves the previous backup's sections and items on screen: choosing a new file clears the old result, so the previous analysis and plan do not leak into the new run.
- 迁移前咨询不再把本插件自己导出的大备份误判成「阻止执行」：以前会给出「manifest 缺失」「ZIP 路径越界」这类假理由，把一份完好的备份说成损坏。
  The pre-migration consult no longer blocks a large backup this plugin exported itself: it used to report a perfectly good backup as damaged, citing misleading reasons such as "manifest missing" or "path escapes the ZIP".
- 导入检查遇到包里末尾帧被截断的会话日志时，会明确告诉你是哪些会话单元、共几个文件受了影响，以及有多少条日志因超限或帧头读不出而没能检查；不再默认这些日志是完整的就照着比对。
  The import check now names the conversations whose session logs end with an unfinished frame, how many files are affected, and how many logs could not be checked because they were over the size limit or had an unreadable frame header — it no longer assumes such logs are complete and compares them as if they were.
- 读回快照时，「清单说有内容、盘上却读成空」现在直接报错并点出是哪个分区：目录被删空、只剩占位文件、读目录被系统拒绝，都不再被当成「这个分区本来就没有内容」而静默跳过。
  Reading a snapshot now fails loudly and names the section when the manifest declares content but the disk reads empty: a cleared directory, a directory holding only the placeholder file, or a denied directory read is no longer treated as "this section has nothing" and skipped in silence.
- 快照里出现符号链接时拒绝读取并说明是哪一层（快照根、分区根，或中间目录被换成链接），避免把快照之外的文件当成同步内容读进来。
  Snapshots containing symbolic links are now refused with the layer named (snapshot root, section root, or an intermediate directory swapped for a link), so files outside the snapshot can no longer be read in as sync content.

## [0.12.0] - 2026-11-21

> **导出和导入都按「一条对话」来看它用到的附件，选择树能整组勾选**：备份只带走对话真正用过的图片与文件（本机 233 MB 里约 30% 是从未被引用的孤儿），附件挂在用到它的那条对话下并显示真实文件名，子代理会话与附件各归一组、能整组勾也能单条取消，勾子行会连带勾上父对话；导入侧同样按对话还原归属，并且在动手前就说清会覆盖掉本机多少条新消息。
>
> **Theme**: export and import now organize attachments by the conversation that used them, with checkable groups — backups carry only the images and files your conversations actually referenced (about 30% of this machine's 233 MB was never used), each listed under its conversation by real file name, with subagent sessions and attachments in separate collapsible groups that can be checked or cleared as a whole and a checked child row checking its parent conversation; the import side reconstructs the same grouping and states up front how many newer local messages will be replaced.

### 🆕 新增 · Added

- **备份只带对话真正用过的附件，选择树里按对话分组并显示文件名**：导出时只收被选中对话引用过的图片与文件对象（不再整库照搬，本机 233 MB 里约 30% 是从未被引用的孤儿）；选择树里附件挂在用到它的那条对话下面，并显示附件的真实文件名（例如 P-01-after.png），不再是一排 image/png 与哈希；勾对话就随包带上它的附件，单张仍能单独取消，同一附件被多条对话用过时只要有一处取消就不再带走，没有任何对话引用的孤儿一律不进包；导入体检会列出「包内被引用但没随包」的附件数，避免恢复完才发现对话里的图全没了。首次展开要扫一遍会话日志（本机约 7 秒），扫过之后缓存在本机，后续打开瞬时。
  **Backups carry only the attachments your conversations actually used, grouped under the conversation that used them and shown by real file name**: the export collects just the images and files referenced by the selected conversations instead of copying the whole store (roughly 30% of this machine's 233 MB is never-referenced leftovers), lists each attachment under its conversation with the original file name (P-01-after.png rather than image/png and a hash), takes the attachments along when you check a conversation, still lets you drop a single file, drops a shared attachment as soon as any one of its conversations is unchecked, and never includes orphans; the import check reports how many referenced attachments did not travel with the bundle. The first expansion scans the session logs (about 7 seconds here) and caches the result locally.
- **对话行改成可展开：子代理会话与附件各归一组**：以前父对话下面把子代理和附件平铺混在一起，看不出层次；现在每条对话行前有展开/收起控件（默认收起），展开后先看到「子代理会话」组、再看到「附件」组，两组标题都缩进在对话行之下、看得出是从属于这条对话，两组各自还能展开与收起；搜索时自动展开到命中的那一行，不会出现「搜到了却看不见」。两组标题前各有一个勾选框：勾一下等于勾上该组全部条目，只勾了一部分时显示横线；在组里勾任何一条子行都会连带把父对话勾上（从附件组挑一张图，它所属的对话也一起带走），取消子行则不会反向取消父对话。
  **Each conversation row now expands into two labelled groups — subagent sessions and attachments**: previously subagents and attachments were flattened together under the parent conversation with no visible hierarchy; every conversation row now has an expand/collapse control (collapsed by default) that reveals a "subagent sessions" group and an "attachments" group, both indented one level under the conversation so the hierarchy is visible at a glance, each collapsible on its own, and searching auto-expands down to the matching row. Each group header carries its own checkbox that picks or clears everything in that group, showing a dash when only some are picked; checking any child row also checks the parent conversation — picking one image from the attachments group brings its conversation along — while unchecking a child never unchecks the parent.
- **导入页的选择器和导出页一样按对话看附件**：恢复备份时附件也挂在用到它的那条对话下面，显示真实文件名，可整组勾选、也能单独取消；勾对话就会把它的附件一起带进来，「全选」同样不会再漏；没有任何对话认领的附件会单独列在「附件」分区里（以前它们默认会被导入却看不见，也就取消不掉）。同步功能当时不带附件（附件与这台机器上聊过什么绑定），跨机恢复后导入体检会如实报出缺了多少张 —— 这条限制自 0.13.0 起已被「同步带上被引用的附件」推翻。
  **The import picker now groups attachments by conversation, just like the export picker**: when restoring a backup, each attachment is listed under the conversation that used it with its real file name, can be picked or cleared as a whole group, and arrives together with its conversation (select-all no longer drops them); attachments no conversation claims are listed on their own so they are neither invisible nor impossible to cancel. Sync deliberately left attachments out at the time (they are tied to what you talked about on this machine), so a cross-machine restore reports how many are missing — that limit was superseded in 0.13.0, when sync started carrying the referenced attachments.
- **导入前逐条比对同名对话，先说清「会覆盖掉本机多少条新消息」**：体检把包内每条对话与本机同名对话逐事件比一遍，给出「一致 / 包内更新 / 本机更新 / 已分叉 / 本机没有 / 读不出」六态与各自的条数；会覆盖或分叉的会明确报出「几条对话、几条消息会被替换」，确认页也照此显示，并说明导入是以备份包为准的恢复而非追加合并。
  **Same-named conversations are now compared item by item before import, so you know how many newer local messages will be replaced**: the check compares every bundled conversation against its local counterpart event by event and reports identical / newer-in-bundle / newer-here / diverged / not-on-this-machine / unreadable with counts; anything that would be overwritten is called out with the number of conversations and messages, and the confirmation step repeats it while stating that import restores from the bundle rather than appending.
- **归档、置顶与工作区显示顺序随备份一起恢复**：导出带上哪些对话在归档、哪些被置顶（保持「最近置顶在前」的顺序）、工作区按什么顺序排列，导入后按原样还原（同一对话既归档又置顶时以归档为准；宿主版本不支持对应能力时只告警，不影响其余导入）。
  **Archived and pinned conversations plus workspace ordering now survive a backup**: the archive set, the pin set (keeping most-recently-pinned-first order) and the workspace display order are exported and restored on import; a conversation that is both archived and pinned stays archived, and a host build without the primitive only produces a warning rather than a failed import.
- **导入时可以填「导入到 <目录>」，工作区自动落到该目录下的重名子目录**：填一个根目录即可把那台机器上的工程整体搬到你选的位置（同名自动加 -2 / -3，非法字符按目标系统清洗）；手填的逐条映射优先于自动推导，无需改动既有映射流程。
  **The import wizard accepts a target directory and derives each workspace path automatically**: point it at a root folder and every bundled workspace lands in a subfolder named after it (duplicates get -2 / -3, illegal characters are cleaned for the target OS); explicit per-workspace mappings still win over the derived ones.

## [0.11.0] - 2026-11-21

> **保留策略多了「近期全保留」这一档，Windows 上也不再因为运行状态文件写不进去而整个退出**：每天备份的人现在可以「近 N 天全留，更早的再按最近 / 每月 / 每年稀释」，不用再在「丢掉近期历史」和「囤一堆旧副本」之间二选一；记录「这个档案正在运行」的心跳文件被杀软或索引器短暂占用时只重试并记日志，不再把整个应用一起带走。
>
> **Theme**: retention gained a "keep everything from the last N days" tier, so daily backups no longer force a choice between losing recent history and hoarding old copies — and on Windows a briefly locked running-state file is retried and logged instead of taking the whole app down.

### 🆕 新增 · Added

- **保留策略新增「近期全保留」年龄档**：可以设「近 N 天内的快照与备份全留，再对更早的按最近 / 每月 / 每年几层稀释」，适合每天备份但只想长期留少量旧点的场景；设 0 即关闭，行为与之前完全一致。（issue #142）
  **Added a "keep recent days" age tier to the retention policy**: you can now keep every snapshot and backup from the last N days and thin only the older ones with the last / monthly / yearly tiers, so daily backups no longer force a choice between losing recent history and hoarding old copies; 0 disables it and behaves exactly as before. (issue #142)

### 🔧 变更 · Changed

- **增强自动同步的可观测性、边界明示与局部改动监听**：首页健康状态条、同步页通道卡片与同步历史现已直接透出自动同步失败与待裁决冲突入口并展示告警与降级明细，开启实时同步时的倒计时改为与实际轮询周期一致；加密选项与分区设置页明确提示加密快照和仅手动同步的分区不会参与后台自动同步，界面默认策略与后台「保留冲突待确认」保持一致，且本地改动监听现已覆盖到工具连接器存储且在监听器异常退化后能有限重试重挂。
  **Improved auto-sync visibility, explicit boundary notices, and file-watch coverage**: the Home health strip, channel cards, and sync history now surface direct actions for failed runs and pending conflicts along with run warnings and forced-review badges, while aligning the live countdown with the active poll interval; encryption and section settings clearly explain that encrypted snapshots and manual-only sections are excluded from background auto sync; UI defaults now match the ask-on-conflict policy; and local file watching covers MCP connector storage and reattaches with bounded backoff after errors.

### 🐛 修复 · Fixed

- **修复远程同步页加载时通道区域闪跳的问题**：通道卡片与「添加通道」入口在数据返回前先以同等高度、同等结构的占位块顶上，加载完成后原地换装，页面不再上下跳动。
  **Fixed the layout jump when the remote sync page loads**: channel cards and the "add channel" entry are now held by same-size placeholders until data arrives, so content swaps in place instead of shoving the page around.
- **修复 Windows 上运行状态文件被占用时整个应用意外退出的问题**：记录「这个档案正在运行」的心跳文件在杀毒软件或索引器短暂占用时改为有限次重试，仍失败就只记日志、下一次心跳再试，不再把整个应用一起带走；上次异常退出留下的半成品临时文件也会自动清掉。（issue #149）
  **Fixed an unexpected app shutdown when the running-state file could not be rewritten on Windows**: the heartbeat file behind "this profile is running" is now retried a few times when antivirus or an indexer briefly holds it, and a write that still fails is logged and retried on the next heartbeat instead of taking the whole app down; half-written temp files left by a previous crash are cleaned up automatically. (issue #149)
- **修复后台自动同步断网误锁插件与重启后漏同步的问题**：可重试的网络断开、超时、服务端异常与认证失败不再把插件全局锁死成只读保护状态（半回滚与无法定性的错误仍严格阻断写入）；启动同步判定改为追踪上一次真实成功同步而非最近一次无变化空检查，同时放开启动轮在冲突策略保护下推送离线期间的本地改动，并防止后续无变化检查掩盖失败状态、计数或历史诊断文案。
  **Fixed false read-only lockouts and missed startup syncs in background auto sync**: retryable network, timeout, server, and authentication failures no longer lock the whole plugin in durable read-only safe mode (while incomplete rollbacks and unproved errors still block writes); startup sync throttling now uses the last genuine sync timestamp instead of empty check runs and pushes offline local edits under conflict protection; and subsequent no-op polls no longer mask prior failure status, counts, or overview warnings.
- **修复自动同步扣下冲突无入口、阻塞无冲突推送与重复开销的问题**：纯下行或启动轮因风险分级或细粒度冲突扣下的分区不再静默记为成功且统一进入待裁决并保留远端内容指纹；个别分区仍在等待冲突裁决时，未冲突本地改动仍可继续上行推送，且后台轮询不会反复整包重下同一份已知冲突快照；同一轮后台同步复用未修改分区的本地导出结果，连续失败按指数退避节流后台重试（上限 1 小时），短暂环境锁冲突挂起的本地改动也会自动排队补推。
  **Fixed lost conflict review state, blocked clean pushes, and redundant round work in auto sync**: sections held back during pull or startup runs due to risk tier or leaf conflicts now enter pending conflict review with non-success status and preserved remote hashes; non-conflicting local edits can push while other sections remain held for review and identical pending remote snapshots are no longer re-downloaded every poll; unchanged local exports are reused within a single sync round; consecutive failures apply capped exponential backoff up to one hour; and local edits deferred by a busy environment lock retry automatically.

## [0.10.0] - 2026-11-15

> **整个插件换过界面之后，救急台和迁移流程也补齐了**：离线救急台（`dcm web`）重排信息架构、换新色板并给出操作反馈，保留策略有了自己的位置；从别的 agent 迁移失败时能一键拿到转换提示词，命令面板（`⌘K`）直达回滚台账，长清单按批展开。同步这边，插件按名字逐条合并、还在等裁决的分区不再悄悄上行，导入插件配置也不再让插件自己的设置页报「配置已被覆盖」。
>
> **Theme**: after the interface overhaul, the rescue console and migration flows caught up — a restructured `dcm web` with a new palette and real feedback, retention in its own section, one-click prompt copy for foreign-import failures, direct rollback-ledger navigation from ⌘K, and incremental long lists. On the sync side, plugins merge entry by entry, sections awaiting decisions are never pushed silently, and an imported plugin config no longer makes its own settings page report an override.

### 🔧 变更 · Changed

- **离线救急台（`dcm web`）重排信息结构、更换高对比度色板并补齐操作反馈**：页头导航按使用处境收成「状态 / 救援动作 / 检查」三组；首页首屏只集中回答「DSH 现在能不能起」并给出按当前症状排序的最多 3 个建议动作（附触发条件说明），其余全量入口、快照与备份清单及能力边界退入第二屏可折叠区；全站换用 Indigo + 三阶灰低噪色板与 `8px`/`6px` 圆角（大幅减少纯分隔边框、同屏仅留一个主色动作，适配 390px 窄屏与系统减少动效设置），写入页展示「预览 → 确认 → 结果」三段进度并在提交、复制命令与路径时给出即时反馈，禁用脚本时仍保持完整可提交表单。
  **Restructured the offline rescue console (`dcm web`) with a new high-contrast palette and interaction feedback**: top navigation is now grouped into three situational buckets (Status / Rescue / Inspect); the Home first screen focuses on whether DSH can start plus up to three symptom-ranked action cards with when-to-use guidance while folding the full directory, artifacts, paths, and capability boundary into the second screen; adopted a new stepped surface palette with `8px`/`6px` radii, minimal separating borders, single-primary-action hierarchy, 390px responsive layout, reduced-motion support, three-stage write progress indicators, submit spinners, and copy feedback while preserving pure-HTML fallback when JavaScript is disabled.
- **保留策略不再被读成「定时备份」的一部分**：它在首页备份卡里独立成段，标题直接写明同时管快照与定时备份；同步页的自动同步说明里也能看到远端快照按同一份策略裁剪、入口在首页；产物库「导出」按钮上那条与导出无关的「自动保留最近 10 个」已摘掉。（issue #143）
  **Retention policy no longer reads as part of scheduled backups**: it is now its own section on the Home backup card, its title states that it covers both snapshots and scheduled backups, the Auto Sync description points to it, and the library Export button no longer carries an unrelated "keeps the latest 10" note. (issue #143)
- **优化外部迁移排障、回滚直达、内容分页与恢复/映射交互**：从其它 agent 导入时，存在未迁移项或失败时支持一键复制转换提示词并在产包预览展示构建阶段的跳过原因；命令面板（`⌘K`）打开回滚台账现在直接展开台账弹窗；导出与导入内容选择器超过 1000 条后按每批 1000 条渐进展开，避免一次性渲染大量节点；磁盘清理与回滚操作状态在切换页签期间持续保留并在底部状态栏可见；快照恢复报告展示恢复前安全备份目录；存在系统建议路径且尚未填写时，支持一键「填入建议路径」。
  **Improved foreign-import troubleshooting, direct rollback ledger navigation, unit pagination, and restore/mapping ergonomics**: importing from another agent now offers a one-click prompt copy action for skipped items or failures and shows package build-time skip reasons; triggering the rollback ledger from the command palette (`⌘K`) opens the ledger dialog directly; large content pickers reveal additional entries incrementally (1,000 per batch) instead of rendering everything at once; disk cleanup and rollback write operations stay visible in the status bar across tab switches; snapshot restore reports now display the pre-restore safety backup directory; and path mapping offers a one-click button to fill available suggested paths.

### 🐛 修复 · Fixed

- **导入插件配置后，插件自己的设置页不再报「配置已被覆盖」**：某个插件条目本来就由插件包自带的配置提供时，导入现在只写一条覆盖设置，不再多插一份同名条目（否则在该插件的设置页保存会一直失败）；导入清单里这类条目显示为「覆盖已存在条目」并写明是哪一层提供的，写入时若仍遇到同 id 重复也会自动降级成覆盖行并给出提示。（issue #144）
  **Imported plugin configs no longer make the plugin's own settings page report "overridden"**: when an entry is already provided by the config bundled with a plugin, the import now writes a single override instead of a second entry with the same id (which made saving that plugin's settings fail), the import list labels such items as "override the existing entry" and names the layer that provides it, and any duplicate detected at write time is downgraded to an override with a notice. (issue #144)
- **插件同步不再「有改动就整段冲突」**：默认配置下，本机新装了插件、远端删掉了另一个，两边现在按插件名逐条合并（patch 行按文件+行号、本地打包按包名、patch 文件按路径），不会再因为「插件列表这一整块两侧都动过」被判成冲突；被脱敏备份剥空的密钥字段也不再让同一条 patch 行看起来两边都改过；本机停用的插件不会因为远端升了版本就被改回启用；「跟随远端删除」开关只决定删不删，关着时照常合并、本机插件一个不丢，删除项则在报告里逐条提示。（issue #145）
  **Plugin sync no longer conflicts as one block whenever both sides change**: with default settings, installing a plugin locally while the remote deletes another now merges entry by entry (plugins by name, patch lines by file + line id, local tarballs by package name, patch files by path) instead of treating the whole plugins section as one conflicting array; secret fields stripped by a redacted backup no longer make the same patch line look modified on both sides; a plugin you disabled locally stays disabled when the remote bumps its version; and the follow-remote-deletions switch now only decides whether to delete — while it is off, merging still happens, no local plugin is dropped, and any deletion candidate is reported item by item. (issue #145)
- **还在等冲突裁决的分区不再被推上远端**：自动同步、同步页的立即推送、推送预览与 agent 的推送工具都会扣下等待裁决的分区（含此前几轮遗留的），只上传真正能安全同步的部分，基线也只记已推送的分区；「本机优先」与显式强制推送照旧整段覆盖。若一个分区都没上行，自动同步台账显示「成功但跳过」并写明原因是「仍在等裁决」，同步页写「未推送任何分区」，都不会再显示成「推送完成」；被扣下的分区逐条列出，绝不静默少推。选了「本机优先」时，此前一直挂着的待裁决分区也会被一并覆盖掉，并在台账里点名覆盖了哪些分区，不再出现「设置了本机优先却什么都不发生」。（issue #146）
  **Sections still awaiting conflict resolution are no longer pushed**: auto-sync, the Sync page's push-now action, push preview, and the agent push tool all hold back sections awaiting resolution (including ones left over from earlier runs), uploading only what can be safely synced and recording just those in the baseline; "local wins" and an explicit force push still overwrite wholesale. When nothing gets uploaded, the auto-sync ledger reports "succeeded but skipped" with the reason "still awaiting resolution" and the Sync page says "nothing pushed" instead of "push completed", with every held-back section listed — never a silent partial push. (issue #146)
- **命令行的 `--json` 输出、跨命令参数与非交互安全护栏更可靠**：`sessions repair` 启用 `--json` 时标准输出只保留合法 JSON（包括 `--fix --json` 与非会话目录跳过提示，人类提示均改走标准错误）；各子命令与帮助页统一 `--data-dir` 与 `--data-root` 支持，子命令参数错误直接给出对应 `--help` 下一步提示；无终端交互环境下运行 `reinstall`（未加 `--yes`）时不再挂起等待输入，而是直接提示预览或确认后拒绝退出，`--dry-run` 仍可零等待预览计划。
  **Cleaner CLI `--json` output, flag parity, and non-TTY safety**: `sessions repair --json` now keeps stdout strictly valid JSON (routing human notices and skip logs to stderr even with `--fix`); `--data-dir` and `--data-root` options and help text stay consistent across commands while invalid subcommand flags point directly to `dcm <command> --help`; `reinstall` now refuses cleanly without hanging in non-interactive shells unless `--yes` is passed while keeping `--dry-run` non-blocking.

- 产物库「远端快照」页签与同步确认弹窗的迁移前咨询现已完整支持 S3 与 GitHub Gist 通道；同步页初始化时自动同步状态现已覆盖全部四个通道。
  The Library's "Remote Snapshots" tab and pre-migration consultation in the sync confirmation dialog now fully support S3 and GitHub Gist channels, and initial auto-sync status loading on the Sync page now covers all four channels.
- 首页健康状态条在存在待处理恢复事项时点击可直达「环境 → 维护与诊断」子视图；备份差异查看、同步确认与日志、导入后续步骤及市场筛选中的分区名称均已显示为本地化可读名称；快照删除确认弹窗中的时间戳已格式化为本地可读时间。
  Clicking the Home health strip when recovery items are pending now navigates directly to the "Environment → Maintenance & Diagnostics" view; section names across backup inspection, sync confirmation and logs, post-import next steps, and marketplace filters are now localized; and timestamps in the snapshot deletion confirmation dialog are now formatted as readable local time.
- 统一各页面的加载失败错误横幅、弹窗底部固定操作栏、表单原语（开关/下拉/复选框）、子视图分段切换器及空状态占位样式。
  Unified load-failure error banners, fixed modal footers, form primitives (switches, selects, checkboxes), sub-view segmented controls, and empty-state placeholders across all pages.

## [0.9.0] - 2026-11-14

> **整个插件换了一套界面，同步也学会按内容判断**：首页、产物库、同步、环境、恢复与各个弹窗统一到同一套卡片、分隔线与按钮层级；推送前先比内容，没变就不再新建快照，git 通道还多出一份 `latest/` 副本；备份里被脱敏清空的插件字段不再盖掉本机明文。手机端也第一次能用了（dsh-Go 原生插件）。
>
> **Theme**: a fresh interface across the whole plugin, and sync now decides by content — no snapshot when nothing changed, a `latest/` copy for git channels, and redacted backup fields no longer overwrite local plaintext. The config manager also lands on phones as a dsh-Go native plugin.

### 🆕 新增 · Added

- **写回补丁前先检查配置项的键名**：键名会被主程序读成数字、布尔或空（`007`、`True`、`~` 这类），或者干脆是空键名（会让主程序整份配置读不出来）时，这一项不再被写入，导入结果直接告诉你哪个键、改成加引号的写法；同一批里其它项照常导入，不会因为一个坏键全部回滚。（issue #137）
  **Patch write-back now checks config key names before writing**: when a key would be read by the host as a number, a boolean or null (`007`, `True` or `~`, for instance), or when it is an empty key that makes the host fail to parse the whole file, that item is skipped instead of written and the import result names the key and the quoted form to use; the other items in the same import still apply, so one bad key never rolls everything back. (issue #137)

- **手机端也能用配置管家（dsh-Go 原生插件）**：在 dsh-Go 1.0.16 及以上的「全部功能 → 配置管家」里就能看版本与同步健康、把备份导出到手机的 DSH-Go 下载目录、导入 ZIP（先试运行，冲突逐项裁决）、拉取并应用同步差异、预览并执行恢复，不必再打开网页版；加密备份、缺凭据的项和远程主机模式会明确让你到电脑端处理。
  **Config Manager now lives in the dsh-Go app (native plugin)**: on dsh-Go 1.0.16 and newer, "All features → Config Manager" shows version and sync health, exports a backup into the phone's DSH-Go download folder, imports a ZIP (dry run first, conflicts decided item by item), pulls and applies sync differences, and previews then runs a restore without opening the web UI; encrypted backups, items missing credentials and remote-host mode tell you to finish those on the desktop.

- **远端仓库里多了一份「最新配置」目录**：用 git 通道推送后，仓库根（或你配置的子目录）下会多出 `latest/`，里面永远是最新那份明文快照的内容，方便你自己或别的工具直接读，不必先翻快照列表；它与快照在**同一次提交**里写入，不会出现「快照已更新、`latest/` 还是旧的」的中间状态。它只是副本：删掉不影响任何功能，下次推送会补回来；加密快照不生成它（会给出明确提示），远端保留策略也不因它多留快照。（issue #141）
  **The remote repo now carries a "latest config" folder**: after a git-channel push, the repo root (or your configured subdirectory) gains `latest/`, always holding the newest plaintext snapshot's content so you or another tool can read it directly without listing snapshots; it is written in the **same commit** as the snapshot, so there is never a moment where the snapshot is newer than `latest/`. It is only a copy — deleting it breaks nothing and the next push restores it; encrypted snapshots do not produce it (you get an explicit notice), and remote retention still counts snapshots only. (issue #141)

### 🔧 变更 · Changed

- **磁盘占用的清理区重新排过**：清理哪块、要不要连带回收过期备份、可立即释放多少这三行现在是统一行距的一组，两处容量数字各自紧挨着它对应的那句话，右侧只留一颗「立即清理」按钮（以前勾选框贴着上一行标题、两个容量数字一个靠文字一个顶到最右边）。
  **The cleanup area in disk usage is rearranged**: what gets cleaned, whether to reclaim expired backups as well, and how much can be freed right now sit as one group with an even rhythm, each size badge sits next to the line it belongs to, and the right edge carries a single "Clean now" button.
- **说明文字改成悬停才出现，界面上不再有灰点图标**：原来每个 ⓘ 里的那句话（机制怎么工作、边界与限制、凭据写到哪儿、输入规则）现在挂在该标题、标签或按钮上，鼠标悬停即读；页面上一个说明图标都不剩，界面回到「标签 + 控件」。真正必须当场看到的东西（校验错误、危险操作后果、状态、空态、禁用原因）仍然常驻；同步设置页的段名与每一行标签也都带上了说明，悬停即读。
  **Explanations now appear on hover, and the grey ⓘ icons are gone**: every sentence that used to hide behind an ⓘ (how it works, limits, where credentials go, input rules) is attached to its title, label or button, so hovering reads it; the page keeps only labels and controls. Anything you must see on the spot — validation errors, dangerous-action consequences, status, empty states, disabled reasons — stays visible; the group headings and every row label in the sync settings dialog carry their explanation too.

- **内容没变就不再新建同步快照**：推送前先比内容，和远端最新一份完全一致时不写远端、不建目录、也不产生提交，结果直接说「内容未变化，已跳过」并沿用那份快照；确实想留一份新快照时，在推送确认里勾「内容未变化也新建快照」。拉取方向同样按内容判断——远端换了 id 但内容一致，不再被当成有新东西。（issue #140）
  **No new sync snapshot when nothing changed**: a push compares content first and, when it matches the latest remote snapshot exactly, writes nothing, creates no folder and no commit, reports "No content changes — skipped" and reuses that snapshot; tick "create a new snapshot even when content is unchanged" in the push confirmation when you do want a fresh copy. Pulling uses the same content check, so a snapshot re-created with identical content no longer looks like remote news. (issue #140)

- **界面统一到新设计语言**：首页、产物库、同步、环境、恢复与各个弹窗改用同一套卡片、分隔线与按钮层级——关键动作更显眼，次要动作降为幽灵按钮，长列表在不撑长整页的前提下内滚。
  **Unified visual language**: Home, Library, Sync, Environment, Recovery and every dialog now share one card, divider and button hierarchy — primary actions stand out, secondary ones step back, and long lists scroll inside their own box.
- **同步**：通道卡直接以通道名作标题，页面只留已经配置好的通道；其余通道收进末尾那张「添加通道」卡，点开在弹窗里挑通道、再进配置。同步记录可就地刷新，推送结果按分区显示条数；「新建私有仓库」从下拉选项提为独立按钮。
  **Sync**: channel cards are titled by channel name and only configured channels keep one; the rest wait behind an "Add channel" card at the end, which opens a dialog to pick a channel and configure it. The history list refreshes in place, push results show per-section counts, and "create a private repository" is now its own button.
- **同步设置收进一个弹窗**：「同步分区」「自动同步」「加密与密钥导出」「解密密码」现在都在「设置」弹窗里，分「同步内容」「设置」两个页签（第二页最初叫「自动同步与密码」，已按用户要求改名）；通道卡上只留一行摘要——选了多少分区、加密开没开，按「同步」之前一眼能看见。自动同步的开关与策略项搬进弹窗后，通道卡回到「摘要 + 两个方向按钮 + 快照行」三段。设置项改成「标签在左、控件在右」的行式布局，同页的输入框与下拉统一 240 宽、右边界对齐；原先挂在「插件」分区勾选下的「跟随远端删除插件」也搬进这一页（它是一条件随策略，不是分区内容）。加密设置标题里的「（安全选项）」括注一并去掉。这两页上的 ⓘ 说明图标全部移除——每行的标签就是控件名；说明文字后来改成悬停标题（见上一条）。「加密备份」原来挤在「加密与密钥导出」段头右侧，一段名与一控件名同处一行读起来像两件事，现在它单独占一行，和下面两个密码框、导出密钥完全对齐。
  **Sync settings moved into one dialog**: sections, auto sync, encryption & secret export, and the decryption password now live behind a "Settings" button, split into two tabs — "Content" and "Settings"; the channel card keeps a single summary line (how many sections are ticked, whether the snapshot is encrypted) so you can see both before syncing. With the auto-sync switch and policies moved into the dialog, the channel card is back to summary + two direction buttons + the snapshot row. Settings are now label-left / control-right rows with every input and select 240 wide so their right edges line up, and "Delete plugins to follow the remote" moved here as well — it is a follow-up policy, not section content. The "(Security Options)" suffix is gone from the encryption heading, and every ⓘ on both tabs is removed — each row's label is the control's name, so the explanations live in `DESIGN.md` and the code instead of behind an icon (a later round put them on hover). "Encrypt backups" used to sit in the group heading of "Encryption & secret export", a section name and a control name on one line; it now has a row of its own, aligned with the two password fields and the secret-export row below it.
- **设置型勾选框换成弹性开关**：「自动同步」「本地改动即时同步」「启用定时备份」「加密备份」「导出密钥」这五个「开/关某个功能」的地方，现在是拨动式开关——圆点带轻微过冲地滑到另一端，行进中不变形（不再有「拉长成胶囊」那类中间帧）；键盘能聚焦、空格切换，关掉系统动效时退化为瞬时切换。列表多选、执行前的选项与危险确认仍是勾选框：那些勾是「这次要做的事」，不是「这台机器的状态」。
  **Feature toggles became springy switches**: the five on/off settings — auto sync, sync-on-change, scheduled backup, encrypted backups, secret export — are now switches whose knob slides across with a slight overshoot and never deforms mid-travel; they stay keyboard-operable (Tab + Space) and fall back to an instant flip when the system reduces motion. Multi-select lists, pre-run options and destructive confirmations keep checkboxes: those ticks mean "do it this run", not "this machine's state".
- **导入**：选文件改成拖放区；冲突项的批量操作收进一处；外部导入的分区名按界面语言显示，明细行与兼容性提示可悬停看全文。
  **Import**: file selection is a drop zone, conflict bulk actions sit together, foreign-import section names follow the UI language, and full detail (including the compatibility note) now reads on hover.
- **市场**：页签与筛选条重排，条目分「名称 / 说明 / 元信息」三段；我的配置列表限高内滚，星标、作者与时间仍在一行可见。
  **Market**: tabs and filters are reorganised, entries split into name / description / meta, and the my-configs list scrolls inside a fixed height with star, author and time still visible.
- **产物库**：快照对比、备份查看与恢复报告里的条目按「圆点 + 名称 + 说明」重排，迁移前咨询把每个维度的分数按好坏分色；删除远端快照时若它正是当前基线，会单独提示而不是塞进一句话里；拉取与下载显示进度条；内容选择器始终显示「已选 N / M」。
  **Library**: diff, inspect and restore-report entries are laid out as dot + name + description, the pre-migration consult colours each dimension score by how good it is, deleting a remote snapshot that is your current baseline gets its own notice instead of a clause in one sentence, pull and download show a progress bar, and the content picker always shows "N/M selected".
- **环境、恢复与备份**：磁盘占用改为每分区一行并给出合计；配置的复制与删除改成文字按钮；恢复页与活动面板的刷新、进度提到标题行；命令面板改成顶部浮层；备份保留策略改成三张数字卡。
  **Environment, Recovery, Backup**: disk usage is one line per section plus a total, copy/delete become text buttons, refresh and progress move to the section header, the command palette is a top overlay, and retention policies become three numeric cards.
- **「磁盘占用」卡里那块「遗留数据」整块去掉了**：它只是几个不再被读取的旧目录（例如迁移前的 checkpoints），既不进合计也不能一键清，单独占一块反而让卡片显得零碎；这些目录仍会如实出现在无遗留数据时的常规扫描里，体积与文件数不受影响。
  **The "Legacy data" block on the Disk usage card is gone**: it only listed a few directories the plugin no longer reads (pre-migration checkpoints, for instance), which counted toward no total and could not be cleaned from there, so the block made the card look fragmented for no decision value.
- **确认弹窗的按钮次序统一为「取消在左、确认在右」**：以前删除/停止这类二次确认弹窗把确认放在左边，而其他弹窗是「取消 … 主操作」，两套次序并存容易点错；现在全站一致，初始焦点仍然落在取消上（误触保护不变）。
  **Confirm dialogs now put Cancel on the left and the primary action on the right**: destructive confirmations used to reverse that order compared with every other dialog; the whole product is consistent now, and focus still starts on Cancel so a stray Enter never fires the destructive action.

- **「只读预览 · 零写入」直接写在标题后面**：恢复、回退、会话整理计划与外部导入预览这四处，「现在这一步不会改动磁盘、要确认才执行」不再藏进图标，标题后面一句话就说清。
  **"Read-only preview · zero writes" now sits right next to the heading**: on recovery, rewind, the session-layout plan and the foreign-import preview, one clause says that this step writes nothing until you confirm.
- **同步分区直接标出默认参与状态**：「可移植 · 默认同步」与「平台相关 / 设备相关 · 默认不同步」，勾选前就知道哪些分区要自己动手才会同步。
  **Sync sections now state their default**: "Portable · synced by default" versus "Platform-dependent / Device-specific · off by default", so you can see which sections need a manual tick before you start ticking.

### 🗑️ 移除 · Removed

- **同步通道配置弹窗去掉了「立即保存」按钮**：表单本来就是改完即存，按钮既改变不了结果也给不出新信息；现在关掉弹窗再进来，值还在，成功时标题行只闪过一枚「已保存」徽章。
  **The "Save now" button is gone from the sync channel dialog**: the form already saves as you type, so the button changed nothing and told you nothing new; reopen the dialog and your values are still there, with a short "Saved" badge in the header on success.
- **一批只复述控件名的说明去掉了（两轮）**：提示只留在「删了会让人做错决定」的地方——不可逆后果、凭据去向、后台静默行为、输入规则与看不出来的边界；后续又把交互自证（勾会话自动勾上它所属工作区）、同屏已有同义句子（默认导出分区、保留策略的生效范围、新建仓库必为私有、已保存密码留空即沿用）与纯背景（备注存在哪、构成卡怎么估）一并删掉。会话体检那张卡上重复的长说明也只剩弹窗里一处。
  **A batch of notes that merely restated a control's name is gone (two rounds)**: hints now cover only what would change a decision — irreversible consequences, where credentials go, silent background behaviour, input rules and invisible boundaries; a follow-up round also dropped what the UI proves by itself (checking a session checks its workspace), what another sentence on the same screen already says (the default export scope, which items the retention policy covers, that a new repository is always private, that a saved password is reused when the field is left empty) and pure background (where the note is stored, how the composition figures are estimated). The duplicated long note on the sessions card also survives only inside its dialog.
- **同步页不再有「在产物库查看远端快照」那一行**：远端快照本来就在产物库的来源页签里，多一条指路按钮只是给同步页加噪音。
  **The "view remote snapshots in Library" line is gone from Sync**: remote snapshots already live under the Library source tabs, so the pointer only added noise to the sync page.

### 🔐 安全 · Security

- **第三方插件区域里的凭据文件再也不进导出包**：以前插件把自己的 token、OAuth 凭据或 `.env` 放在自己的数据目录里（这在真机上很常见），导出「插件数据 / 插件资产」分区会把这些明文原样打进 ZIP；现在这类文件在导出与导入两侧都被剔除并拒绝，导出结果会告诉你剔除了几个、首个是哪个。
  **Credential files inside third-party plugin areas no longer ship in export packages**: plugins commonly keep tokens, OAuth credentials or `.env` files in their own data directories, and exporting the plugin-data / plugin-assets sections used to copy them into the ZIP verbatim; such files are now dropped on export and rejected on import, and the export result states how many were skipped and which one came first.
- **报错与结果文本里的凭据不再原样显示**：有几处错误提示与同步结果列表直接显示了主程序返回的原文，里面可能带路径、令牌或本地配置值；现在统一先脱敏再显示，同时修好了脱敏在跨行文本上把下一行一起吞掉的问题（脱敏后的 JSON 仍然是合法 JSON）。
  **Credential-bearing error and result text is no longer shown verbatim**: a few error banners and sync result lists rendered the host's raw message, which can carry paths, tokens or local config values; every one of them is now redacted first, and redaction no longer swallows the following line when the value spans lines (redacted JSON stays valid JSON).

### 🐛 修复 · Fixed

- **自动同步的「待裁决」终于能点进去处理，也不再每分钟记一条同样的记录**：远端有别的设备推过的新内容时，首页那条记录整行可点、直接进同步页的合并确认，同步设置里的自动同步一栏同时写明是哪几个分区在等你裁决、从什么时候开始等；同一种冲突连着出现只保留一条记录（以前是每 60 秒写一条，200 条历史被同一句话占满），真正推进成功或失败的轮次照旧逐条留痕。
  **"Needs decision" entries from auto sync are now actionable, and the same conflict is logged once**: when another device has pushed newer content, the home row is clickable and opens the merge confirmation on the sync page, while the auto-sync section says which sections are waiting and since when; a repeated identical conflict keeps a single entry (it used to add one every 60 seconds, filling the 200-entry history with the same sentence), and rounds that really push or fail are still logged one by one.
- **自动同步的后台轮询不再每轮重跑一次本机全部内容的打包**：只在远端真的有新内容时才重新检查本机改动，省掉每分钟一次的重复导出（本机源插件多时这一轮要跑几十秒，机器会明显发烫、变卡）；本机改动仍由「本地改动即时同步」与定时兜底负责。
  **Background auto-sync polling no longer re-exports all local content on every round**: local changes are re-checked only when the remote actually has something new, so the once-a-minute repeat export is gone (with several local source plugins one round took tens of seconds and kept the machine busy); local changes are still handled by sync-on-change and the interval fallback.
- **回滚预览里每行的文件图标重新对齐成一列**：带逐行勾选的那份清单（设置页回滚卡的回滚预览）以前每行的「+2 −2 / 行数未统计」会掉到勾选框下面、图标整列跟着右移，看着像清单排版坏了；现在勾选框、图标、路径、行数各占固定一列，图标逐行落在同一条竖线上，删除项没有勾选框也留出同样一格；清单四周补了内边距，文字与行数不再紧贴边框。
  **File icons in the rollback preview line up again**: in the version with per-file checkboxes (the preview opened from the rollback card in Settings) each row's "+2 −2" or "lines not counted" used to drop below the checkbox and push the icon one column right; the checkbox, icon, path and line counts now each keep a fixed column, so every icon sits on the same vertical line and deleted files reserve the same cell even though they cannot be ticked; the list also gained padding, so text and counts no longer sit hard against its border.
- **让 agent 触发的同步带上你勾选的 MCP 等可选分区**：以前让模型推送或拉取时，即使你在同步分区里勾了「MCP」，快照里也不会带上它，还会提示该分区不可移植、已跳过；现在与界面手动同步一致，勾选的可选分区照常进入快照，会话内容仍然永远不上行。（issue #138）
  **Agent-triggered sync now carries the optional sections you ticked, MCP included**: previously a push or pull requested by the model shipped without MCP even though you had ticked it in the sync sections, and reported the section as non-portable and skipped; it now matches manual sync from the UI, and session content still never goes up.
- **窄窗口下「更多 ▾」能正常展开**：页签放不下收进「更多」时，点开不再只剩一条缝——导航条过去会把弹层跟着一起裁掉，现在菜单完整浮在分段条下方，选中项与「我在这一页」的高亮都不变。
  **The "More" menu opens properly in a narrow window**: when tabs no longer fit and move under "More", opening it shows the whole menu below the strip instead of a sliver — the nav strip used to clip the layer along with itself; the checked item and the current-page highlight are unchanged.
- **断开同步通道会先等在途保存落定**：断开时若还有一次配置保存在路上，最多等 5 秒让它结束；等不到就提示稍后再点一次，而不是先弹「已断开」——旧保存不会再把你刚断开的地址写回，断开之后新保存的地址也不会再被悄悄删掉。
  **Disconnecting a sync channel now waits for an in-flight save**: if a settings save is still on the wire, disconnect waits up to 5 seconds for it; if it does not settle you are asked to try again rather than being told it is gone — an old save can no longer write the settings back, and a configuration saved after disconnecting is no longer silently deleted.
- **运行中心的取消确认框会在任务落定后自动关闭**：任务被宿主超时自动裁决、或已在别处结案时，框不再一直挂着挡住后续等待；确认过一个任务之后，其它正在等你的任务仍然会弹出来。
  **The runs-center cancel prompt closes itself once the run settles**: when the host auto-decides on timeout or the run finishes elsewhere, the prompt no longer lingers and blocks other pending runs; after confirming one run, other runs still waiting on you still prompt.
- **加载中的占位块现在和真实内容同尺寸**：首页的最近活动、环境页的「工作区 + 会话回滚」、产物库和迁移历史以前骨架只铺半页、或者比真卡高一大截，数据一到整页就重排；现在占位块直接复用真实卡片的容器，数据到货时位置和高度都不动，首页活动卡与产物库空态还各自占满剩余空间。
  **Loading placeholders are now the size of the real content**: skeletons on Home's recent activity, the environment page's workspace/rollback card, the Library and migration history used to fill half the page or stand much taller than the real card, so the page reflowed the moment data arrived; placeholders now reuse the real card containers, so positions and heights stay put, and both the activity card and the library empty state fill the remaining space.
- **长任务不再被「等待同步锁超时」误杀**：以前超时计时把任务自己干活的时间也算成等锁，于是只要单个任务跑得比上限久（测试里 1.5 秒就够），就会报「同步工作副本正被另一个同步任务占用」；现在只有真的排队等锁才计时。
  **Long tasks are no longer failed by a lock-wait timeout**: the deadline used to include the time the task itself spent working, so anything slower than the bound (1.5 s in tests) reported that the sync working copy was busy; only genuine queueing now counts.
- **重装的兜底备份失败会立刻停手**：以前备份这一步失败也照样往下清空 `~/.dsh`，等于把唯一退路丢了；现在备份失败直接中止，后面的清空步骤一步都不会执行。
  **A failed safety backup now stops reinstall immediately**: previously the wipe of `~/.dsh` proceeded even when the backup step failed, throwing away the only way back; the remaining steps are now skipped entirely.
- **主程序正在运行时拒绝重装**：与导入、恢复等写操作同一道门，避免在 DSH 运行时删改它的数据目录。
  **Reinstall is refused while the host is running**: it now goes through the same gate as import and restore instead of editing the data directory of a live DSH.
- **两个名字相近的配置档案不再互相顶掉心跳**：`web` 与 `web!` 这类名字以前映射到同一个心跳文件，第二个档案一启动就把第一个的心跳删掉（面板会误判为「已停止」）；现在文件名带名字指纹，互不影响。
  **Similarly named profiles no longer overwrite each other's heartbeat**: names like `web` and `web!` used to map to one heartbeat file, so starting the second deleted the first (the panel then reported it as stopped); the file name now carries a hash of the profile name.
- **救援模式不会被另一个档案偷偷覆盖**：一个档案已经进入救援时，再为另一个档案进入会被拒绝并说明原因——备份文件只有一份，覆盖就等于把上一份原件永久替换成空壳。退出救援后仍可正常进入。
  **Rescue mode can no longer be silently taken over by another profile**: entering rescue for a second profile while one is active is refused with the reason, because the backup slot is shared and overwriting it would replace the previous originals with stubs; exiting first still works.
- **自动同步的各条通道各自计时**：以前任意一条通道到点都会把所有通道的定时器重排一遍，短周期通道因此被长周期通道拖住（5 分钟的 webdav 要等 30 分钟的 git）；现在一条到点只重排它自己。
  **Auto-sync channels keep their own schedules**: any channel firing used to reschedule every channel's timer, so a 5-minute channel could be starved behind a 30-minute one; a firing channel now only reschedules itself.
- **恢复面板在失败后不再卡死**：校验或执行被拒绝（改锁中、冲突、超时）后，「执行 / 重试 / 关闭」以前会一直保持灰不可点，只能重开面板；现在失败即复位按钮并显示原因。
  **The recovery panel no longer locks up after a failure**: when the verify or execute step was refused (locked, conflicting, timed out) the execute / retry / dismiss buttons stayed disabled until the panel was reopened; the failure now resets them and shows the reason.
- **插件清单没读齐时的补勾不再反复触发自身**：自动补勾每轮都会生成一个新队列，导致状态写入与副作用反复触发；现在内容相同就不再写回。
  **Auto-ticks waiting for a plugin listing no longer re-trigger themselves**: each pass produced a new queue object, so the state write and its side effects kept firing; an unchanged queue is now left alone.
- **写回启动补丁时字符串一律保持字符串，空值不再变成 null、`True` 不再变成布尔、`007` 不再变成 7**：以前插件每改动这一层一次，写下去的字符串值就会被主程序读成别的类型——空字符串读成 null、数字样子的串读成数字、`.inf` 读成无穷大；依赖字符串配置的插件（例如技能列表里带空串的那类）重启即报校验错误，用户看到的是「我什么都没改，它自己坏了」。现在写回给每个字符串值加引号，主程序读到的就是当初写进去的那份字面量；以前已经写坏的字段仍需按已知限制里的指引手工改回。（issue #135）
  **Strings written back into the startup patch stay strings — an empty value no longer turns into null, `True` into a boolean or `007` into 7**: every time the plugin rewrote that layer, the host read the saved strings as other types — an empty string became null, numeric-looking text became a number, `.inf` became infinity — and plugins that validate string config (a skill list containing an empty entry, for instance) failed at startup, which looked like «I changed nothing and it broke itself». Every string value is now quoted on write, so the host reads exactly what was saved; fields already damaged by earlier versions still need the manual fix described in known limits. (issue #135)
- **备份里被脱敏清空的插件 patch 字段不再覆盖本机明文**：以前从备份恢复时，配置里被隐去的密钥会以空值写回，静默盖掉本机原有的密钥；现在这类字段保留本机值并给出告警（只给行与字段位置、不给值），只有逐行确认「使用备份配置」才清空（分区级的批量裁决不算，被剥空字段仍保留本机值并告警）。自动同步遇到未裁决的叶级冲突同样保留本机内容、把该行列入待确认，不再报「成功且零告警」；与冲突无关的下行告警不再被说成「冲突」，读不出本机现有配置时那一行会跳过并说明原因，而不是照写。
  **Plugin patch fields that the backup had blanked for redaction no longer overwrite local plaintext secrets**: restoring used to write the redacted empty value back and silently wipe the key already on this machine; those fields now keep the local value and raise a warning naming the row and field (never the value), and only an explicit per-row "use backup config" clears them (a section-level decision does not count: the blanked fields still keep the local value and warn). Automatic sync likewise keeps local content for unresolved leaf-level conflicts and lists those rows as pending instead of reporting a clean success; downlink warnings unrelated to conflicts are no longer reported as conflicts, and a row whose current local config cannot be read is skipped with an explanation instead of being written anyway.

- **「关于」页不再有两个同等醒目的主按钮**：以前「立即更新」和「在 GitHub 上 Star」都是深色主按钮，同屏抢注意力；现在 Star 降为描边次按钮，要更新时眼睛先落在「立即更新」上。
  **The About panel no longer shows two equally loud primary buttons**: "Update now" and "Star on GitHub" used to be the same dark primary style side by side; the star link is now an outlined secondary button so the update action is the one that stands out.
- **自动同步的「还剩 X 分钟」会自己走了**：以前这个数字只在打开面板那一刻算一次，之后一直停在原值（到期也不会自己变成「已到期」）；现在它按时间自行递减，跨过零点就显示已到期。
  **The auto-sync "next run in X minutes" badge now counts down**: the number used to be computed once when the panel rendered and then froze (it never turned into "due" either); it now decreases on its own and switches to "due" when it reaches zero.
- **启动自检不再把「没修好」报成「已修复」**：引擎清单里混入数字这类非法条目时，以前报告说修好了、盘面其实一字未改（下次启动又原样报错）；现在写回后回读确认，没真的落盘就如实报「仍未修复」。
  **Startup self-repair no longer reports "fixed" when nothing changed on disk**: an invalid engine entry such as a number used to be reported as repaired although the file was untouched, so the same error returned on the next start; the write-back is now read back and a still-present entry is reported as unfixed.
- **缺字段的旧快照不再让恢复计划整体报错**：早先版本或手工改过的快照没有文件清单时，以前一进恢复计划就抛内部类型错误；现在按「没有可还原的文件」处理，计划照常给出。
  **Older snapshots without a file list no longer break the restore plan**: a snapshot missing that field used to throw an internal type error as soon as the plan was built; it is now treated as having no files to restore and the plan is produced normally.
- **会话目录读不出来时不再谎报「磁盘上没有这些会话」**：以前读取失败（权限、路径类型不对）会被当成空目录，于是把所有会话都列成「需人工清理的幽灵条目」；现在只有真的不存在才算空，其余情况明确报「扫描失败」，不给出可疑名单。
  **An unreadable sessions directory no longer produces a false "these sessions are gone" report**: read failures (permissions, wrong path type) used to count as an empty directory and listed every session as a ghost needing manual cleanup; only a genuinely missing directory counts as empty now, and other failures are reported as a failed scan.
- **导入外部来源的会话时，工具结果不再接错回合、也不会吞掉同一条消息里的文字**：以前一条消息里同时有文字与工具结果时，工具结果会被挂到上一个回合的函数调用上，纯文字消息则整条丢弃；现在工具结果只接自己回合的调用，文字照常保留。
  **Imported third-party sessions no longer attach tool results to the wrong turn or drop the text next to them**: when one message carried both text and tool results, the results were attached to a previous turn's call and the text-only message was dropped entirely; results now stay in their own turn and the text is kept.
- **脱敏不再把带用户名和查询串的链接截成一个孤零零的主机名，重复的会话 id 也明确报冲突**：以前 `https://host?token=...` 这类地址会被截成域名的一部分；来自同一个 id 的两份会话文件以前会被静默合并，现在保留一份并报告冲突。
  **Redaction no longer truncates a link with credentials or a query string down to a bare host, and duplicate session ids are reported**: addresses such as `https://host?token=...` used to be cut mid-domain; two session files sharing one id used to be merged silently and now keep one copy and report the conflict.
- **「关于」页的更新日志请求不会无限转圈**：GitHub 接口挂住不返回时，以前那一栏永远停在加载中；现在 10 秒无响应就报「请求超时」，并提示检查网络或代理。
  **The release-notes request on the About panel no longer spins forever**: when the GitHub API hung, that section stayed in its loading state; it now fails after 10 seconds with a timeout message telling you to check the network or proxy.
- **同步取回的大文件会先自证再落盘**：远端仓里的会话内容被改坏（长度对不上或哈希不符）时，以前会把这段坏字节当成你的会话原样写回，界面上看不出任何异常；现在直接报「校验不符」并拒绝写入。
  **Large files pulled from a sync channel are verified before they overwrite yours**: when a blob in the remote store was corrupted (wrong length or hash), the bad bytes used to be written back as your sessions with no visible error; it is now refused with a hash-mismatch message.
- **导入时不能再把文件写进凭据明文目录**：备份包里若带 `dsh-config-manager/vault/` 下的条目，导入会拒绝落地——这个目录存的是解密后的凭据镜像，任何来源的包都不该往里写。
  **Imports can no longer write into the plaintext credential directory**: entries under `dsh-config-manager/vault/` in a package are refused on import; that directory holds decrypted credential mirrors and no package should be able to write there.
- **停止一个怎么也不退出的档案时，不再误报「停止失败」**：强杀之后窗口进程要过一会儿才消失，以前立刻回查就判失败（面板还留着一条其实已停的心跳）；现在会短暂等待退出再判定，仍杀不掉才报失败。
  **Stopping a profile that refuses to exit no longer reports a false failure**: after a forced kill the process takes a moment to disappear, and the immediate recheck used to report failure while a stale heartbeat stayed on the panel; the stop now waits briefly for the exit and only reports failure if it truly survives.
- **命令行里的「就地修复会话」也受环境锁保护**：与图形界面同一道写入门，锁被占用或状态不明时拒绝改写会话文件，不再绕过。
  **Inline session repair from the CLI now honours the environment lock**: it goes through the same write gate as the UI, so a held or unknown lock refuses the rewrite instead of being bypassed.
- **更新检查按字节判断响应大小**：以前用字符数比上限，中文等三字节字符能让一份 120 KB 的响应被当成 40 KB 放行；现在按真实字节判定，超大响应提前中断，不再整个读进内存。
  **The update check measures response size in bytes**: the limit used to compare character counts, so a 120 KB response full of three-byte characters passed as 40 KB; it is measured in real bytes now and an oversized response is cut off early instead of being read into memory.
- **打包插件超时不再留下后台进程**：以前超时只结束外层的命令包装进程，真正干活的 npm 进程继续在已删除的临时目录里写文件；现在整棵进程树一起终止。
  **A timed-out plugin pack no longer leaves processes behind**: the timeout used to kill only the wrapper command while the real npm process kept writing into an already-deleted temp directory; the whole process tree is terminated now.
- **删除一个装满依赖的档案不再让面板卡住十几秒**：档案目录里往往有几万个文件，以前是在请求线程里同步删，期间心跳、实例状态、同步定时器全部停摆（面板表现成「后端没反应」）；现在删除在后台推进，界面照常响应。
  **Deleting a profile full of dependencies no longer freezes the panel for seconds**: a profile directory can hold tens of thousands of files, and the removal used to run synchronously inside the request, stalling heartbeats, instance status and sync timers (the panel looked unresponsive); it now runs asynchronously while the UI stays live.
- **迁移历史目录读不出来时不再显示「暂无记录」**：权限不足或路径类型不对时，以前被当成空目录，历史页显示 0 条、自动清理也当作没东西可删；现在明确报「读取失败」，只有目录真的不存在才算空。
  **An unreadable migration-history directory no longer shows "no records"**: permission problems or a wrong path type used to count as an empty directory, so the history page showed zero entries and auto-pruning found nothing to delete; a read failure is now reported, and only a genuinely missing directory counts as empty.
- **扫描外部来源会话时不再白读另一代次的整份日志**：装了新版 DSH 的机器上两代日志并存，以前为了看一眼文件头就把另一代那几十 MB 的日志整份读进内存再丢掉；现在只读文件头判定代次，别的代次直接跳过。
  **Scanning third-party sessions no longer reads entire logs from the other generation**: machines that ran both DSH generations have both kinds of logs, and the scan used to read tens of megabytes just to inspect the first line before discarding it; it now reads only the header to decide the generation and skips the rest.
- **命令面板里搜 gist 或 s3 也能找到「同步」了**：以前通道搜索词是手抄的一份名单，只抄了 git 与 webdav，用另外两个通道的人搜不到这条命令；现在搜索词直接跟着同步通道清单走，加通道不会再漏。
  **Searching gist or s3 in the command palette now finds Sync**: the channel keywords used to be a hand-copied list that only covered git and webdav, so people on the other two channels got nothing; the keywords now follow the channel catalogue, so a new channel cannot be missed.
- **导出报告里的文件大小到 GB 级不再写成 2048.0 MB**：超过 1 GiB 会显示成 GB，大小算不出来时也不再出现 NaN MB。
  **Export reports no longer render gigabytes as 2048.0 MB**: sizes past 1 GiB show in GB, and an unknown size no longer turns into NaN MB.
- **中文界面里的导出报告不再夹着半句英文**：分区计数以前直接把内部措辞拼进句子（settings (18 namespaces, 3 files)），现在与导出摘要共用同一套文案组装。
  **The export report no longer mixes English fragments into a Chinese UI**: section counts used to paste internal wording straight into the sentence; they now share one formatter with the export summary.
- **迁移前咨询失败时会告诉你失败了**：以前请求出错被吞掉，界面只显示「暂无咨询结论」，看起来和宿主不支持这个功能一样；现在把失败原因报出来。
  **A failed pre-migration consultation now says it failed**: the error used to be swallowed so the UI just showed no consultation result, which looked the same as a host that does not support the feature; the reason is shown now.
- **解锁加密包后若分析失败，界面回到解锁这一步**：以前解锁成功后再出错，状态停在「已解锁但还在解锁页」的混合态；现在失败即回滚解锁态，重新输入密码即可再来。
  **A failure right after unlocking an encrypted archive returns to the unlock step**: an error after a successful unlock used to leave the flow unlocked but still on the unlock page; the unlocked state is rolled back so entering the password again just works.
- **删远端快照不再留下指向已删对象的索引条目**：以前对象先删、索引后改，索引写失败时远端会留一条指向不存在对象的记录，之后按它拉取直接失败；现在先摘索引再删对象，最坏只留下可补删的孤儿对象。
  **Deleting a remote snapshot no longer leaves index entries pointing at deleted objects**: the object used to be removed first, so a failed index write left a dangling entry that made the next pull fail outright; the index entry is removed first now, and the worst case is an orphan object that can be cleaned up later.
- **远端索引一时读不到时不再被当成空索引整份覆盖**：以前网络抖动或返回格式坏掉都算「没有条目」，随后的写入会把已登记的条目全冲掉；现在只有明确的不存在才算空，其它情况直接报错重试。
  **A temporarily unreadable remote index is no longer treated as empty and overwritten**: a network hiccup or a malformed response used to count as no entries, and the next write wiped every entry already there; only a definite absence counts as empty now, everything else fails and retries.
- **备份校验不再把兄弟快照里的文件认成本快照的**：以前路径检查按字符串前缀比较，../snap10/... 这种同前缀的兄弟目录能绕过校验；现在按真实路径段判定，越界直接拒绝。
  **Backup verification no longer accepts files from a sibling snapshot**: the path check compared string prefixes, so a sibling directory sharing the prefix passed; it now compares real path segments and refuses anything outside.
- **恢复预览把「存在但读不出」如实标成读不出**：文件权限导致读失败时，以前被算成「新增」（看起来磁盘上没有），现在与目录形态一致，标成读不出并跳过。
  **Restore preview reports present-but-unreadable as such**: a file that failed to read because of permissions used to count as newly added (as if it were absent); it is now labelled unreadable and skipped, matching how directories are handled.
- **外部来源的插件文件数恰好等于上限时不再误报「已截断」**：读取上限内的文件也会被报成截断，让人以为漏了内容；现在只有真的超过上限才算截断。
  **Third-party plugin reads no longer report truncation when the file count lands exactly on the limit**: reading everything within the cap was still reported as truncated, suggesting content was dropped; only a real overflow counts now.
- **复制配置档案失败时不再留下一个删不掉的空目录**：以前目标目录建好、标记写失败就撒手，这个目录既不在列表里、删除又报找不到；现在失败即整个回滚。
  **A failed profile copy no longer leaves an undeletable empty directory**: the target directory was created before the marker write, so a marker failure left something invisible in the list yet reported as missing on delete; it is rolled back entirely now.

- **macOS 与 Linux 上的恢复计划不再把「父级是普通文件」误判成路径越界**：目标路径上某一段被占成普通文件（例如 `sessions` 被一个同名文件顶掉）时，这两个系统报的是「不是目录」而不是「不存在」，于是整笔恢复被拒绝并提示路径越界；现在按目标不存在处理，交给父级真实路径判定，真正越出配置目录的目标仍然会被拒。
  **Restore plans on macOS and Linux no longer read "a parent segment is a plain file" as a path escape**: when a segment of the target path was occupied by a regular file (say `sessions` replaced by a file of that name), those systems report "not a directory" instead of "missing", so the whole restore was refused with a path-escape error; the target now counts as absent and goes through the real-path parent check, and targets that really leave the config directory are still refused.

## [0.8.2] - 2026-11-12

> **新版 Trae 的会话，现在也能导进来了**：这几个发行版把会话搬进了加密数据库，插件以前只认得旧文件、导出来是空的；现在两种形态都读，同一段对话不算两遍。导入失败时也不再只说一句「导入失败」，而是写清是哪一种原因，并带上问题码。
>
> **Theme**: sessions from newer Trae builds import again — conversations now come out of the encrypted database as well as the old session files, and a failed import states which kind of problem it hit instead of one generic message.

### 🆕 新增 · Added

- **Trae（含 Trae CN / TRAE SOLO）新版的会话现在也能导入了**：这几个发行版把会话搬进了加密数据库，插件以前只认得旧的会话文件、导出来是空的；现在会连同该库里的会话一起读出来导入，旧的会话文件也照样认，同一段对话不会算两遍。（issue #134）
  **Sessions from newer Trae builds (Trae CN / TRAE SOLO included) can now be imported**: those builds moved conversations into an encrypted database, which the plugin used to skip entirely and produce an empty result; conversations are now read from it as well, the old session files still work, and the same conversation is not counted twice.

### 🐛 修复 · Fixed

- **导入失败时告诉你是哪种原因，而不是只说一句「导入失败」**：加密库密钥对不上、库超过体积上限、库结构不是预期形态、该来源的对话存储本版还不迁移，现在都在点击导入前或失败当下写清是哪一种（中英都有），错误里还会带上稳定的问题码便于排查。（issue #134）
  **A failed import now says which kind of problem it is instead of one generic "import failed"**: a key mismatch on the encrypted database, an oversized database, an unexpected database shape, or a source whose conversation storage this version does not migrate yet — each is stated before or at the moment the import fails (in both languages), with the stable problem code shown alongside.

## [0.8.1] - 2026-11-11

> **导入或同步过的 MCP 服务器，重启后不会整条消失**：以前合并远端或导入备份时，插件会把「只能新增」的 patch 条目改写成另一种形态，主程序重启后认不出来、直接丢掉；现在两种形态各按原样写回，从零新建的 MCP 行还补上了连接类型与完整包名。
>
> **Theme**: imported or synced MCP servers survive a restart — merging or importing no longer rewrites "add-only" patch entries into a shape the host cannot resolve, and newly written MCP rows now state their transport and full bundle name.

### 🐛 修复 · Fixed

- **导入或同步备份后，MCP 服务器不再在重启时整条消失**：以前只要动过 patch 里的任意一行，插件就会把「只能新增」的条目改写成另一种形态，主程序重启后认不出来、直接丢掉（MCP 服务器最典型）；现在两种形态各按原样写回，导入过的 MCP 服务器照常出现。（issue #133）
  **MCP servers no longer vanish after a restart once you import or sync a backup**: touching any patch row used to rewrite "add-only" entries into the other shape, which the host cannot resolve and drops at startup (MCP servers were hit hardest); each shape is now written back as-is, so imported MCP servers keep working.

- **导入的 MCP 服务器现在写明连接类型与包名**：以前写回的行只带服务器名和命令（或 URL），连接类型全靠「有没有 URL」猜，包名也少了 scope；现在每行都写明连接类型与完整包名，本地命令与远程服务器导入后各按原类型生效。（issue #133）
  **Imported MCP servers now record their transport and bundle name**: written rows used to carry only the server name plus a command or URL, with the type guessed from the presence of a URL and the bundle name missing its scope; each row now states its connection type and full bundle name, so both local-command and remote servers come back with the type they were imported as.

## [0.8.0] - 2026-11-10

> **远端删掉的插件，同步时也跟着删**：插件同步多了个默认关闭的开关，打开后远端删了什么、你这儿没改过的一并卸载，删掉的都能从当轮快照装回。
>
> **Theme**: plugins deleted remotely can now be deleted here too — an off-by-default switch that removes untouched plugins during merge and auto-sync, and puts them back when you restore that round’s snapshot.

### 🆕 新增 · Added

- **同步可以跟随远端删除插件（默认关）**：勾上开关后，远端删掉、你这边没改过的插件会在合并/自动同步时一起卸载，并在报告里逐项列明「已删除：包@版本」；被删的包会记进当轮快照，恢复快照时自动装回同一版本。（issue #132）
  **Sync can now remove plugins that were deleted remotely (off by default)**: with the switch on, plugins that no longer exist remotely and were untouched locally get uninstalled during merge or auto-sync, each one listed in the report; every removal is recorded in that round's snapshot and reinstalled at the same version when you restore it.

## [0.7.0] - 2026-11-09

> **同步安静了，也省电了**：运行中心不再每分钟多一张卡片，远端探测降到 5 分钟一轮，本机源插件只在改动后重新打包；Git 通道还能把快照放进仓库里的子目录。
>
> **Theme**: a quieter and cheaper auto-sync — no per-minute card, remote checks every five minutes, local plugins repacked only when they change — plus snapshot subdirectories for the git channel.

### 🐛 修复 · Fixed

- **活动记录不再每分钟多一张「自动同步」卡片**：以前只要开着自动同步，运行中心每分钟就多一张「已完成」卡片，真正的推送反而不显眼；现在什么都没传的那一轮不再留卡片，只有真的上传、下载、冲突或失败才出现。
  **The activity list no longer gains an "auto-sync" card every minute**: with auto-sync on, the run center used to add a "completed" card every minute and bury the real pushes; rounds that transferred nothing no longer produce a card — only actual uploads, downloads, conflicts and failures do.

### 🔧 变更 · Changed

- **自动同步的每分钟远端检查不再重算本机全部配置**：以前每 60 秒都要把本机配置整体导出一次（本机源插件还要重新打包），机器一直在忙；现在这类检查只问「远端有没有新快照」，本机改动仍由保存即同步与 30 分钟兜底负责，改动不再漏。
  **The per-minute remote check no longer re-exports your whole config**: every 60 seconds the plugin used to export all local config (repacking locally sourced plugins), keeping a core busy; the check now only asks whether the remote has a new snapshot, while local edits are still picked up by save-triggered sync and the 30-minute fallback.

- **远端新快照默认 5 分钟探一次（原 60 秒）**：远端有没有新东西不需要每分钟问一遍，本机改动依旧是保存即同步；想立刻拿到远端更新时手动同步一次即可。
  **Remote checks now default to every 5 minutes (was 60 seconds)**: there is no need to ask the remote for new snapshots every minute; local edits still sync as soon as you save, and a manual sync fetches remote updates immediately.

- **本机源插件只在改动后重新打包**：以前每轮导出都会把 link:/file: 插件重新打一次包（大插件一次几十秒），现在按源文件内容判断，没改就直接复用上一次的打包结果，改了才重打。
  **Locally sourced plugins are repacked only when they change**: exports used to repack every link:/file: plugin on every round (tens of seconds for large ones); the packed result is now reused until the source files actually change.

### 🆕 新增 · Added

- 同步的 Git 通道现在可以把快照放进仓库里的子目录（如 `DSH备份/`），一个私有仓库就能给多个工具各自备份、互不覆盖；留空仍是原来的仓库根布局。
  The Git sync channel can now keep its snapshots inside a subdirectory of the repo (e.g. `DSH备份/`), so one private repo can host separate backups per tool; leaving it empty keeps the previous repo-root layout.

## [0.6.0] - 2026-11-08

> **说完就真的做到**：删除档案、恢复与撤销、中止安装这三处以前会「报告成功、东西还在」，现在要么删净、要么如实报错；GitHub 登录与配置保存当场给出反馈，自动同步也不再每分钟往活动列表塞一条「成功」。
>
> **Theme**: deletions that really delete, visible feedback when a sign-in or a save lands, and an activity list no longer flooded by silent sync checks.

### 🐛 修复 · Fixed

- **GitHub 登录完成后不再悄无声息**：以前扫码授权成功，界面上没有任何提示，仓库列表还得自己点开下拉才出现；现在成功即弹一条通知，私有仓库列表同时自动拉出来。
  **Signing in with GitHub is no longer silent**: a successful authorization used to leave the screen unchanged and the repository list only appeared after you opened the picker yourself; now a notice pops up on success and the private repositories load automatically.

- **删除档案现在真的会删掉**：以前点了删除、回执也是成功，档案却还留在磁盘上；现在目录会被删净，确实删不掉时直接报错并说明原因，不再假装成功。
  **Deleting a profile now actually deletes it**: deletion used to report success while the folder stayed on disk; the directory is now removed for real, and a failed removal reports the reason instead of claiming success.

- **中止安装后不再留下半装残留**：装插件时选「跳过当前插件」，若包目录是链接、而链接指向的模块目录已被宿主升级清掉，目录会原地留着，下次装同一个插件仍撞缺包；现在会真的删净，依赖声明也一并摘掉。
  **Skipping a plugin mid-install no longer leaves a half-installed folder**: when the package folder had become a link whose target was cleared by a host upgrade, skipping the plugin used to leave the folder behind and the next install hit a missing package; it is now removed for real, together with its dependency declaration.

- **恢复与撤销里该删的文件现在真的会删掉**：删除动作遇到悬空链接时以前什么都不删却照样报告「已还原」，磁盘上文件还在；现在要么删净，要么如实报错。
  **Files that restores and rollbacks delete are now really deleted**: a delete action used to remove nothing when the tree contained dangling links yet still report "restored"; it now either removes them for real or reports the failure.

- **同步不再每分钟刷一条「成功」**：以前只要开着自动同步，首页「最近活动」每分钟就会多一条「自动同步 both（git）· 成功」，真正的推送反而被挤出保留额度；现在每分钟的远端检查若没有变化就不再进活动列表，只有真的上传、下载、冲突或失败才留痕，方向也写成「上传 / 下载 / 双向」。
  **Syncing no longer floods the activity list**: with auto-sync on, the home activity list used to gain one "success" row every minute and squeeze real pushes out of the retained window; unchanged remote checks are no longer listed, only actual uploads, downloads, conflicts and failures are, with plain-language direction labels.

### 🔧 变更 · Changed

- **改完配置能看见「已保存」**：通道配置的表单改动原本就自动保存，但成功后毫无反馈；现在每次保存落地，弹窗底部会闪一次「已保存」，刷新仓库列表也给出刷新成功或失败的明确提示。
  **You can see your edits get saved**: form changes in a channel's settings were already saved automatically but gave no feedback; each save now flashes a "Saved" badge at the bottom of the dialog, and refreshing the repository list reports success or failure.

## [0.5.0] - 2026-11-08

> **每个档案各管各的，助手只能先预览再动手**：web、desktop 等档案各自保存同步目标与登录，插件数据目录里也能一眼看出快照来自哪个档案；聊天里的助手要改配置或恢复，必须先预览拿到凭据才能执行。
>
> **Theme**: per-profile sync and sign-in, assistant actions gated behind a preview handle, and a sync pipeline that no longer stalls on locks.

### 🆕 新增 · Added

- **助手能先预演再动手**：聊天里的 AI 现在可以先把「同步合并」与「导入配置」走一遍预览、拿到一次性凭据再执行；预览过后内容有变化，这次执行会被拒绝并要求重新预览，改错的余地留在动手之前。
  **The assistant can rehearse before it acts**: in chat, the AI can preview a sync merge or a config import, then execute with a one-shot handle; if anything changed after the preview, execution is refused and a fresh preview is required — mistakes are caught before anything is written.

- **快照列表能看出每条快照来自哪个档案**：插件数据目录被所有档案共用，快照库里混着 web、desktop 等档案拍下的条目，以前看不出区别；现在拍快照时会记下来源档案，列表每行显示档案徽章，不是当前档案时点明「来自他人档案」。
  **You can see which profile each snapshot came from**: the plugin data folder is shared by every profile, so the snapshot list mixed entries taken under web, desktop and others with no way to tell them apart; snapshots now record their origin profile and each row shows a profile badge, marked “from another profile” when it is not the current one.

### 🔧 变更 · Changed

- **每个档案的同步设置与 GitHub 登录现在各自独立**：以前 web、desktop 等档案共用一份同步目标与登录状态，在一个档案里配好的仓库会连另一个档案一起推；现在非默认档案各自保存同步目标、勾选分区、自动同步开关与登录凭据（默认档案沿用原位置不动），两个档案可以分别绑不同账号与仓库而互不覆盖。定时备份的排期与保留策略仍是全机一份；新档案第一次启动会先继承原来的那份设置，不会突然显示「未配置」。
  **Sync settings and GitHub sign-in are now per profile**: profiles used to share one sync target and one login, so a repository configured under one profile pushed for all of them; each non-default profile now keeps its own target, section selection, auto-sync switch and credentials (the default profile stays where it always was), so two profiles can use different accounts and repositories without overwriting each other. The scheduled-backup schedule and retention stay machine-wide, and a profile's first start inherits the previous settings instead of showing up unconfigured.

- **让助手做恢复时也必须先预览**：助手执行恢复现在必须带上它预览时拿到的凭据，否则不会动手；预览之后快照或磁盘状态有变，同样会被拒绝并要求重新预览。
  **Assistant-driven restore now requires a preview first**: an execution must carry the handle from its own preview; a snapshot or disk state that changed after previewing is refused with a request to preview again.
- **助手推送到远端时只用你保存的加密密码**：它不能再把密码当参数递进来（那条路已弃用），没保存时会直接提示你先在同步设置里保存密码。
  **Assistant pushes only use the encryption password you saved**: it can no longer pass a password in as a parameter (that route is deprecated) and is told to save one in sync settings first when none exists.
- **哪些事永远不交给助手做，现在写明了**：会话日志、凭据值、自更新、删除类操作、发布与市场写入、档案启停、恢复写动作都在明确的不开放清单里，不再是隐含约定。
  **What is never handed to the assistant is now written down**: session logs, credential values, self-update, deletions, publishing and market writes, profile start-stop, and restore writes are on an explicit never-open list instead of an unwritten convention.

### 🐛 修复 · Fixed

- **同步到另一台机器后，会话现在会出现在对应的工作区里**：以前同步弹窗里能勾「历史对话」但没有「工作区」，于是对话过去了、目标机的目录没建、工作区列表里也看不到它们；现在「工作区」是可勾选的同步分区（只在手动同步/一键同步里出现，自动同步仍不带它），勾上后目标机会建好目录、把对话挂进工作区，两边各自使用过的对话归属会合并保留、不会互相覆盖，那条「建议一并勾选工作区」的提示也随之删掉。（issue #127）
  **Sessions now show up under their workspaces on the other machine**: sync used to offer “session history” without “workspaces”, so conversations arrived but no folder was created and the workspace list stayed empty; “workspaces” is now an opt-in sync section (manual sync and one-click sync only — auto-sync still never carries it), and enabling it creates the folders on the target machine and attaches the conversations to their workspaces, merging each side's session assignments instead of overwriting them; the “consider also enabling workspaces” hint is gone with it.（issue #127）
- **删除档案不再卡在「另一个任务正在运行」**：上一次自动同步没能把锁文件清干净时，这个残留锁会一直占着写操作，连档案删除都被永久挡住；现在释放失败会自己把残留锁让开并写进日志，遇到真正删不掉的锁也会提示你去「事故恢复」里回收，而不是让你反复重试。
  **Deleting a profile no longer gets stuck on “another task is running”**: when a previous auto-sync could not clear its lock file, that leftover lock kept blocking every write, including profile deletion; a failed release now steps aside and logs it, and a lock that truly cannot be removed tells you to reclaim it under “Incident recovery” instead of asking you to retry forever.
- **勾了「MCP 连接器」同步后，只改连接器列表也会自动上行**：以前这类改动在自动同步里一律判成「没有本地改动」，必须顺带改一个普通配置才会被捎带上去；现在它自己就会被识别并上传，且没改动的轮次不会空推一次快照。
  **Connector-only edits now sync on their own**: with “MCP connectors” enabled, changing just the connector list used to be judged as “no local change” and only went up alongside some other setting; such edits are now detected and uploaded by themselves, and unchanged rounds no longer push an empty snapshot.
- **启动后的第一轮同步严格按你勾选的分区跑**：以前刚启动那一轮可能按「全部推荐分区」执行，勾了自定义分区也会被临时忽略（只会多拉/多合并，不会多推）。
  **The first sync round after startup now follows your selected sections**: it could previously run with “all recommended sections” for that one round, temporarily ignoring a custom selection (it could only over-pull/over-merge, never over-push).
- **没勾「MCP 连接器」时，MCP 服务器配置不再跟着插件同步上远端**：以前插件同步会把整份 patch 清单带走，连带 MCP 服务器定义与本机路径；现在这些行只在你勾选「MCP 连接器」时才同步。
  **MCP server definitions no longer ride along with plugin sync when “MCP connectors” is off**: plugin sync used to carry the whole patch list, including MCP server definitions and local paths; those lines now sync only when you enable “MCP connectors”.
- **「已跳过：环境锁被占用」不再误导排查方向**：备份与自动同步被挡下时会分别说明是「另一个任务正在使用锁」「盘上留着上次没释放的残留锁（重试与重启都不会自愈，要去事故恢复回收）」「插件处于 SAFE MODE」还是「锁暂时不可用」，各自给出对应处置；某次操作持锁超过两分钟还会写一条点名操作与持有时长的告警，方便看出是谁没有放开。
  **“Skipped: the environment lock is held” no longer sends you the wrong way**: when a backup or auto-sync is blocked, the message now says which case it is — another task is using the lock, a leftover lock is sitting on disk (retrying or restarting will not clear it; reclaim it under Incident recovery), the plugin is in SAFE MODE, or the lock is temporarily unusable — each with its own remedy; holding the lock for more than two minutes also logs a warning naming the operation and how long it has been held.
- **本机缺少 git 提交身份不再把插件锁进 SAFE MODE**：以前自动同步的提交因为本机没配 git 用户名/邮箱而失败（git 退出码 128），整个插件会被切成「所有写入一律拒绝」，而界面只说锁被占用；现在这类「本机一步就能修好」的失败只停止这一次操作并如实报出原因，插件还会顺手给同步工作副本补上仓库级身份，其余无法判断的失败仍照旧保守阻断。
  **A missing local git identity no longer puts the plugin into SAFE MODE**: auto-sync commits used to fail when this machine had no git user name/email set (git exits 128), and the whole plugin switched to refusing every write while the UI only mentioned a held lock; such “fixable on this machine” failures now stop just that one operation and report the real reason, the plugin fills in a repository-level identity for the sync working copy, and genuinely unknown failures still fail closed as before.
- **「检查有没有变化」不再长期占着写锁**：自动同步现在先在锁外只读判断远端与本地是否有变化，没有变化就直接结束；确认有活干才取锁，并在锁内重新确认一次再写。以前只要配置里有体积很大的本地插件，每轮检查都会把写锁占住将近一分钟，这期间删除档案、导入配置之类的操作一律被拒。
  **“Check for changes” no longer holds the write lock**: auto-sync now decides outside the lock — read-only — whether either side changed, and ends the round when nothing did; it takes the lock only when there is real work and re-checks inside before writing. With a large local plugin in the config, every 60-second check used to keep the write lock for nearly a minute, refusing profile deletion and config imports meanwhile.
- **体积超过上限的本地插件不再每分钟重打一次包**：这类插件打出来的包本来就会被丢弃，所以插件现在记住「它太大」，在源码没有改动的前提下半小时内不再重复打包；以前每轮导出都会为它白烧几十秒 CPU 与磁盘。
  **Oversized local plugins are no longer repacked every minute**: their tarballs are discarded anyway, so the plugin now remembers that one is too large and skips repacking it for half an hour while its source is unchanged, instead of burning tens of seconds of CPU and disk on every export.

### 🗑️ 移除 · Removed

- **两个早就不在界面上用的接口正式下线**：快照「置顶」与发布向导「生成条目包」这两条接口此前已从界面移除，只剩代码里没人调用的入口；这次一并删除。已被置顶的旧快照照旧不会被自动清理，只是无法再设置或取消；发布仍从「我的配置」上传与更新，路径没变。
  **Two endpoints nobody used are gone**: the snapshot “pin” and the publish-wizard “build item package” endpoints had already been removed from the UI and were left unreferenced in code; both are now deleted. Old pinned snapshots are still exempt from automatic cleanup — they simply can no longer be pinned or unpinned, and publishing still goes through “My configs” upload/update unchanged.

### 🔐 安全 · Security

- **助手无法让备份或推送带上凭据值**：以前只是默认不带，现在这类请求会被直接拒绝，连一次远端写入都不会发生。
  **The assistant cannot make a backup or push carry credential values**: previously just omitted by default, such requests are now refused outright and no remote write happens at all.

## [0.4.3] - 2026-11-06

> **本版主题**：从别的机器打开内嵌面板不再是死路 —— 请求交给宿主自己判定，真被拒时也会说清原因与出路。
>
> **Theme**: opening the panel from another machine is no longer a dead end — requests are judged by the host's own trust rules, and a real refusal explains why and what to do instead.

### 🐛 修复 · Fixed

- **从别的机器打开内嵌面板不再是一片「读取失败」**：宿主以局域网地址启动 `dsh web` 后，页面能打开但每条请求都被拒，首页只显示「有 5 项数据读取失败」并给一个点了没用的重试；现在这类请求由宿主自己判断是否可信（已信任地址 + 已登录会话），真被拒时也会直接说明「当前访问方式不被允许」、页面地址与改用隧道或回环启动的办法。（issue #126）
  **The panel opened from another machine no longer shows a wall of read failures**: with `dsh web --host <LAN address>`, the page loaded but every request was rejected and the home page just said “5 requests failed” with a useless retry; those requests are now judged by the host's own trust rules (trusted address + signed-in session), and a real refusal explains the current address and how to switch to a tunnel or loopback instead. (issue #126)

## [0.4.2] - 2026-11-04

> **本版主题**：两次「看不见的失败」都不再藏起来 —— 复制档案留下残骸现在会被点名、可一键清掉，恢复中的写操作切走再回来也不再假装卡住。
>
> **Theme**: two invisible failures stop hiding — a half-copied profile is now named on the page and removable in one click, and an in-flight recovery write no longer looks stuck after you navigate away.

### 🐛 修复 · Fixed

- **复制档案失败后不再留下半截目录**：复制中途出错时若清理也失败，此前只会在日志里留一条注释，磁盘上留着一棵不完整的档案树、既不能启动也不会自己消失；现在这棵树会被标记成「未完成的复制」，档案页里直接列出并提供一次删除，重启后仍然认得。
  **A failed profile copy no longer leaves half a tree behind**: if cleanup also failed, the incomplete copy used to survive as an unstartable leftover that only a log line mentioned; it is now marked as an unfinished copy, listed on the profiles page with a one-click delete, and still recognised after a restart.
- **恢复进行中切页回来仍能看到「还在写」**：恢复面板里的写操作此前只在面板自己的状态里，切到别的页再回来，界面就像卡住了；现在这类写盘状态由全局运行状态持有，切页、刷新视图都不会丢，做完自动收尾。
  **Leaving the recovery page no longer hides an in-flight write**: write actions used to live only in the panel's own state, so switching pages and coming back looked like a hang; the state is now held globally and survives navigating away, clearing itself when the write finishes.

## [0.4.1] - 2026-11-04

> **本版主题**：自动同步不再被「自己的快照」锁死，首页也不再把自己的待办说成失败。
>
> **Theme**: auto-sync can no longer be locked out by its own snapshot, and the home page stops calling your outstanding decisions a failure.

### 🐛 修复 · Fixed

- **自动同步不会再被自己的快照卡死**：上一次推送若在「上传完成、记录基线」之间被打断（退出 DSH、崩溃、断电），此后每轮自动同步都会判定「远端被别的设备推进了」并一直失败；现在会认出远端最新那份快照是本机自己推的，自动把它收养为基线并继续推送，历史里也会标明「基线已自动收养」。别的设备推上去的快照一律不收养，仍走原来的合并流程。
  **Auto-sync is no longer locked out by its own snapshot**: if a push was interrupted between uploading and recording the baseline (DSH quit, crash, power loss), every later run used to report "remote was advanced by another device" and keep failing; now the newest remote snapshot is recognised as this machine's own, adopted as the baseline, and the push continues — the history notes the adoption. Snapshots from other devices are never adopted and still go through the normal merge flow.
- **「待裁决」不再显示成失败**：自动同步跑完但仍有一个分区冲突等你裁决时，首页此前把它标成红色「失败」；现在单独显示「待裁决」，迁移历史也能按这一结果筛选，刷新后不会丢掉这类记录。
  **"Needs decision" is no longer shown as a failure**: when a run completes but one section still waits for your decision, the home page used to flag it as a red failure; it now reads "Needs decision", the history can filter on it, and these records survive a refresh.

## [0.4.0] - 2026-11-04

> **本版主题**：把界面从「能用」推到「手感对」，同时让长时间使用不再越用越脏 —— 按钮按下会回弹、勾是画出来的、骨架屏不再抢一句「加载中…」；迁移历史会自己按设定的上限清理，首页只读最近 100 条记录，退出 DSH 也不再留下挡住写操作的残留锁。
>
> **Theme**: the UI moves from "works" to "feels right" — buttons spring back on press, the check mark is drawn, skeletons stop shouting "Loading…"; and long-running use stops degrading: migration history prunes itself to a cap you set, the home page reads only the newest 100 records, and quitting DSH no longer leaves a stale lock that blocks writes.

### 🆕 新增 · Added

- **迁移历史会自己清理了**：迁移历史页可以给历史条数设上限（缺省保留最近 1000 条，选「不限制」则永不自动删除），改完立即清一次，之后每写一条新记录都会顺手删掉最旧的。
  **Migration history now cleans itself up**: the history page lets you cap how many records to keep (default: the newest 1000; "unlimited" never auto-deletes), applies the cap right away, and prunes the oldest records as new ones are written.

### 🔧 变更 · Changed

- **按钮按下有回弹了**：所有按钮（含链接形态的按钮）按下时缩到 96%，松手用弹簧动画先微微放大过原尺寸再落回 100%。
  **Buttons now spring back on press**: every button (link-styled ones included) dips to 96% while held, then overshoots slightly and settles at 100% with a spring.
- **勾选框的勾是画出来的**：勾选时勾形用约三分之一秒沿从左下到右上的方向描出来，看得清笔尖的行程（此前一闪而过，几乎像凭空出现）。
  **The check mark is now drawn**: ticking a box strokes the check from bottom-left to top-right over roughly a third of a second, so the motion is visible instead of flashing past.
- **骨架屏只留骨架**：占位块旁边不再写「加载中…」之类的字样，数据到达就直接在原位换成内容；读屏仍会播报加载状态。
  **Loading skeletons now show only the skeleton**: placeholder blocks no longer carry a "Loading…" label, and content swaps in place when data arrives; screen readers still announce the loading state.
- **首页的最近活动不再等全量历史**：首屏只读最近 100 条记录，历史攒到几千条首页也立刻出内容（历史页与导出仍覆盖全量）。
  **The home page no longer waits for the full history**: the first screen reads only the newest 100 records, so a history of thousands no longer holds the page back (the history page and exports still cover everything).
- 环境页的磁盘占用与档案行改成两行式清单：名称与体积同一条线、动作收成图标按钮，不再挤成四列表格。
  Disk usage and profile rows became two-line scan rows: name and size share a line, actions are icon buttons instead of a four-column table.
- 会话体检弹窗把「修复计划 / 应用结果」放在列表上方，列表自己限高内滚 —— 点一行修复后不用再往外滚才看得见结果。
  The session health dialog keeps its plan and result panels above the list and scrolls the list itself, so a repair result stays in view.
- 会话体检的四条数据口径改成横排，不再竖着占掉小半屏。
  The four data-scope notes in session health now wrap horizontally instead of stacking vertically.
- 回滚卡把回滚点、会话数与台账占用并成同一组数字，「为什么现在点不了」按警告语气呈现。
  The rollback card groups its counters into one cluster and shows blocked reasons with warning emphasis.
- 会话布局归位区空态收成一行状态，「执行布局归位」只在计划真有动作时出现，按钮与上下文字之间补了间距。
  The session layout repair section shows a single-line empty state, only offers "Run layout repair" when the plan has actions, and gives buttons breathing room.

### 🐛 修复 · Fixed

- **首页加载时不再跳一下**：最近活动的骨架占位与真实行同宽同高，数据到达后就在原位替换，列表高度与滚动条不再变化。
  **The home page no longer jumps while loading**: activity placeholders match the real rows in width and height, so data swaps in place and the list height and scrollbar stay put.
- **点说明图标不再连带切换旁边的控件**：字段说明的 ⓘ 与同一行的勾选框 / 下拉 / 输入框彻底解耦，点它只开关提示本身，不会顺手勾掉或展开别的东西。
  **Clicking an info icon no longer toggles its neighbour**: the "i" next to a field is decoupled from the checkbox, select or input on the same row, so it only opens its own tooltip.
- **退出 DSH 不再留下残留锁**：正常关窗时即使后台同步正在跑也会释放锁；下次启动时，持有者**确证已消失**的残留锁会被自动回收，写操作不再被挡、自动同步不再无声停摆；证明不出持有者已死的残留锁（残留损坏文件、心跳只是久未更新）仍然只走显式回收。
  **Closing DSH no longer leaves a stale lock behind**: quitting while a background sync is running now releases the lock, and on the next start a lock whose owner is provably gone is reclaimed automatically — writes stop being blocked and auto-sync stops silently skipping. Locks whose owner cannot be proven gone (corrupt leftovers, merely overdue heartbeats) still require explicit recovery.

## [0.3.1] - 2026-11-02

> **本版主题**：只修一件事 —— 阿里云 OSS 同步不再因为一个服务商根本不支持的条件请求头而失败：条件写改成按各家实际能力选头，测试连接与本地验签也照真机口径判定。
>
> **Theme**: one fix only — Aliyun OSS sync no longer fails on a conditional request header the service does not support: conditional writes now pick headers by what each provider actually offers, and the connection test plus local signature check judge by the same rules as the real service.

### 🐛 修复 · Fixed

- **阿里云 OSS 同步不再报「A header you provided implies functionality that is not implemented」**：S3 兼容通道的条件写改成按服务商的实际能力选头 —— OSS 上首次上传用它的「禁止覆盖」，索引已存在时改为写入前先核对一次 ETag；测试连接与本地验签也照真机拒掉 OSS 不支持的条件头，本地全绿不会再掩盖真机 400（issue #109）。
  **Aliyun OSS sync no longer fails with "A header you provided implies functionality that is not implemented"**: conditional writes on the S3-compatible channel now pick headers by what the provider actually supports — on OSS the first upload uses its forbid-overwrite flag and an existing index is re-checked for its ETag right before writing; the connection test and local signature verifier now reject unsupported conditional headers the way the real service does, so a local green run no longer hides a 400 from the real bucket.

## [0.3.0] - 2026-11-01

> **本版主题**：四个页面重排到一眼能读完，设置页与同步页去掉多余的层和重复的数字，英文数量也说得对了；导入与同步补上更硬的边界 —— 备份包改不了本机同步指向，可疑的仓库地址在交给 git 之前就被拒，删除记录跟着同步走。
>
> **Theme**: all four pages are re-laid-out to read at a glance, the settings and sync pages shed redundant layers and repeated numbers, English counts agree, and import plus sync get harder borders — a package can no longer repoint this machine's sync target, a suspicious repository URL is rejected before git ever sees it, and deletions travel with sync.

### 🆕 新增 · Added

- **快照里「恢复前被覆盖的原件」现在能列出来也能导出**：恢复前自动留下的那份副本可以在恢复记录里浏览并导出成 ZIP，不用再手工翻快照目录找。
  **The originals kept before a restore can now be listed and exported**: the copy saved prior to a restore is browsable in the recovery list and exportable as a ZIP instead of digging through the snapshot folder by hand.

### 🔧 变更 · Changed

- **设置页两处「多余的一层」收掉了**：档案启动成功后不再留一块「已启动 · 打开新实例 / 复制 URL」的面板，成功只走顶部提示，打开与停止仍然在运行状态卡里；自动同步的总开关挪到「自动同步」标题行右端，实时同步也改成左文字右开关，下面的间隔与冲突策略不再被一行「启用」割开。
  **Two redundant layers are gone from the settings pages**: a successful profile launch no longer leaves an "launched · open new instance / copy URL" panel behind — success only shows as a toast, and open/stop stay on the runtime card; the auto-sync master switch moved to the right end of the "Auto Sync" title row, the realtime switch now reads label-left / switch-right, and the interval and conflict-policy selects are no longer split off by a lone "Enable" row.

- **英文界面的单复数说得对了**：以前一律写 `1 file(s)`、`3 day(ies)`，现在按数量选形 —— 顶部报告、导入/导出计数、同步部分成功提示、恢复与回退清单、磁盘留存说明全部改成 `1 file` / `3 files`，动词也跟着变（`1 credential needs` / `3 credentials need`）。
  **English plurals read correctly**: counts used to be written as `1 file(s)` or `3 day(ies)`; every report, import/export count, partial-sync notice, recovery and rewind list, and disk-retention note now picks the right form by number, and the verb agrees too (`1 credential needs` / `3 credentials need`).

- **同步页面板少了一处重复数字**：分区数以前在概况格和分区行各报一次，现在只留分区行上的「已勾选 9 / 12」，上次同步时间移到卡片标题行右端，空出来的半行不再是一条空白；恢复弹窗的动作顺序也统一成「取消在左、回退在右」，和合并弹窗一致。
  **The sync panel stops repeating one number**: the section count used to appear both in the facts grid and on the section row; only the row keeps it now, as "9 / 12 selected", the last-sync time moved to the right edge of the card title, and the half-row that freed up is no longer left blank. The recovery dialog's buttons now also read cancel-left / rewind-right, matching the merge dialog.

- **四个页面和任务面板的视觉重做**：卡片里的双层边框和深色空洞没了，列表不再用大幅空白撑满视口，每页只留一个主按钮，重复的状态徽章合并、行内长文字不再被截成半句，维护页的磁盘明细表四列都能完整读完；同步页的「合并 / 推送」两个按钮改为等宽平分整行，测试连接与刷新快照收成两枚图标按钮，快照下拉因此拿到完整行宽。
  **Visual pass over all four pages and the task panel**: double borders and dark voids inside cards are gone, lists no longer stretch to fill the viewport with dead space, each page has a single primary button, duplicated status badges are merged, long inline text is no longer cut mid-sentence, and the disk-usage table on the maintenance page is fully readable in all four columns; on the sync page the merge and push buttons now split the row evenly, while test-connection and refresh-snapshots became icon buttons so the snapshot select gets the full row width.

- **同步页的按钮和说明文案收拾干净**：「配置…」「选择…」「＋ 新建私有仓库…」不再带省略号，「选择」挪到行右端，每行统一读成「左边说明 / 右边按钮」；弹窗底部和分区行里那两处只解释「会自动保存」的图标说明已删除，脚注只剩一颗「完成」。
  **The sync page's buttons and hints are tidied up**: the configure, choose and new-repository buttons no longer carry a trailing ellipsis, the choose button moves to the right edge so every row reads description-left / button-right, and the two icon hints that only explained "changes save automatically" are gone, leaving the dialog footer with a single Done button.

- **自动同步遇到冲突时缺省停下来问你**：缺省从「保留本机」改为「先问」，之前明确选过「保留本机」的设置继续生效；首轮同步或远端出现新内容时会强制走询问。
  **Autosync now asks before overwriting on a conflict**: the default moved from keep-local to ask; an explicit keep-local choice keeps working, and first syncs or newly-seen remote content are forced to ask.

- **远端快照回收遇到意外响应就整轮放弃**：不再做半截回收，同步警告里会说明原因与本轮没回收的事实。
  **Remote snapshot reclamation gives up for the whole round on an unexpected response**: no half-finished cleanup, and the sync warning says why nothing was reclaimed this round.

### 🐛 修复 · Fixed

- **首页「最近活动」会与顶部状态自相矛盾**：自动备份关着、手上只有手动备份时，顶部不再一律显示「一切正常」，改为提示自动备份已关闭。
  **The home page no longer contradicts its own status strip**: when auto backup is off and the machine only has manual backups, the header stops claiming everything is healthy and says so instead.

- **维护页磁盘明细表被挤压到文字只剩半个字**：内容一多，卡片会把每一行的高度压到几像素；现在只有明细表自己滚动，其余内容固定可见。
  **Disk usage details on the maintenance page were squashed until text was cut in half**: a longer card used to compress every row to a few pixels; now only the table scrolls and everything else stays put.

- **产物库的文件名和首页活动摘要被尾部截断**：现在改成中段省略，靠后缀区分的备份包名仍然看得出是哪一个。
  **File names in the artifact library and activity summaries on the home page were truncated at the tail**: they now elide in the middle, so backup packages that differ only in the suffix remain identifiable.

- **清理旧快照不再顺手删掉恢复前的原件**：那些副本有自己的保留期（最近 5 份 / 30 天），旧快照被回收后仍能取回。
  **Pruning old snapshots no longer wipes the originals kept before a restore**: those copies follow their own retention (latest 5 / 30 days) and survive snapshot cleanup.

- **导入失败时到底回不回滚，四个入口现在给同一个答案**：命令行、界面、同步与内部调用统一为失败即回滚，不再出现「界面回滚、命令行不回滚」。
  **Import now answers rollback-on-failure the same way at all four entry points**: CLI, UI, sync and internal calls all roll back on failure instead of disagreeing.

- **一台机器上删掉的会话不会再被同步回来**：删除记录随同步传播，另一台机器同步时跟着剔除并给出提示。
  **A conversation deleted on one machine no longer comes back through sync**: the deletion record travels with sync, so the other machine drops it and says so.

### 🗑️ 移除 · Removed

- **导入面板里不再有第二个「从其它 agent 导入」按钮**：首页那颗直达按钮保留，导入面板只剩「选择 ZIP 文件」，同一件事不再有两个入口。
  **The import panel no longer carries a second "Import from another agent" button**: the direct button on the home page stays, the panel only offers "Choose ZIP file", so one action has one entry.

### 🔐 安全 · Security

- **备份包里夹带「同步目标配置」也改不了本机同步指向**：导入时这类文件一律不写盘，本机同步设置保持不变，报告会点名被拦下的条目。
  **A backup package can no longer repoint this machine sync target**: such files are refused on import, existing sync settings stay untouched, and the report names what was blocked.

- **同步仓库地址只接受 http(s) 与 ssh**：以短横线开头、指向本机/内网、或无法解析的地址一律拒绝并说明原因，不再可能混进交给 git 的参数里。
  **Sync repository URLs are limited to http(s) and ssh**: values starting with a dash, pointing at loopback or private networks, or failing to parse are rejected with a reason, so nothing slips into the argument list handed to git.

- **被拒的同步地址不再显示成「未配置」**：已保存但被新规则拒绝的地址会在同步状态、模型工具与自动同步历史里带上成因（因此局域网 NAS 的 git 目标不再支持）。
  **A rejected sync URL is no longer reported as not configured**: an address that is stored but rejected now carries its reason in sync status, model tools and autosync history (so LAN/NAS git targets are no longer supported).

- **备份包里没登记在校验表里的文件，导入时逐条拦下**：其余条目照常导入，报告列出被拦下的文件名。
  **Files missing from a package checksum table are blocked one by one on import**: the rest import normally and the report lists what was blocked.

## [0.2.4] - 2026-11-01

> **本版主题**：同步仓库比配置大得多时不再卡死——只取同步目录、远端没变一次往返返回、卡住 30 秒内失败且不留孤儿进程。
>
> **Theme**: sync no longer stalls when the remote repository is far larger than your config — only the synced folders are fetched, an unchanged remote costs one round trip, and a stalled download fails within 30 seconds without leaving orphans behind.

### 🐛 修复 · Fixed

- **同步仓库比配置大得多时，git 通道不再卡在「正在检查远端变更」**：现在只取同步真正需要的目录、远端没变时一次往返就返回、不再把整个仓库的对象拉下来；下载真卡住会在 30 秒内明确失败，超时连同子进程一起终止，不再留下孤儿进程与越堆越大的临时包文件（issue #122）。
  **The git channel no longer stalls on "checking remote changes" when the repository is far larger than the synced content**: it now takes only the folders sync actually needs, returns after a single round trip when nothing changed instead of downloading the whole object graph, and gives up within 30 seconds — killing child processes too, so no orphan downloads or growing temp packs are left behind (issue #122).

## [0.2.3] - 2026-10-31

> **本版主题**：同步页的按钮自己说清作用——改名「从远端合并到本机」「立即保存」「上传配置包」，旁边的说明图标不再复述它们。
>
> **Theme**: Sync buttons now state what they do — "Merge from remote", "Save now", "Upload bundle" — and the info icons no longer repeat them.

### 🔧 变更 · Changed

- **「一键同步」改名为「从远端合并到本机」**：名字写明方向 —— 它只把远端改动合并进来，本机单边改的保留、绝不上传。运行记录、历史与回滚文案同步改叫「从远端合并」；同步页动作行只留按钮，「测试连接」旁那颗说明图标一并去掉（issue #121）。
  **"One-click sync" is now "Merge from remote"**: the name states the direction — it only merges remote changes in, keeps local-only edits and never uploads. Run records, history and rollback labels now say "Merge from remote" as well, and the sync action row keeps only buttons — the info icon beside "Test connection" is gone too (issue #121).

- **按钮标题自己说清作用，旁边的说明图标不再复述它**：「保存配置」改为「立即保存」、「一键上传」改为「上传配置包」；同步、导出、市场几处说明里复述按钮名或标题的句子一并删掉，市场页上传按钮旁那颗图标也去掉了（同一句在点开后就能看到）。
  **Button labels now say what they do, and the info icons no longer repeat them**: "Save config" became "Save now" and "one-click upload" became "Upload bundle"; lines inside the sync, export and marketplace hints that only restated a neighbouring button label are gone, as is the info icon next to the marketplace upload button (the same text appears as soon as the wizard opens).

## [0.2.2] - 2026-10-30

> **本版主题**：Android 上的 Git 同步不再因为取不到凭据而恒失败。
>
> **Theme**: Git sync on Android no longer fails for good when the credential helper cannot start.

### 🐛 修复 · Fixed

- **Android 上的 Git 同步不再因为取不到凭据而恒失败**：系统不允许从应用目录执行脚本时，同步自动改用请求头携带令牌重试一次，只有这次也失败才提示真实原因（并给出 git 2.31+ 或改用 ssh 的方向）（issue #120）。
  **Git sync on Android no longer fails for good when the credential helper cannot start**: when the platform refuses to run scripts from the app directory, sync now retries once with the token sent as an auth header, and only then reports the real cause (git 2.31+ or switching to ssh) (issue #120).

## [0.2.1] - 2026-10-29

> **本版主题**：什么都没改的时候，自动同步不再每分钟往远端仓库堆提交。
>
> **Theme**: When you have changed nothing, auto-sync stops piling up remote commits every minute.

### 🐛 修复 · Fixed

- **配置没改时自动同步不再每分钟往远端仓库堆提交**：每次轮询只做比对，只有真正改动才生成新快照（issue #119）。
  **Auto-sync no longer piles up remote commits every minute while your config is unchanged**: each poll only compares, and a new snapshot is pushed only when something actually changed. (issue #119)

## [0.2.0] - 2026-10-29

> **本版主题**：路径映射点一下就能选本机目录，系统文件夹窗口也不再藏到别的窗口后面。
>
> **Theme**: Pick a real folder for each path mapping in one click, and the system folder window no longer hides behind other windows.

### 🆕 新增 · Added

- **路径映射可以从本机目录里点选**：每条待映射路径右侧的文件夹按钮直接弹出系统原生的「选择文件夹」窗口，选完即回填；优先复用 DSH 自带的目录选择窗口，DSH 没有该能力时用插件自己的系统对话框（Windows 资源管理器同款 / macOS Finder / Linux GTK·KDE），两者都不可用才回落到内置浏览器。
  **Path mapping can be picked from your own folders**: the folder button now opens the OS-native folder picker and fills the path in place, preferring DSH's own directory picker, then the plugin's system dialog (Explorer-style on Windows, Finder on macOS, GTK/KDE on Linux), and finally the built-in browser.

### 🔧 变更 · Changed

- **复制按钮换成聊天回退弹窗那套图标**：各处的复制图标与对话回退确认里的保持一致，点击后的打勾反馈不变。
  **Copy buttons now use the same icon as the chat rollback dialog**: the copy affordance matches the one in the rollback confirmation, with the same check-mark feedback after clicking.

### 🐛 修复 · Fixed

- **点过「从其它 agent 导入」再点「导入」不再进错页面**：导入入口现在按每次点击的来源决定停在选择页还是直接进入导入流程，不再记住上一次的选择。
  **Hitting "Import" after "Import from another agent" no longer lands on the wrong page**: the import entry now follows the source of the current click instead of remembering the previous one.
- **路径映射面板里的深色路径块不再溢出卡片**：长路径块与卡片左右对齐，路径再长也只在框内换行。
  **The dark path blocks in path mapping no longer spill out of the card**: they line up with the card edges, and long paths wrap inside the box.
- **点文件夹按钮真的会用 DSH 自带的目录窗口**：文件夹按钮现在优先调用 DSH 桌面壳自己的原生选择窗口，取不到才用插件自己的系统对话框；此前因为找错了服务名，真机上永远退回插件自己的窗口。
  **The folder button now really uses DSH's own directory window**: it asks DSH's desktop shell for its native chooser first and only falls back to the plugin's own system dialog when that capability is missing — previously it looked up the wrong service name and always fell back.
- **插件自己弹出的系统文件夹窗口不再另开一个应用、也不藏在别的窗口后面**：窗口居中出现在当前屏幕、置顶可见，任务栏上不再多出一个图标。
  **The plugin's system folder window no longer opens as a separate app or hides behind other windows**: it appears centered on the current screen, on top, and adds no extra taskbar icon.

## [0.1.86] - 2026-10-28

> **本版主题**：同步状态不再被「别人占着工作副本」拖成超时，首页与同步页打开即有结果。
>
> **Theme**: Sync status no longer turns into a timeout because someone else holds the work copy; the home page and sync page report right away.

### 🔧 变更 · Changed

- **同步页只强调当前该按的那一个方向**：远端确实还没有任何快照时，主按钮是「推送到远端」（第一次备份），其余情况一律是「一键同步」；两个方向不再同级并列。
  **The sync page now highlights the one direction that actually applies**: when the remote provably holds no snapshot yet, "Push to remote" is the primary button (first backup); otherwise "Sync" is — the two are no longer presented as equals.
- **同步正在进行时打开同步页不再干等十秒**：另一个同步任务占着工作副本时，页面会立刻说明「工作副本正忙」，而不是空转到超时再报错。
  **Opening the sync page during a running sync no longer waits ten seconds**: when another sync holds the work copy, the page says the work copy is busy right away instead of idling until it times out.

### 🐛 修复 · Fixed

- **DSH 重启或崩溃后同步页不再一直「读取超时」**：上一次同步留下的占用会被立即识别并回收，旧的残留占用文件也会自动清理，同步状态恢复秒开。
  **No more endless "read timeout" after DSH restarts or crashes**: a claim left behind by an interrupted sync is now reclaimed immediately, leftovers are cleaned up automatically, and sync status loads instantly again.

## [0.1.85] - 2026-10-27

> **本版主题**：界面删掉重复与自我说明的文案，同步失败开始说清缺的是哪项权限，卡住的同步请求不再把首页拖成永久骨架，GitHub 登录的授权范围也写在了授权说明里。
>
> **Theme**: Less noise, fewer dead waits, and sync failures that name the fix — duplicated and self-explaining copy is gone, a failing sync says which permission is missing, a hung sync request no longer leaves the home page stuck on its skeleton, and the GitHub sign-in scope is stated up front.

### 🔧 变更 · Changed

- **首页与产物库打开更快**：读取同步状态时不再顺带跑「领先提交数 / 未提交改动 / 远端快照数」那三项工作副本统计 —— 只有同步页用得上它们，其余页面改用按需查询，10 秒内重复读取直接复用结果。
  **Faster home page and library**: reading sync status no longer drags along the work-copy backlog scan (commits ahead, uncommitted changes, remote snapshot count) that only the sync page shows; other pages ask for it on demand and reuse a result within 10 seconds.

- **整个界面做了一轮「删文案」体检**：重复的页面标题、复述按钮功能的悬浮说明、只用来填充版面的提示语都已删除 —— 页面标题不再和导航同名，按钮不再用 tooltip 解释自己干什么，「同一件事说两遍」（页脚版本 + 关于页、备份计划卡头与事实行各一枚同款徽章、详情里再列一遍行内已有的大小与时间）也只留一处。
  **The whole UI went through a copy audit**: duplicated page titles, tooltips that restate what a button already says, and filler hints are gone — page names no longer repeat the navigation tab, buttons no longer explain themselves on hover, and one fact is stated once (footer version vs. About page, duplicate badges on the backup-schedule card, size/time listed again inside a row's details).

- **删掉文字的地方改用结构表达**：未读取的分区改成「状态徽章 + 重试按钮」而不是一句说明；分类标签由分组标题承担；计数改成徽章行；会造成后果的选项把后果写在控件名上（回滚点开关旁给「立即生效」，而不是一段解释）。首页工具栏删掉了与状态条、侧栏重复的那颗「远程同步」。
  **Where text was removed, structure took over**: an unread section now shows a status badge plus a retry button instead of a sentence, category tags are carried by group headings, counts became badge rows, and consequential options put their effect in the control itself (the rollback-point switch now has an "Apply now" button instead of a paragraph). The home toolbar's duplicate "Remote sync" button — the status strip and sidebar already reach it — is gone.

- **必要说明一字未删**：不可逆操作与数据丢失提示、权限与费用披露、错误与校验反馈、无障碍名称、禁用原因悬停说明全部保留；只是把「能由界面本身说清」的那些删掉。
  **Nothing necessary was removed**: irreversible-action and data-loss warnings, permission and cost disclosures, error and validation feedback, accessible names, and disabled-reason tooltips all stay — only the parts the interface itself can say were removed.

- **GitHub 登录的授权范围现在写清楚了**：点「使用 GitHub 登录」时，GitHub 给的是你**整个账号**的授权 —— OAuth App 收窄不到单个仓库，组织仓库还要组织管理员批准。授权说明里现在明说这一点，并给出「只想授权一个仓库」的具体做法：改用细粒度 PAT，Repository access 选 Only select repositories、Permissions → Contents 设为 Read and write。
  **The scope of GitHub sign-in is now stated up front**: "Sign in with GitHub" grants access to your **whole account** — an OAuth App cannot be narrowed to a single repository, and organization repositories additionally need an org admin approval. The authorization hint now says so, and spells out how to authorize just one repository instead: use a fine-grained PAT with Repository access = Only select repositories and Permissions → Contents = Read and write.

### 🐛 修复 · Fixed

- **细粒度令牌权限不足时说清缺的是哪一项**：只勾了 Administration 而没勾 Contents 的细粒度 PAT，以前同步只会甩出 git 原文「remote: Write access to repository not granted / 403」，看着像令牌坏了、换个令牌依然 403；现在直接告诉你要补的是 Contents: Read and write，Administration 不够用。「测试连接」也会顺带说明它只验证了「能读」，写权限属于另一项授权。
  **A missing permission is now named instead of leaking git's raw 403**: a fine-grained PAT with Administration but without Contents used to fail with git's own "remote: Write access to repository not granted / 403" — which reads like a broken token, so users recreated it and got 403 again. The message now says the missing permission is Contents: Read and write and that Administration alone is not enough. "Test connection" also notes it only verifies read access, while pushing needs a separate write grant.

- **新建仓库的第一次同步不再报「同步失败」**：远端一个快照都没有时（新建的空仓库正是这个状态），以前弹红色「一键同步失败：远端无快照」，看着像通道坏了；现在给的是提示而非报错 —— 这是首次同步，先在同步页点「推送到远端」创建第一个快照，之后才能拉取。
  **The first sync of a new repository no longer reports a failure**: with zero snapshots on the remote (exactly what a freshly created repository looks like), the panel used to raise a red "one-click sync failed: no remote snapshots" as if the channel were broken. It is now a hint, not an error: this is the first sync — press "Push to remote" to create the first snapshot, and pulling works from then on.

- **同步状态读不出来时，首页不再一直转圈**：同步状态一旦卡住不返回，以前整页骨架会一直挂着等它（默认 5 分钟）。现在首屏只等备份文件、快照、备份计划与活动记录这四个毫秒级请求，同步状态单独加载、最多等 30 秒；超时就把状态条里那一段标成「读取超时」，不再留空让人以为「没配置」。读取同步状态的接口本身也加了 10 秒预算，超时会明确回「同步状态读取超时」，而不是让请求永远悬着。
  **The home page no longer spins forever when sync status cannot be read**: a stalled sync-status request used to hold the whole page on skeletons (up to the 5-minute default). The first paint now waits only for the four millisecond-level requests — backup files, snapshots, backup schedule, activity — while sync status loads on its own for at most 30 seconds; on timeout that one segment honestly reads "Timed out" instead of staying blank as if nothing were configured. The endpoint itself also got a 10-second budget and now answers with an explicit timeout error instead of leaving the request hanging.

## [0.1.84] - 2026-10-25

> **本版主题**：**这一版只治两处「你什么都没做、它却动了」——自动同步不再每分钟空推一次把远端堆满快照，恢复也不再因为目标目录还没创建就判成路径越界**
>
> **Theme**: **Two false alarms fixed — auto-sync no longer pushes an empty snapshot every minute, and restore no longer treats a not-yet-created home as a path escape**

### 🐛 修复 · Fixed

- **自动同步只在配置真的变了的时候才推送**：插件的同步/备份计划里会记录「上次运行时间 / 上次结果」这类执行记录，以前它们也被算进「本地有没有改动」，于是你什么都没改，同步页的「最近活动」也每分钟冒出一条「自动同步 push (git) 成功」，远端仓库跟着堆满内容几乎相同的快照。现在执行记录不参与比对、也不会随快照上传，只有真的改了配置（加 skill、装/删插件、改设置）才会推一次。
  **Auto-sync now pushes only when your configuration actually changed**: the plugin's own sync/backup schedules store run records (last run time, last result), and those used to count as "local changes" — so with nothing touched, the sync activity list showed a new "auto-sync push (git) succeeded" every minute and the remote repo filled up with near-identical snapshots. Run records are now excluded from comparison and from uploaded snapshots, so a push happens only when configuration really changed (new skill, plugin install/remove, settings edit).

- **恢复不再把「目标目录还不存在」误判成路径越界**：当 `$DSH_HOME` 尚未创建、而它所在的路径里带符号链接 / junction（macOS 的 `/var`、Windows 的 8.3 短名）时，恢复计划会把本来合法的目标判成越界、直接一个字节都不写（错误信息「路径越界」）。现在 home 侧也按「最近存在的祖先目录 + 剩余段」解析真实路径，两侧比较回到同一坐标系。
  **Restore no longer calls a not-yet-created home an out-of-bounds path**: when `$DSH_HOME` does not exist yet and its path passes through a symlink or junction (macOS `/var`, Windows 8.3 short names), the restore plan rejected legitimate targets as path escapes and wrote nothing. The home side is now resolved the same way (nearest existing ancestor plus the remaining segments), so both sides compare in one coordinate system.

## [0.1.83] - 2026-10-24

> **本版主题**：**这一版专治「点了之后没反应」——产物库的行内动作、迁移历史的刷新，以及全站按钮忙起来的时候都会立刻告诉你正在做什么，而且不再把按钮名换成孤零零一个圈**
>
> **Theme**: **This release is about visible progress — artifact-row actions, history refresh and buttons across the app now show right away that they are working, and they keep their label instead of collapsing into a lone spinner**

### 🔧 变更 · Changed

- **产物库的行内操作现在会自己转圈**：点「恢复 / 导入 / 拉取 / 下载 / 迁移前咨询」或行尾「更多」里的动作后，那颗按钮立刻进入加载态（藏在「更多」里的动作会把「更多」换成该动作名 + 转圈），同一行的其余动作同时变灰；删除确认弹窗在真正删完前也保持加载态，点重复了不会再删一遍。
  **Artifact rows now show their own progress**: after picking «restore / import / pull / download / migration check» or any action inside the row's «more» menu, the button that was pressed turns into a loading state right away (an action hidden in «more» replaces that trigger with the action's name plus a spinner) while the row's other actions grey out; the delete confirmation stays in a loading state until the delete actually finishes, so a double click can no longer delete twice.
- **按钮加载时不再把文案吞掉**：备份、导出、上架/上传、刷新快照、同步推送、市场下载等按钮在加载中保留按钮名并同时转圈（以前个别按钮忙起来只剩一个圈，看不出点的是哪个动作），读屏软件也能听到「正忙」。
  **Buttons keep their label while loading**: backup, export, upload/listing, snapshot refresh, push and market download no longer lose their text while busy — the button name stays next to the spinner, and screen readers now hear the busy state.
- **刷新迁移历史不再把清单打回骨架**：「刷新」按钮自己转圈，已加载的记录与筛选结果留在原地；刷新失败也只弹一条提示，旧列表不消失。
  **Refreshing the migration history no longer blanks the list**: the «Refresh» button spins in place and the loaded records and filters stay on screen; a failed refresh only shows a toast instead of wiping the list.

## [0.1.82] - 2026-10-24

> **本版主题**：**这一版把「同时干两件事」招来的失败整条收掉：同步、市场与恢复不再互相踩脚，出错时会写清到底哪一步失败；阿里云 OSS 改成按官方算法签名，打开备份页也不再偷偷改你的插件开关**
>
> **Theme**: **This release removes the whole class of failures caused by doing two things at once: sync, market and recovery no longer trip over each other and failures now say which step broke; Aliyun OSS signs the way the official SDK does, and opening the backup page no longer flips your plugin switches**

### 🐛 修复 · Fixed

- **自动同步不再把配置写入锁进安全模式**：之前自动同步和「同步」页的其他操作（列出远端快照、下载、拉取）会同时驱动同一个本地同步仓库，两次 git pull 撞在一起会让 git 自己报错，而这条报错被当成「状态不可证明」，于是整个配置写入被锁进安全模式、只能人工处理；现在同一同步仓库的所有 git 操作排队执行（多开 DSH 实例也一样），拉取也换成了不会被并发写坏的写法，偶发的一次同步失败最多只是那一轮失败，不会再加锁。
  **Auto sync no longer locks config writes into safe mode**: auto sync and the other Sync-page actions (listing remote snapshots, download, pull) used to drive the same local sync repository at the same time; two concurrent git pulls made git itself fail, that failure was treated as «state cannot be proven», and every config write was locked into safe mode until handled manually. All git work on one sync repository is now queued (also across multiple DSH instances), and pulling no longer uses the concurrent-fragile form, so a one-off failed sync stays a failed round instead of escalating.

- **市场读取与上传不再互相踩脚**：同时打开市场、刷新列表，或者一边读一边上传时，两个动作会同时驱动同一个本地仓库副本，偶尔互相把对方的 git 操作搞失败（表现为市场打不开、或上传直接报错）；现在这些操作排队执行，同一份本地副本不再被并发改动。
  **Market reading and uploads no longer trip over each other**: opening the market, refreshing the list, or uploading while reading used to drive the same local repository copy at once and occasionally break each other's git work (the market failed to open, or the upload errored); those operations are now queued, so one local copy is never touched concurrently.

- **失败原因不再是一行空白**：安全模式下「需要人工处理」的那一行现在会写明到底哪一步失败、失败原因是什么，不再是只有一句「需要人工处理」而没有任何线索。
  **Failure reasons are no longer blank**: the «needs manual handling» row in safe mode now says which step failed and why, instead of a bare «needs manual handling» with no clue.

- **阿里云 OSS 同步真正能连上了**：上一版只改了授权头格式、没对齐官方签名算法，于是从「授权头为空」变成「签名不匹配」；现在按阿里云官方 SDK 的规范路径（路径里始终包含存储桶）与空值参数写法重算签名，填对密钥即可连上。（issue #109）
  **Aliyun OSS sync actually connects now**: the previous release only fixed the authorization header format without matching Aliyun's signing algorithm, which turned «authorization header is empty» into «signature does not match»; signatures now follow the official SDK's canonical path (the bucket is always part of it) and empty-parameter form, so a correct key connects.

- **打开「备份与迁移」不再悄悄改你的插件开关**：查看插件清单、导出预览与自动快照现在都只读文件，不再顺手把档案的挂载清单改回全量；你把某个插件关掉后，不会因为看了一眼备份页就被重新启用。（issue #111）
  **Opening Backup & Migration no longer silently flips your plugin switches**: listing plugins, export previews and automatic snapshots now only read files instead of rewriting the profile's bundle list, so a plugin you turned off is not re-enabled just because you opened the backup page.

- **DSH 内置的挂载层不会再被对账误删**：档案模板常把内置层（如 dsh-base）同时写成依赖行，而对账以前只看档案自己的依赖目录里有没有实体，于是误判「已经不装了」把它从挂载清单移出、下次启动少挂一层；现在内置层在「加回」与「移出」两条路上都跳过。
  **DSH's built-in bundle layers are no longer dropped by the reconcile step**: profile templates often also list built-in layers (such as dsh-base) as dependencies, while the reconcile step only checked whether the profile's own dependency folder had a physical copy — so it wrongly concluded "no longer installed" and removed the layer from the bundle list, costing a layer on the next start; built-in layers are now skipped on both the add-back and the removal path.

- **两条同步通道不会再互相顶掉待补跑的那一轮**：一个通道正在同步时另一个通道的改动或远端探测会各自记下来、等这轮结束逐个补跑，不再只剩最后到的那一个。
  **Two sync channels no longer cancel each other's queued run**: while one channel is syncing, changes or remote checks arriving on another channel are remembered per channel and each gets its own follow-up run instead of only the last one surviving.

- **命令行修会话前会先看 SAFE MODE 与环境锁**：`sessions repair --fix` 现在与救急台用同一道写入门，存在未恢复的配置事务或残留环境锁时直接拒绝并指出出口，不再只看 DSH 有没有在运行。
  **The CLI session repair checks SAFE MODE and the environment lock first**: `sessions repair --fix` now passes the same write gate as the rescue console, so it refuses with a pointer to the way out when an unfinished transaction or a stale lock exists, instead of only checking whether DSH is running.

- **gist 通道并发写不再悄悄吃掉别人刚推的快照**：推送或删除完成后会重新读回索引核对，条目没落上或被别人改过就整轮重做，最多三次；仍不行就明确报「索引冲突」并提示稍后重试，而不是当作成功。
  **Concurrent writes on the gist channel no longer silently drop someone else's fresh snapshot**: after a push or delete the index is read back and verified; if an entry did not land or someone else changed it, the whole round is redone up to three times, and a persistent conflict is reported as "index conflict" with a retry hint instead of being treated as success.

- **快照恢复中途崩溃后能接着做完，但要先逐项证明**：恢复每做完一个动作就登记进度；宿主在恢复途中被杀后，再点一次恢复会先核对「还是同一次恢复、同一个快照、每个目标文件仍是做之前或做之后的样子」，成立就只补做剩下的动作，不成立就明确报出原因并要求先处理，绝不猜着继续。
  **A restore interrupted by a crash can be finished by clicking restore again, once it proves it is safe**: progress is recorded action by action; after the host is killed mid-restore, the next attempt first verifies that it is the same restore on the same snapshot and that every target still matches either its pre-restore or post-restore state. Only then does it perform just the remaining actions, and otherwise it explains why it refused instead of guessing.

### 🔐 安全 · Security

- **回滚点不再把凭证类文件写成明文副本**：`.env`、私钥、`credentials`/`secrets` 一类文件不再被采集进回滚点，而是记为「敏感跳过」并出现在跳过清单里；这些文件因此也不会被「回退到留点前」删除或改写。
  **Rollback points no longer materialize credential files as plaintext copies**: `.env` files, private keys and `credentials`/`secrets` style files are no longer captured into rollback points; they show up on the skipped list instead, and rollback will neither delete nor rewrite them.

### 🔧 变更 · Changed

- **快照恢复的「恢复前备份」改为每次一个目录**：重跑同一次恢复不再覆盖上一次的反悔副本，命令行与界面看到同一个位置，出问题可挑对应那次回到恢复前状态。
  **The pre-restore backup of a snapshot restore now gets its own directory per run**: re-running a restore no longer overwrites the previous undo copy, the CLI and the UI point at the same place, and you can pick the run you want to roll back to.

## [0.1.81] - 2026-10-22

> **本版主题**：**加密同步的共同基线不再因为「换了条落地路径」就退回明文散文件 —— 加密快照无论是推送上去还是拉取下来，留下的可三方比较的基线都只以密文形态落盘；拿不到密码时宁可不留基线，也不会把明文写出到磁盘**
>
> **Theme**: **The common baseline used by encrypted sync no longer degrades into plaintext files just because the changes landed through a different path: whether an encrypted snapshot was pushed up or pulled down, the baseline kept for three-way comparison stays encrypted on disk, and when no password is available it is not kept at all rather than written out in plaintext**

### 🐛 修复 · Fixed

- **加密同步拉取落地后也留密文基线**：以前只有「推送上去」会留可三方比较的基线，「拉取 / 一键同步」落地的那份仍是明文散文件；现在两条路径都只落密文，密码不对或缺失时索性不留，下一轮退回两边比较，不会再出现「看起来开了加密、磁盘上却有明文副本」的情况。（issue #107）
  **Pulled encrypted sync keeps an encrypted baseline too**: previously only an upload left a baseline usable for three-way comparison, while the one written when pulling or one-click syncing landed was still plaintext on disk; both paths now keep it encrypted only, and when the password is missing or wrong the baseline is simply not kept — the next round falls back to a two-way comparison instead of leaving plaintext copies around while encryption is supposedly on. (issue #107)

## [0.1.80] - 2026-10-22

> **本版主题**：**这一版修掉五处「看着像你不会用、其实是它自己出错」的地方：加密同步不再每轮逼你手动裁决、冲突拍完板就能执行合并、反向代理挂在子路径下不再误报「插件未安装」，阿里云 OSS 与 gist 两条同步通道也终于能真正连上**
>
> **Theme**: **This release fixes five places that looked like user error but were ours: encrypted sync no longer demands a manual decision every round, a fully-decided merge can be applied, a reverse-proxied sub-path deployment no longer reports the plugin as missing, and both Aliyun OSS and gist channels now actually connect**

### 🐛 修复 · Fixed

- **加密同步不再每轮都要求你手动裁决**：开启加密快照后也会留下用于三方比较的共同基线，密码正确时能自动合并的改动会自己合上，不再把两边都没动过的分区也报成冲突；密码缺失或不对时退回两边比较，不会因此中断同步。（issue #107）
  **Encrypted sync no longer asks you to decide every single round**: encrypted snapshots now keep a common baseline too, so with the right password the automatically mergeable changes just merge and untouched sections are no longer reported as conflicts; a missing or wrong password falls back to a two-way comparison instead of breaking the sync.

- **冲突全部裁决完就能执行合并**：以前「没有可自动合并的分区、全是冲突」时执行按钮一直灰着，现在逐个拍板后就能点；「已裁决」与「可自动应用」分开表述，不再互相冒充。（issue #106）
  **A merge can be applied once every conflict is decided**: the apply button used to stay disabled whenever nothing could be merged automatically and everything was a conflict; now it enables as soon as you have decided each item, and the summary tells decided items and auto-applicable items apart.

- **反向代理挂在子路径下也能正常用**：面板的接口地址改为跟随页面实际所在路径，`/app/dsh/` 这类前缀不再丢失；路径没命中时提示「接口路径未命中」并给出实际请求前缀，不再误报「插件未安装」。（issue #108）
  **Works behind a reverse proxy on a sub-path**: the panel's API base now follows the path the page is actually served from, so an `/app/dsh/`-style prefix is no longer dropped; when a path does not hit the API it says so and shows the prefix it used instead of claiming the plugin is not installed.

- **阿里云 OSS 同步能连上了**：授权头改为按阿里云官方格式逐字组装，不再带多余空格与空的附加头段，填对密钥后不会再被回 «Authorization header value is empty»。（issue #109）
  **Aliyun OSS sync connects**: the authorization header is now built exactly as Aliyun's own SDKs do it (no stray spaces, no empty additional-headers segment), so a correct key no longer comes back as «Authorization header value is empty».

- **gist 通道不再被拒**：GitHub 的 gist 接口不接受任何条件请求头，上传与删除都不再携带，之前每次推送都失败的情况消失（代价是 gist 通道没有并发写保护，多设备同时写请改用 git / WebDAV / S3）。（issue #110）
  **The gist channel is no longer rejected**: GitHub's gist endpoint refuses conditional request headers, so uploads and deletes no longer send them and pushes stop failing (the trade-off is no concurrent-write protection on gist — use git, WebDAV or S3 if several devices write at once).

## [0.1.79] - 2026-10-22

> **本版主题**：**这一版让「回退」和「同步」都变得可以放心依赖 —— 回退不再误伤别的对话改过的文件、也不再改写换行符与编码；同步能一键自检、两台设备同时写不再互相覆盖、改完就同步；从 Claude Code 迁移会连同项目级与插件里的东西一起带过来，导出时每个分区都能展开逐条勾选**
>
> **Theme**: **This release makes both rollback and sync safe to lean on: rollback no longer touches files that other conversations changed and no longer rewrites line endings or encodings; sync self-checks with one click, stops two devices from clobbering each other and fires the moment you change something; migrating from Claude Code now brings project-level and plugin-provided pieces along, and the export picker lets you expand every section for item-by-item selection**

### 🆕 新增 · Added

- **用 MCP 连接器配的服务器现在会随备份走**：以前这 4 个连接的配置根本进不了备份包（MCP 分区只认旧的补丁行），现在会跟 MCP 分区一起导出——地址、参数、开关与普通请求头照原样保留，令牌、密钥、带凭据的 URL 查询参数一律替换成占位符；导入时按连接合进目标机、先自动留好可回滚的快照，并明确提示要重启 DSH 才生效，需要重填凭据的连接只列在清单里而不会被写成一个起不来的服务器。
  **MCP servers configured through connectors now travel with your backups**: those connections used to be absent from the bundle entirely (the MCP section only knew about legacy patch lines); they now export alongside it with endpoints, arguments, switches and ordinary headers unchanged while tokens, keys and credential-bearing URL parameters become placeholders, import merges them into the target per connection with a rollback snapshot taken first, tells you plainly that DSH must restart to apply, and lists connections needing credentials instead of writing a server that cannot start.

- **导出时每个分区都能展开、逐条勾选**：以前只有插件、技能、会话这类「文件型」分区能展开，设置项、模型供应商、MCP 服务器、提示词与凭据清单只能整块勾选；现在它们也能逐条展开取舍，勾掉的不会跟着走（模型供应商会按你的勾选收窄写回内容），收起后仍可一键全选整块。
  **Every section in the export picker can now expand for item-by-item selection**: sections that used to be all-or-nothing (settings, model providers, MCP servers, prompts and the credential list) now expand into individual items you can pick or leave out — what you uncheck no longer travels along (model providers narrow their written-back content to your picks) — and collapsing still lets you take the whole block in one click.

- **同步页可以「测试连接」**：不执行任何同步就能只读自检当前通道（凭据、端点、目标容器、远端目录），失败时直接给出可执行的下一步（例如告诉你区域该填哪个值），不用再靠猜；四条通道都可自检 —— git 会只读核对远端可达与凭据是否被接受（不拉取、不改本地任何东西）。某条通道确实不提供自检时按中性提示说明（是能力边界，不是「操作失败」），绝不显示一个假的「连接正常」。
  **A "Test connection" button in the sync page**: a read-only self-check of the current channel (credentials, endpoint, target container, remote folder) without running any sync, and failures come with an actionable next step (for example which region value to use) instead of guesswork. Channels that cannot self-check say so honestly rather than showing a fake "connection OK".
- **同步历史里能看出快照是哪台机器推的**：历史条目现在带设备名（同一台设备换过主机名也认得出），多台机器互相推送时不再分不清来源。
  **Sync history now shows which machine pushed a snapshot**: history entries carry the device name (the same device is still recognized after a hostname change), so multi-device pushes are no longer indistinguishable.
- **同步前可以逐项看清单、逐项拍板**：改动本机之前先只读预览每个分区会发生什么——本机值、远端值与共同祖先并排对比，标明哪些改动能自动合并、哪些必须你决定；你可以对每个分区选择「保留本机 / 采用远端 / 采用自动合并 / 暂不处理」，没处理完的冲突会一直留着并在下次同步继续出现，不会被悄悄咽下去。
  **Review and decide each merge item before anything changes**: a read-only preview shows, per section, the local, remote and common-ancestor values side by side, marks what can be merged automatically and what needs your call, and lets you choose per section between keeping local, taking remote, taking the automatic merge or leaving it for later — unresolved conflicts stay listed and come back on the next sync instead of being silently dropped.
- **从 Claude Code 迁移时会连同项目级与插件里的东西一起带过来**：项目级 `CLAUDE.md`/`CLAUDE.local.md` 与不带作用域的规则文件并入全局指令，项目与插件里的 MCP 服务、插件自带的 Skills 一并进包；来源 agent、读到过哪些位置、扫过哪些项目根、带了哪些插件与哪几类内容被跳过，会写进备份包本身，事后能核对这个包到底从哪来。
  **Migrating from Claude Code now brings project-level and plugin-provided pieces along**: project `CLAUDE.md`/`CLAUDE.local.md` and unscoped rule files are merged into the global instructions, while MCP servers and plugin-bundled Skills from projects and plugins are packed too; the source agent, the locations that were read, the project roots scanned, the plugins carried and the categories skipped are recorded inside the bundle, so you can audit where a package really came from.
- **Claude Code 的插件与设置不再「不声不响地没搬」**：插件（含 marketplace 来源与版本）、子代理定义、权限规则、hooks 事件、设置的其余顶层键、带作用域的规则文件现在逐条报告「没搬 / 为什么」，并明确说明插件代码不会被复制、hook 更不会被执行。
  **Claude Code plugins and settings no longer go missing silently**: plugins (with marketplace source and version), subagent definitions, permission rules, hook events, other top-level settings keys and scoped rule files are each reported as "not migrated, and why", and it is stated plainly that plugin code is not copied and hooks are never executed.

### 🔧 变更 · Changed

- **两台设备同时同步远端时不再互相覆盖**：写入前会核对远端是否已被别人改过，一旦发现就把这次写入停在写任何东西之前并明确提示重跑，绝不静默丢掉别人刚推的快照。
  **Two devices syncing at the same time no longer overwrite each other**: the write checks whether the remote changed since it was read, and if it did the sync stops before writing anything and asks you to run it again, instead of silently dropping a snapshot someone else just pushed.
- **首次同步不再要求你先手工建好网盘目录（WebDAV）**：目标目录（含多级）不存在时会自动创建，创建了哪一层也会如实告诉你；对象存储（S3/OSS/COS/MinIO/Kodo）与 Gist 仍按各自语义处理，不会替你新建桶或 Gist。
  **First sync no longer asks you to create the WebDAV folder by hand**: missing target folders (including nested ones) are created automatically, and which levels were created is reported honestly; object storage (S3/OSS/COS/MinIO/Kodo) and Gist keep their own semantics and never create a bucket or a Gist for you.
- **跨机同步不再把本机的 pnpm 缓存 / 存储位置带到别的机器**：导出时这些机器专属设置会被剥离（并在你的确认列表里可见），恢复时保留目标机自己原有的设置。
  **Cross-machine sync no longer carries this machine's pnpm cache/store locations to another machine**: those machine-specific settings are stripped on export (and shown in your confirmation list), while the target machine keeps its own settings.
- **自动合并升级为真正的三方合并**：两台设备改了同一个配置分区里的不同键、或同一个文本文件的不同行时，两边改动现在会同时保留，不再整段变成冲突等你裁决；只有改到同一处才需要决定。
  **Automatic merging is now a real three-way merge**: when two devices change different keys of the same section, or different lines of the same text file, both changes are kept instead of the whole section turning into a conflict; only edits to the same spot need a decision.

- **同一份 Claude Code 数据重复导入不再产生重复副本**：会话日志的生成时间改为确定性回落，第二次导入同一来源会被判成「内容相同，跳过」，而不是让你逐条裁决冲突。
  **Importing the same Claude Code data twice no longer creates duplicates**: session logs now fall back to a deterministic timestamp, so a second import of the same source is judged "identical content, skipped" instead of asking you to resolve conflicts item by item.

- **点「一键同步」后立刻看得到它在动**：从点击那一刻起按钮进入加载态并说明正在做什么（先「正在检查远端变更」，确认要同步后再转「正在同步」），卡片上同时出现一条不定态进度条；原先最慢的那几秒（拉远端快照比差异）完全没有反馈，容易被当成没点上而反复点。
  **Clicking "one-click sync" now visibly reacts right away**: the button enters its loading state the moment you click and says what it is doing (first "checking remote changes", then "syncing" once it proceeds), with an indeterminate progress bar on the card — previously the slowest few seconds (fetching the remote snapshot to diff) gave no feedback at all and looked like the click was lost.
- **远程合并弹窗重新设计，一眼看出「哪里需要你决定」**：顶部四个指标（可自动应用 / 待裁决 / 冲突 / 无变化）用颜色区分轻重，每个分区改成一张卡片、冲突只保留必要信息，批量裁决收到工具栏，裁决进度与「执行合并」固定在弹窗底部；分区再多也在弹窗内滚动，不必滚到正文最底部找按钮。
  **The remote-merge dialog is redesigned so what needs your decision is obvious at a glance**: four color-coded counters on top (auto-applicable / needs review / conflicts / no change), one card per section with only the necessary conflict detail, bulk decisions in the toolbar, and the decision progress plus "apply merge" pinned in the dialog footer, so long lists scroll inside the dialog instead of pushing the button out of reach.

- **合并弹窗里「采用自动合并」只出现在真的能自动合并的分区上**：以前它对每个分区都显示、对冲突分区永远点不动，看起来像坏了；现在没有自动合并结果的分区不显示这个按钮，「全部采用自动合并」也只在至少一个分区可用时出现。
  **"Take the automatic merge" now appears only where there is an automatic result to take**: it used to be shown on every section and stayed permanently disabled where a section conflicts, which looked broken; sections without an automatic result no longer show the button, and the bulk "take all automatic merges" shows up only when at least one section qualifies.
- **合并弹窗不再有「跳过」，冲突就是「留到下次」**：原来的「跳过」既没解决冲突、又与什么都不点完全等价，容易让人以为已经处理过；批量里的「仅处理无冲突项」也改成同一件事的直白说法「冲突留到下次」，只把待裁决的分区留在原处，弹窗底部如实说明还有几个分区这次不会应用。
  **The merge dialog no longer has a "skip" action — conflicts are simply left for the next sync**: skipping resolved nothing and was equivalent to not choosing at all, yet it looked like the conflict had been handled; the bulk "only handle conflict-free items" button is now the plain-spoken "leave conflicts for next sync", and the footer states how many sections this run will not apply.

- **加载时先看到「即将出现的内容」，不再只剩一个转圈**：产物库列表、首页状态条与最近活动、恢复台扫描、导入与迁移咨询、备份查看、回退点、更新说明与发布说明这些页面、弹窗与面板的首次加载，都改成与真实内容同形状的骨架占位，行高对齐后数据到货不再整页跳变；按钮里与读取遮罩中的进行中反馈仍保留转圈（那里没有布局轮廓可给）。
  **Loading now shows the shape of what is coming instead of a lone spinner**: first loads inside the library list, the home status strip and recent activity, recovery scans, import and migration consultations, backup inspection, rollback points, update notes and release notes all render skeleton placeholders shaped like the real content, and with row heights matched the page no longer jumps when data arrives; in-button and read-mask progress still uses the spinner, where there is no layout to outline.

- **自动同步不再干等定时器：改完就同步**：本机一改配置（设置、提示词、插件清单与补丁、档案清单、技能与预设、指令文件等），一两秒内就会自动起一轮同步；远端也按独立节奏检查新快照（缺省 60 秒，可自行调整，最短 15 秒、最长 1 小时），原来的间隔设置退居兜底；一轮还没跑完时不会自己触发自己，改完再接上下一轮。
  **Auto sync no longer waits for the timer — it fires as soon as you change something**: editing local config (settings, prompts, plugin lists and patches, profile manifests, skills and presets, instruction files) starts a sync round within a second or two, and the remote is checked for new snapshots on its own cadence (60 seconds by default, adjustable from 15 seconds to an hour), with the old interval kept as a fallback; a round in progress never triggers itself, and the next one follows as soon as it finishes.
- **中风险分区（插件与 MCP）不再一律挂着等你裁决**：远端单边改动会自动落到本机；想更保守可以把自动落盘收窄成「只自动应用低风险」。高风险分区（会话、密钥、插件数据、本机凭据状态、插件文件）仍然永不自动。
  **Medium-risk sections (plugins and MCP) no longer sit waiting for your decision**: one-sided remote changes are applied locally by default, and you can tighten it to "only low-risk" if you prefer; high-risk sections (sessions, secrets, plugin data, local credential status, plugin files) are still never automatic.
- **真的改到同一处时按「保留本机并推上去」处理**：不再整轮挂起等人工裁决，本机内容会推成远端最新，被覆盖的远端旧快照仍留在远端历史里可回滚，卡片上如实写明本轮是「保留本机」的部分结果；想每次都由你决定可以切回「每次问我」。
  **When both sides really changed the same spot, local wins and is pushed up**: the round no longer stalls waiting for a manual decision — your local content becomes the latest remote, the overwritten remote snapshot stays in remote history for rollback, and the card states plainly that this round kept local changes; switch back to "ask me every time" if you want to make the call yourself.
- **自动同步一轮只拉取远端一次**：此前每轮会重复拉两次，现在网络往返与远端压力减半（按缺省 60 秒检查，从每天约 2880 次降到约 1440 次）。
  **An auto-sync round now fetches the remote once instead of twice**: network round-trips and remote load are halved (about 1440 instead of 2880 per day at the default 60-second check).

### 🐛 修复 · Fixed

- **MCP 分区不再恒显示 0 个**：在选择导出内容时，用 MCP 连接器配好的服务器以前一律算「0 个、26 B」的空数组，现在如实计入条目数与体积。
  **The MCP section no longer always shows zero**: when picking what to export, servers configured through MCP connectors used to count as an empty array ("0 items, 26 B") and are now counted honestly in both item count and size.

- **远程合并弹窗打开时不再抖动或形变**：入场动画改为纯淡入、不再做位移；带内滚列表的弹窗也不会因为滚动条在动画中途出现而横向跳一下。
  **The remote-merge dialog no longer shudders or distorts as it opens**: its entrance is now a plain fade with no movement, and dialogs with inner scroll areas no longer jump sideways when the scrollbar appears mid-animation.
- **Claude Code 的子代理对话不再被混进主对话**：带 `isSidechain` 的记录改为跳过并计数上报，此前它们会被当成普通消息写进正文。
  **Claude Code subagent conversations are no longer mixed into the main one**: records marked `isSidechain` are skipped and counted, where they used to be written into the transcript as ordinary messages.
- **Claude Code 配置目录被 `CLAUDE_CONFIG_DIR` 挪走后，导入会真的去读那个目录**：并在报告里注明「位置被环境变量覆盖」，此前会读默认位置、甚至判定为「没安装」。
  **When Claude Code's config directory is moved via `CLAUDE_CONFIG_DIR`, the import now reads it**: the report states that the location was overridden by an environment variable, where it used to read the default location or even report Claude Code as not installed.
- **Claude Code 会话与技能被静默丢掉的几种情况已变得可见**：会话文件数超过上限、技能目录是符号链接、会话记录里的 sessionId 与文件名不一致、推理内容无法承载——都会报出来，而不是悄悄少一块。
  **Several silent drops in the Claude Code import are now visible**: exceeding the session-file cap, a symlinked skill directory, a session record whose `sessionId` disagrees with the file name, and reasoning content that cannot be represented are all reported instead of quietly disappearing.
- **同步一次成功后不再反复报同一个冲突**：合并完成时同步基线按「本机实际落地的内容」记录，配置项内部的版本号自增不会再让下一轮把同一处判成新冲突。
  **A successful sync no longer keeps reporting the same conflict**: the sync baseline is recorded from what actually landed on this machine, so internal revision bumps no longer make the next round treat the same spot as newly changed.
- **被破坏的远端快照内容不再被原样写进本机配置**：分区数据形状不对（例如被外部工具改成一段字符串）时，现在会判为冲突并把原始内容留在裁决界面供你核对，而不是默默采用。
  **Damaged remote snapshot content is no longer written into your local config as-is**: when a section's data has the wrong shape (for example a string where an object was expected), it is reported as a conflict with the raw values kept for review instead of being adopted silently.
- **回退不再误伤别的对话，也不再覆盖「不知道是谁改的」内容**：同一工作区里对话 A 改了文件、对话 B 又接着改，回退 A 时只撤销 A 那一部分、B 的改动逐字保留；如果某处改动无法判定属于哪个对话（例如会话结束之后被手工改过、或文件被删掉后又被重建），回退会**一个字节都不写**并把该文件列出来让你决定，绝不再按「覆盖回记录版本」了事。先回退 A 再回退 B 时，A 的改动不会复活，B 的改动也不会丢。
  **Rewinding a conversation no longer damages other conversations, and never overwrites content it cannot attribute**: in the same workspace, if conversation A changed a file and conversation B then changed it further, rewinding A now undoes only A's part and keeps every byte of B's. When a change cannot be attributed (for example the file was edited by hand after the session went quiet, or was deleted and later recreated), the rewind writes **nothing** and lists that file for you to decide — it no longer falls back to "restore the recorded version". A then B: A's edit does not come back and B's edit is not lost.
- **回退后文件的换行符与编码不再被改写**：CRLF 文件不再被整份折成 LF；GBK / Latin-1 等非 UTF-8 文件里的非法字节不再被替换成 `\uFFFD`（此前会真的写坏文件内容）。
  **Line endings and encodings survive a rewind**: a CRLF file is no longer rewritten with LF, and invalid bytes inside non-UTF-8 files (GBK, Latin-1) are no longer turned into `\uFFFD` — which used to corrupt the file for real.
- **「有文件没能回退」不再被说成「没有东西可回退」**：因为两侧改到同一处、或无法判定归属而跳过的文件，现在会连同原因与路径逐条列出来，整体结论也不再显示成「已恢复」。
  **"Some files were not rewound" is no longer reported as "there was nothing to restore"**: files skipped because both sides changed the same spot, or because they could not be attributed, are now listed with the reason and the path, and the overall result no longer claims a clean restore.
- **同步导入升级插件时按备份里记录的确切版本安装**：装完会回读实际安装到的版本，没装到目标版本时直接说明原因并附一条可复制的精确安装命令，不再报「已触发更新」而版本其实一字未变。（issue #101）
  **Plugin upgrades during a sync import now install the exact version recorded in the backup**: the version actually installed is read back afterwards, and when it does not match you get the reason plus a ready-to-copy install command instead of an "update triggered" message while the version stayed the same. (issue #101)
- **插件自带的技能不再被打进备份**：这类技能的脚本与资源不随包走、副本必然残缺，于是不再导出；旧备份里的这类副本在导入时跳过并说明原因，不再与插件自带的版本互相抢生效。（issue #102）
  **Skills provided by a plugin are no longer packed into backups**: their scripts and assets cannot travel with the package, so the copy would always be incomplete and is no longer exported; such copies in older backups are skipped during import with the reason stated, instead of competing with the plugin's own version. (issue #102)
- **git 同步不再因为本机全局 git 配置里设过用户名而报「读不到密码」**：内置账号（oauth2）现在会显式带上，凭据库按用户名查找时不会再被全局配置里的另一个名字顶掉；市场里以 git 源安装插件走的也是这条路，一并修好。（issue #103）
  **Git sync no longer fails with "could not read Password" because your global git config already sets a username**: the built-in account (oauth2) is now passed explicitly, so the credential-store lookup is no longer overridden by another name in your global config; installing plugins from a git source in the marketplace uses the same path and is fixed too. (issue #103)
- **换了同步仓库、或远端历史被重写之后，工作副本不再只剩「重新克隆」一条路**：同步页新增「采纳远端历史」，把当前仓库地址的历史合并进本机工作副本 —— 本地提交一条都不会被改写、合并后还能用 git revert 撤回，发生冲突时自动撤销这次合并把工作副本还原（此前只能重新克隆，未推送的本地提交直接丢）；远端顶层看起来不是本插件的同步仓库时直接拒绝合并。（issue #104）
  **After swapping the sync repository, or when the remote history was rewritten, the working copy is no longer stuck with "clone again"**: a new "adopt remote history" action merges the history at the configured address into the local working copy — no local commit is rewritten, the merge can be undone with git revert, and a conflict aborts the merge and restores the previous state (previously re-cloning was the only way out, throwing away unpushed local commits). If the remote root does not look like this plugin's sync repository, the merge is refused. (issue #104)
- **自动同步卡片不再把很久以前那次的错误当成「本次运行结果」一直显示**：错误原文只在「本轮确实失败」时出现，改配置或勾选开关也不会再把旧错误写实；连续失败的通知只进同步历史与日志，不再冒充运行信息。（issue #105）
  **The auto-sync card no longer keeps showing a long-past failure as if it were the latest run's result**: the error text appears only when the latest run actually failed, toggling settings no longer pins an old error in place, and consecutive-failure notifications go to the sync history and logs instead of masquerading as run info. (issue #105)
- **正在正常执行的操作不再被当成「未完成的恢复事项」**：自动同步推送进行中时，恢复页不再冒出「已进入安全模式」的假警报，也不再给出一个永远点不动的「执行恢复」；这类操作单独列成「正在执行的操作」，结束后自己消失。（issue #87）
  **A running operation is no longer mistaken for an unfinished recovery item**: while an auto-sync push is in progress the recovery page stops raising a false "safe mode active" alert and stops offering a permanently greyed-out "Run recovery"; such operations are listed separately as running and disappear when they finish. (issue #87)
- **恢复页不再给一个没有任何解释的灰色按钮**：点不动「执行恢复」时会直接说明原因（这次操作没有绑定可信恢复快照、或被判定为需要人工处理），正在进行中的操作还会提示「等它结束再处理」，而不是让人反复重试、反复撞上「另一个任务正在运行」。
  **The recovery page no longer leaves a greyed-out button unexplained**: when "Run recovery" cannot be used it now states the reason (the operation has no trusted snapshot, or it needs manual handling), and for an operation that is still running it tells you to wait for it to finish instead of letting you hit "another task is running" over and over.
- **恢复事项的提示文案改说真话**：只有写操作真的被暂停时才写「已进入安全模式」，仅仅是残留锁或中断的复制时改为「存在需要处理的恢复事项」，不再把「有事项待处理」和「写操作被冻结」说成同一件事。
  **Recovery wording now matches reality**: "safe mode active" is shown only when config-modifying writes really are paused; for a stale lock or an interrupted copy the page says recovery items need handling instead of conflating "something needs attention" with "writes are frozen".
- **已成功的操作在台账里不再停在「计划中」**：外部步骤（例如推送到远端）成功后会被标记为已完成并记下完成时间，事后看历史能分清「已经跑完」和「根本没跑」。
  **Succeeded operations no longer sit in the ledger as "planned"**: an external step (such as a push to the remote) is marked done with its completion time once it succeeds, so the history distinguishes "actually ran" from "never ran".
- **同步页现在会告诉你「本地还有多少提交没上传、远端到底有几个快照」**：工作副本卡上直接显示这两个数，本地领先却从未成功上传过快照时给醒目告警 —— 此前远端两周没收到一个字节，界面也看不出任何异常。（issue #104）
  **The sync page now says how many local commits are still unpushed and how many snapshots the remote actually has**: both numbers show on the working-copy card, with a prominent warning when local commits are ahead while the remote has never received a snapshot — previously the remote could go two weeks without a single byte while the UI showed nothing wrong. (issue #104)
- **勾选「自动同步」后会立刻跑一轮真实同步**：只要距上次运行已超过启动阈值，勾选后马上产出本轮结果，而不是让卡片继续挂着上一轮（甚至是十天前）的结论；本来开着时改间隔/阈值不会触发。（issue #105）
  **Ticking "auto sync" now runs a real sync round immediately**: as long as the last run is older than the startup threshold, enabling it produces this round's result right away instead of leaving the previous (possibly ten-day-old) conclusion on the card; adjusting the interval while it is already on does not trigger a run. (issue #105)

- **从档案页启动新实例后能直接拿到带 token 的登录地址**：此前在 Windows 上启动的实例虽然起来了（端口已经在听），启动日志却始终是空的 —— 界面因此只能报「20 秒内未确认就绪 / 没能抓到带 token 的认证 URL」，你只能自己去日志里找那条地址（而日志里其实一个字都没有）。现在地址会被正常抓起并可直接打开；等待上限也从 20 秒放宽到 30 秒，插件多、启动慢的档案不会再被误判成没起来。
  **Launching a profile from the profiles page now hands you the token-carrying URL**: on Windows the instance did start (the port was already listening) but its launch log stayed empty, so the page could only warn that readiness was not confirmed within 20 seconds and that no authenticated URL could be found — leaving you to dig the URL out of a log that contained nothing at all. The URL is now captured and directly openable, and the wait limit was raised from 20 to 30 seconds so profile-heavy, slower-starting setups are no longer misjudged as failed.

## [0.1.78] - 2026-10-17

> **本版主题**：**同步或恢复配置后，DSH 自带的插件层不再被装成错版本的 npm 包 —— 不会再出现「DSH 升级之后新建会话报错」**
>
> **Theme**: **After a sync or restore, layers provided by DSH itself are no longer installed as the wrong npm version — no more "new sessions fail after a DSH upgrade"**

### 🐛 修复 · Fixed

- **同步或恢复配置后，DSH 自带的插件层不再被装成错版本的 npm 包**：新版 DSH 里那些「只出现在插件层清单、由 DSH 自己提供」的实验性层（例如实验性会话搜索），导入时不再按 npm 的「最新版」重新下载一份塞进你的档案 —— 现在只是把这一层重新声明启用，不会再出现「DSH 已经升级、装回来的却是旧版本」而**新建会话报错**的情况；目标机档案清单缺失或读不出来时如实提示，绝不凭空重建一份。（issue #95）
  **Self-provided DSH plugin layers are no longer installed as the wrong npm version after a sync or restore**: experimental layers that live only in the plugin-layer list and are provided by DSH itself (such as the experimental session search) are no longer re-downloaded from npm's "latest" tag into your profile — the import now just declares the layer again, so a DSH upgrade can no longer be followed by a stale copy that breaks **creating new sessions**; when the target profile manifest is missing or unreadable you get an honest warning instead of a silently rebuilt manifest. (issue #95)

## [0.1.77] - 2026-10-17

> **本版主题**：**整个插件界面改用 DSH 自己的设计取值 —— 你发出的消息气泡与 DSH 原版逐项一致；回退不再误伤别的对话改过的文件；导出的插件区变成一棵按插件分组的树**
>
> **Theme**: **The whole plugin UI now draws from DSH's own design values - your own message bubbles match DSH's native bubble item by item, rewinds no longer discard what other conversations changed, and the export picker groups plugins into a tree**

### 🆕 新增 · Added

- **导出的插件区现在是一棵按插件分组的树**：全部插件先收在一个「插件」区块里（默认折叠，展开才列出各个插件），同一个插件的清单条目、数据目录与大文件都挂在它的名字下面，点一次就把它散在几处的文件一起带上；分区内容默认按需读取（展开即读，不再需要点「读取该分区」），也没有「未安装插件的遗留数据」这一类多余的行；「已选 n/m」不再随展开跳动，勾选「插件」或某个插件时会等内容读取完后自动把它名下的数据一并带上（不会少带数据目录），下面的「其他条目 / 未归属配置」两行也补上了整块勾选框；层级也一眼能看出来了 —— 每一层子项旁边都有竖线并逐层缩进（不只是最里面那一层），不再看起来和父项平级；分区列表也补上了分组标题（通用 / AI / 插件与扩展 …），并把几个容易混淆的分区改成一眼能读懂的名字（插件清单 / 插件散落配置 / 插件数据目录 / 插件大文件 / 配置管理器设置）。归属只写能证明的关系：插件散落配置没有任何包名信息，所以留在「未归属」栏里，不会被硬塞给某个插件；注册表提到但本机其实没有的区域会明确标「无内容」，而不是给一个勾了却导不出东西的选项。
  **The plugin area of the export picker is now a tree grouped by plugin**: all plugins sit under a single "Plugins" block (collapsed by default — expand it to list them), and a plugin's list entry, data dirs and large files all hang under its name, so one click takes everything that belongs to it; section content loads on demand (expanding a row reads it — no more "Read this section" buttons) and leftover data of uninstalled plugins is no longer listed; the "n/m selected" count no longer jumps when you expand a row, ticking "Plugins" or a single plugin waits for the section to load and then brings its data dirs along (so nothing is left behind), the two rows below ("other entries" / "unowned config") got a whole-block checkbox, and nesting is visible at a glance — every level of children carries its own vertical guide line and indent (not only the innermost one), instead of looking like siblings; section lists gained group titles (General / AI / Extensions …) and the easily confused plugin sections were renamed (plugin list / plugin config files / plugin data dirs / plugin large files / Config Manager settings). Ownership is only shown when it can be proven — loose config files carry no package name and stay in an "unowned" bucket instead of being assigned to a plugin, and areas the registry knows about but this machine does not have are marked "no content" rather than offered as a tick that exports nothing.
- **回退不再误伤别的对话改过的文件**：同一个项目里开着多个对话时，在一个对话里回退会把「撤销这个对话的改动」与「保留其它对话后来的改动」**合并**到一起，而不是拿旧快照整文件覆盖；**即使认不出对方是谁也一样会合并**，不会因为没记录到对方就悄悄覆盖；两边改到同一处时保持原样并明确提示（绝不擅自选边），其它对话新建的文件也不会被删掉。**回退预览里看到的就是合并后的结果**（别的对话那几行不会再被标成「会被删掉」）。**无法确定该撤销哪一部分时会如实拦下**（一个字节都不写、界面上明确标出「不会改动」），绝不静默跳过或假装「没有东西可退」。结果里如实给出合并 / 冲突 / 无法安全撤销 / 回退途中又被改过的条数；想额外恢复哪些文件，还可以在回退预览里逐条勾选（设置页「维护与诊断」的回滚卡）。
  **Rewinding no longer discards changes made by other conversations**: when several conversations share one project, rewinding in one of them now merges "undo this conversation's change" with "keep what the other conversations changed afterwards" instead of overwriting the whole file with an old snapshot, and it keeps merging even when the other side cannot be identified from the recorded ownership; when both sides changed the same place the file is left as it is and reported (never silently picking a side), and files created by the other side are no longer deleted. The preview shows the merged result (lines from the other conversation are no longer marked as about to be deleted). When it cannot tell which part should be reverted it stops honestly (writes nothing and marks the file as "left unchanged") instead of silently skipping. The result honestly lists how many files were merged, conflicted, could not be reverted safely, or changed again while the rewind ran; you can also tick individual files in the rewind preview (the rollback card under Settings → Maintenance & diagnostics).

### 🔧 变更 · Changed

- **整个插件界面改用 DSH 自己的设计取值**：按钮、输入框与下拉、复选框、徽章与横幅、卡片、数据表、分段切换、顶部页签、弹窗、下拉菜单、通知与说明气泡的圆角、描边粗细（控件与分隔线改为 DSH 同款的 0.5px 发丝线）、悬停/按下/禁用反馈、阴影与浮层底色，全部改从 DSH 正式发布的主题变量取，不再使用插件自造的近似色与自定档位；文字档位也随之接到 DSH 自己的字号档。另一处细节：键盘焦点环与 DSH 原生控件行为一致 —— **鼠标点击不再画出焦点框**，只有键盘操作时才显示。视觉改动全部是取值来源与规格层面，导入导出、备份恢复、同步等功能的操作流程与数据格式没有任何变化。
  **The whole plugin UI now draws from DSH's own design values**: buttons, inputs and dropdowns, checkboxes, badges and banners, cards, tables, segmented switchers, top tabs, dialogs, menus, toasts and hint bubbles now take their corner radii, stroke weights (controls and dividers moved to DSH's 0.5px hairline), hover/pressed/disabled feedback, shadows and surface colors from DSH's published theme variables instead of the plugin's own approximations and hand-made steps, and the type scale now maps onto DSH's own font steps. One behavioral detail follows the native controls too: **a mouse click no longer paints a focus ring** - only keyboard navigation does. All of it is source-and-spec level: workflows and data formats for import/export, backup/restore and sync are unchanged.
- **成功 / 信息 / 警告 / 错误四种状态徽章现在真的分色**：此前四态徽章长得完全一样（统一的灰色描边），因为对应的配色类名从来没有被样式表定义过；现在按 DSH 原生标签的调色板着色（绿 / 蓝 / 琥珀 / 红的同色淡底 + 同色文字），一眼能看出哪条是成功、哪条是警告。
  **Success / info / warning / error badges finally carry their color**: the four states used to look identical (one neutral outline) because the matching style names were never defined in the stylesheet; they now use DSH's own tag palette (green / blue / amber / red tinted fills with matching text), so success and warning rows are distinguishable at a glance.
- **关掉「回合自动留点」后，聊天里的用户消息完全交回 DSH 自己渲染**：以前关掉只是收起那颗「↺ 回退」按钮，气泡本身仍由插件代画（外层间距、时间与操作按钮都是插件的）；现在关闭后插件不再接管这条消息，气泡、时间与操作按钮都与原版一致，重新打开开关时入口立刻回来（不必重载插件）。
  **With "auto rollback points" off, your chat messages hand back to DSH's own rendering**: turning the switch off used to only hide the "↺ rewind" button while the plugin still drew the bubble (its spacing, timestamp and action row were ours); now the plugin stops taking over the message entirely, so bubble, timestamp and actions match the native rendering, and flipping the switch back on brings the entry back immediately (no plugin reload).
- **开着「回合自动留点」时，你发出的消息气泡现在与 DSH 原版逐项一致**：圆角、内边距、附件与气泡的间距、时间戳的字号与位置、复制／回退那一行图标的大小与悬停底色、文件卡（240×64 的卡片样式：类型图标 + 文件名 + 扩展名与大小）、引用会话那一行，全部按 DSH 自己的取值来画；**复制与回退用的也是 DSH 原生的那几颗图标**（复制成功时和原版一样直接换成对勾，不再播放插件自己的形变动画）；「后面还有消息的那几条」也照原版只在鼠标移上去或键盘聚焦时才显示这行图标，最后一条常显 —— 差别只剩那颗多出来的「↺ 回退」按钮。
  **With "auto rollback points" on, the messages you send now match DSH's own bubble item by item**: corner radius, padding, spacing between attachments and bubble, the timestamp's size and position, the size and hover background of the copy/rewind icon row, the 240×64 file card (type icon + name + extension and size) and the "conversation reference" line all follow DSH's own values; the copy and rewind buttons now use DSH's own icon set too (a successful copy swaps to the check mark exactly like the native bubble, instead of playing the plugin's morph animation); like the native bubble, that icon row is revealed on hover or keyboard focus for messages that have a later message and stays visible on the last one — the only difference left is the extra "↺ rewind" button.

### 🐛 修复 · Fixed

- **导入向导最后一步的按钮不再贴着勾选框**：确认页里「上一步 / 确认导入」与上方「失败时整体回滚」之间补上了与其它区块一致的间距，勾选框和按钮不再挤在一起。
  **The import wizard's final buttons no longer touch the checkbox**: on the confirm step, "Back / Import" now keeps the same block spacing as everywhere else from the "Roll back everything on failure" checkbox above it, instead of the two being crammed together.

- **「信息态」的蓝色此前基本没生效**：任务面板的底色、状态点与行首色条引用了一个 DSH 里**并不存在**的颜色变量，浏览器只能把它们当成「没有颜色」，于是这几处一直是透明/继承色；现在接回 DSH 的蓝色主色，信息态该有的底色与色条都回来了。
  **The "info" blue barely showed up before**: the task panel fill, the status dot and the leading color bar referenced a color variable DSH does not actually define, so the browser treated them as "no color" and those spots stayed transparent/inherited; they now use DSH's own blue, so the info fill and bar are back.
- **用户消息气泡的字号重新跟随「内容字号」**：设置 → 外观 → 内容字号调大后，你发出的消息此前仍固定在小字号（调到 21px 时助手正文明显变大、自己的话只有一半大），而且换行位置也和原生气泡不一样；现在气泡的字号、行距与换行宽度都跟随同一个设置。（issue #93）
  **Your own message bubbles follow the content font size again**: after enlarging Settings → Appearance → content font size, messages you sent stayed at a small fixed size (at 21px the assistant text got visibly larger while your own words were about half the height) and wrapped differently from the native bubble; the bubble now takes the same size, line height and wrap width, following the same setting. (issue #93)
- **DSH 0.2.1 起用户消息里的图片不再消失**：此前升级 DSH 后，聊天里每条自己发的消息只要有图片，就只剩一行「图片无法显示」的灰字（助手消息、附件卡片都正常）；现在这类消息的正文、图片、文件卡与引用整体交回 DSH 自己的渲染，外观与原生气泡一致，「↺ 回退」按钮照旧。（issue #92）
  **User-message images no longer disappear on DSH 0.2.1**: after upgrading DSH, any message you sent that carried an image showed only a grey "image cannot be displayed" line (assistant messages and file cards were fine); such messages now hand their text, images, file cards and references back to DSH's own rendering, matching the native bubble pixel for pixel, while the rewind button stays where it was. (issue #92)
- **回退对话更少掉进「未分组」**：回退出的新会话会更可靠地挂回原工作区 —— 宿主一时读不到子会话的工作目录时，改用它从父对话继承的目录来判断，并自动重试一次；确实挂不上时，具体原因会写进本机的诊断日志，而不是只留界面上一句话、事后查不出为什么。
  **A rewound conversation is much less likely to land in "Ungrouped"**: the session a rewind creates now files back into its original workspace far more reliably - when the host cannot read the child session's directory it falls back to the directory inherited from the parent conversation and retries, and a real failure is written to a local diagnostic log instead of leaving only a one-line UI hint with no way to find out why.

## [0.1.76] - 2026-10-16

> **本版主题**：**修掉「工作区里有 `.asar` 文件就会闪退」** —— 留点扫描会读工作区里的文件，而名字以 `.asar` 结尾的路径在桌面端会被当成安装包容器解析；只要它是损坏的（测试夹具、被打断的打包残留），整个宿主进程会被原生层带走。
>
> **Theme**: **Fixes the crash when the workspace contains `.asar` files** — taking a rollback point reads the workspace, and a path ending in `.asar` is treated as an archive container by the desktop runtime; when such a file is broken (a test fixture, a leftover from an interrupted pack) the native layer takes the whole host process down.

### 🐛 修复 · Fixed

- **工作区里有 `.asar` 文件时不再让桌面闪退**：留点扫描会读取工作区里的文件，而名字以 `.asar` 结尾的路径在桌面端会被当成安装包容器解析 —— 只要它是损坏的，整个宿主进程会被带走，桌面直接退出且没有任何报错（日志里只有一行容器解析失败）。现在这类路径一律不读，只如实记进「跳过」清单（照旧不会被当成新建文件删掉）。
  **A workspace containing `.asar` files no longer crashes the desktop**: taking a rollback point reads the files in your workspace, and paths ending in `.asar` are treated as archive containers by the desktop runtime — if such a file is broken the host process is taken down and the desktop quits with no error at all (the log shows only one failed container parse). Those paths are now never read; they are recorded in the skipped list instead (and still never mistaken for files created later).

## [0.1.75] - 2026-10-16

> **本版主题**：**修掉「发出消息后桌面闪退」** —— 回合开始时的自动留点把「整点的文件内容预算」当成了「同时在读的上限」，在大工作区里可以同时把几百 MB 内容留在内存，于是发出消息后一两秒 DSH Desktop 会被系统直接终止。
>
> **Theme**: **Fixes the desktop crash right after sending a message** — the automatic rollback point taken when a turn starts treated the whole capture budget as the limit for content read at once, so on a large workspace several hundred megabytes could be resident simultaneously and DSH Desktop was killed by the system one or two seconds after sending.

### 🐛 修复 · Fixed

- **大工作区里发出消息不再让桌面闪退**：回合开始时的自动留点此前会把大量文件内容同时留在内存（大仓库下可达数百 MB），表现就是发出消息后一两秒桌面直接退出、没有任何报错。现在「同时在读的内容」有独立的小上限，留点的速度、覆盖范围与回退体验都不变。
  **Sending a message on a large workspace no longer crashes the desktop**: the automatic rollback point taken when a turn starts used to hold a large amount of file content in memory at once (hundreds of megabytes on a big repository), which made the desktop quit with no error one or two seconds after sending. Content read at the same time now has its own small limit, while capture speed, coverage and rewinds stay as they were.

## [0.1.74] - 2026-10-16

> **本版主题**：**回滚点与回退全面提速** —— 大工作区的留点不再「30 秒只扫到一小半」，第二个点起就记全 3.4 万条；回退预览改走文件身份快路径（实测 14.2 秒 → 2~3 秒级），回滚点清单改成每个点只存相对上一点的增量（稳态 12 MB → 11 KB）。同一轮里，差异预览不再只画前 400 行并跟随侧边栏高度，个别目录没扫到不再让「留点后新建的文件」整批不删，推送前的只读预览也不再偷偷把本地插件打包一遍（issue #91）。
>
> **Theme**: **Rollback points and rewinds are much faster across the board** — capturing a large workspace no longer fits only a fraction of itself into one pass (34k files, fully recorded from the second point on), the rewind preview takes a file-identity fast path (measured 14.2 s → the 2–3 s range), and the point ledger now stores per-point deltas (steady state 12 MB → 11 KB). In the same release the file diff no longer stops at the first 400 rows and follows the sidebar height, files created after a point are no longer all kept just because one subtree was not walked, and the pre-push preview no longer packs local plugins behind your back (issue #91).

### 🐛 修复 · Fixed

- **点开「回退」快多了**：预览与回退此前会把记录在案的每个文件都真读一遍再比哈希（3 万+ 文件的工作区点上十几秒）；现在先看文件身份（大小 / 修改时间 / inode）有没有变，没变的直接跳过，只读真正变过的那几条。实测 3.4 万文件的点：预览从 14.2 秒降到 2~3 秒级，回退也省掉同一轮全量读取。
  **Opening a rewind is much faster**: the preview and the rewind used to read and hash every recorded file (ten-plus seconds on a 30k-file workspace); they now check each file's identity (size / mtime / inode) and skip the untouched ones, reading only what actually changed. Measured on a 34k-file point: the preview went from 14.2 s to the 2–3 s range, and a rewind saves the same full read.
- **不再因为「跳过了几个符号链接」就报警**：留点里被设计跳过的东西（符号链接不跟随、文件级忽略等）此前会让每个点都显示「有一态留得不完整（回退可能不完整）」；现在只有真的缺内容（被上限截断、读不出、捕获期间被改写）才提示，跳过的条目照旧逐条留痕。
  **No more "incomplete capture" warning just because a few symlinks were skipped**: entries skipped by design (symlinks are not followed, file-level ignores) used to make every point report an incomplete state; the warning now appears only when content is genuinely missing (cut off by a limit, unreadable, or rewritten while capturing), while skipped entries are still recorded one by one.
- **回退超时的提示不再断言「没做完」**：客户端超时只代表客户端不再等，服务端可能已经完成；提示改成「过程可能仍在后台进行，请先刷新预览确认」。
  **The rewind timeout message no longer claims the work failed**: a client timeout only means the client stopped waiting, and the server may have finished; the message now says the process may still be running in the background and to refresh the preview first.
- **大仓库的留点不再只扫一小半**：捕获改成并发读写后，本机 34k 文件 / 580 MiB 的工作区从「30 秒只够扫 1/5」变成第一个点约 11 秒记下 2 万条、**第二个点起约 4–11 秒记下全部 3.4 万条且不再标注截断**（已知内容不再重复读取、也不占每回合的读取额度）；没扫完的回合也不再重复扫同一批，而是接着补上次缺口；预算还会自己升降（被截断就放宽、扫得快就收紧）。
  **Big repositories are no longer only half captured**: capture now reads and writes concurrently, so a 34k-file / 580 MiB workspace that used to fit only a fifth of itself into a 30-second budget is now captured in one pass (~19 s the first time, ~4 s per turn afterwards); when a pass does not finish, it picks up where it left off instead of rescanning the same prefix, so coverage climbs to 100% over turns, and the budget itself adapts (wider when truncated, tighter when fast).
- **忽略一个目录不再等于关掉全部删除**：被忽略、读不出、以及没来得及扫到的子树现在只影响它们自己，范围之外的「留点后新建」路径照常被删。
  **Ignoring a directory no longer disables every deletion**: ignored, unreadable and unscanned subtrees now only affect themselves, and files created after the point outside those subtrees are still removed.
- **留点期间的并发改写不再混进「回退前的内容」**：与留点同时被改写的文件不再被当成旧内容（避免回退把最新内容当旧内容写回），同时仍被记为「留点时已存在」，绝不会被误删。
  **Concurrent edits during a point no longer sneak into the "before" content**: a file rewritten while the point is being taken is no longer recorded as its earlier content (which could otherwise be written back over newer content), while still being recorded as existing at that moment so it is never deleted by mistake.
- **推送前的只读预览不再偷偷打包本地插件**：配置里有本地来源（`link:` / `file:`）的插件时，点「推送」后的预览不再执行打包 —— 体积很大的本地插件不会再把预览卡住，也不会连带把这段时间里其它写操作一起挡住；预览若无法判定某个分区是否有变化，会直接说明原因。（issue #91）
  **Push preview no longer packs local plugins behind your back**: with locally sourced (`link:` / `file:`) plugins in your config, the pre-push preview no longer runs packing — a very large local plugin can no longer hang the preview and block other actions while it runs; when a section's changes cannot be determined, the preview says why instead of guessing.
- **推送预览里的「有变化」不再清一色全有**：此前它对每个分区都显示「有变化」；现在与上次同步的基线真实比对，没动过的分区如实显示「无变化」。（issue #91）
  **"Changed" in the push preview is no longer always everything**: it used to mark every section as changed; it now really compares against the last synced baseline, so untouched sections show as unchanged.
- **浅色主题下的用户消息气泡又看得见了**：此前它在浅色主题里与页面底色相同、看起来像没有气泡；现在气泡底色跟随 DSH 自己的气泡色（万一这个主题色缺失，也会回落到一档看得见的中性底色，而不是变透明），消息里文件卡的描边也一并调回 DSH 的深浅（比原来清楚一档），深色主题不受影响。
  **User message bubbles are visible again on the light theme**: they used to share the page background colour and looked like they had no bubble at all; the bubble now follows DSH's own bubble colour and a message's file-card outline is back to DSH's own border strength, with the dark theme unaffected.
- **自己消息里的引用 / 技能标记与文件图标现在和 DSH 同款**：接管用户消息气泡后这两处此前是简化版（技能名一个都不显示、文件只有扩展名文字徽标）；现在改用 DSH 自己的画法 —— 引用会话与技能名显示成可点开的标记，文件显示按类型着色的图标；DSH 版本较老、拿不到这些画法时，仍回落到原来的简化版（不会空白，也不会假装画过）。
  **Reference / skill chips and file icons in your own messages now match DSH**: after we took over the user-message bubble these two stayed simplified (skill names were not shown at all, files only got an extension badge); they now use DSH's own rendering — session references and skill names become clickable chips and files get their type-coloured icon — falling back to the simplified version on older DSH builds where those pieces are unavailable.

- **回退的文件差异现在把整份文件都画出来**：此前最多只画前 400 行、并提示「只画了前 400 行（共 4187 行）」，剩下的内容在界面上看不到；现在宿主给多少行就画多少行（真正的上限仍是单文件体积那道门，不再是 400 行）。差异保真度也一并提高：几千行文件里的普通改动此前会被判成「差异规模较大，已按整块替换展示」，现在只有整份文件几乎重写时才会退化 —— 一条常被误读为报错的提示，变回真正罕见的事实说明。

  **The rollback file diff now draws the whole file**: it used to stop after the first 400 rows and say "only the first 400 of 4187 rows are drawn", hiding the rest; it now draws every row the host provides (the per-file size limit stays as the real bound, the 400-row cap is gone). Diff fidelity improved with it: ordinary changes in a several-thousand-line file used to be reported as a whole-block replacement, which now happens only when the file is almost entirely rewritten — a note that read like an error becomes a rare, factual remark.

- **回退的文件预览现在跟着侧边栏的高度走**：此前差异区最多只长到窗口高度的八成（大屏上等于一个固定的 ~800px 上限），侧边栏比它高时底下就留一段空白；现在它随侧边栏一起变高变矮，只有宿主没给高度时才回落到一条视口上限；同一屏里的「加载中 / 一致 / 看不了 / 读失败」也改成占满整块，状态切换时高度不再跳动。

  **The rewind file preview now follows the sidebar's height**: the diff area used to stop at 80% of the window height (a fixed `~800px` cap on large screens), leaving blank space whenever the sidebar was taller; it now grows and shrinks with the sidebar, falling back to a viewport cap only when the host gives no height, and the "loading / identical / cannot compare / read failed" states fill the same block so the height no longer jumps between states.

- **大工作区里「留点后新建的文件」不再一律不删**：一次留点没扫完整个工作区时，回退预览此前会直接放弃整批删除并提示「证明名单不完整」；现在只要目录确实都走查过，留点之后新建的文件照常被删掉，只有真正没走查到的目录才保持原样（预览仍会说明原因）。
  **Files created after a point are no longer always kept in large workspaces**: when a point could not scan the whole workspace, the rewind preview used to give up on the whole deletion batch and warn that its proof list was incomplete; as long as the directories were in fact walked, files created after the point are removed again, and only directories that were genuinely never walked are left alone (the preview still says why).
- **点「清理」不再像没反应**：确认后弹窗立刻关闭，卡片上的那颗按钮随即进入「正在清理…」并转圈，清完之后的数字与提示照旧；期间刷新与清理按钮一律禁用，卡片也不会掉回加载骨架。
  **Clicking "Clean" no longer looks like nothing happened**: the dialog closes at once, the card's button switches to "Cleaning…" with a spinner, and the same numbers and toasts still report the outcome; while it runs, refresh and clean stay disabled and the card never falls back to a loading skeleton.

## [0.1.73] - 2026-10-15

> **本版主题**：**回滚点不再拖垮宿主** —— 回合自动留点改为默认关闭，台账改成一条一写并带体积上限（此前能涨到几百 MiB，把宿主反复拖到内存溢出退出），关掉开关后聊天里的回退入口一并收起；同时第三方插件的数据也能一起迁移了。
>
> **Theme**: **Rollback points no longer drag the host down** — automatic per-turn points are now off by default and the ledger writes one record at a time under a size budget (it used to reach hundreds of MB and repeatedly crashed the host out of memory), with the chat rewind entry disappearing while the switch is off; third-party plugins' data can now be migrated too.

### 🆕 新增 · Added

- **回滚点可以关掉了**：回合自动留点默认不再开启；在「环境 → 维护与诊断」里可以随时打开或关闭，关掉后聊天里的「↺ 回退」入口一并收起。（issue #88）
  **Rollback points can be turned off**: automatic per-turn points are off by default; turn them on or off under Environment → Maintenance & diagnostics, and the rewind entry disappears from chat while they are off.
- **台账占用看得见、也清得掉**：回滚面板显示当前台账的点数与体积，并可一键只删自动点（救援点默认保留，要一并删需显式勾选）。（issue #89）
  **Ledger footprint is visible and reclaimable**: the rollback panel shows how many points the ledger holds and how large it is, and can delete automatic points in one click (rescue points are kept unless you explicitly include them).
- **其他插件的数据也能一起迁移了**：wallpaper-engine、mnemon 等第三方插件的配置与数据现在在导出/导入里各成一个可勾选的分区，并与「本插件自身配置」明确区分——配置与小状态进「其他插件数据」，上传的壁纸、本地数据库等大体积文件进「其他插件大文件」，都默认不勾选；这些数据在**系统主目录**下（不在 DSH 自己的配置目录里），可再生成的缓存永不进包，被环境变量改过位置的目录会明说「已跳过」而不是照默认位置读。
  **Other plugins' data can now be migrated too**: the config and data of third-party plugins such as wallpaper-engine and mnemon now appear as their own opt-in sections in export/import, clearly distinguished from "This Plugin's Own Config" — config and small state under "Other Plugins' Data", large content such as uploaded wallpapers and local databases under "Other Plugins' Large Files"; both are off by default. This data lives under the **system home directory** (not in DSH's own config directory), regenerable caches never go in, and a relocated directory says it was skipped because an environment variable overrides it instead of reading the default location.
- **插件可以自己声明数据目录**：插件在自己的 package.json 里声明 dsh.dataDirs（路径相对**系统主目录**）后，配置管理器会自动识别（同样默认不勾选）；声明写错或不认识时整条忽略，不会影响其它插件。
  **Plugins can declare their own data directories**: once a plugin declares dsh.dataDirs in its package.json (paths are relative to the **system home directory**) the config manager picks it up automatically (also off by default); a malformed or unknown declaration is ignored entirely and never affects other plugins.

### 🔧 变更 · Changed

- **回滚点的「清单」改成增量，磁盘占用大幅下降**：每个点不再重复存一遍「3 万多个文件的完整清单」，只存相对上一点的改动（改了几条就存几条）；实测稳定状态下每点从约 12 MB 降到约 11 KB，全量锚点也小了约五分之一。回退预览、回退本身、清理缓存看到的仍然是完整清单，**任何一个点仍然可以单独回退**（不依赖其它点还在不在）。
  **Rollback-point manifests are now incremental, cutting disk usage sharply**: each point no longer stores a full listing of every 30k+ file; it stores only what changed since the previous point (a handful of entries on a quiet turn). Measured: about 12 MB per point down to about 11 KB in steady state, with full anchors about a fifth smaller. Previews, rewinds and cache cleanup still see the complete file listing, and **every point remains independently restorable**.
- **回滚点默认不启用**：它跟配置备份、同步是两件事，此前却随插件默认运行；升级后要显式打开才会继续留点。（issue #88）
  **Rollback points are off by default**: they are unrelated to config backup and sync yet used to run automatically; after upgrading you must enable them explicitly for points to be kept again.
- **回滚点库不再越用越大**：每次留点只写这一条记录，未变化的工作区清单按内容去重，超出体积预算时自动淘汰最旧的自动点 —— 单次留点的开销不再随历史总量增长。（issue #89）
  **The rollback store no longer grows without bound**: each point writes only its own record, unchanged workspace listings are deduplicated, and the oldest automatic points are evicted past the size budget, so one point no longer costs more as history accumulates.
- **子代理会话不再产生回滚点**：它们的回合与工作区跟父对话相同，在那边留点只会挤占你自己对话的台账空间；你自己的对话照常留点。
  **Subagent sessions no longer produce rollback points**: they share their turns and workspace with the parent conversation, so points there only crowded out the ledger space of your own conversations; your own conversations are unaffected.
- **台账超出体积预算时会如实提示**：当可自动淘汰的点已经耗尽（例如单个点本身就比预算大），面板会直说「已超预算、请手动清理」，不再显示成一切正常。
  **The ledger now says so when it exceeds its size budget**: once there is nothing left to evict automatically (for example when a single point is larger than the budget), the panel states it plainly instead of looking healthy.
- **离线命令行备份不覆盖第三方插件数据**：用命令行备份并显式点名这两个分区时，会明确提示改用图形界面的导出/导入，而不是静默不收。
  **Offline command-line backups do not cover third-party plugin data**: asking the CLI backup for these two sections now tells you to use the GUI export/import instead of silently leaving them out.
- **侧栏差异标签页带文件类型图标**：标签条上那颗芯片改成「文件图标 + 文件名」，与 DSH 自己的文件标签同一观感（宿主的标签定义本身没给图标，是我们自己画上去的）。
  **The sidebar diff tab now shows a file-type icon**: the chip reads "file icon + file name", matching DSH's own file tabs (the host's tab definition has no icon field, so we draw it ourselves).
- **差异视图改成了编辑器式双栏**（回退预览与快照恢复计划共用）：两栏各自带增删配色（红/绿行号 + 行侧色条），上方一行给出文件路径与 `+N/−M`，块头也分栏显示，改了哪几行一眼就能看出来；字号与行距放宽了，每行更高、不再挤成一团，侧栏里的差异区**与侧栏等高**（不再自己留一道滚动条、也不再只显示十来行）；行号与左侧那条增删色条之间也留出了呼吸，数字不再贴着色条。
  **Diff views now look like an editor's split view** (shared by the rewind preview and the snapshot restore plan): each pane is colored line by line (red/green line numbers with an edge bar), a header line shows the file path with `+N/−M`, and the hunk header appears per pane; the type is larger and the lines are more generously spaced, and in the sidebar the diff area is as tall as the sidebar itself — no scrollbar of its own, and no longer stuck at a dozen lines; the line numbers also have breathing room from the colored add/remove bar instead of sitting against it.

### 🐛 修复 · Fixed

- **修回滚点把 DSH 拖到内存溢出退出**：台账曾经每回合整份读改写，涨到几百 MB 后宿主反复因内存不足而退出；现在一条一写、并有体积上限。（issue #89）
  **Fixed DSH exiting out of memory because of rollback points**: the ledger used to be read and rewritten in full every turn and could grow to hundreds of MB until the host ran out of memory; records are now written one at a time under a size budget.
- **清掉崩溃残留的回滚点临时文件**：非正常退出留下的临时文件会在下次启动时清理。（issue #89）
  **Crash leftovers are cleaned up**: temporary rollback files left behind by an unclean exit are removed on the next start.
- **修大工作区留点可能长时间跑不完**：留点现在有 30 秒的时间预算，超时就留下已经扫到的部分并如实标注为部分结果；这种部分点回退时**不会删除任何文件**（无法证明哪些是留点之后新建的），不再无限跑下去。
  **Fixed automatic points that could keep running on a large workspace**: capturing now has a 30-second time budget and keeps whatever it already scanned, clearly marked as partial; rewinding to such a point never deletes files (it cannot prove which ones appeared later), instead of running on.
- **修大工作区回退时的内存峰值**：为保证回退可撤销而保存的旧文件内容改为先暂存在磁盘上，内存占用不再随「这次要改多少文件」增长，回退结束即清理。
  **Fixed the memory peak when rewinding a large workspace**: the previous file contents kept for an undoable rewind are now staged on disk, so memory no longer grows with how much the rewind changes, and the staging is cleaned up when it finishes.
- **修回滚点可能整批消失**：台账偶尔读不出来时，下一次自动留点曾会把台账重写成只剩新点、并删掉旧点的内容副本；现在这种情形直接拒绝写入并如实报错，旧点一个都不动。
  **Fixed rollback points disappearing in bulk**: when the ledger briefly could not be read, the next automatic point used to rewrite it down to just that new point and delete the old content copies; it now refuses to write and reports the error, leaving old points untouched.
- **修回退预览可能配错目标**：先预览 A、在途中改看 B 时，弹窗曾可能列着 A 的文件却按 B 执行；现在只认最后一次预览的结果。
  **Fixed a rewind preview that could pair the wrong target**: previewing A and then switching to B mid-flight could list A's files while rewinding B; only the latest preview's result is used now.
- **修回退在「读不出来」时误删文件**：某个文件读不出来（被占用 / 无权限）曾会被当成「本来就不存在」，一旦后续出错整体回滚就会把它删掉；现在这种情形直接停手，一个字节都不写。
  **Fixed rewinds deleting files they could not read**: a file that could not be read (locked or permission-denied) used to count as "did not exist", so a later failure would delete it during rollback; the rewind now stops before writing anything.
- **回退与预览不再枚举整个工作区**：走查同样受时间预算约束，超时只让「会被删的路径」变少（安全方向），并如实标注结果不完整。
  **Rewind and preview no longer walk the whole workspace**: the walk is bounded by the same time budget; hitting it only deletes less (the safe direction) and marks the result as incomplete.
- **.GIT 等大小写写法同样受保护**：Windows 上不再可能把 .GIT 子树当成「留点后新建」删掉。
  **Case variants such as .GIT are protected too**: on Windows, a .GIT subtree can no longer be treated as newly created and deleted.
- **回退不再改写 .git**：仓库元数据不再进快照，回退不会再把索引与分支引用写回旧状态（此前跑过提交的回合回退后可能看起来少了一次提交）；顺带也让几百 MB 的 .git 不再挤占快照预算。
  **Rewinds no longer touch .git**: repository metadata is not captured anymore, so a rewind cannot write the index and refs back to an older state (a commit made during the round could appear to vanish); it also stops hundreds of MB of .git data from crowding out the snapshot budget.
- **两个 DSH 实例同时开着时不再互相覆盖回滚点台账**：留点写台账前会先看清单有没有被另一个实例改过，改过就重读合并；连续冲突就放弃这一条并如实记日志（宁可少一条点，也不丢别人的点）。
  **Two DSH instances no longer overwrite each other's rollback ledger**: before writing, it checks whether another instance changed the ledger, re-reads and merges, and if it keeps changing it gives up that one point and says so in the log (a missing point beats a lost ledger).
- **界面不再把没读到的开关状态显示成「已关闭」**：偏好还没读回来时开关显示未勾选且禁用，读回来后才显示真实值；若磁盘偏好与当前进程不一致，会直说分歧而不是替磁盘打包票。
  **The UI no longer shows an unread switch state as "off"**: until the stored preference is read the switch stays unchecked and disabled, and if it disagrees with this process the UI says so instead of vouching for the disk.
- **回退预览不再把符号链接谎报成「会被创建 / 覆盖」**：链接一律按不可写如实呈现（写入侧本来就会拒绝它），两边口径一致。
  **The rewind preview no longer reports symlinks as "will be created / overwritten"**: links are shown as not writable, matching what the write path actually does.
- **多代回退链不再给出重复条目**：同一个回合只取最近一层祖先的点，条目不会再指向两个不同状态。
  **Multi-generation rewind chains no longer list duplicates**: a turn resolves to the nearest ancestor's point only, so entries no longer point at two different states.
- **「部分恢复」不再是个没头没尾的结论**：文件段没有执行时，结果屏会明说「未执行的段」是哪个；「回退文件的更改」开关在该段没有可用记录时显示为**未勾选**（不再勾着却点不动，让人以为文件会退）。
  **"Partially restored" is no longer a dead end**: when the file segment is not executed the result screen names the segment that was skipped, and the "revert file changes" switch shows as unchecked when that segment has no usable record (instead of looking checked while being unusable).
- **删掉回滚点后，聊天里的「↺ 回退」立刻跟上**：此前 30 秒内那颗按钮仍可能显示可点，点开却说「这个回合还没有回滚点」。
  **Deleting a rollback point is reflected in chat right away**: for up to 30 seconds the rewind button could still look clickable and then say the turn has no rollback point.
- **同步差异不再把「本机已一致」的凭据列为待写入**：本机已有且与快照完全相同的密钥直接标成「跳过」，只有真的会改动本机的才需要你确认；凭据项的标签也从「缺密钥」改为「凭据迁移」。（issue #38）
  **Sync diff no longer asks about credentials that already match**: keys identical to the snapshot are marked as skipped, so only the ones that actually change need confirmation; the credential badge is renamed from "missing secret" to "credential migration".

## [0.1.72] - 2026-10-13

> **本版主题**：**对话回退上线** —— 聊天里每条用户消息旁都能一键回到那一刻，原对话完整保留、可以接着聊，工作区文件也可以一起退回去。
> 同步通道补上「为什么没同步 / 怎么自救」，另有二十余处真机反馈修复。
>
> **Theme**: **Rewind your chat** — a one-click rewind on any user message takes you back to that moment while the original
> conversation stays intact and can be continued, and workspace files can be reverted along with it. The sync channel now
> explains why it skipped and can repair itself, plus twenty-odd fixes from real-device reports.

### 🆕 新增 · Added

- **对话回退**：聊天里每条用户消息旁都有「回退到这一刻」；回退会开出一条新的分支对话，原对话完整保留。
  **Rewind your conversation**: every user message carries a "rewind to here" action; it opens a new branch conversation and leaves the original untouched.
- **连文件一起退回**：回退时可以勾选把工作区文件一并撤回到那一刻；默认只退对话、不动文件。
  **Rewind files too**: a checkbox in the rewind dialog also restores the workspace files to that moment; by default only the conversation is rewound.
- **回退预览**：动手前先告诉你有几个文件、增删多少行，列清会被改动的文件，并可逐个查看「现在 → 回退后」的差异 —— 聊天气泡里与设置页的回滚面板都是这一屏。
  **Rewind preview**: before anything happens you see the scale (files, added/removed lines), the affected file list, and a per-file diff of "now → after rewind" — the same screen in chat and in the settings rollback panel.
- **回滚点台账**：按对话分组列出所有可回退的时刻，左右分栏查看，对话显示真实标题。
  **Rollback ledger**: every rewindable moment, grouped by conversation with real titles, in a conversation list plus its points.
- **自动救援点**：每次回退前自动留一个保护点，退错了还能再退回来；点数超限时淘汰最旧的。
  **Automatic rescue points**: a protective point is captured before every rewind so a wrong rewind can be undone; the oldest ones are dropped once the limit is reached.
- **同步可带 MCP 配置**：MCP 服务器配置可以随同步带到别的机器（可选分区，需要手动打开）。（issue #78）
  **MCP configs over sync**: MCP server configuration can now travel to another machine with a sync (opt-in section, enabled manually).
- **工作副本可自救**：同步里直接显示工作副本指向哪个仓库；地址改错时可一键「重指向」或「重新克隆」。（issue #79）
  **Working copy self-repair**: the sync page shows which repository the working copy points at, with one-click "re-point" and "re-clone" when the address changed.
- **自动同步说清原因**：不再静默跳过，页面上直接写明这一轮为什么没同步。（issue #79）
  **Auto sync explains itself**: instead of silently skipping, the card states why the last run did not sync.
- **磁盘占用看清回滚点库与旧检查点**：磁盘体检分别列出回滚点库与升级前遗留的旧检查点数据各占多少、多少文件（只报告、绝不清理）。
  **Rollback data in the disk report**: the disk checkup now lists the rollback-point store and the pre-upgrade checkpoint data separately, with their size and file count (report only — never cleaned up).
- **聊天里直接 `/rollback`**：输入 `/rollback` 列出本对话可回退的时刻；带上某个时刻的编号再输一次，就回退到那一刻，不必离开聊天。
  **`/rollback` in the chat**: type `/rollback` to list the rewindable moments of this conversation, then run it again with one of those ids to rewind — no need to leave the chat.
- **回退可以跳过你指定的目录**：在项目里放一个 `.dsh-rollback-ignore`（写法与 .gitignore 常用子集一致）就能让留点与回退跳过匹配的目录与文件；内置依赖目录不可被取消。整个目录被跳过时，「该点之后新建的文件」的删除会整体拒绝（宁可不动）。
  **Skip directories you choose**: a `.dsh-rollback-ignore` file in the project (the usual .gitignore subset) makes capture and rewind skip matching directories and files; the built-in dependency directory cannot be re-included. When a whole directory is skipped, deleting files created after that point is refused outright rather than done partially.
- **历史分支对话可以一次性归位**：早期回退留下、仍停在「未分组」的分支对话，可以通过一次显式操作按目录收回其所属工作区，并逐条给出结果（会处理全部有父对话的分支，含子代理对话）。
  **Re-home old branch conversations**: branch conversations left ungrouped by earlier rewinds can be re-homed into the workspace their directory belongs to with one explicit action and a per-item result (every conversation with a parent is processed, subagent conversations included).

### 🔧 变更 · Changed

- **「检查点」改为「工作区 + 会话回滚」**：旧的「三个状态绑在一个点」模型下线，改为按回合自动留点；升级后旧数据仍留在磁盘上，只是不再读取，也不会被删。
  **"Checkpoints" became "workspace + session rollback"**: the old three-states-at-one-point model is replaced by one automatic point per turn; old data stays on disk untouched and is simply no longer read.
- **聊天回退入口只剩「每条用户消息」一种**：之前的「整回合」档与对应设置项一并删除。
  **One rewind entry shape**: the chat offers only "one per user message"; the old whole-turn mode and its setting are gone.
- **对话标题优先显示真实标题**：导出、同步、会话体检、回滚台账里都显示名字而不是编号，从未提问过的空白会话显示「新会话」。
  **Real conversation titles**: export, sync, session checkup and the rollback ledger show names instead of ids, with never-used sessions labelled "New Session".
- **「从其它 agent 导入」的来源按「本机已安装优先」排序**：装了的排在前面，不再需要逐条读「未检测到」。
  **Import sources sorted with what you have first**: installed agents move to the top, so you no longer read past "not detected" rows.
- **说明性文字收进 ⓘ**：页面只留标题、控件与数字，解释性段落移到提示图标里。
  **Explanatory prose moved behind ⓘ**: pages keep titles, controls and numbers; the reasoning lives in the info icon.
- **「维护与诊断」重排**：先看异常、再看诊断，诊断卡不再默认折叠，回滚点台账改为弹窗查看。
  **Maintenance page reordered**: exceptions first, diagnostics second, diagnostic cards no longer start collapsed, and the rollback ledger opens in a dialog.
- **回退 = 无感替换**：回退后会话列表里只留下那条「退回去的对话」，不会再并列出一条旧分支。
  **Rewind is a silent swap**: afterwards the conversation list shows only the rewound conversation, with no stale branch beside it.
- **回退预览一眼看清**：弹窗顶部直接写明这次要改几个文件、增删多少行、删掉几个；文件行按列对齐、显示所在目录，**点文件名就能看这个文件的差异**，取消勾选时也还能读清清单。
  **Rewind preview at a glance**: the dialog states up front how many files change, how many lines are added or removed and how many are deleted; rows line up in columns with their directory and **clicking a file name opens its diff**, and the list stays readable when the checkbox is off.
- **一批界面体验修复**（会话体检、同步、市场、首页、产物库、确认弹窗）：只改呈现与状态反馈，不改工作流。
  **A batch of UI polish** (session checkup, sync, market, home, library, confirm dialogs): presentation and feedback only, no workflow changes.
- **回退留点更快、上限更大**：没变过的文件不再每次重算指纹，大仓库里留点明显更快；单个回滚点的默认上限从 2000 个文件 / 64 MiB 放宽到 20000 个文件 / 512 MiB。
  **Faster capture, larger limits**: unchanged files are no longer re-hashed on every capture, so big projects capture noticeably faster; the default per-point limits grew from 2,000 files / 64 MiB to 20,000 files / 512 MiB.
- **对话正在运行时默认只回溯消息**：回退弹窗会写明这条对话正在运行，默认只退对话、不动文件；要连文件一起退，等这一轮结束后重新打开弹窗即可。
  **While a conversation is running, only the conversation is rewound by default**: the rewind dialog says so, and rewinding files waits until the current turn finishes — reopen the dialog then.

### 🐛 修复 · Fixed

- **回退后可以继续对话**：修掉退回出来的对话一发消息就报错的问题。
  **Keep chatting after a rewind**: fixed the error thrown when sending a message in a rewound conversation.
- **回退出来的对话不再跑到「未分组」**：修好回退后对话落到未分类工作区的问题；归位失败也不再无声无息。
  **Rewound conversations land in the right workspace**: fixed conversations falling into "ungrouped", and a failed placement is no longer silent.
- **回退主按钮不再永久灰掉**：修掉按钮一直不可点、以及回滚点还没读完就被禁用的问题。
  **The rewind button no longer stays disabled**: fixed the permanently greyed-out button and the one disabled while points were still loading.
- **回退结果不再谎报**：预览与实际执行共用同一份计划，部分回滚不再被说成整体成功，「无需恢复」也不再一句话盖住四种不同情况。
  **Rewind results no longer lie**: preview and execution share one plan, a partial rollback is no longer reported as full success, and "nothing to restore" no longer hides four different situations.
- **改了仓库地址后同步不再静默失效**：地址变了会明确提示，并给出修复入口。（issue #79）
  **Changing the repository URL no longer breaks sync silently**: a mismatch is surfaced with a way to fix it.
- **配了代理也能列出仓库**：出站请求补上缺失的请求头。（issue #86）
  **Repositories list behind a proxy**: outbound requests now send the missing header.
- **技能自带的依赖目录不再让定时备份失败**：插件自带的依赖目录不再被当成要备份的内容。（issue #76）
  **A skill's bundled dependencies no longer break scheduled backups**: that folder is excluded from what gets backed up.
- **崩溃残留不再永久锁住安全模式**：只有能自证「没写过用户配置」的残留才会被自动放行。（issue #87）
  **Crash leftovers no longer lock safe mode forever**: only leftovers that provably never wrote user config are cleared automatically.
- **切换到英文后不再夹中文**：英文界面里残留的中文全部补齐。
  **No more Chinese in the English UI**: the remaining hard-coded strings are translated.
- **首页状态条不再被裁切 / 变形**：英文标签不再重叠，中文不再被截断。
  **The status bar no longer clips or deforms**: English labels stop overlapping and Chinese text is no longer cut off.
- **界面动效恢复**：整套过渡动画此前被意外丢弃，所有页面一直在「瞬变」。
  **Motion is back**: the whole set of transition tokens had been dropped, so every page switched instantly.
- **远端有冲突时不再连坐推送**：冲突时不再顺手把本机配置推上去。
  **A remote conflict no longer pushes your config**: a conflicting merge no longer uploads local settings as a side effect.
- **环境锁不再误报「已锁定」**：锁文件缺失时不再直接判成被占用。
  **The environment lock stops reporting a false "locked"**: a missing lock file no longer means "in use".
- **备份不再误报循环引用**：共享引用的配置不再被判成异常。
  **No more false circular-reference reports**: shared references in settings no longer look like a loop.
- **导出选择器可以逐个挑选分区**：默认未勾选的分区也能展开和单项勾选。
  **Pick sections in the export picker**: unselected sections can now be expanded and ticked individually.
- **大批量回退不再冒充「参数不合法」**：待删文件过多时明确说明「一条都没动，工作区与会话都未被改动」。
  **Too many paths to delete is no longer "invalid request"**: it now says plainly that nothing was touched.
- **工作区快照不再把大文件整份读进内存**，也不再静默丢掉超出预算的文件。
  **Workspace snapshots stop reading huge files into memory** and no longer drop over-budget files silently.
- **宿主文件「存在但读不出来」不再被记成「当时不存在」**：避免导入前快照漏记而误删。
  **A host file that exists but cannot be read is no longer recorded as "absent"**, which used to cause wrong deletions.
- **清理存档时，引用列表读不出来不再按空列表继续删**：读不到就停手。
  **Cleanup no longer proceeds on an unreadable reference list**: it stops instead of deleting.
- **聊天里的用户消息与 DSH 原生完全一致**：时间格式、附件顺序、体积文案、会话引用摘要等差异全部对齐。
  **User messages now match DSH natively**: time format, attachment order, size wording and session-reference summaries all line up.
- **一批 CLI 与离线救急台修复**：会话体检、回滚点预览与只读检查的输出与退出码对齐。
  **A batch of CLI and offline recovery-console fixes**: session checkup, rewind preview and read-only checks agree on output and exit codes.
- **回退出来的对话也能一键回退**：之前回退开出的分支对话里，消息旁的回退入口一直是灰的；现在会沿原对话找到对应那一刻，正常回退。
  **Rewound conversations can be rewound again**: the rewind entry in a branch conversation used to stay greyed out; it now finds the matching moment in the original conversation.
- **子对话没能归位时不再误报回退失败**：回退本身已经成功、只是分组没跟上时，会如实说明，不再报「回退失败」。
  **A failed re-home no longer looks like a failed rewind**: when the rewind itself succeeded but the grouping did not, it says so instead of reporting a failure.
- **忽略目录很多时不再拖垮回滚点台账**：逐条留痕有上限、计数仍如实，也因此不会误判成「可以安全删除」。
  **Many ignored directories no longer bloat the ledger**: per-item records are capped while counts stay exact, so the "safe to delete" judgement cannot be fooled.

## [0.1.71] - 2026-10-08

> **本版主题：修「从其它 agent 导入」在 v4 桌面端整批丢会话** —— 外部来源的会话转码器此前只认 DSH 会话格式 v3，
> 而桌面端（0.2.0-rc.2）声明的是 v4，于是每一条历史对话都被 `session-format-unsupported` 跳过、产出的包里
> 根本没有 `sessions` 分区（用户看到的正是「历史对话不见了」）。现在**按目标机格式版本写出**：v3 目标写 v3、
> v4 目标写 v4（反向不可读，所以绝不一律写最高版本），并修掉会让 v3 产物被 v3→v4 迁移整份拒收的
> `session/title` 形状。两代产物均已用 DSH 自己的真 codec 逐条复验（`verified` / `strong` /
> `equivalentToReadPath` 全 true）。
>
> **Theme**: fix "import from other agents" dropping every session on a v4 Desktop build — the foreign-session
> transcoder only knew DSH session format v3 while the Desktop app (0.2.0-rc.2) declares v4, so every historical
> conversation was skipped as `session-format-unsupported` and the produced bundle carried no `sessions` section
> at all (the user-visible symptom was "my history is gone"). It now writes **the target's own format version**
> (v3 target → v3, v4 target → v4; reverse reads are unsupported, so it never blindly writes the highest), and fixes
> the `session/title` shape that made a v3-labelled artifact rejected wholesale by the v3→v4 migration. Both
> generations were verified row-by-row with DSH's own real codec (`verified` / `strong` /
> `equivalentToReadPath` all true).

### 🐛 修复 · Fixed

> **外部来源的历史会话导入在 v4 目标的 DSH 上整批消失（桌面端 0.2.0-rc.2 实测）**：DSH 桌面端声明的会话格式是
> **v4**，而外部来源的会话转码器只实现了 v3，宿主又如实把 v4 透传成 `targetSessionFormatVersion` ⇒ 每一条会话都被
> `session-format-unsupported` 跳过，产出的包里**根本没有 `sessions` 分区**，用户看到的是「历史对话不见了」
> （真机实测：`POST /foreign-import {source:"claude-code"}` → `sections:["mcp","skills"]`、`sessions.transcoded: 0`）。
> 现在支持 `[3, 4]` 并**按目标机版本写出**（v3 目标写 v3、v4 目标写 v4）—— 反向不可读（v3 主机读不了 v4 日志），
> 所以绝不一律写最高版本；读不到目标版本时仍旧**如实报码、一条都不转**（不猜）。
> 同时修掉一条**会让 v3 产物在 v4 主机上被迁移链整份拒收**的形状问题：`session/title` 原先停在 seq 0 且恒写
> `messageSeqs: []`，违反 DSH 的 `assertTitleSources`（空 **⟺** `source.kind === 'user'`；非空时每个 seq 必须
> **早于**本条事件且指向 `source.kind === 'user'` 的 `user/message`）。现在标题行插在首条人类消息**之后**并引用它
> （与真机日志同形：`{"seq":12,"messageSeqs":[7],"source":{"kind":"fallback"}}`）；整场没有人类消息时如实按
> `session-empty` 跳过，而不是编一条指不到人的引用。
>
> - **复验口径（2026-10-08 本机真 codec）**：逐条跑 `verifySessionLogBytes`，v3 档用本机 CLI 档案树的
>   `@deepseek-ai/dsh-session`、v4 档用桌面端 `app.asar` 内抽出的 `dsh-session-format-catalog` ——
>   两代产物均 `verified` / `strong` / `equivalentToReadPath` 全 true（修前 v4 档 strict 档报
>   `messageSeqs must be empty exactly for a user title`，且 v3→v4 迁移直接 `finish-failed` 拒收）。
> - **护栏**：`src/routes/foreign.test.ts`（路由层 v4 产包 + 「读不到版本仍不猜」并排钉住）、
>   `src/foreign/claude-sessions.test.ts`（v4 文件名/header 同步）、`src/foreign/session-ir.test.ts`（标题行三条规则）、
>   `src/foreign/claude-sessions-bytes.test.ts`（字节基线，变更理由写在 GOLDEN 上方）。
> - **行为变化（如实记）**：只有标题、没有任何消息的会话（如 Claude 只有 summary/attachment）从「产出只有标题行的
>   会话」变为 `skip:session-empty` —— 非 user 来源的标题引用不到任何人类消息，宁可如实跳过。
>
> **Foreign-agent session import silently dropped everything on a v4 DSH build (measured on Desktop 0.2.0-rc.2)**:
> the Desktop app declares session format **v4** while the foreign-session transcoder only implemented v3, and the host
> honestly forwards v4 as `targetSessionFormatVersion` — so every session was skipped as `session-format-unsupported`
> and the produced bundle contained **no `sessions` section at all** (measured: `POST /foreign-import {source:"claude-code"}`
> → `sections:["mcp","skills"]`, `sessions.transcoded: 0`). It now supports `[3, 4]` and writes **the target's own
> version** (v3 target → v3, v4 target → v4); writing the highest version unconditionally would break v3 hosts
> (reverse reads are unsupported), and an unknown target version still reports codes without transcoding anything.
> Also fixed a shape bug that made a v3-labelled artifact **rejected wholesale by the v3→v4 migration**: `session/title`
> sat at seq 0 with `messageSeqs: []`, violating DSH's `assertTitleSources` (empty **iff** `source.kind === 'user'`;
> otherwise every seq must be **earlier** than the event and cite a human `user/message`). The title row is now placed
> after the first human message and cites it (same shape as real logs), and a session with no human message is skipped
> as `session-empty` instead of fabricating an unresolvable reference.
>
> - **Verification (2026-10-08, real codec on this machine)**: every produced log was run through
>   `verifySessionLogBytes` — v3 against the CLI profile tree's `@deepseek-ai/dsh-session`, v4 against the catalog
>   extracted from the Desktop `app.asar` — `verified` / `strong` / `equivalentToReadPath` all true for both
>   (before the fix the v4 strict pass reported `messageSeqs must be empty exactly for a user title` and the v3→v4
>   migration refused the artifact outright).
> - **Guards**: `src/routes/foreign.test.ts`, `src/foreign/claude-sessions.test.ts`, `src/foreign/session-ir.test.ts`,
>   `src/foreign/claude-sessions-bytes.test.ts` (byte baseline with the reason recorded above it).
> - **Behaviour change (stated honestly)**: a title-only session (e.g. Claude with just a summary/attachment) now
>   reports `skip:session-empty` instead of producing a title-only conversation.

## [0.1.70] - 2026-10-07

> **本版主题：把「来源」与「通道」两头同时拓宽** —— 外部 agent 迁移来源一次从 6 个补齐到 30 个（新增统一会话 IR 层），
> 同步通道从 git / WebDAV 扩到 6 类云端点（S3 / OSS / COS / MinIO / Kodo / Gist）并支持直接选/新建私有仓库；
> 同时修掉本轮上报的 issue #69–#75 —— 其中一个是数据丢失级（`!!js` 方言让整层 patch 行从导出/同步里消失），
> 另有两个属于「报成功但其实没做成」（#71 备份不到外壳的 MCP / Skills、#73 一键同步永不收敛）。
>
> **Theme**: this release widens both ends of the pipe — foreign-agent import sources go from 6 to 30 (on a new
> shared session IR layer), and the sync channel grows from git / WebDAV to six cloud endpoints plus a
> private-repo picker. Reported issues #69–#75 are fixed, including a data-loss one (the `!!js` dialect silently
> dropped whole patch layers from export/sync) and two "reported success while nothing happened" bugs (#71, #73).

### 🆕 新增 · Added

> **外部 agent 迁移来源一次补齐到 30 个（+24）**：此前只认 6 个来源（Claude Code / Hermes / Cursor / Codex /
> Copilot / Antigravity），现在把生态里其余 24 个会话来源一并接进来：Gemini CLI、Reasonix、OpenCode、Mimocode、
> ZCode、Grok Build、OpenClaw、Pi、Kimi、Kilo Code、Qoder、ChatGPT、WorkBuddy、千问办公、Continue、Cline、
> Goose、DSH V4、Zed、Crush、TeleAgent、Trae、Vibe、DSH。新增统一的会话 IR 层（解析 → 中间表示 → 合成 → 编码），
> 每个来源只需写「读盘 + 转成草稿」两件事，不再各拼一遍 DSH 行格式。
>
> - **取证强度是类型上的必填字段**（`measured` / `fixture` / `documented`）——「只有文档落点却当成已验证列出」
>   在类型层就不可能悄悄发生；来源列表与 CLI 摘要都会说明每个来源凭什么被列出来。本批 24 个多数是 `fixture`
>   （夹具 + 单测端到端跑同一份布局，**真机未逐家验证**），如实标注、不美化。
> - **SQLite 类来源零副作用读取**：只读打开 WAL 模式的库仍会在**库所在目录**新建 `-shm` / `-wal` 伴生文件
>   （实测 32768 B / 0 B，close 后仍在）—— 那会写进**用户其它 agent 的数据目录**。现在按「库头 + 伴生文件大小」
>   分三态（直接读 / `immutable` / 复制到私有临时目录后读），**绝不退回就地打开**；`immutable` 只在能证明主库
>   完整时使用 —— 实测它在 `-wal` 非空时会**整条忽略 WAL（静默丢数据）**。
> - **路径按目标平台显式拼接**（不再读运行平台）；凭据值硬剥离（只留字段名与引用名）；读不到一律如实报码，
>   **绝不静默跳过**。
>
> **Foreign-agent import sources: 6 → 30 (24 added)**: the importer used to know 6 sources (Claude Code /
> Hermes / Cursor / Codex / Copilot / Antigravity); the remaining 24 session sources in the ecosystem are now
> wired in: Gemini CLI, Reasonix, OpenCode, Mimocode, ZCode, Grok Build, OpenClaw, Pi, Kimi, Kilo Code, Qoder,
> ChatGPT, WorkBuddy, Qwen Work, Continue, Cline, Goose, DSH V4, Zed, Crush, TeleAgent, Trae, Vibe, DSH.
> A shared session IR layer (parse → intermediate form → synthesize → encode) means each source only implements
> "read from disk + turn into a draft" instead of hand-assembling the DSH row format again.
>
> - **Evidence strength is a required, typed field** (`measured` / `fixture` / `documented`), so "listed as
>   supported although only documented" cannot happen silently — the source list and the CLI summary both say
>   what each source is listed on. Most of the 24 are `fixture` (fixture + unit test running the same layout,
>   **not verified per-source on a real machine**), labelled honestly rather than flattered.
> - **SQLite sources read with zero side effects**: opening a WAL-mode database read-only still creates
>   `-shm` / `-wal` companion files **in the database's own directory** (measured: 32768 B / 0 B, still there
>   after close) — which means writing into **another agent's data directory**. The open plan now picks between
>   three states based on the database header and companion-file sizes (read in place / `immutable` / copy to a
>   private temp directory first) and **never falls back to opening in place**; `immutable` is used only when the
>   main database can be proven complete — measured, it **ignores the entire WAL when `-wal` is non-empty
>   (silent data loss)**.
> - **Paths are joined explicitly for the target platform** (never the running one); credential values are
>   stripped to field names and reference names; anything unreadable is reported with a stable code and
>   **never silently skipped**.

> **同步通道新增 6 类云端点（S3 / OSS / COS / MinIO / Kodo / Gist）**：此前远端只有 git 与 WebDAV 两种。
> 通道枚举现在扩到四条（`git` / `webdav` / `s3` / `gist`），S3 一系覆盖 AWS S3、阿里云 OSS、腾讯云 COS、
> MinIO 与七牛 Kodo，外加 GitHub Gist；签名与请求头**手写实现、零新增依赖**（AWS SigV4 与阿里云
> `OSS4-HMAC-SHA256` 是两个不同方言）。界面上可直接选通道并填端点表单。
>
> - **走同一条同步引擎路径，不是旁路**：远端保留（GFS）、会话删除墓碑、内容寻址 blob 仓、「会话绝不悄悄下行」、
>   「导出密钥必须同时加密」等既有不变量对新通道**一条不放宽**（已用替身 transport 走真引擎逐条验证）。
> - **密钥只进 DSH 凭据槽位**：配置文件里只有非密字段（provider / endpoint / region / bucket / prefix）；
>   密钥值绝不进配置文件、不进响应、不进日志；断开通道时逐个槽位清除。
> - **gist 的能力边界（刻意设计，不是缺陷）**：gist 不外置 blob，且单文件超限会被截断 —— 它的定位是
>   「配置类分区的低门槛远端」；会话请走 git / WebDAV / S3。
> - 如实边界：**未对真实云端点做端到端验证**（本批无真实凭据），证据是单测与全量测试。
>
> **Six cloud endpoints for the sync channel (S3 / OSS / COS / MinIO / Kodo / Gist)**: remote storage used to
> be git and WebDAV only. The channel enum now has four entries (`git` / `webdav` / `s3` / `gist`); the S3 family
> covers AWS S3, Alibaba Cloud OSS, Tencent Cloud COS, MinIO and Qiniu Kodo, plus GitHub Gist. Signing and
> request headers are **hand-written with zero new dependencies** (AWS SigV4 and Alibaba Cloud's
> `OSS4-HMAC-SHA256` are two different dialects). The UI lets you pick the channel and fill in the endpoint form.
>
> - **Same sync engine path, not a bypass**: remote retention (GFS), session deletion tombstones, the
>   content-addressed blob store, "sessions never travel down silently" and "exporting secrets requires
>   encryption" are **not relaxed by a single one** for the new channels (verified by running the real engine
>   with a stub transport).
> - **Secrets live only in DSH credential slots**: the config file carries non-secret fields only
>   (provider / endpoint / region / bucket / prefix); secret values never enter the config file, a response or a
>   log, and disconnecting a channel clears each slot.
> - **gist's capability boundary (deliberate, not a defect)**: gist does not externalise blobs and truncates
>   files past GitHub's size limit — it is positioned as a low-barrier remote for configuration-class sections;
>   use git / WebDAV / S3 for sessions.
> - Honest boundary: **no end-to-end verification against a real cloud endpoint** (no real credentials this
>   round); the evidence is unit tests plus the full suite.

> **事故恢复新增「检查点」三态同点回滚**：会话游标 / 工作区文件块 / 插件自身配置三者各自留痕，并按同一
> 时点判断「是否同点」；覆盖式恢复**只覆盖记录在案的路径、绝不删除** —— 检查点之后新建的文件原样保留，
> 并列入 `leftovers` 回报。
>
> - 四道门：未确认不回滚（409 且磁盘一字未改）、保护点不可回滚、guard 记录不可删、会话分叉时拒绝覆盖。
> - **记录不可成为写原语**：台账与校验和不符、或路径越界时，目标与越界路径都**不被写**。
> - 如实边界：三态采集**非原子**（模块头已声明）；`capturedAt` 仅实例内单调，跨进程时间倒退会让「同点」
>   判定偏乐观；`workspace` 段的 `restored` 计数不按块递减。
>
> **Incident recovery gains three-state same-point checkpoints**: the session cursor, workspace file chunks and
> the plugin's own configuration each leave a record, and "same point" is judged across all three. An
> overwriting restore **only overwrites recorded paths and never deletes** — files created after the checkpoint
> are kept verbatim and reported as `leftovers`.
>
> - Four gates: no restore without confirmation (409 with the disk untouched), protected points cannot be rolled
>   back, guard records cannot be deleted, and a diverged session log refuses to be overwritten.
> - **A record can never become a write primitive**: when the ledger disagrees with the checksum, or a path
>   escapes the recorded set, neither the target nor the escaping path is written.
> - Honest boundaries: the three states are captured **non-atomically** (stated in the module header);
>   `capturedAt` is monotonic per instance only, so a cross-process clock going backwards makes "same point"
>   optimistic; the workspace section's `restored` counter does not decrement per chunk.

> **同步通道新增「选择已有仓库 / 新建仓库」**：git 通道的仓库地址此前只能手填 —— 得先去 GitHub 建好仓库、
> 复制 clone URL、再贴回来，还容易漏掉「必须私有」这条前提。现在配置弹窗可以直接从当前 token 可见的
> **私有**仓库里选（按最近更新排序，带更新时间与 fork 徽章），或就地新建一个私有仓库并自动选中。
> 公开仓库不进列表、也没有「公开」开关 —— 新建请求体根本不带 `private`，宿主恒定以私有建仓
> （同步仓库公开等于把配置内容公开）。地址输入框保留：ssh、本地路径、不在列表里的仓库仍可手填。
>
> **Repository picker for the sync channel**: the git channel's repository URL no longer has to be typed
> by hand (create the repo on GitHub, copy the clone URL, paste it back — and remember that it must be
> private). The channel dialog now lists the **private** repositories the current token can see (sorted by
> most recently updated, with a timestamp and a fork badge), or creates a new private repository inline and
> selects it. Public repositories are never listed and there is no "public" switch — the create request does
> not even carry `private`, because the host always creates private repos (a public sync repo would publish
> your configuration). The URL field stays: ssh remotes, local paths and unlisted repos are still typeable.

> **面板里就能做「布局归位 / 重复 id 隔离」（只做能从字节证明的事）**
>
> - 会话体检里新增写入口：**布局归位**（会话目录与首帧 cwd 不一致时，把目录搬到 `projectKey(首帧 cwd)` 该在的位置）与 **重复 id 隔离**（同一 id 出现在两个 projectKey 是启动级故障；由你点名保留哪一份，其余移入 `.cm-repair-quarantine-*` 隔离目录，可人工找回，**不删除**）。
> - 宿主走新增的 `POST /recovery/sessions/layout`（前缀 `/recovery` 下的子路由）：`apply!==true` 时**只读计划、零写入**；`apply===true` 时过 SAFE MODE + mutation lock，逐条门前置（无 `session.lock`、不在 30 s 静止期），**每次搬运后必须刷新会话索引，失败则把该条搬回原位并如实报 `rolledBack`**；宿主不提供刷新能力时**一条也不执行**（`reindex-unavailable`）。
> - 与离线 `dcm sessions repair --fix` 的差异**如实写进文案**：面板是**在 DSH 运行时**执行（CLI 要求先停 DSH），且不暴露路径映射 ⇒ 只搬目录、**不改写首帧**；另加两道 CLI 没有的护栏 —— 未点名 keep 的重复项**拒绝执行**（CLI 只是跳过）、keep 必须指向已扫描副本（CLI 把 `--keep` 指错路径会隔离**所有**副本）。
>
> **Layout relocation and duplicate-id quarantine, now from the panel (only what the bytes can prove)**
>
> - The session check-up gains a write entry: **layout relocation** (move a unit back to the projectKey its first-frame cwd names) and **duplicate-id quarantine** (you pick which copy to keep; the rest go to a `.cm-repair-quarantine-*` directory that can be recovered by hand — nothing is deleted).
> - The host side is a new `POST /recovery/sessions/layout` (a sub-route of the existing `/recovery` prefix): `apply!==true` is a **read-only plan with zero writes**; `apply===true` goes through SAFE MODE + the mutation lock, with per-item preconditions (no `session.lock`, not within the 30 s quiescence window) and **a mandatory index refresh after every move — if it fails the item is moved back and reported as `rolledBack`**; if the host cannot refresh the index, **nothing runs** (`reindex-unavailable`).
> - The differences from the offline `dcm sessions repair --fix` are stated in the UI: the panel runs **while DSH is running** (the CLI asks you to stop it) and does not expose path mappings, so it only moves units and **never rewrites the first frame**. It also adds two guardrails the CLI lacks: a duplicate id without an explicit keep is **refused** (the CLI merely skips it), and keep must name a scanned copy (CLI's `--keep` with a wrong path quarantines **every** copy).

> **复验门（真 codec）在离线场景也能拿到官方 catalog：asar 抽取成为候选锚**
>
> - 此前复验门的 catalog 只在「DSH 安装树 + 同级/嵌套 node_modules」两种布局里找；桌面端把 `@deepseek-ai/dsh-session` 放在 `app.asar` 内，于是离线 CLI / 救急台的复验恒 `unavailable`（**不是失败，但也不等于已验证**）。现在把 asar 抽取接成**候选锚**，且版本与 catalog 的候选规划共用同一条锚点链（安装锚 → 环境锚 → 运行时锚 → profiles 树），避免「版本从一个锚、catalog 从另一个锚」的自证。
> - 读不出来仍然如实报 `unavailable`（`verify.verified=false`，不写成功台账）；抽出的目录是临时物，不改动安装树。
>
> **The verify gate (real codec) now reaches the official catalog offline, via an asar extraction anchor**
>
> - The gate used to look for the catalog only in the DSH install tree and its sibling/nested `node_modules`; the desktop build keeps `@deepseek-ai/dsh-session` inside `app.asar`, so offline CLI / rescue-console verification was always `unavailable` (not a failure — but not "verified" either). Asar extraction is now a **candidate anchor**, and version resolution and catalog planning share one anchor chain (install anchor → env anchor → runtime anchor → profiles tree) so they cannot certify each other from different anchors.
> - If it still cannot be read, the result stays an honest `unavailable` (`verify.verified=false`, no success ledger), and the extracted tree is temporary — the installation is never modified.

### 🔧 变更 · Changed

> **两处「静默」改成可见**：① 快照现在记录导出时的 DSH 版本，版本不匹配时恢复计划里多一条**咨询性提示**
> （不阻断、也不猜版本）；② 会话导出探测此前只看状态码，而官方 `GET /api/session.export` 在服务缺失时
> 返回 **500（不是 501）** —— 于是「服务没装」与「服务在但没正文」被混为一谈。现在探测读有限字节正文，
> 三态（可用 / 不可用 / 未知）各自可辨，且**不消耗完整响应体**（有上限 + 主动断开，并有可失败断言钉住）。
>
> **Two silences turned visible**: (1) snapshots now record the DSH version they were exported from, and a
> version mismatch adds an **advisory** entry to the restore plan (non-blocking, and the version is never
> guessed); (2) the session-export probe used to look at the status code only, while the official
> `GET /api/session.export` returns **500 — not 501 — when the service is missing**, conflating "service not
> installed" with "service present but no body". The probe now reads a bounded amount of body, so the three
> states (available / unavailable / unknown) are distinguishable, and it **does not consume the full response**
> (there is a cap plus an active abort, pinned by a failable assertion).

> **面板说明文案不再许诺做不到的事（会话体检那行描述）**
>
> - old 文案说「其余损坏类别仍只能走离线 CLI」，既漏掉了最严重的「会让 DSH 起不来」档，也不准确：离线 CLI 只做**隔离重复 id**与**归位错位目录**两类，容器/首帧读不出来、格式超前、未登记工作区、子代理缺父**离线也修不了**。现在逐档点名四档严重级（会让 DSH 起不来 / 会话读不出来 / 下次请求会失败 / 看不见），把应用内能力如实分成**两类**（零损失：重放重复行、可证明的合成收尾块；有损：序列空洞、不可解析行，**必须逐条显式确认、绝不批量**），并给出「其余类别」的三条真实出路（面板内已可做的布局归位 / 重复 id 隔离、离线 `dcm sessions repair --fix`、以及**本工具不修**需人工处置）。
> - 离线救急台的页面正文也曾渲染字面 `\*\*`（导出页走 `esc()`，星号原样显示给用户）；该处去标记并写明原因，同时把「各页正文无字面 `\*\*`」的渲染级断言**扩到全部 12 个页面**（此前用例名说「各页」却只覆盖 7 页 —— 断言宽于覆盖同样是缺陷）。
>
> **The panel no longer promises what it cannot do (the session check-up description)**
>
> - The old line said "the remaining corruption classes are only reachable through the offline CLI". It missed the most severe level (would block DSH startup) and was also wrong: the offline CLI only quarantines duplicate ids and relocates misplaced directories — unreadable containers/first frames, future formats, unregistered workspaces and subagents without a parent **cannot be repaired offline either**. The text now names all four severity levels, splits the in-app ability honestly into **two classes** (lossless: replayed duplicate rows and provable synthetic closers; lossy: seq gaps and unparsable rows, each requiring explicit confirmation and never batched), and gives the three real destinations for everything else (the in-panel layout relocation / duplicate-id quarantine, the offline `dcm sessions repair --fix`, and **not repaired by this tool**).
> - The offline rescue console also rendered literal `\*\*` in a page body (the export page banner goes through `esc()`, so the markers showed up verbatim); that site is de-marked with the reason recorded, and the render-level "no literal `\*\*` in any page body" assertion now covers **all 12 pages** (the case name claimed "every page" while only 7 were covered — an invariant asserted wider than its coverage is a defect too).

> **「布局归位 / 重复 id 隔离」入口不再被藏起来（扫过之后始终可见）**
> 这个入口原先只在**有候选行**时渲染：本机没有这一档问题（真机 1218 个会话单元全为 `already-placed`）的用户打开会话体检只看到「没有要修的东西」，**根本不知道有这个入口** —— 构建产物里明明有它。现在可见性判定收进 `src/ui/session-layout-view.ts` 的 `sessionLayoutSectionState`（`hidden` = 还没扫过 / `empty` = 扫过但本机无此档 / `ready` = 有候选或有计划结果），**扫过之后始终渲染**并显示空态说明；有计划/结果在手时更不会消失（否则刚做完的逐条结果会被吞掉）。空态文案 `sessions.layout.noCandidates` 的 zh/en 两个键是本次补的（此前并不存在）。
>
> **The layout-relocation entry is no longer hidden (always visible once scanned)**
> It used to render only when there were candidate rows, so a machine with none (all 1218 units on the reporting machine are `already-placed`) showed just "nothing to fix" — users **could not tell the entry existed** even though it was in the build. Visibility now lives in `sessionLayoutSectionState` (`hidden` = not scanned yet, `empty` = scanned but nothing in this class, `ready` = candidates or a plan/result in hand); the section **always renders once a scan has run** and explains itself in the empty state, and it never disappears while a plan/result is on screen (otherwise the just-finished per-item results would be swallowed). Both `sessions.layout.noCandidates` strings are new.

### 🐛 修复 · Fixed

> **本轮收尾：平台矩阵三端全绿 + 链接跟随不再按平台丢内容**：三个 PR 合入后补掉的都是
> 「报成功但结果不对」这一类问题 —— 备份在部分平台静默缺内容、CI 在部分平台假红。
>
> - **递归遍历的 realpath 口径混用（issue #69）**：链接目标用 `realpath` 的长形式，而 `homeDir`
>   一直是调用方给的原样字符串 —— 两侧拼写不一致时，「home 内部的链接」会被判成 `outside-home` 并
>   **静默跳过**（macOS 的 `/var` → `/private/var`、Windows 的 `C:\Users\IUUUUU~1\…` 短名都是触发
>   条件），备份照报成功却缺内容（与 issue #37 同一症状）。现在边界比较两侧统一到 realpath 口径，
>   并复用同一次结果做防环去重。
> - **CRLF 检出下 5 条源码字面量守卫假红（issue #70）**：仓库根新增 `.gitattributes`
>   （`* text=auto eol=lf`）把 EOL 钉死，ubuntu / windows / macOS 三端检出同一份字节；三处守卫在
>   **读取入口**折 LF（与仓库既有 11 处先例同法），已有的 CRLF 工作区不重新检出也不再假红。
> - **POSIX 宿主上的预览体积用例**：新增用例把 mock home 固定成 win32 形状，而路径解析走宿主的
>   `path.resolve` —— linux / macOS 上它被解析到 `cwd` 之下，体积断言恒为 0；改为按宿主平台选 home 形状。
>
> **Wrap-up: the platform matrix is green, and linked content is no longer dropped by platform**: every
> defect closed after this batch reported success while being wrong.
>
> - **Directory traversal mixed two path spellings (issue #69)**: link targets were compared as
>   `realpath` long forms while `homeDir` kept the caller's spelling, so in-home links were judged
>   `outside-home` and **silently skipped** (macOS `/var` → `/private/var`; Windows 8.3 short names such
>   as `C:\Users\IUUUUU~1\…`) — backups reported success while missing content, the same symptom as
>   issue #37. Both sides of the boundary check now compare in realpath form, reusing that result for
>   cycle detection.
> - **Five source-literal guards failed on CRLF checkouts (issue #70)**: a new `.gitattributes`
>   (`* text=auto eol=lf`) pins EOL so ubuntu, windows and macOS check out the same bytes; three guards
>   normalise to LF at the read boundary, so an existing CRLF worktree no longer goes red without a
>   re-checkout.
> - **A preview-size test assumed Windows path semantics**: the test pinned its mock home to a win32
>   shape while path resolution uses the host's `path.resolve`, so on linux / macOS it resolved under
>   `cwd` and the size assertion was always 0; the home shape now follows the host platform.

> **导出/同步不再丢 `!!js`，pnpm 隔离安装也能识别会话格式版本（issue #75 / #74）**
>
> - **`cordis.patch.yml` 的 `!!js` 方言（issue #75，数据丢失级）**：`!!js` 是 DSH 的专用 YAML 标签（`JSON_SCHEMA` + `tag:yaml.org,2002:js`），而插件此前用缺省 schema 读它 —— 遇到 `!!js` 直接抛 unknown tag，被吞成空数组。后果不止「丢一条配置」：解析针对整份文档，**只要该层有一处 `!!js`，这一层全部 patch 行都会从导出 / 同步 / 预览里消失**；导入写回时更会把整份文件重写成「只剩本次导入的行」。现在读写统一走新的方言单一事实源（`raw` 的内存形态是 `{__jsExpr: <源码>}`，普通 JSON、写回还原成 `!!js`），并补两道护栏：**原文件存在却解析不了 / 读不到时拒绝覆盖**、解析失败上抛成可见告警（不再静默）；文件不存在仍按「本来就没有」处理。
> - **pnpm 隔离安装的会话格式版本解析（issue #74）**：pnpm 全局安装 DSH 时 `installAnchor` 落在 `.pnpm` 存储段内，同级没有 `dsh-session`（`dsh` 的依赖里也没有它），旧的「同级 / 嵌套两种布局」必然落空 → 每次启动报 warn、导入与同步的「格式超前」体检整体跳过。现在会向上定位最近的 `.pnpm` 并按 `@deepseek-ai+dsh-session@*` 扫段（多版本取与本机 dsh 同版本者，判不准则不猜），失败时把**已尝试的路径**写进日志；同一份布局推导已收敛为单一实现（复验门与档案列表共用）。
>
> **No more lost `!!js` on export/sync; pnpm-isolated installs resolve the session format version (issues #75 / #74)**
>
> - **The `!!js` dialect of `cordis.patch.yml` (issue #75, data loss)**: `!!js` is DSH's own YAML tag (`JSON_SCHEMA` + `tag:yaml.org,2002:js`), but the plugin read the file with the default schema — hitting `!!js` threw an unknown-tag error that was swallowed into an empty array. The damage was bigger than one missing config: parsing covers the whole document, so **a single `!!js` anywhere made every patch row of that layer disappear from export / sync / preview**, and importing rewrote the file down to just the imported rows. Read and write now share one dialect source of truth (`raw` keeps the JSON-safe `{__jsExpr: <source>}` shape and is written back as `!!js`), plus two guard rails: **an existing file that cannot be parsed or read is never overwritten**, and parse failures surface as visible warnings instead of silence; a missing file still means "nothing there yet".
> - **Session format version under a pnpm-isolated install (issue #74)**: with a global pnpm install the `installAnchor` sits inside a `.pnpm` store segment whose siblings have no `dsh-session` (and `dsh` does not depend on it), so the old two-layout lookup always missed → a startup warning on every boot and the import/sync "format ahead" check skipped entirely. The resolver now walks up to the nearest `.pnpm` and scans `@deepseek-ai+dsh-session@*` segments (preferring the version matching the local dsh; never guessing when ambiguous), and logs the paths it tried on failure. The same layout derivation is now a single implementation shared with the verify gate and the profile list.

> **M1 会话修复引擎加固：拆掉一个会毁数据的陷阱 + 装上真 codec 复验门与只读检测**
> 一条 v0 打包行的判据错误，让 1194 份真机会话日志里的 **407 份**被判成「需要损失性修复」；按该计划执行会丢弃 **865,098 / 876,680 行（98.7%）**。本轮修掉这个判据，并把「写前复验」「有损预览」「引用闭包」「只读检测」四道护栏补齐。
>
> - **packed 行假空洞（真机 407 例）**：v0 打包行（`text-chunks` / `reasoning-chunks` / `tool-call-chunks`）**没有 `seq` 成员**，一行按 `seq0` + payload 展开成 N 个事件（官方 `decodePackedRun`：`firstSeq = seq0`、`eventCount = payload.length`）。旧判据只读 `seq` → 打包行被当成「无 seq 行」跳过却保留上一个 `lastSeq`，于是打包行之后的第一条标量行被误判为 seq 空洞。真机：**lossy-required 407 / nothing-to-fix 787**；407 份**全部是 v0 代际**日志（`session.jsonl.zstd`，header `version:0`），v3/v4 零误判。复核脚本 `.tmp/probe-session-repair.mjs`。
> - **判据分两层，不得混同**：(i) **形状不可判定**（缺 `seq0` / 载荷非数组 / 长度非安全整数 / `dt` 长度 ≠ len-1 / 带严格键集外成员 / 无 `seq0` 的未知非 packed 类型）→ 视为**不透明跨度**，禁止跨越它下连续性结论，计划 refuse；(ii) **形状可判定但 `seq0` 与运行计数不衔接** → 这是**真实 seq 空洞**，与标量行空洞同待遇（默认 refuse；显式 `allowLossy` 才在首个异常处截断）。把它当 opaque 会让同一种语义因前一行的物理编码不同而有两种待遇。
> - **帧粒度规则**：`≤200 行/帧` 只约束**本次重编码**的帧；**未触及帧（帧内无被丢行且全部保留）必须逐字节复用**，即使它原本超过 200 行 —— 真机有 **226 个事件帧 >200 行、最大 8654 行**，那是 DSH 自己写出的形态，字节保真优先于自定上限。
> - **真 codec 复验门**：写后（以及有损计划应用前）用 DSH 官方 `createSessionFormatCatalogWithChildren` + 逐行 `decodeRow` + `finish` 复验；**能力不可用 → `unavailable`（unverified）且绝不宣称成功**；**确定性失败 → 用备份自动回滚**；`unavailable` **不触发回滚、不写成功台账**、但**仍写台账**以保证已应用的修复可回滚。
> - **有损计划预览可见**：`lossy-required` 的计划必须给出真实的 `truncate-tail` 条目与丢弃行数（旧实现给的是空动作清单 —— 用户被告知「需要损失性修复」却说不出将丢什么）。
> - **引用闭包闸门**：closer-drop 候选若被保留行引用 → **不计划该动作**（零损动作优雅降级）；截断造成「引用目标由存在变不存在」→ **在 planner 内整体 refuse**（不允许「先给 lossy 预览、再在 apply 期拒绝」）。
> - **只读检测扩展**：会话体检新增 `empty-tool-call-id` / `duplicate-tool-call-id` / `tool-result-id-mismatch` 三个码，并让 `missing-message-id` / `dangling-tool-call` 真正产出；严重级按**代际 + 载体**分级（v4 与 pre-v4 下缺 message id、空 tool-call id、重复通告同一 advertised tool call 都是**前台读盘管线拒读** → `unloadable`；版本读不出 → `nextRequestFails` + `codec-uncalibrated`）。**只报不修**。
> - **CLI / 离线救急台如实反映 verify 三态**：现役可读 / 迁移链可还原 / 未验证 —— 不再把「写完了」说成「已可加载」。
> - **口径（不得夸大）**：① 修掉 packed 误判 **≠** 这些 v0 日志变得可读 —— 真 codec 对 407 份复验 = **405 失败 / 2 通过**，失败原因是 v0→v1 迁移拒绝（`summary requires notice form` / `unsupported descriptor version 2` / `unclassified message source`），与 seq 无关；那 2 份的正确表述是「**可被迁移链还原**」，不是「DSH 能直接读」（官方 `resolveCurrentLog`：pre-v4 没有「当前日志」）。② 其中 `session-66add64c-…`（1160 行）**正是会被旧的有损路径毁掉的那一份**（现状 `allowLossy` 只留 23 行、丢 1137 行）—— 这是本轮最强的修复动机。③ **本轮收益为零的事实要如实说**：修复执行覆盖 **0**（真机修复计划恒为 `nothing-to-fix`）、新增只读检测真机命中 **0**、真 codec 门的真机覆盖有限（本机最新代际 < v4 占 **80.67%**，默认解析下多为 `unavailable`）。它是「拆陷阱 + 装护栏与闸门」，**不是**「修好了一批会话」。
> - 数字口径（2026-10-06 真机快照）：units **1195**（日志 **1194**），最新代际 {v0: **442** / v3: **522** / v4: **231**}，`KNOWN_SESSION_EVENT_TYPES.size = **59**`，`SESSION_FORMAT_VERSION = **4**`。
>
> **M1 session-repair hardening: removing a data-destroying trap and adding a real-codec verify gate plus read-only detection**
> One wrong judgement about a v0 packed row made **407 of 1194** real session logs look like "lossy repair required"; executing that plan discards **865,098 / 876,680 rows (98.7%)**. This round fixes the judgement and adds four guard rails: pre-write verification, lossy preview, reference closure, and read-only detection.
>
> - **Packed-row phantom gaps (407 real cases)**: v0 packed rows (`text-chunks` / `reasoning-chunks` / `tool-call-chunks`) carry **no `seq` member**; one row expands into N events via `seq0` + payload (official `decodePackedRun`: `firstSeq = seq0`, `eventCount = payload.length`). The old judgement read only `seq`, skipped packed rows while keeping the previous `lastSeq`, and therefore reported the first scalar row after a packed run as a seq gap. Real machine: **lossy-required 407 / nothing-to-fix 787**, and all 407 are **v0-generation** logs (`session.jsonl.zstd`, header `version:0`); v3/v4 have zero false positives. Probe: `.tmp/probe-session-repair.mjs`.
> - **Two judgement layers, never conflated**: (i) **undecidable shape** (missing `seq0` / payload not an array / non-safe-integer length / `dt` length ≠ len-1 / extra members outside the strict key set / unknown non-packed type without `seq0`) → an **opaque span**; never draw a continuity conclusion across it, and refuse the plan; (ii) **decidable shape whose `seq0` does not line up with the running count** → a **real seq gap**, treated exactly like a scalar-row gap (refuse by default; truncate at the first anomaly only under explicit `allowLossy`). Treating (ii) as opaque would give one semantic two different verdicts depending on how the previous row happened to be encoded.
> - **Frame granularity**: `≤200 rows/frame` constrains only frames **this run re-encodes**; **untouched frames (no dropped row inside, everything kept) must be reused byte-for-byte**, even when they were larger than 200 rows — the real machine has **226 event frames above 200 rows, the largest 8654 rows**, and those are shapes DSH itself wrote. Byte fidelity beats a self-imposed cap.
> - **Real-codec verify gate**: after writing (and before applying a lossy plan) the log is re-verified through the official `createSessionFormatCatalogWithChildren` + per-row `decodeRow` + `finish`; **capability unavailable → `unavailable` (unverified), never reported as success**; **deterministic failure → automatic rollback from the backup**; `unavailable` **does not roll back and does not record a success ledger entry**, but **still writes the ledger** so repairs that were applied remain rollback-able.
> - **Lossy plans are visible before they run**: a `lossy-required` plan must carry the real `truncate-tail` entry and the number of rows it would drop (the old implementation returned an empty action list, telling users a lossy repair was needed without saying what would be lost).
> - **Reference-closure gate**: a closer-drop candidate referenced by a kept row is **not planned** (a zero-loss action degrades gracefully); a truncation that turns a referenced seq from "present" into "missing" makes the planner **refuse outright** (no "show a lossy preview, refuse at apply time").
> - **Read-only detection**: session health gains `empty-tool-call-id` / `duplicate-tool-call-id` / `tool-result-id-mismatch`, and `missing-message-id` / `dangling-tool-call` are actually produced. Severity is classified **per generation and per carrier** (on v4 and pre-v4 a missing message id, an empty tool-call id, or a repeated advertised tool call is rejected by the **foreground read pipeline** → `unloadable`; an unreadable version → `nextRequestFails` + `codec-uncalibrated`). **Reported, never repaired.**
> - **CLI / offline rescue console report the three verify states honestly**: readable-now / restorable-through-the-migration-chain / unverified — "the write finished" is no longer presented as "it loads".
> - **Non-negotiable wording**: ① fixing the packed-row judgement does **not** make those v0 logs readable — the real codec verifies **405 failures / 2 passes** out of 407, and the failures are v0→v1 migration refusals (`summary requires notice form` / `unsupported descriptor version 2` / `unclassified message source`), unrelated to seq; the 2 passes are correctly described as "**restorable through the migration chain**", not "DSH can read them directly" (official `resolveCurrentLog`: pre-v4 has no "current log"). ② One of them, `session-66add64c-…` (1160 rows), **is exactly the file the old lossy path would have destroyed** (it kept 23 rows and dropped 1137) — the strongest motivation for this round. ③ **Say the zero-benefit facts out loud**: repair execution coverage is **0** (real-machine repair plans are always `nothing-to-fix`), the new read-only detection hits **0** real cases, and the real-codec gate has limited real coverage (on this machine **80.67%** of units have a newest generation below v4, which resolves to `unavailable` by default). This round removed a trap and installed guard rails — it did **not** fix a batch of sessions.
> - Number baseline (real-machine snapshot, 2026-10-06): units **1195** (logs **1194**), newest-generation split {v0: **442** / v3: **522** / v4: **231**}, `KNOWN_SESSION_EVENT_TYPES.size = **59**`, `SESSION_FORMAT_VERSION = **4**`.

> **全仓对抗审计修复**：本轮对**整仓**做了一次对抗性审计（七个区域审计 + 三轮横向扫查 + 每个修复配独立验证），
> 收敛出 **44 项缺陷：40 项闭环、5 项部分闭环、2 项等第三方写者落盘后复扫**。修的主要是**静默数据风险**，
> 而不是看得见的报错。
>
> - **同步上传不再把「远端索引 404」当成空集合**（WebDAV + S3）：此前会把远端**仍被引用**的 blob 当成
>   无人引用而回收 —— **不可恢复**。现在写任何字节之前先自证远端有无历史内容：有证据就中止并说明，
>   全新远端首次推送行为逐字不变，探针读不到一律按「有内容」处理（fail-closed）。
> - **「读不到」不等于「没有」**（三处同族）：只有真不存在（ENOENT）才算「本来就没有」，权限 / 占用 / IO
>   错误一律按「存在」处理。此前一次瞬时 EACCES 会让声明的 `patchedDependencies` 被从**将要写入的**
>   `pnpm-workspace.yaml` 里剔除（issue #35 的症状）。
> - **S3 / gist 的错误提示不再显示裸键名**（18 + 16 个键）：传输层的本地文案键与宿主的翻译器互不认识，
>   真机弹的是 `sync.s3.requestFailed` 这类键名。
> - **MCP 的 `args` / `url` / `command` / `cwd` 不再进包**，凭据泄漏面收窄；条数触顶与文件过大的
>   **截断不再静默**，一律计数并回传。
> - **导入时用户取消勾选的会话不再被算作「搬迁失败」** —— 此前会 no-op 地触发整笔导入回滚。
> - **恢复面板把「枚举失败」与「确实没有残留」区分开**：失败可见、可重试，但不再让整页失败。
> - **同 id 工作区记录归并不再抛 `TypeError`**（畸形 `sessionIds` 元素），校验补上元素级检查。
> - **脱敏口径统一**：`bearer` 按 RFC 7235 / 6750 **大小写不敏感**（规范 `Bearer …` 的行为逐字不变），
>   且 `sk-` 不再误剥 `task-management` / `risk-assessment` 这类正常词，同时不削弱对真实密钥形态的检出。
> - **同一语义不再有两套实现**：`redact()` 与扫描器共用同一张值形状表（另加防漂移守卫），
>   宿主与客户端的同构常量收敛到**零依赖单一来源**。
> - **文档与计数不再漂移**：路由计数订正为 **77 = 70 + 7** 并加了散文守卫；`AGENTS.md` 的容量余量
>   从 96 B 提到 2,384 B。
> - 🧪 **验证**：完整树上 `typecheck` / `typecheck:tests` / `build` 全 0；`npm test` **3690 例 / 3688 通过 /
>   0 失败 / 2 跳过**（相对基线 +246 例、零新增失败）；客户端产物自包含守卫 1/1；真机隔离实例
>   **7/7 关键路由 200**、界面数字与磁盘事实逐项一致。
>
> **Repository-wide adversarial audit**: this round audited the **whole repository** (seven area audits plus
> three horizontal sweeps, with an independent verifier for every fix) and converged on **44 defects:
> 40 closed, 5 partially closed, 2 awaiting a third-party writer**. Nearly all of them were **silent data
> risks**, not visible errors.
>
> - **A remote index 404 is no longer treated as an empty set** on sync upload (WebDAV + S3): blobs that were
>   still referenced could be garbage-collected — **irrecoverably**. The upload now proves the remote has no
>   prior content before writing a single byte: with evidence it aborts and says so, a genuinely fresh remote
>   behaves exactly as before, and an unreadable probe counts as "has content" (fail-closed).
> - **"Cannot read it" is not "it is not there"** (three places in one family): only ENOENT means "never
>   existed"; permission, busy and IO errors count as "it exists". A single transient EACCES used to drop a
>   declared `patchedDependencies` entry from the **about-to-be-written** `pnpm-workspace.yaml` (the issue #35 symptom).
> - **S3 and gist error messages no longer show raw keys** (18 + 16 keys): their local catalogs were unknown to
>   the host translator, so users really saw `sync.s3.requestFailed`.
> - **MCP `args` / `url` / `command` / `cwd` no longer reach the bundle**, narrowing credential exposure, and
>   truncation (too many entries, oversized files) is **no longer silent** — it is counted and reported.
> - **Unchecked sessions are no longer reported as a failed relocation**, which used to trigger a full rollback for nothing.
> - **The recovery panel separates "enumeration failed" from "there is genuinely nothing left"**: visible,
>   retryable, and no longer fatal to the page.
> - **Merging duplicate workspace records by id can no longer throw `TypeError`** on malformed `sessionIds`
>   elements, and validation now checks element types.
> - **One redaction rule set**: `bearer` is **case-insensitive** per RFC 7235 / 6750 (canonical `Bearer …` is
>   byte-for-byte unchanged), and `sk-` no longer strips ordinary words such as `task-management` /
>   `risk-assessment` while every real key form stays detectable.
> - **No more two implementations of one rule**: `redact()` and the scanner share one value-shape table (with
>   anti-drift guards), and the host/client duplicate constants collapse into a **zero-dependency single source**.
> - **Documentation and counters no longer drift**: the route count is corrected to **77 = 70 + 7** with a prose
>   guard, and `AGENTS.md` headroom went from 96 B to 2,384 B.
> - 🧪 **Verification**: on the complete tree `typecheck` / `typecheck:tests` / `build` all exit 0; `npm test`
>   **3690 tests / 3688 passing / 0 failing / 2 skipped** (+246 vs baseline, zero new failures); the client
>   bundle self-containment guard passes 1/1; a real isolated instance served **7/7 key routes with HTTP 200**
>   and every UI number matched the on-disk facts.

> **性能修复**：本轮修的是**「总览」页每次都要等十几秒到半分钟**的问题 —— 根因是首屏把只读预览
> 也当成了真实导出，并且一次预览里叠加了三处重复的全量读取。真机（24 个 settings namespace、
> 12 个本地源插件）实测：全量预览 27.6 s → 现在首屏不再等它。
>
> - **预览不再打包本地插件**：`plugins` 分区此前没有 `preview()`，调用方退回 `export()`，
>   于是每次打开「总览」都会为每个 `link:`/`file:` 插件 spawn 一次 `npm pack`
>   （真机 12 个 ≈12 s）。现在 `PluginsAdapter.preview()` 只读清单、patch 行、pnpm-workspace 与
>   patch 文件，**零进程副作用**；本地源体积改为**零 spawn 只读度量**（`file:` 源按一次 `stat`；
>   `link:` 目录走新增的宿主门面 `FileSystemFacade.dirSizeBytes()` —— 跳过 `node_modules`、不跟随
>   链接目录，给出的是 pack 产物的量级上界），单元清单与导出产物逐项同口径（含 `fileCount` 与原子组）。
> - **settings / credentialsStatus 只读一趟**：宿主 `SettingsProvider.describe()` 是「无参 = 全量」，
>   逐个 namespace 调用实际是 O(N²)（真机 24 个 ≈1.7 s，两个分区各来一遍）。新增可选能力
>   `SettingsFacade.describeAll()`，适配器一次读回全部 namespace 再本地取用；宿主未实现或调用
>   抛错时逐字退回原路径，告警文案不变。
> - **总览页首屏不再等预览**：`HomePanel` 拆成「5 个毫秒级只读接口」与「分区构成」两段，
>   首屏不再被最慢分区拖住；分区构成卡改为**始终渲染**，数据未到先显示骨架（`读取中…`），
>   失败显示 `读取失败 · 将整体导出`，合计位在未到货时显示加载态而不是 0。
>
> **Performance**: the Overview page no longer makes you wait. Three separate causes were stacked into
> one first paint: the read-only preview was running the real export path, and two sections re-read every
> settings namespace once per name.
>
> - **Preview no longer packs local plugins**: the `plugins` section had no `preview()`, so the caller fell
>   back to `export()` and spawned one `npm pack` per `link:`/`file:` plugin (~12 s on a real machine with
>   12 local sources) every time the Overview opened. `PluginsAdapter.preview()` is now side-effect free;
>   local source sizes are measured read-only without spawning anything (`file:` sources by a single `stat`;
>   `link:` directories through the new host facade `FileSystemFacade.dirSizeBytes()`, which skips
>   `node_modules` and never follows linked directories and is an order-of-magnitude upper bound on the pack
>   output), and its unit list matches the exported one item for item.
> - **settings / credentialsStatus read once**: the host `describe()` is "no argument = everything", so
>   calling it per namespace is O(N²) (24 namespaces ≈1.7 s, twice per preview). A new optional
>   `SettingsFacade.describeAll()` reads them all in one call; hosts that lack it (or that throw) fall back
>   to the old per-name path with identical warnings.
> - **The Overview first paint no longer awaits the preview**: `HomePanel` now loads the five fast read-only
>   APIs first and the section composition separately. The composition card always renders, showing skeleton
>   rows (`Loading…`) until the data arrives and `Load failed · export everything` on failure.

> **本轮修复**：外壳里配好的 MCP 服务器与技能**备份不到** —— 导出包里 `mcp/servers.json` 恒为空、
> `custom/skills/` 一个条目都没有，而插件报的是「成功」。根因是两处「只看了一个地方」：MCP / prompts /
> 插件激活行的 patch **只读了 home 层**，而外壳真正写进去的是**档案层** `profiles/<name>/cordis.patch.yml`；
> 技能**只扫了 `$DSH_HOME/skills`**，而外壳的技能来自插件注册表。现在 patch 行按层读取、写回原层，
> 技能经外壳的 `skills` 服务收编，备份与回滚都记住每一行属于哪一层。
>
> **Theme**: MCP servers and skills configured in the shell could not be backed up at all (issue #71) —
> the bundle's `mcp/servers.json` was always empty and `custom/skills/` had no entries, while the plugin
> reported success. The plugin read only the home layer of the patch file for MCP / prompts / plugin
> activation rows (the shell writes them into the **profile layer**), and it scanned only
> `$DSH_HOME/skills` for skills while the shell serves them from its plugin registry. Patch rows are now
> read per layer and written back to the layer they came from, skills are collected through the shell's
> `skills` service, and backup/rollback record the layer of every row.

#### 🔌 修复：备份不到外壳的 MCP 与 Skills（issue #71）· MCP / skills not backed up (issue #71)

- 🔌 **MCP 服务器现在从两个 patch 层读出**：`$DSH_HOME/cordis.patch.yml`（用户层）与
  `$DSH_HOME/profiles/<name>/cordis.patch.yml`（档案层）按 **DSH 自己的合并优先级**取有效行（home 层后合并 ⇒
  优先级更高），同名 `lineId` 只保留优先级最高的那一条；每条导出条目记下自己的来源层。
  **MCP servers are now read from both patch layers**, merged in DSH's own precedence order (the home
  layer wins), with the source layer recorded per entry.
- ✍️ **导入写回原层，不再一律写 home 层**：来自档案层的行写回档案层（并且是**目标机当前档案**），来自用户层的
  写回用户层；旧备份包没有层字段 ⇒ 按用户层处理（改造前行为，不猜）。同一根因下 prompts 分区与插件激活行
  一起修好。**Imports write back to the layer a row came from** — profile-layer rows go to the target
  machine's current profile; bundles from older versions have no layer field and keep the old home-layer
  behavior. Prompts and plugin activation rows are fixed by the same change.
- 🧩 **技能经外壳的 `skills` 服务收编**（`ctx.skills.list()` / `get(name)`）：注册表里的技能按
  `<name>/SKILL.md` 虚拟路径并入 `custom/skills/`，frontmatter 只写 DSH 认的键（`name` / `description` /
  `whenToUse`，调用策略写 `disable-model-invocation` / `user-invocable`）；**同名时磁盘原文优先**，
  服务不可用就退回纯目录扫描（只记 warn，不编造告警）。**Skills are collected through the shell's `skills`
  service** as virtual `<name>/SKILL.md` paths; on-disk files win on the same path, and a missing service
  degrades to directory scanning.
- 🛟 **备份与回滚记住 patch 行的层**：快照条目记录 `file`，回滚写回**原层**（旧快照缺该字段 ⇒ 用户层）；
  计划项去重键把层算进去，档案层的行不再被 home 层的同名行吞掉；整文件还原接受**任一层**的
  `cordis.patch.yml` 备份。**Snapshots and rollback now record the layer of every patch row.**
- 🧾 **多行技能字段不再写出非法 YAML**：服务技能的 `description` / `whenToUse` 可能是块标量
  （真机 `dsh-reverse-skill/skills/binary-diff` 是 4 行 211 字符），重建 frontmatter 按三档编码 ——
  以恰好一个换行结尾的多行值写块标量 `|`（尾换行交给 clip chomping 还原）、含换行 / 回车 / 控制字符的
  写双引号 + 转义、其余仍是单引号；解析回来**逐字符相同**。原先只做单引号转义，多行值会跨行 ⇒ 外壳判
  `invalid YAML frontmatter` 并**丢掉整个技能**（比不备份更糟）。**Multi-line skill fields are now encoded
  as valid YAML** (block scalar / double-quoted escapes / single-quoted), so the shell can never drop a skill
  over frontmatter.
- 🧪 **用例**：新增 `src/core/patch-layers.test.ts`（层优先级 / 写回层解析 / 单层读失败不阻塞），
  扩充 `src/adapters/files.test.ts`（技能服务合并、磁盘优先、服务缺失、路径安全、**多行字段的 YAML 合法性**）、`mcp.test.ts`、
  `prompts.test.ts`、`plugins.test.ts`、`tests/core/patch-file-snapshot.test.ts`（快照记层 + 回滚写回原层）。

> **本轮修复**：一键同步**永远收敛不了** —— 4 个空 settings 分区（`permission` / `locale` /
> `ui-settings-general` / `agent-preset-registry`）与 `self:sync/sync-autosync.json` 每同步一次就会
> 重新出现在差异列表里，连续 7 次 `completed` 事务全部命中，界面却报「成功」。根因是两处彼此独立的
> 判定缺陷：settings / providers 把「目标为空 → 新建」排在了「值相等 → 跳过」之前，而两端值都是空的
> `{}` 时，写回 `{}` 是一次空写入，下一轮读回来还是 `{}` ⇒ 永远判「新建」；`self` 分区按**整文件哈希**
> 比对，而自动同步配置里的 `lastRunAt` / `consecutiveFailures` 等运行态字段每轮都被调度器改写 ⇒
> 哈希永远不同、永远判「冲突」（点「应用」还会把远端的陈旧运行态倒灌回本机）。现在两处都按预期判
> 「跳过」，而「目标非空 + 导入为空」仍判「冲突」—— 不借「跳过空值」静默清空本机配置。
>
> **Fix**: one-click sync could never converge. Four empty settings namespaces (`permission` / `locale` /
> `ui-settings-general` / `agent-preset-registry`) and `self:sync/sync-autosync.json` came back in the diff
> list on every single sync — seven consecutive `completed` transactions hit them all — while the UI reported
> success. Two independent judgement bugs: settings / providers tested "target is empty → create" before
> "values are equal → skip", so when both sides held an empty `{}` the "write" was a no-op that left the next
> read identical (create forever); and the `self` section compared **whole-file hashes**, while the autosync
> config's run state (`lastRunAt`, `consecutiveFailures`, …) is rewritten by the scheduler after every run, so
> the hashes never matched (conflict forever — and applying it pushed the remote's stale run state back onto
> this machine). Both now skip as expected, and a non-empty target against an empty import is still a conflict,
> so local configuration is never silently wiped.

#### 🔁 修复：一键同步永不收敛（issue #73）· One-click sync that could never converge (issue #73)

- ⚙️ **settings / providers 判定顺序修正**：`planNamespaceItems` 与 `ProvidersAdapter.analyzeImport` 把
  「值相等 → 跳过」提到「目标为空 → 新建」之前，两端皆 `{}` 时不再反复产生空写入。`ui` 分区与
  `providers` 共用同一判定，同源生效；「目标为空 + 导入非空」仍是新建、「目标非空 + 导入为空」仍是冲突。
  **Equal values are now checked before emptiness in settings, ui and providers**, so two empty `{}` values
  skip instead of creating again on every sync.
- 🧾 **`self` 调度配置剔除运行态后再比对**：`FileCollectionAdapter` 新增可覆写的比对口径钩子，`self` 对
  `sync/sync-autosync.json` 与 `sync/backup-schedule.json` 剔除 `lastRunAt` / `lastRunStatus` /
  `lastRunMessage` / `lastRunHistoryId` / `consecutiveFailures`（含 v2 `channels.git` / `channels.webdav`
  嵌套）后按**键排序**稳定序列化比对；配置本体不同仍判冲突，文件解析不出 JSON 时回落整文件哈希
  （「判不出来」≠「判为相同」）。其余 `self` 白名单文件口径不变。**The self section now compares its two
  scheduler configs without run-state fields**, serialized with sorted keys so a hand-edited key order cannot
  create a phantom conflict; a real configuration change is still a conflict, and an unparsable file falls back
  to the whole-file hash.
- 🧪 **用例**：新增 5 条回归 —— settings / providers「两端皆 `{}` → 跳过」「目标非空 + 导入 `{}` → 冲突」，
  `self`「仅运行态不同 → 跳过（键序不同亦然）」「配置本体不同 → 冲突」「坏 JSON 回落整文件哈希」
  「口径不外溢（`sync-config.json` 仍按字节判）」。**Five regression tests** cover the empty-value skip, the
  non-empty-target conflict, run-state-only skip, a real config change, unparsable JSON, and the scope boundary.

> **会话体检不再整片误报「子代理缺父」（真机 798/801 → 0）**
> 旧实现在调用方没给「已知会话 id」时用 `?? new Set()` 把「未知」当成「确知为空集」，于是「父对话存在性」判据对**每一条**子代理会话都成立 —— 真机 801 条里有 **798 条**被误报 `subagent-without-parent`（`bySeverity.invisible=798`）。现在「未知」与「确知为空」严格分开（`knownSessionIds` 缺省 = 不判、显式空集才判），采集器自己从遍历结果自证集合；复算：默认解析下误报 **0**，显式空集模拟下仍有 801 条（证明不是靠放宽判据换来的）。
>
> **The session check-up no longer reports "subagent without parent" en masse (798/801 on a real machine → 0)**
> The old code turned "unknown" into "known to be empty" with `?? new Set()` whenever the caller supplied no known-session-id set, so the parent-existence predicate held for **every** subagent session — **798 of 801** units on a real machine were flagged `subagent-without-parent`. Unknown and known-empty are now strictly separate (`knownSessionIds` absent = do not judge; an explicit empty set = judge), and the collector derives its own set from the traversal. Re-measured: **0** false positives under the default parse, still 801 under an explicit empty set (proving this was not bought by loosening the predicate).

> **批量修复的失败分支不再丢 `verify` / `rolledBack`（危险态曾对用户不可见）**
> 一键修复在「某条失败」的分支里丢掉了逐条 `verify` 与 `rolledBack` 字段：界面因此可能把**回滚失败（`rolledBack:false`，会话可能处于中间态）**渲染得与成功无异，同时承诺文案与实际状态分叉。现在三态（现役可读 / 迁移链可还原 / 未验证）与回滚结果一律逐条回传并各自有文案键（「未执行 / 已回滚」**绝不显示为成功**，回滚失败单独显红）。
>
> **The batch repair no longer drops `verify` / `rolledBack` on the failure branch (a dangerous state used to be invisible)**
> The one-click repair dropped the per-item `verify` and `rolledBack` fields on its "one item failed" branch, so the UI could render a **failed rollback (`rolledBack:false`, possibly a half-applied session)** as if nothing had happened, while the promise text diverged from reality. The three verification states and the rollback outcome are now always returned per item, each with its own copy key ("not applied / rolled back" **never renders as success**; a failed rollback is shown in red on its own).

> **复验门不再因缓存键与判等口径不一致而翻转结论（真机 v4 曾被判 `decode-failed` 并回滚）**
> 复验门的 catalog 解析曾只按 `plan.root` 缓存、等价性也只按 root 判定，于是**同一进程内同一输入**会因前一次调用改变了缓存而给出不同结论（实测等价性翻转 + 本机 v4 被误判 `decode-failed` 并触发回滚）。现在任何依赖日志 header 的判定都**按该日志的 `headerVersion` 重跑**，等价性用 `equivalentToReadPath` 判定：`createRestore(strict+transformed)` 只在 `header.version ===` 当前代际时可达（本机 v4），pre-v4 走迁移链 ⇒ 可以 `verified` 但**不等于 DSH 读盘路径**。
>
> **The verify gate no longer flips its verdict because its cache key and its equivalence test disagreed (a real v4 log was judged `decode-failed` and rolled back)**
> Its catalog resolution cached by `plan.root` alone and judged equivalence the same way, so **the same input could produce different verdicts inside one process** (observed: equivalence flipped, and a v4 log on this machine was misjudged `decode-failed`, triggering a rollback). Every log-header-dependent decision is now re-run per that log's `headerVersion`, and equivalence is decided by `equivalentToReadPath`: `createRestore(strict+transformed)` is only reachable when `header.version` equals the current generation (v4 here), while pre-v4 goes through the migration chain — verifiable, but **not equivalent to the DSH read path**.

> **面板三处「你看到的与实际不符」（含两条新护栏）**
>
> - **布局归位卡被挤成一行**：整卡外层误用 `.snapshotRow`（横向 flex 行）、小节标题误用 `.snapshotRowMain`（`flex:1` + `nowrap`）⇒ 标题、三行说明、按钮与计划摘要被排进同一行、文字被挤成竖排（用户截图）。改为 `.card` 容器 + `.groupLabel` 小节标题 + `.snapshotList`/`.reportScroll` 纵向列表 + `.actionRow` 按钮行。
> - **渲染文案里的字面 `\*\*`**：面板是纯文本渲染（无 markdown 解析），`sessions.repair.*` 的四条 zh 文案与布局归位的 `refreshHint` 会把 `\*\*` 原样显示成星号（英文侧用的是大写强调，zh/en 也不对称）。全部去标记。
> - **把「回滚失败」说成「已复原」**：布局归位的 `refreshHint` 原写「失败项已逐条回滚」，但失败项可能是 `rolledBack:false`（回滚自身失败）。改为「已逐条**尝试**回滚，回滚失败的项会单独标红（绝不显示为已复原）」。
> - **两条新护栏**：`src/client/recovery/recovery-panel-layout.test.ts`（源码级断言小节外层必须是 `.card`、标题必须是 `.groupLabel`、行列表必须在 `.snapshotList` 里 —— 这类「容器类选错」类型检查/模型单测/bundle 护栏**都抓不到**）；`src/client/recovery/recovery-locales.test.ts` 的类级守卫（zh/en 任何值含 `\*\*` 即红，含变异验证：注入 → 红并点名键、还原 → 绿）。
>
> **Three "what you see ≠ what is true" fixes in the panel (plus two new guardrails)**
>
> - **The layout-relocation card was squeezed into one row**: the card wrapper wrongly used `.snapshotRow` (a horizontal flex row) and section titles used `.snapshotRowMain` (`flex:1` + `nowrap`), so the title, three hint lines, buttons and plan summary all landed on one line with vertical-wrapped text (user screenshot). Now: `.card` container, `.groupLabel` section headers, `.snapshotList`/`.reportScroll` vertical lists, `.actionRow` button rows.
> - **Literal `\*\*` in rendered copy**: the panel renders plain text (no markdown), so four zh `sessions.repair.*` strings and the layout `refreshHint` showed asterisks verbatim (the English side used uppercase emphasis instead — also an asymmetry). All markers removed.
> - **"Rollback failed" was reported as "restored"**: the layout `refreshHint` said failed items "were rolled back individually", but an item can be `rolledBack:false` (the rollback itself failed). It now says rollbacks are **attempted** per item and any failed rollback is flagged separately — never shown as restored.
> - **Two new guardrails**: `recovery-panel-layout.test.ts` (source-level assertions that the section wrapper is `.card`, headers are `.groupLabel` and row lists are inside `.snapshotList` — a class of defect that typecheck, model unit tests and the bundle guardrail **cannot** catch) and the class-level guard in `recovery-locales.test.ts` (any `\*\*` in zh/en fails the suite; mutation-verified).

> **致谢 / Thanks**：本轮的同步通道「选择/新建私有仓库」与链接跟随边界修复（[#67](https://github.com/xiajiajun516/dsh-config-manager/pull/67)）、
> 总览首屏性能修复（[#68](https://github.com/xiajiajun516/dsh-config-manager/pull/68)）、MCP / Skills 备份修复
> （[#72](https://github.com/xiajiajun516/dsh-config-manager/pull/72)）均由 **@iuuuuuuuu** 贡献。
>
> **Thanks**: the sync repository picker and the link-traversal boundary fix ([#67](https://github.com/xiajiajun516/dsh-config-manager/pull/67)),
> the Overview first-paint performance fix ([#68](https://github.com/xiajiajun516/dsh-config-manager/pull/68)) and the
> MCP / skills backup fix ([#72](https://github.com/xiajiajun516/dsh-config-manager/pull/72)) were all contributed by **@iuuuuuuuu**.

## [0.1.69] - 2026-10-04

> **本版已发布**：覆盖此前数轮并行落地的工作（会话跨机迁移与体检、UI v2 信息架构、磁盘占用体检、
> 版本更新检查、加密备份恢复入口、SAFE MODE 出口），以及本轮集中修复的六个上报 issue（#55–#60）。
> **Released**: this version ships several rounds of parallel work plus the six reported issues fixed here (#55–#60).
>
> 本轮修的是**「对话消失」的第二类根因**：DSH 的会话日志按 `header.version` 分版本，读不出的（更高的）
> 格式会被 DSH **静默跳过** —— 不报错、不在工作区列表里。高版本能读低版本（V0→V4 迁移链），**反向不可读**，
> 而本插件的导出/导入/同步是逐字节搬运，于是「导入全部成功、对话一个不显示」。现在导入/同步会在**分析阶段**
> 就体检并告警，档案页也会显示每个档案的运行 DSH 版本与会话格式版本、对错配给出提示；**任一侧读不到版本
> 一律不提示**（不猜、不给假结论），也不会替 DSH 做格式迁移。
>
> **Theme**: the second root cause behind "my conversations disappeared" is now visible before it hurts.
> DSH stamps every session log with a `header.version` and **silently skips** logs it cannot read (no error,
> not in the workspace list), while higher builds can read lower ones but not the reverse. Since this plugin
> copies session logs byte-for-byte, imports and syncs now probe the bundle's session format versions during
> **analysis** and warn when the local DSH build cannot read them; the profiles page shows each profile's DSH
> version and session format version plus a mismatch hint. Unknown on either side stays quiet — no guessing,
> and no format migration inside the plugin.
>
> 同一轮还补上了**磁盘占用体检**：备份页现在能回答「我的备份占了多少盘、哪些能清」，并提供只作用于
> 可重建缓存的「立即清理」（快照与同步数据永不在此删除）。
>
> The same round adds a **disk-usage report** on the backups page — how much space the plugin's own
> artifacts take, what is reclaimable, and a one-click cleanup that never touches snapshots or sync data.
>
> 再加上两件「让用户看得懂」的事：**「关于」页可以检查插件更新**（只读探测 npm，给一条可复制的升级命令，
> 绝不自动安装）；**导入前的兼容性评分有了结构化原因**（来源 DSH 版本 / 平台 → 本机 + 逐条判定依据），
> 同步确认页也不再显示 `partial` 这种机器 token。
>
> Plus two things that make the plugin self-explanatory: the **About page can check for updates** (read-only
> npm probe that hands you a copyable upgrade command, never auto-installs), and the **import compatibility
> score now comes with structured reasons** (source DSH version/platform vs local, item by item).
>
> 而**最大的改动是界面本身**：一级信息架构从 7 个功能页签重建为 **4 个对象页 + ⌘K 命令面板**
> （首页 / 产物库 / 同步 / 环境），并在此后的真机自查里逐条修掉了它带出来的问题 ——
> 详见下面两节（`UI v2` 与 `UI v2 落地后的真机修复`）。
>
> **The biggest change is the UI itself**: the top-level IA is rebuilt from seven feature tabs into
> **four object-centric pages plus a ⌘K palette**, with the follow-up real-machine fixes listed in the
> two sections below.

### ✅ 本轮修复的上报 issue（按编号）· Reported issues fixed in this release

> 六条都在真机上复现并定位过，共同点是**失败都不显眼**：其中四个都是「操作报成功、但结果不完整 / 读不回来」，
> 用户只看得到症状（插件丢了、列表空的、密码输不进去），看不到原因。所以修复除了纠正行为，还都**把失败变可见**。
> 均已在 issue 上回帖确认（`confirmed` 标签），修复随本次发版交付。
>
> All six were reproduced and root-caused on a real machine. They share one trait: the failure was never loud —
> four of them reported success while leaving the result incomplete or unreadable. Each fix also makes the failure **visible**.

### 🔓 #55 加密备份的恢复入口 / Restoring encrypted backups

- 🐛 **从「备份文件」列表恢复加密备份不再报「不是合法的 ZIP 文件」**：勾了加密的备份落盘是
  DCA1 整包容器（文件名仍是 `.zip`），而**浏览器选文件**那条入口一直有形态探测 + 解锁阶段，
  **备份列表的一键导入**却把宿主路径直接送去分析 —— 容器被当 ZIP 解析，用户看到的是
  「缺少中央目录结束记录」，像是备份损坏，实际只差一步「解锁」。
  **Restoring an encrypted backup from the backup list no longer fails with "not a valid ZIP"**; the
  one-click import path skipped the unlock stage that the file-picker path already had.
- 🧩 **容器形态探测收敛为单一事实源**（`src/security/container-kind.ts`）：`containerKindOfBytes` /
  `readContainerKind`。文件形态**只读前 4 字节**（上传接口此前为看这 4 个字节把整份备份读进内存），
  读不到一律回落「明文」，绝不猜成加密。备份文件列表新增可选探测（`listBackupFiles(dir, { withContainerKind: true })`
  → `BackupFileMeta.containerType`，默认关闭，保留策略/磁盘体检保持零额外 I/O）。
- 🛡️ **三道防护纵深**：`/analyze`、`/plan`、`/execute` 收到未解锁的容器一律返回
  `code: 'encrypted-container'` + 可行动文案（不再让 ZIP 解析器的话术把用户引向「备份坏了」）；
  客户端据此**自动进入解锁阶段**（旧宿主 / 脚本直调也能兜住）。查看/对比入口对加密备份给出
  「先导入解锁」的说明，列表行加「已加密」徽章。
- ⚠️ **常量与实现分离**：`ENCRYPTED_CONTAINER_CODE` 放在**零依赖**的 `src/utils/shared-constants.ts` ——
  client 半若 import `security/container-kind.ts`，会把 security 桶 → `encryption.ts`（node:crypto/node:util）
  打进 `lib/client.js`，DSH 的 client loader 直接报 missed the module table，**整个插件不加载**（本轮实测
  并已由 `bundle-selfcontained` 护栏复核：bundle 的 require 只剩 react/react-dom/jsx-runtime）。

### 🛟 #56 SAFE MODE 不再是死结 / Safe mode is no longer a dead end

- 🐛 **「放弃恢复」现在会一并解除保护**：dismiss 此前只把事务移进 quarantine，而唯一的清除点挂在
  `verify(ROLLED_BACK)` 上 —— 事务已不在 `active/`，那条分支永远走不到。于是**界面显示「暂无需要
  处理的恢复事项」、写操作却持续 423、重启也无效**，用户只能去磁盘删 `transactions/safe-mode`。
  **Dismiss now clears safe mode** when no other unresolved incident remains (同一份判据，别的
  incident 还在时照旧保守保留保护)。
- 🧭 **状态如实可见**：`GET /recovery/status` 新增 `safeMode: { blocked, clearable }`；投影进渲染模型为
  `safeModeStuck`/ `safeModeBlocked`，「结案但保护仍开着」时计入 `recoveryRequired` 并渲染**显式解除入口**
  （危险按钮 + 二次确认），不再是空面板。
- 🚪 **补显式出口**：`POST /recovery/safe-mode/clear`（recovery prefix 路由下的子路径，不新增注册路由条目）
  - `RecoveryPort.clearSafeMode`。与 `lock/recover` 同处置：**故意不过 withMutationGate**（要解开的正是
  挡住写操作的保护，走 gate 必然 423），但**绝不无条件清标记** —— 还有 NEEDS_ATTENTION / 非终态事务时拒绝
  （`reason: 'unresolved-incidents'`），幂等返回 `not-blocked`。
- 🧪 测试：`tests/core/recovery-api.test.ts` 新增 4 例（dismiss 清标记 / 仍有未解决 incident 时保留 /
  status 的 blocked+clearable / 显式清除的确认与拒绝路径）、`src/client/recovery/recovery-view.test.ts` +3 例、
  `src/security/container-kind.test.ts` 5 例（含「只读 4 字节」的实测断言）、`src/sync/backup-files.test.ts` +2 例、
  `src/client/import/import-file-select.test.ts` +3 例。

### 🟡 #56 同步「部分成功」不再被说成成功 / "Partly successful" is no longer reported as success

- 🐛 **一条真机反馈揭出的第二条线**：webdav 同步时**插件安装失败**（pnpm 的成熟度等待期拦下），
  而插件安装在执行顺序上**排在凭据写入之前**，于是**密钥根本没导进来**；用户只看到「同步完成」，
  是靠事后翻日志才发现。根因不是顺序（顺序本身合理），而是**结果被低估**：插件安装失败是刻意的
  非致命 `warning`（§34.17：一个装不上的插件不该拖垮已成功的其余配置），而 `ok` 与 `warning` 无关，
  界面成功分支还直接弹绿 Toast —— 一串 warnings 被当成噪声。
  **The second root cause behind the same report**: the plugin install step (which fails first and sits
  *before* credentials in apply order) is deliberately non-fatal, so the sync still reported success while
  secrets were never written.
- 🧱 **「未生效项」成为结果的一部分**：`ImportResult.ineffective`（core）+ `ApplyItemsReport.ineffective`
  （sync）把 `status='warning'` 的计划项结构化回传（itemId / 分类 / 可读原因），**不改 ok 语义、不触发回滚**
  （字段只增不改；空数组时不出现 ⇒ 既有调用方逐字节不变）。同步路由透传并把历史记账改成
  「N 项（M 项未生效）」+ 非空 error 摘要，历史里不再是一条干净的成功。
- 🔔 **界面据实降级**：渲染模型新增 `partial` 类型（有未生效项时**不再**是 `ok`），成功 Toast 降级为
  warn 并给出条数，结果卡置顶渲染「部分成功：N 项未生效」+ 逐条列出未生效项（含各 adapter 自带的手动
  修复命令）。措辞与事实同强度：既不说是失败（没有回滚），也不说是成功（确实缺了东西）。
- 🧪 测试：`src/core/smoke.test.ts` 在既有「插件安装失败 → 非致命 warning」用例上补三条断言
  （进 ineffective / 带原因 / 不改变 ok 与 rollback）、`src/client/sync/sync-view-v2.test.ts` +2 例
  （partial 判定与「空/缺字段 → ok」的边界）。

### 📦 #57 `file:*.tgz` 的本地插件不再静默进不了备份 / Local plugins declared as `file:*.tgz`

- 🐛 `link:` / `file:` 的 spec 有两种**合法形态** —— 目录与**已打包的 tarball**。打包路径此前一律当目录
  spawn `npm pack`，真机上 9 个 `file:/abs/x.tgz` 插件**全部** `spawn ENOTDIR` 被跳过，而备份仍报
  `ok:true`（按设计只记 warning）—— 用户以为「备份成功 = 备份完整」，恢复时装不回这批插件。
  **A `file:` spec can point at a directory *or* at a prebuilt tarball**; the pack step only handled the former,
  so every `.tgz`-declared plugin failed with `spawn ENOTDIR` while the backup still reported success.
- 🔧 现在先 `stat` 判形态：**文件即 tarball → 直读收编、跳过 `npm pack`**（保留源文件名，只做文件名净化）；
  目录走原路径；**判不出形态一律回落目录流程**并给出可读告警（绝不猜成文件）。归档名仍恒为
  `local-plugins/<文件名>`、**不含任何路径分隔符**，与目录形态产出同一形态，导入端重写逻辑无需改动。
- 🧭 顺带修正 profile 目录来源：改用 `HostContext.profileDir`，不再按 `<home>/profiles/<name>` 硬拼
  （DSH 的档案目录不保证是默认布局，拼错会让相对 spec 解析到错误位置）。
- 🧪 `src/core/local-plugin-pack.test.ts` 新增 5 例（`.tgz` 直读且 `npm pack` 零调用 / 判不出形态回落 /
  超上限告警 / 目录与 `.tgz` 混合各走各的 / `safeTarballFileNameFor` 的穿越与回退）。

### 🧱 #58 从 git 源安装不再必然失败 / Installing from the GitHub source

- 🐛 本包以 `files: ["lib", ...]` 发布**预构建产物**，npm 安装不需要任何构建步骤；而
  `dsh plugin add git+https://...` 拿到的是**源码树** —— pnpm 需要在 clone 里跑一个构建入口才能得到 `lib/`。
  `scripts` 里此前**没有任何 pnpm 认的构建入口**（`prepare` 只在 `npm publish` 前校验、不参与安装），
  于是 git 安装 100% 失败于 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`，用户只看到 `dsh: plugin command failed`。
  **The npm release ships a prebuilt `lib/`, but a git install gets the source tree** and needs a build entry
  point that the package did not declare.
- 🔧 补 `prepare: npm run build`；README（中英）新增「从 GitHub 源码安装」段，写明 pnpm 11 的 `allowBuilds`
  白名单必须**逐字照抄 pnpm 打印的那一行**（含完整 git URL + commit sha；**只写包名不生效**），并给出更省事的
  替代路径（装 npm 预构建版）。真机复核：首轮按预期报错并打印可粘贴的键，加白名单后第二轮 exit 0，
  `lib/index.js` 与 `lib/client.js` **均产出**。
- 🧪 `tests/packaging-contract.test.ts` 新增三条 `G-21` 门禁：`prepare` 存在且真的调 `build`/`bundle`、
  `files` 含 `lib`、`lib` 仍被 `.gitignore`（缺任何一条，git 安装会静默拿到一个没有 `lib/` 的包）。
- ⚠️ **剩余边界（如实登记）**：pnpm 11 默认拦截 git 依赖的构建脚本，**这一步无法由包作者免除** ——
  安装者必须在 profile 的 `pnpm-workspace.yaml` 里授权一次。这是 pnpm 的供应链策略，不是本包的缺陷。

### 💾 #59 加密快照 >64 MiB 时远端列表不再恒为空 / Encrypted snapshots above 64 MiB list correctly again

- 🐛 **读写两侧体积口径不一致**：加密单文件布局把整份快照塞进一个 JSON（写入侧**没有体积守卫**），
  而读取侧走 `parseJsonSafe` 的**缺省** 64 MiB 上限 —— 那是防**不可信输入**的闸门。加密载荷经
  「JSON → base64 → 加密 → 再 base64」约 ×1.78 膨胀，勾上 `sessions` 后单文件轻松越界（真机 4 个快照均 ≈66 MiB）。
  越界的后果**全是静默的**：`list()` 逐条跳过 → 远端列表为空（而同一响应里 `currentSnapshotId` 却指着那条快照）、
  `download()` 报「快照损坏」→ 拉取/一键同步彻底不可用、`hasNewRemoteSnapshot()` 恒 false → 自动同步永远
  `skipReason: upToDate`。**Read and write disagreed about the size limit**, and every consequence was silent.
- 🔧 读取侧改用 `MAX_OWN_PAYLOAD_JSON_BYTES`（512 MiB，**自产载荷**专用），与写出能力对齐 —— git 与 WebDAV
  的密文单文件共用同一份解码器，一处修复两处生效。
- 👁️ **把失败变可见**：读不出来的快照随列表回传（`POST /sync/snapshots-list` 的 `unreadable[]`），
  同步页常驻警告横幅列出**具体文件名**，列表到货时另给一次即时回执 —— 跳过是必要防御，但**绝不静默**。
- 🔒 **不变量（未放宽）**：`DEFAULT_MAX_JSON_BYTES`（64 MiB）仍是不可信输入的闸门，未被抬高；
  快照读取仍受 `maxDepth` 与形状校验约束；读失败诊断属远端**当下**状态，**不落 sessionStorage**。
- 🧪 `src/sync/snapshot-json.test.ts` 新增 2 例（自产上限 > 缺省上限；>64 MiB 载荷可反序列化且缺省上限仍拒它）。

### ⌨️ #60 WebDAV 密码框不再被无关状态更新清空 / The WebDAV password field no longer gets wiped

- 🐛 `runStore.patch()` 每次调用都会跑持久化白名单，而白名单**把密码字段写成空串**（安全不变量）。
  于是任何一次 patch —— 包括与密码**完全无关**的（远端快照列表到货、GitHub 授权轮询结束、自动同步状态刷新）——
  都会把 `state.sync.webdavPassword` 清空，下一次镜像回来时输入框就空了。真机表现：**输入几个字符就被自动清空**、
  **粘贴同样被清空**、输入过程中「保存配置」按钮闪一下（防抖自动保存被反复取消），且**没有任何保存成功提示**。
  **The persistence allowlist blanks password fields on every patch**, so unrelated state updates wiped what the user was typing.
- 🔧 新增 `RunStore.patchSyncPasswords({ token?, webdavPassword? })`：只写**内存**切片（不触发 `save()`）；
  `SyncPanel` 的 `commit()` 在 `runStore.patch(...)` 之后立即用它把**在途输入**写回。
- 🔒 **不变量（未放宽）**：密码仍**绝不**进 sessionStorage / 磁盘 / 日志（`toPersistedState` 白名单一行未改），
  刷新后仍清空（`applyPersisted` 的硬性归零也没动）。
- 🧪 `src/client/run-store.test.ts` 新增回归：在途密码经「无关 patch」后仍在内存、落盘文本不含密码、
  未给出字段保持部分更新语义；既有的「同步凭据绝不写入 sessionStorage」用例继续绿。

### 🔌 同步通道配置可断开（用户上报）· Disconnecting a sync channel

- 🚪 **配置过的通道现在能删掉了**：此前同步通道一旦配置就**没有出口** —— 一条打不通的 WebDAV 通道（如口令失效返回
  401）会永久占位，产物库的远端源与自动同步只能一直报「读取失败」，用户无从自救。
  现在通道入口卡多一个 **danger「断开配置」**（二次确认），宿主 `POST /sync/config { clear:true }` 一处清三项：
  ① `sync-config.json` 里该通道的命名空间（**活动通道自动切到剩下的那条** —— 不切的话，那条**配置过**的通道反而会
  被显示成「未配置」）；② 该通道在 DSH credentials 里的全部凭据（token / WebDAV 口令 / 加密·解密密码）；
  ③ 该通道的自动同步开关，并立即 `scheduler.reload()` 丢掉已排期的定时器。
  **只解除本机绑定**：远端快照、本机备份、同步分区选择一律不动，之后可重新配置。
  **Configured sync channels can now be disconnected** — the channel entry card gains a danger "Disconnect" action
  with confirmation, and the host clears the channel's config namespace, every credential slot and its auto-sync
  switch in one place. Remote snapshots and local backups are untouched.

### 🗂️ 会话迁移 / Session migration

- 🕳️ **「导入成功但对话没显示」现在会在导入前被指出**：新增宿主探针 `src/utils/session-format.ts`（`parseSessionFormatVersion` /
  `readSessionFormatVersionAt` / `resolveSessionFormatVersion` / `probeSessionFormats`）——只解会话日志的**首帧**取版本，
  每个会话只看一条日志，上限 200 条，读不出的如实计入 `unreadable`、未检查的计入 `skipped`。常量从
  `installAnchor`（桌面端在 `app.asar` 内）同树的 `@deepseek-ai/dsh-session` 读，**绝不拿 DSH 的 semver 猜格式版本**。
  **Imports now flag conversations the target DSH cannot read** before anything is written.
- ⚠️ **分析阶段告警**（core 只消费数字，不碰 DSH 存储格式）：`HostContext.sessionFormatVersion` +
  `AnalyzerOptions.sessionFormatProbe`（`ImporterOptions` 同名透传）→ `Analyzer.sessionFormatWarnings` 在
  「包内版本 > 本机支持版本」时产出 `import.sessionsFormatUnsupported`（中英双语），抽查有截断时追加
  `import.sessionsFormatSampled`；本机版本解析不到时**不告警也不谎报兼容**（宿主启动时 `log.warn` 一行）。
  同步的差异报告（`pull()`）把 `analysis.warnings` 并进 message —— 那条链路只有一个 message 通道，不并入就是静默。
- 🧾 **档案页显示版本**：每个档案展示 DSH 版本与会话格式版本（读不到 = 不显示），并对「本实例 VS 该档案」的
  错配给出徽章（`profileVersionFacts` / `sessionFormatRisk`；任一侧读不到一律不提示）。
  **Profiles page** now shows both versions and a mismatch badge per profile.
- 🧪 **测试**：`src/utils/session-format.test.ts`、`src/utils/session-log.test.ts`（`version` 解析 + 非法值不猜）、
  `src/core/import-sessions-visibility.test.ts`（v4→v3 必告警 / v3→v4 不告警 / 无法判定不猜）、
  `src/ui/dsh-profiles-view.test.ts`、`src/profiles/dsh-profile-manager.test.ts`。缺口登记为
  `docs/spec/known-gaps.md` **G-23**，兼容矩阵补一行（`docs/spec/compat-matrix.md` §3.5）。
- 🎛️ **导入/同步的处置开关落地（中止 / 跳过 / 仅提示，缺省中止）**：发现「本机读不了的会话」之后，用户现在能**自己决定**
  怎么办 —— `abort`（**缺省**：计划阶段就拒绝，**零写入**，附升级/离线体检指引）/ `skip`（这些会话单元默认不勾选，
  其余分区照常导入；手动勾回即照常导入）/ `guide`（不改行为，只给指引）。判定与展示**共用一份纯函数**
  （`src/ui/session-format-disposition.ts`），宿主接入 `/plan`、`/execute`、`/sync/sync`、`/sync/apply-items`
  （解析顺序 = 请求体 > 插件配置项 > 缺省 abort；`abort` 回 **409 + code=`sessionFormatUnsupported`**）。
  **只读查看（备份内容查看）与市场/「我的配置」复核页显式走 `guide`** —— 它们没有决策界面，沿用缺省会让用户连
  「看看包里有什么」都被拒。**Disposition switch** (abort / skip / guide) with a zero-write abort at the planning stage.
- 🐛 **修掉一个会让上面所有告警静默失效的键空间缺陷**：探针的会话单元键是 `projectKey/会话目录`（来自分区内相对路径），
  而计划项的 `unitId` 带适配器前缀（`sessions:`）—— 两边直接比较**一条都匹配不上**，于是
  `PlanItem.formatUnsupported` 永远为空、界面永远不提示「这些对话导入了也看不见」。现在两种形态都试
  （`sessionUnitVersion()`），并且**测试桩改用真实的前缀形态**（此前桩不带前缀，掩盖了这个缺陷）。
- 🔁 **导入会话后明确提示「重启 DSH 才会显示」**：DSH 的会话列表与工作区投影都在**启动期**建立，导入的会话不重启就是看不见
  （生态同类插件同结论，桌面端需退出重开）。提示只在**本次真的写入了会话文件**时出现（判定挂在导入上下文上，
  避免适配器实例跨导入累积导致「没勾会话也让你重启」）。**Restart hint** after importing sessions.
- 🩺 **会话体检（只读）**：事故恢复子 tab 新增「会话体检」——一键扫描本机存量会话，按严重级列出问题
  （**会让 DSH 起不来 > 会话不可加载 > 下次请求会失败 > 不可见**）：重放重复行、撕裂尾帧、非法帧、header 不可读、
  seq 空洞、合成 closer 块、格式版本超前、未登记工作区、子代理缺父、位置与 `projectKey(cwd)` 不一致、重复 id。
  **「未检查 N 条」全程可见**（把没检查说成没问题是最严重的谎报）；**应用内零写入**，每行只给可复制的离线命令。
  **Session health check** (read-only) in the incident-recovery tab, with the same severity ladder DSH itself would suffer.
- 🛠️ **离线安全修复（唯一允许写会话字节的通道）**：`dsh-config-manager sessions list / doctor`（只读）与
  `sessions repair [--apply]`。强制序列：**写前重跑「连续性 + 引用完整性」校验（不过即拒绝，绝不修得更狠）→
  时间戳备份（绝不覆盖已有备份）→ 临时文件 + `rename` 原子换入 → 写后复验（不过就用备份还原）**；
  写操作前**强制检测 DSH 是否在跑**（读心跳），在跑就拒绝并提示先关 DSH。本轮只做**能从字节证明的零/低损失修复**
  （重放族的字节相同重复行），需要 DSH codec 才能判定的类（缺 message id / 悬空 tool-call / settlement 非法）
  **一律不产出结论**（检测 ≠ 发明）。缺口登记为 **G-24**，未做的部分（codec 深度解码、header 重建、转写导出）
  如实写在该条目的「后续」。**Offline-safe repair** behind a verify-then-write sequence, only when DSH is stopped.
- 🧪 **测试**：`src/ui/session-format-disposition.test.ts`、`src/routes/session-format.test.ts`、
  `src/ui/import-wizard.test.ts`（三种处置各一条）、`src/core/import-sessions-visibility.test.ts`（abort/skip/guide）、
  `src/core/session-health.test.ts`（13）、`src/utils/session-health-scan.test.ts`（10，含「扫描前后字节与 mtime 不变」）、
  `src/ui/session-inventory-view.test.ts`（7）、`src/utils/session-log-repair.test.ts`（7，含拒绝路径零写入）、
  `src/ui/next-steps.test.ts` / `src/adapters/sessions.test.ts`（重启提示与跨导入隔离）、
  `src/client/common/http.test.ts`（错误透传 status/code）。
- 🧱 **处置开关的地基**：探针升级为**单元级**（`SessionFormatProbeResult.units`），
  `Analyzer.resolveSessionFormats` **每份归档只算一次**并供三方共用（分析告警 / `PlanItem.formatUnsupported` /
  `ImportAnalysis.sessionFormats`）——「本机读不了的会话」现在是**具体计划项上的标记**，向导据此提供三选一；
  纯附加字段，不拦执行、不改 kind/conflict，读不到版本一律不判。
  **Disposition groundwork**: unit-level probe results plus one per-archive resolution shared by warnings,
  plan-item flags and the structured analysis summary.
- 🔧 顺带修一条**环境相关的测试假红**：`src/adapters/plugins.test.ts` 的「安装失败 → 非致命 warning」用例依赖
  `resolveProcessProfileName()`（读 `DSH_PROFILE`），在桌面端会话里会解析成 `desktop` 而断言写的是 `web`；
  改为显式传入 profile，测试不再随运行环境漂移。

### 💾 磁盘占用 / Disk usage

- 🧭 **备份页新增「磁盘占用」卡**：本插件的产物（`exports/` 导出备份、`snapshots/` 导入前快照、`sync/` 同步
  配置与 Git 工作副本、`market/` 缓存与工作副本、`tmp/` 暂存、`logs/`、`boot-state/`、`migration-history/`、
  `transactions/`、`locks/`、`vault/`）此前在界面上**没有任何数字** —— 用户无法回答「我的备份到底占了多少盘、
  哪些能清」。现在逐区列出体积/文件数/回收策略，并区分三档语义：**可随时重建**（缓存与暂存）、
  **有保留期**（导出产物 7 天、定时备份保留最近 N 个）、**用户数据/安全网**（快照与同步，永不在此清）。
- 🧹 **一键释放空间**：缺省只清**可重建**的缓存与暂存（忽略保留期整块清）；回收**过期**备份文件必须显式勾选，
  并走 danger 二次确认。请求里的分区白名单是硬边界 —— 用户没勾 `expired-exports` 时**一个导出文件都不碰**
  （回归测试：`tests/route/disk-usage-routes.test.ts` 的「只清可重建区，备份/快照原样保留」）。
- 🔒 **两条不变量**：① 快照与同步数据**永不在候选集内**（`snapshots` / `sync` 连路由参数都进不去）；
  ② 体检是**只读**且不跟随符号链接/junction（不重复计数、不成环），目录读不到时如实标「未统计」而不是显示 0 字节。
- ⚙️ 与既有自动清理**同一套口径**：`core/cache-cleaner.ts` 抽出 `sections` 白名单与 `includeRecent`（手动），
  保留期仍只有一份实现；新增 `core/disk-usage.ts`（只读扫描 + 超期判定）与 `src/ui/disk-usage-view.ts`
  （纯函数视图模型，界面数字由渲染出的行现算，杜绝「按钮说能释放 600 B、实际释放 0」的漂移）。
- 🧪 **测试**：`src/core/disk-usage.test.ts`（6 例：聚合 / 导出豁免前缀 / 未统计 / 符号链接 / 保留期 / 容错）、
  `src/ui/disk-usage-view.test.ts`（6 例：空报告 / 未统计 / 可回收清单 / 过期提示 / 保留期文案 / en 字典）、
  `src/core/cache-cleaner.test.ts`（+2 例：`includeRecent` 语义、缺省仍只清超期）、
  `tests/route/disk-usage-routes.test.ts`（4 例：只读 GET / 非法请求 400 / 只清缓存 / 只回收过期导出）。
  路由快照 68 → **70**（`GET /disk-usage`、`POST /disk-usage/cleanup`）。

### 🐢 预览性能回退修复 / Preview performance regression

> 真机报告：「总览页与导出页加载变长了」。定位到的根因是 **v0.1.68 引入的 `preview()` 在单文件分区上走错路径**。

- 🐛 **`agentInstructions` 的预览把整个 `$DSH_HOME` 递归了一遍**：`AGENTS.md` 在 home 根（`baseDir = ''`），
  基类 `preview() → collect() → listFilesDetailed(baseDir)` 于是遍历整个 home —— 实测 **4.8 s / 4016 个文件 /
  242 MB**，选择器还把 `profiles/`、`sessions/`、`attachments/` 等无关目录当成该分区的 **21 个假单元**
  （而真实导出只读 `AGENTS.md` 一个文件 = 预览与导出分叉）。总览页调 `/export-preview`（默认分区集合含
  `agentInstructions`）→ 单这一项就占 **5.0 s 中的 4.8 s**；导出页的选择器同理。
- ✅ **修复**：`FileCollectionAdapter` 新增可覆写的清单钩子 `listRelPaths()`（`export`/`preview` 共用一份清单），
  `AgentInstructionsAdapter` 覆写为**单文件白名单**（存在性判定走 `statSize`，旧门面退回读一次文件），
  并删掉冗余的 `export()` 覆写 —— 现在预览与导出经同一个 `collect()` 内核，**逐项一致由构造保证**。
  实测同一台机器：该分区预览 **4.8 s → 1.4 ms**，1 个文件 / 8131 B / 1 个真实单元。
- 🧪 回归护栏 `src/adapters/agent-instructions.test.ts`（5 例）：用「一被调用就抛哨兵」的门面证明**不再递归**、
  预览与导出逐项一致（条目/体积/计数/告警）、home 里的无关文件一个都不进该分区、文件缺失 → 空分区 + dirEmpty 告警。
- ⚡ **后续两项优化（同一轮）**：
  ① **父子关系短 TTL 缓存**：`parentRelations()` 走 DSH `sessionPersistence.list()`（真机 ≈ **0.7 s**），
  而 `/export-preview` 每次都要它（选择器联动用）。新增 `src/utils/ttl-cache.ts`（通用短 TTL 异步缓存：
  **同 key 并发合并成一次执行**、**失败不缓存**、时钟可注入），`DshSessionStoreFacade` 以 **5 s** TTL 缓存
  该 Map —— 连续打开/刷新选择器只付一次；新子代理会话最多 5 s 后即可被联动识别（对选择器无影响）。
  ② **体积与时间合并成一次 stat**：新增 `FileSystemFacade.statInfo`（宿主一次 `fs.stat` 同时给 `{ size, mtimeMs }`），
  预览把顺带取到的时间放进 `SectionPreview.statTimes`，`unitActivityTimes(ctx, section, statTimes)` 直接复用、
  **不再逐文件 stat**。真机实测同一棵会话树：**1361 次 stat（983 size + 378 mtime）→ 983 次**，结果逐项相同；
  两个旧门面（`statSize` / `mtimeMs`）保留为回退路径 —— 旧宿主只慢不坏。
- 🧪 新增测试：`src/utils/ttl-cache.test.ts`（6 例：命中/过期/关闭/并发去重/失败不缓存/容量与 clear）、
  `src/adapters/file-collection.test.ts`（+2：`statInfo` 优先且旧门面一次都不调；`statInfo` 返回 null 时退回 `statSize`）、
  `src/adapters/sessions.test.ts`（+2：给定预览时间时**绝不**发起第二趟 stat 且结果与逐文件路径一致；缺项不进 Map 不猜 0）。
- 📉 顺带记录**剩余**成本（不是本次回归，未改）：`sessions` 预览实测 **1.14 s** = 真实遍历 324 ms（983 文件 / 517 MB）
  - 体积 stat 64 ms + mtime 通道 9 ms + **DSH `parentRelations()` 与元数据 ≈ 0.7 s**（每次预览都重新取）。
  它在 `sessions` 显式放行时才发生（该分区 `defaultIncluded = false`），因此不影响总览页默认加载。

### ⬆️ 版本更新检查 / Update check

- 🔍 **「关于」页新增插件更新检查**：`GET /update-check` 只读探测 npm 的 latest（`core/update-check.ts`），
  命中时显示「已是最新 / 有新版本 vX」并给出**可复制的一条升级命令**（精确版本
  `dsh plugin --profile <档案> add dsh-config-manager@<latest>` —— 用精确版本而不是 `@latest`，
  因为 pnpm 的 `minimumReleaseAge` 会让 `@latest` 解析到旧版）。
- 🔒 **四条硬边界**：① **绝不自动安装/升级**（只探测 + 给命令）；② 进程内缓存 10 分钟（`?force=1` 由
  「重新检查」触发），不把 registry 当轮询端点；③ 网络/超时/非 2xx/响应畸形/体积超限**一律如实报错**
  （绝不「失败当最新」），HTTP 仍回 200（离线不是插件故障，界面给可重试提示而非错误横幅）；
  ④ 版本比较复用 `validator.ts` 的同一份 semver 规则，不另写一套。
- 🖥️ **桌面端档案不误导**：`desktop` 由 Electron 独占管理、未知档案也不猜 —— 这两种情况不给终端命令，
  改为提示去 DSH 插件页更新（不给注定失败的命令）。
- 🧪 测试：`src/core/update-check.test.ts`（9 例：解析 / 失败四态 / 超时 / 严格更新判定 / 缓存与 force /
  失败不缓存 / `force=1` 判定）、`src/client/about/about-view.test.ts`（+5 例）。

### 🧭 兼容性讲清楚 / Compatibility explained

- 📋 **评分有了结构化原因**：`core/validator.ts` 新增 `compatibilityReasons()`，`computeCompatibility()`
  改为**由原因派生**（单一事实源：界面解释与评分不可能漂移）；`ImportAnalysis` 回传
  `compatibilityReasons` + `source` / `target`（来源与本机的 DSH 版本 / 平台 / schema 版本）。
  **评分口径逐条冻结**：`sourceOlder` 仍覆盖跨平台的 `partial`（历史行为，改它需单独决策），已由
  `src/core/compatibility-reasons.test.ts` 显式写下。
- 🪟 **导入向导新增「来源与兼容性」块**：「DSH 版本：源 → 本机」「平台：源 → 本机（跨平台标黄）」
  「备份格式 vX」+ 逐条判定依据（跨平台 / 分区缺失 / 来源更新或更旧 / schema 超范围）。原因里的
  版本与平台字符串来自**包内**，渲染前一律过 `redact()`（B1 教训）。
- 🔧 **同步确认页不再显示机器 token**：此前直接渲染裸枚举（中文界面里出现 `partial`）且 Badge 恒中性色，
  现在走 `src/ui` 的等级/语义色纯函数 + sync 字典文案（`unsupported` 是 error 色）；导入向导与同步页共用
  `client/common/compat-label.ts` 的键映射（源码级守卫禁止再写第二份）。
- 🧪 测试：`src/core/compatibility-reasons.test.ts`（8 例）、`src/ui/import-wizard.test.ts`（+3 例）、
  `src/client/common/compat-label.test.ts`（3 例，含两条源码级防回归）。路由快照 70 → **71**
  （新增 `GET /update-check`）。

### 🖥️ UI v2：一级信息架构重建 / UI v2: rebuilt top-level IA

> 这一轮把「备份与迁移」从 7 个功能页签重做成 **4 个对象页 + ⌘K 命令面板**：首页 / 产物库 / 同步 / 环境。
> 起因是旧界面的三处结构性问题：备份页有 4 个子 tab（其中「磁盘占用」与页面主题无关）、
> 英文下页签溢出要按住 Shift 才能滚、以及「对象」与「日志」混在同一张表里。
> 落地的四条原则：**对象与日志分离**、**每页 ≤3 子视图**、**未知值不显示 0**、
> **两个同步通道卡恒显示**（`autosync` 与 `sync-selection` 本就按通道独立）。
>
> This round rebuilds "Backup & migration" into **four object-centric pages plus a ⌘K command palette**
> (Home / Artifact library / Sync / Environment), replacing seven feature tabs.

- 🧭 **一级导航收敛为 4 页 + 命令面板**（`src/ui/nav-model.ts` 的 `navLayout` 负责溢出判定，
  放不下的项进「更多 ▾」）。导出与导入**不再是页签** —— 它们是 Task Mode 侧滑面板
  （多阶段向导 → 面板；单次决策 + 报告 → Modal，这是选容器的唯一依据）。
  `⌘/Ctrl+K` 打开命令面板（`src/ui/commands.ts`），**增一个功能 = 注册一条命令**，
  不必再往 564px 的导航条里挤一个页签。导航从 7 项降到 5 项，英文下不再溢出。
- 📦 **产物库取代备份页**（`src/client/library/`）：本机快照 / 备份文件 / 远端快照 / 市场产物
  **四源合一扁平列表**，来源只是筛选维度而非分组 —— 用户找「我上周那份」时不该先想它在哪个源里。
  行的动作由 `src/ui/artifact-view.ts` 的能力集合
  （`restore|import|pull|install|inspect|download|consult|pin|unpin|delete`）分派，四种来源共用一份模型。
  同步页的远端快照行搬到这里，那边只留**操作日志**（新增 `SyncLogList.tsx`，去掉「类型」列）。
- 🏠 **首页取代总览页**：状态行 + 动作网格 + 最近产物（3 行）。指标段改为**精确跳转**
  （备份文件 / 安全快照 → 产物库并预置来源筛选；定时备份 → 本页开设置弹窗，因为它是设置不是对象）。
  「立即备份」放在工具栏最左（导出 ZIP 的左边）—— 它与导出是同一件事的两种强度。
- 🗄️ **环境页取代档案页**：档案（含本机概况卡）+ 维护与诊断（恢复面板 + 磁盘占用）两个子视图。
  事故恢复与磁盘占用从备份页移到这里，备份页的 4 个子 tab 随之解散。
- 🔀 **同步页两张通道卡恒显示**：为此把 14 个 handler 从「隐式读当前通道」改为**显式收 channel 参数**
  （`channelStateOf` / `patchChannelOf` / `saveSelection` / `toggleSyncSection` / `setSessionsLimit` /
  `setSessionsInclude` / `setEncrypt` / `setIncludeSecrets` / `persistEncryptPassword` /
  `persistDecryptPassword` / `clearSavedDecryptPassword` / `toggleAutosync` / `updateAutosyncInterval` /
  `remoteReadyOf`）；参数缺省仍取激活通道（弹窗路径沿用），卡内一律显式传自己的。
  同步分区从**页面级一段**移进通道卡 —— 它本就是该通道的设置，做成全局一节会让用户以为两通道共用一份选择。
- 🗑️ **删除 10 个 v1 文件**（全仓零活引用）：`SnapshotsPanel` / `OverviewPanel` / `ProfilesPanel` /
  `SyncSettingsView` / `SyncHistoryView` / `nav-overflow` 及各自专属测试。
- 🧪 测试：`src/ui/nav-model.test.ts`、`src/ui/commands.test.ts`、`src/ui/artifact-view.test.ts`（+18 例）、
  `src/client/library/task-panel-visibility.test.ts`、`src/client/common/floating-units.test.ts`
  （浮层内联 `top/left` 必须带 px 单位）。`DESIGN.md` §1 重写并新增 §1.1（四页构成 + 三条不得回退的结构原则）。

### 🐛 UI v2 落地后的真机修复 / Real-machine fixes after UI v2

- 📏 **Select 弹层不再改变页面高度**：真机反馈「展开下拉页面会变高」。用 Chrome headless 实测确认
  机制是 **CSS 的 scrollable overflow area** —— `position: absolute` 虽不撑高父级，但它的溢出会扩展
  **最近滚动祖先 `.shellMain`** 的可滚动区域（实测 `scrollHeight` 400 → 556）。修法：弹层 portal 到
  插件根容器（`.section`，`position: relative` 且**不在**滚动容器内）+ **根相对坐标**（触发器 rect 减根 rect，
  纯减法），于是既脱离滚动区域、又不必用 `fixed`（`fixed` 会踩 `.dialogContentCenter` 常驻 `transform`
  的包含块，此前几轮反复出错的根源）。
- 🖱️ **产物库的四个真实缺陷**：① 远端快照源恒失败（请求漏了 `transport` + 地址，宿主 `prepareSync`
  需要它）；② 展开某行会重复派发上一次的动作（去重键里混了 `Date.now()`，改用 target 的引用身份）；
  ③ 删除后整页刷新且滚动跳回开头（刷新时把源置回 loading 并清空 items ⇒ 列表被卸载，
  改为 stale-while-revalidate）；④ 底部「N 个加密」统计的是全部来源而非当前筛选。
- 📥 **导入不再残留上一次的数据**：`importBackup` 的消费者只清了 decrypt 那几个字段，
  上一次的 `step` / `analysis` / `plan` / `result` 全部残留 ⇒ **加密备份的密码输入框不出现**。
  改为复用既有的完整 `resetWizard`（不再维护第二份「部分重置」清单 —— 那种清单必然漏字段）。
- 🎞️ **产物库行展开/收回有动画**：外层 `grid-template-rows: 0fr → 1fr`（内容高度未知也能过渡），
  内层 `min-height:0 + overflow:hidden`；组件从条件渲染改为**始终挂载**（条件渲染让收回一侧没有收尾帧）。
  收回时闪一下的根因是 `transition-delay` 只写在展开态，已补齐对称延时。
- 🐛 **「迁移前咨询」对远端快照报 `repoUrl is required`**：宿主 `routes/consult.ts` 的远端分支写的是
  `prepareSync({})` —— 传空对象，而 `prepareSync` 解析的是**请求体**。改为透传 body
  （实测：即使客户端传完整 payload，旧宿主仍报同样的错，因为它根本不看 body）。
- ⬇️ **远端快照「拉取」= 拉取即导入**（用户定案）：新增 `POST /sync/download` +
  `SyncEngine.downloadSnapshot()` 把远端快照**落地成本机 ZIP** 并返回路径 —— `POST /sync/pull` 只回
  只读差异预览（临时 ZIP 用完即删），拿不到可导入的文件。客户端点「拉取」进入**阻塞式 Modal**
  （遮罩 + focus trap 天然禁用页面其余部分）+ 加载态，成功后自动进入导入侧拉面板。
  **走导入向导而不是直接写配置**：向导已有解锁加密备份、选内容、冲突决策、执行前快照与回滚，
  另造写入通道等于把这五件事重做一遍且更难回滚。
- 🌐 路由数 **71 → 72**（新增 `/sync/download`）；`tests/route/` 的三条计数守卫与快照同步更新。

### 会话修复可以**在应用内直接做**了（只做零损失的那一类）

- 🧾 **会话体检的列表更好读了**（T11，用户反馈「文字挤成一团」）：会话名独占一行（长名不再把后面挤没），下面的元信息行按「状态徽章 | 问题码 | 版本·体积·时间」分列——徽章定宽、问题码可伸缩、元信息右对齐等宽数字；动作按钮固定右对齐。
- ⚡ **一键修复全部**（T11/T12）：对当前列表里可修的会话逐条走完整安全序列（预览 → 应用）。**逐条独立**（一条被拒不牵连其余）、**有损不批量**（需要截断的计划一律跳过并计入被拒）；结果**逐条留痕**（已修复 N / 未修复 M + 每条的丢弃行数或被拒原因），修好的行**就地移出列表**——不再整屏重扫让用户白等一次全量体检（要看最新全貌时自己点「开始体检」）。
- 🙈 **默认只显示有问题的对话**（T11）：正常会话不再占据列表（它们在摘要里照常计入总数），被隐藏的条数在卡片上明说（`另有 N 条会话正常`），可修的行即使当前判为正常也仍然显示。
- 🩺 **环境 → 会话体检里直接修**（T8，2026-10 扩展为 T9）：结果与动作整体搬进**独立弹窗**（卡片只留入口与一行摘要）；对「重放重复行」「可证明的合成收尾块」（零损失）与「seq 空洞 / 不可解析行」（**有损截断**，必须显式确认）新增 **dry-run 预览 → 显式确认 → 自动时间戳备份 → 原子换入 → 写后复验**的应用内通道，并在「修复记录」里提供**一键回滚**。
- 🔒 **五道门，一道都不放宽**：① `unitId` 只能解析到 `<home>/sessions` 之内的真实会话目录（路径穿越 / 符号链接逃逸一律 unknown-unit）；② 目录内有 `session.lock` 不修；③ 日志最近 30 秒被写过（可能在活跃使用中）不修；④ 预览与应用之间的**大小 + mtime 指纹**必须一致（TOCTOU：预览后文件被改过就拒绝）；⑤ 写操作过 `withMutationLock` + SAFE MODE 闸门，写入本身照抄离线 CLI 的「写前自校验 → 备份 → 原子换入 → 写后复验」，校验不过绝不「修得更狠」。
- ↩️ **回滚只认台账 repairId**：客户端**拿不到也传不了路径**；目标在修复后又被改过（指纹不一致）时回滚被拒绝，绝不覆盖更新的内容。台账损坏时先留档 `.corrupt-*` 再写新账（不静默丢证据）。
- 🧭 真正**证明不了怎么修**的类别（容器非法 / header 不可读 / 格式超前 / 撕裂尾帧自愈 / 缺工作区与缺父对话）**仍在应用内零写入**，继续只给可复制的离线命令 —— 不猜、不发明、不「修得更狠」。
- 🩺 **修掉会话体检弹窗把整个面板打白**（真机 + 浏览器实测定位）：`SessionHealthDialog` 的 state 声明写在使用点之后，触发 TDZ `ReferenceError: Cannot access 'repairedUnits' before initialization`；DSH 把插槽异常当成 `slot entry crashed in 'settings.section'`，于是「备份与迁移」整页空白。修复 = 把声明提到使用之前；另加源码级守卫（声明必须早于使用、不得重复声明）防回归。**同时**：弹窗改为**只在打开时挂载**、长列表限高内滚。
- 🩺 **又一次体检误报（第二轮，真机 + 浏览器实测）**：`turn/end` 之后紧跟 `workspace/changes`（同属该回合的收尾元数据）曾被判成「合成收尾块撞上真实续写」，导致 4 条**健康**会话既被标红、又在点「修复」时以 `写前校验未通过` 被拒。现在只有**续写事件**（消息 / 流式块 / 工具调用 / 回合与步骤开始）才算续写，元数据行不算；真机复核：可修条数 4 → 0，弹窗不再出现假的修复按钮。
- 🩺 **修掉体检的误报**（本轮真机发现）：`synthetic-closer`（合成收尾块）此前只按**形状**判定（≤8 行收尾类型 + 含 `turn/end`），而每一次正常的「回合结束 → 下个回合开始」都满足这个形状 —— 同一台机器上 **86 条健康会话被误报为「下次请求会失败」**。现在必须**证明**「收尾块之后、下一个 `turn/start` 之前同一个 `turn` 还在继续」才报（回合已结束却还在续写）；证明不了就不报（绝不猜：宁可漏报，也不把健康会话标红）。

> **Theme — session repair now happens in-app, but only for the provably lossless class.**
> The Environments tab's session health check can now fix "replayed duplicate rows" (byte-identical, same-seq duplicates left by a crash, a hard kill or a second writer) in place: dry-run preview, explicit confirmation, a timestamped backup, an atomic swap and a post-write re-check, plus one-click rollback from the repair ledger. Five gates stay in force — the unit must resolve inside `<home>/sessions`, no `session.lock`, the log must be quiet for 30 s, the preview's size+mtime fingerprint must still match, and the write goes through the mutation lock and SAFE MODE gate. Rollback accepts a ledger `repairId` only (the client can never supply a path). Every other corruption class stays read-only in-app and keeps pointing at the offline CLI.

### 🎨 插件图标对齐官方约定（issue #61 / PR #66）· Plugin icon

- 🖼️ **`icon.svg` 换成 36×36 无底框**：宿主图位自带容器（卡片 48px 框内放 36px 图、列表行 40px 框内放 30px 图），
  而旧图标是 512×512 画板 + 自带 `rx="112"` 圆角底框 —— 放进宿主就是**框中套框**，视觉也比官方插件重。
  现在与官方约定一致（已发布官方组合包 `@deepseek-ai/dsh-experimental-schedule-bundle@0.2.0-rc.1` 随包的
  `icon.svg` 实测同为 `width/height=36`、`viewBox="0 0 36 36"`、`fill="none"`）：主体外接框 4→32
  （28/36 ≈ 77.8%，与官方 fixture 的 `r=14` 同口径），纯矢量 1009 B，无 `<script>` / 外部 `href` / `<image>` /
  内嵌位图，保留原有 `role="img" aria-label`；16 / 30 / 36 / 48 四档 × 深浅双主题实况图校验通过。
  **The plugin icon is now a 36×36 frame-less SVG matching the official bundle convention** — contributed by
  @OMSociety in PR #66 (issue #61) and credited in both READMEs.

## [0.1.68] - 2026-09-30

> 本轮把**性能、发版门禁、卫生**三件事一起收口：只读预览不再为了显示几个数字读完整棵会话树
> （真机 941 个文件 / 528 MB：**2271 ms → ~0.4 s、常驻内存 +306 MiB → 近零**）；导入不再把同一份
> 归档重复解压 3~4 次，也不再让同步解压阻塞界面（29 MiB 归档全量同步解压实测阻塞事件循环 108 ms）；
> 两道**写在文档里却从未真正生效**的发版门禁落进 CI；插件的显示元数据（中文名/简介 + 自定义图标）
> 与一批死代码、逐字重复的实现一起清掉。
>
> **Theme**: performance, release gates and hygiene in one pass — the read-only preview no longer reads
> the whole session tree just to show a few numbers (2271 ms → ~0.4 s, +306 MiB RSS → near zero), imports
> no longer re-inflate the same archive 3–4 times or block the event loop while doing it, the two release
> gates that were documented but never enforced are now real CI steps, and the plugin now shows a
> localized name/summary plus a custom icon in the plugin manager.

### ⚡ 性能 / Performance

- 👁️ **只读预览不再读文件内容**：新增 `ConfigAdapter.preview()`（文件类分区由 `FileCollectionAdapter`
  实现）与 `FileSystemFacade.statSize`。它只把「读文件内容 + SHA-256」换成一次 `stat`，**单元分组 /
  条目白名单 / 单分区字节闸门 / 告警生成与真实导出逐字共用**同一个内核（`collect(ctx, options, mode)`）
  —— 预览是用户勾选的唯一依据，一旦与导出口径分叉，用户就会按预览勾选却拿到别的包（已由
  `file-collection.test.ts` 的「逐项相等」断言钉住）。宿主未实现 `statSize` 时自动退回旧行为，只慢不坏。
  **Read-only preview** now takes sizes from `stat` instead of reading every file, sharing the exact same
  unit grouping / byte gate / warnings as the real export.
- 📦 **导入不再重复解压同一份归档**：逐条完整性校验改走 `ZipArchive.readEntryAsync`（`inflateRaw` 交
  libuv 线程池），不再用 `inflateRawSync` 阻塞事件循环；同时加了一层**跨请求**的「已验证归档」缓存
  —— 宿主每次请求都新建 Analyzer（`makeImporter()`），实例级缓存跨请求恒不命中，于是 analyze → plan →
  execute（每改一次决策还会再 plan）会把同一个 ZIP 读入 + 全量解压 + 逐条校验 3~4 次。缓存键 =
  **路径 + 文件大小 + mtime**，且只有只读入口读它；**`executeImportPlan` 一律重新读盘 + 重新校验**
  （把「校验通过之后、写盘之前被换掉」的 TOCTOU 窗口关掉，已由 `analyzer-cache.test.ts` 的篡改用例钉住）。
  **Import de-duplication**: async entry inflation plus a cross-request verified-archive cache; the
  destructive `execute` path always re-reads and re-verifies.
- 🧠 **会话元数据按 mtime 缓存**：1.57 MB 的 `storages/session_projcache.json` 此前每次预览、每次 `/plan`
  都要解析（实测 7.3 ms/次）；现在按两份 storage 文件的 mtime 失效，**任一读不到 mtime 就不缓存**
  （宁可多读，不拿陈旧索引猜会话归属）。

### 🚦 发版门禁 / Release gates

- 🔒 **CHANGELOG 亮点段门禁挪到 `npm publish` 之前**：它原本嵌在 tag-only 的 release 步骤里 —— 漏写
  时流水线会红，**但包已经发到 npm**（同版本号不可重发）；`workflow_dispatch` 路径更是整段跳过门禁、
  照常发布。现在是 publish 之前的独立 step，两条触发路径都跑。
  **The CHANGELOG gate now runs before publishing**, on both tag and manual dispatches.
- 🔢 **「三处版本同步」有了自动化断言**：`tests/packaging-contract.test.ts` 的 `V-1` 四条（源码正则读
  `PLUGIN_VERSION`，不 import 宿主入口）——漏改任一处 `npm test` 直接红灯（变异验证：改成 `0.0.0-test`
  → 红灯）。此前只靠人记得。
- 🧪 **`tests/**` 纳入类型检查**：228 个测试文件长期在根 `tsconfig` 的 `include` 之外，实测积压 **43 条**
  错误（0 条在 `src/**`）。新增 `tsconfig.tests.json` + `npm run typecheck:tests`，43 条全部修完
  （只改 `tests/**`，未放宽任何编译选项），并接进 `ci.yml` 成为真实门禁。
  **`tests/**` is now type-checked** (43 pre-existing errors fixed) and wired into CI.

### 🎨 插件元数据 / Plugin metadata

- 🖼️ **插件管理页显示中文名/简介与自定义图标**：DSH ≥ 0.1.7-rc.1 的 `readPluginMeta` 只读两处声明 ——
  `package.json` 顶层的 `icon`（相对路径、包内、SVG/PNG/JPEG/WebP、≤ 256 KiB）与 `locale/<语言>.json`
  的 `meta.title` / `meta.description`，两者都要经 `exports` 才读得到（`locale/en.json` 是「是否扫描该
  目录」的开关）。本版本补上 `icon.svg`、`locale/{en,zh}.json` 与 `exports["./locale/*.json"]`，
  并用 `tests/packaging/plugin-metadata.test.ts` 把这些规则逐条钉住（改坏任一条都会静默退回包名 + 英文
  简介 + 默认图标）。
  **Localized name/summary + custom icon** in the plugin manager (`icon` + `locale/*.json` `meta.*`).

### 🧹 卫生 / Hygiene

- 🧽 删除 **45 个零引用 CSS class**（`config-manager.module.css` 净 −350 行）与 **17 项全仓零引用导出**
  （`as*Section` ×9、`hashFile`、`isAcquired`/`isTokenValid`、`CHECKSUMS_ALGORITHM`、硬编码中文表
  `HISTORY_KIND_LABELS` 等）。
- ♻️ 收敛逐字重复的实现：`readTextSafe` ×3 与 `sanitizeFileName`/`sanitizeFilePart` 合入宿主专用
  `src/profiles/dsh-profile-io.ts`（返回 `string | null`，调用方 `?? ''` **保住原有的 null / '' 语义差异**）；
  `isENOENT`/`isRecord` 合入**零依赖** `src/utils/guards.ts`（客户端也要 import，带 node 依赖会让整个插件
  加载失败）；`quoteGitValue` 合入 `src/utils/git-quote.ts`；`maskHighEntropy` 合入既有
  `src/security/redaction.ts`（正则保持模块私有，注释写明不得改用 `re.test()`）。
- 🎯 修复会卡住发版的 CI flake 根因：`env-lock.test.ts` 三处**固定 sleep** 改为条件等待（等 sidecar 落盘、
  等在途 `.tmp` 出现）—— 固定 60 ms 在负载下会整段错过 175 ms 退避窗口，让「release 时有在途写」这个
  前提根本不成立却照常变绿。
- 🔗 **dependabot 把 lucide 与 lucide-react 并成一个 group**：两者被
  `morph-icons.test.ts` 钉成「必须同版本」，拆成两个 PR 时先合的那个必然让 main 红灯（本次实测踩到）。

## [0.1.67] - 2026-09-30

> 本轮修 **DSH Desktop（Electron 桌面端）真实可用的最后一公里**：桌面端的保留档案 `desktop`
> 此前**装不上任何插件** —— 普通 `dsh` CLI 对 `--profile desktop` 无条件报
> `profile "desktop" is managed exclusively by the Electron application`（导入页 10 个插件全红）。
> 现在改走桌面端自带的 CLI 载体（`@deepseek-ai/dsh-desktop-host/lib/cli.js`，用桌面端内置 runtime +
> 内置 pnpm）；同时修掉「关于」页把 DSH 版本显示成磁盘上过期副本、手动安装提示写错 profile、
> 档案页对 desktop 的启动/删除/改名三个会伤到桌面端的动作。
>
> **Theme**: the last mile for the DSH Desktop (Electron) app — the reserved `desktop` profile could
> not install any plugin (the plain `dsh` CLI rejects `--profile desktop` unconditionally), so this
> release routes plugin operations through the Desktop-bundled CLI carrier; it also fixes the About
> page reporting a stale on-disk DSH version, the manual-install hint naming the wrong profile, and
> the three profile actions (launch / delete / rename) that would damage the Desktop installation.

### 修复 / Fixed

- 🖥️ **DSH Desktop：`desktop` 保留档案的插件安装/更新/卸载/恢复不再全军覆没**：DSH 把 `desktop` 定为
  Electron 独占保留档案（0.1.5-rc.1 与 0.2.0-rc.2 的 `@deepseek-ai/dsh/lib/bin.js` 里 `rejectElectronProfile`
  都是**无条件**拒绝），而本插件的插件通道恒为「重放当前宿主的 dsh 入口 / PATH 上的 dsh」—— 在桌面端里
  两者都指向普通 CLI，于是导入 10 个插件得到 10 条同样的失败。现在：
  ① 宿主进程识别（`src/utils/desktop-carrier.ts`）—— Desktop 外壳以 Node 模式拉起宿主时，
  `process.argv[1]` 就是 `…/@deepseek-ai/dsh-desktop-host/lib/index.js`，同目录的 **`cli.js`** 正是
  「普通 CLI + 桌面端保留档案例外」的入口（它以 `runCli({ manageDesktopProfile: true, packageManager })`
  启动，用桌面端内置 runtime 与内置 pnpm 跑 `runPlugin`，并在 `--profile desktop` 上跳过那道拒绝）；
  ② 目标是 `desktop` 档案时改用它（`dshArgv(profile)`），子进程补 `ELECTRON_RUN_AS_NODE=1`；
  ③ 检测不到载体时落回原路径，并由新的失败分类 **`desktop-profile-reserved`** 给出可操作说明，
  不再只丢一句英文错误。真机验证：临时 `DSH_HOME` + 空 desktop 档案 → 载体 CLI `add` 成功落盘
  `package.json` 依赖与 `node_modules`（同一命令普通 `dsh` 仍按设计拒绝）。
  **Desktop plugin operations**: when the target profile is the reserved `desktop` one, plugin
  install/update/remove now run through the Desktop-bundled CLI carrier instead of the plain `dsh` CLI.
- 🔢 **「关于」页 / 导出 manifest 的 DSH 版本不再是从磁盘上捡来的过期副本**：`resolveDshVersion` 此前只读
  `<home>/profiles/node_modules/@deepseek-ai/dsh/package.json`（web 档案 hoisted 出来的那份），真机上它是
  **0.1.5-rc.1**，而桌面端实际跑的是 **0.2.0-rc.2**（运行时在 `app.asar` 内，磁盘上别处找不到）。现在优先
  读宿主 boot 时 `provide` 的 `profileContext.installAnchor`（= 拉起本宿主的那份 `@deepseek-ai/dsh/package.json`），
  再退到当前档案的依赖树、hoisted 树。
  **DSH version**: resolved from the running runtime's install anchor first, so the About page and export
  manifests report what is actually running.
- 🧭 **插件安装失败提示里的 profile 与实际安装目标同源**：此前 message 单独调 `resolveProcessProfileName()`
  （只认 argv / 环境变量），桌面端外壳不传 `--profile` → 真机出现「安装用的是 desktop、提示却写
  `dsh plugin --profile web add …`」的自相矛盾。现在与执行日志一样取自 `ctx.target.profile`。
  **Manual-install hint**: the suggested command now names the profile the plugin was actually installed into.
- 🚫 **档案页不再对 `desktop` 做会伤到桌面端的动作**：① 「启动」此前会因为形态是 web（bundles 里确实有
  `@deepseek-ai/dsh-web-app`）而放行，spawn 出去只会拿到上面那条英文拒绝 → 现在以新的 **`managedProfile`**
  错误码在 spawn 之前拒绝，并指路「请直接在桌面端应用里打开」；② 「删除 / 重命名」desktop 档案会让桌面端
  下次启动时按 web 模板重建一个空档案（已装插件全部消失），同样一律拒绝（删除连 `allowCurrent` 也不行）；
  ③ 只装了桌面端（PATH 上没有 `dsh`）的机器，启动器此前恒 `launcherUnavailable` —— 现在回退到桌面端自带的
  CLI 载体；PATH 上的 `dsh` 仍然优先（各档案的 `node_modules` 就是那份装的，避免版本混用）。
  **Profile page**: launch/delete/rename are refused for the reserved `desktop` profile with a clear reason,
  and the launcher falls back to the Desktop carrier when no `dsh` is on PATH.

## [0.1.66] - 2026-09-28

> 本轮修两个上游回报的缺陷：**DSH 0.2.0 线不再被兼容闸静默跳过** —— 14 条 `@deepseek-ai/dsh-*` peer
> 从「带预发布版的 caret」`^0.1.0-rc.6` 改为显式上下界 `>=0.1.0-rc.6 <0.3.0-0`（caret 的真实上界是
> `<0.2.0-0`，把 0.2.0 的任何预发布版都挡在闸外，安装侧直接报 `incompatible-version`）；以及
> **DSH Desktop 的档案不再被认成 web** —— 改从宿主 boot 时 `provide` 的 `profileContext` 服务解析
> 当前档案，再退化到 `--profile` 与 `DSH_PROFILE` / `DSH_PROFILE_DIR` 环境变量。
>
> **Theme**: two upstream-reported bugs — the DSH 0.2.0 line is no longer silently skipped by the
> compatibility gate, and the desktop profile is no longer mistaken for `web`.

### 修复 / Fixed

- 🚪 **兼容闸：DSH 0.2.0 线不再被静默跳过（issue #53）**：DSH ≥ 0.1.7 的加载器会对每一条名字为
  `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` 的 peer 跑 `semver.satisfies(runtime, range, { includePrerelease: true })`，
  任一不满足即**整份 bundle 被跳过**（stderr 只多一行 `skipping profile bundle`，进程照常起来、功能静默消失）。
  旧声明 `^0.1.0-rc.6` 的真实区间是 `>=0.1.0-rc.6 <0.2.0-0` —— 带预发布版的 caret 会把上界钉在下一个 minor 的
  `-0`，于是 `0.2.0` 的**任何**预发布版（含 `0.2.0-rc.1`）都在区间外。14 条 peer 统一改为显式区间
  **`>=0.1.0-rc.6 <0.3.0-0`**（`-0` 把整条 `0.2.x` 含预发布版锚进区间，同时挡住 `0.3.0-0` 及以上）。
  证据：用 `@deepseek-ai/dsh-app-boot@0.2.0-rc.1` 的 `evaluatePluginCompatibility` 真跑本插件 manifest
  —— 改前 + runtime `0.2.0-rc.1` = INCOMPATIBLE（14 条全中），改后 + `0.1.5-rc.1` / `0.1.7-rc.2` / `0.2.0-rc.1`
  全部 COMPATIBLE；回归护栏 = `tests/packaging-contract.test.ts` 的 P-3。
  **Compatibility gate**: all 14 `@deepseek-ai/dsh-*` peers now use the explicit range `>=0.1.0-rc.6 <0.3.0-0`
  instead of the prerelease caret whose real upper bound (`<0.2.0-0`) excluded every 0.2.0 prerelease. Verified
  by running DSH's own `evaluatePluginCompatibility` against this manifest.
- 🖥️ **档案识别：DSH Desktop 的档案不再被认成 web（issue #52）**：Desktop（Electron）外壳拉起宿主时
  **不传 `--profile`**，插件此前只认 argv → 一律回退 `web`，于是「插件清单来源」「档案页当前运行标记」
  「备份/导出/恢复目标」全落到 `profiles/web`（desktop 里装的插件永远看不到）。现在解析链为：
  `config.profile` → 宿主 boot 时 `provide` 的 **`profileContext` 服务**（DSH ≥ 0.1.7，`{ name, dir, … }`，
  唯一权威）→ `--profile` 启动参数（新增支持 `--profile=<name>` 形态）→ `DSH_PROFILE` / `DSH_PROFILE_DIR`
  环境变量 → `web`；任一来源缺失/非法都继续回退、绝不抛错（新纯函数 `profileNameFromProfileContext` /
  `resolveProfileNameFromEnv` / `resolveProcessProfileName`，均有单测）。顺带把「关于 → 插件清单来源」的
  排查提示改为同时点名 profileContext / `--profile` / `DSH_PROFILE`。
  **Profile detection**: the Electron shell never passes `--profile`, so the plugin now resolves the running
  profile from the host-provided `profileContext` service first and only then falls back to argv and the
  `DSH_PROFILE` / `DSH_PROFILE_DIR` environment variables.

## [0.1.65] - 2026-09-27

> 本轮两件大事：**档案终于能真正切换** —— 「启动 / 停止该档案的独立实例」取代了那个写进文件、
> 却没有任何消费者的「下次启动」标记；以及**产品定位收敛为迁移 / 同步 / 市场** —— 灾备快照线
> （自动快照 / 撤销-重做 / 快照库）整体下线，只保留**崩溃归因 + 救援模式**并并入
> 「备份与快照 → 事故恢复」。此外逐条修掉真机实测出来的 UI 缺陷（区块间距、按钮加载反馈、
> 弹窗跳闪、勾选口径、图标符号残留）。
>
> **Theme**: profiles can finally be switched for real — "launch / stop an independent instance"
> replaces the next-launch marker that nothing ever read; and the scope narrows to migration / sync /
> market (the disaster-recovery snapshot line is retired; crash attribution and rescue mode stay,
> merged into "Backups & snapshots → Incident recovery"). A batch of real-machine UI defects is fixed
> along the way.

### 变更 / Changed

- 🧭 **灾备收敛：删除「自动快照 + 撤销/重做 + 快照库」，只保留事故恢复（崩溃归因 + 救援模式）**：
  产品定位收敛为迁移 / 同步 / 市场后，`core/{watcher,undo,config-state,config-snapshot,config-lifecycle}.ts`、
  `client/lifecycle/`、`ui/lifecycle-view.ts` 与 `/lifecycle` 路由整体删除（含 `LIFECYCLE_ENABLED` /
  `SHOW_LIFECYCLE_NAV` 两个开关）；崩溃归因（`/crash`）与救援模式（`/rescue`）原样保留并并入「备份与快照 →
  事故恢复」子 tab —— 崩溃横幅去掉已随快照库下线的「一键回退到最后正常快照」，改为引导「进救援模式」与
  「从最近备份恢复」。`boot-state.json` 搬到独立目录 `<dataDir>/boot-state/`（老位置一次性搬迁）；旧的
  `panel='lifecycle'` 持久化值自动落到事故恢复子 tab；**已有 `config-snapshots/` 数据不删除**，只停止采集与展示。
  **Disaster-recovery line retired**: automatic snapshots / undo-redo / the snapshot store and the `/lifecycle`
  route are removed (scope narrowed to migration / sync / market). Crash attribution and rescue mode stay,
  merged into the Incident recovery sub-tab; boot-state moves to its own directory (legacy location migrated
  once); existing snapshot data is left untouched on disk.
- 🗂️ **档案页去掉「设为下次启动」**：DSH 根本没有「默认 / 下次启动 profile」这种状态 —— profile 只由启动
  参数决定（`dsh <名>` / `--profile <名>`；`dsh web` 是硬编码别名），启动日志与状态文件里没有任何
  「上次用的是哪个」，所以那个标记**一个消费者都没有**。真机定位「设 PROVA 为下次启动 → 重启仍进 web」之后，
  `<dataDir>/next-profile` 标记、「设为下次启动」按钮与 `POST /profiles/select` 路由一并移除
  （它只会让用户以为切换成功了）。真正的切换只有两条：本页的「启动该档案」，或把你的启动命令 /
  快捷方式改成 `dsh --profile <name>`。
  **The "set as next launch" marker is gone**: DSH has no such state (the profile comes only from the launch
  arguments), so the marker had no consumer at all; the file, the button and the `/profiles/select` route are
  removed. Real switching is either "launch this profile" on this page, or pointing your own launch command
  at `dsh --profile <name>`.
- 🎛️ **视觉打磨**：区块间距改由容器统一提供（`.viewBody` 纵向 `gap: 10px` 并归零直接子元素的外边距 ——
  此前「小节标题 → 面板」「说明 → 横幅」恒为 0，视觉上紧贴）；动效值统一到 `--cm-motion-*` 令牌
  （页面 / 弹窗 / 抽屉 / 通知入场、折叠、视图切换、列表入场、骨架 shimmer），
  `prefers-reduced-motion: reduce` 下关掉装饰性动效 —— 旋转与不定态进度**刻意保留**，它们承载「正在进行」本身。
  **Visual polish**: section spacing is owned by the container (`gap` instead of per-block margins) and motion
  values are unified into `--cm-motion-*` tokens; decorative motion is disabled under
  `prefers-reduced-motion`, while spinners and indeterminate progress stay.

### 新增 / Added

- 🗂️ **档案「启动 / 停止」= 另起一个独立实例（真正可用的档案切换）**：档案行的按钮按运行状态换形态 ——
  没有实例 → `启动`（`dsh --profile <名> --port <空闲端口>` detached 拉起，从子进程日志抓带 token 的
  认证 URL 并 HTTP 探活，就绪后给「打开新实例」）；有实例在跑且不是自己 → `停止`（先请求退出、宽限期后
  才终止进程树，如实回报 graceful / killed / already-stopped）；**就是当前这个实例** → `当前运行`
  （禁用，tooltip 指向关窗口 —— 停自己会死在响应途中）。实例台账落 `<dataDir>/launches.json`，
  界面上的「启动 ↔ 停止」就是它的投影，所以插件拉起的进程永远关得掉。**只对 web 形态开放**：
  headless / generic 档案点「启动」给 `Banner kind="warn"` + 等宽终端命令 + 复制，**绝不静默失败**
  （spawn 出去是个用户看不见的进程）；失败一律带码：`notLaunchable` / `launcherUnavailable` /
  `launchFailed`（附子进程日志尾部）/ `alreadyRunning`。launch / stop **刻意不走 mutation gate**
  （它们不写任何配置文件，而 gate 会把环境锁占到 handler 返回 —— 真机实测那 20 秒里导入 / 恢复全被 423 挡住）。
  **Launch / stop any profile as an independent instance**: the row button flips 启动 ⇄ 停止 with the running
  state; web-shaped profiles only (others get the terminal command instead of a silent failure). Instances are
  recorded in `<dataDir>/launches.json`, so whatever the plugin started can always be stopped; every failure
  carries a code. Launch/stop deliberately bypass the mutation gate.
- 💓 **「哪些档案在跑」= 实例台账 ∪ 每个实例自报的心跳**（真机 bug：从 web 启动 cmtest 后，在 cmtest 的
  界面里还能再启动 web —— web 是手动敲起来的，不在任何台账里）：每个加载本插件的实例启动时往
  `<dataDir>/running/<profile>.json` 自报 `{pid, port, startedAt, updatedAt}`（20s 刷新 / 60s 判死，
  pid 死或过期即清理，**绝不写认证 token**）。于是手动 `dsh web` 起来的档案也会被认出来：得到
  「已经有一个实例在跑」而不是再开一个；别的实例也能从这个界面停掉（同一套优雅 → 强杀实现）；
  有实例在跑时**拒绝物理删除**该档案。
  **"Which profiles are running" = the ledger ∪ each instance’s own heartbeat**: a manually started
  `dsh web` is detected too (no duplicate launch), other instances can be stopped from this page, and
  deleting a profile with a running instance is refused. The heartbeat carries pid/port only — never the token.
- 📄 **档案页新增「复制」**：把某个 DSH profile 整份拷成新档案（`POST /profiles/copy`），package.json 的
  `name` 跟随新档案名。**含不含 node_modules 由用户定**：勾选（默认）时副本立刻可用 —— 实测 285 MB /
  1.7 万条目 ≈ 30 秒（真机 cmtest 档案），且走 async `fs.promises.cp`（cpSync 会把宿主事件循环卡住二十多秒、
  整个界面冻结）；不勾选则秒级只搬清单与 patch，副本启动前需要装依赖 —— 回执据此带 `depsNotInstalled`
  告警与 `dsh plugin --profile <副本> install` 命令，绝不静默成功。拷完还会把副本里**指向源档案内部**的链接
  重指向副本自身（实测 cmtest 的 48 个 junction 里 37 个在树内，重指向后删掉源档案副本依然自解）；指向源档案
  之外的链接（`link:` 依赖指向用户仓库）保持原样。中途失败回滚目标目录，不留半套档案。
  **Duplicate any DSH profile** from the Profiles tab (`POST /profiles/copy`): the manifest `name` follows the new
  directory; copying node_modules is opt-in-but-default (285 MB ≈ 30 s on a real profile, async `fs.promises.cp` so
  the host event loop keeps serving), and a dependency-less copy reports `depsNotInstalled` with the exact install
  command instead of pretending to succeed. In-tree junctions are re-pointed at the copy so it survives deleting
  the source, and a failed copy rolls back its target directory.
- 🔁 **救援横幅重启后换文案（真机反馈：重启之后还在要求重启）**：宿主 `/rescue` 新增 `applied` —— 判据是
  「本进程启动时刻晚于进入救援的时刻」（`rescueAppliedInThisProcess`，纯函数、可单测）。未重启 → 仍是
  「请重启 DSH 使其生效」；**已重启 → 改为「救援模式已开启（{time}）—— 本次启动只挂载了 DSH 核心与本插件」**，
  第二行提示同步改为「其它用户插件本次未加载；退出救援模式后同样需要重启 DSH 才会恢复」。旧宿主缺 `applied`
  → 保守回落成「请重启」（不会把未生效说成生效）。
  **Rescue banner now changes after the restart**: the host reports `applied` (this process started after rescue
  was entered) and the banner stops asking for a restart that already happened; a missing field degrades to the
  old wording.
- 🧩 **新共享原语**：`Select`（自绘下拉，替换**全部 15 处**原生 `<select>` —— `appearance: none` 只改触发器，
  展开后的弹层仍是系统控件：深色主题下是亮底系统菜单，且吃不到 `--dsw-*` token；自带完整键盘语义 / ARIA /
  贴边翻转，索引推导放在 `src/ui/select-model.ts` 可单测）、`Skeleton`（整块首屏加载的骨架，与 `Spinner` 的
  分工是硬的：**有布局轮廓 → 骨架，没有 → 转圈**，首屏不再先空一片再整页跳变）、`Collapse` / `ViewSwitch`
  （折叠容器展开与收起**两端**都有高度动画；视图切换入场）、`CopyButton`（复制 → 已复制）。
  **New shared primitives**: a self-drawn `Select` (replaces all 15 native selects, with real keyboard/ARIA
  semantics), `Skeleton` (first-paint placeholders; the split with `Spinner` is: outline available → skeleton),
  `Collapse`/`ViewSwitch` and `CopyButton`.
- 🎞️ **图标形变（morphicons）试点**：折叠展开的 chevron 与「复制 → 已复制」在状态切换时做物理形变
  （`common/Icon.tsx` 的 `ExpandChevron` / `CopyStateIcon`）。**收录判据唯一**：该节点上的图标必须随用户可见的
  状态变化而改变 —— 静态图标套形变是纯体积亏损，因此**不铺到导航与语义图标**。两条硬约定：
  `reducedMotion="user"`（morphicons 缺省会无视系统减弱动效设置）、临界阻尼弹簧（ζ=1.0 无过冲、≈1.6 倍速）。
  体积约 +40KB raw / +13KB gzip（未压缩产物口径）；vanilla `lucide` 与 `lucide-react` **必须同版本**，
  否则静态/形变会呈现两套图形。
  **Icon morphing (morphicons) pilot**: only where the icon genuinely changes with user-visible state (the
  collapse chevron and copy → copied) — never on static or semantic icons. `reducedMotion="user"` plus a
  critically damped spring are hard requirements, and the `lucide`/`lucide-react` versions must match.
- 📣 **反馈入口**：README 新增「反馈」一节（UI 问题 / Bug / 功能建议分别对应 Issue Form，安全问题走私密报告），
  「关于」页的「复制环境信息」把插件版本 / DSH 版本 / 平台一并给到，方便直接粘贴进 Issue；Issue 模板拆成中英两套
  （6 份）并加中英一致性护栏测试。
  **Feedback entry points**: a Feedback section in the README (UI issue / bug / feature forms plus a private
  security advisory), an About-page "copy environment info" button, and bilingual issue forms guarded by a
  consistency test.

### 修复 / Fixed

- 🆘 **救援模式真的会禁用其它插件了（真机复现的致命缺陷）**：救援把 `dsh.profile.bundles` 收窄为
  「DSH 核心 + 本插件」后，**约 1.5 秒就被改回原样** —— 用户重启 DSH，插件一个不少地回来，救援名存实亡。
  根因是插件自己的 `reconcileBundles`（`listInstalledPlugins` 读插件清单时必跑，导出预览 / 自动快照的
  `plugins` 分区 / 插件页都会触发）按「声明 `dsh.bundle.patch` 的依赖必须出现在 `bundles`」把用户插件
  原样加回。修法两条并用：① 进入救援时把这些包**同时从 profile 的 `dependencies` 摘掉**（包本身不卸载，
  退出时整份 `package.json` 从备份逐字节还原），manifest 自洽后任何 reconcile 都无从加回；
  ② `reconcileBundles` 在救援激活期间**一律停手**（新增同步探测 `isRescueActiveSync`），因为救援是操作者
  的显式决定，这段时间 bundle 清单归它所有。四阶段真机验证：救援前两个用户插件都挂载 → 进救援后清单收窄
  且持续 6 秒不再被改写 → 重启后两个插件**都不挂载**（DSH 正常起来，组合树里只剩 `config-manager`）→
  退出救援三处文件逐字节还原 → 重启后两个插件都回来。
  **Rescue mode now actually disables other plugins (fatal real-machine defect)**: narrowing
  `dsh.profile.bundles` to "DSH core + this plugin" was silently undone about 1.5s later by the plugin's
  own `reconcileBundles` (run on every plugin-list read: export preview, the auto-snapshot `plugins`
  section, the plugin page), which re-adds any dependency declaring `dsh.bundle.patch`. Fixed twice over:
  entering rescue also strips those packages from the profile's `dependencies` (nothing is uninstalled;
  `package.json` is restored byte-for-byte on exit), and `reconcileBundles` now stands down entirely while
  rescue is active (new sync probe `isRescueActiveSync`). Verified in four phases on a real isolated instance.
- 🔐 **环境锁的 PID 复用判据（issue #36）**：被强杀 / PID 被复用留下的 `environment.lock` 此前只能靠
  「心跳长过期」启发式判定，于是 `recover-stale-lock` 在真实场景里可能拒不动手。现在优先用**操作系统的进程
  创建时间**做身份比较（linux 读 `/proc/<pid>/stat` 的 starttime，不 spawn 任何进程；win32 取 `Get-Process`
  的 `StartTime.ToFileTimeUtc()`；macOS 用 `ps -o lstart=`），**拿不到才退回**长过期启发式；查询失败 / 超时
  一律按「拿不到身份」处理（绝不抛错把分类推成 UNKNOWN_STATE，那会让「长过期可回收」这条路径失效）；
  自身身份在进程内缓存（成功与失败都缓存），于是每次 acquire 不再 spawn shell。
  **PID-reuse detection for the environment lock (issue #36)**: stale-lock recovery now compares the OS process
  creation time first (linux `/proc`, win32 `Get-Process`, darwin `ps`), falling back to the long-expired
  heartbeat heuristic only when the identity cannot be read; a failed or timed-out query never throws.
- 🪟 **弹窗不再「先闪现在别处、再跳到页面中心」**（真机实测）：Radix `Portal` 在容器为空时会回退
  `document.body`，而该判定发生在它的 layout effect（**首次绘制之前**）—— 用 `useEffect` 查根节点时，
  查询已在绘制之后，于是「弹窗与 `open=true` 同一次 commit 挂载」的路径（档案详情目标跨刷新保留、
  切页签回来面板重挂、宿主重挂 section）会先在 body 里画一帧（此时 `position:fixed` 相对视口居中，
  而不是相对宿主面板），随后才被搬进插件根节点 = 可见的跳闪。修法三条：渲染期同步解析容器
  （惰性 `useState`）→ `useLayoutEffect` 兜底 → **容器未知时不渲染 Portal**（宁可晚一帧，也绝不走 body 回退）。
  **No more dialog flicker before it lands in the panel**: the portal container is resolved synchronously during
  render, with a `useLayoutEffect` fallback, and no portal is rendered at all while the container is unknown —
  never falling back to `document.body`.
- 🗂️ **档案面板的进行中态不再丢**（真机两轮定位）：`launching / stopping / creating / renaming / deleting`
  搬进 run-store 的档案切片（`PanelState = ProfilesStoreSlice`），面板用 `useSyncExternalStore` 订阅读取，
  **不另存 `useState` 副本**。此前留在组件 state 里，切页签（卸载）就归零 → 回来按钮变回「启动」，
  用户以为没点上而重复点；只写 store 不订阅时，上一次挂载遗留的请求（启动最长 20s，必然踩到）回来界面不刷新
  → 「启动中」一直转。进行中态 / 弹窗目标 / 带 token 的启动回执**刻意不落 sessionStorage** ——
  发起请求的页面已随刷新销毁，重放一个等不到回执的转圈只会骗人。
  **In-flight profile states survive a tab switch**: they now live in the run-store profiles slice, and the panel
  subscribes to it with `useSyncExternalStore` instead of keeping a `useState` copy that resets on unmount.
- ☑️ **勾选态只有一个口径**（真机实测：点「全不选」后子项仍然打勾）：渲染层一律走
  `unitChecked(sel, section, unitId)`（先看分区、再看排除集），分组的计数与三态同口径 —— 稀疏表示下
  「不在排除集里」**不等于**已勾选（分区整体没勾时同样成立），直接判 `!excluded.includes(id)` 会渲染出
  「分区已选 0/13、13 个子项却全部打勾」的自相矛盾。
  **A single source of truth for checked state**: rendering goes through the section-aware helper (section first,
  then the exclude set), so "not excluded" no longer renders as checked when the whole section is off.
- 📏 **间距紧贴的三处修复**（用户实测）：区块间距改由 `.viewBody` 的 `gap` 统一提供（见「变更」）；
  `.kvRow + .actionRow` 补 `margin-top: 8px`（档案页「运行状态」里的停止按钮此前贴在横线上）；
  `.historyRow` 补左右 `8px`（时间 / 摘要紧贴滚动容器边框，实测只剩 1px = 边框本身）。
  **Three spacing fixes**: block spacing comes from the container `gap`; the action row after a key/value row
  gets its missing top margin; history rows get horizontal padding.
- ⏳ **加载反馈统一**：`Button loading` 由原语自动前置 `Spinner`（同时 `disabled` + `aria-busy`）——
  此前有没有加载图标取决于每个调用点是否记得写，漏写处只换文案、毫无进行中反馈（用户实测：同一排按钮
  有的转圈有的不转）；`Spinner` 的环改成 **SVG 几何**（两个 `<circle>`：底环 + 实色圆弧）而不是
  `border + border-radius` —— 13px 的盒子上 2px 边框占直径 15%，且只有一条边实色，栅格化后视觉上只剩
  一条亮弧、形状读不出来（用户反馈「加载图标不是圆形」）；着色一律 `currentColor`，否则在主色按钮上
  蓝画蓝、图标「隐形」（只看到按钮莫名变宽）。
- 🚫 **图标层护栏 + 文本符号清理**：`RestorePlanView` 里手写的 `▸/▾` 文本符号换成形变 chevron，
  并新增 `icon-layer-guard.test.ts` 扫全部 UI 源码的**字符串字面量**（注释与测试夹具除外），
  发现形状符号即失败 —— 这条规则此前只是文档里的散文，所以那个残留长期没被发现。

### 测试 / Tests

- 档案线：`dsh-profile-launcher.test.ts`（挑端口 / 抓认证 URL / 探活 / 失败码 / 只对 web 形态开放）、
  `dsh-profile-runtime.test.ts`（心跳写入与过期 / 死 pid 清理 / **绝不写 token**）、
  `run-store.test.ts` 新增「档案切片键集合 + 镜像不漏字段 + 带 token 的回执不落盘」。
  New profile-side regressions: the launcher (port picking, auth URL, readiness, failure codes, web-only),
  the runtime heartbeat (refresh/expiry, dead-pid cleanup, never the token) and the run-store slice shape.
- UI 线：`select-model.test.ts`（键盘索引推导）、`morph-icons.test.ts`（形变必须是纯 90° 旋转、无缩放，
  端点恰好落在两个图标上，且 `lucide` 与 `lucide-react` 版本相等）、`icon-layer-guard.test.ts`、
  `selection-model.test.ts` 的勾选口径回归。
- 锁线：`env-lock.test.ts` 注入平台与命令执行器覆盖 linux / win32 / darwin 三个分支（拿不到身份即退回启发式）、
  `tests/cli/lock-recover-dir.test.ts`（被强杀留下的锁必须真能被 `recover-stale-lock` 回收）。
  New lock regressions: the OS-identity probe across linux/win32/darwin (falling back to the heuristic) and a
  CLI-level test that a kill-left-behind lock is really recovered.
- 接线守卫：`incident-wiring.test.ts`（崩溃归因 / 救援模式 / `boot-paths` 的源码级接线）；
  路由快照更新为 68 条（`+ /profiles/launch`、`+ /profiles/copy`、`− /lifecycle`、`− /profiles/select`）。
- Source-level wiring guards plus the updated 68-route parity snapshot.

## [0.1.64] - 2026-09-24

> 本版主题是**会话跨机可信迁移 + 长任务可观测可终止 + 同步通道的会话管理**：一台机器的备份导到另一台，
> 历史对话要在工作区里**真的看得见**（导出连带工作区、导入按路径映射改写会话首帧 cwd 再归位目录、
> 把本次真正带走的会话声明进工作区记录）；所有长任务收敛到一个「运行」中心，能看进度、能等待你选择、能终止，
> 残留的环境锁也能显式回收；同步通道补齐远端保留（GFS）、逐会话点名、内容寻址外置与删除墓碑，
> 并修掉 issue #38 追加的两条凭据体验问题。
>
> **Theme**: sessions now migrate across machines believably (workspaces travel with them, the session log's
> first-frame cwd is rebased and the directory relocated, and the sessions actually carried are declared in
> their owning workspace records); long-running tasks get one "Runs" center with progress, decisions,
> cancellation and stale-lock recovery; the sync channel gains real session management (GFS retention,
> per-session picking, content-addressed blobs, deletion tombstones), plus issue #38's follow-up credential fixes.

### 新增 / Added

- 🗂️ **会话跨机迁移（issue #45）**：**导出**时自动连带会话所属工作区（勾了会话就把 `workspaces` 清单一起读，并做双向联动勾选），收尾把**本次真正带走的会话**按 cwd 目录键声明进所属工作区记录（`export.sessionsDeclaredInWorkspaces`）；**导入**时先按 `manifest.sourceHome` 自动重定基，再把用户路径映射应用到会话日志**首帧 cwd** 并归位到 `projectKeyOf(映射后 cwd)` 目录（搬不动就回滚首帧），最后把「记录声明的 ∪ 包内带数据的」会话登记进工作区。文件集合分区（sessions / pluginFiles / skills …）的 `relativePath` 是**身份不是配置**，永不参与导入期前缀映射——否则会话会落到 DSH 下次启动直接报错的目录里。DSH 已起不来时走离线 CLI：`dsh-config-manager sessions repair [--fix] [--keep <dir>] [--map old=new]`。
  Sessions migrate across machines (issue #45): export now carries the workspaces owning the selected sessions and declares the sessions it actually took into those records; import rebases on `manifest.sourceHome`, applies your path mappings to the session log's first-frame `cwd`, relocates the directory to `projectKeyOf(mapped cwd)`, and registers "declared ∪ bundled" sessions. File-collection partitions never take part in import-time prefix mapping (their paths are identity, not configuration). When DSH can no longer start, use the offline CLI `dsh-config-manager sessions repair`.
- 🛠️ **「运行」中心**：导出 / 导入 / 自动同步 / 一键同步 / 定时备份 / 快照恢复 / 档案切换 / 事故恢复集中在一处，实时显示进度与「成功 / 警告 / 失败 / 跳过」计数，并区分「进行中」与「等待你选择」；进行中的导入可**终止**，在「回滚到导入前」与「保留已应用项」之间二选一（后者紧接着做一次启动安全审计，并如实说明它只能降低、不能消除 DSH 启动失败的概率）；长时间到不了安全点时给出「跳过当前插件 / 重启 DSH」这类可执行建议；**残留环境锁**（持有进程已确证死亡）可显式回收，活锁只提示、不回收。已结束的任务保留 30 分钟，完整审计仍在「迁移历史」。
  **Runs center**: export / import / autosync / one-click sync / scheduled backup / snapshot restore / profile switch / incident recovery in one place, with live progress, ok-warn-fail-skip counts, and a clear split between "running" and "waiting for your choice". A running import can be cancelled, and you choose between rolling back to the pre-import state and keeping what was already applied (the latter immediately runs a boot-safety audit, which lowers but cannot remove the chance of a DSH boot failure). Stale environment locks (holder proven dead) can be reclaimed explicitly; live locks are only reported. Finished runs stay visible for 30 minutes.
- 🔐 **凭据迁移不再逐项点头（issue #38 追加）**：凭据计划项的判据统一为「**值的有无**优先于本机状态」——**随包 / 随快照带来的真实值**（`security/secrets.enc` 或 `SyncSnapshot.credentials` 解出的 ref）一律进计划并在执行期写回，**不因本机已配置而跳过**（跳过 = 用户以为密钥导入了、其实没写），文案为「随加密备份恢复」；**只有 ref 名而无值**时，本机已配置 → 直接 `Skip` 并说明「保留本机值、不再索要补录」（此前会为已存在的重复密钥反复提示），本机没有 → 才要求补录。同步确认列表的批量按钮改为覆盖**全部待确认项**（含「缺密钥」的凭据迁移项，只排除硬失败项）——此前批量只认冲突项，含 N 条凭据迁移项时按钮恒灰、只能逐条勾选。
  **Credential migration no longer needs item-by-item clicks (issue #38 follow-up)**: credential plan items now follow "value presence beats local state" — a real value carried by the archive or snapshot is always planned and written back (never skipped just because the machine already has that ref, which would silently drop it), while a ref that only has a name becomes a `Skip` when the machine is already configured, and only asks for re-entry when it is not. The sync confirmation list's bulk buttons now cover every pending item (including "missing credential" migration items), leaving only hard failures for individual handling.
- 🧭 **同步通道的会话管理**：① **远端保留接 GFS**——`retentionPolicy` 驱动远端清理，与本地备份共用同一份保留策略（缺省 `keepLast=10`，与旧硬编码上限逐字等价），刚推送的快照恒保留，「会话寿命 = 最近 10 次 push」的问题消除；② **逐会话点名**——「历史对话」既可只带最近 N 个，也可逐个勾选（点名优先于数量上限，一个都不勾 = 回到最近 N 个），只勾会话却没勾工作区时给出明确警告；③ **内容寻址外置**——`sessions` 在通道侧外置为 `blobs/<sha256>` + 引用文件，命中已有哈希即零传输，读回缺 blob **硬失败**（绝不降级为空分区），加密快照永不外置；④ **删除墓碑**——新删的会话累积成 `manifest.deletedSessions` 随快照传播，拉取 / 预览 / 合并按墓碑把命中的会话从**将要导入的载荷**里剔除（不删除本机数据），剔除与登记都写进报告，绝不静默。
  **Sync-channel session management**: remote retention now follows the same GFS policy as local backups (the just-pushed snapshot is always kept); session sections can be picked per conversation, not only "latest N"; session payloads are externalized into a content-addressed `blobs/<sha256>` store (a hash hit means zero transfer, and a missing blob is a hard failure rather than an empty section; encrypted snapshots are never externalized); and deletions travel as tombstones that remove the affected sessions from the payload about to be imported without ever deleting local data — every removal and registration is reported, never silent.
- 📄 **导入过程可读**：「导入向导」拆成步骤组件并新增**导入日志面板**（成功 / 跳过 / 警告 / 失败计数 + 「只看问题」过滤）；路径问题按「需指定新位置 / 跨平台路径 / 基础路径不同」分类提示；自动重定基（备份来自另一台机器的 `$DSH_HOME`）在预览里标注为「无需手工映射」；会话与工作区改为**联动勾选**——勾会话自动带上它所属的工作区、取消工作区连带取消它的会话（方向显式传入，避免两条规则互相抵消）。
  **Readable imports**: the import wizard is split into step components and gains an import log panel (ok / skip / warn / fail counts plus a "problems only" filter); path issues are grouped into "needs a new location", "cross-platform path" and "different base path"; an automatic rebase (backup from another machine's `$DSH_HOME`) is labelled as needing no manual mapping; sessions and workspaces are now coupled in the picker — checking a session checks its workspace, unchecking a workspace unchecks its sessions.

### 修复 / Fixed

- **导入历史对话后在工作区里看不见（issue #45 ③，真机事故）**：导出只搬了注册表原样的 `sessionIds` —— 而它的覆盖率极低（真机实测 **570 条会话里只有 23 条**），用户勾选的对话往往**不在**里面；导入侧却要为记录里那 156 个「一个都没被导出」的 id 逐个登记失败，还把原因误报成「cwd 未映射」（照它改映射永远无效）。现在：**导出侧**按 cwd 目录键把本次真正带走的会话**声明进所属工作区记录**（按裸键去重、只增不减、写日志侧原名，报告出 `export.sessionsDeclaredInWorkspaces`）；**导入侧**登记目标 = 记录声明的 ∪ 包内带数据的，失败按「这次有没有带它的数据」分类（包外会话不再计为失败，改为一条信息行），并对每个会话先试声明形态、再试另一种命名形态（`session-<uuid>` ↔ 裸 `<uuid>` —— DSH 只认会话日志首帧 header 的 `id`）。
  Sessions imported from a backup no longer stay invisible: the exporter now **declares the sessions it actually carries** in their owning workspace records, and the importer registers "declared ∪ bundled" sessions, classifies failures by whether the data was in the backup, and retries the other id spelling (`session-<uuid>` ↔ bare `<uuid>`).

### 其它 / Also

- 🧱 **宿主路由收敛**：全部路由改由 `src/routes/` 的 `endpoint()` kit 声明（回环 + 同源围栏、方法白名单、统一 JSON 解析与错误映射都在注册点统一包装），`src/index.ts` 只保留 8 条路由与装配；新增源码级守卫扫**全部**路由源（围栏 / 一致性 / 通道），避免只扫入口而静默失去覆盖。
  **Host routes**: every route is now declared through the `src/routes/` `endpoint()` kit (loopback + same-origin fence, method whitelist, unified body parsing and error mapping at the registration point), with source-level guards scanning all route sources.
- 📐 **会话日志的字节改写只在宿主侧**：新增 `src/utils/zstd-frame.ts`（多帧 zstd 纯字节工具）与 `src/utils/session-log.ts`（首帧 cwd 读取 / 改写 / 发布前自检 / 失败回滚）；Windows 上 rename 覆盖前先关闭读句柄，否则 EPERM。
  **Session-log byte rewriting stays host-side**: new `zstd-frame.ts` (multi-frame zstd byte tool) and `session-log.ts` (first-frame cwd read / rewrite / pre-publish self-check / rollback); on Windows the read handle is closed before the rename.
- 📄 **对外契约与文档同步**：新增 `docs/spec/sync-channel-v1.md`（同步通道快照格式：远端布局 / 内容寻址外置 / 删除墓碑）；`known-gaps.md` 登记 **G-19**（blob 外置不做协议协商）与 **G-20**（墓碑剔除不删本机数据）；`AGENTS.md` / `DESIGN.md` / `README` 同步更新。
  **Contracts and docs**: new `docs/spec/sync-channel-v1.md` (sync-channel snapshot format: remote layout, content-addressed blobs, deletion tombstones); `known-gaps.md` registers **G-19** and **G-20**; `AGENTS.md` / `DESIGN.md` / the READMEs are updated.

- 报告文案带上**真实失败原因**（此前 `attachSession` 的异常被 `catch {}` 吞掉，只剩一句对原因的猜测）；新增 `export.sessionsDeclaredInWorkspaces` 与 `adapter.workspaceSessionsOutsideBundle` 两条 zh/en 文案。
- Report messages now carry the **real failure reason** instead of a guess; two new bilingual messages were added.

## [0.1.63] - 2026-09-21

> 0.1.62 的**跟进版**：采纳外部贡献者 [PR #44](https://github.com/xiajiajun516/dsh-config-manager/pull/44) 的两点稳健性改进，
> 并加固一个**会卡住发版**的 CI flake。无新增功能、无破坏性变更。

### 🐞 采纳 PR #44（外部贡献者 lux-liang）的两点

- **空错误文本回退**：`failed` 且宿主错误文本为 `undefined` / 空串 / **全空白**时改为回退通用文案。0.1.62 用的
  `run.error ?? null` 只挡 `undefined` / `null`，空串会渲染出「备份失败：」这种半截提示（`src/ui/backup-schedule.ts`）。
- **未知 `skipReason` 不再暴露机器 token**：归一为本地化通用说明（`overview.quick.backupSkippedOther`），
  与仓库既有纪律一致（`describeSkipReason` 对 `mutation-locked` 的同类处理：用户可见文本不留裸 token）。
- 这两条来自 PR #44 的评审（贡献者把状态判定放进 `src/ui/overview-view.ts` 纯函数的做法方向正确，
  但内容已被 0.1.62 覆盖，故该 PR 作为 superseded 关闭）；credit 同时记在 0.1.62 段的「🙏 致谢」与两份 README
  新增的「🙏 贡献者」小节。

### 🧪 修复会卡住发版的 CI flake（`src/utils/env-lock.test.ts`）

- **现象**：`§11.1-c6`「sleep 70ms ×3，再断言 heartbeat `seq` 递增」是**墙钟假设** —— heartbeat 定时器在 CI
  负载下可能整段采样窗口都没触发，实测失败 `heartbeat seq 应递增: 2,2,2`（同一 commit 重跑即过）。
  产品侧 `seq` 用 `++this.heartbeatSeq`，单进程内严格单调，**问题只在测试用固定 sleep 猜定时器何时跑**。
- **修复**：新增 `waitHeartbeatSeqAbove()` —— **有界等待观测到的推进**（20ms 轮询 + 5s 上限），并补「观测样本严格单调」
  与「有界等待内至少推进一次」两条断言；`§11.1-c9` 的同类固定 sleep 一并加固。
- **为什么必须修**：`publish.yml` 会跑全量测试且 fail-fast —— 这类 flake 迟早在某次发版时把 tag 卡红。
- **验证**：6 个 CPU 满载进程下连跑 10 次全绿（加固前该断言依赖负载，无法保证）；
  `typecheck` / 全量 2152 项 / `build` / build 后 bundle 护栏全绿。

### 🎯 亮点 / Highlights (zh)

- 🔧 **社区反馈落地**：外部贡献者指出的两处细节（空错误文本、未知原因裸 token）已修复并发布。
- 🙏 **署名补记**：为让 GitHub 的 Contributors 列表如实计入这次贡献，PR #44 的提交 `1248200` 随后通过一次
  **「保留其提交、树取主线」**的合并（`122317b`）成为 `main` 的祖先 —— 该合并**不取其代码**（合并后的树与
  `v0.1.63` 逐字节一致），只用于记录署名；GitHub API 已确认「these commits are already merged」。
- 🧪 **发版更稳**：修掉一个只在负载下出现、却会阻塞 `publish.yml` 的时序 flake。
- 🙏 **贡献者名单**：两份 README 新增「🙏 贡献者」小节（含本次 PR 与三条 issue 的报告人）。

### Highlights (en)

- 🔧 **Community feedback shipped**: the two details an outside contributor flagged (empty error text rendering a dangling
  "Backup failed:", unknown `skipReason` echoing a raw machine token) are fixed and released.
- 🧪 **More reliable releases**: a load-only timing flake in `env-lock.test.ts` (fixed sleeps assuming timer ticks land) that
  could block `publish.yml` — which runs the full suite and fails fast — is gone.
- 🙏 **Contributors section** added to both READMEs (this PR plus the three issue reporters).

## [0.1.62] - 2026-09-21

> 本版主题是**内容级选择 + 可读性 + 安全收口**：「只能按分区整块勾选」的时代结束——导出、导入、
> 市场三条通道现在共用同一套「分区 → 最小可拆单元」选择内核；恢复计划有了 git 风格的逐行对照；
> 档案页从「插件自建的配置快照」换成**直接管理 DSH 自带 profile**（**行为替换，含破坏性**，见下）；
> 并修复 issue **#39**（凭据 `refs:` 口径 / 会话限额 / 凭据可恢复性 Feature 1–3）与 **#43**（「立即备份」空转却假报成功）。
> 未做项与有损点照旧登记在 `docs/spec/known-gaps.md`（本轮新增 **G-18**）。

### ⚠️ 破坏性 / 不兼容（升级前必读）

- **档案页语义整体替换（用户数据 + API 双重破坏）**：旧的「保存当前配置为档案 / 切换预览 / 执行切换 /
  导入 profile.json」四处交互与 `/profiles/save|analyze-switch|execute-switch|import` 四条端点一起删除，
  `ProfileManager` / `SwitchPreview` / `src/ui/profiles-view.ts` 全部移除，改为**直接管理 DSH 自带 profile**
  （`$DSH_HOME/profiles/<name>`）。此前保存在 `$DSH_HOME/dsh-config-manager/profiles/<name>/profile.json` 的
  插件自有档案**不再被列出或切换，也没有自动迁移代码**（文件仍在磁盘，需人工处理）。
- **「切换档案」不再即时生效**：DSH 无法在运行中更换 profile（bundle 层启动时解析，且 0.1.5-rc.1 /
  0.1.5-rc.2 / 0.1.6-alpha.2 均无 profile 管理路由），因此现在只写「下次启动用哪个」标记并给出
  `dsh --profile <name>` 重启命令；该标记是机器本地状态，不参与备份。
- **迁移前咨询不再接受 `type=profile`**：可迁移源只剩 export-zip / local-snapshot / remote-snapshot，
  宿主对 `type=profile` 返回 400；`buildProfileSource` / `ProfileSourceInput` 已删除（调用方需自行更新）。
- **市场通道取消「高风险分区默认不勾 + 逐分区批准」的严格分层信任默认**：改为与导入页同一套级联树
  （默认全选，含 plugins / mcp / agentPresets / agentInstructions / sessions / pluginFiles），风险改由
  「就地高风险警示 + 免责确认 + 导入前快照 + 导入后一键回滚」承担。相关免责文案与两份 README 已同步改写。
- **导出页 / 同步页的「快速导出 vs 自定义」二选一模式被移除**：勾选集合成为唯一事实（`ExportMode` 类型删除，
  `export.mode.*` 文案删除）；同步页改为「选择同步分区」弹窗，落盘 mode 恒为 advanced。
- **同步加解密密码从「仅内存」改为持久化到本机 DSH 凭据库**（安全策略变更，见 `SECURITY.md` 登记为唯一
  持久化例外）：值仍不写同步文件 / 响应 / 日志 / 备份，浏览器只拿得到 configured 布尔。

### 🐞 issue #39 —— 凭据 `refs:` 口径 / 会话限额 / 凭据可恢复性（Feature 1–3）

- **问题（报告人实测）**：`.credentials.yaml` 的 DSH v1 布局把凭据值放在顶层 `refs:` 之下，而插件两处解析
  （宿主 `tryDecryptCredentials` 与同步 `credentialsMapFromYaml`）只认「顶层字符串项」的预发布扁平布局，
  `refs` 是对象 → **整段被过滤成空 Map** → 备份包里明明带着凭据原文，导入却把全部 ref 送进「待人工重填」。
- **修复（唯一解析口径）**：新增 `src/security/credentials-yaml.ts` 的 `collectCredentialRefs()`——v1 `refs:` 块
  与预发布扁平布局**都认**、同名以 `refs` 为准，`records` / `payload` 等嵌套结构一律忽略（会话秘密不是凭据 ref，
  混进来只会污染补录清单）；零依赖，宿主与同步引擎共用同一份实现，杜绝「同一文件格式两处口径漂移」。
- **修复（误导提示收窄）**：`includeSecrets=true` 的导出按设计**不**镜像明文 vault，跨机 vault 必然为空，
  于是「凭据文件不在本机 vault（需人工重填）」必然出现——现在值已随包内密文回填时改用新消息
  `import.vaultCredentialsFromArchive` 如实说明，**只有确实还缺 ref 时才**保留「需人工重填」。
- **Feature 1：会话按数量筛选** `ExportOptions.sessions: { limit }` —— `0` = 不带该分区 / 负数 = 全带 /
  正数 = 最新 N 个 / 键缺省 = 现有行为。单位是**会话目录**（同一会话的 `session.jsonl.zstd` 与
  `session.v3.jsonl.zstd` 必须一起走），文件名判据不写死（`session.lock` 不算会话、新格式不能整批漏掉），
  排序用**会话日志文件的最新 mtime**；宿主 `FileSystemFacade` 未实现 `mtimeMs()` 或时间全读不到时
  **退回全量 + 告警**，绝不把「时间未知」当成最旧。实测收益：全量会话约 370 MB → 最新 10 个约 7.5 MB。
- **Feature 2：`/analyze` 返回 `credentials: { inArchive, refs, satisfied }`** —— 宿主不必自己解
  `security/secrets.enc` 再解析 YAML（否则上面那个坑每个宿主都要重踩一遍）；**只回传 ref 名，永不回传值**。
- **Feature 3：`/execute` 结果带 `credentialsRestored`**（从加密归档内解出并回填本机的条数；字段只增不改，
  为 0 时省略以保持旧响应逐字节不变）。

### 🐞 issue #43 —— 「立即备份」不再空转、更不再假报成功

- **问题（报告人实测）**：概览页蓝色主按钮「立即备份」在**定时备份未启用**时（`enabled: false` 是缺省值，
  也是「从未配置过定时备份」用户的必然状态）宿主直接返回 `{status:'skipped', skipReason:'disabled'}`、
  一个文件都不产出，而客户端**不看 `run.status`**、无条件 `toast.ok('备份完成')`。
- **修复（手动不再空转）**：`runOnce(opts?: { manual?: boolean })` —— 手动路径（`/backup-schedule/run` 改为
  `runOnce({ manual: true })`）**绕过 `enabled` 开关**：用户点这个按钮的语义就是「现在就给我做一份」，
  与自动调度开没开无关。其余守卫（RunRegistry 防重、环境锁、SAFE MODE、保留策略）一条未放宽；写回配置时
  仍用原 `enabled` 值 —— **绝不偷偷替用户打开自动调度**（已用测试钉住）。
- **修复（不再假报成功）**：新增纯函数 `backupRunOutcome()`，提示通道一律由 `run.status` 决定：
  `success` → 成功；`skipped` → 按原因分档提示「已跳过：定时备份未启用（没有生成任何备份文件）/ 上一次备份
  仍在进行中 / 另一项任务正在执行（防重）/ 环境锁被占用」；`failed` → 「备份失败：{原因}」（过 `redact()`）。
  未知 status 一律落 `error`（fail-safe，绝不宣称成功）。
- **来源词不冒充**：手动触发的日志与迁移历史用「手动备份完成/跳过/失败」，自动路径仍是「定时备份…」；
  迁移史新增 kind `backup-manual`，于是历史面板与概览「最近活动」能把两者分开（旧条目无法追溯，见「已知限制」）。
- **顺带修正文案**：`overview.quick.backupTitle` 由「全量快照，随时可回滚」改为「立即生成一份完整备份文件
  （不受定时备份开关影响；在快照页查看 / 还原）」（原文案说的是快照，实际产物是 `exports/*.zip` 备份文件）。

### 🐞 issue #35 收尾 —— 补丁声明与补丁文件成为**原子单元**

- 条目级选择引入后，`pnpm-workspace.yaml` 的 `patchedDependencies` 声明与 `patches/**` 补丁文件被声明为
  **互相 `lockedWith` 的原子组**，导出侧再用「全或无」兜底：取消其中任一个整组一起取消，**绝不产出
  「有声明、没文件」的半套**（目标机 pnpm 会因此拒绝一切 `add`）。
- 顺带把 `pnpm-workspace` ↔ patch 文件的配对知识下沉到 `src/adapters/units.ts`，供后续新增依赖组复用。

### 🧩 条目级内容选择（Phase 1：导出 / 导入 / 市场共用一套内核）

- 导出可对**分区内的最小可拆单元**逐个勾选，不再只能整块勾选分区：新增可选 `ConfigAdapter.listUnits()`
  （纯函数、输入即 `export()` 产物，预览端点因此**零额外读盘**）。
- 单元粒度按「拆开就失效」的知识定义（`src/adapters/units.ts`）：文件类分区默认 = 首个路径段
  （一个技能目录 bundle / 一次会话 = 一个可勾选整体）；`pluginFiles` / `self` 覆写为逐文件；
  `sessions` = `<projectKey>/<sessionId>` 会话目录；`plugins` = `plugin:<包名>` / `patch:<行id>` /
  `plugins:pnpm-workspace` / `plugins:patch:<rel>`；`workspaces` = `workspace:<记录id>`。
- 白名单三分语义（`ExportOptions.includeItems`）：键缺省 = 该分区全量（向后兼容）；键存在且**空数组**
  = 该分区整体剔除（在选定阶段剔除，不产出空载荷分区，`manifest.sections` 如实为 false）；非空 = 只带
  白名单单元。未实现 `listUnits` 的分区（settings / ui / providers / mcp / prompts / credentialsStatus）
  不可细分，传入白名单一律忽略 = 保持全量。
- 过滤发生在 `readFile` **之前**：未勾选的文件不读盘，取消勾选大分区（会话）后导出耗时明显下降。
- 唯一的选择内核：`src/ui/selection-model.ts` 的 `Selection { sections, excluded }` 稀疏表示 + 三态 /
  原子组 / 请求换算；导出页、导入向导、市场通道**共用**同一套语义（消灭「同样的勾选框不一样的行为」）。
- 唯一的内容勾选组件：`src/client/common/ContentPicker.tsx`（两级树 + 搜索 + 全选/全不选 + 部分选中徽章 +
  分组级联 + 捆绑联动 + 渐进披露 + `unitBadge`）；与只读的 `SectionComposition` 明确分工，禁止合并。
- 新端点 / 字段（只增不改）：`/export-preview` 响应新增可选 `sections[].items`（`ExportUnit[]`）与
  `failedSections`；`/export` 请求新增条目白名单 `includeItems`；`/restore` 响应新增可选 `changeSummary`。

### 📤 导出页

- 工具栏重排：删除「快速导出 / 自定义导出」分段与「预览将导出内容」按钮，改为「开始导出」（primary）+
  「选择要导出的内容」；模式提示改为一行说明。
- 内容选择器：「显示全部（共 N 条）」渐进披露上限由 100 提到 1000（真实 631 项会话库展开即全量）；
  单元名中段省略 + 悬停全文；按工作区分组且默认全折叠，展开一个分组只展开那一棵子树。
- 「设备相关 / 敏感」徽章 + 勾选到这类分区时页面与弹窗内**就地警示**（非阻断，列出分区名）；
  一键「全选」不再静默勾上 sessions / pluginFiles / credentialsStatus；「全不选」时明确提示并禁用导出。
- 页尾新增「本次将导出」构成卡（恒常渲染、内部滚动，合计与选择器 footer 同源）。
- 修复：分区清单读取失败不再显示误导性的「已选 0/0」——逐分区标「读取中…」/「读取失败 · 将整体导出」，
  存在未读分区时合计改口径为「已读取 …（含未读取分区，实际不少于该值）」，并把宿主精确清单与
  「请求了但没回来」的推断取并集。
- 修复：恢复「安全选项」「文件名与备注」两个分组标题；文件名规则与备注说明常驻显示（先规则后报错）；
  弹窗几何稳定（内容区固定高度 + 公告位恒定高度 + 底部动作移入固定底栏，不再随内容跳动 / 关闭按钮滚走）；
  双列字段间距由 5 处内联 style 改为 CSS 类。
- 修复：导出结果报告改为结构化清单（中文分区名 + 中文计数单位「18 个命名空间」），长行折行不再被裁、
  置于限高内滚，徽章全部走 i18n。

### 📥 导入向导

- 预览步拆成两页：第 1 页「迁移前咨询」（只读结论 + 「下一步：选择要导入的内容」，无法生成报告时给
  中性提示且不阻断），第 2 页是内容选择面板；换一份备份自动回到咨询页。
- 条目级内容勾选（与导出一套内核）：不勾选的条目**不导入、也不进快照**；确认页显示「将导入 N 个分区 ·
  M 个条目」与「本次有 N 项被你取消勾选」。
- 修复（UI-05）：**空选择守卫** —— 预览步勾选被清空时提示并禁用「下一步」，确认页「确认导入」同样禁用
  （此前「什么都没勾」会被执行成一次成功导入）。
- 修复（UI-06）：密钥补录页改为受控表单 —— 返回该页仍显示上次输入的值，编辑一个字段不再丢其它 ref 的值；
  且只为仍会导入的凭据索要密钥（被取消的插件不再索要）。
- 修复：确认页提示语跟随「失败时整体回滚」勾选状态（取消勾选后不再承诺回滚）；冲突列表文案走 i18n
  （「当前 / 备份」「错误」「无冲突项」）且 `description` / `detail` 渲染前过 `redact()`；预览统计补上
  此前漏渲染的「提示词」维度；兼容性页分区清单显示中文名；路径映射横幅由 warn 改 info（留空跳过是合法的）；
  结果页显式传 `t`（英文界面不再恒中文）、底部按钮由原始动作 id「done」改为「完成 / 查看失败项 / 查看详情」。
- `PlanItem` 新增可选 `unitId` / `label` / `group`（纯展示与对齐字段，`id`/`kind`/`target` 不变）：
  文件类 adapter 在 `analyzeImport` 用与导出 `listUnits` **同一套** `unitIdOf` 声明单元，导入侧于是也能按
  「一个技能 bundle / 一次会话」勾选，而不是逐个文件。

### 📸 快照恢复 —— git 风格的恢复计划预览

- 恢复计划预览改为三级视图：① 摘要条（将被还原 / 新增 / **将被删除** / 卸载插件 / 需人工处理 / 无动作 +
  行数合计 `+X −Y`）② 固定顺序分组（变更 → 删除 → 插件 → 人工 → 无动作，「无动作」默认折叠）
  ③ 点文件行展开**左右双栏逐行对照**（左 = 当前磁盘、右 = 快照内容，成对修改左红右绿，
  块头 `@@ -a,b +c,d @@`）。
- 新内核：零依赖行级 diff `src/utils/line-diff.ts`（CRLF 归一 + 公共前后缀裁剪 + 超预算降级，保证耗时确定）
  - `src/core/snapshot-diff.ts`（两级读取上限：列表阶段单侧 ≤256 KB / 总预算 8 MB / 最多 80 文件，
  详情阶段单侧 ≤1 MB / 6000 行 / 上下文 3 行；超限如实标 budget / truncated，而不是拖慢预览）。
- 边界态都有说明：二进制 / 文件过大 / 不可读 / 快照内缺该文件 / 路径越界；两侧一致时显示
  「两侧内容一致，无逐行差异」；行号列宽按最宽行号分四档；hunks 由 `POST /snapshots/file-diff`
  **点开才懒加载**。
- 安全：路径一律经恢复引擎的越界护栏（`isWithinHome` / `homeAbs` / `blobAbs` 本轮改为导出以复用**同一份**
  判据），越界拒绝；返回值不含凭据值且 UI 渲染前再过 `redact()`；单项失败只标 unreadable / skip，
  绝不因一个文件读不到就让整个预览失败。
- 修复：恢复报告新增显式「完成」按钮关闭回执（此前执行完恢复就停在报告上找不到返回，且报告随
  sessionStorage 落盘会「复活」）；迁移前咨询卡移到计划预览**之前**并加分割线。
- 澄清：删除动作本身在 0.1.61 就有（`hostFileRemove` / `fileRemove` 未改动），本版增强的是
  「预览里能看到它并逐行对比」；恢复计划的生成逻辑未变。

### 🔄 同步

- **历史会话成为显式可选同步分区**（`OPT_IN_SYNC_SECTIONS`）：推送必须**既勾选 sessions 又在请求体带**
  `sessions.{limit}`，缺一即按非 portable 跳过并**显式告警**；拉取只在用户驱动的 pull / 一键同步上放行
  （引擎 `includeOptInSections`），自动同步与 Agent 工具恒不带 —— **会话绝不悄悄下行**。
- 会话同步上限：缺省 5、`0` = 勾了但不带、非整数回退 5、>10000 钳制（`sync-selection.json` schema v2
  只增字段，旧文件缺省读回 5）。
- **密码持久化**：加密 / 解密密码保存到本机 DSH 凭据库独立槽位
  （`DSH_CONFIG_MANAGER_SYNC_{ENCRYPT,DECRYPT}_PASSWORD_<GIT|WEBDAV>`）；输入框失焦即写（两框一致才写）、
  留空即沿用、取消勾选「加密备份」即删除已存密码、解密密码另有 danger 语义的「删除已保存密码」；
  请求体密码优先于已存密码、`clear*` 优先于写入；`GET /sync/status` 只回 configured 布尔。
- 行为变更：删除「同步模式」分段，改为「选择同步分区」弹窗 —— 勾选集合就是同步范围、改动即时生效并
  持久化，设备相关分区带 warn 徽章，勾选为空时禁止推送。
- 修复：同步确认视图的 `description` / `detail` / `diff` 渲染前过 `redact()`，变更明细由 `<pre>` 改普通块
  （长 JSON 不再横向溢出被裁）；全部弹窗补 `closeLabel`（关闭按钮 aria-label 走字典）。
- 内部：拉取侧「哪些分区进临时 ZIP」的三处口径收敛为 `pullSectionIds()`。

### 🛒 市场

- 条目详情从「列表上的弹窗」改为**页面级分步向导**（预览 → 选择内容 →（有冲突才有）冲突 → 确认 → 结果），
  步骤条复用 Stepper，页头 = 标题 + 「返回列表」；起因是实测「3 分区 / 61 个计划项」导致三重滚动。
- 选择步改用与导入页**同一套**级联树（搜索 / 全选 / 二级分组 / 树上直接标「将改动 / 已一致 / 不导入」），
  筛选 Segmented（全部 / 将改动 / 高风险 / 未勾选，带计数，只影响渲染）。
- 已勾选的高风险分区**就地警示**（列出分区名与后果）；无勾选时禁止导入；逐项摘要降维为**分区级小结**
  （一行一分区：已选 n/m + 将改动/已一致 + 高风险徽章），不再把 61 行铺满。
- 冲突逐项决策（保留本机 / 使用导入）内联在向导里，决策变化由宿主 `createImportPlan` 重算计划
  （不在前端改 `planItem.kind`），未决策一律按「保留本机」不覆盖。
- 导入后新增**「回滚到导入前快照」**入口（danger + 二次确认 + 恢复/卸载/失败/人工计数报告）；
  没有可用快照时如实说明「无法回滚」，不给假入口。
- 「我的配置 → 装回本地」同样改为页面级向导，与「浏览条目详情」**共用同一个** `MarketImportReview`
  （消灭两套勾选语义）；上传 / 更新向导仍是弹窗。
- 勾选与冲突决策进 runStore 市场切片（绑 `zipPath`，换条目自动回落默认全选），切 tab / 刷新不丢；
  步骤与筛选是纯瞬态。
- 安全默认变更见上文「破坏性」；免责文案与两份 README 的「逐分区批准」措辞已同步改写为「逐项内容选择」。
  上传侧的 8 道校验、供应链警示恒展示（`needsReview` 恒 true）、`patchFiles` / `localTarballs` 双端拒收
  均**未改动**（后者是 0.1.60 的既有防线）。

### 🗂️ 档案（Profiles = DSH 自带 profile 管理）

- 新语义：档案 = `$DSH_HOME/profiles/<name>`（`dsh --profile <name>` 启动的那份）。列表每行显示形态徽章
  （Web / Headless / 自定义）、「当前运行」/「下次启动」徽章、损坏徽章（`package.json` 不可解析 / patch 过大）、
  计数摘要（N 个层 · patch M 条 · 依赖 K · 已装未装 node_modules · patch 热生效或仅启动应用 · 更新时间）；
  排序为当前运行 → 待切换 → 按名字。
- 详情弹窗（点整行打开）：bundle 层清单（带序号 = patch 应用顺序）、依赖清单、目录、patch 条目数与体积、
  更新时间，以及 `package.json` 与 `cordis.patch.yml` 原文（渲染前 `redact()`；patch 过大则不加载原文并说明）。
- 新建：名字 + 起步模板下拉（base / web / headless / sdk / sdk-minimal / acp，并显示模板含哪些 bundle 层），
  名称实时校验（空 / 超 64 字 / 非法字符 / DSH 保留名分别提示）；脚手架三文件与官方 `initProfile`
  **逐字节一致**。
- 重命名：目录级 rename + 同步修正 `package.json` 的 name 与「下次启动」标记；**运行中的档案拒绝改名**。
- 删除：**物理删除整个目录（含 node_modules）**，不可恢复；目录内 junction 只删链接本身；目标是当前运行
  档案时需额外勾选确认；删除会一并清掉指向它的「下次启动」标记。
- 「下次启动」卡四态：未设置（规则说明）/ 就是当前（绿 Banner「无需重启」）/ 指向的档案已不存在
  （warn + 清除）/ 待切换（等宽 `dsh --profile` 命令 + 复制 + 取消）。
- 修复：重命名成功给 Toast 回执；错误码（同名已存在 / 不存在 / 不能作用于当前档案 / 名字非法 / 保留名 /
  未知模板）本地化；加载失败横幅过 `redact()`。

### 📋 迁移历史

- 新增两类审计条目文案：「档案新建」「设置下次启动档案」；「备份」细分为**「定时备份」与「手动备份」**
  （issue #43，含 en 镜像与筛选下拉）。
- 行为变更：每条记录改**两行布局** —— 元信息行（时间 · 结果 · 分区）+ 摘要独占一行（此前摘要与元信息
  抢同一行被挤成碎片）。
- 修复：时间由原始 ISO 串（含 `T`/`Z`/毫秒）改为本地 `YYYY-MM-DD HH:mm`，悬停显示完整本地时间
  （复用同步历史的时间格式化，两个历史视图观感一致）；分区列最多显示 3 个、其余折叠为 `+N`；
  筛选下拉「最近」项改为与另两个同构的「最近: 全部」。

### 🧪 迁移前咨询（migration consult）

- 结论改为**由证据决定**而非由分数决定：新增硬阻断白名单（只有「引擎真的不会继续」才算：无 manifest /
  schema 不支持 / checksum 不符 / Zip Slip / dry-run 失败），修复用户实测的「健康评分 89 却建议阻止执行」
  自相矛盾；有硬阻断时把分数压进 critical 区间。
- 冲突降级为「需处理」：致命冲突由 error 降为 warning 并封顶扣分，文案改为「有 N 处冲突需要你决定保留
  哪一边（下一步可逐个选择；默认不覆盖本机）」；悬空凭据引用由「每个 ref 各刷一行」聚合成一条并封顶扣分，
  且永不判 critical。
- 报告新增 `blockerCount` / `attentionCount`，咨询卡在结论徽章旁恒显示「N 项硬阻断（不处理无法安全导入）」
  「N 项需处理」，触发项列表里硬阻断排最前。

### 🎨 UI 审计（26 条）与全局一致性

- 按 `docs/design/ui-audit-2026-09-20.md` 的清单（0 blocker / 9 high / 11 medium / 6 low，共 26 条）逐条修复，
  本版绝大多数 UI 改动都能回溯到 `UI-01` … `UI-26` 编号。用户可见的代表项：
  - 长文本不再被裁：报告 / 错误明细的 `<pre>` 补 `white-space: pre-wrap` + `overflow-wrap: anywhere`
    并统一置于 `.reportScroll` **限高内滚**（UI-01，此前长行横向溢出且被父容器裁掉）；同步变更明细、
    导入结果报告同源修复。
  - **分区显示名单一映射**（15 个分区的中文名，`common/section-labels.ts`）：总览构成、导出选择器、
    导入选择器、兼容性页、同步分区弹窗、导出报告从此只有一种叫法（此前同一个分区有英文 label /
    裸 id / 中文三套）；`Record<SectionId, …>` 全量覆盖 ⇒ 新增分区忘配文案会**编译失败**。
  - **页签溢出提示**（UI-19）：英文界面 7 个页签 + 2 个文字按钮在 564px 画布溢出且滚动条被刻意隐藏时，
    在真实溢出侧画渐隐遮罩；放得下时不画。
  - `ErrorBanner` 改为随 `error` 属性重新解析（此前同屏连续两次失败会一直显示第一次的标题 / 原因 / 建议），
    并把 `t` 传入错误映射 —— 英文界面的错误标题与建议动作不再恒中文。
  - 走 `Modal.Header` 的弹窗：标题不再双重内边距；`closeLabel` 改为**编译器强制必填**，关闭按钮
    aria-label 一律走字典（英文界面屏幕阅读器不再读中文「关闭」）。
  - `ProgressBar` 的阶段文案 / 分区名 / 当前项名渲染前过 `redact()`；`ConflictList` 与 `SyncConfirmView`
    的裸渲染修复（实测 MCP `env` / `headers` 明文凭据会原样回传浏览器），并新增**按渲染点**的源码级守卫
    测试（去掉任一处 `redact()` 即红灯）。
- i18n 收口：删除一批死键（`export.mode.*`、`export.preview*`、`snapshots.hint|viewPlan|kind.*|summary`、
  `error.title|hint`、`about.diag.bundles`、nav 遗留键等），zh / en 同步；7 套字典最终态键数
  506 / 278 / 291 / 51 / 138 / 104 / 198，**zh 与 en 键集合完全相等**（对照表与排查姿势见 `DEVELOPERS.md`）。

### 🔇 日志降噪

- 新增 `parseLogLevel()`：宿主入口**默认日志级别由 info 降为 warn**（大小写与空白不敏感，非法值 / 缺省 → warn）。
  启动 `dsh web` 后控制台只留 warn / error —— 挂载横幅、调度器跳过、导出与备份完成、保留策略清理等常规
  info 不再刷屏。
- 排查时设 `DSH_CONFIG_MANAGER_LOG_LEVEL=info`（或 `debug`）即恢复逐条输出；级别只在入口解析一次，
  勿在调用点再加 `if (debug)` 分支。

### 📄 文档 / 契约 / 测试

- `docs/spec/known-gaps.md`：新增 **G-18**（`.credentials.yaml` 的 `refs:` 块未被识别 → 导入后仍要求人工
  重填，✅ 已修复，写明修复位置、验证方式与**未覆盖项**：`workspaces.applyItem` 整条覆盖会丢本机独有键、
  `POST /sessions/group` 仍未做）；G-17 验证方式扩到 8 例、有损点表述改为「凭据字符串值」。
- `docs/spec/headless-consumption.md`：新增 **§4.5**，把 `sessions.{limit}` 档位语义、
  `analyzeImport(zip, { decryptedCredentials })` → `analysis.credentials`、`credentialsRestored` 写成
  对外契约（只增不改），并列出对应 HTTP 面（`/export` 的 `sessions`、`/analyze` 的 `decryptPassword`、
  `/execute` 的 `credentialsRestored`）。bundle-format / manifest schema / compat-matrix **未改**。
- `docs/design/ui-audit-2026-09-20.md`（新增）：UI-01 … UI-26 逐条审计（现象 + 行号级证据 + 期望 +
  涉及文件 + 三批修复建议 + 「本清单不需要新增第三方依赖」结论 + 复核命令）。
- `docs/design/2026-09-20-session-log-compression.md`（新增，只读实测）：会话日志是多帧 zstd 容器
  （4.4 MB 日志 2642 帧）——保留帧边界重压几乎无收益，合并单流才有；全量 379.8 MB → 210 MB（≈1.79×）、
  跨会话 solid 4.3×、单个长会话 18–20×；结论「只带最新 N 个」性价比最高且不需格式改动
  （默认改走 `sessions.limit` 属行为变更，**本版未改默认**）。
- `DESIGN.md` +338 行：把内容选择器、git 风格恢复预览、市场条目导入审阅、档案页、导出页新结构、
  报告与错误折行规则、计划文本与分区名脱敏规则、两套字典分工与死键纪律写成规范；`DEVELOPERS.md`：
  新增「从 AGENTS.md 下移的细则」（页面落位 / 状态管理 / i18n 七套字典对照表 / Missing Design Rule /
  第三方库准入 7 步）与两条技术限制（DSH 无法运行中切 profile、无 `DSH_PROFILE` 环境变量）。
- `README.md` / `README.zh-CN.md`：Profiles 小节整段重写（= DSH 自带 profile + 无法运行中切换）、
  同步密钥段改写为「密码存本机凭据库、留空即沿用、取消勾选即删除」、首屏备份内容清单移除 Profiles 并加注
  「DSH profile 不随备份迁移」、新增 FAQ「`dsh web` 控制台为什么安静了」、市场小节措辞与「逐项内容选择」对齐。
- `SECURITY.md`：「加密备份」→「加密备份 / 导出」，并新增「同步通道密码（唯一持久化例外）」条目（中英同步）。
- 测试：全量 **2152** 项通过（新增 units / sessions / session-meta / session-select / snapshot-diff /
  line-diff / logger / selection-model / restore-plan-view / diff-view / market-import / nav-overflow /
  dsh-profiles-view / section-labels / plan-text-redaction / credentials-yaml / credentials-refs-import /
  export-item-selection 等套件），`typecheck` / `build` / build 后 `bundle-selfcontained` 护栏全绿。

### ⛔ 本版已知限制（如实登记）

- **旧「配置档案」数据不会被迁移**：`$DSH_HOME/dsh-config-manager/profiles/<name>/profile.json` 仍在磁盘
  但不再被列出 / 切换，仓库内也没有迁移代码 —— 需要时请手动转换为 DSH profile。
- **旧迁移历史条目的来源无法追溯**：修复前写入的备份条目 kind 恒为 `backup`，因此仍显示「定时备份」，
  即使当时是手动点的；只有本版之后的新条目才准确。
- 「默认走最新 N 个会话」**未实现**：导出默认行为仍是「sessions 分区默认不含」（结论见设计文档）。
- `workspaces` 导入仍以备份记录**整条覆盖**、会丢本机独有键（`archivedSessionIds` 等）；导入写记录前也
  不建缺失目录。二者与 `POST /sessions/group` 一起留在 `known-gaps` G-18「未覆盖」。

### 🙏 致谢 / Thanks

- 外部贡献者 **lux-liang (Jialiang Liang)** 在 [PR #44](https://github.com/xiajiajun516/dsh-config-manager/pull/44) 中
  独立修复了同一个 issue #43：诊断与补丁方向完全正确，且其中两点**比本版实现更稳**，已采纳并落地
  （commit `d06dc11`）—— ① `failed` 且宿主错误文本为 `undefined` / 空串 / 全空白时回退通用文案（否则会渲染出
  「备份失败：」这种半截提示）；② 未知 `skipReason` 归一为本地化通用说明，不再把机器 token 原样回传
  （与仓库既有纪律一致：用户可见文本不留裸 token）。该 PR 因内容已被本版覆盖而作为 superseded 关闭。

### 🎯 亮点 / Highlights (zh)

- 🧩 **终于能按「内容」勾选了**：导出 / 导入 / 市场共用一套「分区 → 最小可拆单元」级联树，技能目录、
  插件补丁组、单次会话都是整体单元；未勾选的文件连读都不读。
- 🎬 **恢复计划变成 git 风格对照**：将被删除 / 还原 / 新增一目了然，逐文件左右双栏看改了哪几行
  （hunk 点开才加载）。
- 🗂️ **档案页重做**：直接列表 / 新建 / 重命名 / 物理删除 `$DSH_HOME/profiles/<name>`，并告诉你
  「下次启动用哪个」+ 重启命令（**旧插件自有档案不迁移，见破坏性小节**）。
- 🛒 **市场装回本地走完整向导**：预览 → 选择 → 冲突 → 确认 → 结果，导入后可一键回滚到导入前快照。
- 🔐 **凭据终于认得 DSH 的 `refs:` 布局**：加密备份里的凭据不再被误判为「包里没有」，误导性的
  「需人工重填」也只在真的还缺时出现。
- ⏰ **「立即备份」真的备份**：不再空转、不再假报成功，与定时备份开关解耦；手动与定时在历史里分开记。
- 🔇 **控制台安静了**：默认只留 warn / error，`DSH_CONFIG_MANAGER_LOG_LEVEL=info` 一键恢复。
- 🎨 **26 条 UI 审计逐条修完**：长报告折行 + 限高内滚、分区名统一、页签溢出提示、错误横幅不再失真、
  关闭按钮无障碍标签本地化。

### Highlights (en)

- 🧩 **Content-level selection**: export / import / market now share one section→smallest-unit cascade tree;
  skill bundles, patch groups and single sessions are atomic units, and unchecked files are never even read.
- 🎬 **git-style restore preview**: see what will be restored / added / **deleted**, then open any file for a
  side-by-side line diff (hunks are lazy-loaded).
- 🗂️ **Profiles page rewritten** to manage DSH's own `$DSH_HOME/profiles/<name>` (list / create / rename /
  physical delete, plus "which profile to launch next" with the restart command). **Old plugin-owned profiles
  are not migrated** — see the breaking-changes section.
- 🛒 **Marketplace install is now a full wizard**: preview → select → conflicts → confirm → result, with
  one-click rollback to the pre-import snapshot.
- 🔐 **Credentials finally understand DSH's `refs:` layout**: encrypted backups no longer look "empty", and the
  misleading "re-enter manually" hint appears only when a ref is genuinely missing.
- ⏰ **"Back up now" really backs up**: no more silent no-op and no more false success toast; it is decoupled
  from the schedule switch, and manual vs scheduled runs are recorded separately.
- 🔇 **Quieter console**: warn/error by default; `DSH_CONFIG_MANAGER_LOG_LEVEL=info` restores verbose output.
- 🎨 **All 26 UI-audit items fixed**: wrapping + capped scroll for long reports, one canonical section-name map,
  tab overflow hints, accurate error banners, localized close-button labels.

## [0.1.61] - 2026-09-18

> 单主题版本：修复 **issue #38** —— 同步页「导出密钥」此前**不会导出任何密钥**。
> 本版把它做成真的：凭据以**独立密文载荷**随加密快照迁移，并在目标机按用户确认写回本机凭据。
> 缺口登记见 `docs/spec/known-gaps.md` **G-17**。

### 🐞 issue #38 同步页「导出密钥」未生效

- **问题**：`includeSecrets` 在同步通道内**没有数据源**——没有任何 adapter 读它，结构化分区在源头
  就已 `redactSecrets`，凭据分区被 `FORBIDDEN_SECTIONS` 结构性排除，`.credentials.yaml` 在
  `SECTION_JSON_PATHS` / `SECTION_FILE_PREFIXES` 里没有映射。它唯一真实生效的效果是
  **跳过同步载荷的第二道 `SecretScanner` 脱敏**——方向是**降低防护**，而不是取得凭据。
  推送载荷与不勾时**逐字节相同**（唯一差异是 `manifest.containsSecrets` 由 `false` 变 `true`），
  而 UI hint 承诺「把真实凭据值写入加密快照」，两版 README 也从未提及该选项。
- **修复（push 侧接入数据源）**：`includeSecrets=true` 时经 `ctx.fs.readFile` 读
  `$DSH_HOME/.credentials.yaml` 原文，用本次调用的密码加密为**独立字段**
  `SyncSnapshot.credentials`（新类型 `EncryptedCredentials`）。**刻意不进 `sections`**——
  `credentialsStatus` / `secrets` 是结构性拒绝分区，凭据值必须走分区之外的载荷。
  读不到 / 解析不出凭据 → **显式告警且不带载荷**（不静默成功，也不阻断其余配置同步）。
- **修复（pull / apply 侧接线）**：`pull()` / `preview()` 解密出 `Map<ref, value>`，为每个 ref
  生成一条 `MissingSecret` 计划项（凭据迁移因此进**人工确认**列表、默认不采用）；
  `applyItems()` 把该 Map 作为 `executeImportPlan.decryptedCredentials`（此前**硬编码
  `undefined`**）交给 credentials adapter → `credentials.set(ref, value)` 写回本机。
  一键同步会话**仅内存**保管该 Map（存值不存密码——能力更窄），apply-items 消费 / cancel /
  TTL 30 分钟即消失，绝不落盘。
- **双保险**：未加密快照若携带凭据载荷，一律拒绝拉取（与「非加密快照声明 `containsSecrets`」
  同类，防御篡改 / 旧坏数据）；散文件布局显式拒绝承载凭据载荷，**绝不静默丢弃**。
- **可见性**：推送预览新增 `credentialsIncluded`，确认弹窗明确提示
  「本次推送包含真实凭据值（已随载荷整体加密；远端只见密文）」——勾选后不再是无声的行为变化。
- **安全不变量（均未放宽）**：`includeSecrets ⇒ encrypt` 强制；凭据载荷**只**存在于加密快照；
  自动同步恒 `includeSecrets=false`（无密码可用，遇到加密快照跳过）；密码仅内存，
  不落盘 / 不落日志 / 不进响应体；`manifest.containsSecrets=true` 语义保持。
- **已知有损点（如实登记）**：只搬运 `.credentials.yaml` 的**顶层字符串值**（与导出路径
  `security/secrets.enc` 同口径），嵌套结构 / 非字符串值不迁移；凭据写回**不可回滚**——
  DSH 不回读凭据值，属既有的技术限制。

### 📄 文档与契约同步

- `src/client/sync/sync-locales.ts`：入口描述与「导出密钥」hint 从「密钥永不参与同步」改为
  「**默认**不参与同步；勾选『导出密钥』并加密后可随加密快照迁移」——消除文案与实现不符。
- `README.md` / `README.zh-CN.md`：功能表与同步章节同步修订，写明「密文随快照上行、
  远端只见密文、凭据写回需用户确认」。
- `AGENTS.md`：安全不变量新增「同步『导出密钥』= 独立密文凭据载荷」一条（含两条不放宽的红线）。
- `docs/spec/known-gaps.md`：新增 **G-17**（含修复位置、不变量、验证方式与有损点）。

### 测试

- 新增 `src/sync/sync-credentials.test.ts`（7 例端到端，含负例）：push 密文载荷 + 明文绝不入载荷 /
  只加密不导密钥不带载荷 / 无凭据文件明确告警 / pull+preview 生成迁移项且报告不含凭据值 /
  applyItems 带 Map 写回、不带则跳过 / 未加密快照携带凭据载荷被拒 / 散文件布局拒绝。
- `src/client/sync/sync-push-preview.test.ts`：新增「含凭据推送 → 显式提示」用例。
- 全量套件 **1962** 项通过；`typecheck` / `build` / build 后 `bundle-selfcontained` 护栏全绿。

### 🎯 亮点 / Highlights (zh)

- 🔑 **「导出密钥」终于真的导出密钥**：勾选后 `.credentials.yaml` 会以 scrypt + AES-256-GCM 密文**随加密快照一起走**——换机后凭据能真正落地，而不再是「看起来勾了、其实什么都没带」。修复前该选项的唯一效果是**降低**载荷脱敏强度，用户却以为密钥已经迁移
- 🧭 **凭据迁移走人工确认，不静默写入**：拉取侧为每个 ref 生成一条「凭据迁移」项，你确认采纳才写入本机凭据；凭据值全程只在内存中流转，密码不落盘、不落日志、不进响应体
- 🛡️ **红线一条没松**：仍强制「导出密钥必须加密」，凭据载荷**只**存在于加密快照，未加密快照携带凭据载荷一律拒绝；自动同步恒不带凭据

### Highlights (en)

- 🔑 **"Export secrets" now actually exports secrets**: with it checked, `.credentials.yaml` travels as scrypt + AES-256-GCM ciphertext **inside the encrypted snapshot** — credentials genuinely land on the other machine instead of "looks checked, carries nothing". Before the fix the option's only real effect was to **weaken** payload redaction while users believed their secrets had migrated
- 🧭 **Credential migration is confirmed, never silent**: the receiving side turns each ref into a "credential migration" item that is written to the local credential store only after you accept it; values stay in memory — the password is never persisted, logged, or returned to the browser
- 🛡️ **No guardrail was relaxed**: "export secrets ⇒ encryption" still holds, the credentials payload exists **only** in encrypted snapshots, and an unencrypted snapshot carrying one is rejected outright; auto sync never carries credentials

## [0.1.60] - 2026-09-18

> 本版包含**两块互不重叠**的工作：
>
> 1. **issue 修复**（第一小节）——仓库中 8 条 open issue（#27–#37）的逐条修复，是本版的发布主题；
> 2. **Phase 1 灾备基线**（第二小节）——由竞品源码审计驱动的能力补齐，**代码随本版发布但默认整体关闭**
>    （两个开关均为 `false`，路由返回 503），不改变本版对外可见的行为。
>
> 本版**没有**修复的、以及只做到一半的，都在 `docs/spec/known-gaps.md` 里如实登记（G-15 明确标为「部分修复」）。

### 🐞 issue 修复（#27 / #28 / #29 / #30 / #31 / #35 / #36 / #37）

- **#37 复检发现的越界读取（本轮自查修复）**：跟随链接时，**文件**符号链接（`skills/link.md`
  → home 外文件）此前只对「目录链接」做了 home 边界检查，内容会被读进备份——CLI 既有回归
  `T2-P3` 当场抓到。现在目录链接与文件链接共用同一 realpath 判据：目标越出 `$DSH_HOME`
  一律跳过并记 `outside-home`（内容绝不读入）。同时把「目录读取失败」也纳入告警
  （此前 ACL/竞态导致的目录读失败被静默吞掉，症状与 #37 同类）。
- **#37 CLI 离线备份路径（`dsh-config-manager backup`）同样静默跳过链接**：issue 点名的
  两条路径里，Web UI 已修而 CLI 未修（`core/backup-plan.ts` 自带的遍历写死「绝不跟随链接」
  且零告警）。现在两条路径共用 `utils/recursive-walk.ts`，CLI 也会跟随 home 内链接并在
  报告 warnings 里写明「跟随了 N 个」「哪些链接/目录没进来及原因」。
- **#35 复检发现的顺序与越权缺陷（本轮自查修复）**：patch 文件项原本排在
  `plugins:pnpm-workspace` **之后**，而配置项的 applyItem 又会替它把 patch 文件写掉——
  ① 会留下「声明在、文件未到」的窗口（中途中断后目标机 pnpm 从此拒绝一切 add）；
  ② 绕过了用户在 patch 文件冲突项上的 `keepCurrent` 选择（正是 issue #35 要消除的静默覆盖）。
  现在 patch 文件项**先于**配置项执行，配置项只按**磁盘真实状态**决定是否剔除声明，不再越权写文件。
- **#35 附带（工具链变更可见可取消）**：`plugins:pnpm-workspace` 在本次同步中**移除了**
  patchedDependencies 声明时（带 detail），进入一键同步的确认列表（默认仍采用，但用户可取消）；
  普通内容变更不进列表，不制造噪音。
- **#31 收口**：autosync 的 `acquire` 抛错分支（锁目录 IO/权限故障）此前同样不写历史——
  现补写，使「自动同步不再更新」这一症状不再有任何静默出口。
- **#36 残留锁在 Windows 上无法回收**（`src/utils/env-lock.ts`）：Windows 拿不到 OS
  process identity，PID 又会被复用，于是「心跳过期 + pid 存活」永远停在 `UNKNOWN_STATE`，
  连官方 `recover-stale-lock` 都拒绝，用户只能手工删锁文件。现在引入**心跳长过期**判据
  （阈值 = `max(30 × staleAfterMs, 30 分钟)`，可注入）：越过阈值即判为残留锁，
  **显式**回收可成功。acquire 侧依旧绝不自动摘锁——放宽的只是「显式回收」这一条人工路径，
  且 `inspectLockState` 与回收二次验证 `reProveStale` 使用**同一**判据（否则首次判定可回收、
  二次验证又判非 stale → quarantine，等于没修）。
- **#37 skills 等文件类分区静默跳过 junction / 符号链接**（`src/utils/recursive-walk.ts`、
  `src/adapters/link-report.ts`）：`readdir` 对目录链接返回 `isSymbolicLink() === true`，
  旧实现只处理 `isDirectory()/isFile()`，链接目录连同其**全部真实内容**被静默排除，备份照样
  报成功（实测 8 个链接目录约 12 MB 内容丢失）。现在**跟随**目录链接收集内容，用 realpath
  去重防环（自引用/重复链接/深度上限），并把「跟随了 N 个链接（导入按普通目录还原，链接结构
  不会重建）」「跳过了 N 个链接且**其内容未进备份**（原因 + 路径）」写进备份报告——
  缺了后半句，用户依然无从察觉缺失。越出 `$DSH_HOME` 的目标仍不进备份（既有边界不变），但会留痕。
- **#35 只搬 `pnpm-workspace.yaml` 的 `patchedDependencies` 声明、不搬 patch 文件**
  （`src/adapters/pnpm-workspace.ts`、`src/adapters/plugins.ts`）：目标机拿到「声明在、
  `patches/*.patch` 不在」的组合后，pnpm 会拒绝**一切** `add`（含与补丁无关的插件），
  实测一次「一键同步 → 确认导入」13/13 插件安装全灭、而同步仍报成功。现在：
  ① 导出时把 `patches/**` 作为 `plugins.patchFiles` 随分区携带（源机缺文件 → 显式告警）；
  ② 导入时先落 patch 文件，再写入**剔除目标机无法满足的声明**后的配置（按行改写，保留注释与
  CRLF，不整文件重写；单行 flow 形态不猜着改，改为告警）；③ 剔除在计划里以 **Warning 项**
  显式可见（一键同步的确认列表现在也渲染 Warning，不再静默自动采用）；
  ④ 安装失败分类新增 `patch-file-missing`，给出可操作修复路径，而不是 13 条「插件装不上」；
  ⑤ 供应链：`patchFiles` 非空在**发布侧与导入侧**双端拒收（与 `localTarballs` 同级），
  `patchFiles[].relativePath` 进结构校验（拒绝绝对路径 / 上跳路径）；
  ⑥ 每个 patch 文件都是**计划项**（Create/Skip/Conflict）并进入**导入前快照**——否则导入覆盖了
  目标机原有 patch 文件后再回滚，原文件会永久丢失（新增 ref 前缀 `patchFile:` 与 patch **行** id
  区分开，`resolveFileTarget`/`captureTarget` 同步支持）。
- **#35 附带（可观测性）**：插件安装失败返回 `{ok:false, warning:true}`（§34.17 非致命语义），
  而 journal 把「非 ok / 非 failed」一律记成 `skipped` 且不落 message → 事后审计（人 / CLI / agent
  读 `transactions` 或 `migration-history`）会得出「用户跳过了这些插件、同步成功」的错误结论。
  现在 `warning` → `attention`（不可证明已应用），`skipped` 只留给真正的跳过，并持久化
  `message`（`src/core/analyzer.ts`、`src/core/journal.ts`）。
- **#28 「装了插件但备份没识别到」的剩余形态**（`src/core/plugin-cli.ts`）：已装清单此前只遍历
  `package.json` 的 `dependencies`，仅通过 `dsh.profile.bundles` 声明的层**完全不可见**——
  而 DSH 启动时确实会挂载它们（`reconcileBundles` 对这类条目是保留的）。现在 bundles 中
  非依赖、非 in-box 的条目也进入清单（版本取 `node_modules` 落盘版本）。
- **#27 / #29 / #30 / #31**：核对并保留已落地的修复（残锁分类文案与 `--help` / README 可见性、
  未配置 token 视为「未登录」而非 500、插件私有出站代理、定时备份与自动同步的锁跳过文案与
  历史、以及 423 文案所指向的「事故恢复 → 回收残留锁」GUI 入口），并补上 #31 遗漏的两处：
  自动同步被挡时**补写 sync-history**（此前连历史都不写，用户只能看到「自动同步不再更新」）、
  客户端 `describeSkipReason` 对 `mutation-locked` 给出可读中文。

### 📄 文档与契约同步

- `docs/spec/bundle-format-v1.md`：登记 `plugins.patchFiles` 字段、市场双端拒收、以及
  **实现者注意**「`pnpmWorkspace` 与 `patchFiles` 必须同进同出」。
- `docs/spec/known-gaps.md`：新增 **G-14**（同步只搬声明不搬 patch 文件）并标记已修复。
- `README.md`：`recover-stale-lock` 症状表补「PID 被复用」一行；插件清单来源补
  `dsh.profile.bundles` 说明。

### Phase 1：灾备基线（P0）—— 代码随本版发布，**功能默认关闭**

> 本节补齐与同类 DSH 撤销/回退插件的**能力基线差距**：自动快照、撤销/重做、
> 启动救援模式、崩溃归因。全部为新增能力，不改动既有分区模型与导入/导出契约。
> 尚无对应 issue（由竞品源码审计驱动）。
>
> **阅读提示**：下面这些能力在本版中**用户不可达**（开关为 false）。列出它们是为了让
> 发布内容可被完整审计，而不是宣称它们已可用。

### ⚠️ 默认关闭（本版不对用户开放）

- **灾备子系统整体下线**：`LIFECYCLE_ENABLED = false`（`src/index.ts`）关闭
  自动快照监听、`boot-state` 写入与 `/lifecycle` / `/crash` / `/rescue` 三条路由
  （一律 `503 feature-disabled`）；客户端导航入口同步关闭
  （`SHOW_LIFECYCLE_NAV = false`）。**两个开关必须同开同关**，否则会出现
  「入口可见但功能 503」的错位。
- **为什么下线**：自动快照的采集覆盖**全部 adapter**，其中 `sessions` 分区（历史会话）
  在本机实测 340 MB，远超快照 64 MiB 上限，必然持续失败并刷
  `[lifecycle] 自动快照失败: 配置快照超出上限（479313046 > 67108864 字节）` 告警。
  在该缺陷修好前，撤销/重做/救援也没有可信的快照基线可用，故整体下线而非只停监听。
- 引擎代码与测试**全部保留**（core 模块、客户端组件、路由实现均未删除），修好缺陷后
  把两个开关改回 `true` 即可恢复。已有守卫测试锁定开关确实挂在启动路径上
  （`src/core/phase1-wiring.test.ts` 的「灾备总开关」三条），防止只改注释不改行为。

### 新增

- **自动快照（P0-1）**：监听 DSH 配置目录与用户插件源码目录，防抖合并文件事件后
  自动落一份配置状态快照。含**两层回声抑制**——写操作窗口内直接丢弃事件，窗口外按
  内容指纹识别「恢复动作自写文件」的延迟投递事件。缺了这层，恢复动作会立刻产生一个
  等于刚写回内容的快照，把重做通道堵死。
- **撤销 / 重做（P0-2）**：撤销 = 回退到与当前状态**内容不同**的最新快照（自动快照在
  变更之后采集，所以「最新快照」通常等于当前状态，必须跳过）；撤销前先落 `pre-restore`
  快照使重做可逆；撤销后若又发生真实变更，重做**被拒**而非覆盖用户新改动。全部相同时
  明确报告「没有可撤销的变化」，不做空操作。
- **启动救援模式（P0-3）**：DSH 因插件/bundle 起不来时，备份 `cordis.patch.yml`（home 与
  profile 两层）与 `package.json`，改写为只挂载本插件自身的最小 patch，并把
  `dsh.profile.bundles` 收窄为 **DSH 核心（`@deepseek-ai/*`）+ 本插件**——其余用户插件本次
  启动不挂载（只中和 patch 层救不了「bundle 能解析但插件代码把 DSH 搞挂」这类）；退出时逐
  字节完整还原。含家目录指纹——换机/重建 home 后残留状态自动降级不激活。**救援路由刻意不
  进入 mutation gate**：否则会被它要解决的那个状态挡住，形成死锁。
- **崩溃归因（P0-5）**：`boot-state.json` 记录每次启动结果，上次未正常结束时按日志尾部
  签名分类（`session-corrupt` / `bundle-check` / `patch-tree` / `unknown`）并给出建议动作与
  「最后正常快照」id。归因在启动时一次性持久化——日志会被滚动覆盖，错过就没了。
- 三条新路由：`GET /api/dsh-config-manager/lifecycle/status`、`POST .../lifecycle/{snapshot,undo,redo,remove}`、
  `GET /api/dsh-config-manager/crash`、`GET|POST /api/dsh-config-manager/rescue`。

### 修复（自审 + 独立审计发现的缺陷）

- **退出救援对路径写法敏感（用户实测卡死）**：家目录指纹原先直接哈希 `homeDir` 原始字符串，
  同一目录换个写法（`C:/…` vs `C:\…`、尾分隔符、`.`/`..`）就判 stale 并**拒绝还原、一个文件
  都不动**。从插件 UI 进出时两次都原样传 `host.homeDir` 所以看不出来，从 CLI / 脚本手动进出
  必踩。现在指纹输入经 `normalizeHomeDir` 归一化（resolve + win32 折叠大小写），并兼容历史
  （归一化前）指纹，使**已处于救援态**的用户升级后仍能正常退出。
- **救援没有真正禁用其它插件**：原先只中和 patch 层 + 剪掉「不可解析」的 bundle，bundle 只要
  能解析就照旧挂载，治不了「插件代码自己把 DSH 搞挂」。现在进入救援会把 `dsh.profile.bundles`
  收窄为 DSH 核心 + 本插件；保留了 `@deepseek-ai/dsh-base` / `dsh-web-app`，否则 DSH 自身
  都起不来。UI 文案与代码注释同步改为如实描述。
- **自动快照会丢失中间状态**：watcher 在回调前已把事件批摘除，而 flush 进行中到来的批次被
  直接丢弃且**不再重排**——实测连写 v2、v3 只落 1 份快照，撤销于是无从回到 v2。现在改为排队
  补拍。
- **恢复通道的回声抑制只覆盖撤销/重做**：导入、备份恢复、Profile 切换、同步应用同样会写配置
  文件，却不在抑制窗口内，恢复完会立刻多出一份「等于刚恢复内容」的快照，把重做通道永久堵死。
  现在按「采集状态是否等于最新快照 / 刚回放的目标状态」兜底，覆盖全部通道。
- **撤销可能「假成功」**：某个分区采集失败时状态会少一个分区，与内容其实相同的快照判为
  「不同」→ 选中它 → 回放写不回任何东西却返回 `ok:true`，且 `canUndo` 永远为真。现在采集
  不完整即拒绝撤销（`capture-incomplete`）并让 `canUndo=false`。
- **回放失败仍消费 pre-restore**：重做通道就此消失，而配置正停在半应用的中间态。现在仅回放
  成功才消费。
- **`pre-restore` 记录的可能不是「撤销前状态」**：原先挑目标与落 pre-restore 是两次独立采集，
  之间的用户改动会溜进去，重做时把用户没见过的内容写回去。现在复用同一次采集。
- **一条损坏快照能让整个灾备面板 500**：`meta.state` 未做形状校验，`statesEqual` 会抛
  `TypeError`。现在读取侧丢弃形状不对的 meta，比较侧改为全函数（缺字段不抛）。
- 救援卡片把「自动快照未开启」当成「救援未开启」显示；启动后新出现的 `skills` /
  `.agent-presets` 目录此前在整个进程生命周期内都不会被监听（与注释承诺不符），现已自愈纳入。

### 说明

- 配置状态快照存放于 `<dataDir>/config-snapshots`，与导入前快照 `<dataDir>/snapshots`
  **分目录**：后者由导入计划驱动（只登记本次将写入的目标），无法回答「配置整体变没变」。
  两者保留策略与回放方式都不同，混用会产生错误语义。
- 快照回放复用 adapter 管线（`validate → analyzeImport → applyItem`），与导入/Profile 切换
  同一条写入路径，因此不引入第二套写入逻辑。
- 监听器与定时器全部依赖注入，自动快照时序在测试中由假定时器驱动——不 sleep、不受机器负载
  影响。

### 测试

- 新增 6 个 core 模块与 7 个测试文件；全量套件 1910+ 项通过。
- 含接线守卫（`src/core/phase1-wiring.test.ts`）：断言路由/闸门/dispose 确实在盘上，
  防止「注释承诺 > 实际防线」；守卫自身已按 LF 与 CRLF 双形态验证。
- 上述缺陷各有对应回归测试（含确定性故障注入：`exportGate` 钉死 flush 竞态、
  `failExport` / `failApply` 注入采集与回放失败）。

## [v0.1.59] - 2026-09-13

> 本版把两个**尚未发布**的版本合并为一次发布，因此只占一个版本号。它包含前后两轮工作：前半是**自驱的能力补齐轮次**，方向来自对同类工具（restic / kopia / Borg / rclone / Duplicati / Syncthing / chezmoi / yadm / mackup / VS Code / JetBrains）的能力对照与差距分析，落点选在「会真正丢东西」与「可靠性无法自证」两类问题上；后半是**格式规格化 + 全量缺陷修复**轮次，方向是把 bundle 格式从「实现细节」变成**可被第三方独立实现的对外契约**，并在此过程中把审计挖出的缺陷**真正修掉**（而非仅登记）。两轮均不针对任何新提交的 issue。

### 🎯 亮点 / Highlights (zh)

- 🧩 **本地开发中的插件不再随换机丢失（能力补齐轮次最重要）**：以 `link:` / `file:` 安装的插件，其依赖 spec 指向的是**本机绝对路径**（例如 `link:D:/Projects/my-plugin`）。导出备份时会原样记下这条路径，而目标机器上它根本不存在——导入时该插件必然安装失败，且**失败是静默的**（备份看起来完好）。现在导出阶段会对这类插件执行 `npm pack`，把打出的 tarball 一并放进备份；导入阶段先解包到 `$DSH_HOME/dsh-config-manager/local-plugins/`，再把 spec 重写为 `file:<绝对路径>` 交给官方安装通道。单个插件打包失败**不会中断导出**（记 warning 跳过，其余继续），超过 100 MB 的 tarball 会被跳过并告警。**密钥排除规则不受影响**——进入备份的是插件代码，不是凭据
- 🔍 **CLI 补上 `verify`：回答「三个月前那个备份现在还能不能用」**（此前无任何入口）。它把备份 ZIP 从磁盘重读一遍、**一个字节都不写**，给出五种互斥裁决：`OK` / `MISSING` / `CORRUPT` / `UNSUPPORTED` / `VERIFY_ERROR`。逐条目重算 SHA-256 与 `integrity/checksums.json` 比对，不符时**点名具体条目**（而不是只给个总数）；解压全程走既有强化解析器（Zip Slip / 压缩炸弹 / 符号链接 / 重复条目名一律拒绝）。**校验失败绝不降级成"大概没问题"**——`VERIFY_ERROR` 只用于自检自身失败（磁盘 IO 等），明确区别于「备份确实坏了」。退出码语义明确（全 OK → 0，任一非 OK → 1），并支持 `--json` 供 CI 与定时任务断言
- 💾 **CLI 补上 `backup`：DSH 起不来时也能备份**。此前的 CLI 是「能恢复但不能备份」——GUI 与 Agent 工具都能备份，唯独救急通道缺这一半。现在可离线把 `$DSH_HOME` 下**离线可直读**的分区打成与 GUI 同结构的 ZIP（manifest + checksums + 分区目录），并立即自检。**刻意不伪造结构化分区**：`settings` 等必须经 DSH 服务层权威脱敏、离线拿不到，这类分区**不进归档并在输出里列为"离线不可收集"**——宁可如实告知，也不产出一个「声称含设置、实际为空」的假备份（那会让恢复者误以为配置已经保住）
- 🗄️ **保留策略可配置，支持 GFS 分层**：快照与定时备份的保留策略此前是**三处硬编码常量**（快照 10 / 定时备份 10），用户完全不可调；总览页的分母还写死了字符串 `'10'`，改常量会导致 UI 与实际行为不一致。现在策略可配——「最近 N 份 + 每月留 1 份 + 每年留 1 份」（参考 restic `forget` 的分层思路，配置备份这类「体积小、变化频繁」的场景比纯 FIFO 更合用）。**默认值与旧行为逐字节等价**（`keepLast: 10` 且分层关闭时直接走原函数），既存快照的清理结果不会发生任何变化
- 🛡️ **配置市场两端拒绝内嵌插件代码**：本轮给 `plugins` 分区新增的本地插件 tarball 字段（`localTarballs`），在**发布端**（`prepareMarketItem`）与**导入端**（市场条目校验）**同时硬拒绝**。原因：tarball 是不可经公开仓库审阅的不透明二进制，安装时可能执行 `postinstall`——若允许它经市场分发，等于给「分享配置」开了一条携带任意代码、绕过既有 BANNED 分区防线的通道。本地插件迁移只应发生在**自己的备份**里。该字段也因此**不会**成为新的供应链入口

- 🚦 **CI 有了 PR 门禁**：此前 `.github/workflows/` 只有发布流水线（仅 `tag v*` 触发），dependabot 与外部贡献的 PR **全绿与否无人校验**即可合并。现在新增 `ci.yml`：`pull_request` → `main` 与 `push` → `main` 跑完整的 typecheck → test（全量 1600+ 项）→ build → pack，**零发布副作用**（不含 publish、不申请 OIDC 凭据、权限仅 `contents: read`），并带并发取消（同分支新提交自动取消旧运行）与超时兜底

- 📜 **bundle 格式 v1 有了对外规格**（`docs/spec/bundle-format-v1.md`，1312 行）：逐条 `file:line` 取证 + 显式「未验证」清单，配 manifest 的 JSON Schema（`bundle-manifest.schema.json`）与可执行一致性语料（`tests/conformance/`）。规格的核心章节是**向前兼容规则**——导入端遇到「未知分区」「未知顶层字段」「已知分区内的未知字段」时分别保留还是忽略，逐条实测写明。**同时诚实登记了尚存的空白**：各 adapter 的冲突判定规则、`PlanItem.id` 命名约定、对外返回类型契约仍未规格化，第三方据此仍**无法**完整实现兼容 importer
- ⛓️ **迁移链从「死代码」变成真实接入（缺陷修复轮次最重要）**：`migrateToCurrent` 此前**全库零 import**——有定义、有注册、有单测，却**从未被导入路径调用**。叠加 `MIN_SUPPORTED = CURRENT = 1`，整条迁移链**一次都没真正执行过**。这意味着发布 schema v2 那天，旧备份会被判定「可迁移」却**不迁移**，用户拿到静默的错误数据。现在导入路径在 `needsMigration` 为真时真实调用迁移链、用迁移结果替换 manifest，并重新校验结果合法性
- 🔍 **「不认识」与「文件缺失」不再混为一谈**：此前未知分区被**静默丢弃**，而唯一的相关告警还把原因说反了——报「备份声明了但**缺少**的分区: X」，**而文件其实就在 ZIP 里**。用户无法判断该升级插件还是备份坏了。现在未知分区走独立的 `unsupportedSections` 通道与专属告警文案；分区数据版本高于本版本时**跳过该分区并告警**，而不是让**整个 bundle** 无法导入（数据损坏类的非法版本号仍硬失败）
- 🧾 **完整性校验补上反向检查**：此前 checksums 只保证「表内条目未被篡改」，不保证「ZIP 内没有多余条目」，且**剥掉校验表即可无提示通过**。现在未登记条目会明确告警，校验表缺失或为空时也会显式告知「全部条目未被校验」——**不再有静默通过路径**
- 🔐 **加密备份不做任何密码强度校验（刻意的产品决策）**：加密备份的密码策略**完全由用户自己掌握**，插件不施加任何强度约束——`1`、`12345678`、`password` 一律可用。**唯一约束是密码非空**（空字符串会被拒），加密入口除此之外不再做任何判定。这项决策同时**删除**了此前那个强度校验函数：它在上一版（`v0.1.58`）中虽已实现且有单测，却在宿主入口**从未被调用**——一个「看起来在守、实际不跑」的死代码。本版选择**直接移除**而不是把它接通，因为留着一个永不生效的闸门比没有闸门更危险：它会让维护者和审计者误以为防线存在。**解密方向同样不校验**（且现在整个校验面都不存在）——否则历史弱密码备份会**永久打不开**
- 🕵️ **文件类分区纳入凭据扫描**：`skills` / `agentPresets` / `agentInstructions` / `pluginFiles` / `sessions` / `self` 的内容此前**完全不进扫描器**，也不计入 `redactedHits`——「默认不含秘密」这条不变量对它们**不成立**。现在导出时做文本级扫描并告警（**只报告、绝不改写**——那是用户的真实文件），且三条导出路径（HTTP 路由 / `config_backup` / 定时自动备份）注入**同一个** scanner 实例，避免档位漂移
- 📦 **引擎可被 headless 环境零成本消费**：`@radix-ui/*` 与 `lucide-react` 已被内联进 `lib/client.js`，却仍挂在 runtime `dependencies`，迫使只想复用引擎的消费者安装整套 React UI 栈。现在它们归入 `devDependencies`，且全部 16 个 peer 标记 `peerDependenciesMeta.optional`（它们由 DSH 宿主提供）。**默认安装从 74 个包 / 32.25 MB 降到 3 个包 / 8.84 MB**；同时 `files` 排除 140 个 `.map`，发布包从 2.48 MB 降到 1.88 MB。`./schema` 导出位此前指向纯类型产物（运行时 **0 导出**），现在是真实的运行时入口

### Highlights (en)

> This release merges two **as-yet-unpublished** versions into a single release, so it occupies only one version number. It spans two rounds of work. The first is a self-driven **capability-gap round**, scoped by comparing against peer tools (restic / kopia / Borg / rclone / Duplicati / Syncthing / chezmoi / yadm / mackup / VS Code / JetBrains) and targeting two classes of problem: things that **actually lose data**, and reliability that **cannot be self-proven**. The second is a **format-specification and defect-remediation round** that turns the bundle format from an implementation detail into a contract **a third party can implement independently**, and **actually fixes** — rather than merely logs — the defects the audit surfaced. Neither round addresses a newly filed issue.

- 🧩 **Locally developed plugins no longer vanish when you change machines (the capability round's headline fix)**: plugins installed via `link:` / `file:` carry a dependency spec that points at a **machine-local absolute path** (e.g. `link:D:/Projects/my-plugin`). The backup used to record that path verbatim, but it does not exist on the target machine, so the plugin inevitably failed to install — **and failed silently** (the backup looked perfectly fine). Export now runs `npm pack` for such plugins and bundles the resulting tarball; import unpacks it under `$DSH_HOME/dsh-config-manager/local-plugins/` and rewrites the spec to `file:<absolute path>` for the official install path. A single plugin failing to pack **never aborts the export** (recorded as a warning, the rest continue), and tarballs above 100 MB are skipped with a warning. **Secret-exclusion rules are unaffected** — what enters the backup is plugin code, not credentials
- 🔍 **New CLI `verify`: "is that backup from three months ago still usable?"** There was previously no way to ask. It re-reads the backup ZIP from disk and **writes not a single byte**, returning five mutually exclusive verdicts: `OK` / `MISSING` / `CORRUPT` / `UNSUPPORTED` / `VERIFY_ERROR`. It recomputes SHA-256 per entry against `integrity/checksums.json` and **names the offending entries** rather than reporting a bare count; extraction goes through the existing hardened parser (Zip Slip / zip bombs / symlinks / duplicate names all rejected). **A failed check is never downgraded to "probably fine"** — `VERIFY_ERROR` is reserved for failures of the check itself (disk I/O), which is explicitly distinct from "the backup is genuinely broken". Exit codes are unambiguous (all OK → 0, any non-OK → 1) and `--json` is available for CI and scheduled assertions
- 💾 **New CLI `backup`: back up even when DSH cannot start.** The CLI could previously restore but not back up — the GUI and the agent tools could both back up, yet the emergency path was missing exactly that half. It now builds, fully offline, a ZIP with the same structure the GUI produces (manifest + checksums + section directories) from the parts of `$DSH_HOME` that are **directly readable offline**, then self-verifies it. It **deliberately does not fabricate structured sections**: `settings` and friends must be authoritatively redacted through the DSH service layer and are unobtainable offline, so those sections **stay out of the archive and are reported as "not collectable offline"** — honest disclosure rather than a bogus backup that claims to contain your settings while being empty (which would leave a restorer believing the configuration was saved)
- 🗄️ **Configurable retention with GFS tiers**: snapshot and scheduled-backup retention used to be **three hard-coded constants** (10 snapshots, 10 scheduled backups) that users could not change at all, and the overview page hard-coded the string `'10'` as its denominator, so changing a constant would silently desync the UI from real behaviour. Retention is now configurable — "the last N + one per month + one per year" (modelled on restic `forget`'s tiered thinking; a better fit for config backups, which are small and change often, than pure FIFO). **Defaults are byte-for-byte equivalent to the old behaviour** (`keepLast: 10` with tiers disabled calls the original function directly), so pruning results for existing snapshots do not change at all
- 🛡️ **The marketplace rejects embedded plugin code at both ends**: the local-plugin tarball field (`localTarballs`) added to the `plugins` section this round is **hard-rejected on both the publish side** (`prepareMarketItem`) **and the install side** (market item validation). The reason: a tarball is an opaque binary that cannot be reviewed through a public repository and may run `postinstall` on install — allowing it through the marketplace would open a channel for shipping arbitrary code via "shared config", bypassing the existing BANNED-section defenses. Migrating locally developed plugins belongs in **your own backup**, not in a public marketplace item. The field therefore does **not** become a new supply-chain entry point

- 🚦 **CI now has a PR gate**: `.github/workflows/` previously held only the release pipeline (triggered solely by `tag v*`), so dependabot and external-contribution PRs **could be merged with nobody checking whether they passed**. The new `ci.yml` runs the full typecheck → test (1600+ tests) → build → pack on `pull_request` → `main` and `push` → `main`, with **zero release side effects** (no publish step, no OIDC credentials requested, `permissions: contents: read` only), plus concurrency cancellation (a newer push to the same branch cancels the stale run) and a timeout guard

- 📜 **Bundle Format v1 now has a public specification** (`docs/spec/bundle-format-v1.md`, 1312 lines): per-claim `file:line` evidence plus an explicit "unverified" list, alongside a JSON Schema for the manifest and an executable conformance corpus (`tests/conformance/`). Its central chapter is **forward-compatibility**: whether an importer preserves or ignores an unknown section, an unknown top-level field, and an unknown field inside a known section — each determined by measurement, not assumption. It **also honestly records what is still missing**: per-adapter conflict rules, the `PlanItem.id` convention, and the return-type contracts are not yet specified, so a third party still **cannot** fully implement a compatible importer
- ⛓️ **The migration chain went from dead code to genuinely wired in (the defect-remediation round's most important reliability fix)**: `migrateToCurrent` had **zero importers anywhere** — defined, registered, unit-tested, and **never called by the import path**. Combined with `MIN_SUPPORTED = CURRENT = 1`, the entire chain had **never once executed for real**. The consequence: on the day schema v2 ships, an old backup would be judged "migratable" and then **not migrated**, handing the user silently wrong data. The import path now genuinely invokes the chain when `needsMigration` holds, replaces the manifest with the migrated result, and re-validates it
- 🔍 **"I don't recognise this" is no longer conflated with "the file is missing"**: unknown sections used to be **silently dropped**, and the only related warning stated the cause backwards — "sections declared by the backup but **missing**: X" — **while the file was in fact inside the ZIP**. Users could not tell whether to upgrade the plugin or distrust the backup. Unknown sections now travel a dedicated `unsupportedSections` channel with their own message; a section whose data version is newer than this build is **skipped with a warning** instead of making the **whole bundle** unimportable (genuinely invalid version numbers still fail hard)
- 🧾 **Integrity checking gained its reverse direction**: checksums used to guarantee only that "entries in the table were not tampered with", never that "the ZIP contains nothing extra" — and **removing the checksum table made everything pass silently**. Unregistered entries now warn, and a missing or empty table explicitly reports that **no entry was verified**. There is **no longer a silent-pass path**
- 🔐 **Encrypted backups apply no password-strength validation at all (a deliberate product decision)**: the password policy for an encrypted backup belongs **entirely to the user** — the plugin imposes no strength requirement, so `1`, `12345678` and `password` are all accepted. **The only constraint is that the password is non-empty** (an empty string is rejected); beyond that the encryption entry point makes no judgement. This decision also **deleted** the strength-checking function: it existed in the previous release (`v0.1.58`) with unit tests, yet had **zero call sites** in the host entry — dead code that looked like a guard but never ran. This release **removes** it outright instead of wiring it up, because a gate that never fires is more dangerous than no gate: it leads maintainers and auditors to believe a defence exists. **Decryption is likewise never validated** (and no validation surface exists at all now) — doing so would make **historical weak-password backups permanently unopenable**
- 🕵️ **File-type sections are now scanned for credentials**: the contents of `skills` / `agentPresets` / `agentInstructions` / `pluginFiles` / `sessions` / `self` previously **never entered the scanner** and were excluded from `redactedHits` — so "no secrets by default" **did not hold** for them. Export now scans their text and warns (**report only, never rewrite** — these are the user's real files), and all three export paths (HTTP route / `config_backup` / scheduled auto-backup) inject **the same** scanner instance so their strictness cannot drift apart
- 📦 **The engine is now consumable from a headless environment at zero cost**: `@radix-ui/*` and `lucide-react` are already inlined into `lib/client.js` yet still sat in runtime `dependencies`, forcing anyone who wanted only the engine to install a whole React UI stack. They now live in `devDependencies`, and all 16 peers are marked `peerDependenciesMeta.optional` (they are supplied by the DSH host). **A default install drops from 74 packages / 32.25 MB to 3 packages / 8.84 MB**, while `files` now excludes 140 `.map` files, shrinking the published tarball from 2.48 MB to 1.88 MB. The `./schema` export used to point at a types-only artifact (**0 runtime exports**); it is now a real runtime entry point

## [v0.1.58] - 2026-09-12

> 本版为自驱的 UI 打磨与缺陷修复轮次，**不针对任何新提交的 issue**（#27-#30 的修复随 v0.1.57 发布）。

### 🎯 亮点 / Highlights (zh)

- 🧭 **历史页「分类筛选」首次真正生效**：此前后端查询契约（`filterToQuery`）已实现、单测全绿，但历史面板从未把筛选条件传给后端（`list()` 不带参），于是「分类 / 结果」下拉**可点却纹丝不动**——纯函数已写、组件从未接线的空接线缺陷。现改为前端收敛（`filterByKindResult`）：下拉只列出**当前数据里真实出现过**的分类与结果（全部 14 类中多数在本机永远不会出现，列出来只会让人选中"永远为空"的选项），并强制保留当前选中项，避免「选中了却在下拉里找不到」；统计徽章与分组随之反映筛选结果
- 📊 **同步历史改用设计系统数据表 + 顶部统计摘要**：该表此前用字符串 class `sync-history-table`（全仓唯一字面量，且**无任何 CSS 规则**，等同于裸表格）。现改用 `.dataTable/.tableFixed/.tableCompact`（限高内滚 + 固定列宽），并在表头新增统计摘要徽章行（总数 / 快照 / 自动同步 / 失败 / 跳过，**失败与跳过仅在存在时出现**并给语义色）；快照 UUID 中段省略、保留头尾区分信息（悬停仍给全文），时间列等宽 11px 单行显示、悬停给出**含秒**的完整本地时间；自动同步的跳过原因独立成第二行小字，状态徽章带语义色
- 🧹 **「建议依据」去重**：迁移前咨询卡的建议依据是各维度问题文案的直接拼接，同一句可能被重复 push 多次（如「存在需注意的迁移项」按迁移项逐条 push）。现按**原文**去重并保持首次出现顺序，重复项以「×N」标注，空串与纯空白条目丢弃（刻意不做 trim 合并、不做大小写折叠，避免把不同内容误并）
- 📄 **长配置明细不再横向溢出**：导入冲突的「配置更改明细」原用 `<pre>`（`white-space: pre` 不换行），长 JSON 会把卡片撑出左右滚动条。现拆成 `current` / `imported` 两段各自独占一行、中间以 1px 分割线区隔，长值任意位置折行
- 🪟 **导出预览改为弹窗 + 分区构成共用组件**：预览结果由行内横幅改为宽弹窗（加载 / 合计 / 分区构成 / 错误都在弹窗内呈现，点击立即打开不再等待），并与总览页共用新的 `SectionComposition` 分区构成网格，两处视觉与文案完全一致
- 📋 **备份计划卡信息分层**：改为「头部（标题 / 结果徽章 / 动作）→ 事实行（开关状态 / 备份间隔 / 上次运行）→ 说明 → 设置行」。事实行统一取**宿主权威值**，未保存的草稿不再改写它，避免把尚未生效的档位显示成已生效；关闭定时备份时隐藏间隔与时刻下拉，减少无关噪音
- 📐 **布局回归修复（含暗色主题下的突兀色块）**：`.input/.select` 移除全局 `width:100%`（市场筛选、同步快照下拉等**行内**控件曾被撑成各自独占一整行），满宽只在纵向字段内按需生效；`.shellNav` 不再铺底色（暗色下其底色比宿主设置面板底色更暗，会形成一条通栏色块）；弹窗尺寸放大以容纳长内容；新增 `.actionRowTop/.tabRow/.headRow/.authorRow` 行原语，把「行」的语义与间距集中到 CSS，不再各处内联 margin；市场筛选改为 2 列网格
- 🐛 **修复备份页选中行高亮丢失**：快照列表行原本带 `data-selected` 提供选中淡底，随本轮重构被误删，导致 listbox 选中态**只剩语义（`aria-selected`）没有视觉反馈**。已恢复

### Highlights (en)

> This release is a self-driven UI polish and defect-fix round and **does not address any newly filed issue** (the #27-#30 fixes shipped in v0.1.57).

- 🧭 **History category filtering works for the first time**: the backend query contract (`filterToQuery`) was implemented and fully unit-tested, but the history panel never passed the filter to the backend (`list()` took no arguments), so the kind / result dropdowns **could be changed without affecting the list at all** — a pure function written and tested, yet never wired up. Filtering is now applied on the client (`filterByKindResult`); the dropdowns list only the kinds and results that **actually occur in the current data** (most of the 14 kinds never occur on a given machine, and offering them only lets you pick an option that is always empty), the current selection is always kept in the list, and the summary badges and grouping follow the filtered set
- 📊 **Sync history now uses the design-system data table, with a header summary**: the table previously used the string class `sync-history-table` (the only such literal in the repo, and it had **no CSS rules at all** — effectively a bare table). It now uses `.dataTable/.tableFixed/.tableCompact` (height-capped inner scroll with fixed column widths), and gains a summary badge row in the header (total / snapshots / auto sync / failed / skipped, where **failed and skipped appear only when non-zero** and carry semantic colours); snapshot UUIDs are middle-ellipsized so the distinguishing tail survives (the full value stays in the tooltip), timestamps render as a single line of 11px monospace with the **second-precision** local time on hover, and the auto-sync skip reason moves to its own second line with a colour-coded status badge
- 🧹 **"Reasons" de-duplication**: the pre-migration consult card builds its reasons by concatenating dimension issue messages, so the same sentence could be pushed repeatedly (e.g. "there are migration items to review", pushed once per item). Reasons are now de-duplicated **literally**, keeping first-appearance order, with repeats labelled "×N" and empty or whitespace-only entries dropped (deliberately no trim-merging and no case folding, which would merge genuinely different content)
- 📄 **Long conflict details no longer overflow horizontally**: the import conflict "configuration change detail" used a `<pre>` (`white-space: pre`, no wrapping), so a long JSON blob forced a horizontal scrollbar. It is now split into `current` and `imported` lines separated by a 1px rule, wrapping anywhere
- 🪟 **Export preview is now a dialog, sharing the section-composition component**: the preview moved from an inline banner to a wide dialog (loading / totals / section breakdown / errors all render inside it, opening immediately instead of waiting), and it now shares the new `SectionComposition` grid with the overview page so both render identically
- 📋 **Backup schedule card re-layered**: header (title / result badge / actions) → fact rows (enabled state / interval / last run) → notes → settings. The fact rows always read the **host-authoritative** values, so unsaved drafts no longer rewrite them (previously an unsaved interval could appear to be in effect); interval and time dropdowns are hidden while scheduled backup is off
- 📐 **Layout regression fixes (including a dark-theme colour block)**: `.input/.select` no longer default to `width: 100%` (inline controls such as the market filters and the sync snapshot picker were each being stretched onto their own full-width row) — full width now applies only inside vertical field containers; `.shellNav` no longer paints a background (in dark themes its colour is *darker* than the host settings panel, producing a full-width slab); dialogs were enlarged for long content; new row primitives `.actionRowTop/.tabRow/.headRow/.authorRow` centralise row semantics and spacing in CSS instead of scattered inline margins; the market filters became a two-column grid
- 🐛 **Fixed the lost selected-row highlight on the backup page**: snapshot rows carried `data-selected` for their selected tint, which was dropped during this refactor, leaving the listbox selection with **semantics (`aria-selected`) but no visual feedback**. Restored

## [v0.1.57] - 2026-09-11

### 🎯 亮点 / Highlights (zh)

- 🌐 **出站请求现支持代理**（issue #30）：GitHub 登录与市场/同步请求不再受「必须经代理访问 GitHub」的网络限制。插件现在自行读取 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` 并让**自身**出站经代理（`https` 目标走 `CONNECT` 隧道 + TLS，`http` 目标走 absolute-form），覆盖 GitHub API、device flow 登录与 WebDAV 同步三条路径 —— 此前 Node 内置 fetch 默认不读代理变量，导致 device flow 报 `fetch failed`、`/me/status` 返回 500。**未配置代理时行为完全不变**；代理凭据绝不进日志；可用 `DSH_CONFIG_MANAGER_PROXY=off` 强制直连。相比 `NODE_USE_ENV_PROXY` 的进程级开关，本实现**只影响插件自身**，不会改变宿主（含模型 API）的出站行为，也不要求 Node ≥ 24.14
- 🔓 **未配置 token 不再报「登录状态读取失败」**（issue #29）：首次使用（credentials 中尚无同步 token）时「我的配置」会误报错误横幅。现在「未配置 token」与「token 失效（401）」统一视为**未登录**，正常显示「未登录 + 使用 GitHub 登录」；而网络/限流等**真实故障仍如实报错**，不会被伪装成未登录
- 🔧 **残留环境锁可识别、可恢复**（issue #27）：进程被强制结束（任务管理器 / `kill -9`）后留下的环境锁此前与「另一任务运行中」共用同一句「请稍后重试」，但残留锁**永远不会自愈**，导致上传/同步持续失败且无从下手。现在残留锁单独提示「重试或重启 DSH 均无效」并给出恢复方式；`recover-stale-lock` 命令补进 `--help` 与 README（此前是隐藏命令）；自动同步被挡时也会写出同样的可操作指引。**恢复策略不变**：仍只在持有者被确证死亡时回收，绝不自动摘活锁
- 🩺 **插件清单来源可自查**（issue #28）：在「关于」页新增「插件清单来源」诊断位，显示清单**实际读取的目录 / profile 名 / 识别到的插件数量**；当该目录读不到 `package.json` 时会明确告警。用于定位「明明装了插件、备份里却识别不到」（profile 或 `DSH_HOME` 与实际不符）
- ✨ **界面全面翻新（Visual Polish）**：统一图标（Lucide）与弹窗（Radix Dialog，含完整 focus trap / Esc / 焦点还原）、新增 Toast 通知；顶部页签条与底部状态栏改为圆角分段条；概览页指标可**精确跳转**到对应子视图，健康段在存在待处理恢复事项时直达「事故恢复」；移除常驻冗余绿灯提示。视觉仍 100% 走 DSH `--dsw-*` token，不引入第二套视觉体系

### Highlights (en)

- 🌐 **Proxy support for outbound requests** (issue #30): GitHub sign-in and market/sync requests no longer break on networks where GitHub is reachable only through a proxy. The plugin now reads `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` for **its own** egress (`https` via `CONNECT` tunnelling + TLS, `http` via absolute-form), covering the GitHub API, the device-flow login and WebDAV sync — Node's built-in `fetch` ignores proxy variables, which previously produced `fetch failed` on device flow and HTTP 500 on `/me/status`. **No behaviour change when no proxy is configured**; proxy credentials are never logged; `DSH_CONFIG_MANAGER_PROXY=off` forces direct connections. Unlike the process-wide `NODE_USE_ENV_PROXY`, this affects **only the plugin**, leaving host egress (including model API calls) untouched, and does not require Node ≥ 24.14
- 🔓 **Missing token no longer shows "failed to read sign-in status"** (issue #29): on a fresh setup (no sync token in credentials) "My Configs" wrongly rendered an error banner. "No token" and "token rejected (401)" are now treated alike as **not signed in**, showing "Not signed in + Sign in with GitHub", while genuine failures (network / rate limit) still surface as real errors instead of being disguised as a sign-out
- 🔧 **Leftover environment locks are now identifiable and recoverable** (issue #27): after a force-killed process (Task Manager / `kill -9`) the leftover lock shared the generic "please retry later" message with a genuinely busy lock — yet a leftover lock **never clears by itself**, so uploads/syncs kept failing with no way forward. It now reports that retrying or restarting won't help and points at the fix; `recover-stale-lock` is documented in `--help` and the README (it used to be a hidden command); autosync logs the same actionable hint. **Recovery policy is unchanged**: a lock is still reclaimed only when its owner is proven dead — a live lock is never taken over
- 🩺 **Self-service diagnostics for the plugin list** (issue #28): the About page now shows which directory / profile the plugin list was actually read from and how many plugins were detected, with an explicit warning when `package.json` cannot be read — pinpointing "plugins installed but missing from the backup" (a mismatched profile or `DSH_HOME`)
- ✨ **Full UI refresh (Visual Polish)**: unified icons (Lucide) and dialogs (Radix Dialog with proper focus trap / Esc / focus restore), new toast notifications; the top tab strip and bottom status bar became rounded segmented bars; overview metrics now deep-link to the matching sub-view and the health segment jumps straight to "Incident recovery" when recovery items are pending; the redundant always-on green banner was removed. Styling still uses DSH `--dsw-*` tokens exclusively — no second visual system

## [v0.1.56] - 2026-09-03

### 🎯 亮点 / Highlights (zh)

- 🔄 **WebDAV 自动跟随重定向**：同步通道现可自动跟随 301/302/303/307/308 跳转（上限 5 跳）——修复 123pan 等网盘 WebDAV 把下载 GET 302 到带时效签名 CDN 直链导致 list/push/pull 全部失败的问题（issue #25）；跨域跳转自动剥离 Authorization（Basic 凭据不会转发给 CDN 第三方域名），303 且非 GET 时按语义降级为 GET；跳转循环给出清晰报错
- ✏️ **WebDAV 配置弹窗文案修正**：服务器地址帮助文案由过时的 `snapshots/` 子目录更新为实际的 `dsh-config-manager/` 子目录，与 v0.1.55 起的远端存储路径一致

### Highlights (en)

- 🔄 **WebDAV redirect following**: the sync channel now follows 301/302/303/307/308 redirects (up to 5 hops) — fixing syncs that fail entirely on pan-drive WebDAV servers (e.g. 123pan) which redirect download GETs to time-signed CDN direct links (issue #25); cross-origin hops strip `Authorization` so Basic credentials never leak to third-party CDN domains, 303 downgrades non-GET methods to GET per spec, and redirect loops now surface a clear error
- ✏️ **WebDAV setup copy fix**: the server-URL help text now mentions the actual `dsh-config-manager/` subdirectory instead of the stale `snapshots/`, matching the remote storage layout since v0.1.55

## [v0.1.55] - 2026-09-02

### 🎯 亮点 / Highlights (zh)

- 🔄 **WebDAV 同步存储路径变更**：远程快照目录由 `snapshots` 改为 `dsh-config-manager`。**升级注意**：如需保留坚果云（WebDAV）上之前的历史同步数据，请登录坚果云网页版，将原有的 `snapshots` 文件夹重命名为 `dsh-config-manager`，升级新版本后即可直接读取；如无需保留旧历史，新版本会自动在 `dsh-config-manager` 路径下重建索引与快照
- 🌐 **WebDAV 请求改用原生 `node:http/https`**：更可靠地支持 MKCOL/PROPFIND 等全部 WebDAV 方法，并携带准确的 `Content-Length` 与 `User-Agent`，解决部分 WebDAV 服务器对 fetch 兼容性问题导致的同步失败
- 📘 **新增「版本更新内容」弹窗**：打开插件时自动检查 GitHub Releases，检测到新版本即弹出更新说明，支持「永不提示」；也可在「关于」页手动查看全部版本记录
- 🧹 **仓库整理**：移除历史 Phase 设计文档与冗余重复文件（`dsh.bundle.patch` / `dsh.client`），源码与既有功能不变
- 🆕 **兼容 DSH Alpha 版本**：插件现可运行于 DSH 稳定版（`0.1.1`）与 Alpha 版（`0.1.2-alpha.x`）——Settings 命名空间与凭据引用 API 的转换器同时适配两种 DSH 接口，DSH 版本解析亦支持 `-rc` / `-alpha` 预发布后缀

### Highlights (en)

- 🔄 **WebDAV sync storage path changed**: the remote snapshot directory is now `dsh-config-manager` (previously `snapshots`). **Upgrade note**: to keep your existing Nutstore (WebDAV) history, sign in to the Nutstore web app and rename the old `snapshots` folder to `dsh-config-manager`; the new version reads it directly after upgrading. If you do not need the old history, the new version will rebuild the index and snapshots under `dsh-config-manager` automatically
- 🌐 **WebDAV requests now use native `node:http/https`**: full WebDAV method support (MKCOL / PROPFIND / …) with accurate `Content-Length` and `User-Agent`, fixing sync failures on servers that have fetch-compatibility issues
- 📘 **New "Release Notes" dialog**: on opening the plugin it checks GitHub Releases and shows the update notes when a new version is available, with a "Don't show again" option; all versions can still be reviewed manually on the About page
- 🧹 **Repo cleanup**: removed old phase design documents and redundant duplicate files (`dsh.bundle.patch` / `dsh.client`); source code and existing behavior are unchanged
- 🆕 **Compatible with DSH Alpha releases**: the plugin now runs on both DSH stable (`0.1.1`) and alpha (`0.1.2-alpha.x`) — the settings namespace and credential ref API converters adapt to both DSH interfaces, and DSH version parsing handles `-rc` / `-alpha` prerelease suffixes

## [v0.1.54] - 2026-08-25

### 🎯 亮点 / Highlights (zh)

- 🗂️ **导出与导入合并为单一 tab**：顶层 tab 由「导出备份 / 导入恢复」两个合并为「**导出与导入**」，内部用子 tab 切换——导航更紧凑，切 tab/刷新状态照常保留；同时「配置文件」tab 移到「关于」之前
- ✏️ **自定义文件名自动补全 `.zip`**：导出时无需手动输入 `.zip` 后缀（失焦/提交自动补全），校验只针对文件名本体；若与已有备份同名则**自动追加数字后缀**（`foo.zip` → `foo-1.zip` → `foo-2.zip`），不再覆盖之前的备份文件
- 🔍 **备份查看/对比变更明细分组 + 颜色**：冲突（红）/ 变更（蓝）/ 路径映射（黄）/ 已一致（绿）/ 其他 分组展示，组内 kindTag 同色——一眼区分「需决策 / 将写入 / 需处理 / 无需处理」；配置档案切换预览同步为同结构（差异摘要 + 分区清单 + 变更明细分组）
- 🪟 **快照恢复计划预览改为弹窗**：点击快照行 → dry-run 完成后自动弹出恢复计划（与备份文件「查看/对比」同弹窗体系），弹窗内执行恢复仍走二次确认；关闭后可随时重开
- 🖱️ **修复多处横向滚动条**：备份备注过长自动换行不再撑破行；快照列可收缩 + 单元格 ellipsis（置顶/长文件名不再撑宽）；配置档案列表列数据与表头对齐
- 📘 **关于页 CLI 卡补充 `dsh-config-manager help`** 命令（离线列出全部 CLI 用法）

### Highlights (en)

- 🗂️ **Export & Import merged into one tab**: the top-level tabs "Export" and "Import" are merged into a single **Export & Import** tab with inner sub-tabs — tighter navigation, tab/refresh state preserved as before; the Profiles tab also moves before About
- ✏️ **Custom file name auto-appends `.zip`**: no need to type `.zip` on export (auto-appended on blur/submit; validation targets the bare name); if a backup with the same name exists the export **auto-appends a numeric suffix** (`foo.zip` → `foo-1.zip` → `foo-2.zip`) instead of overwriting
- 🔍 **Backup inspect change list grouped + color-coded**: conflicts (red) / changes (blue) / path mappings (amber) / identical skipped (green) / others, with matching kindTag colors per group — see at a glance what needs a decision / will apply / needs handling / needs nothing; the profile-switch preview now mirrors the same structure (diff summary + section list + grouped changes)
- 🪟 **Snapshot restore plan preview in a dialog**: clicking a snapshot row opens the restore plan in the same dialog system as "Inspect / Compare" after dry-run; executing still goes through a second confirm; reopen anytime after closing
- 🖱️ **Various horizontal-scrollbar fixes**: long backup notes wrap instead of widening rows; snapshot columns shrink with cell ellipsis (pin/long filenames no longer widen); profile list columns align with their headers
- 📘 **About CLI card adds `dsh-config-manager help`** (offline command overview)

## [v0.1.53] - 2026-08-24

### 🎯 亮点 / Highlights (zh)

- ✨ **「我的配置」上传/更新免手动点「校验」**：选完 zip 即**自动**执行本地校验（analyzeImport dry-run，无密钥 + 内容合法才放行），通过后直接进入表单页——不再需要先点一次「校验」按钮再点「一键上传」；校验失败停留在校验步骤展示错误并可重新选择 zip（上传与更新两种模式行为一致）

### Highlights (en)

- ✨ **"My Configs" upload/update validates automatically**: after picking a zip, validation (analyzeImport dry-run; no secrets + valid content required) runs automatically and jumps straight to the form on success — no more clicking a separate "validate" button before the one-click publish; on failure it stays on the validate step showing the error with a reselect option (same behavior for both upload and update modes)

## [v0.1.52] - 2026-08-24

### 🎯 亮点 / Highlights (zh)

- 🐛 **修复 git 通道空文件分区同步失败**：当某文件类分区（skills / agentPresets / agentInstructions 等）为空时，`git` 不跟踪空目录导致上传后 `custom/skills/` 等目录在远端仓库丢失，另一台机器全新 clone 后一键同步报「快照缺少文件分区目录 custom/skills/（skills）」——现在上传方（`GitTransport.upload`）给空文件类分区目录写入 `.gitkeep` 占位文件保证远端保留目录，读回时按「文件名 + 内容」双重匹配过滤（不吞用户真实同名文件）；同时 `GitTransport.download` 对旧版插件上传的无占位快照宽容降级（目录缺失 = 空分区，git 提交原子性保证非空目录不会缺失），历史快照也能正常拉取
- 🧩 **市场校验放行空文件分区**：`validateMarketItem` 此前把「manifest 声明 skills=true 但 ZIP 无 `custom/skills/` 条目」判为 invalid（「config.zip 缺少文件分区 skills」），导致未安装 skills 的机器「一键上传」被拒——空文件分区是合法状态（导入侧 `analyzer.extractSections` 对空分区收集空 files、零操作零报错，与 sync 空分区语义一致），现改为仅追加「分区为空」warning 不拒绝；JSON 分区与禁止分区（sessions/pluginFiles/self）仍严格校验

### Highlights (en)

- 🐛 **Fix git-channel sync failure on empty file sections**: when a file section (skills / agentPresets / agentInstructions / …) is empty, git does not track empty directories, so `custom/skills/` etc. vanished from the remote repo after upload and a fresh clone on another machine failed one-click sync with "快照缺少文件分区目录 custom/skills/（skills）" — the uploader (`GitTransport.upload`) now writes a `.gitkeep` placeholder into empty file-section dirs so the remote keeps them, and reads filter it out by name + content (real same-named user files survive); `GitTransport.download` also degrades gracefully for legacy snapshots uploaded without placeholders (a missing dir means an empty section, since git commits are atomic, a non-empty dir can never be missing), so historical snapshots pull fine
- 🧩 **Market validation now accepts empty file sections**: `validateMarketItem` used to reject "manifest declares skills=true but the ZIP has no `custom/skills/` entries" as invalid ("config.zip 缺少文件分区 skills"), which blocked one-click publishing from machines without skills installed — an empty file section is a legitimate state (the importer's `analyzer.extractSections` collects empty files and does nothing, matching the sync channel's empty-section semantics), so it now only appends an "empty section" warning instead of rejecting; JSON sections and banned sections (sessions/pluginFiles/self) stay strictly validated

## [v0.1.51] - 2026-08-24

### 🎯 亮点 / Highlights (zh)

- 🗂️ **快照面板拆分为二级 tab + 一级 tab 更名「备份与快照」**：原先「快照恢复」面板把三类功能挤在一页（快照深度恢复 / 备份文件管理 / 定时备份设置），概念易混淆——现拆为两个清晰的二级 tab：**「快照恢复」**（导入前回滚点列表 → dry-run 计划 → 执行恢复 → 报告，功能原样保留）与**「备份文件」**（导出产物列表：下载 / 一键导入 / 删除 + 定时全量备份设置，联动「立即备份」自动刷新）；一级 tab 由「快照」更名「备份与快照」提示双功能域
- 🔄 **二级 tab 状态持久化**：`SnapshotsStoreSlice.subTab`（restore / files）镜像 runStore——切一级 tab / 刷新均保留上次选择，旧版载荷自动回退「快照恢复」；复用既有 `modeTabs` 模式，零新增样式、零 host 路由改动（纯 UI 重组）

### Highlights (en)

- 🗂️ **Snapshots panel split into sub-tabs, top-level tab renamed "Backup & Snapshots"**: the old "Snapshot Restore" panel crammed three feature areas onto one page (deep snapshot restore / backup-file management / scheduled-backup settings), which blurred their concepts — it is now two clear sub-tabs: **Snapshot Restore** (pre-import rollback points → dry-run plan → execute → report, unchanged) and **Backup Files** (export artifacts: download / one-click import / delete + scheduled full-backup settings, with the list auto-refreshing after "Back up now"); the top-level tab was renamed from "Snapshots" to "Backup & Snapshots" to signal both domains
- 🔄 **Sub-tab state persists**: `SnapshotsStoreSlice.subTab` (restore / files) is mirrored into runStore — the last selection survives tab switches and refresh, and legacy payloads fall back to "Snapshot Restore"; it reuses the existing `modeTabs` pattern with zero new styles and zero host-route changes (pure UI reorganization)

## [v0.1.50] - 2026-08-24

### 🎯 亮点 / Highlights (zh)

- 📁 **快照面板新增「备份文件」管理**：此前定时备份与手动导出的 ZIP 都躺在 `exports/` 目录、GUI 无任何入口可见——现在快照恢复面板统一列出全部导出产物（文件名 + 来源徽章「定时备份 / 手动导出」+ 大小 + 时间），支持**下载**（复用 `/download`）、**一键导入**（切到导入向导直接分析该备份，跳过上传）、**删除**（二次确认弹窗）；顺带修复了「手动导出的文件也无处查看」的老缺口
- 🧹 **定时备份保留最近 10 个**：定时备份产物改用独立前缀 `dsh-config-auto-`（来源标识 + 清理依据），每次成功备份后自动清理超出 10 个的旧文件；cache-cleaner 的 exports 7 天回收**豁免 auto 前缀**——定时备份生命周期由保留策略管理，不再与「按天回收」相互截断；手动导出文件不自动删（仍按 7 天回收）
- 🛡️ **新路由全过 loopback fence**：新增 `GET /backup-files`（列表）与 `POST /backup-files/delete`（删除，服务端文件名防穿越校验），与全仓一致每个方法分支都过 guard
- 🔁 **一键导入状态为一次性瞬态**：`SnapshotsStoreSlice.importBackup`（zipPath + 文件名）随 `view` 切换传给导入向导，消费后立即清空、sessionStorage 白名单剔除、刷新不重放

### Highlights (en)

- 📁 **"Backup Files" management in the snapshot panel**: scheduled backups and manual exports used to sit in `exports/` with no GUI entry — the snapshot restore panel now lists every export artifact (file name + source badge "Scheduled / Manual" + size + time) with **download** (reuses `/download`), **one-click import** (jumps into the import wizard and analyzes that backup directly, no re-upload) and **delete** (confirmed via dialog); this also closes the old gap where manually exported files had no UI to view them
- 🧹 **Scheduled backups keep the latest 10**: scheduled artifacts now use a dedicated `dsh-config-auto-` prefix (source marker + cleanup key), pruning older files past 10 after every successful run; the cache-cleaner's 7-day exports sweep **exempts the auto prefix** so scheduled-backup lifecycle is owned by the retention policy instead of fighting the day-based sweep; manual exports are never auto-deleted (still recycled after 7 days)
- 🛡️ **New routes pass the loopback fence**: `GET /backup-files` (list) and `POST /backup-files/delete` (delete with server-side filename traversal guard) both go through `guard` on every method branch, like the rest of the codebase
- 🔁 **One-click import is a one-shot transient**: `SnapshotsStoreSlice.importBackup` (zipPath + name) is passed to the import wizard along with the view switch, cleared right after consumption, stripped from the sessionStorage whitelist, and never replayed on refresh

## [v0.1.49] - 2026-08-24

### 🎯 亮点 / Highlights (zh)

- 🛟 **快照恢复进度可视化 + 宿主侧权威防重**：`/restore` 真实执行（dryRun=false）经 RunRegistry 登记 `restore` run —— 同 kind 已有 running 时返回 409 拒绝重复恢复（前端 loading 只是 UX，宿主锁才是正确性保障；不同快照并发恢复会交错写文件、同快照并发会互相覆盖 pre-restore 双保险备份，都是真实数据风险）；每执行一个恢复动作经 `onAction` 埋点更新 `/progress`，前端 `watchRunning('restore')` 轮询 + `/runs` 刷新恢复，刷新期间恢复仍在进行则自动回到 running 并回填报告；`SnapshotsStoreSlice.running` 为瞬态镜像——白名单剔除、applyPersisted 硬性归零、以宿主 `/runs` 为权威，不把浏览器陈旧状态当成恢复执行中的依据
- 📜 **导入执行日志冻结修复（500 行封顶不再冻结）**：`RunRegistry.appendLog` 改为**不可变追加**（每次换新数组引用，行数封顶后长度恒定但引用必变），`ImportLogPanel` memo 改以「数组引用 + t 引用」比较——引用未变跳过重渲染、引用已变（含封顶后）必重渲染，杜绝「优化导致日志冻结」；新增**智能自动滚动**：仅当用户贴近底部时跟随最新行，用户上滚查看历史时不强制拉回，改在 `logHeader` 显示「↓ 新输出」胶囊按钮（`logJumpButton`，ghost 语义），点击跳回底部并恢复跟随
- 🏷️ **导入 runId 即时同步**：`watchRunning` 发现活跃 import run 时立即把 runId 写入 store（此前 `/execute` 响应在整段导入完成后才带 runId，fresh run 期间「跳过当前插件」会打到上一次导入的陈旧 runId）
- 🔒 **backup-schedule 路由补全 loopback fence**：GET/PUT `/backup-schedule` 与 POST `/backup-schedule/run` 此前漏 `guard`（loopback 守卫），本次统一补齐——远程调用方不得触发宿主写盘操作，全仓 45+ 路由均过 fence
- 🧹 附带：`BackupScheduleCard` 增加挂载守卫（切 tab 卸载后异步回调只更新 store 草稿，不再 setState）；`restore` 完成/失败回填报告或错误到 `SnapshotsStoreSlice`（切 tab 回来可见结果）

### Highlights (en)

- 🛟 **Snapshot-restore progress + host-side dedup**: real `/restore` execution is now registered in the RunRegistry as a `restore` run — a second restore of the same kind while one is running is rejected with 409 (frontend `running` is just UX; the host lock is the correctness guarantee; concurrent restores of different snapshots interleave file writes and concurrent restores of the same snapshot clobber the pre-restore double-backup). Each action emits progress via `onAction` (`/progress` polling + `/runs` refresh-resume); `SnapshotsStoreSlice.running` is a transient mirror — stripped from persistence by the whitelist, never used as the authority for whether a restore is executing
- 📜 **Import log panel no longer freezes at the 500-line cap**: `RunRegistry.appendLog` now writes immutably (a fresh array reference per append), so `ImportLogPanel`'s memo compares array references — unchanged = skip, changed (incl. post-cap) = must re-render; plus smart auto-scroll: it only follows the latest line when you're near the bottom, otherwise shows a "↓ New output" jump button instead of yanking you down
- 🏷 **Import runId synced immediately**: `watchRunning` now writes the discovered runId into the store the moment an active import run is found (previously the `/execute` response only carried it after the whole import finished, so "skip current plugin" could target a stale runId)
- 📷 **loopback fence added to backup-schedule routes**: GET/PUT `/backup-schedule` and POST `/backup-schedule/run` were missing the `guard` (loopback-only) check; now added so remote callers cannot trigger host write operations
- 🧹 **Also**: `BackupScheduleCard` got a mount guard (callbacks after unmount only update the store draft, no `setState`), and restore completion/failure now writes the report/error back into the store slice

## [v0.1.48] - 2026-08-23

### 🎯 亮点 / Highlights (zh)

- ⏰ **定时全量备份 GUI（快照 tab）**：快照恢复面板新增「定时全量备份」设置卡——总开关 + 间隔档位（6h/12h/24h/7d）+ 上次运行状态（成功/跳过/失败 + 时间或 ZIP 名）+「保存设置」「立即备份」按钮；配置仍存 sync/backup-schedule.json（随 self 分区备份/同步迁移），保存即重排调度器、立即备份复用 runOnce（同一时刻防重）；新增 GET/PUT /backup-schedule 与 POST /backup-schedule/run 三个 host 路由 + src/ui/backup-schedule.ts 纯函数层（校验 / 状态映射 / 脏判定，node 单测 6 例）；草稿镜像 runStore（切 tab / 刷新保留未保存修改）

### Highlights (en)

- ⏰ **Scheduled full backups GUI (snapshots tab)**: the snapshot restore panel now has a "Scheduled Full Backups" settings card — enable toggle + interval (6h/12h/24h/7d) + last-run status (success/skipped/failed with time or zip name) + "Save settings" / "Back up now" buttons; config stays in sync/backup-schedule.json (migrates with the self section); saving re-schedules the scheduler and "back up now" reuses runOnce with a re-entrancy guard; three new host routes (GET/PUT /backup-schedule, POST /backup-schedule/run) plus a pure-function layer src/ui/backup-schedule.ts (validation / status mapping / dirty check, 6 node tests); draft mirrored into runStore (unsaved edits survive tab switches / refresh)

## [v0.1.47] - 2026-08-23

### 🎯 亮点 / Highlights (zh)

- 🛠️ **修复模型工具注册崩溃（v0.1.46 回归）**：安装后启动 DSH 报 `cannot get property "tools" without inject` 导致插件树加载失败——5 个 Agent 模型工具（config_backup 等）改为经 `ctx.get('tools')` 结果注册，不再做 `ctx.tools` 属性访问（Cordis 属性访问要求显式 inject，而 tools 是可选服务不应进 inject）；新增模拟真实 Cordis 守卫的回归测试

### Highlights (en)

- 🛠️ **Fix model-tool registration crash (v0.1.46 regression)**: DSH failed to boot with `cannot get property "tools" without inject` — the 5 agent tools (config_backup etc.) are now registered via the `ctx.get('tools')` result instead of `ctx.tools` property access (Cordis property access requires explicit inject; tools is an optional service and must not be injected); regression test simulating the real Cordis guard added

## [v0.1.46] - 2026-08-23

### 🎯 亮点 / Highlights (zh)

- ⏰ **定时备份调度器**：设置 6 小时 / 12 小时 / 24 小时 / 7 天的固定节奏，DSH 在后台静默产出完整备份——secrets 从不包含，磁盘上无需密码也安全；README 双语宣传同步
- 🔒 **Vault 文件级脱敏**：导出（不含 secrets 模式）时把 `.credentials.yaml` 等敏感文件移入 `dataDir/vault` 并在报告标注刷新动作——备份文件里不再残留凭据明文
- 🧹 **Ghost-sweep 幽灵清扫**：检测备份中「已不存在于宿主」的幽灵条目并提示清理；宿主无归档 API 时降级为本地校验
- 🗑️ **Tombstone 删除记录**：删除动作以 tombstone 记录进同步流，导入时按记录跳过已删除项，报告标注「已按删除记录跳过 N 项」
- ☁️ **WebDAV 快照级跳过**：内容未变的快照自动跳过（`sectionsEqual` 比对），不再重复传输整包；加密快照始终上传（密文不可比对）
- 🕵️ **Secret-scanner 个人化扩展**：新增 `extraValuePatterns` 与 `createConfiguredSecretScanner`，可从插件配置注入自定义敏感值模式
- 🛒 **市场共享模式**：prepare 增加保守档拦截与 deviceSpecific 分区拒绝（机型相关配置不共享），服务端 / UI 全程透传 mode
- 🧪 **架构与 schema 兼容测试**：`architecture-boundaries` 固化分层边界（KNOWN_VIOLATIONS 例外表）；`schema-compat` 固化 manifest 兼容策略（拒绝未来版本、未知字段保留）
- 🚀 **导入体验**：进度条下方实时命令日志面板（RunRegistry 轮询、刷新不丢）；导入中可跳过当前插件（彻底清理半装状态）；结果页支持重试失败 / 跳过的子集

### Highlights (en)

- ⏰ **Scheduled full backups**: pick a fixed cadence (6h / 12h / 24h / 7d) and DSH quietly keeps a fresh full backup in the background — secrets are never included, so it stays safe on disk without a password; bilingual README updated
- 🔒 **File-level vault redaction**: exporting without secrets moves sensitive files (e.g. `.credentials.yaml`) into `dataDir/vault` and flags the refresh in the report — no plaintext credentials left in backup archives
- 🧹 **Ghost-sweep**: detects and flags backup entries that no longer exist on the host (local-validation fallback when the host exposes no archive API)
- 🗑️ **Tombstone deletions**: deletes are recorded as tombstones in the sync stream; import skips deleted items and reports "skipped N items per delete records"
- ☁️ **WebDAV snapshot-level skip**: unchanged snapshots are skipped via `sectionsEqual` — no more re-uploading whole archives; encrypted snapshots always upload (ciphertext cannot be compared)
- 🕵️ **Personalized secret scanning**: `extraValuePatterns` + `createConfiguredSecretScanner` let you inject custom sensitive-value patterns from plugin config
- 🛒 **Market share mode**: prepare adds a conservative-mode gate and rejects device-specific sections (no machine-bound config sharing); mode is threaded through server & UI
- 🧪 **Architecture & schema-compat tests**: `architecture-boundaries` locks layer boundaries (KNOWN_VIOLATIONS exception table); `schema-compat` locks manifest compatibility (future versions rejected, unknown fields preserved)
- 🚀 **Import experience**: live command-log panel under the progress bar (RunRegistry polling, survives refresh); skip the current plugin mid-import (half-installed state fully cleaned); retry failed/skipped subsets from the results page

## [v0.1.45] - 2026-08-21

### 🎯 亮点 / Highlights (zh)

- 🧹 **安装命令简化**：README / DEVELOPERS 的安装命令统一为 `dsh plugin --profile web add dsh-config-manager@latest`，移除 `--config.auto-install-peers=false` 后缀——照着复制即可，无需再关心 peer 解析参数
- 🛒 **README 配置市场描述上线**：两个 README（中英镜像）新增配置市场完整描述——首屏亮点 + Use Cases + 核心亮点表格 + 功能详解小节（内置官方市场 / 搜索筛选排序 / 供应链警示恒展示 + 逐分区批准 / 安装复用安全导入管道 / 「我的配置」一键上传到自有仓库 + 自动收录 PR）；功能截图新增 `assets/screenshot-market.png`
- 🎨 **市场「我的配置」上传向导打磨**：改为三步式（选文件 → 本地校验 → 精简表单，仅 name / description / categories，其余系统自动）；更新模式支持页内换新 ZIP 并自动校验；详情视图 JSX 结构调整

### Highlights (en)

- 🧹 **Simplified install command**: README / DEVELOPERS now use `dsh plugin --profile web add dsh-config-manager@latest` — the `--config.auto-install-peers=false` suffix is gone, so users can just copy-paste
- 🛒 **Marketplace docs shipped**: both READMEs (en + zh mirror) now fully describe the config marketplace — hero bullet, Use Cases, highlights table and a dedicated feature section (built-in official market / search, filter & sort / always-on supply-chain warnings + per-section approval / install reuses the safe import pipeline / "My Configs" one-click upload to your own repo with auto listing PR); new `assets/screenshot-market.png` added to the screenshots
- 🎨 **Marketplace "My Configs" upload wizard polished**: now a three-step flow (pick file → local dry-run validation → slim form with only name / description / categories, the rest auto-filled); update mode lets you swap in a new ZIP inline with auto-validation; detail view JSX restructured

## [v0.1.44] - 2026-08-21

### 🎯 亮点 / Highlights (zh)

- 🔍 **AI 搜索曝光优化（SEO/AEO）**：README 首屏副标题改为「DeepSeek Harness Backup, Restore & Migration Plugin」，一句话价值主张覆盖 backup / restore / export / import / migrate / sync / plugins / MCP / skills 等全部高频搜索词；新增「Use Cases」小节（Backup / Restore / Migrate / Sync 四组自然语言场景，中文版同步镜像「典型使用场景」），让 AI 搜索直接命中句子即可召回
- 🧹 **npm description 修复**：清除双重编码乱码（`â€”`）与残留内部备注，重写为关键词密集的自然描述，末尾补充中文简介；keywords 由 7 个扩至 17 个（新增 dsh-plugin / restore / export / import / migrate / sync / webdav / mcp / skills / configuration）
- 📄 **新增 AI 搜索曝光审计文档**：`docs/seo/2026-08-21-ai-search-exposure-audit.md`——生态收录现状盘点（DSH Get / dshplugins.cc / DSH 插件商店 / awesome-dsh-plugins 全部收录）+ GitHub Description / Topics 建议值 + 后续优化清单

### Highlights (en)

- 🔍 **AI search exposure optimization (SEO/AEO)**: README opening now reads "DeepSeek Harness Backup, Restore & Migration Plugin" with a value proposition covering backup / restore / export / import / migrate / sync / plugins / MCP / skills and more; a new "Use Cases" section (Backup / Restore / Migrate / Sync natural-language scenarios; Chinese mirror added) lets AI search hit the exact sentences
- 🧹 **npm description fixed**: removed a double-encoded mojibake (`â€”`) and a leftover internal note; rewrote a keyword-rich, natural description with a short Chinese intro; keywords expanded from 7 to 17 (added dsh-plugin / restore / export / import / migrate / sync / webdav / mcp / skills / configuration)
- 📄 **AI search exposure audit doc added**: `docs/seo/2026-08-21-ai-search-exposure-audit.md` — ecosystem listing review (indexed by DSH Get / dshplugins.cc / DSH plugin store / awesome-dsh-plugins) + recommended GitHub Description / Topics + follow-up checklist

## [v0.1.43] - 2026-08-22

### 🎯 亮点 / Highlights (zh)

- 📐 **弹窗正文间距统一**：确认弹窗（`dialogBody`）与同步通道配置弹窗（`dialogBodyScroll`）的正文改为 flex 纵向排布 + 统一 10px 间距——message 与自定义内容、表单内的 tab/Banner/字段/操作行不再紧贴，视觉节奏与页面视图一致；纯视觉微调，无行为 / 交互 / API 变化，`DESIGN.md` 同步更新

### Highlights (en)

- 📐 **Unified dialog body spacing**: confirm dialog (`dialogBody`) and sync channel config dialog (`dialogBodyScroll`) bodies now use a flex column layout with a consistent 10px gap — messages, custom content, and form blocks (tabs/banners/fields/actions/hints) no longer collide, matching the page views' vertical rhythm; purely visual, no behavioral / API change; `DESIGN.md` updated accordingly

## [v0.1.42] - 2026-08-21

### 🎯 亮点 / Highlights (zh)

- ⭐ **市场页仓库级 Star 展示**：市场浏览列表每个条目新增「⭐ N」徽章，显示其**来源仓库**的 star 数（官方条目 = 官方市场仓库统一数字；第三方条目 = 作者自托管 `dsh-configs` 仓库），并标注「来源仓库」避免误解；「我的配置」页同步显示自己配置仓库的 star
- 🔍 **来源筛选下拉框**：市场工具栏新增「全部来源 / 官方配置 / 个人配置」筛选，selected 状态随 store 持久化（切 tab / 刷新不丢）
- 🔃 **排序下拉框**：新增「默认 / 最新更新 / ⭐ 最多 / 名称 A–Z」四种排序（升/降与 undefined 值规则确定且稳定）
- 🔒 **零凭据 star 查询**：浏览端点一律**匿名**查询 GitHub（`/repos/{owner}/{repo}`），按仓库 URL 去重 + 1 小时 TTL 内存缓存 + 单仓库失败降级显示「—」，不触碰任何 token，保持市场端点「无凭据」硬不变式
- 📜 **MIT 许可证 + Issue 模板**：仓库新增 MIT `LICENSE` 与中英双语 **Bug 报告 / 功能建议** Issue 模板；npm 包 metadata 同步补齐 `license` 字段

### Highlights (en)

- ⭐ **Repo-level stars in the market**: each market item now shows a "⭐ N" badge with its **source repo** star count (official items share the official market repo's single count; community items show the author's self-hosted `dsh-configs` repo), labeled as "source repo" to avoid confusion; "My Configs" shows your own config repo's stars too
- 🔍 **Source filter dropdown**: new market filter "All / Official / Community", persisted in the store (survives tab switches / refresh)
- 🔃 **Sort dropdown**: "Default / Recently updated / Most starred / Name A–Z" with deterministic, stable ordering (missing values sort last)
- 🔒 **Credential-free star lookup**: browsing queries GitHub **anonymously** (`/repos/{owner}/{repo}`), deduped per repo URL with a 1h in-memory TTL cache and per-repo failure fallback ("—"); no token is ever touched, keeping the market endpoints' credential-free invariant
- 📜 **MIT license + issue templates**: added the MIT `LICENSE` and bilingual **bug report / feature request** issue templates; npm metadata now carries the `license` field

## [v0.1.41] - 2026-08-21

### 🎯 亮点 / Highlights (zh)

- 🧹 **缓存自动清理**：`~/.dsh/dsh-config-manager/` 下的临时文件（`tmp/` 导入/解密/同步暂存）、导出副本（`exports/`，导出时已下载到本地）、市场缓存与 git 工作副本（`market/cache/`、`market/work/`）由插件**自动清理**——DSH 启动时清理一次、此后每 24 小时清理一次，只删除超过保留期（临时文件 24 小时、导出产物与市场缓存 7 天）的条目；导入回滚快照（`snapshots/`）与同步数据（`sync/`）属用户数据/安全网，**不自动清理**
- 🗑️ **「我的配置」删除条目**：列表新增删除入口，点删除弹**确认弹窗**（遮罩/Esc/取消三途径关闭，危险操作默认焦点落取消）——已收录条目自动提交**下架 PR**（独立分支 `dsh-market-delist/<id>`），待审核条目直接关闭收录 PR；收录/下架任务**后台执行 + 状态轮询**，进程重启后仍可一键**重试**（幂等复用已有 fork/PR）
- 📢 **市场操作免责弹窗**：上传 / 下载 / 装回本地三处操作前置免责声明，支持「不再提示」（三操作**分开记忆**，localStorage 持久化；存储不可用时静默降级为每次提示）
- 🪟 **同步设置改弹窗驱动**：远程同步页改为「同步通道」入口卡 + **通道配置弹窗**（Git/WebDAV 子 tab 与登录块移入弹窗，关闭弹窗 = 放弃本次操作含 GitHub 登录流程）；新增 **GitHub 登录态真实校验**（`/sync/github/validate`：token 有效则隐藏登录块，失效自动重新展示）
- 💾 **一键同步差异确认决策持久化**：逐项「采纳/解决」决策镜像进 store，切 tab / 刷新不丢，恢复会话可继续决策
- 🚀 **市场首次打开自动刷新**：本次 DSH 启动后首次打开市场页自动拉取一次最新条目（手动刷新成功即置位，失败可重试）
- 🔒 **秘密扫描宽松档**：市场发布扫描新增 `literalValueOnly` 档位——字段名敏感**且**值像真实字面量凭据才命中（占位符/示例形态/代码表达式/环境引用一律放行），真实密钥形状仍硬拦

### Highlights (en)

- 🧹 **Automatic cache cleanup**: transient files under `~/.dsh/dsh-config-manager/` (`tmp/` import/decrypt/sync staging), export copies (`exports/` — already downloaded to your machine on export), and marketplace cache/git worktrees (`market/cache/`, `market/work/`) are now **cleaned automatically** — once at DSH startup and then every 24 hours, removing only entries older than their retention (24 h for tmp, 7 days for exports and market cache); import rollback snapshots (`snapshots/`) and sync data (`sync/`) are user data / safety nets and are **never auto-removed**
- 🗑️ **"My Configs" item deletion**: each listed item gains a delete action guarded by a **confirm dialog** (mask / Esc / Cancel close paths; focus lands on Cancel for destructive ops) — listed items automatically open a **de-listing PR** (dedicated branch `dsh-market-delist/<id>`), pending-review items just close the listing PR; listing/de-listing jobs run **in background with status polling**, and a failed/lost job can be **retried in one click** (idempotent, reuses the existing fork/PR)
- 📢 **Market operation disclaimers**: upload / download / install-back-local now show a disclaimer first, with a per-operation **"don't ask again"** toggle (remembered independently in localStorage; silently degrades to always-ask when storage is unavailable)
- 🪟 **Sync settings moved to a dialog**: the sync page is now an entry card that opens a **channel-config dialog** (Git/WebDAV tabs and the GitHub login block live inside; closing the dialog abandons the operation, including an in-flight GitHub login); new **real GitHub sign-in validation** (`/sync/github/validate`: valid token hides the login block, an invalid one re-shows it)
- 💾 **One-click-sync confirm decisions persisted**: per-item adopt/resolve choices are mirrored into the store, surviving tab switches / refresh so a session can be resumed
- 🚀 **Market auto-refresh on first open**: the market page auto-fetches once per DSH startup (a successful manual refresh also arms it; failures can be retried)
- 🔒 **Lenient secret-scan tier**: market publishing gains a `literalValueOnly` mode — a sensitive field name only hits when the value looks like a real literal credential (placeholders / example shapes / code expressions / env references always pass); real key shapes are still hard-blocked

## [v0.1.40] - 2026-08-20

### 🎯 亮点 / Highlights (zh)

- 🧭 **「我的配置」体验修复**：移除标题上方的「返回市场」按钮（子视图切换已在顶部，无需重复返回）；update 更新改为**显式按条目 id 定位**（不再靠名称转 id 猜测，中文名/改名场景不再误建新条目，目标条目不存在时明确报错）；秘密扫描**消除技能文档误报**（`token:`/`password:` 等代码示例、类型声明、占位符、环境引用不再误判，真实密钥 sk-/ghp_/JWT/PEM/Bearer 仍强制拦截）

### Highlights (en)

- 🧭 **"My Configs" UX fixes**: removed the "back to market" button above the title (the sub-view tabs already switch back); update now targets the item by its **explicit id** (no more name→slug guessing — Chinese names / renames no longer create a duplicate item, and a missing target id errors clearly); secret scan **no longer false-positives on skill docs** (code samples like `token:`/`password:`, type declarations, placeholders, env references are allowed; real key shapes sk-/ghp_/JWT/PEM/Bearer are still hard-blocked)

## [v0.1.39] - 2026-08-20

### 🎯 亮点 / Highlights (zh)

- 🧹 **上传入口收敛**：移除「配置市场」浏览视图中的旧「发布到市场」向导（PublishView）及其入口按钮，上传配置统一收敛到「我的配置」子视图（一键上传 → 自动建仓 → 自动收录 PR）；fork 创建轮询超时 60s → 180s（GitHub 首次 fork 复制仓库内容可能超过 1 分钟）

### Highlights (en)

- 🧹 **Upload entry consolidated**: the legacy "Publish to Market" wizard (PublishView) and its entry button are removed from the browse view; uploading configs now lives solely in the "My Configs" sub-view (one-click upload → auto repo → auto listing PR); fork creation polling timeout raised 60s → 180s (GitHub's first fork copies the whole repo and can take over a minute)

## [v0.1.38] - 2026-08-20

### 🎯 亮点 / Highlights (zh)

- 🚀 **「一键上传 / 我的配置」**：配置市场新增「我的配置」子视图——GitHub device flow 登录（token 只存本机凭据槽）后，选择配置 zip → 本地 8 道校验 + 秘密扫描 → 一键上传到**你自己的公开仓库**（自动创建 `<login>/dsh-configs`）→ 自动 fork 官方市场仓库、改 `index.json` 收录**自托管引用**并提交自动 PR（固定分支 `dsh-market-sync/<itemId>`：未合并自动更新、已合并基于最新 main 重开）；支持查看已上传（收录状态徽章：未收录 / PR 待审核 / 已收录）、一键更新（元数据全自动：id / author / version / updatedAt / sha256 系统生成，版本纯自动 +1）、装回本地（复用市场下载 + 逐分区批准 + 回滚管道）。目标收录仓库固定 `xiajiajun516/dsh-config-market`，界面不可修改

### Highlights (en)

- 🚀 **One-click upload / "My configs"**: the Market panel gains a "My Configs" sub-view — after GitHub sign-in (device flow; token stays in the local credential slot), pick a config ZIP → local 8-step validation + secret scan → upload in one click to **your own public repo** (auto-created as `<login>/dsh-configs`) → auto-fork the official market repo, add a **self-hosted reference** to `index.json`, and open the listing PR automatically (fixed branch `dsh-market-sync/<itemId>`: auto-updated while unmerged, reopened from latest main after merge); view uploads with listing-status badges (not listed / PR pending / listed), update in one click (all metadata auto-generated — id / author / version / updatedAt / sha256; version bumps automatically), and install back locally (reusing the market download + per-section approval + rollback pipeline). The listing target repo is fixed to `xiajiajun516/dsh-config-market` and not editable in the UI

## [v0.1.37] - 2026-08-19

### 🎯 亮点 / Highlights (zh)

- 🐛 **修复异步操作切 tab 丢失状态**：远程同步的推送/拉取/一键同步、市场下载与确认导入、快照恢复等异步操作，在请求进行中切换 tab 再切回时不再丢状态——结果（推送/拉取报告、差异确认会话、导入结果、恢复计划与报告）在组件卸载期间完成也能落库，切回即恢复；进行中的 busy spinner 也随模块级 store 保留（刷新后清空，凭据仍仅内存白名单剔除）

### Highlights (en)

- 🐛 **Fix state loss for async operations on tab switch**: pushing/pulling/one-click sync, market download & confirmed import, and snapshot restore no longer lose their result when you switch tabs mid-request — results (push/pull reports, diff-confirm session, import outcome, restore plan & report) are persisted into the store even when the request settles after the view unmounted, and restore on return; in-flight busy spinners survive tab switches too (cleared on refresh; credentials stay memory-only behind the whitelist)

## [v0.1.36] - 2026-08-19

### 🎯 亮点 / Highlights (zh)

- 🐛 **修复同步快照二进制损坏（文件分区丢字节）**：文件类分区（技能/插件文件等）在内存为 Uint8Array，整份快照走 JSON 的通道（WebDAV 单文件快照、加密载荷）会把字节序列化成数字索引对象，拉取/解密后 `Buffer.from(对象)` 直接抛错；新增二进制安全序列化（文件字节 ↔ `{ $bin: base64 }`）——三个通道全部接入，往返字节无损
- 🔐 **Git 加密快照改「密文单文件」布局**：加密快照（密文载荷无法平铺为明文 JSON 分区）改走 `snapshots-encrypted/<id>.json` 整体 JSON 提交，与明文散文件目录并存——远端只存密文、本地不产生额外明文审计副本
- 🛡️ **市场条目禁止分区**：sessions（历史会话）/ pluginFiles（任意文件直通）/ self（本地环境）永久禁止进入市场条目——安全校验与条目生成两端强制拒绝（产品决策，详见市场仓库搭建规格书）
- 🏷️ **同步历史标记触发通道**：快照 manifest 与自动同步历史记录各自 transport（git/webdav），快照/历史列表显示通道徽章——多通道同步一次看清哪个通道做了什么
- 📖 **官方市场仓库搭建规格书**：新增 docs/design/2026-08-19-market-repo-setup-guide.md——索引格式、8 道安全校验、条目结构整份规格，可直接复制发给搭建 AI

### Highlights (en)

- 🐛 **Fix binary corruption in synced snapshots (file-section bytes)**: file-based sections (skills/plugin files…) hold `Uint8Array` in memory; any channel that JSON-serializes the whole snapshot (WebDAV single-file snapshots, encrypted payloads) mangled the bytes into numeric-index objects, making `Buffer.from(obj)` throw on pull/decrypt. A binary-safe serializer (bytes ↔ `{ $bin: base64 }`) is now wired into all three channels — lossless round-trips
- 🔐 **Git encrypted snapshots move to a ciphertext-single-file layout**: encrypted snapshots (ciphertext cannot be flattened into plaintext JSON sections) are now committed as a whole `snapshots-encrypted/<id>.json`, coexisting with the plaintext scatter-dir layout — remote keeps only ciphertext, no extra plaintext audit copy locally
- 🛡️ **Banned market sections**: `sessions` (chat history) / `pluginFiles` (arbitrary passthrough files) / `self` (local environment) are permanently forbidden in market items — enforced at both validation and item-generation (product decision, see the market repo setup spec)
- 🏷️ **Sync history records the triggering channel**: each snapshot manifest and autosync history entry now carries its `transport` (git/webdav), shown as a channel badge in the snapshot/history lists — multi-channel sync is now readable at a glance
- 📖 **Official market repo setup spec**: new docs/design/2026-08-19-market-repo-setup-guide.md — index format, 8-step security validation, item structure as a single spec, copy-paste ready for a setup AI

## [v0.1.35] - 2026-08-19

### 🎯 亮点 / Highlights (zh)

- 🛒 **配置市场发布向导（去中心化方案 B）**：配置市场新增「发布到市场」五步向导——选择配置 zip → 本地 dry-run 校验（内容合法且不含密钥）→ 生成条目包（L2 manifest + SHA-256 + sections）→ 推送作者仓库（生成 git 命令模板，插件不做任何 git 写操作、不持有凭据）→ 提交收录申请（index.json 片段 + PR 指引）；官方 index 只收录引用、保持只读零凭据，条目由作者自托管公开 git 仓库
- 🧩 **self 分区：插件自身配置纳入备份/迁移**：新增 self 适配器——导出/同步自动收集 `$DSH_HOME/dsh-config-manager/` 下的 sync-config / sync-autosync / sync-selection / ui-prefs / market-config 白名单配置（不含凭据值），换机器一键恢复
- 🔀 **同步通道独立子 tab**：远程同步面板 Git / WebDAV 改为子 tab 各自持有独立配置——自动同步（启用/间隔/状态）、同步模式与分区勾选、是否加密、远端快照列表均按通道独立（autosync / sync-selection schema v2 按通道命名空间 + v1 自动迁移）
- 💾 **UI 偏好落盘**：上次选择的同步通道从浏览器 localStorage 迁入磁盘 ui-prefs.json——换浏览器/换机器不丢，Host 可读写（浏览器关闭时自动同步也能读到）

- 🐛 **加密备份导入只输一次密码**：导入整体加密备份（DCA1 容器）时不再需要第二个「解密备份」页面——选完 ZIP 输入一次解锁密码即可，Host 解锁时顺带解出内部凭据覆盖清单（refs），该密码同时作为解密密码完成凭据恢复（导出时两者同源）
- 🐛 **修复切 tab / 刷新丢失面板状态**：快照恢复、远程同步、配置市场三个低频面板的非敏感 UI 状态（选中快照 / dry-run 计划 / 执行报告、通道表单 / 同步模式与分区勾选 / 一键同步差异确认会话、搜索词 / 类别筛选 / 条目详情与逐分区批准）现经模块级 runStore + sessionStorage 白名单持久化——切 tab 不丢、刷新后回到原 tab 并恢复现场；同步凭据（token / webdav 密码 / 加密与解密密码）仍仅内存，刷新后清空要求重输

### Highlights (en)

- 🛒 **Marketplace publish wizard (decentralized)**: a five-step "Publish to Marketplace" wizard — pick a config ZIP → local dry-run validation (valid content, no secrets) → generate the item package (L2 manifest + SHA-256 + sections) → push to your own repo (git command template generated; the plugin never performs git writes or holds credentials) → submit an index entry (index.json snippet + PR guidance); the official index stays read-only with zero credentials and only references author self-hosted public repos
- 🧩 **`self` section: the plugin's own config joins backup/migration**: a new `self` adapter collects the plugin's own config files under `$DSH_HOME/dsh-config-manager/` (sync-config / sync-autosync / sync-selection / ui-prefs / market-config whitelist, credential-free) for export & sync — restore everything on a new machine in one shot
- 🔀 **Per-channel sync sub-tabs**: the Sync panel now has Git / WebDAV sub-tabs, each owning independent settings — autosync (enabled / interval / status), sync mode & section selection, encryption toggle, and remote snapshot list are all per-channel (autosync / sync-selection schema v2 with namespaced channels + v1 auto-migration)
- 💾 **UI prefs on disk**: the last-selected sync channel moved from browser localStorage to `sync/ui-prefs.json` — survives browser/device changes and is readable by the Host process (autosync keeps working while the browser is closed)
- 🐛 **Encrypted backup import now asks for the password once**: the separate "decrypt backup" step is gone for fully-encrypted (DCA1) archives — enter the unlock password right after picking the ZIP; the Host returns the covered credential refs with the unlock response and reuses the same password (both layers derive from it at export time) to restore credentials
- 🐛 **Fix state loss on tab switch / page refresh**: non-sensitive UI state of the Snapshots / Sync / Market panels (selected snapshot + dry-run plan + restore report; channel form + sync mode & section selection + one-click sync confirm session; search / category filter / item detail + per-section approvals) is now mirrored into the module-level runStore and persisted via the sessionStorage whitelist — surviving tab switches and restoring after refresh, with the current panel re-opened; sync credentials (token / WebDAV password / encrypt & decrypt passwords) stay memory-only and are cleared after refresh

## [v0.1.34] - 2026-08-19

### 🎯 亮点 / Highlights (zh)

- 🆕 **关于（About）面板**：设置页新增第六个 tab——展示插件元数据（名称/仓库/作者）、当前插件版本与 DSH 版本/平台，并提供 Star / 文档 / Issues 快捷链接；链接恒等派生自仓库 URL，杜绝拼接错误
- ⬇️ **导出下载静默化**：导出 ZIP 完成后默认以 Blob + `<a download>` 静默下载到浏览器「下载」目录（无需另存为对话框）；需要选择保存位置时可走系统保存对话框（saveDialog 模式）
- 🔀 **同步配置 schema v3**：git 与 WebDAV 双命名空间共存——切换通道不再丢失另一通道的 repoUrl/url 配置，status 路由可回填另一通道配置
- 🐛 **修复加密备份解锁后 zipPath 丢失**：导入解锁加密备份时保留已记录的容器路径，避免 store 中已 patch 的 zipPath 被覆盖回 null
- ⚙️ **发布流程改进**：GitHub Release 亮点改为从 CHANGELOG.md 自动抽取（未写当前版本段则 fail fast），发版不再需要手动维护亮点列表

### Highlights (en)

- 🆕 **About panel**: new sixth tab in the settings page showing plugin metadata (name / repo / author), plugin version, DSH version and platform, with Star / Docs / Issues quick links derived from the repo URL (single source, no concatenation bugs)
- ⬇️ **Silent export download**: exported ZIPs now download straight to the browser's download directory via Blob + `<a download>` (no save dialog); opt into the system save dialog with saveDialog mode when a location choice is needed
- 🔀 **Sync config schema v3**: git and WebDAV namespaces now coexist — switching channels no longer drops the other channel's repoUrl/url, and the status route can backfill the inactive channel config
- 🐛 **Fix zipPath loss after unlocking encrypted backups**: the import wizard keeps the recorded container path when unlocking an encrypted archive, so the patched zipPath in the store is no longer overwritten to null
- ⚙️ **Release workflow improvement**: GitHub Release highlights are now auto-extracted from CHANGELOG.md (fail fast when the current version section is missing), no more hand-maintained highlight lists

## [v0.1.33] - 2026-08-19

### 🎯 亮点 / Highlights (zh)

- 🔐 **加密快照同步**：手动推送时可将整个同步快照的 sections 载荷用 AES-256-GCM **整体加密**后上传远端（`manifest.encrypted=true`），拉取/一键同步时输入密码解密——密码仅内存使用，绝不落盘/落日志
- 🛡️ **凭据随同步通道携带（可选）**：手动推送可导出真实凭据值（`includeSecrets`），但**强制要求同时加密**（安全不变量：密钥绝不明文进入同步通道）；自动同步恒不携带凭据
- 🚫 **自动同步智能跳过加密快照**：远端最新快照为加密 → 自动同步无密码无法解密，记录 `skipReason='encrypted'` 整体跳过（不误判失败），提示走手动输入密码同步
- ⚙️ **同步配置保存路由（sync/config）**：UI 表单自动保存 /「保存配置」按钮落盘同步通道配置，凭据走 DSH credentials 槽位；WebDAV `username` 留空时从持久化配置自动回填（挂载/刷新后不再因空用户名失败）
- ⏱️ **WebDAV 通道独立超时**：单请求放宽至 120s（适配坚果云等慢速 WebDAV 上传大快照/读写索引），错误消息携带实际毫秒数便于判断
- 🐛 **修复导入「解锁加密备份」阶段渲染让位**：decrypt-archive 阶段发生时不再停留在文件选择页，正确显示密码输入界面（import-decrypt-archive-render 回归）

### Highlights (en)

- 🔐 **Encrypted snapshot sync**: on manual push, the whole sync snapshot payload can be **encrypted with AES-256-GCM** before upload (`manifest.encrypted=true`); a password is asked on pull / one-click sync to decrypt — kept in memory only, never persisted or logged
- 🛡️ **Credentials may travel with the sync channel (opt-in)**: manual push can export real credential values (`includeSecrets`) but **requires encryption at the same time** (security invariant: secrets never enter the sync channel in plaintext); auto-sync never carries credentials
- 🚫 **Auto-sync skips encrypted snapshots**: when the remote latest snapshot is encrypted and no password is available, the sync records `skipReason='encrypted'` and skips the whole run (not a failure), prompting manual password-based sync
- ⚙️ **Sync config save route (`sync/config`)**: the UI autosaves / the "Save config" button persists channel config; credentials go to DSH credential slots; empty WebDAV `username` is backfilled from persisted config after mount/refresh
- ⏱️ **WebDAV channel timeout**: per-request timeout widened to 120s (for slow WebDAV like Jianguoyun uploading large snapshots / index I/O); error messages carry the actual milliseconds
- 🐛 **Fix import "unlock encrypted backup" step rendering**: the decrypt-archive stage now correctly shows the password input instead of staying on the file-selection page (import-decrypt-archive-render regression)

## 历史缺口 / History gap

- 更早的 `v0.1.1`–`v0.1.32` 未逐版记录在此文件（逐版条目自 `v0.1.33` 起）；那段时间的变更请查 git tag 与提交历史。
- Versions `v0.1.1`–`v0.1.32` were not recorded per release in this file (per-version entries start at `v0.1.33`); see the git tags and commit history for that period.
