# 57 屏台账（2026-12-09 夜 · 分片官复核）

口径与限制（先读这一段，否则数字会被误用）：

- 「改」= `style-diff --space X --screens <全部> --json --settle 1500` 的 `counts.changed` 求和，逐屏一个 json。
- 本轮全部数字测于 **HEAD `e4926e63`**，测时 `src/client/` 有 **1 个未提交文件**（工兵在改 sync 样式）⇒ sync 的「改」在下一次提交前还会变。
- **`--design-state` 尚未落地**（`audit/style-diff.mjs` 里没有该参数）。所以「改」这一列全部是**口径未修**的值：稿里靠 `[data-for]` 控制的多态块没被切到，数字**偏低**。§4 给出受影响屏数。
- `compare_design` 统一 `size=1280x800`（只比外壳里的 main 槽位 562×664）。
- 「改」是条目数，「compare_design」是像素百分比，两者不可换算、不可相加。

## 1. 逐屏台账

「态」列 = 该屏设计稿里有 `data-for` / `data-state` 多态标记（⇒ 口径修好后数字会变大）。

### library-page（6 屏 · 合计改 616）

| 屏 | 可测 | 改 | compare_design | 差距分类 | 态 | 备注 |
| --- | --- | ---: | ---: | --- | --- | --- |
| library | ✅ | 0 | **0.7%** | 已达标 | 8 态 | 全项目唯一确认进 10% 的屏 |
| inspect | ✅ | 244 | 14.3% | 结构差 | 2 态 | 稿 `div.sy-dialog` ↔ 实现 Radix `dialogContentCenter`，模态框 vs 页内 |
| consult | ✅ | 168 | 未跑 | 结构差（推断） | 2 态 | 同族弹窗 |
| restore | ✅ | 98 | 未跑 | 结构差（推断） | 3 态 | 稿把「回到某一版」画成页内区块 |
| pull | ✅ | 59 | 未跑 | 结构差（推断） | 3 态 | — |
| delete | ✅ | 47 | 未跑 | 结构差（推断） | 2 态 | — |

### home-page（7 屏 · 合计改 2391）

| 屏 | 可测 | 改 | compare_design | 差距分类 | 态 | 备注 |
| --- | --- | ---: | ---: | --- | --- | --- |
| home | ✅ | 544 | **16.8%** | 夹具限制 | 9 态 | 夹具 13 行活动 ↔ 稿 11 行，且多渲染 1 张卡 |
| picker | ✅ | 441 | 未跑 | 未判 | 3 态 | — |
| export | ✅ | 436 | 未跑 | 未判 | 7 态 | 7 态屏，口径修好后大概率重算 |
| foreign | ✅ | 395 | 未跑 | 未判 | 5 态 | — |
| schedule | ✅ | 346 | 未跑 | 未判 | 3 态 | — |
| import-detail | ✅ | 139 | 未跑 | 未判 | 3 态 | — |
| import | ✅ | 90 | 未跑 | 未判 | 6 态 | 与复核页共用 8 个原语（Jaccard 0.30） |

### three-pages（7 屏 · 合计改 1192）

| 屏 | 可测 | 改 | compare_design | 差距分类 | 态 | 备注 |
| --- | --- | ---: | ---: | --- | --- | --- |
| home-recent-runs | ✅ | 269 | 未跑 | 未判 | 0 | 无态标记 |
| history | ✅ | 263 | **25.4%** | 结构差 | 9 态 | 稿 2 行工具条 + 5 筛选 ↔ 实现 1 行 + 3 |
| about-update | ✅ | 160 | 未跑 | 未判 | 13 态 | 三屏 about 共用 13 个 `data-for` |
| about-release-notes | ✅ | 151 | 未跑 | 未判 | 13 态 | 同上 |
| about | ✅ | 141 | 未跑 | 未判 | 13 态 | 同上 |
| activity-cancel | ✅ | 112 | 未跑 | 结构差（推断） | 7 态 | 与 activity 同一组件两态 |
| activity | ✅ | 96 | **14.1%** | 结构差 | 7 态 | 稿 `div.tp-content` 页头 ↔ 实现 `runsCardStack` |

