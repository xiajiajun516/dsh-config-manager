# 早间简报（2026-12-10 · 用户第一眼看的一页）

数据结算：「改」两轮逐屏一致（sync 13 屏 **548**）；像素用 `compare_design` 或已入仓的 `audit/pixel-diff.mjs` 实测。`env-rollback` 的两个数我本轮亲手复测，与工兵报告逐位一致（15.9% / 18.72%）。

## 一、四个数字

| 项 | 值 |
| --- | --- |
| 达标屏（<10%） | **5 屏**（全部落盘，逐个见下表） |
| 可测屏 | **49 / 57**（映射 50 − 缺实现 1；另 7 屏无映射） |
| 「改」总条数 | **6887**（13 屏口径）／**6941**（含新屏 `sync-restore-objects` 54） |
| 今晚最大单屏位移 | **`env-health` 14.96% → 7.94%**（`.ev-body`，−7.02pp） |

达标 5 屏：

| 屏 | 值 | 口径 |
| --- | ---: | --- |
| `library` | 0.7% | 整槽位 |
| **`library-delete`** | **7.7%** | 整槽位（我本轮重新量，与工兵一致） |
| `env-health` | 7.94% | `.ev-body` |
| `sync-v2-tasks` | 9.3% | 整槽位 |
| `env-repair` | 9.33% | `.ev-body` |

> `library-delete` 此前不在台账里 —— 它在门内已经有一段时间，只是没人量过。这说明「未跑像素」的 30 屏里可能还藏着已达标的屏。
>
> **重要限定**：这一屏进门靠的是**修掉重复间距**（`.segGroup` 自带 `margin-bottom:10px` + `.ev-body` 的 `row-gap:12px`，间距算了两遍），**不是新增渲染单元**。这说明同类问题可能还有没被发现的 —— 明天应扫一遍全项目的「`margin` + `gap/row-gap` 重复计算」，判据：父容器有 `gap` 且子元素自带与它邻值相等的 `margin`。这类问题的特征是「元素都对、整体偏固定像素」，修一条能连带对齐整块内容（这一条值 5.71pp）。

接近门（未达标）：`sync-workdir` 10.0%（差 0.0pp）、`sync-conflict` 10.4%（差 0.4pp）、`env-health-attention` **12.80%**（`.ev-body`，注入；距门 2.8pp，缺 `.p-todo`）、`env-rollback` 15.90%、`env-rollback-preview` 22.01%（均 `.ev-body`，今晚分别从 52.76% / 55.38% 降下来）。

> 口径不可混引：修完位移后 `env-health` 的整槽位是 **20.96%**（槽位含稿的 44px 页签条、实现没有）；env 只认 `.ev-body`。

## 二、今晚做了什么

- **十一批 CSS 施工**，其中**只有 4 批让像素真的动**：`sync-settings` 弹窗 740 高 **33.6 → 20.0（−13.6pp）**、`push-preview` 明细行 45.6 → 44.3、env 组 E+栅格 15.9 → 14.96、`sync-main` 栅格 19.6 → 18.3。其余批次只降声明条数、像素零（例：market 徽章 **−208 条 → +0.1pp**）。
- **一处结构改造已经落地并成功**：`Modal.tsx` 加 `inline`（默认 false），`env-rollback` 的 `.ev-body` **52.76% → 15.90%（−36.86pp）**，整槽位 58.5% → **18.72%**。
- **一个新工具入仓**：`audit/pixel-diff.mjs`（按指定区域成对像素比；对照组与 `compare_design` 差 ≤0.8pp）。
- **三份结构方案**：`night-structure.md`、`night-dialog-family.md`、`night-env-band.md`（band 纯函数已就绪未接渲染）。

## 三、为什么**转向**（不是停手）

CSS 这条路走到头，四条支撑：

- 规律：越靠近容器/盒模型收益越大（一条 `min-height` = −13.6pp），越靠近文字参数收益趋零。
- **天花板实测**：`env-health` 剩余 22 条声明一次性全注入，只换来 **0.14pp**（14.96 → 14.82）。
- **反例**：market 徽章 **−208 条**声明，像素 **+0.1pp**。
- 声明层面已无剩余收益 ⇒ 剩余差距在「元素不存在」与「内容/字体度量」。

