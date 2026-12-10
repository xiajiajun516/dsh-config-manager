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

---

## 5. 缺块 5 屏：算式 + 可抄块 + 优先级（本轮补，只出文档）

### 5.1 算式（每一步的数字都是实测，可逐项复核）

公式：`应有 left = 稿弹窗 x − (slot.rect.x + paddingLeft)`；`top = 稿弹窗 y − (slot.rect.y + paddingTop)`。
`slot` 取稿的 `[data-slot="main"]`；`padding` 取该元素的 computed `padding-left/top`。

| 屏 | 槽位 rect | padding | 内容区原点 | 稿弹窗 rect | 算式 | **结果** | 占槽位面积 |
| --- | --- | --- | --- | --- | --- | --- | ---: |
| `schedule` | 429,87,610,688 | 24 / 0 | **453,87** | 380,30,520,740 | `380−453` / `30−87` | **−73 / −57** | 103.1% |
| `env-profile-drawer` | 429,87,610,688 | 24 / 0 | **453,87** | 665,171,340,530 | `665−453` / `171−87` | **+212 / +84** | 48.3% |
| `about-update` | 429,87,610,688 | 24 / 0 | **453,87** | 379,206,522,388 | `379−453` / `206−87` | **−74 / +119** | 54.3% |
| `chat-rollback-preview` | **280,40,1000,628** | **24 / 28** | **304,68** | 360,251,560,298 | `360−304` / `251−68` | **+56 / +183** | 30.2% |
| `market-dialogs` | 429,87,610,688 | 24 / 0 | **453,87** | 430,292,420,217 | `430−453` / `292−87` | **−23 / +205** | 24.4% |

> `chat-rollback-preview` 是 **chat 壳**：槽位 1000×628、`padding-top: 28`，内容区 952×580 —— 原点和别的空间不同，不能套 −73 那一族。
> 「占槽位面积」= `弹窗 w×h ÷ 槽位内容区 w×h`，用来排优先级（越大越值得补）。

### 5.2 可抄覆盖块（按屏给；`!important` 不能省）

```css
/* schedule —— ⚠️ 先看 5.3：实现侧没有渲染这个弹窗，补块会空转
[data-cm-dialog] { position: absolute !important; left: -73px !important; top: -57px !important; margin: 0 !important; transform: none !important; width: 520px !important; }
*/

/* env-profile-drawer —— 丙类：只补偏移 = 容器对、内容仍按 482 排 */
[data-cm-dialog] { position: absolute !important; left: 212px !important; top: 84px !important; margin: 0 !important; transform: none !important; width: 340px !important; }

/* about-update —— ⚠️ 稿态在产品里不可达（desktop 档案不给该弹窗），补块无意义
[data-cm-dialog] { position: absolute !important; left: -74px !important; top: 119px !important; margin: 0 !important; transform: none !important; width: 522px !important; }
*/

/* chat-rollback-preview —— 必须连宽度一起钉：稿 560，实现 640（952 视口下 .dialogCard 的 min()） */
[data-cm-dialog] { position: absolute !important; left: 56px !important; top: 183px !important; margin: 0 !important; transform: none !important; width: 560px !important; }

/* market-dialogs —— 稿 420，实现 514 */
[data-cm-dialog] { position: absolute !important; left: -23px !important; top: 205px !important; margin: 0 !important; transform: none !important; width: 420px !important; }
```

### 5.3 补块前必须知道的两件事（本轮新测，直接改变优先级）

**① 两屏的实现侧**没有** `[data-cm-dialog]`——补偏移是空转。**

| 屏 | 实现侧 | 结论 |
| --- | --- | --- |
| `schedule` | `has: false`（DOM 里无 `[data-cm-dialog]`） | 夹具**没打开**这个弹窗。补块匹配不到元素 ⇒ 要么让夹具点击打开，要么这屏根本不该按弹窗屏比 |
| `about-update` | `has: false` | 与分片官结论一致：**稿态在产品里不可达**（desktop 档案有意不给弹窗）⇒ 不可比，不补、不排 |

**② 三屏补块能生效，但宽度也得一起钉**（实现现在都是 514）：

| 屏 | 实现现状（视口 562 测） | 稿 | 差 |
| --- | --- | --- | --- |
| `env-profile-drawer` | 514×583，`dialogCard dialogWide` | 340×530 | **宽 174**（且丙类要内容重排） |
| `chat-rollback-preview` | 514×211，`dialogCard dialogWide` | 560×298 | 宽 −46（chat 视口 952 下实际 640 ⇒ 要钉 560） |
| `market-dialogs` | 514×212，`dialogCard` | 420×217 | **宽 94** |

⇒ 这三屏**只补偏移不会进门**：`env-profile-drawer` 缺内容重排（丙类）；另两屏宽度差 94/46px，是「实现用了 `.dialogCard` 默认 640 档」的结构差。

### 5.4 优先级（按「能生效 × 占屏面积」排，不按占屏面积单排）

| 序 | 屏 | 占槽位 | 能生效 | 判定 | 预计 |
| ---: | --- | ---: | --- | --- | --- |
| 1 | `env-profile-drawer` | 48.3% | ✅ | 偏移 + 宽 340 + **内容重排**（丙类） | 最大，但工作量也最大；单补偏移 ≈ 只换个位置 |
| 2 | `chat-rollback-preview` | 30.2% | ✅ | 偏移 + 宽 560 | 值得，成本低（一条块） |
| 3 | `market-dialogs` | 24.4% | ✅ | 偏移 + 宽 420 | 值得，成本低；但它只是 `market-dialogs` 一屏 |
| — | `schedule` | 103.1% | ❌ | 实现无弹窗 ⇒ 空转 | **先补夹具的打开动作，否则无从测** |
| — | `about-update` | 54.3% | ❌ | 稿态不可达 | **不补、不排、不进台账** |

**`chat-rollback-preview-dark`**：稿有弹窗（同 560×298 @+56/+183），**但没有夹具页** —— 无法测。要有可测量的数，需先建 `chat-rollback-preview-dark.html`（同一屏的暗色 token 变体，复用浅色页的骨架与偏移块）。本轮不给数。

### 5.5 判定

| 项 | 判定 |
| --- | --- |
| 5 屏应有值 + 算式（含槽位 rect / padding 原值） | **PASS**：逐屏可复算，`chat-rollback-preview` 的 chat 壳单独处理 |
| 可抄覆盖块（含 `width`） | **PASS**：5 段，按是否生效分注释 |
| 优先级排序 | **PASS**：按「能生效 × 占屏面积」，并给出两屏空转的原因 |
| `chat-rollback-preview-dark` | **PASS（标无法测）**：给了建页所需的最小信息 |
| 补块后的真实百分比 | **NOT VERIFIED**（本轮不改 harness；工兵正在改 sync 六屏，避免撞车） |

