# night-mc4 · 深色两屏施工单 + chat-rollback-preview(nopoint) + 稿缺陷裁决落档

作者：首页夹具
时间：2026-12-09 夜 第七轮

---

## 0 结论摘要

| 项 | 结果 |
| --- | --- |
| 深色两屏施工单 | 可信行 **267 / 369**，按组件聚合见 §1；颜色 **124 × 2 行单列**在 §2，**不可验** |
| `market-install` 步骤条 6 vs 4 | 裁决已落：**以实现为准，记稿缺陷**（§3，写进 `night-market-chat.md`） |
| 新增屏 `chat-rollback-preview`（`nopoint` 档） | **出数 44 行 / 折叠 44 / 缺 0 / 多 0** |
| 徽章 474 行 | 已派工（browse + myconfigs 作用域），本施工单里标「已派工，不重复列」 |

---

## 1 深色两屏施工单（只含可信的尺寸/结构行）

口径：`market-browse-dark` 391 行里扣掉 124 行颜色 → **267 行可信**；
`market-detail-dark` 493 行里扣掉 124 → **369 行可信**。
这些行只涉及字号 / 行高 / 内边距 / 间距 / 宽高 / display / gap / 字重，**与 token 无关**，亮色下同样成立。

### 1.1 `market-browse-dark`（267 行）

| 序 | 组件 | 可信行 | 稿值 → 当前值（示例） | 备注 |
| --- | --- | --- | --- | --- |
| 1 | 市场·徽章 | **208** | font-weight 500↔400 / line-height 15↔18 / padding 0 8↔0 6 | **已派工**（browse 亮色的 246 行同一批），不重复列 |
| 2 | 市场·筛选下拉 | 20 | font-size 13↔12.5 / line-height 13↔21 / padding-right 10↔8 | 与 sync 的 select 同一原语，改作用域即可 |
| 3 | 市场·条目头 | 15 | — | 条目行内部排版 |
| 4 | 市场·搜索框 | 11 | — | 输入框内距 |
| 5 | 卡容器 / 列表卡 | 6 + 6 | — | 与 browse 亮色同源 |

**可执行部分（扣掉已派工的徽章 208）≈ 59 行**：筛选下拉 20 + 条目头 15 + 搜索框 11 + 卡 12。

### 1.2 `market-detail-dark`（369 行）

| 序 | 组件 | 可信行 | 稿值 → 当前值（示例） | 备注 |
| --- | --- | --- | --- | --- |
| 1 | 复核·事实项 | **130** | font-size 12.5↔14 / line-height 18.75↔21 / padding-top 6↔0 | 与亮色 detail 的 139 行同源 |
| 2 | 复核·事实值 | 48 | font-family 代码栈↔系统栈 / font-weight 400↔600 / line-height 18↔21 | 稿把值当等宽文本 |
| 3 | 复核·事实标签 | 44 | — | 与事实项同一栅格 |
| 4 | 卡容器 / 复核·卡 | 22 + 22 | — | — |
| 5 | 复核·步骤序号 | 12 | — | 与 install 的步骤条同源 |

**但请先读 §4 的前置判断**：事实块合计 **222 行（130+48+44）**，而亮色 detail 上我给的结论是「事实块是结构差（稿 26 组 ↔ 实现 11 组），CSS 吃不到」。
两件事不矛盾：**行数是「已配对上的那些对的属性差」，组数差是「配对不上的部分」**。
所以：这 222 行改 CSS 能吃到的是「已存在的那 11 组的排版」，**补不齐 15 组缺失**。施工时按这个预期走。

---

## 2 不可验分区（颜色 124 × 2 = 248 行）——**不进施工单**

| 屏 | 颜色行 | 为什么不可验 |
| --- | --- | --- |
| `market-browse-dark` | 124 | 实现深色靠宿主注入 `--dsw-*` 换值；`harness/styles/tokens.css` 只有亮色快照（402 个变量，无暗色块）。这 124 行是「稿暗色 vs 实现亮色」的 artifact |
| `market-detail-dark` | 124 | 同上 |

