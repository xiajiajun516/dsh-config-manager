# 30 个 DSH 插件持久化数据与 `dsh.dataDirs` 适配审查

> 审查日期：2026-12-15。范围：任务提供的 30 个公开仓库（Tier 1/2/3 各 10 个）。
> 只读调查：未修改任何插件源码，未提交 PR，未创建 Issue。
> 方法：GitHub API 校验仓库存在与元数据（30/30 取得默认分支、star、最近推送时间）；浅克隆到临时目录后扫描 `package.json` / `cordis.patch.yml` 与源码中的路径、写盘和存储实现；逐仓库阅读关键存储模块；`README` 仅作交叉印证，不单独作为证据。证据位置均指被审查仓库内的相对路径与行号。

## 1. 统计摘要

| 项 | 数量 |
|---|---|
| 实际有效仓库 | **30 / 30**（全部存在、非归档；除 `csyangwen/dsh-memory-evolve` 最近推送为 2026-10-29 外，其余均在 2026-11/12 有推送） |
| 确认为 DSH 插件 | **30 / 30**（含根包为 DSH 发行版/Profile bundle、插件在子包的情况，见总表） |
| 已声明 `dsh.dataDirs` | **1**：`elysia395/dsh-wallpaper-engine`（离线校验 OK，11 个有效区域） |
| **A 类**（强烈建议适配） | **11** |
| **B 类**（建议适配） | **8** |
| **C 类**（需进一步调查 / 当前协议难以表达） | **3** |
| **D 类**（没有必要适配） | **8** |

分类口径：

- **A**：存在重要的用户持久化数据，丢失后需要重新创建。
- **B**：存在有价值的用户配置或数据，但迁移价值相对有限，或只有部分可迁移。
- **C**：数据有价值但位于工作区级/协议 v1 无法用主目录相对路径表达，需要工作区级方案或协议演进。
- **D**：没有值得迁移的数据，或数据完全可以重新生成（缓存、模型/运行时、token 等）。

## 2. 共性发现（影响协议与后续联系）

1. **绝大多数插件把数据放在 `$DSH_HOME/<插件名>/` 下**（默认 `~/.dsh/<插件名>/`），而不是 OS 主目录顶层。`dsh.dataDirs` v1 的 `path` 只能相对 **OS 主目录**解析，因此这些路径在 `DSH_HOME` 非默认时无法直接表达。
   - 可行写法（本次给 DS-Bot 的示例已采用）：用 `backup: "skip"` 的容器声明 `.dsh` 并在容器上写 `env: ["DSH_HOME"]`，真正的数据放在 `children` 里；若数据根本身有环境变量（如 `MNEMON_DATA_DIR`、`DSH_PET_DATA_DIR`、`JAILBREAK_WORKFLOW_DATA_DIR`、`DSH_WE_DATA_DIR`、`DSH_BLENDER_HOME`、`WCU_EXPERIENCE_DIR`），可直接用 `env` + `path` 兜底。
   - **协议级建议**：考虑给 `dsh.dataDirs` 增加 `dshHome` 根（或约定 `$DSH_HOME/plugin-data/<pkg>/` 预留根），否则大量 DSH 插件都需要「容器 + env + children」的绕行写法。这也应作为向作者确认的问题之一。
2. **OS 主目录顶层的独立目录（如 `~/.mnemon`、`~/.dsh-wallpaper-engine`）是 v1 最顺的表达**；`elysia395/dsh-wallpaper-engine` 已用这种形式完成声明，可作为参考实现。
3. **敏感数据必须显式排除**：已确认含凭据/密钥的文件/目录包括 DS-Bot 的 `bot/secrets.json` 与 `.credentials.yaml`、`ds-harness-remote` 的 `device.key`/`server-credentials.json`/`host-pairing.json`、`dsh-browser` 的 `~/.dsh/ext-bridge-token`、`dsh-bili-scroll` 的 `bili-duty/bili_credential.json`、`dsh-computer-use-win` 的 `agent-browser/` 浏览器 profile、`dsh-mobile` 的 `mobile-push/` 与设备状态、`dsh-im` 通道凭据（待确认）。这些不应进入普通备份。
4. **workspace 级数据（3 个 C 类）**：`dsh-agent-teams` 的 `.agent-teams/`、`dsh-game-studio` 的游戏项目、`oh-story-dsh` 的小说/剧集项目都在用户工作区目录内，不属于主目录级插件数据；`dsh.dataDirs` v1 不适用，需要工作区/项目级迁移方案。
5. **纯缓存/运行时/工具链**（D 类为主）：`dsh-vision-toolkit` 的 `$DSH_HOME/cache/dsh-vision-toolkit`、`dsh-ops` 的 `$DSH_HOME/dsh-ops`、`dsh-context` 的三个缓存 JSON、`dsh-genui` / `dsh-worktable` 的 `localStorage`、`dsh-vision-router` 的响应内存缓存与工作区内 `artifacts/` 都可以重建或不具备迁移价值。
6. **多个插件的部分状态只存在浏览器 `localStorage`**（genui 的交互状态、worktable 的布局/项目视图、drawai 的 creator center、memory-evolve 的部分 UI 偏好、tavern 的看图偏好等）。`dsh.dataDirs` 不能声明 `localStorage`（本仓 `docs/known-issues/known-limits.md` 已记 localStorage 不随迁移），这部分无法通过本协议覆盖。

## 3. 总表

