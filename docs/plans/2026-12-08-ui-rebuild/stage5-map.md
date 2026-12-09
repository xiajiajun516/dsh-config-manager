# 阶段 5 · 目录结构重组（5.1 + 5.3）—— 文件 → 目标目录映射表

> 范围：`src/client/common/`（57 个根文件）与 `src/foreign/read-*`（32 个文件）。
> `common/layout/` 与 `common/controls/` 已在正确位置，不动；`foreign/fixtures/` 不动。
> 判据：按**实际职责**归，不按文件名前缀猜；有争议的放 `primitives/`。

---

## 5.1 `src/client/common/` → 四个子目录 + 根上留 1 个

| 目标目录 | 文件 | 计 |
| --- | --- | ---: |
| **`primitives/`** 无状态 UI 原语（含它们的定位/对齐工具） | `ui.tsx` · `Icon.tsx` · `host-primitives.ts` · `Modal.tsx` · `Select.tsx` · `MoreMenu.tsx` · `ConfirmDialog.tsx` · `CommandPalette.tsx` · `CopyButton.tsx` · `Motion.tsx` · `morph-icons.ts` · `menu-align.ts` · `floating-bounds.ts` · `modal-close-label.test.ts` · `menu-scroll-guard.test.ts` · `morph-icons.test.ts` · `floating-units.test.ts` · `section-title-action.test.ts` | 18 |
| **`feedback/`** 用户可见的反馈（toast / 横幅 / 骨架 / 进度） | `toast-store.ts` · `toast-types.ts` · `ToastViewport.tsx` · `ErrorBanner.tsx` · `Skeleton.tsx` · `ProgressBar.tsx` · `progress-view.ts` · `run-progress.ts` · `toast-store.test.ts` · `skeleton-guard.test.ts` · `progress-view.test.ts` · `progress-view-edge.test.ts` | 12 |
| **`data/`** 数据展示组件与它们的视图模型 | `ContentPicker.tsx` · `RunsCenter.tsx` · `runs-center-view.ts` · `DiffTable.tsx` · `SectionComposition.tsx` · `ReportView.tsx` · `DataDirHints.tsx` · `section-labels.ts` · `content-picker-labels.test.ts` · `picker-lazy-units.test.ts` · `runs-center-view.test.ts` · `runs-center-guard.test.ts` · `composition-summary.test.ts` · `report-view-cross-version.test.ts` · `section-labels.test.ts` | 15 |
| **`infra/`** 客户端基础设施（**派工单没列，必须加**，见下） | `routes.ts` · `http.ts` · `clipboard.ts` · `compat-label.ts` · `access-mode.ts` · `api-base.test.ts` · `client-route-parity.test.ts` · `http.test.ts` · `http-usage-guard.test.ts` · `clipboard.test.ts` · `compat-label.test.ts` | 11 |
| **留在根上** | `plan-text-redaction.test.ts` | 1 |
| | | **57** |

### 为什么要加第四个目录（`infra/`）

派工单给的是 `primitives/` / `feedback/` / `data/` 三个。剩下 11 个文件装不进任何一个：

- `http.ts`（265 行，客户端 HTTP 唯一实现）与 `routes.ts`（端点常量唯一来源）**不是 UI 原语**；
- `clipboard.ts` / `access-mode.ts` / `compat-label.ts` 是跨页面的能力适配，不是展示组件。

塞进 `primitives/` 会让那个目录变成杂物箱（正是本阶段要消灭的问题）。**加 `infra/` 是把「四个职责」分清，不是多开一层。**

### 为什么 `plan-text-redaction.test.ts` 留在根上

它扫的是**整个 `src/client/**`** 的渲染点（619 行，登记表里每条都跨模块），不属于任何单一目录。移进任何一个子目录，
读的人都会以为它只守那个目录 —— 这是最危险的一类「看起来归好了」。

### 测试文件的去向

本仓库惯例是 `*.test.ts` 与实现同目录。所以测试**跟着实现走**（表里已按此归）。

---

## 5.3 `src/foreign/read-*`（32 个）→ `foreign/readers/`