**转向后第一屏已经兑现**：`env-rollback` 的 mask 预测值 36.5pp，实得 **36.86pp**（兑现比 1.01），且对照组零回归（`sync-settings` 20.1 → 20.92、`library` 0.7 → 0.73）。
所以路线结论是：**动容器能把屏从 50%+ 拉到 15~20%，剩下的才是内容差。**

## 四、等你点头的三件

### 1. 弹窗页内化（`inline`）——**已完成乙类 2 屏，收益 70.23pp；剩下的屏不该继续铺 inline**

- 改了什么：`common/primitives/Modal.tsx` 加一个默认 `false` 的 `inline` prop；`inline=true` 时不渲染遮罩、`position:static`、`width:100%`、保留白底卡片；仍走 `Dialog.Root` + `Portal`（没换根）。
- 影响面：**默认 false ⇒ 18 个弹窗零影响**，已用 `sync-settings` / `library` / `env-profile-drawer` 三屏对照验证。
- 已得收益（**两屏 70.23pp**，成本是一处 prop + 两行传参）：

  | 屏 | 预测（mask 值） | 实得 | 兑现比 |
  | --- | ---: | ---: | ---: |
  | `env-rollback` | 36.5pp | **36.86pp** | 1.01 |
  | `env-rollback-preview` | 34.2pp | **33.37pp** | 0.98 |

- **为什么不再铺**：`inline` 只对「稿纯页 / 实现模态」这一类（乙类）有效。全项目只剩 1 屏丙类（需正文重排、推算 ~28%、不进门）；而 11 屏甲类（含 `library` 5 屏）**稿本身就是模态**，用 `inline` 会把它们推离稿。

### 2. 甲类 3 处真缺口（不是「11 屏按宽高」）——**已派下去**

- **先证伪一个假设**：稿的弹窗基类（`.sy-dialog` / `.lb-dlg` / `.tp-dialog`）**都只写 `max-height:740px`，没有 `height`** ⇒ 量到的稿高是**内容自然高**。所以「补 `min-height` 就对齐」对 10 屏不成立（只补空白，补不到内容）；11 屏里只有 `sync-settings` 真顶到 740（已做，−13.5pp）。
- **真缺口 1（一条规则修两屏）**：`activity-cancel`（35.4%）、`about-release-notes`（37.2%）正文内容**已一致**（`scrollHeight == clientHeight`，269==269），只差宽 **8px** —— 实现被 `max-width: calc(100vw−48)` 钳成 514，稿 520。做法 `.dialogTp { width:520px; max-width:none }`。
- **真缺口 2（类冲突）**：`library-restore` 的 classList 同时挂了 `dialogWide` 与 `dialogLibrary`，前者后置同特异性，把后者 `max-height:692` 压掉（computed 读回 `min(620px,600px,92%)`）。先删 `wide` 一行再量，还有 68px 未解释。
- **其余 8 屏是内容/结构差，尺寸类无效**：`inspect` 盒子只差 7px 但正文内容 475 vs 7012（15 倍）；`channel-config` 净框 54 vs 111 ⇒ 缺 footer。
- 合并后规则数由「6–8 条」修正为 **3–4 条**。

### 3. market 六屏共用页头（2 处 JSX 插入救 6 屏）

- 实现侧本就有约定：`MarketImportReview.tsx:15` 写着「由父页给出标题 + 返回列表页头」。挂载收敛到 **2 处**：`MarketPanel.tsx:430` 根内（覆盖 browse / myconfigs / detail + 2 dark = 5 屏）、`MyConfigsView.tsx:740` 渲染 install 的父层（1 屏，返回链 97 宽）。
- **必须同时收卡高 46px**：机制是稿的列表区 `flex:1 1 auto + overflow:auto`（361 高、内容 376），实现是自然高度 428 不封顶；`min-height:0` 漏了等于没写，实装后要专门验「卡高是否真变 528」。
- 单做页头会裁 46px；单收卡高顶部仍偏 62px。

### 4. env 补 band ——**已落盘，`env-health` 7.94% 进门**；剩 `env-health-attention` 差 2.8pp

- `env-health`：14.96 → **7.94%**，其中那一行 `margin-bottom:0` 独值 **5.71pp**（`.segGroup` 的 `margin-bottom:10px` 与 `.ev-body` 的 `row-gap:12px` 重复计算）。
- `env-health-attention`：**12.80%**，缺 `.p-todo`。补 todo 是「12.80 → 8~11」的动作，**不是进门保证**——它另一半差是 metrics 区 8.25pp 的文本/字体度量，CSS 收不动。