| Repository | Plugin | Valid | Data Exists | Data Paths | Data Types | Migration Value | Sensitive Data | Recommendation | Evidence | Reason |
|---|---|---|---|---|---|---|---|---|---|---|
| [Fei-Craft/DS-Bot](https://github.com/Fei-Craft/DS-Bot) | `ds-bot` 0.4.13（另有 Desktop App） | 是 | 是 | `<DSH_HOME>/bot/`（`state.json`、`memory/`、`ledger/`、`coordination.sqlite`、`im/`、`connectors/`、`learning/`、`plugin-data/`、`browser-profiles/`、`avatars/`、`backgrounds/` 等）；`<DSH_HOME>/sessions/`、`credentials/` 由宿主管理 | JSON 团队/配置、SQLite、JSONL 记忆/台账/审计、二进制资产与浏览器配置 | 高 | 是：`bot/secrets.json`、`.env`、`api-tokens.json`、`browser-profiles/*/cookies.json`、`credentials/`、`.credentials.yaml` | **A** | `ds-bot/index.js:113`（`home = config.home ?? join(dshHome, 'bot')`）；`ds-bot/src/host/storage-manifest.js:1-3,38-500`；`ds-bot/src/host/chat-index.js:316`；`ds-bot/package.json` 含 `dsh.bundle/client` | 核心团队数据都在 bot-home，包含用户长期记忆、台账、浏览器状态与自定义资产；已有本仓 issue #4061 |
| [elysia395/dsh-wallpaper-engine](https://github.com/elysia395/dsh-wallpaper-engine) | `dsh-plugin-wallpaper-engine` 1.5.4 | 是 | 是 | `~/.dsh-wallpaper-engine/`（`config.json`、`fontsets/`、`glass-presets/`、`avatars/`、`mascot/`、`overrides/`、`live-frames/`、`thinking/`、`web-storage/`、`uploads/`、`cache/`）；`DSH_WE_DATA_DIR` 覆盖根，`DSH_WE_UPLOAD_DIR`/config `uploadDir` 可改上传目录 | JSON 配置、字体/头像/贴图/上传素材、缓存 | 高 | 未发现凭据（配置 + 媒体；上传内容由用户负责） | **A（已适配）** | `package.json` 的 `dsh.dataDirsVersion: 1` + `dsh.dataDirs`（离线校验 11 个有效区域）；`lib/kernel/data-dir.js:18-37`；`src/client.js:39` | 已经自行声明并被本仓离线校验通过；作为参考实现，无需再催 |
| [MeteorNOX/DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget) | `dsh-whale-widget` 0.4.3 | 是 | 是 | `$DSH_HOME/.dshw-size.json`、`.dshw-usage.json`、`.dshw-turn.json`、`.dshw-bubble.json`、`.dshw-api.json`、`.dshw-usage-archive.json`、`.dshw-codex.json`；`$DSH_HOME/whale-roles/`、`$DSH_HOME/whale-audio/` | JSON 外观/记账/预算/自定义模型、音频与角色图片、聚合缓存 | 高 | 否/低：`.dshw-api.json` 只存凭据名与配置（`lib/index.js:156` 明说密钥走 DSH 凭据，不存明文）；账本按 key 指纹分本 | **A** | `lib/index.js:24,94,103,157-162,475-485,1494-1495,1837`；`README.md:140-151` | 真实写盘的用户数据：外观、消费账本与余额校正、自定义模块/音效/外观与角色素材，丢失需要重建 |
| [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) | `dsh-pet` 0.4.14 | 是 | 是 | `$DSH_HOME/dsh-pet/`：`main-config.jsonc`、`pet/*-config.json(c)`、`memory.json`、`todos.json`、`notes.json`、`logs.txt`；桌面端 Electron userData 另有日志/缓存 | JSONC 配置、用户宠物定义、聊天记忆/待办/便签 JSON、日志 | 高 | 否/低（LLM 调用走 DSH 凭据；配置中未见明文密钥） | **A** | `dsh-pet/src/host/dsh-home.ts:7-39`；`dsh-pet/src/host/config/constants.ts:85-94`；`dsh-pet/src/host/index.ts:113,117`；`dsh-pet/src/host/plugin/chat-memory.ts:118`；`dsh-pet/src/host/plugin/setup.ts:112`；`dsh-pet/src/host/pet-data-location.ts:17-21,73-86` | 用户定制宠物、AI 聊天记忆、待办与便签都是需要长期保留的数据；`DSH_PET_DATA_DIR` 可直接作为 `env` 覆盖根 |
| [T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) | `dsh-ops` 0.5.8 | 是 | 仅缓存/运行产物 | `$DSH_HOME/dsh-ops/`（`bash-ipc/`、`shells/<name>/<version>`、`index-cache`、`pending/`）；`$DSH_HOME/ops-spill-ledger.jsonl`；用户设置走 DSH 设置 | 工具链供应、运行缓存、待清理诊断记录、JSONL 台账 | 低 | 否（无确认凭据；诊断可能含本机路径） | **D** | `src/bash-ipc.ts:34,224`；`src/cli/pending-scratch.ts:1-22`；`src/cli/provision-shells.ts:391`；`src/shells/spill-ledger.ts:12`；`src/cli/report.ts:41-47` | 都是可重新供应/重建的工具与缓存；没有值得迁移的持久用户数据 |
| [omdsh-dev/DSH-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar) | `dsh-better-sidebar` 0.35.1 | 是 | 是 | `$DSH_HOME/better-sidebar-data/clues/workspaces/<workspaceId>/state.json` 与 `snapshots/<id>.meta.json` / `.content.json`；UI 状态在 `localStorage` | 线索/收藏/包/pins/bindings JSON 与快照内容 | 中 | 可能：快照保存工作区文件内容，可能含敏感文件内容；UI 偏好与关闭态 | **B** | `src/clues/index.ts:53-54,96-100`；`src/clues/store.ts:2-11,81-85,407-421`；`src/client/shell/state.ts:708` | 精心整理的用户线索库与快照值得声明，但并非核心业务数据；需确认是否整库迁移 |
| [liguobao/ds-harness-remote](https://github.com/liguobao/ds-harness-remote) | `ds-harness-remote` 0.6.11 | 是 | 仅身份/配对/日志 | `$DSH_HOME/ds-harness-remote/`：`device.json`、`device.key`、`trusted-peers.json`、`server-credentials.json`、`authorization-generation.json`、`host-pairing.json`、`pairing-host-only.json`；`$DSH_HOME/logs/ds-harness-remote/<profile>.log`；`DSH_REMOTE_STORAGE_HOME` 可换存放根 | 设备身份与私钥、配对/信任关系、服务端凭据、日志、ACP 进程缓存 | 低 | 是：`device.key`、`server-credentials.json`、`trusted-peers.json`、`host-pairing.json` | **D** | `packages/plugin/src/identity-store.ts:79,88-89,101-123,532`；`packages/plugin/src/host-log-store.ts:48-54` | 不应把设备密钥/配对凭据纳入普通备份；没有其他值得迁移的用户数据，换机应重新配对 |
| [xmanrui/dsh-im](https://github.com/xmanrui/dsh-im) | `@xmanrui/dsh-im` 5.14.1 | 是 | 是 | `$DSH_HOME/integrations/dsh-<channel>/`（feishu/qq/wecom/wecom-app/dingtalk/office/slack/matrix 等）：`bots/<botId>/state.json`、`state.json`、`group-history.sqlite`、`general-settings.json`、附件；`$DSH_HOME/integrations/dsh-im/sidebar-settings.json` | SQLite 群聊历史、附件、JSON 绑定/通道状态与设置 | 高 | 可能：通道凭据由 DSH 配置/凭据管理，state-store 未见密钥字段（需确认）；聊天内容与附件本身敏感 | **A** | `plugin-src/host/channels/feishu/production.mjs:89-95`；`plugin-src/host/channels/qq/production.mjs:39-40`；`src/channels/shared/group-history-store.mjs:84,143`；`plugin-src/host/sidebar-settings.mjs:89` | 长期群聊历史、附件与绑定关系是用户数据，丢失难以从 IM 平台重新取回；需按通道声明并排除凭据 |
| [NanmiCoder/dsh-agent-teams](https://github.com/NanmiCoder/dsh-agent-teams) | `@nanmicoder/dsh-agent-teams` 0.1.34 | 是 | 是（工作区级） | `<workspace>/.agent-teams/<teamId>/team.json`、`inbox/*.jsonl`（默认 stateDir `.agent-teams`）；面板布局在 `localStorage` | JSON 团队状态、JSONL 邮箱、localStorage 布局 | 中（随工作区项目） | 否/低（消息内容可能敏感） | **C** | `src/state.ts:4-6`；`src/index.ts:65`；`src/client/ActivityPanel.tsx:117` | 数据位于用户工作区，不在主目录；`dsh.dataDirs` v1 无法表达工作区相对路径，需要工作区级迁移方案 |
| [Minglink/dsh-jailbreak-workflow](https://github.com/Minglink/dsh-jailbreak-workflow) | `@minglink/dsh-jailbreak-workflow` 1.3.0 | 是 | 是 | `~/.dsh/jailbreak-workflow/`（`dataDir` 默认，`JAILBREAK_WORKFLOW_DATA_DIR` 可覆盖）：`workflows/`、`templates/nodes/`、`versions/`、`assets/`、`memories/`、`memory-versions/`、`runs/`、`.pack/`；模型缓存 `~/.config/dsh-jailbreak-workflow/<sha>` | 工作流 JSON 图、节点模板、版本、记忆 skill、资料、运行记录、缓存 | 高 | 否/低（无确认密钥；运行产物/记忆可能含用户内容） | **A** | `src/host/store/repository.ts:205-206,295`；`src/host/store/paths.ts:68-160`；`src/host/runs/store.ts:26`；`src/universal/runtime.ts:54,155`；`src/host/models/catalog.ts:36-37` | 用户编排的工作流、记忆、资料与运行记录是核心持久数据；`JAILBREAK_WORKFLOW_DATA_DIR` 可直接 env 覆盖根 |
| [bowenliang123/dsh-context](https://github.com/bowenliang123/dsh-context) | `dsh-context` 0.95.3 | 是 | 仅缓存 | `$DSH_HOME/storages/dsh-context/`：`price-book.vX.json`、`overview-cache.v3`、`recoms.vX.json`；视图偏好 `localStorage` | 价格表/概览/推荐缓存 JSON | 低 | 否 | **D** | `src/host/storage.ts:5-12`；`src/host/catalog.ts:25`；`src/host/overviewCache.ts:13`；`src/host/recoms.ts:14` | 只有可重建缓存；用户偏好未落盘为插件文件 |
| [shanliuling/dsh-image-gen](https://github.com/shanliuling/dsh-image-gen) | `dsh-image-gen` 0.13.0 | 是 | 是 | `$DSH_HOME/image-gen/vault/`（内容寻址原图）；`$DSH_HOME/cache/attachments/request-images`（缓存）；`$DSH_HOME/cache/dsh-image-gen/inspiration/`（灵感图缓存）；DSH 附件对象 `$DSH_HOME/attachments/v1/objects`；收藏/偏好 `localStorage` | 图片原图库（内容寻址）、缓存图片、localStorage 偏好 | 中高 | 否/低（用户图片本身可能私密，无凭据） | **A** | `src/vault-store.ts:35-48,60-84`；`src/request-cache.ts:44-46`；`src/inspiration-route.ts:249-259`；`src/storage-stats.ts:28-30`；`src/client/inspiration-view.tsx:29` | vault 是默认开启的内容寻址原图库，丢失原图不可重建；缓存与灵感图可重建，不应一并声明 |
| [flizzywine/dsh-tavern](https://github.com/flizzywine/dsh-tavern) | `dsh-profile-tavern` 3.7.0（含 `dsh-tavern` 1.5.5） | 是 | 是 | `$DSH_HOME/profile-data/tavern/`（`data/`：聊天/存档/人物卡/预设等；`sessions/`、`plugins/`、`cache/`）；`$DSH_HOME/profile-bridge/` 安装辅助状态；其 Profile bundle 在 `$DSH_HOME/profiles/tavern` | 聊天/存档/人物卡/世界书/预设/插件等 JSON 与媒体、缓存 | 高 | 待确认：可能含模型 API 配置；聊天内容高度私密，需确认并排除凭据 | **A** | `tavern-plugin/packages/dsh-tavern/index.js:109`；`tavern-plugin/packages/dsh-tavern/lib/installation.mjs:54-55,93,105`；`tavern-plugin/packages/dsh-tavern/lib/state.mjs:68-75`；`android/native/device-smoke.mjs:19,156` | 大量用户创作内容（角色卡、存档、聊天记录）；迁移价值最高；数据在 profile-data 而非主目录顶层 |
| [ysr666/dsh-vision-router](https://github.com/ysr666/dsh-vision-router) | `dsh-vision-router` 3.6.2 | 是 | 无（仅工作区 artifacts 与内存缓存） | 响应缓存为进程内 TTL（无落盘）；工具产物在 `<workspace>/.dsh-vision-router/artifacts/`；设置走 DSH settings 与 `localStorage` | 响应缓存、工作区产物 | 低 | 否 | **D** | `src/index.js:304,779-782`；`src/lib/adversarial-hardening.js:8,59`；`src/lib/dsh-home.js:10-13` | 主目录内没有持久用户数据；工作区 artifacts 属项目产物，设置由宿主/设置分区负责 |
| [liangmianya/dsh-synapse](https://github.com/liangmianya/dsh-synapse) | `dsh-synapse` 0.5.13 | 是 | 是 | `$DSH_HOME/synapse/workspaces.json`（由 `dshHomePath('synapse/workspaces.json')` 配置；另有 `.v4-backup`/`.projection-v2-backup`）；偏好 `localStorage` | 工作区/会话线的持久画布状态 JSON（含会话投影） | 中 | 待确认：投影中包含会话/线程内容，可能私密 | **B** | `cordis.patch.yml:8`；`index.js:50-52,406-427,1151-1156` | 用户整理的画布与自动会话投影有价值，但投影可从 DSH sessions 重建一部分；值得声明 |
| [omdsh-dev/dsh-mnemon](https://github.com/omdsh-dev/dsh-mnemon) | `dsh-mnemon` 0.5.69 | 是 | 是 | `~/.mnemon/`（`MNEMON_DATA_DIR` 可覆盖根）：`runtime/`、`data/`、`documents/`、`skills/`（排除 `skills/market` 市场缓存）；`workspaces/<sha>/…`（集中存储按工作区隔离）；自定义 Provider 状态（如 `mnemon.db`）在工作区/数据根下 | 运行时记忆、记忆数据、文档、技能库、Provider 状态（SQLite/JSON/JSONL）、工作区隔离目录 | 高 | 否/待确认：记忆内容高度私密；Provider 外部凭据是否落在数据根需确认 | **A** | `src/host/config/paths.ts:33-37`；`plugins/dsh-mnemon-source-runtime/src/contracts.ts:146`；`plugins/dsh-mnemon-source-documents/src/contracts.ts:73`；`plugins/dsh-mnemon-source-memory-spaces/src/contracts.ts:602`；`docs/zh-CN/reference/configuration.md` | 长期记忆、文档、技能与 Provider 状态都是核心用户数据；已有本仓 issue #846 |
| [omdsh-dev/dsh-genui](https://github.com/omdsh-dev/dsh-genui) | `@changfenhuang/dsh-genui` 0.18.2 | 是 | 仅 localStorage | 无宿主文件写入；交互/成就/面板状态存浏览器 `localStorage`（`dsh.genui.interaction` 等）；内容本身在 DSH 会话里 | localStorage JSON | 低 | 否 | **D** | `src/client/achievement-store.ts:31`；`src/client/interaction-store.ts:46`；`src/client/panel-store.ts:132`；`src/plugin/index.ts:23-24` | 没有主目录落盘数据；localStorage 不受 `dsh.dataDirs` 覆盖 |
| [Alice-Marx/dsh-model-router](https://github.com/Alice-Marx/dsh-model-router) | `@ljwei-stak/dsh-model-route-bot` 0.87.0（另有纯路由版） | 是 | 是 | `$DSH_HOME/model-router/`：`state.json`（路由/核算/订阅额度/通知）、`orchestration.sqlite`、Bot 绑定/私有资料库/例行任务账本；已配置的 Bot home 保留上游对话、记忆、浏览器状态与团队文件 | JSON/SQLite 路由状态与账本、Bot 对话/记忆/浏览器状态、私有资料库 | 高 | 是：Bot home 可能含凭据/配对与私有资料；provider 凭据由 Host 凭据服务保存；路由 state 不存密钥（`router-state.mjs:4`） | **A** | `README.zh.md:298`；`.dsh-plugin/shared/router-state.mjs:1-13,29-40`；`.dsh-plugin/bot-product.mjs:103` | 完整 Bot 版有长期对话、记忆、私有资料库与路由账本；需要同时声明 `model-router` 与 Bot home，并排除凭据 |
| [csyangwen/dsh-memory-evolve](https://github.com/csyangwen/dsh-memory-evolve) | `dsh-memory-evolve` 0.1.0 | 是 | 是 | `$DSH_HOME/memories/`（默认 `memoryDir`）：`MEMORY.md`、`USER.md`、`MEMORY-archive.md`、`USER-archive.md`、`SUGGESTIONS.jsonl`、`plugin-state.json`、`session-bookmarks.json`、`canvas/boards.json`、`coi/`、`broadcast/`、`session-orch/`、`advisor/records.jsonl` 等；`skillDir` 默认 `~/.agents/skills` | Markdown 记忆/用户画像、JSONL 记录与建议、JSON 画板/书签/状态、评审记录 | 高 | 否/待确认：记忆与评审内容私密；无确认密钥 | **A** | `lib/index.js:450-453,513-515,797-803`；`lib/bookmarks.js:39`；`lib/canvas.js:61`；`lib/advisor/index.js:20`；`lib/index.js:113`（`memoryDir: null` 默认） | 长期记忆、待办/笔记、书签、画板等直接塑造用户 AI 体验的数据；`memoryDir` 可配置，需按默认值与自定义值确认 |
| [Anionex/dsh-vision-toolkit](https://github.com/Anionex/dsh-vision-toolkit) | `@anionex/dsh-vision-toolkit` 0.1.55 | 是 | 仅缓存 | `$DSH_HOME/cache/dsh-vision-toolkit`（runtime 与 Web 支持缓存）；工作区内插件产物；配置走 DSH settings | 下载的运行时/支持文件缓存、工作区产物 | 低 | 否 | **D** | `src/runtime-install.ts:883-888`；`src/paths.ts:20-42`；`src/plugin-update.ts:459` | 唯一的主目录数据是可重建缓存；用户设置已由 DSH 设置分区覆盖 |
| [sixtysevenlf/dsh-blender-plugin](https://github.com/sixtysevenlf/dsh-blender-plugin) | `dsh-blender-plugin` 3.1.0-alpha.1 | 是 | 是 | `DSH_BLENDER_HOME` → `$DSH_HOME/dsh-blender` → `~/.dsh/dsh-blender`：`logs/`、`state/`、`jobs/`、`sessions/`、`queue/`、`cache/`、`vision/`；旧配置 `~/.dsh/dsh-blender.config.json`；staging `~/.dsh/dsh-blender-rt` | 配置、队列/作业/会话状态、日志、视觉模型/venv、缓存 | 中 | 否/待确认：配置可能含本机服务设置；无确认密钥 | **B** | `runtime/home.ts:4-28`；`src/host/dnn-home.ts:5-30`；`runtime/config/load.ts:66`；`runtime/staging.ts:96` | 配置与作业/会话记录有价值；`cache/`、`vision/` 与 staging 体积大且可重建，需排除 |
| [c1overzz/dsh-bili-scroll](https://github.com/c1overzz/dsh-bili-scroll) | `dsh-bili-scroll` 2.5.3 | 是 | 是 | `$DSH_HOME/bili-duty/`：`config.json`、`bili_credential.json`、`mcp_server.py`、`duty.md`、`seen.md`、`dm-deliveries.jsonl`、`out/`、`duty.log` | 配置 JSON、Bilibili 凭据 JSON、状态/Markdown/日志/输出 | 中 | 是：`bili_credential.json`（Bilibili 登录凭据，必须排除） | **B** | `lib/state.mjs:36-49`；`index.js:13-14,202,576,848-853,2515` | 配置与已见/已投递历史有一定迁移价值；但含有登录凭据，需显式排除后才可纳入备份 |
| [omdsh-dev/dsh-browser](https://github.com/omdsh-dev/dsh-browser) | `dsh-browser` 0.1.9（插件在其子包 `@yuxianglin/dsh-bridge-browser`） | 是（仓库为 DSH 浏览器发行版，子包是 DSH 插件） | 仅 token 与本地状态 | `~/.dsh/ext-bridge-token`（0600，桥接 token）；native-host 状态在安装目录；会话工作区目录由配置决定（工作区级）；扩展主题在 `localStorage` | 密钥 token、host 运行状态、工作区目录 | 低 | 是：`ext-bridge-token` 是访问凭据 | **D** | `packages/browser/bridge-browser/src/token.ts:18,46-52,72-78`；`native-host/host.mjs:53-74`；`packages/browser/bridge-browser/src/session-workspace.ts:26-55` | 主目录数据只有访问 token，不应备份；无其他值得迁移的用户数据 |
| [Yu-tao-Li/dsh-computer-use-win](https://github.com/Yu-tao-Li/dsh-computer-use-win) | `dsh-computer-use-win` 0.6.11 | 是 | 是 | `$DSH_HOME/dsh-computer-use-win/`（旧路径 `%LOCALAPPDATA%/dsh-computer-use-win`）：`experience/`（`apps/` 笔记、`calls.jsonl`、`traces.jsonl`、`learning-state.json`）、`agent-browser/`、`browser-extension/`、`downloads/` | 自我学习笔记/调用记录、浏览器 profile/扩展、下载 | 中 | 是：`agent-browser` 的浏览器 cookies/登录态；`experience/` 笔记含操作习惯 | **B** | `mcp/data-paths.mjs:7-20`；`mcp/experience.mjs:48-54`；`mcp/browser-bidi.mjs:385`；`mcp/browser-extension-install.mjs:61-62`；`mcp/browser.mjs:3019` | `experience/` 自我学习笔记值得迁移；浏览器 profile 与下载应排除/敏感处理；`WCU_EXPERIENCE_DIR` 可覆盖笔记根 |
| [saya-ch/dsh-mobile](https://github.com/saya-ch/dsh-mobile) | `dsh-mobile` 0.9.17 | 是 | 是 | `$DSH_HOME/mobile-access/`（设备/状态文件及其同目录 `extensions/`、`mobile.css/js`、`mobile-push/`（`push-state.json`、`apns-config.json`、`apns-registrations.json`）、`remote/` 等） | 设备/推送配置与密钥、本地扩展、客户端偏好、状态 JSON | 中 | 是：推送密钥/设备状态/配对凭据（`mobile-push/`） | **B** | `src/cli.ts:52-60`；`src/config.ts:479-499`；`src/plugin.ts:826-828,1231,1577,1667,1744,1855` | 扩展与偏好可带走；配对、设备与推送密钥应重新建立，需排除 |
| [fourzkw/dsh-drawai](https://github.com/fourzkw/dsh-drawai) | `dsh-drawai` 0.5.5 | 是 | 部分 | `~/.dsh/drawai-style-reference-frames/`（风格参考帧集合，`DRAWAI_STYLE_FRAMES_DIR` / `DRAWAI_STYLE_REFERENCE_DIR`）；`~/.dsh/drawai-assets/`（素材包）；`~/.dsh/drawai-ffmpeg/<platform-arch>/`；`~/.dsh/drawai-video-runtime/<key>/`；工作区 `.drawai-cache/drawing-tasks`；creator center 在 `localStorage` | 用户/官方风格参考帧、下载素材包、运行时与 FFmpeg 缓存、画板缓存 | 中 | 否/低 | **B** | `src/motion/style-reference-store.js:38-56`；`src/index.js:7939`；`src/motion/asset-pack.js:6`；`src/ffmpeg-manager.js:11`；`src/motion/video-runtime.js:38`；`src/drawing-tasks.js:25`；`src/creator-bridge.js:10` | 用户自定义风格参考帧有迁移价值；其余多为可重建缓存/运行时；图稿本体在用户工作区 |
| [Aisland-SJL/dsh-worktable](https://github.com/Aisland-SJL/dsh-worktable) | `dsh-worktable` 0.6.4（插件包在 `01_content/`） | 是 | 仅 localStorage / 用户文件 | 无插件自有主目录数据；视图/项目/布局/通知确认等存浏览器 `localStorage`（`dsh.worktable.*`）；宿主仅读 DSH 的 `storages/workspace.json`，写操作是用户通过 API 编辑自己的工作区文件 | localStorage JSON、用户工作区文件 | 低 | 否 | **D** | `01_content/src/client/index.tsx:130,881,907`；`04_test/arrow-mini.cjs:29`；`01_content/src/index.ts:541-564` | 没有插件自有持久数据可声明；localStorage 不可迁移，工作区文件属于用户项目 |
| [ZSeven-W/dsh-game-studio](https://github.com/ZSeven-W/dsh-game-studio) | `@zseven-w/dsh-game-studio` 0.1.0-rc.10 | 是 | 是（工作区级） | 游戏项目、导出、试玩记录在用户工作区目录；`DSH_GAME_STUDIO_ROOT` 环境变量（`src/playtest.ts:142`）；开发安装脚本写 `~/.dsh-game-studio/repo-root`（仅开发注册，不是用户数据）；前端最高分 `localStorage` | 游戏项目/构建产物/试玩记录（工作区文件） | 中（随工作区） | 否/低 | **C** | `src/mcp-server.ts:99-134`；`src/playtest.ts:142-143`；`scripts/install-hosts.mjs:239`；`template/voxel/game.js:479` | 项目在用户工作区，不在主目录；`dsh.dataDirs` v1 无法表达，需工作区级方案 |
| [zenstory-ai/oh-story-dsh](https://github.com/zenstory-ai/oh-story-dsh) | `@oh-story/dsh` 0.1.33（插件在 `packages/dsh-plugin/`） | 是（monorepo，插件为子包） | 是（工作区级） | 小说/短剧/游戏/视频项目都在用户工作区目录（`正文/大纲/设定/追踪/对标/参考资料/拆文库/扫榜/封面`、`输入/项目开发/设定集/剧集/交付/创作者决策/审查` 等）；没有发现主目录插件数据 | 小说/剧集/设定/大纲等用户创作文件（工作区） | 中（随工作区） | 否/低 | **C** | `packages/dsh-plugin/src/creative-paths.ts:1-11,81-101` | 创作内容在用户工作区，不是主目录级插件数据；`dsh.dataDirs` v1 不适用 |
| [ranxianglei/billion-context](https://github.com/ranxianglei/billion-context) | `billion-context` 0.1.219 | 是 | 是 | `~/.config/billion-context/billion-context.json`（`XDG_CONFIG_HOME`）；`~/.local/share/billion-context/sessions/`（`XDG_DATA_HOME`；`index.db` + 每会话 JSON + CCR stores；`BILI_SESSIONS_DIR` 可重定位） | 用户编辑的 JSONC 配置、SQLite 索引、每会话压缩状态 JSON | 中 | 待确认：配置可能含服务/环境设置；会话内容敏感；未见明文密钥证据 | **B** | `src/paths.ts:8-24,36-38,79-83,126-153`；`README.zh-CN.md:511`（明确「会话文件属于用户数据」） | 配置与持久会话状态有价值；会话可按需声明、配置与会话是否都值得整包迁移需作者确认 |

## 4. 最值得优先联系的 10 个插件与建议声明路径

> `elysia395/dsh-wallpaper-engine` 已完成声明，不列入待联系名单。以下路径为相对 OS 主目录的建议值；凡在 `$DSH_HOME` 下且需要跟随 `DSH_HOME` 覆盖的，注明用「容器 + env + children」写法。

| 优先级 | 插件 | 建议声明的 `dsh.dataDirs` 路径（默认位置） | 关键排除项 / 备注 |
|---|---|---|---|
| 1 | **Fei-Craft/DS-Bot** | 容器 `.dsh`（`env: ["DSH_HOME"]`，`backup: "skip"`）→ child `bot`；容器 `.ds-bot`（`env: ["DS_BOT_HOME"]`）→ child `bot`；两容器均 `allowOutsideHome: true` 且带 `id` | 排除 `logs`、`state.lock`、`chat-index.sqlite*`、`usage.sqlite*`、`secrets.json`、`.env`、`api-tokens.json`、`secret-refs`、`secret-files`、`browser-profiles/*/cookies.json`；issue #4061 已提交 |
| 2 | **MeteorNOX/DeepSeek-Balance-Whale-Widget** | `~/.dsh/.dshw-size.json`、`.dshw-usage.json`、`.dshw-usage-archive.json`、`.dshw-bubble.json`、`.dshw-api.json`、`.dshw-turn.json`；目录 `.dsh/whale-roles`、`.dsh/whale-audio`（`$DSH_HOME` 默认 `.dsh`，覆盖时用容器 + env） | 排除/不声明 `.dshw-codex.json`（聚合缓存）与旧备份 `.dshw-usage.json.before-recharge-fix.bak`；文件级 path 是否受支持需确认 |
| 3 | **PC2005-cloud/dsh-pet** | `.dsh/dsh-pet`（`env: ["DSH_PET_DATA_DIR"]`，兜底 `.dsh/dsh-pet`） | 可排除 `logs.txt`；宠物配置、`memory.json`、`todos.json`、`notes.json` 保留 |
| 4 | **xmanrui/dsh-im** | `$DSH_HOME/integrations/dsh-im`（侧边栏设置）与已启用通道的 `integrations/dsh-<channel>`（如 `dsh-feishu`、`dsh-qq`、`dsh-wecom` 等）；`$DSH_HOME` 覆盖时用容器 + env | 排除各通道凭据/登录态（如存在）；需要作者确认通道目录是固定列表还是可变，以及 `group-history.sqlite` 是否应整库迁移 |
| 5 | **Minglink/dsh-jailbreak-workflow** | `.dsh/jailbreak-workflow`（`env: ["JAILBREAK_WORKFLOW_DATA_DIR"]` 指向 dataDir 根） | 排除 `.pack/` 暂存；模型缓存 `~/.config/dsh-jailbreak-workflow` 不声明 |
| 6 | **shanliuling/dsh-image-gen** | `.dsh/image-gen/vault`（主）；`vaultDir` 可配置，自定义时需 `allowOutsideHome` + `id` 或换根说明 | 不声明 `~/.dsh/cache/attachments/request-images`、`~/.dsh/cache/dsh-image-gen/inspiration`；DSH 附件对象由宿主管理 |
| 7 | **flizzywine/dsh-tavern** | `.dsh/profile-data/tavern`（`data/`、`sessions/`、`plugins/`） | 排除 `cache/` 或可重建目录；确认模型 API 配置/凭据是否在 `data/` 内；聊天/人物卡/存档保留 |
| 8 | **Alice-Marx/dsh-model-router** | `.dsh/model-router`（state.json、orchestration.sqlite、资料库/账本）+ 已配置 Bot home（DS Bot 同款 `bot` 目录约定） | 排除 Bot home 中的 secrets/配对/浏览器凭据；确认 Bot home 自定义路径是否需 `env`/`resolve` 或由作者写入声明 |
| 9 | **omdsh-dev/dsh-mnemon** | `.mnemon`（`env: ["MNEMON_DATA_DIR"]`）+ children `runtime`、`data`、`documents`、`skills`（排除 `skills/market`） | `workspace`/`workspaces`/`custom` scopes 与 `<workspace>/.mnemon` 不在 v1 表达范围；issue #846 已提交 |
| 10 | **csyangwen/dsh-memory-evolve** | `.dsh/memories`（默认 `memoryDir`；`memoryDir` 可在配置中自定义） | `skillDir` 的 `~/.agents/skills` 属共享技能目录，不建议当插件数据；若用户把 `memoryDir` 指向工作区需确认 |

**次级候选（B 类但 star 高）**：`omdsh-dev/DSH-better-sidebar`（约 5.5k star，线索库 `$DSH_HOME/better-sidebar-data/clues` 值得单独沟通，但需先确认快照内容边界）；`liangmianya/dsh-synapse`（`$DSH_HOME/synapse/workspaces.json`）。

## 5. 需要向作者确认的问题

通用（适用于所有 A/B 类）：

1. 上面建议的目录、文件与角色（`config` / `assets` / `cache`）是否与当前实际实现一致？是否有只在特定版本或功能开启时才写入的子目录？
2. 哪些文件含 API Key、OAuth Token、密码、Cookie、设备密钥或配对凭据？是否同意用 `exclude` 显式排除，不进入普通备份？
3. 数据根是否随 `DSH_HOME` / 自定义环境变量变化？愿意采用「`backup: "skip"` 容器 + `env` + `children`」的写法，还是希望协议支持 `dshHome` 根（或迁到 `$DSH_HOME/plugin-data/<pkg>/` 预留根）？
4. 对于单个散落文件（如 whale 的 `.dshw-*.json`、synapse 的 `workspaces.json`、billion-context 的 `billion-context.json`），是否确认可以通过文件级 `path` 声明，还是愿意收敛进一个独立目录？
5. 数据体积与文件数（图片、模型、会话、日志）是否适合默认备份？哪些应作为 `cache` 默认跳过？
6. 迁移到另一台机器时，是否有安装级字段/本机标识/绝对路径需要重新定位（参考 DS-Bot 的 `workspaceId` 讨论）？

按插件的特别问题：

- **DS-Bot**：Desktop App 与 DSH 插件版并存时的 `DSH_HOME`/`DS_BOT_HOME` 优先级；`workspace/` 是否随 Bot 数据迁移；`sessions/` 归 DSH 自己管理还是应一并声明；凭据排除清单确认。
- **dsh-pet**：独立模式 `DSH_PET_DATA_DIR` 指向程序根 `data/` 时如何表达；桌面端 Electron userData 是否需要纳入。
- **dsh-im**：通道目录是否按渠道动态生成（如 `slack`、`matrix`）；各通道凭据存放位置；`group-history.sqlite` 中附件是否也落本地；是否需要按需排除聊天内容。
- **dsh-model-router**：完整 Bot 版的 Bot home 默认位置与 `DSH_HOME` 的关系；私有资料库、例行任务账本是否都在 `$DSH_HOME/model-router/`；凭据/配对文件清单。
- **dsh-tavern**：`profile-data/tavern/data` 下真实用户内容布局（chats/cards/saves/plugins/cache）；是否包含模型密钥；`profile-bridge` 安装临时状态是否需要声明。
- **dsh-mnemon**：各 `storageScope`（`workspace`/`workspaces`/`custom`）用户占比；是否愿意先覆盖 `global` + `MNEMON_DATA_DIR`；Provider 外部凭据是否落在数据根。
- **dsh-memory-evolve**：用户自定义 `memoryDir`/`skillDir` 的情况；`~/.agents/skills` 是否属于插件数据；`MEMORY.md`/`USER.md` 的隐私边界。
- **better-sidebar**：`snapshots/` 是否包含完整工作区文件内容；是否应默认排除快照只迁 `state.json`。
- **dsh-image-gen**：`vaultDir` 自定义常见程度；`vault` 是否应与 DSH 附件对象去重；`inspiration` 缓存是否完全不值得迁移。
- **dsh-blender-plugin**：`DSH_BLENDER_HOME` 自定义范围；`vision/`、`cache/`、`staging` 是否全部可重建；旧配置 `~/.dsh/dsh-blender.config.json` 是否仍在使用。
- **dsh-bili-scroll**：`bili_credential.json` 的权限与排除方式；`mcp_server.py`/`out/`/`duty.log` 是否应迁。
- **dsh-computer-use-win**：`agent-browser/` 浏览器 profile 是否明确排除；`experience/` 是否值得跨机迁移；旧 `%LOCALAPPDATA%` 路径用户的比例。
- **dsh-mobile**：`mobile-push/`、设备状态与配对凭据的边界；`extensions/` 与 `mobile.css/js` 是否算用户数据。
- **dsh-drawai**：`drawai-style-reference-frames` 的用户自备内容比例；其余运行时/素材包是否全部可重建。
- **dsh-billion-context**：配置文件是否可能含凭据/密钥；`sessions/` 是否属于需要迁移的长期用户数据；`XDG_*` 重定位下的声明方式。
- **synapse**：`workspaces.json` 中用户自行编辑/隐藏/整理的部分与自动投影部分的比例；是否应整体迁移。
- **workspace 级三插件（agent-teams / game-studio / oh-story-dsh）**：项目数据应由工作区/项目仓库自身负责迁移，还是希望未来有工作区级声明机制？

## 6. 局限与未验证项

- 本次未在真实 DSH 运行时逐个安装并触发各插件的全部写入路径；结论来自源码静态阅读与仓库内测试/脚本证据，不能替代真机行为验证。
- 对「敏感数据」的判断基于源码中出现的文件名、字段与注释；部分插件（如 `dsh-im` 的通道凭据、`dsh-mobile` 的设备状态、`billion-context` 的配置内容）是否含明文凭据标为「待确认」。
- 数据体积/文件数未逐一实测；仅用于判断哪些应排除为 `cache` 的定性依据来自源码注释与 README 描述。
- 本仓 `docs/audits/` 只读历史快照；后续插件若更新存储布局，应以插件最新源码与本仓 `docs/contracts/plugin-data-declaration.md` 为准。