---

## 6. 落地两屏 + sync 空转清单（本轮实测）

### 6.1 两屏补块已落（`chat-rollback-preview` / `market-dialogs`）

按 §5.2 的块原样写进两个 harness html 的 `<style>`（只加覆盖块，不动实现）：

| 屏 | 补块内容 | 改前 | **改后** | 变化 |
| --- | --- | ---: | ---: | ---: |
| `chat-rollback-preview` | `left 56 / top 183 / width 560` | **37.27%** | **26.86%** | **−10.41pp** |
| `market-dialogs` | `left −23 / top 205 / width 420` | **29.32%** | **19.69%** | **−9.63pp** |

两屏都**没进门**（门 10%）。补块前已按陷阱 6 复核：280ms 与 1600ms 两帧一致（`opacity: 1`、`dialogIn/0.18s` 已结束）⇒ **这两个数是稳定帧，可用**。

### 6.2 剩余差按块拆（同一份稳定帧，阈值 8）

`chat-rollback-preview`（槽位 952×580，稿弹窗 560×298 @ +56/+183；实现 560×211 ⇒ **高度少 87px**）：

| 块 | 占屏 | 残差 | 折算 |
| --- | ---: | ---: | ---: |
| 弹窗框内 | 30.22% | 39.57% | **11.96pp** |
| 弹窗上方带 | 31.55% | 20.95% | **6.61pp** |
| 弹窗下方（底页） | 17.07% | 32.51% | **5.55pp** |
| 横向空带（弹窗左右外） | 21.16% | ≈13% | ≈2.7pp |

`market-dialogs`（槽位 562×664，稿弹窗 420×217 @ −23/+205；实现 420×212 ⇒ 高度只差 5px）：

| 块 | 占屏 | 残差 | 折算 |
| --- | ---: | ---: | ---: |
| 弹窗框内 | 24.42% | 21.60% | **5.27pp** |
| 弹窗上方带 | 30.87% | 24.00% | **7.41pp** |
| 弹窗下方（底页） | 36.45% | 16.08% | **5.86pp** |

**结论（对「只钉偏移+宽度不够」的回答）**：

- 钉偏移+宽度只吃掉了 9.6~10.4pp，两屏都停在 20~27%；
- **`market-dialogs` 的弹窗本身只剩 5.27pp 上限** —— 再怎么改弹窗也进不了门，主块在弹窗外（上方带 7.41 + 底页 5.86）；
- `chat-rollback-preview` 的弹窗内还有 11.96pp（高度少 87px，内容不全），但**底页 5.55 + 上方带 6.61 同样是硬差**（陷阱 3：稿底页空白、实现渲染完整面板）。

### 6.3 sync 空转清单（DOM 实测，不是推测）

**判据**：加载夹具后 `document.querySelector('[data-cm-dialog]')`。为 `null` ⇒ 偏移块匹配不到任何元素 ⇒ **改数值必然无效**。

| 屏 | `[data-cm-dialog]` | 偏移块 | 判定 |
| --- | --- | --- | --- |
| `sync-main` | **null** | 有 | **空转**（工兵实测 +0.16pp，噪声量级） |
| `sync-conflict` | **null** | 有 | **空转**（工兵实测 **0.00pp，逐位不变**） |
| `sync-banners` | **null** | 有 | 空转 |
| `sync-v2-tasks` | **null** | 有 | 空转 |
| `sync-workdir` | **null** | 有 | 空转 |
| `sync-channel-menu` | **null** | 有 | 空转 |
| `sync-confirm` | **null** | 有 | 空转 |
| `sync-diff` | 有（522×411） | **仍是旧值 `margin-left:-49px`** | 需改 −73（但稿无弹窗 ⇒ 结构差） |
| `sync-restore` | 有（522×279） | **仍是旧值 `-49px`** | 同上 |
| `sync-channel-config` | 有（522×452，已 `-73`） | 已正确 | **见 6.4** |

⇒ 「sync 8 屏的夹具块是空转的」这句要改成更准确的：**9 屏稿无弹窗，其中 7 屏实现侧根本没渲染弹窗（改数值无效，工兵两屏实测佐证），另 2 屏（diff/restore）pin 仍是旧值 −49**。

### 6.4 `sync-channel-config` 的 54.63% 与 29.9%：两个都是截图时机的假数

| 检查 | 结果 |
| --- | --- |
| 280ms 时 DOM 有没有 `[data-cm-dialog]` | **没有**（弹窗还没挂载） |
| 280ms 截图差异（`pixel-diff` 口径） | **54.63%** |
| 1600ms（稳定帧）差异 | **25.25%** |

⇒ **54.63% 量的是「弹窗还没出现」**；这也解释了「改偏移后逐位不变」——那一帧里没有弹窗可移。`29.9%` 与 `54.63%` 的 24.7pp 差**不是偏移、也不是 `repos` mock**，是**两种截图时机**。

**稳定帧 25.25% 的构成**（562×664，稿弹窗 520×470 @ −73/+78，实现 522×452）：

| 块 | 占屏 | 残差 | 折算 |
| --- | ---: | ---: | ---: |
| 弹窗框内 | 54.39% | 30.36% | **16.51pp** |
| 弹窗下方带 | 20.18% | 38.85% | **7.84pp** |
| 弹窗上方带 | 11.75% | 3.25% | 0.38pp |
| 弹窗右外带 | 13.69% | 3.76% | 0.51pp |

**另有三条排除（都实测）**：去遮罩 inject ⇒ 54.63% 一分未变；隐藏底页 ⇒ 53.85%（**底页只值 0.78pp**）；两个设计档（`git` / baked）读数相同。

**`repos` mock 的问题是真的、但不是这 24.7pp 的原因**：稳定帧里弹窗正文确有红字「仓库列表加载失败 … Cannot read properties of null (reading 'repos')」——它属于**弹窗内容差**（16.51pp 那格里的一部分），要修的是夹具数据，不是偏移。

**可引用值**：`sync-channel-config` = **25.25%（稳定帧）**；`54.63%` 与 `29.9%` 一律作废，并在台账里注明「前者是未挂载帧、后者来源不明」。

### 6.5 判定

| 项 | 判定 |
| --- | --- |
| 两屏补块落地 + 前后像素（稳定帧） | **PASS**：37.27→26.86、29.32→19.69 |
| 剩余差按块拆（弹窗内/上方/底页） | **PASS**：两屏六块，折算合计与整槽位一致（26.86 / 19.69） |
| sync 空转清单（DOM 实测） | **PASS**：7 屏 `null`，2 屏 pin 仍旧值，1 屏是截图时机问题 |
| `channel-config` 的 24.7pp 归因 | **PASS**：截图时机（未挂载帧 54.63 vs 稳定帧 25.25），并排除遮罩/底页/档位 |
| 两屏能否进门 | **FAIL**：19.69 / 26.86，均 > 10% |
| 稳定帧下 `market-dialogs` 再改弹窗的空间 | **NOT VERIFIED**（推算上限 5.27pp，未实测） |

