# 🎒 DSH Config Manager

[![npm version](https://img.shields.io/npm/v/dsh-config-manager?label=npm)](https://www.npmjs.com/package/dsh-config-manager)
[![npm downloads](https://img.shields.io/npm/dm/dsh-config-manager?label=downloads%2Fmonth)](https://www.npmjs.com/package/dsh-config-manager)
[![GitHub stars](https://img.shields.io/github/stars/xiajiajun516/dsh-config-manager?label=stars)](https://github.com/xiajiajun516/dsh-config-manager/stargazers)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/xiajiajun516/dsh-config-manager/blob/main/LICENSE)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-blueviolet)](https://github.com/deepseek-ai/deepseek-harness)
[![DSH support](https://img.shields.io/badge/DSH%20support-%3E%3D0.1.0--rc.6%20%3C0.5.0--0-blueviolet)](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contracts/compat-matrix.md)

**DeepSeek Harness（DSH）配置备份、恢复与迁移插件。**

一键备份、恢复、导出、导入、迁移与同步完整 DSH 配置——设置、模型 / Provider、已安装插件、MCP Servers、Skills、Agent 预设与工作区，在新电脑上一键恢复整套开发环境。

- 🔄 **备份与恢复** DSH 配置与导入前安全快照
- 📦 **导出 / 导入** 便携 ZIP 包，支持 Dry-Run 预览与逐项冲突决策
- ☁️ **Git / WebDAV / S3 / Gist** 跨机配置同步
- ⏰ **定时全量备份**，支持 GFS 保留策略（密钥永不包含）
- 🛒 **内置配置市场**，浏览并一键安装社区分享配置
- 🧳 **从 30 个 AI Agent 导入**（Claude Code / Cursor / Codex / Hermes / Antigravity 等）配置与历史会话
- ↩️ **按回合对话回退**，支持逐文件差异预览与自动救援点

[English](README.md) · [简体中文](README.zh-CN.md)

---

## 这是什么？🤔

DSH 是你的 AI 助手工作台，存着模型配置、插件、技能与工作区。**DSH Config Manager 就是它的「搬家工具」**：

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/migration-flow-zh-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/migration-flow-zh-light.svg" />
  <img alt="迁移流程：电脑 A 一键导出为 dsh-config.zip，再一键导入到电脑 B" src="assets/migration-flow-zh-dark.svg" width="820" />
</picture>

> ⚠️ **安全第一**：默认**不导出**任何密钥（API Key / Token / 密码）。详见 [安全](#安全)。

---

## ✨ 核心亮点

| 图标 | 功能 | 一句话说明 |
|:---:|---|---|
| 🚀 | **一键导出** | 默认勾选推荐分区，打包为带 SHA-256 校验的便携 ZIP（支持逐分区/逐条目调整） |
| 👀 | **先预览再导入** | 迁移前咨询结论 + Dry-Run 预览 + 逐项冲突决策——**绝不偷偷改盘** |
| 🗺️ | **路径自动映射** | 跨系统自动检测失效绝对路径，支持批量前缀替换 |
| 🔒 | **密钥安全** | 默认不含密钥值；可选 scrypt + AES-256-GCM 加密随包迁移凭据 |
| ↩️ | **自动回滚** | 导入前自动快照，失败自动回滚（CLI 与 GUI 均支持） |
| ↺ | **对话回退** | 每回合自动留点：从任意用户消息开新分支继续，可选连工作区文件一起退回 |
| 🔄 | **远程同步** | Git / WebDAV / S3 兼容 / GitHub Gist——同步 2.0 共用 `objects/` 命名空间、冲突工作台与后台版本恢复 |
| ⏰ | **定时全量备份** | 支持 6h / 12h / 24h / 7d 或每周固定时刻，搭配 GFS 分层保留策略 |
| 🛒 | **配置市场** | 官方与社区配置，恒展示供应链警示与逐项内容选择 |
| 🗂️ | **档案 Profiles** | 直接管理 `$DSH_HOME/profiles/<name>`，并支持启动/停止独立实例 |
| 🧳 | **从其它 Agent 导入** | 读取 30 个 AI 编程工具的配置（其中 29 个含历史会话）并翻译导入 |
| 💾 | **空间占用与删除** | 「环境 → 空间」列出全部插件占用；可重建缓存一键勾选，除运行中环境锁外均可逐项删除 |
| 🤖 | **Agent 工具与离线 CLI** | 会话内 5 个模型工具 + 脱离 DSH 运行时独立工作的 `dsh-config-manager` 救援 CLI 与网页控制台 |

---

## 📸 功能截图

| 首页 | 产物库 |
|:---:|:---:|
| ![首页](assets/screenshot-overview-zh.png) | ![产物库](assets/screenshot-backups-zh.png) |

| 同步（四条通道卡） | 环境 · 健康 |
|:---:|:---:|
| ![同步](assets/screenshot-sync-zh.png) | ![环境 · 健康](assets/screenshot-profiles-zh.png) |

---

## 🔄 它是怎么工作的？

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/how-it-works-zh-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/how-it-works-zh-light.svg" />
  <img alt="DSH Config Manager 工作原理：导出、导入与自动回滚、对话回退流程" src="assets/how-it-works-zh-dark.svg" width="860" />
</picture>

---

## 📥 安装

- **在 DSH 界面安装（推荐）**：点击左侧边栏 **插件** → **添加插件** → 输入 `dsh-config-manager`，完成后重启 DSH。
- **使用 CLI 安装**：

```bash
dsh plugin --profile web add dsh-config-manager@latest
```

重启 DSH 后，设置页就会出现「备份与迁移」入口。

---

## 🚀 快速上手（3 分钟体验）

> **界面速览**：一级共 4 页——**首页**、**产物库**、**同步**、**环境**（**健康 / 档案 / 空间**）。导出、导入与市场均以流程面板形式打开，右上角提供 ⌘K 命令面板与快捷菜单。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/quick-start-zh-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/quick-start-zh-light.svg" />
  <img alt="快速上手：电脑 A 导出与电脑 B 导入步骤" src="assets/quick-start-zh-dark.svg" width="860" />
</picture>

---

## 🧩 功能详解

### 📤 导出、导入与预览

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/import-preview-zh-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/import-preview-zh-light.svg" />
  <img alt="导入预览（Dry Run）：18 项设置将更新、6 个插件已安装、2 个待装插件、3 个待补录密钥、1 个待映射路径、2 处冲突" src="assets/import-preview-zh-dark.svg" width="760" />
</picture>

- **只读导出**：生成带清单与 SHA-256 校验的 `dsh-config-<日期>-<随机>.zip`，支持自定义文件名与备注、逐单元勾选，以及可选 **scrypt + AES-256-GCM** 加密（「导出密钥」会自动联动加密）。
- **自定义数据（`customData`）**：按 [`dsh.dataDirs`](https://github.com/xiajiajun516/dsh-data-dirs) 协议在 `$DSH_HOME/dsh-config-manager/custom-data.json` 声明多条独立规则；规则随自身配置导出，跨机导入时提示确认创建且不覆盖已有规则。
- **安全导入**：零写入 Dry-Run + 迁移前咨询 → 冲突逐项裁决（**保留当前 / 使用备份**，支持批量）→ 批量路径前缀映射（`C:\Users\alice\` → `/Users/bob/`）→ 执行前自动备份快照 → 失败自动回滚。
- **密钥处理**：默认备份仅记录键名；加密备份导入时须输入导出密码（仅存内存，绝不落盘）解锁恢复凭据。

### 🧳 从其它 AI Agent 导入

- 共识别 **30 个来源**（Claude Code、Hermes、Cursor、Codex、Antigravity、Gemini、OpenCode、Continue、Cline、Zed、Copilot 及另一份 DSH 等），其中 **29 个**可一并迁移**历史会话与所属工作区**。
- 翻译为标准 bundle v1 ZIP 后走同一套预览 / 冲突 / 快照导入流程，绝不读取密钥值。
- 入口：首页工具栏「从其它 agent 导入」、⌘K 或 `dcm import --from <来源> [--dry-run] [--out <路径>]`。

### 🔄 远程同步（四条通道）

| 通道 | 端点（非密字段） | 凭据（只存 DSH 凭据库，绝不回读） |
|:---:|---|---|
| **Git 私有仓库** | `repoUrl`（可选私有仓或就地新建） | `DSH_CONFIG_MANAGER_SYNC_TOKEN` |
| **WebDAV** | `webdav.url` + `username` | `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD` |
| **对象存储（S3）** | 端点 / region / bucket / 前缀 / AccessKey ID | 通道独立凭据槽位（AccessKey Secret） |
| **GitHub Gist** | gist id / API 根 / 文件名前缀 | 通道独立凭据槽位（Gist token） |

- **同步 2.0 统一命名空间**：Git 与 WebDAV/S3 同步 2.0 默认落在默认分支 / 旧版命名空间的 `objects/` 下（Git 支持自定义分支）。各通道卡展示**数据位置**，检测到旧位置数据时提供一次性逐通道迁移预览。
- **冲突工作台与版本恢复**：未裁决冲突进入三侧证据工作台（本机为准 / 远端为准 / 两边都删）；支持最近同步操作逐条撤销与后台「从某一版恢复对象」。
- **凭据边界**：Git / WebDAV / S3 同步 2.0 通道不搬运凭据（请用加密备份导出/导入）；Gist 旧版通道可选携带密文 `~/.dsh/.credentials.yaml`。自动同步恒不含凭据。

### 🛒 配置市场、档案、对话回退与空间

- **配置市场**：从产物库底栏「逛市场 / 发布到市场」或 ⌘K 进入；展示供应链警示、匿名 GitHub Star 数、影响预览与 GitHub 登录一键发布（自动提收录 PR）。
- **档案（`环境 → 档案`）**：直接读写 `$DSH_HOME/profiles/<name>`（列表、官方模板新建、重命名、物理删除），并支持**启动/停止独立 Web 实例**（含心跳防重）。
- **对话回退（`↺`）**：每回合自动留点（支持 `.dsh-rollback-ignore`）；点击消息旁「↺ 回退」或在聊天输入 `/rollback`，预览逐文件差异后新开分支继续并归档原对话。台账位于**环境 → 健康 → 工作区 + 会话回滚**。
- **快照恢复与空间**：在**产物库 → 本机快照**（或离线 CLI）一键还原导入前状态。**环境 → 空间**统一列出全部插件占用，支持可重建缓存一键勾选与逐项确认删除。

### 🚨 CLI —— DSH 挂了时的第一救急手段

独立 CLI（`dsh-config-manager` / `dcm`）**零 `@deepseek-ai/*` 运行时依赖**，即使 DSH 无法启动也能救急：

```bash
npm install -g dsh-config-manager@latest --omit=peer
```

| 命令 | 用途 |
|---|---|
| `dsh-config-manager web` | 启动仅限本机（`127.0.0.1`）访问的离线救援网页控制台 |
| `dsh-config-manager snapshots` | 列出本机导入前安全快照 |
| `dsh-config-manager restore [--id <id>] [--dry-run]` | 离线预览或恢复安全快照 |
| `dsh-config-manager verify [<文件\|路径>] [--json]` | 校验备份 ZIP 完整性（`OK`/`CORRUPT`/`MISSING`） |
| `dsh-config-manager backup [--sections ...] [--dry-run]` | 离线文件级备份（`skills,agentPresets,agentInstructions,self,pluginFiles`）并自检 |
| `dsh-config-manager import --from <来源> [--dry-run]` | 将其它 AI Agent 配置与会话转为 bundle ZIP |
| `dsh-config-manager sessions list \| doctor \| repair [--fix]` | 离线体检或归位/去重会话目录 |
| `dsh-config-manager recover-stale-lock` | 回收强杀 DSH 进程遗留的环境锁 |
| `dsh-config-manager reinstall [--dry-run] [--yes]` | 跨平台重装 `@deepseek-ai/dsh` 启动器（清理前留 `.reinstall-backup`） |

### 🔒 局域网 / 隧道、代理与 Agent 工具

- **局域网 / 隧道**：`/api/dsh-config-manager/*` 仅放行本机回环或宿主信任且携带签名 `dsh-auth` Cookie 的请求，推荐通过 `ssh -L 3080:127.0.0.1:3080 you@server` 转发访问。
- **代理**：插件出站 `fetch()` 与 WebDAV 自动读取 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`（设 `DSH_CONFIG_MANAGER_PROXY=off` 可强制直连）。
- **Agent 工具**：自动向 DSH 会话注册 5 个模型工具——`config_backup`、`config_list_snapshots`、`config_restore`（默认 dry-run）、`config_sync_push`、`config_sync_pull`（零写入预览）。

---

## 安全

- **默认备份零密钥**——导出阶段强制执行；日志与界面错误全程脱敏。
- **防不可信 ZIP**——防御 Zip Slip、路径穿越、压缩炸弹与校验和不匹配。
- **加密备份**——显式开启 scrypt + AES-256-GCM 加密，每次随机 salt 与 IV，密码仅存内存。

---

## 🤝 兼容性

| 状态 | 含义 |
|---|---|
| ✅ Excellent | 同平台、配置齐全、版本兼容 |
| 👍 Good | 备份来自更旧版本的 DSH |
| ⚠️ Partial | 跨平台 / 部分配置缺失 / 备份比当前新 |
| ❌ Unsupported | 备份版本超出支持范围（无法导入） |

---

## ❓ 常见问题

- **备份会包含 API Key 吗？** 默认不会；仅显式开启「加密备份」时以 scrypt + AES-256-GCM 密文携带。
- **导入会偷偷覆盖现有配置吗？** 不会；导入前自动创建安全快照，同名冲突由你逐项或批量决策。
- **支持跨系统迁移（Windows ↔ macOS/Linux）吗？** 支持，自动重定基 DSH 主目录路径并提供批量前缀映射。
- **为什么 `dsh web` 启动后插件日志变少了？** 默认日志级别为 `warn`，启动前设 `DSH_CONFIG_MANAGER_LOG_LEVEL=info` 即可恢复详细日志。

---

## 📋 已知限制

1. 安装/更新插件或 MCP 需重启 DSH 生效；纯浏览器本地状态（如面板宽度）不随配置迁移。
2. 同步通道中 `sessions` 与 `mcp` 需显式勾选；Copilot 仅迁移配置不含历史会话。
3. 本地 `link:`/`file:` 插件通过 `npm pack` 打包随行（单插件超 100 MB 或缺 `npm` 时跳过/回退）。
4. 对话回退留点默认单点上限 20,000 文件 / 512 MiB，且对话运行中不改写工作区文件。
5. 加密备份密码丢失无法找回（设计使然）。

---

## 💬 反馈与建议

| 你想说什么 | 去哪儿 |
|---|---|
| 🎨 **界面问题** | [UI 问题表单](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=ui_bug.yml) |
| 🐛 **Bug 报告** | [Bug 报告](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=bug_report.yml) |
| ✨ **功能建议** | [功能建议](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=feature_request.yml) |
| 💬 **问题咨询** | [Discussions](https://github.com/xiajiajun516/dsh-config-manager/discussions) |
| 🔒 **安全问题** | [私密安全公告](https://github.com/xiajiajun516/dsh-config-manager/security/advisories/new) |

> ⚠️ 提交前请抹掉截图和日志中的 API Key / Token / 密码。

## 🙏 贡献者

| 贡献者 | 相关 PR | 贡献内容 |
|---|---|---|
| **lux-liang (Jialiang Liang)** | [#44](https://github.com/xiajiajun516/dsh-config-manager/pull/44) | 修复 issue #43「立即备份」假报成功；空错误回退与 `skipReason` 本地化 |
| **OMSociety** | [#66](https://github.com/xiajiajun516/dsh-config-manager/pull/66) | 36×36 无底框 `icon.svg`（issue #61） |
| **iuuuuuuuu** | [#67](https://github.com/xiajiajun516/dsh-config-manager/pull/67)、[#68](https://github.com/xiajiajun516/dsh-config-manager/pull/68)、[#72](https://github.com/xiajiajun516/dsh-config-manager/pull/72) | Git 同步仓库选择器；总览预览性能优化；MCP / Skills 备份修复（issue #71） |
| **abworks-dev** | [#181](https://github.com/xiajiajun516/dsh-config-manager/pull/181) | 适配 DSH 0.3.0-rc.1 |
| **FE-runner** | [#175](https://github.com/xiajiajun516/dsh-config-manager/pull/175)、[#197](https://github.com/xiajiajun516/dsh-config-manager/pull/197) | 新增可选 `sharedAgents`（`~/.agents`）同步分区；技能分区不再收录 `~/.agents/skills` |
| **chenglu4343** | [#243](https://github.com/xiajiajun516/dsh-config-manager/pull/243)、[#244](https://github.com/xiajiajun516/dsh-config-manager/pull/244) | 同步 2.0 跳过 Warning 计划项并补齐 bundle 层安装锚点；将 `undefined` 设置命名空间导出归一为 `base` |

> 开发者指南见[文档总索引](docs/index.md)与 [DEVELOPERS.md](DEVELOPERS.md)。

## ⭐ 星标历史

<a href="https://github.com/xiajiajun516/dsh-config-manager/stargazers">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/star-history-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/star-history-light.svg" />
    <img alt="星标历史：累计星标与每日新增" src="assets/star-history-dark.svg" width="860" />
  </picture>
</a>

---

**产品原则**：宁可少迁移一个配置，也不要破坏现有配置。任何导入遵循 `分析 → 预览 → 备份 → 修改 → 验证 → 回滚`；任何密钥遵循 `不默认导出 / 不记日志 / 不暴露`。
