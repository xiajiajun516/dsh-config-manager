# 测量口径表（全组共用）

> 引用本表的屏，数字才可比。**任何百分比报告必须写成「屏 / 态 / 工具 / HEAD」四元组**，缺一个都不可比。
> 本表维护者：同步页重构。基线 `HEAD 027bb860`（下有标注的除外）。

---

## 0. 三条规则

**规则 1：按「夹具实际显示的数据 / 所处阶段」选档，不按屏名猜。**
例：`sync-main` 夹具显示「12 个待推 / 1 冲突」→ 稿的 `pending`（有待推）；不是 `default`（已最新）。

**规则 2：禁止按最低百分比挑态。**
实测反例：`sync-main` 同一份实现，@`default` = 9.6%（进门）、@`pending` = 18.5%（没进门）。`default` 那档稿画的是「全部已最新 / 概览 0·0·0·0·2」，与夹具不是同一个界面 ⇒ **9.6% 是假达标**。

**规则 3：不传 `state` 时用的是稿的 baked 档，不是「无态」，报告必须写明是哪一档。**
稿 html 上写了 `<html data-state="…">`：`sync-main`=`pending`、`sync-settings`=`p1`、`sync-autosync`=`on`、`sync-restore`=`pick`、`about`=`upToDate`、`market-browse`=`default`、`home`/`export`=`default`。
⇒ 「没传 state」对 `sync-main` / `sync-autosync` 就等于「拿 baked 档比夹具的另一个档」，那些数不是错的，但**必须标注**。

---

## 1. 两个工具的分工（别混）

| 用途 | 工具 | 切态参数 | 谁切 |
| --- | --- | --- | --- |
| 整屏像素差 | `compare_design` | `state=<token>` | **工具自己切设计稿** |
| 逐声明差（映射元素） | `style-diff` | `--design-state <token>` | 脚本 `dataset.state = token` |

- 备态清单：`node audit/style-diff.mjs --space <空间> --screens <全部> --list-states`（会扫 html **和它链着的 css**；只扫 html 会漏 home / three-pages）。
- `style-diff` 的 `state-mismatch`：给了不存在的 token、或没给态且门控块全隐，都会报出来。
- **像素侧不需要 `--design-state`**；`--design-state` 只服务 `style-diff`。

---

## 2. 主表：每个屏该拿哪档

### 2.1 sync 13 屏

| 屏 | 该拿哪档 | 依据 | 现状 | 可比？ |
| --- | --- | --- | ---: | --- |
| `sync-main` | **`pending`** | 夹具 = 12 待推 / 1 冲突 | **18.5%** | ✅ |
| `sync-settings` | **`p1`** | 夹具开「同步内容」页签 | **33.3%** | ✅（主因是弹窗几何，见 §4） |
| `sync-autosync` | **`off`** | 夹具徽章「从未运行」 | **36.4%**（`on` 36.3%，差 0.1pp） | ✅ |
| `sync-channel-config` | **`git`** | 夹具是 Git 私有仓库表单 | **29.9%** | ✅（夹具缺 `repos` mock，见 §5） |
| `sync-confirm` | **`decide`** | 夹具是「逐项确认」步 | **13.5%** | ✅ |
| `sync-conflict` | **`view`** | 夹具点「看三方」后 | **11.1%** | ✅ |
| `sync-restore` | **`files`**（+ 新夹具 `sync-restore-objects`） | 稿 `files` = 弹窗 + 对象清单；夹具已推进到 objects 步 | **55.0%** | ✅（`pick`/`filesdiff` 不可比，见 §4） |
| `sync-workdir` | **`no-impl-state`** | 夹具只渲染主面板，稿 3 档无渲染单元 | 10.4%（分片官，隐藏两按钮后 10.0%） | ❌ 概念上不可比 |
| `sync-v2-tasks` | 无态（稿 `data-for`=0） | — | **9.3%** | ✅ |
| `sync-channel-menu` | 无态 | — | 13.4% | ✅ |
| `sync-diff` | 无态 | — | 像素未测（37 条「改」） | ⚠ 未测 |
| `sync-push-preview` | 无态 | — | 像素未测（105 条「改」） | ⚠ 未测 |
| `sync-banners` | 无态 | 提示带目录 | 像素未测（1 条「改」） | ⚠ 未测 |

