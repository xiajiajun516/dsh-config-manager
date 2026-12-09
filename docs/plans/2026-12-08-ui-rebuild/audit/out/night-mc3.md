# night-mc3 · 深色两屏解锁 + market-install + 徽章排班结论

作者：首页夹具
时间：2026-12-09 夜 第六轮

---

## 0 结论摘要

| 项 | 结果 |
| --- | --- |
| 暗色 `--dsw-*` 真实值 | **拿不到**（探针只吃 URL，需要运行中的 dsh 实例 + token；harness 只有亮色快照） |
| 深色两屏 | **已解锁并出数**，但按「尺寸/结构可信、颜色不可比」切开报（见 §1） |
| `market-install` | **出数：98 行 / 折叠 71 / 缺 4 / 多 3** |
| 徽章排班结论 | **采纳 41.2%**：browse + myconfigs 是徽章主战场（474 行），detail 是事实块结构差（250 行，CSS 吃不到） |
| typecheck / build | **0 / 0**（上一轮那条 `ref-01` 红已被工兵补 `.envPage` 清掉） |

---

## 1 深色两屏：真实暗色拿不到，改用「切分口径」解锁

### 1.1 为什么拿不到真实暗色值

- `audit/real-device-probe.mjs` 的入参是 `URL` + `PATH`（`process.argv[2]` / `[3]`），**没有主题参数**；
  它要连一个正在运行的 dsh 实例（带 token 的 URL），本轮没有这个实例可用。
- `audit/harness/styles/tokens.css` 是**亮色快照**（文件头 `captured: 2026-12-09T11:32`、402 个 `--dsw-*`、无暗色块）。
- 实现侧深色**不靠类名**：`src/client/config-manager.module.css` 里 `[data-theme="dark"]` **0 命中**，
  深色完全来自宿主注入的 `--dsw-*` token 换值。稿的暗色值写在 design 侧 `sync-ui.css:17` 之类的位置，**不是 `--dsw-*`**，
  跨层翻译会引入不可信的映射。

⇒ 结论：**「宿主暗色快照」这件事本轮做不到**，也没有按稿手写 402 个变量的道理（那是猜）。

### 1.2 改用切分口径（尺寸/结构可测，颜色不可比）

深色只改颜色；**字号 / 行高 / 内边距 / 间距 / 宽高 / display / gap 与 token 无关**。所以两屏照样测，出数后按属性切三类：

| 屏 | 改 | 折叠 | 缺 / 多 | 其中颜色类（不可信） | 尺寸类 | 其余样式类（可信） |
| --- | --- | --- | --- | --- | --- | --- |
| `market-browse-dark` | **391** | 80 | 0 / 1 | 124 | 5 | **262** |
| `market-detail-dark` | **493** | 182 | 9 / 3 | 124 | 4 | **365** |

**怎么读这两个数**：

- **262 / 365 行是可信的**（与亮色版同源：browse 亮色 379、detail 亮色 441，暗色多出的部分来自稿暗色稿里额外的骨架/说明块）。
- **124 行颜色类不可信**：实现仍是亮色 token，这 124 行是「稿暗色 vs 实现亮色」的颜色差，不是实现错了。
- 因此这两屏**不进施工单**，只作为「结构/尺寸已量」的底账。

### 1.3 要真正把颜色也测上，需要什么（一句话给排班）

抓一份**暗色 `--dsw-*` 快照**（同 `tokens.css` 口径），落成 `harness/styles/tokens-dark.css`，夹具按 `data-theme="dark"` 引入。
获取方式二选一：① `real-device-probe.mjs` 补 `--theme dark` 并在暗色主题的真实实例上抓；
② 由用户在暗色主题下打开设置页，导出一次 computed styles（与 tokens.css 同脚本）。
**在这份快照到位前，任何「深色屏颜色差」的数字都不该进验收。**

---

## 2 `market-install`（M-5 五步对映态）

| 项 | 值 |
| --- | --- |
| 参与映射条目 | 28 |
| 改 / 折叠 | **98 / 71** |
| 缺 / 多 | 4 / 3 |
| 改行最多 | 步骤序号 23 / 卡容器 15 / 复核·卡 15 / 步骤名 11 / 步骤 8 |

