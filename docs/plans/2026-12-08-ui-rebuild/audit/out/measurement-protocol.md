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

## 6. 引用格式

```
屏 / 态 / 工具 / HEAD
例：sync-main / pending / compare_design / 027bb860 → 18.5%
```

- 只写百分比不写态 = 不可比；
- 只写态不写 HEAD = 不可复算（CSS 一直有人在改）；
- 同一屏两次数字不同，先比 HEAD，再比态。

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