### 2.2 其它空间（今晚已确认，可直接沿用）

| 屏 | 该拿哪档 | 现状 | 可比？ |
| --- | --- | ---: | --- |
| `library` | `default`（baked） | **0.7%** | ✅ 全项目最高 |
| `about` / `about-update` / `about-release-notes` | `upToDate`（baked） | 14.9%（about） | ✅（实现缺页壳与底部状态条） |
| `market-browse` | `default`（baked） | **25.3%** | ✅ |
| `home` | `default`（baked） | 16.8% | ✅（夹具行数限制） |
| `activity` / `history` | baked | 14.1% / 25.4% | ✅ |
| `env-health` | 无态（env 12 屏 `data-for` 全 0） | 17.8% | ✅ |

> **环境页整空间没有多态**：`--list-states` 对 12 屏全部返回「无」——它的多态是靠**拆成不同 html** 实现的（`env-health` 与 `env-health-attention` 是两个文件）。所以「env 多态没测到」这个说法不成立。

---

## 2.5 槽位与外壳：某些空间的稿把外壳画进了槽位，验收必须比「内容区」

**现象**：`compare_design` 只比设计稿的 `[data-slot="main"]`。但有两个空间的稿，把**宿主外壳**（页签条 / 底部状态条）也画进了这个槽位里 —— 真产品中这两块由宿主 `shellNav` / `statusBar` 渲染，**任何插件实现都不可能画出来**。它们的面积会被逐像素算成「实现差」，但其实是**测量口径差**。

**DOM 实测（`[data-slot="main"]` 内是否存在外壳元素，1280×800）**：

| 空间 | 槽位内的外壳元素 | 尺寸 | 面积 / 槽位内容区(562×664) | 验收该比哪块 |
| --- | --- | --- | ---: | --- |
| **environment-page**（12 屏） | `.ev-nav` 页签条 + `.ev-status` 状态条 | 562×44 + 546×30 | **11.0%**（Chief 报 11.15pp，差在分母取整） | **`.ev-body`** |
| **three-pages**（7 屏） | `.tp-nav` 页签条 + `.tp-status` 状态条 | 562×45 + 562×31 | **11.4%** | **`.tp-content`** |
| library-page | `.dsh-nav` / `.dsh-bar`（**在槽位外**） | — | 0 | 整槽位（现状即可） |
| home-page | 同上（在槽位外） | — | 0 | 整槽位 |
| sync-page | 同上（在槽位外） | — | 0 | 整槽位 |
| market-chat | 同上（在槽位外） | — | 0 | 整槽位 |

> 判据用 **DOM 查询**（`slot.querySelector('.ev-nav')`），不是文本搜索 —— html 里 `.dsh-nav` 出现在 `data-slot="main"` 之后的位置索引会被注释和内联样式骗，DOM 不会。
> 证据脚本：一次性探针 `.tmp/probe-shell-dom.mjs`（只读，未入库）。

**规则**：
1. env 与 three-pages 的像素数**必须注明是「比 `.ev-body` / `.tp-content`」还是「比整槽位」**；两者差 11pp 左右，混用等于换了把尺。
2. 这 11.0 / 11.4 pp 记为**测量口径差**，**不计入实现差**，也不派给工兵。
3. **扣减是推算，不是实测**：`现有百分比 − 11.4pp` 只能当量级参考。要写进验收，必须真按 `.tp-content` / `.ev-body` 截一次。

**已知影响（结账用，均标注为推算）**：