### 2.1 起手方式（按类型逐字段核，没硬凑）

上轮在 detail 上连踩三次「缺必填字段」，这次先读类型再写：

```ts
MyInstallState = { itemId, detail: MarketDownloadResult | null, selectionState,
                   conflictResolutions, importing, importResult, error }
MarketDownloadResult = { …MarketItemDetail 字段, zipPath, plan, status, warnings }
```

关键点：`install.detail` **不是** `MarketItemDetail`，而是 `MarketDownloadResult`（多 `zipPath` + `plan`）。
`MyConfigsInstall` 把 `detail.zipPath` / `detail.plan` 原样交给 `MarketImportReview`（`MyConfigsInstall.tsx:87-88`），
所以 `plan` 必须带 `pathMappings`（detail 那屏的坑）。按这条写，一次通过、`pageerror` 0。

### 2.2 结构差（值得记）

- **步骤条：稿 6 步 ↔ 实现 4 步**（记「缺」3 条：步骤 / 序号 / 步骤名，各 稿 6 实 4）。
  稿把导入页那 6 段（选择 → 分析 → 预览与决策 → 确认 → 执行 → 完成）整套搬过来，
  而市场「装回本地」是 5 步对映（`market-chat-screen-list.md` 偏离 2：下载替代「选择文件」、执行与确认合一）。
  ⇒ **这是稿与实现的口径差**：稿多画了「执行」段。**不建议改实现**，应记「稿口径」（等用户裁）。
- 页头行/页标题的「缺 / 多」是映射层叠（`md.head` 与 `sync-head` 都挂在这屏），不影响结论。

---

## 3 徽章排班结论（采纳 41.2%）

| 屏 | 改 | 徽章 |
| --- | --- | --- |
| market-browse | 379 | 246 |
| market-myconfigs | 330 | 228 |
| market-detail | 441 | 0（无徽章条目参与） |
| **合计** | **1 150** | **474 = 41.2%** |

- **徽章主战场 = `market-browse` + `market-myconfigs`（474 行）**：同步页那套「作用域类 + 纯文本」的写法可直接复用，
  一次收 474 行（两屏都是 `MarketPanel` 下的条目徽章，与 sync 的 `.syncPage .badge` 同构）。
- **`market-detail` 的主块不是徽章**：是事实块（事实项 139 + 事实值 56 + 事实标签 55 = 250 行），
  成因是稿把导入复核的信息块画得比实现多（稿 26 组 ↔ 实现 11 组）——**结构差，改 CSS 吃不到**，要走 tsx 加块。
- 排班含义：market 空间提到 sync 之后第一位的前提成立，但**只在 browse/myconfigs 成立**；detail 与 install 属结构差，别排进纯 CSS 批次。

---

## 4 提交与判定

本轮改动：`market-page-screens.tsx`（+3 屏：两个 dark、install）、3 个新 `*.html`、`style-map.json`（只追加 + 把 dark/install 加进对应条目的 `only`）、
6 份 `style-diff-mc-*` 产物、本文件。

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 深色两屏出数 | **PASS** | 391 / 493；并按 颜色/尺寸/其余 三类切开（§1.2） |
| 「真实暗色拿不到」的结论 | **PASS** | §1.1 三条仓库证据（探针参数、tokens.css 头、CSS 无 dark 选择器） |
| `market-install` 出数 | **PASS** | 98 / 折叠 71，`pageerror` 0 |
| 徽章排班结论 | **PASS** | §3，474/1150 可复算 |
| 深色屏颜色侧验收 | **NOT VERIFIED** | 无暗色 token 快照；这两屏颜色类 124 行不可信 |
| `market-install` 步骤条 6 vs 4 | **NOT VERIFIED（待裁）** | 属稿口径差，不建议改实现 |
| typecheck / build | **PASS** | **0 / 0**（`ref-01` 红已被工兵的 `.envPage` 清掉） |

实测退出码：`npm run typecheck` → `0`；`npm run build` → `0`；`build.mjs` → `0`；两批 `style-diff` → `0`。