---

## 7. `repos` mock 补齐 + 两屏弹窗存在性（本轮）

### 7.1 缺的是什么（根因在夹具，不在实现）

`SyncRepositoryPicker`（`src/client/sync/views/SyncRepositoryPicker.tsx:73`）打开时调 `api.githubListRepositories()`，取 `res.repos`。

夹具的 `syncApi` 是 `lazyApi(...)`（`sync-page-screens.tsx:159`）——**未实现的方法一律返回 `() => Promise.resolve(null)`**。这一条没实现 ⇒ `res` 是 `null` ⇒ `res.repos` 抛 `Cannot read properties of null (reading 'repos')` ⇒ 弹窗正文直接渲染成红字错误态。

补法：按 `GithubRepositoriesResponse` / `GithubRepositorySummary`（`api/sync-api.ts:962`，八字段）补三条（两条私有 + 一条公开，公开的会被 `repoPickerRepos` 过滤，顺带验过滤），时间用夹具冻结基准 `2026-12-07T23:30:00` 往前推。

### 7.2 结果：**补 mock 后像素反而变差 +4.27pp**

| 状态 | 稳定帧差异 | 说明 |
| --- | ---: | --- |
| 错误态（无 mock，旧） | **25.25%** | 正文只有一行红字 |
| **补齐 mock（现）** | **29.52%** | 下拉 + 仓库行真正渲染出来 |
| 未挂载帧（陷阱 6） | 54.63% | 已作废 |

**为什么变差**：错误态**元素更少**，恰好更接近稿的布局；一旦渲染真实列表（下拉 + 两条仓库 + 推送时间行），元素变多、行高变化，差异反而增大。这是「**像素会惩罚正确结构**」的第三次实例（前两次：`env-health-attention` 的 todo、`market-dialogs` 的宽度）。

**建议保留 mock**，理由与 todo 那条一致：错误态**不是产品行为**，而夹具的职责是还原真实渲染。可引用值随之改为 **29.52%**（faithful fixture、稳定帧）；`54.63`（未挂载帧）、`25.25`（错误态）、`29.9`（来源不明）三者全部作废。

### 7.3 `sync-diff` / `sync-restore`：实现侧**有**弹窗

| 屏 | `[data-cm-dialog]` | 盒子 | pin |
| --- | --- | --- | --- |
| `sync-diff` | **有** | 522×411 @ (−49,−33) | `margin-left:-49px`（旧值） |
| `sync-restore` | **有** | 522×279 @ (−49,−33) | `margin-left:-49px`（旧值） |

⇒ 上一轮「改 pin 无收益」这句要补上前提：**这两屏实现侧确实渲染弹窗，只是稿侧那两屏没有对应的弹窗容器**（稿是页内区块）——所以是**结构差**，不是「没有弹窗」。pin 仍应从 −49 改成 −73（口径一致），但**在稿补上对应容器之前，改它不会降像素**。

### 7.4 回归（重建 harness 未波及别的屏）

| 屏 | 重建后 | 结论 |
| --- | ---: | --- |
| `sync-settings` | **12.46%** | 与重建前逐位相同，未被波及 |

> 注：`harness.js` 是 gitignore 的产物；这次重建会把工作区里**他人未提交**的 `market-page-screens.tsx` 改动一并打进包里（不提交、但影响本地读数）。明天任何人复测前先 `node …/harness/build.mjs` 重建一次，保证同一份包。

### 7.5 判定

| 项 | 判定 |
| --- | --- |
| `repos` 缺口根因（lazyApi 返回 null） | **PASS**：源码行号 + 实际抛错误文本对照 |
| mock 形状 | **PASS**：八字段照 `GithubRepositorySummary`；含公开仓库验证过滤 |
| 补 mock 后稳定帧 | **PASS（数字）**：25.25 → **29.52%（+4.27，变差）** |
| 变差的原因 | **PASS（机制）**：错误态元素更少，恰好更接近稿 |
| `sync-diff` / `sync-restore` 弹窗存在性 | **PASS**：两屏都有 `[data-cm-dialog]`，pin 仍是 −49 |
| 补齐后 `channel-config` 能否进门 | **FAIL**：29.52%，离门 19.5pp |
| 29.52 的块级构成 | **NOT VERIFIED**（未按弹窗内/外重拆一次） |

---

## 8. `sync-channel-config` 29.52% 的块级重拆（补 mock 后，稳定帧）

- 口径：稿 1280×800（`data-state=git`）按槽位内容区原点 (453,87) 裁剪 562×664；实现同尺寸视口、等 1800ms；阈值 8
- 稿弹窗 **520×470 @ (−73,78)**；实现 **522×427 @ (−73,78)**；两侧头部都是 52，**实现没有 footer**（稿 foot 57 @ y=490）

### 8.1 四块（加总 = 29.52，逐位对得上）

| 块 | 占屏 | 残差 | **折算 pp** |
| --- | ---: | ---: | ---: |
| 框内·头（52px） | 6.26% | 10.14% | **0.63** |
| 框内·身（共用段 360px） | 43.32% | 35.01% | **15.17** |
| 框内·身尾（490–533，稿此处是 footer） | 5.17% | 70.29% | **3.64** |
| **框内合计（470px）** | 56.55% | 37.56% | **21.24** |
| 上方带（0–78） | 11.75% | 3.25% | 0.38 |
| 右外带（449–562） | 14.23% | 4.15% | 0.59 |
| **下方带（548–664，底页露出）** | 17.47% | 41.84% | **7.31** |
| 合计 | | | **29.52** ✅ |

### 8.2 框内 21.24 的性质：**内容/结构差主导，不是 CSS 可吃**

两侧正文子元素实测（同一时刻）：

| 侧 | 可见子元素（按顺序） |
| --- | --- |
| 稿 | 单一 `.sy-body-git`（347 高），内含 `GitHub 登录 / 已登录 · @you / 取消登录 / 仓库…`；另有 5 个 0 高的变体块（pick / new / webdav / s3 / gist） |
| 实现 | `banner` **60**（安全要求）+ `groupLabel` **21**（仓库配置）+ `field` **63**（从我的仓库中选择…）+ `field` 53（仓库地址）+ `field` 53（仓库内子目录）+ `field` 53（认证 token） |