| 屏 | 整槽位 | 扣掉外壳后（≈−11.4pp） | 说明 |
| --- | ---: | ---: | --- |
| `about` | 14.9% | ≈3.5% | three-pages，外壳 11.4pp |
| `activity` | 14.1% | ≈2.7% | 同上 |
| `history` | 25.4% | ≈14.0% | 同上（真差仍在工具条/筛选） |
| `env-health` | 17.8% | ≈6.8% | env，外壳 11.0pp；另 `.p-band` 4.8pp 是真结构差 |

⇒ **明早排 env / three-pages 的施工顺序前，必须先按新口径重测一遍**，否则会把 11pp 的口径差当成实现差去追。

---

## 2.6 外壳口径之二：**实现侧**套了原语外壳（`TaskPanel`）—— 方向与 §2.5 相反

**现象**：§2.5 是**稿**把宿主外壳画进槽位（env / three-pages）。这一条相反：**稿只画 body，实现却套了一层原语外壳**。两边比整槽位时，那层外壳的 45px 头 + 12/16 内距会被逐像素算成「实现差」，但真产品里这层外壳由 `TaskShell` / `TaskPanel` 原语渲染，不属于被还原的那块内容。

**DOM 实测（`86cab178` 后的同一份包）**：

| 屏 | 稿 | 实现 | 差 |
| --- | --- | --- | --- |
| `sync-conflict` | `div.sy`：**y=0、宽 562**（只画 body） | `section.taskPanel` → `header.taskHead` **45 高** + `div.taskBody` **pad 12/16**；内容宽 **530**、起 **y=57** | 头 45 + 内距 12 |
| `sync-confirm` | 同上（`div.sy`，y=0 / 562） | 同上 | 同上 |

**与 §2.5 的关系**：不冲突、不重复。§2.5 说的是**宿主外壳**（`shellNav`/`statusBar`，`sync` 空间在槽位外，仍为 0）；这一条说的是**原语外壳**（`TaskPanel`），是**实现内部**多出来的一层。两者可同时存在。

**已实测（未按区域截，先用「隐藏外壳」测的差值）**：

| 屏 | 整槽位 | 去掉 `TaskPanel` 外壳 | 差 |
| --- | ---: | ---: | ---: |
| `sync-conflict` | 10.45% | **10.06%** | −0.39 |
| `sync-confirm` | 12.86% | **12.45%** | −0.41 |

**规则**：

1. 这类屏**必须同时给两个数**：「整槽位」与「内容区（`taskBody`）」，且**注明是哪一个**。只给整槽位会把外壳差记在实现头上。
2. 这 **−0.39 / −0.41** 记为**测量口径差**，**不计入实现差**，也不派给工兵。
3. **扣减是推算，不是实测**：上表是「隐藏 `taskPanel` 外壳后」的读数，属诊断值。要写进验收，**必须真按 `taskBody` 区域（起点 y=57、宽 530）截一次**，与 §2.5 规则 3 同一纪律。
4. **不得据此提前宣告达标**：`sync-conflict` 按此口径 **10.06%（差 0.06pp）**，但正式读数未出 ⇒ 台账写「**待正式重测**」，达标与否等区域截图的数。

**待办（谁做、判据）**：按 `taskBody` 区域重测 `sync-conflict` / `sync-confirm`，若 `sync-conflict` 正式读数 ≤10%，则它是**第 8 屏达标**（口径注明「按 `taskBody`」）。

---

## 2.7 `style-map.json` 的写入纪律（今晚被覆盖两次后定的规则）

**唯一写者分区**：

| 范围 | 唯一写者 |
| --- | --- |
| `sync` 空间（含 `pp.*` / `sro.*` / 弹窗壳条目） | **同步页重构** |
| `three-pages` / `market-chat` | 首页夹具 |
| `environment-page` / `library-page` / `home-page` 的屏条目 | 各自夹具负责人 |
| 跨空间共享条目（`sync-head` / `sync-alert*` 等无 `only` 的） | 改动前先在群里说一句，改完立即提交 |

