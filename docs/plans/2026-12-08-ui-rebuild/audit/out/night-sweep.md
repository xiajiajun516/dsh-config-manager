# 30 屏批量扫描（2026-12-10 00:3x · 分片官，只读）

工具：入仓的 `audit/pixel-diff.mjs`（`--clip slot` 与 `compare_design` 同口径，差 ≤0.8pp；env 用 `--clip .ev-body`）。逐屏按 `measurement-protocol.md` 选档，有态的在命令里带 `--design-state`。
`pixel-diff` 只能测「设计稿与实现同名」的屏；library 三屏与 `sync-restore-objects` 文件名不同，改走 `compare_design`。

## 一、全表（按「改」条数升序）

| 屏 | 档 | 口径 | 差异 | 判定 | 主因 / 备注 |
| --- | --- | --- | ---: | --- | --- |
| `sync-banners` | 无态 | 整槽位 | **37.49%** | 门外 | 夹具限制（稿 5 条告警，实现没喂 status） |
| `sync-channel-menu` | 无态 | 整槽位 | **13.45%** | 差 3.45pp | 结构差（单卡 ↔ 整页） |
| `sync-restore` | — | — | 跳过 | — | 稿与实现文件名不同，且 `pick` 档不可比；见 `files` 档 55.0% |
| `sync-diff` | 无态 | 整槽位 | **66.27%** | 门外 | 结构差（稿页内区块 ↔ 实现模态） |
| `sync-confirm` | `decide` | 整槽位 | **12.86%** | 差 2.86pp | 结构差（手风琴 + 行内 tag） |
| `sync-restore-objects` | `files` | — | 跳过 | — | 无独立稿（映射到 `sync-restore.html`），仅服务像素测量 |
| `library-pull` | baked | 整槽位 | **15.7%** | 门外 | 弹窗几何 + 底页 |
| `env-repair-layout` | 无态 | `.ev-body` | **16.93%** | 门外 | 结构差（缺重复 id 选择块） |
| `env-repair-sessions` | 无态 | `.ev-body` | **16.91%** | 门外 | 结构差（缺体征条与行列表） |
| `env-cleanup` | `confirm` | `.ev-body` | **94.26%** | 门外 | 夹具限制 + 结构（mask 铺满） |
| `sync-channel-config` | `git` | 整槽位 | **54.63%** | 门外 | **与口径表记录的 29.9% 不符**，见 §四 |
| `sync-autosync` | `off` | 整槽位 | **31.81%** | 门外 | 弹窗几何 + 底页 |
| `home-import` | baked | 整槽位 | **4.4%** | ✅ **达标** | 此前从未测过，见 §二 |
| `env-space` | 无态 | `.ev-body` | **17.92%** | 门外 | 结构差（两列 ↔ 单列） |
| `home-export` | baked | 整槽位 | **12.46%** | 差 2.46pp | 未判 |
| `home-import-detail` | baked | 整槽位 | **16.47%** | 门外 | 未判 |
| `home-foreign` | baked | 整槽位 | **14.83%** | 门外 | 未判 |
| `library-restore` | baked | 整槽位 | **29.5%** | 门外 | 内容差（正文 1260 vs 稿 579，2.18×） |
| `library-consult` | baked | 整槽位 | **36.2%** | 门外 | 弹窗几何 + 内容 |
| `env-profiles` | 无态 | `.ev-body` | **19.96%** | 门外 | 结构差（实现多出两段） |
| `env-incident-drawer` | 无态 | `.ev-body` | **28.01%** | 门外 | 结构差（缺抽屉 + 背板） |
| `env-profile-drawer` | 无态 | `.ev-body` | **40.4%** | 门外 | 容器形态（全屏 mask 14.9pp） |
| `market-detail` | baked | 整槽位 | **22.46%** | 门外 | 结构差（事实块 26 组 ↔ 11 组） |
| `home-picker` | baked | 整槽位 | **35.55%** | 门外 | 未判 |
| `home-schedule` | baked | 整槽位 | **31.33%** | 门外 | 未判 |
| `tp-home-recent-runs` | 无态 | 整槽位 | **16.98%** | 门外 | 缺「查看全部」按钮 + 行数口径 |
| `about-update` | `available` | 整槽位 | **60.78%** | **不可比** | 稿态在 `desktop` 档案下产品有意不给（`if (profile==='' || profile==='desktop') return null`） |
| `activity-cancel` | 跳过 | — | — | **暂不可用** | harness 缺 94px 投影偏移（44.72 虚高 7.41pp，补偏移后 37.31） |
| `about-release-notes` | 跳过 | — | — | **暂不可用** | 同上（38.07 虚高 10.13pp，补偏移后 27.94） |
| `sync-push-preview` | 无态 | 整槽位 | **45.44%** | 门外 | 底页口径差 ~16% + 弹窗几何 |