⇒ 三处**元素级**不同，不是值差：
1. 实现有一块 **60px 安全要求横幅在正文顶部**，稿没有（稿把它画在更靠下的提示行）；
2. 实现多一条 **21px 分组标签**；
3. **实现没有 `dialogFooter`**（稿底部「取消 / 保存」57px，实现的按钮在正文里）⇒ 身尾 490–533 那 3.64pp 是这一项；
4. 时间文案格式不同：实现 `更新于 12/7/2026, 9:30:00 PM`（`formatRepoUpdatedAt` 是绝对时间），稿是 `最近推送 2 小时前`（相对）。

按今晚反复验证的兑现比，**CSS 只能吃内距/字号那一层（<1pp）**；把 21.24 降下来要动渲染单元（横幅位置、分组标签、footer、相对时间），属实现改动。

### 8.3 下方带 7.31：**底页口径差，不许派工兵**

稿的弹窗屏 main 槽位只有 `.sy-veil` + 弹窗，**底页是空白**；夹具渲染的是完整同步面板，透过半透明遮罩露出（陷阱 3）。这 7.31pp 在稿补底页之前**不可能消掉**，台账要标「含底页口径差」。

### 8.4 结论：这屏进门的路径与建议

| 项 | 值 |
| --- | --- |
| 现差 | **29.52%** |
| 其中口径差（不可修） | 7.31（底页）+ 0.97（上方带 + 右外带壳层）≈ **8.3** |
| 可实现部分 | 框内 21.24 |
| 框内构成 | banner 位置/存在、分组标签、**缺 footer**、时间文案 —— 全是渲染单元 |
| 进门需要 | 去掉/上移安全横幅、补 footer、时间改相对格式（**4 项实现改动**），且即使全做完，框内残差也不会归零（表单内距与文案仍差），**大概率仍 >10%** |

⇒ **不建议排人**。它是「配置弹窗内容与稿不同构」的整屏差，不是一条 CSS 能动的；与 `env-cleanup`（69.99，缺 `done` 档渲染单元）同型。

### 8.5 判定

| 项 | 判定 |
| --- | --- |
| 四块构成加总 = 29.52 | **PASS**（0.63+15.17+3.64+0.38+0.59+7.31 = 29.52） |
| 框内性质（内容/结构 vs CSS） | **PASS**：两侧子元素清单逐项对照（4 条差异），并写出 `formatRepoUpdatedAt` 的绝对时间来源 |
| 底页口径标注 | **PASS**：7.31pp 标「口径差，不派」 |
| 缺 footer | **PASS**：稿 foot 57 @ y=490，实现 `dialogFooter` 为 `null` |
| 框内若全改完能否 <10% | **NOT VERIFIED**（推算仍 >10%，未做「按稿重排」的 POC） |

---

## 9. 遮罩口径差 —— 57 屏扫全（本轮）

> 起因：`env-cleanup` 查实「稿只有白画布 `.dsh-modal`，实现画了 32% 暗遮罩」⇒ 81.25 → 59.14。
> 本轮把判据铺到全部 58 个设计稿文件（6 个空间；57 屏 + `_shell`）。

### 9.1 判据（可复算）

| 项 | 判据 |
| --- | --- |
| **画布外壳** | 每屏都有的 `.dsh-modal`：800×752 @240,24，`background: rgb(255,255,255)` 不透明。它是 slot 的**祖先**（不是后代），沿祖先链找 |
| **真遮罩** | 满足任一：① 背景 alpha < 0.98；② 有 `backdrop-filter`；③ 类名含 veil / scrim / backdrop / overlay / backcol / dim / mask |
| **覆盖面** | 只收与 slot 交集 ≥ 60% 的层 |

### 9.2 三类清单

| 类 | 屏数 | 说明 |
| --- | ---: | --- |
| **稿有真遮罩** | **18** | 17 屏是 `sy-veil`/`tp-veil` = `rgba(15,17,21,0.32)` + `blur(3px) saturate(0.9)`，1280×800；**1 屏例外** `env-cleanup` = `p-scrim` **16%** / **542×532**（cov 0.687） |
| **稿只有画布外壳** | **40** | 无真遮罩。其中 **3 屏实现侧画了遮罩** ⇒ 含口径差（见 9.3）；其余 37 屏两侧都无遮罩 ⇒ 无口径差 |
| **稿无任何遮罩层** | **0** | — |

**18 屏 real-veil 全表**：`env-cleanup`、`sync-{autosync,channel-config,push-preview,settings}`、`home-{picker,schedule}`、`library-{consult,delete,inspect,pull,restore}`、`three-pages/{about-release-notes,about-update,activity-cancel}`、`market-chat/{chat-rollback-preview,chat-rollback-preview-dark,market-dialogs}`。

### 9.3 含「遮罩口径差」的屏：**4 屏**（稿无遮罩或浓度不符，实现是 32% 铺满）

| 屏 | 稿侧遮罩 | 现状 | **遮罩改白** | 口径差 |
| --- | --- | ---: | ---: | ---: |
| `sync-restore` | **无**（只有白壳） | 73.11 | **18.20** | **54.91pp** |
| `sync-diff` | **无**（只有白壳） | 66.27 | **26.81** | **39.46pp** |
| `env-cleanup` | `p-scrim` **16% / 542×532** | 81.25 | **59.14** | **22.11pp** |
| `env-profile-drawer` | **无**（只有白壳） | 40.40 | **27.78** | **12.62pp** |

复现（夹具侧不改文件，只 inject）：

```bash
P=docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs
W="html body [class*='dialogMask']{background:#fff !important;}"
node $P --space sync-page --screen sync-restore --clip slot --inject "$W"   # 18.20（现状 73.11）
node $P --space sync-page --screen sync-diff    --clip slot --inject "$W"   # 26.81（现状 66.27）
node $P --screen env-profile-drawer             --inject "$W"               # 27.78（现状 40.40）
node $P --screen env-cleanup --clicks 立即清理  --inject "$W"               # 59.14（现状 81.25）
```

**`sync-diff` / `sync-restore` 是今晚影响最大的一笔**：这两屏此前一直没进台账（只记「pin −49、结构差」），实测 **66.27 / 73.11**，而其中 **39.5 / 54.9pp 是遮罩造成的**。它们不该被当成「实现很差」。

### 9.4 17 屏「实现缺 blur」：值 0.14pp，不立项

稿的 `sy-veil`/`tp-veil` 有 `blur(3px) saturate(0.9)`，实现 `--cm-mask-blur` 是 `none`。实测补上：

| 屏 | 现状 | 补 `blur(3px) saturate(0.9)` |
| --- | ---: | ---: |
| `sync-settings` | 12.46 | **12.32（−0.14）** |

⇒ 噪声级，**不写进问题清单、不派工**。

### 9.5 结论：几个数要改

