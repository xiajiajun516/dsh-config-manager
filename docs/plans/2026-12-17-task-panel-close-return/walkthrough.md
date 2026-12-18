# Walkthrough — 关闭任务面板时底页淡入回场

> 状态：done

## 1 改动

- `src/client/styles/base/shell.css`：新增
  `.shellContent:has(> .taskPanel[data-state='closed']) > .shellMain { animation: pageEnterBackward var(--cm-motion-base) var(--cm-motion-ease-out); }`；
  reduced-motion 组追加同一 `.shellMain` 选择器；同步注释。打开态的隐藏底页/`taskPanelIn` 保持不变。
- `src/client/css-token-guard.test.ts`：新增 `token-09`（关闭态底页入场动画 + reduced-motion 禁用 + 两条负向自检）。
- 文档：`DESIGN.md`、`docs/ui/primitives-and-shell.md` 补关闭态底页淡入回场口径；`CHANGELOG.md` 的 Unreleased 条目改为“关闭后底页淡入还原”；重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 视觉夹具 `.tmp/visual-task-panel-check.mjs`：等待动画结束后读取计算样式，并新增 reduced-motion 场景。
- 未改 React 状态机、`TaskShell` 卸载定时器、面板底色与卡片/弹窗表面。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 回归守卫（先红后绿） | `node --test src/client/css-token-guard.test.ts` | `token-09` 先 FAIL（缺关闭态底页入场规则 + reduced-motion 禁用）；实现后 `css-token-guard` + `css-motion-guard` 22/22 PASS |
| 构建 | `npm run build`（TEMP 指向 `.tmp/buildtmp`） | PASS；`lib/client.js` 609.97 kB |
| 编译产物核对 | node 读取 `lib/client.js` | PASS：编译后存在 `.shellContent:has(>.taskPanel[data-state=closed])>.shellMain{animation:…pageEnterBackward var(--cm-motion-base) var(--cm-motion-ease-out)}`，reduced-motion 组含该选择器 `animation:none` |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | PASS（1/1） |
| 全量门禁 | `npm run check:all` | PASS（exit 0，含 typecheck） |
| 全量测试 | `npm test` | 9331 tests：9327 pass、0 fail、4 skipped（约 336s） |
| 真实渲染夹具 | `node .tmp/visual-task-panel-check.mjs`（Playwright Chromium + DSH 主题 CSS + plugin bundled CSS） | 见下表 |

**视觉夹具结果**（截图在 `.tmp/`）：

| 场景 | `.taskPanel` | `.shellMain` |
|---|---|---|
| 打开，宿主底 `#151517`（`visual-task-open-base.png`） | bg `rgba(0,0,0,0)`，visible | `visibility: hidden`，`animationName: none` |
| 打开，宿主底 `#2c2c2e`（`visual-task-open-layer2.png`） | bg `rgba(0,0,0,0)`，visible | hidden |
| 关闭（`visual-task-closed-base.png`） | hidden，animation none | visible，`animationName: pageEnterBackward`；等待 320ms 后底页完全可见（截图） |
| 关闭 + reduced-motion（`visual-task-closed-reduced.png`） | hidden | visible，`animationName: none` |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 夹具关闭态 `.shellMain` `animationName: pageEnterBackward`；编译产物含 `--cm-motion-base` + `--cm-motion-ease-out`；`token-09` |
| AC2 | PASS | 夹具打开态 main hidden + task visible（`taskPanelIn`）；关闭态 task hidden + `animation: none`、main visible；`token-08`/`token-09` |
| AC3 | PASS | reduced-motion 夹具 main `animationName: none` 且 visible；`token-09` 负向自检 |
| AC4 | PASS | typecheck、22 项守卫、build、bundle-selfcontained、check:all 通过；`npm test` 9331 项 0 fail |

## 4 决策 / 偏差（ruling）

- 用户 2026-12-17 选定方案 3（关闭时底页淡入回来）。
- `Ruling: 复用 pageEnterBackward 且只用 CSS :has(closed) 驱动 — 不改 React 状态、退出窗口天然存在 — 极端情况下开着任务直接切导航页签时，新页 .pagePad 的方向入场会与底页回场短暂叠加（约 180ms，无功能影响）`。

## 5 未验证 / 遗留

- 未在 DS Bot 桌面进程内实测；夹具使用 DSH 安装的主题 CSS + 真实 Chromium。插件需使用新构建 `lib/` 重载/重启生效。
- 任务开着时直接点击导航切页签的叠加动画未做逐帧人工观感评审，只确认逻辑与全部测试通过。