**三条操作纪律**（两次覆盖事故的直接产物）：

1. **改动与提交压在同一条命令里**：`node <patch脚本> && git commit -- <path>`。分两步之间只要隔几十秒，另一个写者「以 HEAD 为底重写整个文件」就会把你的行冲掉。
2. **提交前先 `git status --porcelain -- '*style-map.json'`**：工作区有别人未提交的改动时，先等或只提交自己那份；**并确认自己的条目还在文件里**（`node -e "…find(id)"`），不要相信「我刚写过」。
3. **禁 `git add -A` / `git commit -a`**：今晚已四次把别人未提交的改动卷进提交。提交一律带 pathspec，提交后 `git show --name-only` 核对。

**为什么不能用「HEAD blob + 追加」以外的方式**：全量 `JSON.stringify` 重写会把别人的缩进与顺序一起改掉，diff 变成几百行，谁也看不出谁改了什么。

---

## 3. 概念上不可比（`no-impl-state`）与原因
| 屏 | 稿有 | 实现有 | 为什么不可比 |
| --- | --- | --- | --- |
| `sync-workdir` | 3 档（healed / blocked / commits） | 只有主面板 + 折叠的工作副本卡 | 切态后「改」恒为 6、门控可见块恒 1–2 个 ⇒ 实现侧无对应渲染单元 |
| `sync-v2-tasks` | 6 档（single / multi / log / failed / empty / queue） | 同上（v2 区折叠） | 同上 |

⇒ 这两屏要出真数字，**先让夹具展开那两块**（夹具工作，非 CSS、非口径）。

---

## 4. 已知的两类「假差」

**① 弹窗几何（夹具写死坐标）**
`harness/sync-*.html:17` 有一行 `[data-cm-dialog] { left:0!important; top:0!important; transform:none!important; margin-left:-49px; margin-top:-33px; }`。`-49/-33` 是**估出来的**相对坐标，把生产 CSS 的居中定位全部压掉。

受影响的屏：`sync-settings`（33.3%）、`sync-channel-config`（29.9%）、`sync-autosync`（36.4%）、`sync-restore-objects`（55.0%）——四屏的第一大红块都是「整块弹窗位置」。**修这一行，四个数都会掉。**

**② 稿的容器 ≠ 实现的容器**
| 屏 | 稿 | 实现 |
| --- | --- | --- |
| `sync-diff` | 页内区块（无遮罩、无弹窗） | `dialogMask` 模态框 |
| `sync-restore` @ `pick` | 页内区块（快照列表） | 弹窗 |
| `sync-restore` @ `filesdiff` | 弹窗 + 展开差异行 | 弹窗 + 对象清单（无展开） |

⇒ `sync-diff` 与 `sync-restore @ pick / filesdiff` 的数字**不进验收**。

---

## 5. 夹具待补（不影响口径，但会污染像素）

| 屏 | 缺什么 | 影响 |
| --- | --- | --- |
| `sync-channel-config` | `repos` mock | 弹窗里出现「仓库列表加载失败（Cannot read properties of null (reading 'repos')）」文案 → 红色块 |
| `sync-main` / `workdir` / `menu` | 稿这屏没有「采纳远端历史 / 重新克隆工作副本」，实现有 | workdir 实测这两个按钮只值 0.4pp（10.4→10.0），属**有意差异**，不删功能 |

---

## 5.5 已知陷阱（会造出假数字的几类）

**陷阱 1：`compare_design` 的抓图早于「长的」点击链。**
凡「点击推进后才能比」的夹具，点击链**总时长**要压到 **≲700ms**：