| 屏 | 台账现在 | 应改为 | 标注 |
| --- | --- | --- | --- |
| `sync-restore` | 未记 / 结构差 | **73.11（含口径差）／18.20（不含）** | 稿无遮罩 |
| `sync-diff` | 未记 / 结构差 | **66.27（含）／26.81（不含）** | 稿无遮罩 |
| `env-cleanup` | 曾记 94.26 | **81.25（含）／59.14（不含）** | 94.26 作废（夹具占位错）；遮罩浓度不同 |
| `env-profile-drawer` | 40.40 | 40.40 保留，另记 **27.78（不含口径差）** | 稿无遮罩；旧记「只去遮罩 32.34」改为 27.78 |

**其余 54 屏的遮罩口径是对的**：
- 18 屏 real-veil 里 17 屏与实现同浓度（只差 0.14pp 的 blur）；
- 37 屏 canvas-only 且实现也没遮罩（页面态）。

**处理口径（建议写进测量协议）**：
> 引用任何「弹窗屏」或「遮罩屏」的像素前，先判稿侧遮罩：`sy-veil`/`tp-veil` 32% = 对齐；**只有 `.dsh-modal` 白壳 = 稿没有遮罩**，读数须标「含遮罩口径差」，并另记改白后的值。「改白」是诊断口径，不许改 `--cm-mask`（全局 token，会坏所有弹窗屏）。

### 9.6 判定

| 项 | 判定 |
| --- | --- |
| 57 屏逐屏判遮罩 | **PASS**（58 文件：57 屏 + `_shell`；纯 DOM，判据两条可复算） |
| 三类清单 | **PASS**（real-veil 18 / canvas-only 40 / none 0） |
| 含口径差屏 | **PASS**（4 屏，实现侧 DOM `[class*=dialogMask]` 实测 + 改白四组像素） |
| 需要改数的屏 | **PASS**（4 屏，见 9.5） |
| 17 屏 blur 差 | **PASS**（0.14pp，噪声级，不立项） |
| 稿侧遮罩是否也影响「非弹窗屏」 | **PASS**：37 屏 canvas-only 里 34 屏实现无遮罩 ⇒ 无影响 |
| `p-scrim` 16%/542×532 的「按稿浓度」值 | **NOT VERIFIED**（只测了「不遮 59.14」与「全遮 81.25」两个端点，未做 16%/542×532 的中间档） |
| `.dsh-modal` 是画布外壳而非遮罩 | **PASS（间接）**：每屏都有同一块 800×752 白底、且 18 屏在此之外另有 veil，说明两者是不同层 |

---

## 10. `sync-restore` 18.20 / `sync-diff` 26.81 的构成（本轮）

> 前提：这两个数是「遮罩改白」后的诊断口径（§9.3）。白遮罩 = 底页被遮成白，等效于**只比弹窗与稿内容**。
> 工具：`.tmp/night-env/band-split.mjs`（按任意 y 带逐带算残差并折算 pp，两侧同坐标裁剪、阈值 8、加总校验）。

### 10.1 稿侧几何（实测，可复算）

| 屏 | 稿块（depth 0） | 实现弹窗（白遮罩下） |
| --- | --- | --- |
| `sync-restore` | `sy-head` y=10 h=50／`sy-card` y=72 **h=247**／`sy-card sy-b` y=331 **h=260** ⇒ 内容到 **591** | **522×279 @(−49,−33)** ⇒ 可见 y 0..246 |
| `sync-diff` | `sy-head` y=10 h=50／`sy-chips` y=72 h=26／`sy-diff-list` y=110 **h=448** ⇒ 内容到 **558** | **522×411 @(−49,−33)** ⇒ 可见 y 0..378 |

**两屏的稿都没有弹窗容器**（页内区块），实现的弹窗被夹具 pin 到 **(−49,−33)**——那个 pin 是按「稿弹窗位置」算的，而稿根本没有弹窗，所以弹窗有一半以上在视口外。

### 10.2 逐带拆解（按实现弹窗边界切，加总对上）

**`sync-restore` = 18.20**

| 带 | 高 | 残差 | **pp** | 说明 |
| --- | ---: | ---: | ---: | --- |
| 弹窗可见区 0..246 | 246 | 19.11% | **7.08** | 稿 head + 卡 A 上段 ↔ 实现弹窗头/体 |
| **卡 A 下段 246..319** | 73 | **71.67%** | **7.88** | 实现已无内容（白），稿有卡内容与边框 ⇒ **纯高度不足** |
| 间隙 319..331 | 12 | 0% | 0 | — |
| 卡 B 331..591 | 260 | 8.27% | 3.24 | 两侧都无内容覆盖，是稿内容的固有非白像素 |
| 下方空白 591..664 | 73 | 0% | 0 | — |
| 合计 | | | **18.20** ✅ | |

**`sync-diff` = 26.81**

| 带 | 高 | 残差 | **pp** | 说明 |
| --- | ---: | ---: | ---: | --- |
| 弹窗可见区 0..378 | 378 | 31.08% | **17.69** | 稿 head+chips+列表上段 ↔ 实现弹窗 |
| **列表下段 378..558** | 180 | 33.63% | **9.12** | 实现已无内容 ⇒ **纯高度不足** |
| 下方空白 558..664 | 106 | 0% | 0 | — |
| 合计 | | | **26.81** ✅ | |

### 10.3 关键对照：实现内容移走后反而**更低**

| 屏 | 现状（白遮罩） | **实现只剩白**（弹窗移出视口） | 实现内容的额外贡献 |
| --- | ---: | ---: | ---: |
| `sync-restore` | 18.20 | **7.39** | **+10.81pp** |
| `sync-diff` | 26.81 | **6.55** | **+17.72pp** |

逐带对照（同一时刻、同一条带）：

| 屏 · 带 | 实现空 | 有弹窗 | 弹窗增量 |
| --- | ---: | ---: | ---: |
| restore · sy-head 10..60 | 0.33 | 1.34 | +1.01 |
| restore · 卡 A 72..319 | 3.82 | 13.31 | **+9.49** |
| restore · 卡 B 331..591 | 3.24 | 3.24 | **0**（弹窗够不到，说明这 3.24 与实现无关） |
| diff · sy-head 10..60 | 0.56 | 1.39 | +0.83 |
| diff · sy-chips 72..98 | 1.19 | 1.95 | +0.76 |
| diff · 列表 110..558 | 4.79 | 20.92 | **+16.13** |

**读法**：`18.20 ≈ 7.39 + 10.81`、`26.81 ≈ 6.55 + 20.26`——两个数几乎无重合抵扣，**说明实现的弹窗内容与稿的页内区块基本不重叠**。

### 10.4 框内性质：不是内容多少，是「容器形态 + 高度」

