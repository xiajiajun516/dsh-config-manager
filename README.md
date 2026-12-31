# 🎒 DSH Config Manager

[![npm version](https://img.shields.io/npm/v/dsh-config-manager?label=npm)](https://www.npmjs.com/package/dsh-config-manager)
[![npm downloads](https://img.shields.io/npm/dm/dsh-config-manager?label=downloads%2Fmonth)](https://www.npmjs.com/package/dsh-config-manager)
[![GitHub stars](https://img.shields.io/github/stars/xiajiajun516/dsh-config-manager?label=stars)](https://github.com/xiajiajun516/dsh-config-manager/stargazers)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/xiajiajun516/dsh-config-manager/blob/main/LICENSE)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-blueviolet)](https://github.com/deepseek-ai/deepseek-harness)
[![DSH support](https://img.shields.io/badge/DSH%20support-%3E%3D0.1.0--rc.6%20%3C0.5.0--0-blueviolet)](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contracts/compat-matrix.md)

**DeepSeek Harness Backup, Restore & Migration Plugin.**

Backup, restore, export, import, migrate and sync your complete DeepSeek Harness (DSH) configuration — settings, model providers, plugins, MCP servers, skills, agent presets and workspaces — and restore your whole environment on a new machine with one click.

- 🔄 **Backup & Restore** DSH configuration and pre-import snapshots
- 📦 **Export / Import** portable ZIP bundles with dry-run preview & conflict resolution
- ☁️ **Git / WebDAV / S3 / Gist** cross-machine configuration sync
- ⏰ **Scheduled backups** with GFS retention (secrets never included)
- 🛒 **Config Marketplace** to browse & one-click install shared configs
- 🧳 **Import from 30 AI agents** (Claude Code, Cursor, Codex, Hermes, Antigravity …), with chat history for 29
- ↩️ **Per-turn Rewind** with file diff preview & automatic rescue points

**English** · [简体中文](README.zh-CN.md)

---

## 🤔 What is this?

DSH is your AI assistant workbench — it holds your model configs, plugins, skills, and workspaces. **DSH Config Manager is its "moving service"**:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/migration-flow-en-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/migration-flow-en-light.svg" />
  <img alt="Migration flow: Machine A one-click export to dsh-config.zip, then one-click import to Machine B" src="assets/migration-flow-en-dark.svg" width="820" />
</picture>

> ⚠️ **Security first**: no secrets (API key / token / password) are exported by default. See [Security](#security).

---

## ✨ Highlights

| Icon | Feature | In one line |
|:---:|---|---|
| 🚀 | **One-click Export** | Pre-ticked recommended sections packaged into a portable ZIP with SHA-256 checksums (adjustable per section/item) |
| 👀 | **Preview before import** | Migration consult verdict + dry-run plan + per-item conflict decisions — **never writes silently** |
| 🗺️ | **Path auto-mapping** | Detects dead absolute paths across OSes and supports batch prefix replacement |
| 🔒 | **Secret safety** | Secrets excluded by default; optional scrypt + AES-256-GCM encryption for credential migration |
| ↩️ | **Automatic rollback** | Pre-import snapshots + automatic rollback on failure (CLI & GUI) |
| ↺ | **Rewind a conversation** | Per-turn rollback points: branch a conversation from any user message and optionally revert workspace files |
| 🔄 | **Remote Sync** | Git / WebDAV / S3-compatible / GitHub Gist — Sync 2.0 unified `objects/` namespace, conflict workbench & version restore |
| ⏰ | **Scheduled backups** | 6h / 12h / 24h / 7d or custom weekly schedule with GFS retention tiers |
| 🛒 | **Config Marketplace** | Official & community configs with supply-chain warnings and per-item content selection |
| 🗂️ | **Profiles (DSH profiles)** | Manage `$DSH_HOME/profiles/<name>` directly and launch/stop independent instances |
| 🧳 | **Import from other agents** | Translate config from 30 AI agents (chat history for 29) into a standard bundle |
| 💾 | **Space (Usage & deletion)** | **Environment → Space** lists all plugin storage; one-click cache selection and explicit per-item deletion |
| 🤖 | **Agent tools & Offline CLI** | 5 model tools for DSH sessions + standalone `dsh-config-manager` rescue CLI & web console |

---

## 📸 Screenshots

| Home | Artifact library |
|:---:|:---:|
| ![Home](assets/screenshot-overview-en.png) | ![Artifact library](assets/screenshot-backups-en.png) |

| Sync (four channel cards) | Environment · Health |
|:---:|:---:|
| ![Sync](assets/screenshot-sync-en.png) | ![Environment · Health](assets/screenshot-profiles-en.png) |

---

## 🔄 How it works?

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/how-it-works-en-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/how-it-works-en-light.svg" />
  <img alt="How DSH Config Manager works: Backup &amp; Rewind, Cross-machine Migration, Cloud Sync &amp; Market, and 30-Agent Import &amp; Offline Rescue" src="assets/how-it-works-en-dark.svg" width="860" />
</picture>

---

## 📥 Installation

- **In DSH (recommended)**: click **Plugins** in the left sidebar → **Add plugin** → enter `dsh-config-manager`, then restart DSH.
- **Via CLI**:

```bash
dsh plugin --profile web add dsh-config-manager@latest
```

After restarting DSH, **Backup & Migration** appears in Settings.

---

## 🚀 Quick start (3-minute tour)

> **Where things are**: 4 top-level pages — **Home**, **Artifact library**, **Sync**, and **Environment** (**Health / Profiles / Space**). Export, import, and marketplace open as flow panels. Top-right controls provide the ⌘K command palette and quick menu.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/quick-start-en-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/quick-start-en-light.svg" />
  <img alt="Quick start: Machine A export steps and Machine B import steps" src="assets/quick-start-en-dark.svg" width="860" />
</picture>

---

## 🧩 Features

### 📤 Export, Import & Preview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/import-preview-en-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/import-preview-en-light.svg" />
  <img alt="Import Preview (dry run): 18 settings updated, 6 plugins installed, 2 plugins to install, 3 secrets to re-enter, 1 path to map, 2 conflicts" src="assets/import-preview-en-dark.svg" width="760" />
</picture>

- **Read-only Export**: Builds a SHA-256 checksummed ZIP with manifest (`dsh-config-<date>-<id>.zip`), optional custom filename/note, per-unit content picker, and optional **scrypt + AES-256-GCM** encryption (**Export secrets** auto-enables encryption).
- **Custom data (`customData`)**: Declare extra directories/files using [`dsh.dataDirs`](https://github.com/xiajiajun516/dsh-data-dirs) in `$DSH_HOME/dsh-config-manager/custom-data.json`; rules travel with the self section and prompt before creation on import.
- **Safe Import**: Zero-write dry run + migration consult → per-item conflict resolution (**Keep current / Use backup**, with bulk buttons) → batch path prefix mapping (`C:\Users\alice\` → `/Users/bob/`) → pre-import safety snapshot → automatic rollback on failure.
- **Secrets**: Default backups store key names only. Encrypted backups require the export-time password (memory-only, never written to disk) to restore credentials.

### 🧳 Import from other AI agents

- Recognizes **30 sources** (Claude Code, Hermes, Cursor, Codex, Antigravity, Gemini, OpenCode, Continue, Cline, Zed, Copilot, and another DSH home, etc.) and migrates **chat history + workspaces** for 29 of them.
- Translates into a standard bundle v1 ZIP and reuses the normal preview/conflict/snapshot import flow; secret values are never read.
- Entry: Home toolbar **"Import from another agent"**, ⌘K, or `dcm import --from <source> [--dry-run] [--out <path>]`.

### 🔄 Remote Sync (four channels)

| Channel | Endpoint | Credentials (DSH credentials store only) |
|:---:|---|---|
| **Git private repo** | `repoUrl` (pick private repo or create inline) | `DSH_CONFIG_MANAGER_SYNC_TOKEN` |
| **WebDAV** | `webdav.url` + `username` | `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD` |
| **Object storage (S3)** | endpoint / region / bucket / prefix / AccessKey ID | Channel credential slot (AccessKey Secret) |
| **GitHub Gist** | gist id / API base / file prefix | Channel credential slot (Gist token) |

- **Unified Sync 2.0 namespace**: Git & WebDAV/S3 Sync 2.0 write under `objects/` on the default branch / v1 namespace (optional custom branch for Git). Configured cards show **Data location** and offer one-time per-channel migration from legacy paths.
- **Conflict workbench & version restore**: Unresolved conflicts open a three-way evidence workbench (Local wins / Remote wins / Delete both). Recent sync operations are undoable, and **Restore from a version** runs in the background.
- **Credential boundary**: Git / WebDAV / S3 Sync v2 never carry credentials (use encrypted export/import instead); Gist v1 can optionally carry encrypted `~/.dsh/.credentials.yaml`. Auto-sync never carries credentials.

### 🛒 Config Marketplace, Profiles, Rewind & Space

- **Config Marketplace**: Open from the Artifact library footer (**Browse market / Publish to market**) or ⌘K. Shows supply-chain warnings, anonymous GitHub star counts, impact preview, and GitHub device-flow publishing with auto-PRs.
- **Profiles (`Environment → Profiles`)**: Directly manage `$DSH_HOME/profiles/<name>` (list, create from templates, rename, delete, and **launch/stop** independent web instances with heartbeat deduplication).
- **Rewind (`↺`)**: Automatic per-turn rollback points (supports `.dsh-rollback-ignore`); click **↺ rewind** on any user message or run `/rollback` in chat to branch the conversation and optionally revert files after a per-file diff preview. Ledger lives at **Environment → Health → Workspace + session rollback**.
- **Snapshot restore & Space**: Restore pre-import snapshots from **Artifact library → Local snapshots** (or offline CLI). **Environment → Space** lists all plugin storage (rollback points, exports, sync working copies, caches) with one-click cache selection and explicit per-item deletion.

### 🚨 CLI — offline rescue when DSH is broken

The standalone CLI (`dsh-config-manager` / `dcm`) has **zero `@deepseek-ai/*` runtime dependencies** and works even when DSH cannot start:

```bash
npm install -g dsh-config-manager@latest --omit=peer
```

| Command | Purpose |
|---|---|
| `dsh-config-manager web` | Start the loopback-only (`127.0.0.1`) offline rescue web console |
| `dsh-config-manager snapshots` | List local pre-import safety snapshots |
| `dsh-config-manager restore [--id <id>] [--dry-run]` | Preview or restore a pre-import snapshot offline |
| `dsh-config-manager verify [<file\|path>] [--json]` | Verify backup ZIP integrity against `checksums.json` (`OK`/`CORRUPT`/`MISSING`) |
| `dsh-config-manager backup [--sections ...] [--dry-run]` | Offline file-level backup (`skills,agentPresets,agentInstructions,self,pluginFiles`) + self-check |
| `dsh-config-manager import --from <source> [--dry-run]` | Convert another AI agent's config & chat history into a bundle ZIP |
| `dsh-config-manager sessions list \| doctor \| repair [--fix]` | Inspect or repair misplaced/duplicate session directories offline |
| `dsh-config-manager recover-stale-lock` | Reclaim a leftover lock from a force-killed DSH process |
| `dsh-config-manager reinstall [--dry-run] [--yes]` | Reinstall `@deepseek-ai/dsh` across platforms (with emergency `.reinstall-backup`) |

### 🔒 LAN / Tunnel, Proxy & Agent tools

- **LAN / Tunnel**: `/api/dsh-config-manager/*` accepts loopback (`127.0.0.1` / `localhost`) or host-trusted origins with a signed `dsh-auth` cookie. Recommended: `ssh -L 3080:127.0.0.1:3080 you@server`.
- **Proxy**: Outbound `fetch()` and WebDAV honor `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` automatically (disable with `DSH_CONFIG_MANAGER_PROXY=off`).
- **Agent tools**: Registers 5 model tools in DSH sessions — `config_backup`, `config_list_snapshots`, `config_restore` (dry-run by default), `config_sync_push`, and `config_sync_pull` (zero-write preview).

---

## Security

- **Zero secrets in default backups** — enforced invariant at export; logs and UI errors are redacted.
- **Untrusted ZIP defense** — protects against Zip Slip, path traversal, zip bombs, and checksum mismatches.
- **Encrypted backups** — opt-in scrypt + AES-256-GCM with random salt & IV per export; password stays in memory only.

Full reporting and disclosure policy: [SECURITY.md](SECURITY.md).

---

## 🤝 Compatibility

| Status | Meaning |
|---|---|
| ✅ Excellent | Same platform, complete sections, supported schema |
| 👍 Good | Backup from an older DSH |
| ⚠️ Partial | Cross-platform / missing sections / backup newer than target |
| ❌ Unsupported | Schema beyond the supported range (cannot import) |

---

## ❓ FAQ

- **Are API keys included?** Not by default. Only opt-in encrypted backups carry credentials as scrypt + AES-256-GCM ciphertext.
- **Will importing overwrite my config silently?** No. Pre-import snapshots are taken automatically and conflicts require explicit per-item or bulk choices.
- **Does it work across OSes (Windows ↔ macOS/Linux)?** Yes, with automatic DSH-home path rebasing and batch prefix mapping.
- **Why are console logs quiet after `dsh web`?** Default log level is `warn`; set `DSH_CONFIG_MANAGER_LOG_LEVEL=info` before starting DSH for verbose logs.

---

## 📋 Known limitations

1. Installing/updating plugins or MCP requires restarting DSH; browser-only UI state (e.g., panel widths) is not migrated.
2. `sessions` and `mcp` are opt-in in Sync; Copilot chat history is not imported (config only).
3. Local `link:`/`file:` plugins are packed via `npm pack` (skipped if >100 MB or `npm` is unavailable).
4. Rewind points default to a 20,000-file / 512 MiB cap per point and never revert files while a turn is running.
5. Lost encryption passwords cannot be recovered by design.

---

## 💬 Feedback

| What you want to say | Where |
|---|---|
| 🎨 **UI problem** | [UI issue form](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=ui_bug.en.yml) |
| 🐛 **Bug report** | [Bug report](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=bug_report.en.yml) |
| ✨ **Feature request** | [Feature request](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=feature_request.en.yml) |
| 💬 **Questions** | [Discussions](https://github.com/xiajiajun516/dsh-config-manager/discussions) |
| 🎮 **Community** | [Discord](https://discord.gg/bQRM3YVTKw) |
| 🔒 **Security issue** | [Private security advisory](https://github.com/xiajiajun516/dsh-config-manager/security/advisories/new) |

> ⚠️ Please strip any API keys, tokens, or passwords from screenshots and logs before posting.

## 👥 Community

Join our Discord community to ask questions, share configs, and discuss updates: [discord.gg/bQRM3YVTKw](https://discord.gg/bQRM3YVTKw)

<p align="center">
  <a href="https://discord.gg/bQRM3YVTKw">
    <img alt="Join DSH Config Manager Discord community" src="assets/discord-qr.png" width="200" />
  </a>
</p>

<a id="support"></a>

## ☕ Support the author

If this project helps you, you can support its maintenance:

- **GitHub Sponsors** — [sponsor the author](https://github.com/sponsors/xiajiajun516) (one-time or monthly).
- **WeChat tip code (赞赏码)** — scan the code below with WeChat:

<p align="center">
  <img alt="WeChat tip code (赞赏码)" src="assets/wechat-tip-card.png" width="400" />
</p>

## ⭐ Star History

<a href="https://github.com/xiajiajun516/dsh-config-manager/stargazers">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/star-history-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/star-history-light.svg" />
    <img alt="Star history: total stars over time and new stars per day" src="assets/star-history-dark.svg" width="860" />
  </picture>
</a>

---

**Product principles**: never break existing config. Every import follows `Analyze → Preview → Backup → Apply → Validate → Rollback`; every secret follows `never export by default / never log / never expose`.

## 🙏 Contributors

Thanks to all contributors for their contributions to this project ❤️

<a href="https://github.com/xiajiajun516/dsh-config-manager/graphs/contributors">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/contributors-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/contributors-light.svg" />
    <img alt="Contributors" src="assets/contributors-dark.svg" width="816" />
  </picture>
</a>

> Developers: see [docs/index.md](docs/index.md) and [DEVELOPERS.md](DEVELOPERS.md).
