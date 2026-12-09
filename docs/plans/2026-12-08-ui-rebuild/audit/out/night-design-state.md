# 设计稿状态口径修复（`--design-state` / `--list-states` / `state-mismatch`）

- 改动文件：`audit/style-diff.mjs`（**全组共用的测量工具**，故单独提交）
- 实测基线：`c4bea1d5` 与 `9a6dbe15` **两轮同值**（第一轮时工兵还有未提交 CSS，提交后重跑一遍确认没变），下表数字在两版上一致
- 本轮没碰 `*.module.css`、没碰 `src/**`、没碰 `.tmp/design/**`

---

## 0. 结论先行（三条，第二条推翻了派活前提）

1. **能力已落地并验证**：`--design-state <name>` 能切设计稿的态、`--list-states` 能列出每屏可用态（不用猜 token）、`state-mismatch` 会在两种情形下吭声。
2. **「稿从不设 `data-state`、所以多态屏全在按页面态比对」这个前提不成立。** 稿的 html 里**已经烤了一个默认 `data-state`**：`sync-main`=`pending`、`sync-restore`=`pick`、`sync-confirm`=`decide`、`home`=`default`、`export`=`default`。所以旧口径并不是「页面态」，是「稿的默认态」。真正的问题换成另一句话：**夹具打开的那一态，未必等于稿的默认态**（`sync-restore` 就是典型）。
3. **修口径对 `style-diff` 的「改」条数影响极小**：sync 13 屏 **602 → 605（+3）**。原因是映射表指向的多是**非门控元素**（页头、卡片、徽章），状态只改哪些块显示，改不了这些元素在不在。**这条修复的真正受益面是 `compare_design` 的像素比**，不是 `style-diff` 的计数。

> **修口径后 sync 13 屏真实总数 = 605**（`@9a6dbe15`，与 `c4bea1d5` 同值；13 屏逐屏成对实测，不是估）。

---

## 1. 工具能力与用法

### 1.1 `--design-state <token>`

载入设计稿后、量盒子之前执行 `document.documentElement.dataset.state = token`，并等 150ms 让 CSS 重排。

- **为什么必须是 `dataset.state`**：`?state=files` 查询参数实测**无效**（页面里没有读 URL 的脚本，5 档出的是同一张图）。只有设置属性才生效。
- **为什么在 `measureSlot` 之前**：切态会改内容高度（`sync-restore` 页面态 591 → `pick` 态 591 → 但 gated 块显隐变了），槽位尺寸不变，所以夹具视口不受影响。

### 1.2 `--list-states`

不起浏览器，直接读「html + 它链着的样式表」把态列出来：

```
node audit/style-diff.mjs --space sync-page --screens <全部> --list-states
sync-restore  可用态=[confirm,files,filesdiff,pick,result]  CSS态=[…]  data-for=[…]
home          可用态=[access,conflict,default,empty,…]      CSS态=[…]  data-for=[…]
env-health    可用态=[无]  CSS态=[无]  data-for=[无]
```

定义：**可用态 = 既出现在 `[data-state="x"]` 规则里、又出现在 `data-for` 值里**的 token。三种情形分开报：

| 情形 | 含义 |
| --- | --- |
| 两边都有（可用态） | 这一档能真的切出来 |
| 只有 CSS 没 data-for | 分流动了，但这一档没有内容（无害） |
| 只有 data-for 没 CSS | 稿有内容却**永远不会显示**（稿自身分流缺失，会带 `⚠` 提示） |

**必须扫外部 css**：`home-page` 的状态规则写在外部样式表里，只扫 html 会得到「CSS态=[无]」的错误结论（第一版实现就踩了这个，已修：现在会解析 `<link href="*.css">` 一起读）。

### 1.3 `state-mismatch`（入库口径）

两种情形都置 `stateMismatch: true`，并往 `notes` 写一条，同时进 JSON 与 md（多屏汇总里会单独列一段）：

| 条件 | 含义 |
| --- | --- |
| 没给 `--design-state`，且稿有 `[data-for]` 门控块但**一档都没显示** | 量到的是空壳，不是任何真实界面 |
| 给了 `--design-state`，但该 token **不在稿的 `data-for` 集合里** | 切了个不存在的档（静默过去就会出一份看似有效的假数据） |