- ✅ **≲700ms 安全**：`sync-autosync` 的 260 + 400 = 660ms 实测能赶上（截图是「设置」页签，「内容」页签的 740 高子类没被误挂）；
- ⚠️ **~700ms 是边界**：再长就开始赌；
- ❌ **≳1.4s 必错过**：`sync-restore-objects` 的 300 + 1100 = 1400ms 那版抓到的是初始态快照列表（63.9%，与新夹具一模一样，会让人误判「推进无效」），压到 30 / 180 才抓到对象清单（55.0%）。

⇒ 写这类夹具时把两级以上的点击控制在 200–700ms 内；**不要**用 1s 级延迟等 React（`clickByText` 自带每 120ms 重试）。

**陷阱 1b：稿的弹窗在 **1280 整窗**里居中，映到 562 槽位会「左半出画」。**
`sync-*` 的弹窗屏，稿写的是 `position:fixed; left:50%; transform:translate(-50%,-50%)`（`sync-ui.css` 的 `.sy-dialog`）。按 1280 视口量：(1280−520)/2 = **380**，而槽位内容区起点在 x≈453+24，换算过去 **x 是负的**。
⇒ 这类屏红块里「544×664 整块弹窗」和「左贴边」都是**几何投影**，不是「稿画的是页内区块」。**别再据此下「稿是页内」的结论**（今晚已经误读三次）。

**陷阱 2：把「文案/元素数量差」当成「样式差」。**
`style-diff` 的「改」只数映射表指向的元素；映射粒度一变（如 `[class*="badge"]` 全页通配），条数会成倍跳动。**条数变化必须同时看 `only` 作用域是否变了**，否则会把「映射改错」当成「施工有进展」。

**陷阱 3：弹窗屏的「底页」在稿里是空白。**
稿的 `sync-*` 弹窗屏，main 槽位里只有 `.sy-veil` + `.sy-dialog`，**没有底页内容**；夹具渲染的是完整 `SyncPanel`，透过半透明 `dialogMask` 会露出「采纳远端历史 / 重新克隆工作副本 / 路径 / origin」等整页元素。这些在像素比里会被算成差异（`sync-push-preview` 约 16% 面积），但那是**稿的省略**，不是实现差。

⇒ 弹窗屏的像素数要注明「含底页口径差」；要精确，应只在**弹窗盒子**内比，或给稿补一张有底页的图。**不要派工兵去改底页**。

**陷阱 4：判断「焦点是否被困」，不能数 Tab 次数。**

这是今晚第四个「看起来成立、判据其实错」的例子（前三个：按最低百分比挑态、条数掉=变好、稿弹窗投影 x 为负）。

- ❌ **错误判据**：按 Tab N 次，看焦点有没有跑出容器。实测两侧**都是 0 次跑出**——但 `env-rollback`（`inline`）容器内有 **30 个**可聚焦元素、`sync-settings`（模态）有 **21 个**，N=40 本来就在里面打转，结论是假的「两边都被困」。
- ✅ **正确判据**：**主动把焦点移到容器外的某个元素上**，看它能不能停留；再按一次 Tab，看焦点是否被拽回。
  - `inline`：`focus()` 停留（activeElement 就是那个外部元素）、再 Tab 落在**容器外**的页面控件 ⇒ 不困；
  - 模态：`focus()` **被立刻拽回**、再 Tab 落回**容器内** ⇒ 困。

**配套旁证**（同一次实测里一起读，比单看焦点更稳）：`#root[aria-hidden]`（模态为 `"true"`、`inline` 为 `null`）、`body[data-scroll-locked]`（模态 `"1"`、`inline` 为 `null`）、`[class*="dialogMask"]` 是否存在。

⇒ 以后任何「焦点/陷阱」结论，必须用「主动聚焦外部 + 观察 Tab 落点 + 三条旁证」这套，**不许用 Tab 计次**。

**陷阱 5：夹具的弹窗投影偏移没钉、或钉错了 —— 你量到的是「错位」，不是实现。**