### environment-page（12 屏 · 合计改 2007）

| 屏 | 可测 | 改 | compare_design | 差距分类 | 态 | 备注 |
| --- | --- | ---: | ---: | --- | --- | --- |
| env-profiles | ✅ | 447 | 未跑 | 未判 | 0 | — |
| env-rollback | ✅ | 302 | 未跑 | 未判 | 0 | — |
| env-health-attention | ✅ | 204 | 未跑 | 未判 | 0 | — |
| env-incident-drawer | ✅ | 185 | 未跑 | 未判 | 0 | 宿主抽屉类，可能属夹具限制 |
| env-profile-drawer | ✅ | 178 | 未跑 | 未判 | 0 | 同上 |
| env-space | ✅ | 165 | 未跑 | 未判 | 0 | — |
| env-health | ✅ | 159 | **17.8%** | CSS可改 | 0 | 指标卡布局（`ev-card` ↔ `metricCard`） |
| env-repair-sessions | ✅ | 108 | 未跑 | 未判 | 0 | — |
| env-repair-layout | ✅ | 83 | 未跑 | 未判 | 0 | — |
| env-cleanup | ✅ | 65 | 未跑 | 未判 | 1 态 | — |
| env-rollback-preview | ✅ | 65 | 未跑 | 未判 | 0 | — |
| env-repair | ✅ | 46 | 未跑 | 未判 | 0 | — |

### sync-page（13 屏 · 合计改 622）

| 屏 | 可测 | 改 | compare_design | 差距分类 | 态 | 备注 |
| --- | --- | ---: | ---: | --- | --- | --- |
| sync-settings | ✅ | 139 | **33.6%** | CSS可改 | 5 态 (p1–p5) | 单块：稿弹窗 496 宽 ↔ 实现近满宽；另有 `sectionOptionRow` 结构缺 |
| sync-push-preview | ✅ | 125 | 未跑 | 未判 | 0 | 弹窗态，映射/夹具待核 |
| sync-channel-config | ✅ | 74 | 未跑 | 未判 | 6 态 | 6 种通道类型切换 |
| sync-autosync | ✅ | 69 | 未跑 | 未判 | 3 态 | — |
| sync-conflict | ✅ | 56 | 未跑 | 未判 | 3 态 | — |
| sync-confirm | ✅ | 42 | 未跑 | 未判 | 3 态 | — |
| sync-diff | ✅ | 37 | 未跑 | 结构差（推断） | 0 | 稿页内区块 ↔ 实现模态框 |
| sync-restore | ✅ | 36 | 未跑 | 结构差（推断） | 5 态 | 同上；此前 80% 是拿页面态比多态稿的假数字 |
| sync-main | ✅ | 25 | **18.5%** | 结构差 | 多态 | 稿有概览卡 + 推送进度条，实现没有 |
| sync-channel-menu | ✅ | 6 | **13.4%** | 结构差 | 0 | 稿单卡 ↔ 实现整页 |
| sync-v2-tasks | ✅ | 6 | **9.3%** | 已达标 | 6 态 | 进 10% 门 |
| sync-workdir | ✅ | 6 | **10.4%** | 结构差 | 3 态 | 差 0.4pp，卡在最后一屏 |
| sync-banners | ✅ | 1 | **37.4%** | 夹具限制 | 0 | 稿 5 条告警条，实现一条没渲染（没喂 status） |

### market-chat（2 可测 / 4 屏 · 合计改 709）