| 目标目录 | 文件 | 计 |
| --- | --- | ---: |
| **`readers/`** 根（其余产品的读盘 + 通用） | `read-antigravity.ts` · `read-chatgpt.ts` · `read-cline.ts` · `read-continue.ts` · `read-copilot.ts` · `read-crush.ts` · `read-dsh.ts` · `read-dsh4.ts` · `read-gemini.ts` · `read-goose.ts` · `read-grokbuild.ts` · `read-kilocode.ts` · `read-kimi.ts` · `read-mimocode.ts` · `read-openclaw.ts` · `read-opencode.ts` · `read-pi.ts` · `read-qoder.ts` · `read-qwen.ts` · `read-reasonix.ts` · `read-teleagent.ts` · `read-vibe.ts` · `read-workbuddy.ts` · `read-zcode.ts` · `read-zed.ts` | 25 |
| **`readers/claude/`** | `read-claude-code.ts` · `read-claude-code.test.ts` · `read-claude-plugins.ts` | 3 |
| **`readers/codex/`** | `read-codex.ts` | 1 |
| **`readers/cursor/`** | `read-cursor.ts` | 1 |
| **`readers/trae/`** | `read-trae.ts` | 1 |
| **`readers/hermes/`** | `read-hermes.ts` | 1 |
| | | **32** |

### 与派工单不符的一处（实测）

派工单写「`claude-*` 6 / `codex-*` 2 / `cursor-*` 2 / `trae-*` 4 / `hermes-*` 2」= 16 个进子目录。实测 `read-*` 前缀只有：

| 产品 | 派工单写的数 | `read-*` 实际数 | 文件 |
| --- | ---: | ---: | --- |
| claude | 6 | **3** | `read-claude-code.ts` / `read-claude-code.test.ts` / `read-claude-plugins.ts` |
| codex | 2 | **1** | `read-codex.ts` |
| cursor | 2 | **1** | `read-cursor.ts` |
| trae | 4 | **1** | `read-trae.ts` |
| hermes | 2 | **1** | `read-hermes.ts` |

派工单那组数字应该是把**同产品的非 `read-*` 文件**也算进去了（`claude-code.ts` / `claude-sessions.ts` / `trae.ts` /
`trae-sqlcipher.ts` / `cursor.ts` / `codex.ts` / `hermes.ts` …）。按「本轮只移 `read-*`」执行，所以子目录里只有 7 个。

### 由此留下的一处**产品内部分裂**（本轮不处置，记账）

移完后同一产品的读盘会分居两处，例如：

```text
foreign/readers/claude/read-claude-code.ts   ← 本轮移进去
foreign/claude-code.ts                        ← 没移（不是 read- 前缀）
foreign/claude-sessions.ts                    ← 没移
```

这比「都在根上」更难找。**本轮不处置**，因为动 `claude-*.ts` 等文件超出「只移 `read-*`」的授权范围，
且它们与 `foreign/*.test.ts`、`registry.ts`、`session-ir.ts` 的引用面更广。

**建议**：5.3 的完整形态应该是「一产品一目录」，把同产品的 `read-*` 与 `<product>*.ts` 一起移。
那需要单开一轮（且要先核那批文件的未提交改动）。本轮只做 `read-*`，把这个缺口写进 `tasks.md`。

---

## 做法（两域同一套）

1. **`git mv` 保 rename**（不用复制 + 删）；测试文件跟着一起 `git mv`
2. **import 重写用脚本**，两类都要改：
   - **外部引用**：别的文件 import 了被移动的模块（specifier 指向旧路径）
   - **内部相对引用**：被移动文件自己 import 的兄弟模块（`./types.ts` → `../../types.ts`）
3. **先 dry-run**：打印「将改的文件数 + 前 20 条 before/after」，核过再落盘
4. **一域一提交**，提交信息写「纯移动 + import 重写，零行为变更」
5. 提交后 `git show --stat` 确认重命名显示成 `R`（不是 `A` + `D`）

## 守卫与配置同轮跟