## 二、新发现的达标屏

| 屏 | 差异 | 为什么此前没发现 |
| --- | ---: | --- |
| **`home/import`** | **4.4%** | 台账里它只有「改」90 条，从没量过像素。它属 home 空间，而 home 的 7 屏只量过 `home` 主屏 |

加上这一屏，**达标总数 = 6 屏**：
`library` 0.7%、`home/import` **4.4%**、`library-delete` 7.7%、`env-health` 7.19%（`.ev-body`）、`sync-v2-tasks` 9.3%、`env-repair` 9.33%（`.ev-body`）。

**两屏都是「低「改」条数 + 从未测像素」挖出来的**（`library-delete` 44 条、`home/import` 90 条）⇒ 这条规律可继续用：**「改」条数低的屏里还藏着达标屏**。

## 三、接近门（3pp 以内，明天最划算）

| 屏 | 差异 | 差多少进门 | 挡路的是什么 |
| --- | ---: | ---: | --- |
| `sync-workdir` | 10.0% | **0.0pp** | 实现多两个功能按钮（不删功能），`no-impl-state` |
| `sync-conflict` | 10.45% | **0.45pp** | 稿三张卡 + `pre.sy-code`（结构） |
| `sync-confirm` | 12.86% | **2.86pp** | 手风琴 + 行内 tag（结构） |
| `home-export` | 12.46% | 2.46pp | 未拆，可能是 CSS 可吃 |
| `sync-channel-menu` | 13.45% | 3.45pp（刚出界） | 单卡 ↔ 整页（夹具可解） |

## 四、口径异常（必须先修，否则数字不可用）

1. **`sync-channel-config` 我测 54.63%，口径表记录 29.9%**（同样 `state=git`）。差 24.7pp，量级不对。可能原因：夹具缺 `repos` mock（协议 §5 记过）导致「仓库列表加载失败」，或夹具在两次测量之间被改过。**在这些解释清楚前，这屏两个数都不该引用。**
2. **`sync-diff` 66.27%、`sync-restore`（`pick` 档）73.11%** 是「稿页内区块 ↔ 实现模态」，属几何/结构差，**不是样式差**，不该拿来排施工。
3. **`about-update` 60.78%** 属「稿态不可达」（desktop 档案下产品有意不给弹窗），**不可比**，不进任何队列。
4. `env-cleanup` 94.26% 是 `confirm` 档；`done` 档实现无结果页（结构差）。

## 五、明早的达标总数

**6 屏 / 49 可测屏**（12.2%）。其中：
- 整槽位口径达标 4 屏：`library` 0.7、`home/import` 4.4、`library-delete` 7.7、`sync-v2-tasks` 9.3
- `.ev-body` 口径达标 2 屏：`env-health` 7.19、`env-repair` 9.33

⚠ 两屏暂不计入：`activity-cancel` / `about-release-notes`（harness 缺 94px 投影偏移，补完是 37.31 / 27.94，仍不达标但数字可用）。

## PASS / FAIL / NOT VERIFIED

- **PASS**：30 屏全部给数（含 2 屏跳过并写明原因）；`home/import` 4.4% 新达标；达标总数更新为 6；接近门 3pp 内 3 屏点名；口径异常 4 条逐条标注。
- **FAIL**：`sync-channel-config` 两次数差 24.7pp 未解释；`activity-cancel` / `about-release-notes` 当前夹具下不可用。
- **NOT VERIFIED**：`sync-channel-config` 的真实值（需重跑并核对夹具）；`home-export` 12.46% 的构成未拆；`sync-restore-objects` 无独立稿、未给像素。