| 屏 | 可测 | 改 | compare_design | 差距分类 | 态 | 备注 |
| --- | --- | ---: | ---: | --- | --- | --- |
| market-browse | ✅ | 379 | **25.3%** | CSS可改 | 5 态 | 徽章一项占 246 行（67%） |
| market-myconfigs | ✅ | 330 | 未跑 | CSS可改（推断） | 7 态 | 徽章 228 行 |
| market-detail | ❌ `impl:null` | — | — | 无实现 | 8 态 | `MarketImportReview` 挂载即抛 TypeError，定性见 `night-market-chat.md` |
| chat-entry | ❌ `impl:null` | — | — | 无实现 | 6 态 | 宿主 `conversation.chat.node` 槽位，无宿主上下文按设计不渲染 |

## 2. 不可测的 10 屏

| 屏 | 原因 |
| --- | --- |
| market-detail | 实现挂载即抛错（夹具/实现定性中） |
| chat-entry | 需要宿主槽位上下文 |
| market-chat 另外 8 屏 | `style-map.json` 里没有条目（本轮只补了 4 屏） |

## 3. 三个汇总数

| 项 | 值 | 算法 |
| --- | ---: | --- |
| 能测屏数 | **47 / 57** | 49 屏有映射，其中 2 屏缺实现 ⇒ 47 |
| 已进 10% 的屏 | **2 屏**：`library` 0.7%、`sync-v2-tasks` 9.3% | 逐个 `compare_design` 实测（12 屏里） |
| 加权平均差距 | **18.6%** | 只对**已跑 compare_design 的 12 屏**做算术平均：(18.5+33.6+10.4+13.4+9.3+37.4+16.8+17.8+0.7+14.1+25.4+25.3)/12 = 222.7/12。**不含**未跑的 35 屏 —— 把它们按 0 或按平均值补进去都是假的 |

「改」总条数（47 屏）：**7537**（library 616 / home 2391 / three-pages 1192 / env 2007 / sync 622 / market-chat 709）。

## 4. 稿口径错配：多少屏要重算

扫每屏设计稿里的 `data-for` 与 `data-state`：

- 49 个映射屏里，**33 屏有态标记**（library 6 / home 7 / three-pages 7 / market-chat 4 / env 1 / sync 9）。
- 扣掉 2 屏不可测（market-detail、chat-entry）⇒ **31 个可测屏的数字在 `--design-state` 落地后需要重算**。
- 影响最大的几屏（态最多）：`sync-main`（22 个 `data-state`、61 个 `data-for`）、`sync-settings`（p1–p5）、`sync-restore`（5 态，此前 80% 的假数字就是这么来的）、`about` 三屏（各 13 个 `data-for`）、`library`（8 态，但目前已 0.7%，重算后可能变差）。

**这条决定施工优先级**：31 屏里凡是「稿有态、夹具没切态」的，现在测出来的「改」偏低、`compare_design` 偏高或偏低都不可信。明早应先落 `--design-state`，再决定施工顺序。

## 5. 明早可对外的硬数字（全部亲手复算）

1. **能测 47 / 57 屏**（判据：映射 49 − 缺实现 2）。
2. **已进 10%：2 屏** —— `library` 0.7%、`sync-v2-tasks` 9.3%。
3. **12 屏实测算术平均差距 18.6%**（口径见 §3）。
4. **「改」总条数 7537**（口径未修，偏低）。
5. **31 个可测屏需要重算**（稿里有 `data-for`/`data-state`）。

**不建议对外**：任何单屏「改」与百分比混算的结论；工兵报的「3/57 达标」（我实测只找到 2 屏进 10%，第一屏 `library`、第二屏 `sync-v2-tasks`）。

## 6. PASS / FAIL / NOT VERIFIED

- **PASS**：47 屏「改」全量复算（6 个空间一次跑完）；12 屏 compare_design 亲测；可测屏数 47/57；稿态扫描 33/49；三个汇总数算法写明。
- **FAIL**：`--design-state` 未落地 ⇒ 33 屏（31 可测）的数字仍是「口径未修」，本轮不能当终值；「3/57 达标」无出处，实测只 2 屏。
- **NOT VERIFIED**：35 屏未跑 compare_design（成本，按队长要求只跑必跑屏）；market-chat 8 屏无映射、2 屏无实现；sync 数字测于脏树，下一次提交后会变。
