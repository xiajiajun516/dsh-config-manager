# 夹具投影偏移体检（全量 57 屏）

- 只读扫描。基线 `HEAD 04906130`。探针 `.tmp/probe-harness-pin2.mjs`（一次性，未入库）
- 目的：把「哪些屏的 harness html 缺 `[data-cm-dialog]` 投影覆盖块、缺的应有值是多少」一次性列清 —— 补完以后所有读数才可比
- 口径见 `measurement-protocol.md` **陷阱 5**

---

## 0. 结论

| 项 | 数 |
| --- | ---: |
| 稿里有弹窗的屏 | **18** |
| 偏移**正确**（与稿逐像素吻合） | **5**（`library` 五屏） |
| 偏移**数值错** | **4**（sync 三屏实测错；另三屏同 html 同值） |
| **缺覆盖块** | **5** |
| 有弹窗但**无夹具页** | **1** |
| 稿无弹窗（不需要偏移） | **39** |

> 「数值错」按缺块同等处理：读数一律标「夹具偏移不可用」。

---

## 1. 全表（18 屏有弹窗）

公式：`应有 left = 稿弹窗 x − (slot.x + paddingLeft)`；`top` 同理用 `paddingTop`。槽位内容区原点实测 `[data-slot="main"]`。

| # | 空间 | 屏 | 稿弹窗 (x,y,w,h) | 槽位原点 | **应有 left/top** | harness 现状 | 判定 |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | sync | `sync-autosync` | 380,141,520,519 | 453,87 | **−73 / 54** | 有 −49 / 54 | ❌ x 偏 **+24** |
| 2 | sync | `sync-channel-config` | 380,165,520,470 | 453,87 | **−73 / 78** | 有 −49 / 78 | ❌ x 偏 **+24** |
| 3 | sync | `sync-push-preview` | 380,230,520,341 | 453,87 | **−73 / 143** | 有 −49 / −33 | ❌ x +24、**y 偏 −176** |
| 4 | sync | `sync-settings` | 380,30,520,740 | 453,87 | **−73 / −57** | 有 −49 / −33 | ❌ **双轴各偏 +24** |
| 5 | home | `picker` | 380,30,520,740 | 453,87 | **−73 / −57** | 有 −49 / −57 | ❌ x 偏 **+24** |
| 6 | home | `schedule` | 380,30,520,740 | 453,87 | **−73 / −57** | **缺块** | ❌ 缺 |
| 7 | env | `env-profile-drawer` | 665,171,340,530 | 453,87 | **+212 / 84** | **缺块** | ❌ 缺（丙类抽屉，右对齐） |
| 8 | library | `library-consult` | 380,142,520,516 | 453,87 | −73 / 55 | 有 −73 / 55 | ✅ |
| 9 | library | `library-delete` | 430,308,420,184 | 453,87 | −23 / 221 | 有 −23 / 221 | ✅ |
| 10 | library | `library-inspect` | 380,106,520,588 | 453,87 | −73 / 19 | 有 −73 / 19 | ✅ |
| 11 | library | `library-pull` | 410,290,460,219 | 453,87 | −43 / 203 | 有 −43 / 203 | ✅ |
| 12 | library | `library-restore` | 380,54,520,692 | 453,87 | −73 / −33 | 有 −73 / −33 | ✅ |
| 13 | three-pages | `about-release-notes` | 379,151,522,497 | 453,87 | **−74 / 64** | 有块无 left（工兵在补） | ⚠️ 进行中 |
| 14 | three-pages | `about-update` | 379,206,522,388 | 453,87 | **−74 / 119** | **缺块** | ❌ 缺 |
| 15 | three-pages | `activity-cancel` | 379,213,522,375 | 453,87 | **−74 / 126** | 有块无 left（工兵在补） | ⚠️ 进行中 |
| 16 | market-chat | `chat-rollback-preview` | 360,251,560,298 | **304,68** | **+56 / 183** | **缺块** | ❌ 缺（chat 壳，原点不同） |
| 17 | market-chat | `market-dialogs` | 430,292,420,217 | 453,87 | **−23 / 205** | **缺块** | ❌ 缺 |
| 18 | market-chat | `chat-rollback-preview-dark` | 360,251,560,298 | 304,68 | **+56 / 183** | **无夹具页** | ❌ 无页 |

### 1.1 直接可抄的覆盖块（按行号取值）