| 位置 | 本轮要做什么 |
| --- | --- |
| `src/client/css-layout-only-guard.test.ts` 的 `PAGE_ENTRIES` | 5.1 **不动** `PAGE_ENTRIES` 里列的文件（`home/HomePanel.tsx` 等 6 个都不在 `common/`），但 `common/` 被 4 个页面入口 import —— 推导只看页面入口文件本身，所以**不改**，跑一遍确认 |
| `src/client/css-ref-guard.test.ts` | 按 `src/client/**/*.tsx` 扫，路径无关 → 跑一遍确认 |
| `arch:check` / `dependency-cruiser` | 配置里若有 `common/*` 路径规则，同轮改（先核 `.dependency-cruiser.cjs`） |
| `AGENTS.md` 的「复用优先查库序」 | **本轮不改**（等 5.2/5.4/5.5 全做完一次性改） |

---

## 5.5 `src/ui/` 119 文件 → 14 个流程目录（2026-12-09 落表）

> 上文的 5.3 假设已被推翻：实际按「一产品一目录」整族移动（`89e09148` + `bf49e454`），
> 31 个产品目录 / 93 文件，根只留 29 个共享地基。**上文「产品内部分裂」一节到此作废。**

分组轴 = **既有文件名前缀 + 职责**；前缀规则兜底，无前缀的 20 个按职责显式列表。
`src/ui/sync-v2/`（12 文件）是既有结构，**原样不动**。

| 目标目录 | 文件数 | 成员（去 `.ts`） |
| --- | ---: | --- |
| `sync/` | 22 | `sync-`×8 与 `conflict-groups` / `conflict-view` / `diff-view`（含各自测试） |
| `import/` | 16 | `import-`×6、`market-import`、`extras-confirm-view`（含测试） |
| `overview/` | 12 | `overview-view` / `my-configs-view` / `runs-view` / `next-steps` / `star-prompt` / `release-notes-prompt` |
| `session/` | 10 | `session-`×5（`compare-facts` / `format-disposition` / `inventory-view` / `issue-labels` / `layout-view`） |
| `backup/` | 8 | `backup-inspect` / `backup-schedule` / `snapshots-view` / `restore-plan-view` |
| `profiles/` | 5 | `dsh-profiles-view` / `dsh-profiles-incomplete-view` / `identity-migration` |
| `rollback/` | 4 | `rollback-normalize` / `rollback-path` / `rollback-view` |
| `selection/` | 4 | `selection-model` / `select-model` |
| `library/` | 4 | `artifact-view` / `disk-usage-view` |
| `shell/` | 26 | 横切基础件与视图模型：`nav-model` / `menu-placement` / `mid-ellipsis` / `badge-tone` / `commands` / `errors` / `progress` / `flow` / `types` / `test-helpers` / `history-model` / `report` / `data-dir-hints` / `migration-consult-view` |
| `coverage/` | 2 | `coverage-audit-view` |
| `i18n/` | 2 | `i18n` |
| `foreign/` | 2 | `foreign-view` |
| `export/` | 2 | `export-flow` |
| **合计** | **119** | 根上不留文件（119 全部有归属） |

**命名口径**：目录名一律取「流程/领域」，不取实现形态（不叫 `views/`、`models/`）。
`shell/` 是唯一例外，收的是**不属于任何单页流程**的横切件 —— 若将来超过 40 文件，按
`ui/nav/` + `ui/format/` 再切。

**跟着改的守卫**：`tests/file-size-ratchet.test.ts` 里 `src/ui/rollback-view.ts` 与
`src/ui/rollback-path.ts` 的登记路径；`check-layout.mjs` 的 `['ui', 119]` 登记行随实测下调或删除。

---

## 5.8 `src/adapters/` 58 文件 → 8 个域目录（2026-12-09 落表）

分组轴 = **域**（按既有文件名前缀），文件名一律不变、只进目录 —— 文档与守卫里有大量裸文件名引用。