实测验证：`--design-state nosuchstate` → `stateMismatch=true` + `note: --design-state nosuchstate 不在稿的 data-for 集合里（可用：[confirm,files,filesdiff,pick,result]）`。

JSON 新增字段：`designState` / `stateMismatch` / `designStateInfo{gated,visible,applied}` / `designStateTokens{cssTokens,forTokens,usable}`。
多屏汇总表新增一列 `稿态`，mismatch 打 `⚠`。

---

## 2. 全空间态清单（`--list-states` 实测）

| 空间 | 有态的屏 | 无态（`data-for` 为 0） |
| --- | --- | --- |
| sync-page | main(8) / workdir(3) / v2-tasks(6) / confirm(3) / conflict(3) / settings(5) / autosync(3) / channel-config(6) / restore(5) | banners / channel-menu / diff / push-preview |
| library-page | library(8) / restore(3) / consult(2) / inspect(2) / delete(2) / pull(3) | — |
| home-page | home(9) / picker(3) / schedule(3) / export(7) / import(6) / import-detail(3) / foreign(5) | — |
| three-pages | activity(4) / activity-cancel(4) / history(4) / about(4) / about-update(4) / about-release-notes(4) | home-recent-runs |
| market-chat | browse(5) / myconfigs(7) / detail(8) / chat-entry(6) | — |
| **environment-page** | **0 屏** | 全部 12 屏 |

**环境页 12 屏一个 `data-for` 都没有** —— 它的「多态」是靠**拆成不同 html** 实现的（`env-health` 与 `env-health-attention` 就是两个文件）。所以「环境页多态内容没被测到、数字偏低」**不成立**，那 12 屏的旧数字是真的。这一条直接回答派活单里点名的四个 env 屏。

### 2.1 稿的默认态（`<html data-state="…">` 已烤）与夹具所在档

| 屏 | 稿默认态 | 夹具实际打开的是 | 一致？ |
| --- | --- | --- | --- |
| sync-main | `pending`（有待推） | 主面板默认 | ✅ |
| sync-confirm | `decide`（待确认） | 逐项确认面板 | ✅ |
| sync-conflict | `view`（只读查看） | 点「看三方」后 | ✅ |
| sync-settings | `p1`（同步内容） | 设置弹窗·同步内容页签 | ✅ |
| sync-autosync | `on`（已开启） | 设置弹窗·设置页签（自动同步关闭） | ❌ 应为 `off` |
| sync-channel-config | `git`（Git 已登录） | ⋯ → 配置（Git 表单） | ✅ |
| **sync-restore** | **`pick`（回滚区，页内区块）** | 点「回到某一版」→ **弹窗**（快照列表） | ❌ **stage 不同** |
| sync-workdir | `healed` | 主面板（工作副本卡折叠） | ❌ 无对应渲染单元 |
| sync-v2-tasks | `single` | 主面板（v2 区折叠） | ❌ 同上 |

上面三个 ❌ 就是「此前是假数字」的全部来源，见 §4。

---

## 3. 对照表：修口径前 → 修口径后（13 sync + 2 env + 2 home，成对跑）

每屏两跑相邻（先旧口径、再指定态），把别人改 CSS 的漂移压到最小。基线 `9a6dbe15`（与 `c4bea1d5` 同值）。

| 屏 | 稿可用态 | 修前「改」 | 修后「改」 | 差 |
| --- | --- | ---: | ---: | ---: |
| `sync-main` | 8 档（default/pending/multi/snapshot/syncing/failed/add/empty） | 25 | **28**（`default`） | +3 |
| `sync-confirm` | 3 档（decide/running/result） | 42 | 42（`decide`） | 0 |
| `sync-conflict` | 3 档（view/resolve/norender） | 56 | 56（`view`） | 0 |
| `sync-settings` | 5 档（p1–p5） | 139 | 139（`p1`） | 0 |
| `sync-autosync` | 3 档（on/off/pick） | 69 | 69（`off`） | 0 |
| `sync-channel-config` | 6 档（git/git-pick/git-new/webdav/s3/gist） | 74 | 74（`git`） | 0 |
| `sync-restore` | 5 档（pick/files/filesdiff/confirm/result） | 36 | 36（`pick`） | 0 |
| `sync-workdir` | 3 档（healed/blocked/commits） | 6 | 6（态未定，保持） | 0 |
| `sync-v2-tasks` | 6 档（single/multi/log/failed/empty/queue） | 6 | 6（态未定，保持） | 0 |
| `sync-diff` | 无 | 37 | 37 | 0 |
| `sync-push-preview` | 无 | 105 | 105 | 0 |
| `sync-banners` | 无 | 1 | 1 | 0 |
| `sync-channel-menu` | 无 | 6 | 6 | 0 |
| **sync 合计** | — | **602** | **605** | **+3** |
| `env-incident-drawer` | 0 | 185 | 185 | 0 |
| `env-profile-drawer` | 0 | 178 | 178 | 0 |
| `home` | 9 档（default 为默认） | 544 | 544（`default`） | 0 |
| `export` | 7 档（default 为默认） | 436 | 436（`default`） | 0 |

