# 插件背景跟随 DSH 设置面板底色（implementation plan）

**Goal:** 让插件根节点与页面表面重新跟随宿主 DSH 面板底色，同时保留 DS Bot 设置页的滚动兼容修复。

**依据：** 用户反馈（2026-12-16）与截图实测：DSH 设置面板 `#2c2c2e`（`--dsw-alias-bg-layer-2`），插件区域 `#151517`（`--dsw-alias-bg-base`）。域规则：`docs/architecture/client-ui-rules.md`、`DESIGN.md` §3。

## 0 已核实事实

- 根因提交：`871b5116 fix(ui): 统一页面底色并兼容 DS Bot 设置页滚动`（合并提交 `7c890064` 进入 `main`）；`fix/ui-page-background` 分支有同内容副本 `24fbd263`。
- `871b5116` 之前：`.section` 无背景声明（透出宿主面板），`--cm-surface-2` = `--dsw-alias-bg-layer-2`（暗色 `#2c2c2e`），`.taskPanel` 使用 `--cm-surface-2`。
- `871b5116` 之后：`.section` 显式铺 `--cm-bg-base`（`--dsw-alias-bg-base` = `#151517`），`--cm-surface-2` 改为 `--dsw-alias-bg-base`，聊天入口镜像 token 同步改为后者。
- 同提交的 DS Bot 设置页滚动兼容规则只匹配 `#dsh-config-manager-root`，与本背景问题无关，应保留。
- DSH `design-platform.css` 实测：暗色 `--dsw-alias-bg-layer-2: var(--dsw-static-neutral-bluish-850)`，外层设置面板使用该层。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 移除 `.section` 的显式背景，恢复透出宿主面板 | 直接依赖宿主实际背景，不在插件内写死或另铺一档 |
| 2 | `--cm-surface-2` 恢复为 `var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base))` | 卡片、表格、任务面板与 DSH 设置面板同层；缺 token 时兜底仍为宿主色 |
| 3 | 聊天入口 `.chatEntryScope` 的 `--cm-surface-2` 镜像同改 | 该处独立重声明同一语义 token，避免聊天内表面与面板脱节 |
| 4 | 保留 DS Bot 设置页滚动兼容 `:global(.bt-settings-scroll)` 规则 | 与背景无关的宿主适配，用户已确认保留 |

## 2 改动面

- `src/client/styles/base/tokens.css`：`.section` 去掉 `background`，`--cm-surface-2` 改回 layer-2 并带兜底。
- `src/client/styles/base/shell.css`：更新 `.shellNav` 与背景/面板相关注释，规则保持透明。
- `src/client/styles/widgets/chat-entry.css`：`.chatEntryScope` 的 `--cm-surface-2` 改回 layer-2。
- `src/client/styles/pages/export-import.css`：校正引用 `--cm-surface-2` 口径的注释（如有偏差）。
- `src/client/css-token-guard.test.ts`：新增回归断言，钉住根节点不铺背景、`--cm-surface-2` 走宿主 layer-2。
- `DESIGN.md`、`docs/ui/primitives-and-shell.md`：更新页面/卡片表面与根节点背景口径。
- `CHANGELOG.md`：在 `## [Unreleased]` 的「修复」下补一条双语用户可见修复。
- 文档面：`DESIGN.md`、`docs/ui/primitives-and-shell.md`、`CHANGELOG.md`

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 插件根 `.section` 不再声明背景，宿主设置面板底色直接透出 |
| AC2 | `--cm-surface-2` 在面板与聊天入口两处均跟随 `--dsw-alias-bg-layer-2`，不再指向 `bg-base` |
| AC3 | DS Bot 设置页 `:global(.bt-settings-scroll)` 滚动兼容规则仍在 |
| AC4 | 回归测试、`npm run typecheck`、`npm run check:all` 通过 |
| AC5 | 浏览器真实渲染截图中插件背景与 DSH 设置面板同为 `#2c2c2e`（或同主题对应色） |

## 4 边界 / 风险

- 同提交里 `export-import.css` 的 hover 改 `--cm-hover`、`rollback.css` 的激活态改主色 tint 属于交互态语义，不回退，避免重新引入灰底悬停块。
- `.taskPanel` 仍必须保持不透明；恢复 layer-2 后依然不透明，不改变下层页面保留逻辑。
- 工作区已有与本任务无关的 `tests/conformance/data-dirs-probe-fixture.test.ts` 等改动，不纳入本次改动。

## 5 非目标

- 不修改 DSH 宿主主题 token，不改 `--cm-bg-base`（卡内「井」的页面底色语义保持）。
- 不处理 DS Bot 设置页滚动适配，不回退 `#2c2c2e` 之外的交互态改动。
- 不发版、不 bump 版本号。