| 目标目录 | 文件数 | 成员 |
| --- | ---: | --- |
| `plugin/` | 8 | `plugin-data` ×5（含 3 个测试）、`plugin-files`、`plugins` ×2 |
| `attachments/` | 5 | `attachment-index-cache` ×2、`attachments` ×2、`attachments-companion.test` |
| `sessions/` | 4 | `sessions` ×2、`sessions-units.test`、`session-units` |
| `files/` | 3 | `file-collection` ×2、`files.test` |
| `workspaces/` | 3 | `workspaces` ×2、`workspaces-dup-id.test` |
| `extras/` | 2 | `extras` ×2 |
| `mcp/` | 2 | `mcp` ×2 |
| `self/` | 2 | `self` ×2 |
| **合计移出** | **29** | |
| 根保留 | 29 | `index` / `credentials` / `agent-instructions` / `agent-presets` / `link-report` / `pnpm-workspace` / `prompts` / `providers` / `settings` / `skills` / `ui` / `units` / `units-entries` / `roundtrip.test` / `external-entries.test` / `json-section` / `messages` / `patch-key-guard` / `test-helpers` |

根上 29 ≤ 40，`LEGACY_FLAT` 的 `['adapters', 58]` 登记行删除（棘轮只许降）。

**为什么根上留 29 而不是再切一层**：剩余全是**同步分区适配器 + 横切件**（`settings` `providers` `prompts`
`skills` `ui` `units` `credentials` 各自一个分区一个文件），按分区再开 12 个单文件目录只会让
`index.ts` 的 import 面碎成 12 段、收益为负。等根真超 40 再按 `sections/` 收。

---

## 5.7 `src/client/sync/` 76 源码文件 → 8 个职责目录（2026-12-09 落表）

**先纠一个数**：物理文件 82，其中 6 个 `.dsh-ops-update-*.lock` 被 `.gitignore:56` 忽略、未追踪，
不是源码。`check-layout` 按 `CODE_EXT` 计数 ⇒ **源码平铺数是 76**，`LEGACY_FLAT` 原来那座数是对的。
迁完平铺归零，登记行整行删除。

| 目标目录 | 文件数 | 成员 |
| --- | ---: | --- |
| `store/` | 27 | 纯逻辑（无 JSX）：`config-*` `history-model` `merge-*` `preview-failure` `probe-view` `remote-*` `apply-skipped` `sync-entry` `sync-view`（含各自测试，`SyncHistoryView.test.ts` 实测测 `history-model.ts` 故归此） |
| `views/` | 17 | 整屏与段视图：`SyncPanel` `SyncPageTop` `SyncConfirmView` `SyncDiffView` `SyncMergeTask` `SyncConflictDetail` `SyncRestoreViews` `SyncChannelSection` `SyncSecuritySection` `SyncRepositoryPicker` `SyncPushDialogs` `SyncLogList` `SyncProbeRow` `SyncActivityBar` `PushReportSections` `UnreadableSnapshotsBanner` + `sync-confirm-view.test.ts` |
| `guards/` | 13 | **跨文件**源码级守卫（无单一被测实现）：4 个 `*-wiring.test` + `SyncSettingsView.test` + `sync-sy0*` ×2 + `sync-panel-clear` + `sync-push-*` ×3 + `sync-settings-plugin-data` + `plugin-switch-source-guard` |
| `cards/` | 7 | `*Card.tsx` + `SyncChannelSkeleton` |
| `dialogs/` | 6 | 6 个 `*Dialog.tsx` |
| `api/` | 2 | `sync-api.ts` + 测试（唯一 fetch 面） |
| `hooks/` | 2 | `use-sync-diff` / `use-sync-progress` |
| `i18n/` | 2 | `sync-locales.ts` + 测试（`i18n-scan` 的两张清单同步改） |
| **合计** | **76** | 根上不留文件 |
| `v2/` | 10 | **原样不动**（既有结构） |

分组轴 = 职责；测试跟被测实现同目录（AGENTS「`*.test.ts` 与实现同目录」），只有**跨文件**守卫进 `guards/`。

**docs 里的旧路径不刷**：`docs/archive/*` 是只读存档；`docs/evidence/*`、`docs/plans/*` 是当时记录，
改掉会让「那一刻的事实」失去可核性。代码与守卫（会红的）与 `AGENTS.md` 同轮改。