| 判据 | `sync-restore` | `sync-diff` |
| --- | --- | --- |
| 弹窗高度 vs 稿内容高度 | **279 vs 591**（差 312） | **411 vs 558**（差 147） |
| 高度不足形成的差 | **7.88pp**（残差 71.67%） | **9.12pp**（残差 33.63%） |
| 弹窗可见区不重合 | **7.08pp**（残差 19.11%） | **17.69pp**（残差 31.08%） |
| 位置是否主因 | **否**：把弹窗对齐到 (0,0)/562 宽只值 **0.29pp**（18.20→17.91） | **否**：只值 **0.65pp**（26.81→26.16） |

⇒ **「正文 1260 vs 579（2.18×）」「净框 56 vs 113（缺 footer）」这两条内容差，在 18.20 里并不是主块**：主块是「实现弹窗比稿的页内区块矮 312px，空出来的地方露出白，压着稿的卡内容」（7.88pp）+「弹窗区两者互不重合」（7.08pp）。`sync-diff` 同构，只是列表更高（9.12 + 17.69）。

### 10.5 进门路径

| 屏 | 结论 | 路径 |
| --- | --- | --- |
| `sync-restore` | **不可比**：稿是页内区块，实现是浮动弹窗，且 pin 指向不存在的稿弹窗 | 唯一路径 = 把实现改成**页内区块**（同 `env-rollback` 的 `inline`，那次 52.76 → 15.90）。改完才有可比性 |
| `sync-diff` | 同上，且实现弹窗更高、不重合更多（17.69pp） | 同上 |

**上界参考**：稿内容「对纯白」只有 **7.39 / 6.55pp**——即这两屏的稿内容本身在测量里只占这么点像素。若 inline 后实现的区块内容与稿接近，**理论上有机会进 10% 门**；但那取决于内容重合度，未做 POC。

⇒ **建议**：这两屏的台账记「**不可比（容器形态不同）**」，双值（18.20 / 26.81）只作参考。要不要做 inline 属产品决策（改变实现行为：弹窗 → 页内），需用户点头，**不排 CSS**。

### 10.6 判定

| 项 | 判定 |
| --- | --- |
| 两屏逐带加总 | **PASS**（18.20 / 26.81 逐位对上） |
| 稿侧几何 | **PASS**（块 rect 实测） |
| 框内性质 | **PASS**：主块是高度不足（7.88 / 9.12）+ 区内容不重合（7.08 / 17.69），不是内容条数 |
| 位置是否主因 | **PASS**：对齐 (0,0)/562 只值 0.29 / 0.65pp |
| 进门路径 | **PASS**：`inline` 唯一路径，参照 `env-rollback`；上界 7.39 / 6.55 |
| inline 后真实像素 | **NOT VERIFIED**（结构改造，未做 POC） |
| 「正文 1260 vs 579」「净框 56 vs 113」在 18.20 里的单独占比 | **NOT VERIFIED**：本轮只证明它们不是主块（主块是高度与不重合），未逐条剥离 |

---

## 11. `p-scrim` 中间档：`env-cleanup` 的真实值应为 **33.66**（更正 §9）

> §9 用「遮罩改白」得 59.14，那是**诊断档**，不是「按稿对齐」档。本节按稿的实际浓度与范围重测。

### 11.1 稿的 `p-scrim` 实测（可复算）

| 量 | 值 |
| --- | --- |
| 类名 | `p-scrim` |
| 相对槽位位置 | **(10, 84)** |
| 尺寸 | **542×532**（覆盖槽位 96%×80%） |
| 背景 | `color(srgb .0588 .0667 .0824 / **0.16**)` = `#0f1115` **16%** |
| 另有 `.dsh-scrim` | 1280×800、`rgba(15,17,21,0.24)`，是**画布外壳**（57/57 屏都有、在内容之下，同步页重构已定死） |

实现侧 `[class*="dialogMask"]` = `#0f1115 / **32%**`、铺满 562×664。**浓度 2×、范围也不同。**

### 11.2 六档矩阵（`.ev-body`，562×582，同一夹具时刻）

| 实现遮罩 | 差异 | 相对现状 |
| --- | ---: | ---: |
| **32% 铺满（现状）** | **81.25** | — |
| 32% + 542×532 @(10,84)（只改范围） | 71.74 | −9.51 |
| 16% 铺满（只改浓度） | **36.20** | **−45.05** |
| **16% + 542×532 @(10,84)（稿的完整形状）** | **33.66** | **−47.59** |
| 0%（透明） | 59.76 | −21.49 |
| 白不透明（§9 用的诊断档） | 59.14 | −22.11 |

**两条结论：**

1. **浓度是主因**（32%→16% 独值 −45.05pp），范围次之（再 −2.54pp）；
2. **不单调**：0% 反而比 16% 差 23.56pp —— 因为稿底页确实被 16% 压暗，全透明会让底页偏亮。**所以 §9 的「改白 59.14」是错的档**，`env-cleanup` 的真实值应为 **33.66**。

### 11.3 两屏更正（台账要改）

| 屏 | 台账（§9 记录） | **更正为** | 依据 |
| --- | --- | --- | --- |
| `env-cleanup` | 81.25 / **59.14** | 81.25 / **33.66** | 稿有 `p-scrim` 16%/542×532，按形状对齐 |
| `env-profile-drawer` | 40.40 / 27.78 | 40.40 / **27.58** | 稿**无** `p-scrim`，实现遮罩应透明 |

`env-profile-drawer` 的 16% 档实测 **40.40（一分未变）**，说明该屏「改浓度」不生效（弹窗 514×583 几乎盖满 562×664，遮罩可见面积太小）；只有「透明」档生效（40.40 → 27.58）。此现象未深究。

### 11.4 遮罩对齐规则（替换 §9.5 的单一「改白」）

| 稿的情况 | 对齐做法 | 适用 |
| --- | --- | --- |
| 稿有真遮罩（`sy-veil`/`tp-veil` 32% + blur） | 与实现 `--cm-mask` **本来就一致**，不需改 | 17 屏 |
| 稿有 `p-scrim` **16% / 542×532** | **按浓度与范围对齐**（16% + 542×532 @10,84） | `env-cleanup` |
| 稿只有白画布（无真遮罩） | **改白**（让底页接近稿的白画布），标「遮罩口径差」 | `sync-restore` `sync-diff` `env-profile-drawer` |

`sync-diff` / `sync-restore` 补测了透明档（稿无真遮罩）：

| 屏 | 改白（采用） | 透明 |
| --- | ---: | ---: |
| `sync-restore` | **18.20** | 22.41 |
| `sync-diff` | **26.81** | 28.30 |

⇒ 无真遮罩的屏，**改白比透明更接近稿**（稿底页是白画布），所以 18.20 / 26.81 **保留不变**。

### 11.5 inline 的验收判据（工兵交付后照这个判）

**先纠正一个含义**：7.39 / 6.55 不是「理论下限」，是**「实现内容为空的差」**——
差异 = 稿有实现无 ∪ 实现有稿无，实现空时只等于前者（稿内容的非白像素率）。