## 五、四条交互语义（等你的决定，附当前证据状态）

| 语义 | 现状（Radix 模态） | 页内化后 | 证据状态 |
| --- | --- | --- | --- |
| 遮罩点击关闭 | 有 | 无遮罩 ⇒ 语义消失，只能靠「返回/取消」 | **已 DOM 实测**：inline 下 `[class*=dialogMask]` 不存在 |
| `aria-modal` | 不写（Radix 仅 modal 时写） | 仍为 null，符合「页内不标模态」 | **已 DOM 实测**：inline 与模态页同为 null |
| body 滚动锁 | Radix 打 `data-scroll-locked="1"` | inline 下为空（锁已去掉） | **已 DOM 实测** |
| ESC 关闭 / Tab 焦点循环 | Radix 处理 | 非模态下 ESC 仍应由 Radix 处理；页内块**不应**把焦点困住 | **正在真按键验证**（`inline-interaction.md`，同步页重构在做），结果出来再补 |

`role="dialog"` 目前保留未改；要不要改 `region`（`TaskShell` 已有写法）属无障碍决定，等验证结果一并给建议。

## 六、今晚的数据纪律（三条硬规则）

1. **禁 `git add -A` / `git commit -a`**：今晚三次把别人未提交的改动卷进提交。一律带 pathspec，提交后 `git show --stat` 核对只含自己的文件。
2. **引用数字必须带「sha + 档位 + 当时的映射/夹具版本」**：`sync-autosync` 的 28.3% 因缺这三项已**作废**（当前可引用值 `on`=31.3% / `off`=31.4% @`14f91872`，成因未查实）。
3. **点击链时序阈值**：`compare_design` 抓图晚于 ~660ms ⇒ **≲700ms 的链能赶上，≳1.4s 必错过**（260/400ms 本来就安全，300/1100ms 会抓到初始态）。

## 附：今晚被证伪的中间结论（留了证据，不用再走一遍）

> **今晚推算被打脸 4 次**（band「面积×残差」估 10.3% → 实测变差；todo 落点估 5~9% → 实测 14.89%；`home-export` 三种取法估 7.3~8.0 → 实测 11.73%；env 注入估 13.6% → 实测 14.96%）。
> **结论：凡是基于「面积 × 残差」的推算都偏乐观，实测一律低于推算。明天排班不得用推算当承诺，只能当方向参考。**

> **另一条相反的规律：像素也会惩罚正确结构（今晚三例）** —— ① `env-health` 的 band 起初让 health 从 13.28 变差到 13.65，因为它画对了却暴露出旁边的空缺；② `env-health-attention` 补 `.p-todo` 后 12.80 → 15.48（结构对了、指标变差）；③ `sync-channel-config` 补上 `repos` mock 后 25.25 → **29.52（+4.27pp）**，因为错误态元素更少「恰好更像稿」。
> **含义：像素上涨不一定是改坏，像素下降也不一定是改好；判据要先看结构对不对，再看数字。**

- 「五个空间撞在同一个弹窗根因」→ 实际四类（甲两边都是模态 / 乙稿纯页 / 丙稿抽屉 / 丁两边都没弹窗），只有乙丙需要 `inline`。
- **「`library` 5 屏是 Portal 模态 ↔ 页内区块」→ 错，稿本身也是模态**。判据两条几何事实：稿五个弹窗都有 `.sy-veil` 1280×800 全窗遮罩，x 分别 380/380/380/430/410 = `(1280−w)/2`；`about-release-notes` / `activity-cancel` 同理（`.tp-veil` fixed + x=379）。所以它们是**甲类**，`inline` 会把它们推离稿，正确解法是按屏宽高。
- 「`sync-settings` 20% 的主块是弹窗底页」→ 隐藏底页只降 0.1pp，主块是弹窗内部内容结构。
- 「`sync-autosync` +3.0pp 是夹具 260ms 时序」→ 压到 40ms 后数字不变、截图 hash 相同。
- 「稿的同步弹窗左贴边 544」→ 稿在 1280 窗里居中，投到 562 槽位 x 变负数，是**几何投影**不是页内。
- **「按屏宽高能救甲类 11 屏」→ 不成立**：稿的三处弹窗基类都只有 `max-height:740px`、没有 `height`，量到的稿高是内容自然高；10 屏补 `min-height` 只补空白。真缺口只有 3 处（2 屏宽 8px + 1 处类冲突）。