```css
/* sync 六屏（settings 同一块）：注意 x 是 −73，不是 −49 */
[data-cm-dialog] { position: absolute !important; left: -73px !important; top: -33px !important; margin: 0 !important; transform: none !important; width: 520px !important; }

/* sync-settings：top 是 −57（现 −33 偏 24） */
[data-cm-dialog] { position: absolute !important; left: -73px !important; top: -57px !important; margin: 0 !important; transform: none !important; }

/* sync-push-preview：top 是 143（现 −33 偏 176） */
[data-cm-dialog] { position: absolute !important; left: -73px !important; top: 143px !important; margin: 0 !important; transform: none !important; }

/* schedule / picker（520×740 同稿） */
[data-cm-dialog] { position: absolute !important; left: -73px !important; top: -57px !important; margin: 0 !important; transform: none !important; }

/* three-pages */
[data-cm-dialog] { position: absolute !important; left: -74px !important; top: 64px !important; margin: 0 !important; transform: none !important; }   /* about-release-notes */
[data-cm-dialog] { position: absolute !important; left: -74px !important; top: 119px !important; margin: 0 !important; transform: none !important; }  /* about-update */
[data-cm-dialog] { position: absolute !important; left: -74px !important; top: 126px !important; margin: 0 !important; transform: none !important; }  /* activity-cancel */

/* env-profile-drawer（右对齐抽屉） */
[data-cm-dialog] { position: absolute !important; left: 212px !important; top: 84px !important; margin: 0 !important; transform: none !important; width: 340px !important; }

/* market-chat */
[data-cm-dialog] { position: absolute !important; left: -23px !important; top: 205px !important; margin: 0 !important; transform: none !important; }  /* market-dialogs */
[data-cm-dialog] { position: absolute !important; left: 56px !important; top: 183px !important; margin: 0 !important; transform: none !important; }   /* chat-rollback-preview(-dark) */
```

> **`!important` 必须保留**：模块 CSS 由 `harness.js` 运行时注入 `<head>`，在页面 `<style>` 之后；不加就被同特异性覆盖（`restore.html:19` 的注释记过这条）。

---

## 2. 两类「看起来有块其实不对」的细节

**① sync 的 −49 是「按槽位 border box」算的，pixel-diff 却按 content box 裁。**
槽位 rect `(429,87)`，`padding-left: 24` ⇒ 内容区原点 `453`。`380 − 429 = −49`（错），`380 − 453 = −73`（对）。差 24 = 一个 `padding-left`。**sync 六屏 x 全部偏 +24**（`settings` 的 top −33 也是同理：`30 − 63 = −33`，而正确是 `30 − 87 = −57`）。

**② `sync-push-preview` 的 y 偏 176px 是复制粘贴的痕迹。**
稿弹窗 341 高、垂直居中于 800 ⇒ top 230；相对槽位 87 ⇒ **+143**。现钉 −33（与 `sync-settings` 同一个值），差 176。⇒ 那屏 44.3% 里有一大块是这 176px，不是内容差。

---

## 3. 稿无弹窗的 39 屏（不需要偏移）

`sync-banners`、`sync-channel-menu`、`sync-confirm`、`sync-conflict`、`sync-diff`、`sync-main`、`sync-restore`、`sync-v2-tasks`、`sync-workdir`、`export`、`foreign`、`home`、`import-detail`、`import`、`env-cleanup`、`env-health-attention`、`env-health`、`env-incident-drawer`、`env-profiles`、`env-repair-layout`、`env-repair-sessions`、`env-repair`、`env-rollback-preview`、`env-rollback`、`env-space`、`library`、`about`、`activity`、`history`、`home-recent-runs`、`chat-entry`、`chat-rollback-diff`、`market-browse-dark`、`market-browse`、`market-detail-dark`、`market-detail`、`market-install`、`market-myconfigs`、`market-upload`

> 其中 sync 的 8 屏**夹具里已有块但稿里没有弹窗**（`confirm`/`conflict`/`diff`/`main`/`restore`/`banners`/`v2-tasks`/`workdir`）—— 那些块**是空转的**（实现侧没有 `[data-cm-dialog]` 时它不匹配任何元素），不影响读数；但它说明这 8 屏的「实现是弹窗、稿是页内卡片」**是结构差**，与偏移无关。

---

## 4. 判定

| 项 | 判定 |
| --- | --- |
| 全量 57 屏扫描（稿侧几何 + harness 文件） | **PASS**：18 有弹窗 / 39 无弹窗，逐屏给应有 left/top |
| 五屏库页偏移正确性 | **PASS**：−73 / −23 / −43 / −73 / −73 与稿**逐像素吻合**（公式在 5 个独立屏上自检通过） |
| 「有块但数值错」三屏 | **PASS**：sync x+24（六屏同 html 同值）、settings 双轴 +24、push-preview y 176 |
| 缺块 5 屏 + 无页 1 屏 | **PASS**（清单 + 可直接抄的块） |
| 补完后各屏真实百分比 | **NOT VERIFIED**（本轮不改 harness，工兵正在改 `activity-cancel` / `about-release-notes`，避免撞车） |
| `env-profile-drawer` 的 340 宽是否需同时改 | **NOT VERIFIED**：偏移块里给了 `width:340px`，但丙类还要内容重排（见 `night-inline-spread.md` §2），单靠偏移不会进门 |