这是今晚第五个「看起来成立的数字其实量错了对象」的例子（前四个：按最低百分比挑态、条数掉=变好、稿弹窗投影 x 为负、Tab 计次判焦点）。今晚它一人推翻三个数：`sync-autosync` 28.3、`activity-cancel` 35.4、`about-release-notes` 37.2。

**为什么必须有这条偏移**：`pixel-diff --clip slot` / `compare_design` 在稿侧裁的是**槽位内容区**（`[data-slot="main"]` 的 rect + padding），在夹具侧是从 **(0,0)** 起裁。而稿的弹窗是 `position:fixed; left:50%` —— 它在 **1280 整窗**里居中（x=380），不是相对槽位。所以夹具必须把弹窗**搬**到「稿弹窗 − 槽位内容区原点」这个坐标上，否则两边差一个固定位移。

**判据（两步都要，缺一步就会漏）**：

1. **算应有值**：`应有 left = 稿弹窗 rect.x − (slot.rect.x + paddingLeft)`，`应有 top` 同理（y 用 `paddingTop`）。实测 `[data-cm-dialog]` 的 x/y 与这两个数**逐像素相符**才算钉对。
2. **查文件**：该屏 harness html 里要有
   `[data-cm-dialog] { position:absolute!important; left:<应有>px!important; top:<应有>px!important; transform:none!important; margin:0!important; }`
   ——**`!important` 不能省**（模块 CSS 由 harness.js 运行时注入 `<head>`，在页面 `<style>` 之后，不加就被同特异性覆盖）。

**「有块」不等于「钉对」**：本轮扫出 3 屏有块但数值错（`sync` 六屏 x 一律偏 **+24**、`sync-settings` 双轴偏 **+24**、`sync-push-preview` 的 y 偏 **176**）。**数值不符按缺块同等处理。**

**已核对的应有值（`audit/out/night-harness-pin.md` 有全表）**：库页五屏 **−73 / −23 / −43（与稿逐像素吻合）**；sync 六屏**应为 −73**（现 −49）；three-pages 三屏**应为 −74**；`env-profile-drawer` **+212 / +84**；`chat-rollback-preview` **+56 / +183**。

**规则（写死）**：harness html **没有**这条覆盖块，或块里的数与「应有值」不符 ⇒ 该屏百分比一律标「**夹具偏移不可用**」，**不进台账、不写进汇报数字、不据此派活**。先补夹具再量。

**为什么要写成规则**：这类错误的形状是「数字很稳定、可复现、看起来很像真的」。`activity-cancel` 的 44.72% 我复跑两次一模一样，但它量的是 94px 错位；补偏移后是 37.31。

**陷阱 6：`pixel-diff` 的 280ms 等待，会截到「弹窗还没挂载」的帧 —— 那一帧的百分比是假的。**

`pixel-diff` 的时序是：`waitForFunction(#root 有子节点)` → 点击重放 → **280ms** → 截图。这个 280ms 对**同步渲染**的屏够，对「要等一次异步数据才挂弹窗」的屏不够。

**实测（`sync-channel-config`，同一夹具同一档，只改截图时刻）**：

| 截图时刻 | DOM 里有没有 `[data-cm-dialog]` | 差异 |
| --- | --- | --- |
| **280ms**（`pixel-diff` 口径） | **没有** | **54.63%** |
| 1600ms（等挂载） | 有 | **25.25%** |

⇒ **同一屏两个数差 29.4pp，全部来自「弹窗还没出现」**。这也解释了那条挂了两轮的疑问：改夹具偏移后 `channel-config` **逐位不变** —— 不是偏移无关，是**那一帧里根本没有弹窗可移**。

**判据（三步，用任一步就能否掉一个数）**：

1. 截图前在夹具里读 `document.querySelector('[data-cm-dialog]')`：**为 `null` ⇒ 该读数作废**；
2. 或读它的 `computed opacity`：**< 1 ⇒ 正在入场动画，作废**（`.dialogIn` 是 0.18s，正常 280ms 已结束；异常是挂载晚）；
3. 或同一屏在 280ms 与 1600ms 各截一次，**两数不同 ⇒ 以 1600ms 为准**。

