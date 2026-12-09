# night-tp2 · three-pages 三屏「档位疑点」核实 + home-recent-runs 档位

作者：首页夹具
时间：2026-12-09 夜 第九轮

---

## 0 结论摘要

| 屏 | 稿档位 | 夹具档位 | 一致？ | 本轮实测 | 根因 |
| --- | --- | --- | --- | ---: | --- |
| `about-update` | `available`（含弹窗） | `available` 但**弹窗不出现** | ❌ **档不可达** | 未测（不可比） | 代码判据：`profile==='desktop'` ⇒ `aboutUpgradeCommand` 返回 `null` ⇒ 弹窗按设计不开 |
| `about-release-notes` | `upToDate`（含弹窗） | `upToDate` + 弹窗开 | ✅ | **53.2%** | 实现弹窗内容是**空骨架**（组件自己从 GitHub 拉 release，夹具没喂）+ 稿弹窗偏左裁切、实现居中 |
| `activity-cancel` | `live`（含取消弹窗） | `live` + 弹窗开 | ✅ | **35.3%** | 弹窗位置（稿偏左裁切 / 实现居中 + 全屏 mask）+ **夹具数据与稿不同**（已应用 6 项 vs 稿 12 项） |
| `home-recent-runs` | **无态标记**（`data-for` 为空） | 页面态 | ✅ | 沿用 17.0% | 结构差：「查看全部」缺失 + 行数口径 |

**一句话**：三屏里 **两屏档位本来就是对的**（差的是夹具数据与弹窗容器形态），**一屏（`about-update`）的稿态在 desktop 档案下不可达** —— 都不是「档位拿错」。

---

## 1 档位核实（先列，再测）

`--list-states` 输出里 `CSS态` 一列是**外部样式表**聚合的结果（把整个空间的规则都扫进来了），不能当屏级档位用。真判据是 `可用态`（= 该文件的 `data-for`）与 html 上的 baked `data-state`：

| 屏 | 可用态（data-for） | baked `data-state` | 夹具实际渲染 |
| --- | --- | --- | --- |
| about-update | available, error, loading, upToDate | **available** | available（弹窗缺失，见 §2） |
| about-release-notes | available, error, loading, upToDate | **upToDate** | upToDate + 弹窗 |
| activity-cancel | attention, empty, error, live | **live** | live + 取消弹窗（`pendingDecision:'cancel'` 自动弹） |
| home-recent-runs | **`[无]`** | 无 | 页面态（该屏稿本来就没有多态） |

---

## 2 `about-update`：稿态在 `desktop` 档案下**不可达**（不是实现差，也不是档位拿错）

### 2.1 先修了夹具的一个真错

`aboutUpdateView`（`about-view.ts:241`）的判别字段是 **`updateAvailable: boolean`**，我上一版漏了它，
于是被判成「已是最新」，界面显示「已是最新版本」+ 按钮「重新检查」；补上后变成「有新版本 0.14.1」。
（`command` 是**派生值** `aboutUpgradeCommand(latest, ctx)`，不是入参 —— 这是我上一版另一个误解。）

### 2.2 弹窗为什么仍然不开：这是产品设计

```ts
// src/client/about/about-view.ts
export function aboutUpgradeCommand(latest, ctx = {}) {
  const profile = (ctx.profile ?? '').trim()
  if (profile === '' || profile === 'desktop') return null      // ← desktop 档案
  return `dsh plugin --profile ${profile} add dsh-config-manager@${latest}`
}
```

`AboutPanel` 只有 `view.kind==='available' && view.command !== null` 时才 `setUpdateDialogOpen(true)`。
我的夹具 `profile: 'desktop'`（与稿面「档案 desktop」一致）⇒ `command = null` ⇒ **弹窗按设计不打开**，
界面改为卡片提示「未识别到当前档案，或该档案由桌面端独占管理 —— 请在 DSH 的插件页更新本插件。」（实测文案）。

**结论**：稿的 `available`（弹窗打开）这一档，在 `desktop` 档案下**产品有意不给**。
⇒ **该屏与稿不可比**，分片官量到的 58.1% 是「稿有弹窗、实现没有」的容器差，**不是档位错、也不是实现回归**。
若要测可比的一档，只能换档案（`profile: 'web'` 时 command 非空、弹窗会开），但那时页头「档案 desktop」也变了，
与稿又不是同一张画面 —— 所以这屏建议记「稿态不可达（desktop 档案）」，不进施工单。