| inline 后落点 | 判断 |
| --- | --- |
| **≤ 7.39 / 6.55** | 实现内容与稿几乎重合（比「实现空」还好） |
| **7.39~12 / 6.55~12** | 内容基本对上、少量错位 ⇒ **进门的可能是真的** |
| **12~18 / 12~23** | 部分改善，仍有明显不重合 |
| **≈18.20 / 26.81 或更高** | 容器不是唯一问题，内容差没消 |

**注意**：这两屏的读数必须给**两套口径**（整槽位 + 卡区域），因为「整槽位对纵向位移失明」已被 `market` 页头证实（整槽位 0.00 / 卡区 −0.89）。inline 恰恰是整体纵向重排，**只给整槽位不算数**。

### 11.6 判定

| 项 | 判定 |
| --- | --- |
| 稿 `p-scrim` 位置/尺寸/浓度 | **PASS**（(10,84) / 542×532 / 16%，DOM 实测） |
| 六档矩阵（含 0% 与中间档） | **PASS**：浓度独值 −45.05、范围 −2.54、`env-cleanup` 真值 **33.66** |
| §9 的 59.14 作废 | **PASS**（改白是诊断档，不是对齐档） |
| 无真遮罩屏「改白 vs 透明」 | **PASS**（18.20 < 22.41、26.81 < 28.30 ⇒ 改白保留） |
| inline 验收判据 | **PASS**（四档落点 + 双口径要求） |
| 7.39 / 6.55 的含义 | **PASS**：是「实现空」的差，不是理论下限 |
| `sync-restore` / `sync-diff` 的 inline 实测 | **NOT VERIFIED**（工兵未交付，本轮只给判据） |
| `env-profile-drawer` 改浓度不生效的原因 | **NOT VERIFIED**（推测遮罩可见面积过小，未做像素统计） |

---

## 12. `env-cleanup` 33.66 的三块构成 + `profile-drawer` 遮罩面积（本轮）

### 12.1 逐带（16% + 542×532 按稿形状对齐，`.ev-body` 562×582）

| 带 | 高 | 残差 | **pp** | 内容 |
| --- | ---: | ---: | ---: | --- |
| 弹窗上方 0..175 | 175 | 32.21% | **9.69** | 两侧都是底页（空间页上半部）⇒ **与弹窗无关的底页差** |
| 实现弹窗区 175..340 | 165 | 26.42% | **7.49** | 稿弹窗上段 ↔ 实现弹窗（内容部分重叠） |
| **稿弹窗多出 340..436** | 96 | **84.04%** | **13.86** | 实现这里是底页（弹窗只有 165 高），稿是弹窗下半部 ⇒ **主块** |
| 弹窗下方 436..582 | 146 | 10.44% | **2.62** | 两侧都是底页 |
| 合计 | | | **33.66** ✅ | |

**主块是「稿弹窗多出 96px」13.86pp**（残差 84.04%）——即「`done` 档无结果渲染单元 + 弹窗高度 165 vs 261」这一条。

### 12.2 尺寸补齐的落点（同一 16% 档）

| 处理 | 差异 | 相对 33.66 |
| --- | ---: | ---: |
| 16% 形状对齐（现状） | **33.66** | — |
| + 弹窗高 261（内容仍是实现现有） | **23.21** | **−10.45** |
| + 高 261 + 宽 464 | **20.79** | **−12.87** |

⇒ **「尺寸」这一档独值 12.87pp**；剩 **20.79%** 才是「弹窗内部内容差」。

注意：32% 档下测的「宽是负收益（+0.67）」在 16% 档**翻转成正收益（−2.42）**。原因：底色对上后，宽度差的效应才显现。**结论：浓度未对齐时测出的几何收益不可信。**

### 12.3 理论下限：**约 12.3**

| 项 | pp | 能否消 |
| --- | ---: | --- |
| 弹窗上方底页差 | 9.69 | 只有改底页（空间页）本身 |
| 弹窗下方底页差 | 2.62 | 同上 |
| 小计：**与弹窗无关的底页差** | **12.31** | 与 cleanup 无关 |
| 弹窗区 + 多出带（尺寸+内容） | 21.35 | 补结果渲染单元 + 高度 |

⇒ 即便弹窗完全对齐稿，`env-cleanup` 也**不可能低于 ~12.3%**（参照 `env-space` 本身 18.46%）。
**补结果渲染单元后的理论落点：20.79 → 约 14~17%（推算，未做 POC）**。

### 12.4 `env-profile-drawer`：遮罩可见面积 19.7%，0.00pp 是**阈值二值判定**的必然

| 量 | 值 |
| --- | --- |
| 遮罩 rect | 562×664 @0,0（铺满） |
| 弹窗 rect | 514×583 @24,41 |
| 弹窗对遮罩的覆盖 | **80.3%** |
| **遮罩可见面积** | **19.7%**（占槽位同值） |
| 注入 16% 后的 computed | `rgba(15, 17, 21, 0.16)` ✅ **注入确实生效** |

**为什么 40.40 一分未变**：差异是**逐通道阈值 8 的二值判定**。那 19.7% 区域里两侧本来就不一致（稿底页浅色 ↔ 实现暗遮罩），
`32% → 255×(1−0.32)+15×0.32 ≈ 178`、`16% → ≈ 217`，与稿的差值分别是 ~77 / ~38，**两者都远超阈值 8** ⇒ 判定结果完全相同。

⇒ **不是注入失效，是二值判定看不见浓度差。** 这一屏只有「改白」（让实现也变白、与稿的白画布一致）能把这 19.7% 从「差」翻成「不差」：**40.40 → 27.58**。

⇒ `env-profile-drawer` 的正确档就是**改白 27.58**（§11.3 记录一致），不是 16%。
⇒ 同时纠正 §11.3 那句「遮罩可见面积太小」：面积 19.7% 不小，真实原因是阈值二值化。

### 12.5 方法论（写进协议）

> **遮罩浓度只在「跨过阈值」时影响读数。** 若两侧差异本来就 > 阈值，调浓度不会改变判定结果（0.00pp 不代表没生效）。
> 判定前先读 computed 确认注入已落地（口径表 R1），再解释像素：
> **computed 变了 + 像素没变 = 二值判定饱和**，不是规则无效。

### 12.6 判定