**已复核过的三屏（280ms 与稳定帧一致 ⇒ 可用）**：`chat-rollback-preview` 26.86（opacity 1、动画 0.18s 已结束）、`market-dialogs` 19.69、`library` 五屏与 sync 其余弹窗屏未受影响。

**注意反向**：这条**不**放宽「点击链 ≲700ms」那条（陷阱 1）。陷阱 1 管「点击要早」，这条管「等弹窗出现要够久」。两者同时满足才对。

**陷阱 7：读数必须来自同一份夹具包 —— 复测前先 `build.mjs`。**

`harness.js` 是 **gitignore 的构建产物**（`audit/harness/.gitignore`），它把 `entry.tsx` + 各 `*-screens.tsx` 打进一个包。**谁改了 tsx 没重建、谁重建时把别人未提交的 tsx 一起打进去** —— 都会让同一屏在不同时刻读出不同的数。

今晚的实例：`sync-settings` 的 14.87 与 12.46、`sync-channel-config` 的 29.9 与 54.63、`activity-cancel` 的 35.4 与 44.72，都落在「包里是某个中间态」的窗口里。同一屏只要**包不同**，两个数就都不可比 —— 这不是谁撒谎，是量具换了。

**规则（引用任何像素数之前，三条都要满足）**：

1. **同一份包**：读数前跑一次 `node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs`（输出 `BUILD OK`），并在报告里带上 `harness.js` 的 mtime；
2. **同一档位 token**：`--design-state` 与夹具实际渲染的阶段对应（不许按最低百分比挑）；
3. **稳定帧**：带 `--settle 1600`（`pixel-diff` 的默认 280 不变，历史读数仍可比），或先用帧核确认 280ms 已挂载且 `opacity: 1`。

**报告格式**：`屏 / 档 / 工具 / 包 mtime / HEAD` —— 缺任一项的数不许进台账。反例：`sync-channel-config` 54.63 就是在「包是中间态 + 未挂载帧」上量出来的。

---

## 5.8 三条诊断硬规则（每条都有实测反例，都是「工具没生效被读成结论」）

### R1 用 `--inject` 做诊断前，先跑一次生效性自检

```powershell
node …/pixel-diff.mjs --space <space> --screen <screen> --clip slot --settle 1600 --inject "#root{opacity:0.5}"
```

**判据**：读数必须**明显变化**（`sync-conflict` 实测 `10.45 → 8.99`，−1.46pp）。**没变 ⇒ 注入没生效，不是「这条 CSS 无效」。**

为什么必须自检：哈希类名（`H87Y1q_dialogMask`）用字面类选择器写不命中；`--inject` 只是在 `<head>` 末尾追加 `<style>`，页面自己的 `<style>` 之后但**不影响特异性**（同特异性才靠后胜）。

### R2 位移诊断只能用 `transform`，`padding` 挪不动内容

`sync-conflict` 实测：`#root{padding-top:4/8/10/12px}` 四档，读数**全是 10.45（一分未变）**——`#root` 是满高 flex 容器，顶部内距只压缩内容盒、不移动子元素。同一屏用 `transform:translateY(Npx)` 立刻生效（+6 → 10.16、+10 → 10.30、+14 → 10.28、−6 → 10.38）。

⇒ **位移扫描一律 `transform:translateY(...)`**，别用 padding / margin 白跑一轮。

### R3 「稿有没有真遮罩」的判据：`.dsh-scrim` **不算**

