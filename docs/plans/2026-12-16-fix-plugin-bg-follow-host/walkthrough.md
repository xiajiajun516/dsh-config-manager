# Walkthrough — 插件背景跟随 DSH 设置面板底色

> 状态：done

## 1 改动

- `src/client/styles/base/tokens.css`：移除 `.section` 的 `background: var(--cm-bg-base)`，根节点透明；`--cm-surface-2` 恢复 `var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base))`。
- `src/client/styles/widgets/chat-entry.css`：`.chatEntryScope` 的 `--cm-surface-2` 同步恢复 layer-2 镜像。
- `src/client/styles/base/shell.css`、`src/client/styles/pages/export-import.css`：同步背景口径注释，保留 DS Bot 设置页滚动兼容规则与交互态改动。
- `src/client/css-token-guard.test.ts`：新增 `token-07`，钉住 `.section` 不声明背景且所有 `--cm-surface-2` 走宿主 layer-2。
- `DESIGN.md`、`docs/ui/primitives-and-shell.md`、`CHANGELOG.md`：更新 token 口径、壳层说明与 Unreleased 修复条目；刷新 `docs/audits/agent-context-inventory.generated.md`。
- 未触碰工作区既有无关改动（`tests/conformance/data-dirs-probe-fixture.test.ts` 等）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 回归测试（先红后绿） | `node --test src/client/css-token-guard.test.ts` | 加测试后 `token-07` FAIL（`.section` 仍有 `background`）；修改后 15/15 PASS |
| 类型检查 | `npm run typecheck` | PASS |
| 构建 | `TEMP=.tmp/buildtmp npm run build` | PASS（首次未改 TEMP 时 dts 写入系统 Temp 被拒；按 `AGENTS.md` TEMP 口径重跑通过） |
| 构建产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | PASS |
| 全量门禁 | `npm run check:all` | PASS（含 docs/CSS/layout/typecheck） |
| 全量测试 | `npm test` | PASS：8966 tests，8962 pass，0 fail，4 skipped（耗时约 299 s） |
| 视觉验收 | `node .tmp/visual-bg-check.mjs` + Chromium 截图取色 | PASS：modal/section 计算背景 `rgb(44,44,46)` / `rgba(0,0,0,0)`；截图 modal padding、插件根区域、卡片像素均为 `(44,44,46)`，与 DSH 面板 `#2c2c2e` 一致 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | bundled CSS 中 `.section` 不再声明背景；Chromium `getComputedStyle` 为 `rgba(0,0,0,0)`；`token-07` |
| AC2 | PASS | `--cm-surface-2` 两处定义均为 `var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base))`；卡片计算背景 `rgb(44,44,46)` |
| AC3 | PASS | `shell.css` 的 `:global(.bt-settings-scroll)` 规则保留；`git diff` 仅动同文件注释 |
| AC4 | PASS | `npm run typecheck`、`npm run build`、`bundle-selfcontained`、`npm run check:all`、`npm test`（0 fail）全部通过 |
| AC5 | PASS | `.tmp/visual-bg-check.png`：插件根区域像素 `(44,44,46)` 与 DSH 设置面板 `(44,44,46)` 相同 |

## 4 决策 / 偏差（Ruling）

- 无。

## 5 未验证 / 遗留

- 未在 DS Bot 桌面进程内做插件热重载截图；本次以当前 DSH 安装的 `design-platform.css`/`base.css` + 插件 bundled CSS 在 Chromium 真实渲染验证。插件需重启/重载后生效。