**为什么只有 `sync-main` 动了 3 条**：其余屏指定的态**恰好就是稿已烤的默认态**，等于原地切了一次。`sync-main` 稿默认 `pending`、夹具打开的是 `default`，切过去后 gated 可见块由 20 → 16，才浮出 3 条新差。

### 3.1 `sync-restore` 逐态实测（说明「数字小 ≠ 更准」）

| 稿态 | 改 | 折叠 | 缺 | 多 | 能比到的映射条目 |
| --- | ---: | ---: | ---: | ---: | ---: |
| **`pick`（稿默认，页内区块）** | **36** | 36 | 0 | 4 | 9 / 12 |
| `files`（弹窗·选文件） | 8 | 8 | 2 | 3 | 8 / 12 |
| `filesdiff`（弹窗·展开差异） | 8 | 8 | 2 | 3 | 8 / 12 |
| `confirm`（弹窗·确认恢复） | 6 | 6 | 1 | 4 | 8 / 12 |
| `result`（弹窗·恢复结果） | 12 | 12 | 0 | 4 | 9 / 12 |

`files` 只有 8 条、看起来「最好」，但那不是更准：**能比到的条目也从 9 降到 8，缺反而从 0 变成 2**。`改` 条数只反映「配对上的元素差多少」，不反映「这一档对不对」。所以 restore 的正确取态是 `pick`（夹具确实停在快照选择这一步），36 才是它的诚实数字。

---

## 4. 哪些屏此前是假数字（逐屏）

### 4.1 `sync-restore` —— 真·stage 错配，此前 80.0%（compare_design）不可用

- 稿默认态 `pick` = **页内区块**（`.sy` 562×591，3 个 `.sy-rs-item` 快照行），弹窗在 `pick` 下是 0×0。
- 夹具点「回到某一版」打开的是 **`SyncRestoreDialog` 弹窗**（514×222，快照列表）。
- ⇒ 之前 `compare_design` 拿「实现的弹窗」比「稿的页内区块」，80.0% 里有一大块是容器错配，不是样式差。
- **需要修正我上一份文档的说法**：`night-sync-structure.md` 写「restore 两边都是弹窗」——那句只在 `files`/`filesdiff` 两档成立；**夹具实际打开的那一档（`pick`）在稿里是页内区块**，所以 `工兵` 说的「结构差」对 restore 是**成立的**，我那份文档的结论偏了。已在本文更正，下一轮以本文为准。
- 正确做法二选一：家具改成「稿 `pick` 的页内区块」↔ 实现也改成页内区块（结构改造）；或实现保留弹窗、承认容器差（则 80% 里有一部分永远消不掉）。

### 4.2 `sync-autosync` —— 取态取错（`on` vs `off`），差 0 条但要记

稿默认 `on`（已开启，带「运行中」徽章），夹具那屏是**自动同步关闭**（徽章「从未运行」）。这一轮已按 `off` 取态。计数字面上是 0 差，但**含义不同**：旧口径拿「关闭态」的实现比「开启态」的稿，以后若映射覆盖到徽章文案/开关态，会立刻变成真差。

### 4.3 `sync-workdir` / `sync-v2-tasks` —— 假数字（映射只覆盖了主面板）

