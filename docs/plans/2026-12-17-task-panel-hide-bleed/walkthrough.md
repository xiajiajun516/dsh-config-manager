# Walkthrough — 修复任务面板下底页穿透

> 状态：done

## 1 改动

- `src/client/styles/base/shell.css`：在 `data-state='open'` 隐藏规则后追加
  `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain * { visibility: hidden; }`，
  让底页全部后代一起隐藏（`:has` 内两档 + 自身两档，特异性高于 `.collapse[data-open]` 的 `visibility: visible`）。
- `src/client/css-token-guard.test.ts`：`token-08` 增加后代规则断言与负向自检。
- 文档：`DESIGN.md`、`docs/ui/primitives-and-shell.md`、`CHANGELOG.md` Unreleased 条目同步口径；重生成审计清单。
- 视觉夹具 `.tmp/visual-task-panel-check.mjs`：底页加入展开态 `.collapse[data-open]` 及内容卡片。
- 未改任务面板、关闭淡入、RowList 与其它样式。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 复现（修复前夹具） | `node .tmp/visual-task-panel-check.mjs` | 打开态：`main=hidden`，但 `collapse=visible`、`bleedCard=visible`（展开的折叠内容穿透） |
| 回归守卫（先红后绿） | `node --test src/client/css-token-guard.test.ts` | 先 FAIL（缺 `.shellMain *` 规则）；修复后 `token-guard` + `motion-guard` 22/22 PASS |
| 夹具（修复后） | `node .tmp/visual-task-panel-check.mjs` | 打开态：`main=hidden, collapse=hidden, bleedCard=hidden`；关闭态：`main=visible, collapse=visible, bleedCard=visible`；截图 `.tmp/visual-task-open-base.png` / `visual-task-open-layer2.png` / `visual-task-closed-base.png` |
| 类型检查 / 构建 / 产物自检 | `npm run typecheck`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts` | PASS；编译产物含 `.shellContent:has(>.taskPanel[data-state=open])>.shellMain,.shellContent:has(>.taskPanel[data-state=open])>.shellMain *{visibility:hidden}` |
| 全量门禁 | `npm run check:all` | PASS（exit 0） |
| 全量测试 | `npm test` | 9333 tests：9329 pass、0 fail、4 skipped（约 387s） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `token-08` 增补后代规则检查并带负向自检，先红后绿 |
| AC2 | PASS | 夹具：打开态展开态 Collapse 及其卡片 `visibility: hidden`，关闭态恢复 `visible` |
| AC3 | PASS | 关闭态淡入、reduced-motion、RowList 行为均保持；`npm run check:all` PASS；`npm test` 9333 项 0 fail |

## 4 决策 / 偏差（ruling）

- `Ruling: 用 .shellMain * 后代规则压住 visibility，而非改成 display:none — 保留滚动位置与展开态不丢 — 后续若后代用内联 style visibility:visible 仍可能穿透，当前源码无此写法`。

## 5 未验证 / 遗留

- 未在 DS Bot 桌面进程内实测；夹具载入 DSH 主题 CSS + 插件 bundled CSS 在 Chromium 真实渲染。插件需使用新构建 `lib/` 重载/重启生效。
