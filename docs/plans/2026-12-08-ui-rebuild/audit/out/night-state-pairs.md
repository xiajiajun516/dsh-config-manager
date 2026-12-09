# 按「屏 + 态」成对量 compare_design（口径清单）

- 工具：`compare_design`（**它有 `state` 参数，会自己切设计稿那一档**；`--design-state` 是给 `style-diff` 用的，两者不是一个东西）
- 基线：`HEAD 4828bdb3`（含 `e818178a` 口径修复、`29224986` redact 加固、`4828bdb3` hint 映射拆分）
- 全部单次运行（compare_design 是逐像素确定性比对，同一档重复跑同值；没有「两轮同值」的抖动问题）
- 本轮没碰 `*.module.css`、没碰 `src/**`、`.tmp/design/**` 只读

---

## 0. 三条结论先行

1. **`state` 参数确实生效**：同一屏同一份实现，换态后百分比显著不同（`sync-main` 9.6% ↔ 18.5%，`sync-restore` 63.9% ↔ 73.1%）。所以像素侧不需要我那个 `--design-state`，**传 `state` 就够**。
2. **按最低百分比挑态会产生假达标**。`sync-main` @ `default` = **9.6%（进门）**，@ `pending` = **18.5%（没进门）**。而夹具的数据是「12 个待推 / 1 冲突」，语义上正是 `pending`。**取 9.6 就是把「稿的已最新页」当成验收对象，属于自欺。**
3. **`sync-restore` 三档没有一个可比**：稿的 `pick` 是页内区块、`files`/`filesdiff` 是弹窗但内容是「某个快照的对象清单」，而实现弹窗的内容是「快照列表」——**没有一档同时满足「容器相同」和「内容相同」**。它现在的任何百分比都不该进验收。

---

## 1. 成对实测表

`compare_design(url=harness/<屏>.html, screen=<屏>, state=<态>)`，只比 main 槽位 562×664。

| 屏 | 态 | 差异 | 与「修口径前」对比 | 结论 |
| --- | --- | ---: | --- | --- |
| `sync-main` | `default` | **9.6%** | 工兵/分片官从没按这档测过 | ❌ **假达标**：稿这档画「全部已最新 / 概览 0·0·0·0·2」，夹具是「12 个待推 / 1 冲突」，不是同一个界面 |
| `sync-main` | `pending` | **18.5%** | 与工兵 18.5%、分片官 18.5% **完全一致** | ✅ **可比，且是验收基线** |
| `sync-autosync` | `off` | **36.4%** | 此前未按态测 | ✅ 可比（同容器同语义）：差在实现多出「加密与密钥导出 / 解密密码 / 插件」三组 |
| `sync-autosync` | `on` | **36.3%** | 同上 | ✅ 可比；**开关态对百分比影响 <0.1pp** ⇒ 这屏的差不在状态内容，在结构 |
| `sync-settings` | `p1` | **33.3%** | 工兵 33.6%（差 0.3pp，CSS 在动） | ✅ 可比：主因是稿弹窗**左贴边 544**、实现**居中 520**；次因是稿多一行 `已选 9 / 12 个分区` |
| `sync-restore` | `pick` | **73.1%** | 此前 80.0%（口径不同，不可直接比） | ❌ 不可比：稿是 `.sy-card` 页内区块，实现是 `dialogMask` 弹窗 |
| `sync-restore` | `files` | **63.9%** | 同上 | ❌ 不可比：两边都是弹窗，但稿列**对象清单**（settings/secrets.json…），实现列**快照**（2026-12-03 21:30 MacBook Pro…） |
| `sync-restore` | `filesdiff` | **67.8%** | 同上 | ❌ 不可比：同上 + 稿还展开差异行 |
| `about` | `upToDate` | **14.9%** | 分片官 `activity` 14.1% 同量级 | ✅ 可比（实现与稿同档），但实现没渲染页壳与底部 `tp-status` 条 |
| `market-browse` | `default` | **25.3%** | 与分片官 25.3% **完全一致** | ✅ 可比（稿 baked 态 = 夹具态） |

### 1.1 `sync-autosync` 的 on/off 说明什么

`36.4%` vs `36.3%` —— 只差 0.1pp。稿这档只把徽章从「已暂停/运行中」、上次运行文案从「2 小时前」换「3 分钟前」，**布局与行数一模一样**。而实现比稿多出三整组（加密 / 解密密码 / 插件）。⇒ 这屏的 36% 里绝大部分是**结构差**，换态、换值都消不掉；与 `night-sync.md §5-A1`（稿平铺 8 行 vs 实现四段分组）是同一件事。

### 1.2 `sync-restore` 为什么三档都不行（逐档说清）