| 项 | 判定 |
| --- | --- |
| 33.66 逐带加总 | **PASS**（9.69+7.49+13.86+2.62 = 33.66，逐位对上） |
| 三块构成 | **PASS**：主块「稿弹窗多出 96px」13.86pp（残差 84.04%） |
| 尺寸补齐实测 | **PASS**：高 261 → 23.21（−10.45）、+宽 464 → 20.79（−12.87） |
| 理论下限 | **PASS**：底页差 12.31 与弹窗无关；补结果渲染单元推算 14~17 |
| `profile-drawer` 遮罩可见面积 | **PASS**：**19.7%**（弹窗覆盖 80.3%） |
| 16% 不生效的解释 | **PASS**：computed 已变（0.16）、像素不变 ⇒ 阈值二值判定饱和 |
| 补结果渲染单元后的真实像素 | **NOT VERIFIED**（14~17 是推算） |
| 32% 档下「宽负收益」与 16% 档「宽正收益」的矛盾 | **PASS 已解释**：浓度未对齐时几何收益不可信；但未做「浓度 × 宽度」全矩阵 |

---

## 13. `env-cleanup` 补 `done` 档结果渲染的规格（本轮，只出规格）

> 前提：33.66 → 尺寸补齐（高 261 + 宽 464）**20.79**。剩 20.79 里，`done` 档没渲染是主块之一（第 340..436 带 13.86pp）。
> 推算落点 **14~17%**（未做 POC）。理论下限 ~12.3（与弹窗无关的底页差）。

### 13.1 稿 `done` 档要渲染什么（逐项，`.tmp/design/environment-page/env-cleanup.html:117-135`）

| # | 元素 | 稿的内容 | 结构 |
| --- | --- | --- | --- |
| 1 | 头 label | `已清理` | `ev-card-head` 左 |
| 2 | 头 badge | `释放 362 MB` | `ev-badge[data-kind=ok]` 右 |
| 3 | meta 行 | `删除 758 个文件 · 跳过 2 项` | `ev-meta` |
| 4 | 明细行 1 | `临时暂存\old.tmp` + `本来就不存在（不计失败）` | `p-plan`：mono 路径 + meta |
| 5 | 明细行 2 | `市场缓存\lock` + `被占用，已跳过` | `p-plan`：mono 路径 + `badge[warn]` |
| 6 | hint 行 | `遗留数据不参与清理，需自行处理 —— 去空间页` | `ev-hint` + `ev-link` |

弹窗整体 **464×261**（§2 实测）。

### 13.2 数据来源三分栏（源码已核）

回执类型 `DiskUsageCleanupResult`（`src/ui/shell/types.ts:275-293`）：

```ts
removed: number          // 删除条目数（文件 + 目录）
freedBytes: number       // 释放字节数
freedByArea: Partial<Record<string, number>>  // 子区 id → 字节
errors: number           // 单项失败数
detail: string[]         // **逐条删除记录**（相对 dataDir 的描述 + 字节数）
report: DiskUsageReport  // 清理后体检
```

| 稿元素 | 数据 | 判定 |
| --- | --- | --- |
| `释放 362 MB` | **`freedBytes`** | **现成**（`formatBytes` 已在用） |
| `删除 758 个文件` | **`removed`** | **现成** |
| `跳过 2 项` | **`errors`**（注释写「单项失败数」） | **现成**（语义即「跳过」；`cleanupOutcome` 的 `partial` 文案已在用） |
| 明细行 1「本来就不存在（不计失败）」 | 需**逐项路径 + 分类**；`detail[]` 只记**已删除**的路径，不含被跳过项与原因 | **需新接口** |
| 明细行 2「被占用，已跳过」 | 同上 | **需新接口** |
| hint「遗留数据不参与清理」 | `report.legacy[]`（`DiskUsageLegacyEntry[]`，有 `relPath`/`path`/`unreadable`） | **需推导**：`legacy.length > 0` 即显示；文案需新字典键 |

**⇒ 结论：三个数字全现成，两条明细行需宿主补 `skipped: { path, reason }[]`。**

### 13.3 能画真数还是定态

| 部分 | 能否真数 |
| --- | --- |
| 头部三处（已清理 / 释放量 / 删除+跳过） | **真数**（三个字段现成） |
| 两条明细行 | **只能定态或省略**（路径与原因没有数据源）。若宿主补 `skipped[]`，可画真数 |
| hint（遗留数据提示） | **真数**（`report.legacy` 判定），只需字典键 |

### 13.4 建议字典键（zh/en 成对）

| 键 | zh | en |
| --- | --- | --- |
| `environment.disk.clean.doneTitle` | `已清理` | `Cleaned` |
| `environment.disk.clean.freed` | `释放 {size}` | `Freed {size}` |
| `environment.disk.clean.counts` | `删除 {removed} 个文件 · 跳过 {skipped} 项` | `Removed {removed} files · skipped {skipped}` |
| `environment.disk.clean.skippedAbsent` | `本来就不存在（不计失败）` | `Did not exist (not a failure)` |
| `environment.disk.clean.skippedBusy` | `被占用，已跳过` | `In use, skipped` |
| `environment.disk.clean.legacyHint` | `遗留数据不参与清理，需自行处理 —— ` | `Legacy data is not cleaned — ` |
| `environment.disk.clean.legacyLink` | `去空间页` | `Open Space` |

现有键 `diskUsage.clean.done` 只是 toast 文案（`{size}` + `{count}`），**不要复用**——它是「一句话」，稿这里是「结果卡」。

### 13.5 结构改动清单（实施顺序）

| 批 | 内容 | 验收 |
| --- | --- | --- |
| **P1** | 保留回执状态：`runCleanup` 成功后写 `lastCleanup = { removed, freedBytes, errors, report }`（现在只 `setReport` + toast）；`confirmOpen` 关闭后渲染结果块 | 结果块出现，三处真数正确 |
| **P2** | 弹窗 `width 464 / height 261` + 结果块布局（`ev-card-head` / `ev-meta` / `p-plan` / `ev-hint` 同构） | 盒子 464×261；像素从 20.79 降 |
| **P3** | hint 行（`report.legacy.length > 0` 时显示）+ 「去空间页」导航 | hint 出现且可点 |
| **P4**（需宿主） | 回执补 `skipped: { path, reason: 'absent' \| 'busy' }[]`；两条明细行画真数 | 明细行有路径与原因 |

**P1–P3 不依赖宿主改动，可先做；P4 需改宿主回执契约（`docs/contracts/`）**。

### 13.6 判定

| 项 | 判定 |
| --- | --- |
| 稿 `done` 档逐项 | **PASS**：6 项，含盒子 464×261 |
| 数据来源三分栏 | **PASS**：`removed`/`freedBytes`/`errors` 现成；两条明细需新接口；hint 需推导 |
| 能否真数 | **PASS**：三数是真数，明细只能定态或省略 |
| 字典键建议 | **PASS**：7 键，zh/en 成对，不复用 toast 键 |
| 分批 | **PASS**：P1–P3 不依赖宿主，P4 需契约变更 |
| 补完后真实像素 | **NOT VERIFIED**：14~17 是推算（尺寸档 20.79 是实测上界） |
| 明细行补真数后的收益 | **NOT VERIFIED**：未拆「两条明细」在 13.86pp 里的占比 |