**解锁条件（一条）**：抓一份暗色 `--dsw-*` 快照 → `harness/styles/tokens-dark.css`，夹具按 `data-theme="dark"` 引入。
路径二选一：① `real-device-probe.mjs` 补 `--theme dark`，在暗色主题的真实实例上抓；② 用户在暗色主题下导一次 computed styles。
**在此之前，任何深色颜色差都不计入验收。**

---

## 3 稿缺陷清单（本轮裁决落档）

| # | 稿的问题 | 裁决 | 处置 |
| --- | --- | --- | --- |
| 1 | `market-install` 步骤条画 **6 步**（选择 → 分析 → 预览与决策 → 确认 → 执行 → 完成），实现 4 步 | **以实现为准，记稿缺陷** | 市场「装回本地」里**没有「选择文件」这一步**（下载代替），稿直接搬了导入页的 6 段，其中一截在本流程里不存在。**等用户确认**；不为对齐稿去加一段不存在的步骤 |
| 2 | `market-detail` 事实块 26 组 ↔ 实现 11 组 | 记「实现信息密度低」，**不改稿** | 属真结构差，走 tsx 加块（不在 CSS 批次） |

第 1 条已同步追加到 `night-market-chat.md` 的稿缺陷清单。

---

## 4 `chat-rollback-preview` 只做了 `nopoint` 档（说明为什么）

- 该屏稿声明 5 档（`preview / nopoint / running / failed / result`），**默认 baked 档是 `preview`**。
- `preview` 档要 `RollbackPreviewResult`（`rollback-view.ts:549`）的 `storage` / `workspace` / `session` 三层嵌套，
  逐字段反推的成本高于本轮预算，且我在 `market-detail` 上已连踩三次「缺必填字段」——不硬凑。
- 选了稿里**真实存在**的 `nopoint` 档：实现侧有对应分支（`port.rollbackPoints()` 返回空列表 ⇒ `LoadState='nopoint'`），
  实测渲染出「这个回合没有可回退的点…」+ 取消，与稿该档一致。
- 按测量口径铁律：**夹具显示哪档就用稿的哪档**（`--design-state nopoint`），不按最低百分比挑。

**数字**：`改 44 / 折叠 44 / 缺 0 / 多 0`（参与条目 20：遮罩、卡片、头行、标题、正文、页脚、关闭、说明行、次按钮）。

**下一档（`preview`）需要什么**：一份 `RollbackPreviewResult` 的最小实例（`storage` + `workspace` + `session` 三段各给一个真实形状），
以及 `rollbackPointPreview()` 返回它。这条比 `market-upload` 便宜，建议排在 `market-upload` 之前。

---

## 5 徽章派工标注

`market-browse` 246 + `market-myconfigs` 228 = **474 行**已派给还原工兵（走 `marketPage` 作用域类）。
本施工单 §1.1 第 1 行（browse-dark 徽章 208 行）**与之同源**，一次作用域类两处同时受益，故标注「已派工，不重复列」。

`market-detail` / `market-install` 的徽章不参与（该两屏无徽章条目命中）。

---

## 6 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 深色施工单（可信部分） | **PASS** | §1，267 / 369 行，按组件聚合 + 示例值 |
| 颜色行单列并标不可验 | **PASS** | §2，248 行 + 解锁条件 |
| install 步骤条裁决落档 | **PASS** | §3 + `night-market-chat.md` 追加 |
| `chat-rollback-preview` 出数 | **PASS** | 44 / 折叠 44 / 缺 0 / 多 0，`pageerror` 0 |
| 该屏 `preview` 档 | **NOT VERIFIED** | 需 `RollbackPreviewResult` 三层嵌套；本轮只做 `nopoint` |
| 深色颜色侧验收 | **NOT VERIFIED** | 无暗色 token 快照 |
| typecheck / build | **本轮只碰 audit** | 未跑（未动 `src/**`）；如需可复跑，`build.mjs`（夹具打包）退出码 **0** |

实测退出码：`build.mjs` → `0`；`style-diff --space market-chat --screens chat-rollback-preview --design-state nopoint` → `0`。