| 元素 | 出现在 | 定义 | 判定 |
| --- | --- | --- | --- |
| **`.dsh-scrim`** | **57/57 屏全部**（6 个空间逐个文件 grep：13/13、7/7、12/12、6/6、7/7、12/12） | `dsh-shell.css:113` `.dsh-app .dsh-scrim { position:absolute; inset:0; background: var(--dsh-scrim) }`（亮 24% / 暗 56%） | **画布外壳的一层，不是遮罩**；它在内容**之下**，`sync-conflict` 六个取样点两侧全 `255,255,255` |
| `.sy-veil` / `.tp-veil` | 17 屏 | `rgba(15,17,21,.32)` + `blur(3px)`，1280×800 | **真遮罩**，与实现 `--cm-mask` 同浓度 ⇒ 可直接比 |
| `.p-scrim`（`env-cleanup`） | 1 屏 | 16%、542×532 | 真遮罩但**尺寸/浓度都与实现不同** ⇒ 口径差 |

⇒ 判「稿有真遮罩」时**先剔除 `.dsh-scrim`**，只认 `.sy-veil` / `.tp-veil` / `.p-scrim`。改白遮罩是**诊断口径**，**不许改 `--cm-mask`**（全局 token，会坏所有弹窗屏）。

---

## 6. 引用格式
```
屏 / 态 / 工具 / HEAD
例：sync-main / pending / compare_design / 027bb860 → 18.5%
```

- 只写百分比不写态 = 不可比；
- 只写态不写 HEAD = 不可复算（CSS 一直有人在改）；
- 同一屏两次数字不同，先比 HEAD，再比态。
- **引用历史数字必须带三样：sha + 档位 + 当时的映射/夹具版本。** 反面例子：`sync-autosync` 的 `28.3%` 在群里被引用过两轮，但当前 HEAD 上**两档都测不到**（`on` = 31.3%、`off` = 31.4%），归因也查不出——已作废（详见 `night-css-ceiling.md` 与 §2.7 的说明）。**查不到来源的数不许再引用。**

---

## 7. 本轮新增的可比档（`sync-restore` 推进）

夹具从「快照列表」推进到「对象清单」那一步（新屏 `sync-restore-objects`：`MainBody` → 点「回到某一版」→ 点「回到这一版」→ `api.snapshotObjects` 返回 9 个对象）。

| 稿态 | 旧夹具（快照列表） | 新夹具（对象清单） | 结论 |
| --- | ---: | ---: | --- |
| `pick` | 73.1% | — | ❌ 不可比（稿是页内区块） |
| **`files`** | 63.9% | **55.0%** | ✅ **可比**：同容器同内容，红块只剩「弹窗几何 + 一个图标按钮」 |
| `filesdiff` | 67.8% | 58.9% | ❌ 仍不可比（稿多一层「展开差异」行，实现该步没有） |

⇒ **`sync-restore` 从此拿 `files` 档比，基线 55.0%**；剩下的大头是 §4① 的弹窗坐标。`pick` / `filesdiff` 不再使用。

> 新屏 `sync-restore-objects` 目前**只服务 `compare_design`**：`style-map.json` 里还没有它的条目，所以 `style-diff` 还量不到它。要补时按「只追加 + 取 HEAD blob 精准入索引」的做法（共享文件，别整份提交）。

---

## 8. 验证

| 项 | 判定 | 依据 |
| --- | --- | --- |
| 三条规则有实测反例支撑 | **PASS** | `sync-main` 9.6% ↔ 18.5%（同实现同稿，只换态） |
| 每个有态屏都给了档 | **PASS** | §2.1 13 屏逐条 |
| 工具分工写清 | **PASS** | §1，像素侧 `state=`、逐声明侧 `--design-state` |
| `no-impl-state` 有实测依据 | **PASS** | 两屏切态「改」恒 6、可见块恒 1–2 |
| `sync-restore` 推进后可比 | **PASS** | 63.9% → **55.0%**，红块从 6 处降到 2 处 |
| 其余空间逐屏 stage | **NOT VERIFIED** | 只抽测了 library / about / market-browse / home / activity / history 的 baked 档 |
| `sync-diff` / `push-preview` / `banners` 像素 | **NOT VERIFIED** | 无态屏，本轮未跑 |