| 档 | 稿是什么 | 实现是什么 | 不可比的原因 |
| --- | --- | --- | --- |
| `pick` | 同步主页面 + 「回到某一版」卡（3 条快照行，页内区块，无遮罩） | `dialogMask` + 弹窗（3 条快照行） | **内容对得上、容器不对**（页内 ↔ 弹窗） |
| `files` | 遮罩 + 弹窗「恢复对象」：**一个快照的对象清单**（settings.yaml / secrets.json …，带「全选/清空」与「恢复 9 个对象」） | 弹窗：**快照列表**（2026-12-03 21:30 / 14:20 / 12-02 09:05） | **容器对得上、内容不对**（对象清单 ↔ 快照列表） |
| `filesdiff` | 同上 + 展开的差异行（`- theme: "light"` / `+ theme: "dark"`） | 同 `files` | 同上 |

⇒ **要实现可比，必须二选一**：
- **(a) 夹具往前走一步**：先选一个快照，进到「对象清单」那一步再去比 `files`（这是最省的，不动实现）；
- **(b) 实现改成页内区块**：与 `night-sync-structure.md` 方案 A 同型。

在此之前，`sync-restore` 的任何 `compare_design` 数字**不要写进验收**。

---

## 2. 口径清单（关键产出，后面所有人测同一屏都用这一档）

> 规则：**按「夹具当前显示的数据 / 所处阶段」去 `dsh-states` 的中文标签里选档，不许按最低百分比挑。**
> 一旦屏幕不是稿的 baked 档，**必须显式传 `state`**；报告里写清「屏 / 态 / HEAD」三元组，缺一不可比。

### 2.1 sync 13 屏

| 屏 | 应拿哪档 | 为什么是这档 | 现状百分比 |
| --- | --- | --- | ---: |
| `sync-main` | **`pending`** | 夹具数据 = 12 个待推 / 1 冲突，正对「有待推」 | **18.5%** |
| `sync-settings` | **`p1`** | 夹具开的是「同步内容」页签 | **33.3%** |
| `sync-autosync` | **`off`** | 夹具徽章「从未运行」= 暂停 | **36.4%**（`on` 36.3%，两者近乎同值） |
| `sync-channel-config` | **`git`** | 夹具是 Git 私有仓库表单 | 未跑像素（本轮不在最低要求内） |
| `sync-confirm` | **`decide`** | 夹具是「逐项确认」步 | 未跑 |
| `sync-conflict` | **`view`** | 夹具点「看三方」后 = 只读查看 | 未跑 |
| `sync-restore` | **暂不给** | 三档都不可比（§1.2）；先按 (a) 改夹具再定 | 不可用 |
| `sync-workdir` | **`no-impl-state`** | 夹具只渲染主面板，稿 3 档（healed/blocked/commits）在实现里没有独立渲染单元 | 概念上不可测 |
| `sync-v2-tasks` | **`no-impl-state`** | 同上（6 档） | 概念上不可测 |
| `sync-diff` | 无态 | 稿 `data-for` 为 0（单态页） | 37 条「改」（style-diff） |
| `sync-push-preview` | 无态 | 同上 | 105 条 |
| `sync-banners` | 无态 | 同上（它是提示带目录） | 1 条 |
| `sync-channel-menu` | 无态 | 同上 | 6 条 |

### 2.2 其它空间（本轮抽测的两屏，可直接沿用）

| 屏 | 应拿哪档 | 现状 |
| --- | --- | ---: |
| `about`（及其两变体） | `upToDate`（= 稿 baked 态，也是夹具态） | 14.9% |
| `market-browse` | `default`（= 稿 baked 态，也是夹具态） | 25.3% |

### 2.3 「baked 档」速查（稿 html 上已经写死的 `data-state`）

| 屏 | baked | 与夹具一致？ |
| --- | --- | --- |
| sync-main | `pending` | ❌ 夹具是 `default` ⇒ 必须显式传 `pending` |
| sync-settings | `p1` | ✅ |
| sync-autosync | `on` | ❌ 夹具是 `off` ⇒ 传 `off` |
| sync-restore | `pick` | ⚠ 档对、容器不对（§1.2） |
| about | `upToDate` | ✅ |
| market-browse | `default` | ✅ |
| home / export | `default` | ✅ |

> **提醒**：`compare_design` 不传 `state` 时用的是 **baked 档**，不是「无态」。所以「以前没传 state」这件事，对 `sync-main`/`sync-autosync` 就变成了「拿 baked 档比夹具的另一个档」——这正是 18.5% / 36% 那些数的来历，它们不是错的数，只是**没说明用的是哪一档**。

---

## 3. 与 `--design-state` 的分工（避免下一个人再混）

| 工具 | 参数 | 谁切态 | 用途 |
| --- | --- | --- | --- |
| `compare_design` | `state=<token>` | **工具自己切设计稿** | 像素差（整屏） |
| `style-diff` | `--design-state <token>` | 脚本 `dataset.state = token` | 逐声明差（映射元素） |

两者都要「屏 / 态 / HEAD」三元组；只写百分比不写档位，数字不可比。

---

## 4. `no-impl-state`：两屏到不了门的真实原因

`sync-workdir` / `sync-v2-tasks` 的稿各有 3 / 6 档，但**夹具只渲染主面板**（工作副本卡、v2 区都是折叠的）。实测证据：