---

## 3 `about-release-notes`：53.2%（可比，但主块是夹具限制）

`compare_design`（main 槽位 562×664，稿 baked 档 `upToDate`）实测 **53.2%**。红块分解：

| # | 位置 | 稿 | 实现 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | 0,0（544×664） | `div.tp-shell` | `div.dialogMask` | **容器形态**：稿弹窗是页内偏左裁切的一块，实现是全屏遮罩 + 居中弹窗 |
| 3 | 352,304 | `span.tp-time「2026-11-22」` | 一段正文 | **实现弹窗内容是空骨架** |
| 4/5 | 顶部 | 图标按钮 | 卡片 | 同上（骨架卡片占位） |

**根因（最值钱的一条）**：`ReleaseNotesDialog` **自己从 GitHub 拉 release notes**（`repoUrl` 参数），
夹具没有网络也没有喂数据 ⇒ 弹窗渲染成三块灰骨架。稿画的是真实版本卡（v0.14.0 / 最新 / v0.13.2 两条）。

⇒ 这 53.2% 里**最大一块是「内容空 vs 内容满」**，属**夹具限制**（不是实现差）。
要把它变成真数，需要让 `ReleaseNotesDialog` 拿到 release 数据（组件不接受 props 注入 release，
需 mock 网络或在 harness 里注入 fetch 响应）—— 这条留给下一轮，成本中等。

---

## 4 `activity-cancel`：35.3%（可比，主块是容器形态 + 夹具数据）

`compare_design` 实测 **35.3%**（分片官按带统计给 44.2%，两者口径不同，都记）。

红块分解：

| # | 稿 | 实现 | 判定 |
| --- | --- | --- | --- |
| 1 | `div.tp-content`（544×608） | `div.dialogMask` | **容器形态**：稿弹窗偏左裁切，实现全屏遮罩 |
| 4 | 锁卡说明 | `runsLockDesc` | 底页锁卡文案/位置差 |
| 5 | `p.tp-dhint「已应用 12 项，还有 2 项待写入。选一个处置」` | `p.hint「已应用 6 项、未执行 1 项」` | **夹具数据与稿不同**（我喂 item=6/total=7，稿是 12 已应用 + 2 待写入） |
| 6 | `span.tp-pmeta「执行中」` | `runsLogLine「技能 · 0/1 待处理」` | 底页日志行数/位置 |

⇒ 可修的部分是**夹具数据**（把 run 的 item/itemTotal 调到 12/14，让弹窗文案与稿一致），
不可修的是**弹窗容器形态**（稿页内偏左 ↔ 实现全屏居中 mask），与 `env` 的弹窗屏同一类问题。

**本轮没改这条夹具**：改完要重测一次才能报数，时间不够就改半截会留下不可信数字，所以先记「待改」。

---

## 5 `home-recent-runs` 档位核对：稿**本来就没有多态**

- `--list-states`：`data-for=[无]`，html 上也没有 `data-state` ⇒ 该屏是**单态局部稿**（首页「最近活动」区块）。
- 所以 17.0% 不存在档位问题，差异来自结构：**「查看全部」按钮实现没有**（我上轮已实测 `稿 1 实 0`）+ 行数口径（稿 10 行，我夹具 10 行）。

---

## 6 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 四屏档位核实 | **PASS** | §1 表（可用态 / baked 态 / 夹具实际） |
| `about-update` 定性 | **PASS** | §2.2 代码判据（`profile==='desktop'` ⇒ command null）+ 实测界面文案 |
| 夹具真错修正（`updateAvailable`） | **PASS** | 补后界面从「已是最新」变「有新版本 0.14.1」 |
| `about-release-notes` / `activity-cancel` 真实百分比 | **PASS** | 53.2% / 35.3%（`compare_design`，main 槽位 562×664） |
| `about-release-notes` 变成可比真数 | **NOT VERIFIED** | 需给 `ReleaseNotesDialog` 注入 release 数据（组件自己 fetch） |
| `activity-cancel` 夹具数据对齐 | **NOT VERIFIED（待改）** | 需把 item/itemTotal 调到稿的 12/14，改完要重测 |
| `home-recent-runs` 档位 | **PASS** | 稿无态标记，单态 |

实测来源：`compare_design`（设计工作台打开对应稿后按 main 槽位比）；夹具打包 `build.mjs` 退出码 **0**。