稿把这三档 / 六档画成独立区块，但**夹具只渲染主面板**（工作副本卡、v2 区都是折叠的）。实测：切不切态都是 6 条「改」，因为**稿里那些档在实现侧没有对应的渲染单元**。⇒ 这两屏现在的 6 不是「已经很好」，是「只测到主面板」。要出真数字得先让夹具展开那两块（属夹具工作，非本轮）。

### 4.4 环境页 12 屏 —— **不是假数字**（0 个 `data-for`）

它的多态是拆 html 实现的，`--list-states` 全部返回「无」。派活单点名要重跑的 4 个 env 屏（incident-drawer / profile-drawer / cleanup / rollback-preview）实测前后**同值**（185 / 178 / 其余同）。「环境页数字偏低」不成立。

### 4.5 home / three-pages / market-chat —— 多数与稿默认态一致，不是假数字，但 stage 未逐一核

这些空间的 html 也都烤了默认态（`home`=`default`、`export`=`default`…），夹具打开的通常就是默认态。本轮只抽了 `home` / `export` 两屏成对验证（差 0），**其余 20 屏的 stage 未逐一核对**——见 NOT VERIFIED。

---

## 5. 修口径后仍不可测（给原因，不硬凑）

| 屏 | 原因 |
| --- | --- |
| `sync-workdir` / `sync-v2-tasks` | 稿有 3 / 6 档，夹具只渲染主面板，折叠区没展开 ⇒ 切态也没有可比元素 |
| `sync-banners` / `sync-channel-menu` / `sync-diff` / `sync-push-preview` | 稿本身无 `data-for`（单态页），无态可切 |
| `env-*` 12 屏 | 同上，多态靠拆 html |
| `market-detail` / `chat-entry` | `impl: null`（有稿无实现），与态无关 |
| 8 屏无映射 | 无 `style-map` 条目，任何口径都测不了 |

---

## 6. 一个必须说清的度量限制

`style-diff` 的「改」条数 **只反映映射表指向的那批元素**，不反映整屏。所以：

- 状态修复对它影响小（602→605）**不代表修复没用** —— 它改变的是「测到哪些元素」，而映射表里多数条目（页头/卡片/徽章/等宽路径）本来就不在门控块里。
- 真正需要这份修复的是 **`compare_design` 的像素比**：它看整屏，容器/阶段错配会直接变成几十个百分点。`sync-restore` 的 80.0% 就是这一类。
- 因此下轮拿到 `compare_design` 数字时，必须同时报「比的是哪一档」；否则数字之间不可比。

---

## 7. 验证与判定

| 项 | 判定 | 依据 |
| --- | --- | --- |
| `--design-state` 生效 | **PASS** | `sync-restore --design-state files` 后 `.sy-dialog` 由 0×0 变 520×661；`sync-main --design-state default` 后 gated 可见块 20→16 |
| `--list-states` 正确 | **PASS** | 6 个空间全部列出；env 全「无」；home 必须扫外部 css（已修并通过） |
| `state-mismatch` 两情形都报 | **PASS** | 伪 token → `stateMismatch=true` + note（实测） |
| JSON / md / 多屏汇总都带口径 | **PASS** | 新字段 `designState`/`stateMismatch`/`designStateInfo`/`designStateTokens`；汇总表新增 `稿态` 列 |
| 13 sync 屏成对实测 | **PASS** | 602 → 605，逐屏数见 §3 |
| 派活前提「稿从不设 `data-state`」 | **FAIL（前提不成立）** | 稿 html 已烤默认态，实测 `applied` 分别为 pending/pick/decide/default |
| env 4 屏「多态没测到」 | **FAIL（前提不成立）** | 12 屏 `data-for` 全为 0，前后同值 |
| 其余 20 屏（home/three-pages/market/library）的 stage 逐一核对 | **NOT VERIFIED** | 只抽了 home/export 两屏（差 0）；其余未逐个确认夹具 stage 是否等于稿默认态 |
| `compare_design` 的像素改善 | **NOT VERIFIED** | 本轮没跑像素比；该项才是本修复的主要受益面，需要下轮按「屏 + 态」成对标 |

**PASS**：工具能力与守卫全部落地并实测；13 sync 屏真实总数 605；假数字逐屏归因（restore / autosync / workdir / v2-tasks）；env 与「全部页面态」两个前提证伪。
**NOT VERIFIED**：其余 20 屏 stage 未逐一核对；`compare_design` 的像素收益未测。