- `--list-states`：workdir 可用态 `[blocked, commits, healed]`、v2-tasks `[empty, failed, log, multi, queue, single]`；
- `style-diff --design-state <各档>`：两屏的「改」恒为 **6**，`gated` 可见块恒为 1–2 个；
- ⇒ 切哪一档都量不到新东西，因为**实现侧没有对应的渲染单元**。

⇒ 这两屏要出真数字，得先让夹具展开那两块（属夹具工作），不是 CSS 也不是像素口径问题。**在展开之前，它们的 compare_design 只反映主面板，不能当「这屏已达标」。**

---

## 5. 验证与判定

| 项 | 判定 | 依据 |
| --- | --- | --- |
| `compare_design` 的 `state` 确实切档 | **PASS** | `sync-main` 9.6% ↔ 18.5%；`sync-restore` 63.9% ↔ 73.1% ↔ 67.8% |
| 最低 % ≠ 正确态的实证 | **PASS** | `sync-main` 上同一对实现/稿差 8.9pp，语义只认 `pending` |
| `sync-restore` 三档都不可比 | **PASS** | 逐档列出内容/容器各对一半（§1.2） |
| `sync-autosync` 差在结构而非状态 | **PASS** | on/off 差 0.1pp；实现多三组 |
| sync 口径清单可执行 | **PASS** | 9 个有态屏逐档给结论，2 屏标 `no-impl-state` |
| 与工兵/分片官已有数字的一致性 | **PASS** | `sync-main` 18.5%、`market-browse` 25.3% 三方一致；`sync-settings` 33.3 vs 33.6（0.3pp，CSS 在动） |
| 其余 sync 屏（channel-config / confirm / conflict）的像素 | **NOT VERIFIED** | 本轮按最低要求只跑了清单里的屏，这三屏未跑 |
| `sync-restore` 改夹具后的可比性 | **NOT VERIFIED** | 方案 (a)/(b) 都没做，属下一步 |
| `no-impl-state` 两屏展开后的数字 | **NOT VERIFIED** | 夹具未展开 |

**PASS**：成对像素实测 10 组、口径清单、`no-impl-state` 归因、与三方已有数字对齐、两条工具的切态分工。
**NOT VERIFIED**：三屏未跑像素；`sync-restore` 与 workdir/v2-tasks 的可比性要等夹具改造。

---

## 附：第二轮补测（restore 夹具推进 + 三屏）

> 全组共用的口径表已单独成文：`audit/out/measurement-protocol.md`。本节只记本次新增的实测。

### A. `sync-restore` 夹具推进（裁决：夹具往前走一步，不动实现）

实现里**本来就有**对象清单渲染单元（`SyncRestoreViews.tsx` 的 `RestoreObjectPicker`），只是夹具停在「快照列表」那一步。新增夹具屏 `sync-restore-objects`：
`MainBody` → 点「回到某一版」→ 点弹窗里的「回到这一版」→ `api.snapshotObjects` 返回 9 个对象（3 组，对应稿的「恢复 9 个对象」）。

**踩到一个坑（值得记）**：`compare_design` 抓图早于任何 1s 级的 `setTimeout`。第一版把两级点击放在 300ms / 1100ms，抓到的还是快照列表（63.9%，与旧夹具一模一样）；改成 **30ms / 180ms** 后才抓到对象清单。

| 稿态 | 旧夹具 | 新夹具 | 结论 |
| --- | ---: | ---: | --- |
| `pick` | 73.1% | — | ❌ 不可比（稿是页内区块，实现是弹窗） |
| **`files`** | 63.9% | **55.0%** | ✅ **可比**（同容器同内容）：红块从 6 处降到 **2 处**——整块弹窗几何 + 一个图标按钮 |
| `filesdiff` | 67.8% | 58.9% | ❌ 仍不可比（稿多一层「展开差异」行，实现这一步没有） |

⇒ **`sync-restore` 定档 `files`，基线 55.0%**；剩余大头是夹具里那行 `-49/-33` 估算坐标（与 settings / channel-config / autosync 同一个成因）。

### B. 三屏补测（按口径表选档）

| 屏 | 态 | 差异 | 主要红块 |
| --- | --- | ---: | --- |
| `sync-channel-config` | `git` | **29.9%** | 弹窗整块位置（y=64 ↔ y=0）；另有一条夹具缺 `repos` mock 造成的「仓库列表加载失败」文案 |
| `sync-confirm` | `decide` | **13.5%** | 稿=分组手风琴 + 行内 tag（冲突/修改/新增），实现=单组 + 冲突预览行；稿底部「执行导入 9 项」在右、实现在 footer |
| `sync-conflict` | `view` | **11.1%** | 稿=三张卡（本地/远端/共同祖先）+ `pre.sy-code`，实现=冲突预览行 + hint；「返回差异」按钮对得上 |

**三屏都是「结构差为主 + 局部 CSS 可改」**：`channel-config` 的第一主块是几何（夹具可修）；`confirm`/`conflict` 是稿的行级 tag 与卡片分组（要加渲染单元）。

