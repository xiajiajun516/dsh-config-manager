# env 待办块 `.p-todo` 方案（attention 态面积上界 24.25 pp）

> 现状：`env-health-attention` **17.21 %**（`.ev-body`，band 已接但 CSS 未写）。
> 依据：`night-env.md` §二十 / `night-env-band.md` §8–§10 的同一套口径（入仓脚本 `pixel-diff.mjs`）。

## 1. 它是什么（逐字取稿）

`.ev-card.p-todo`：**没有卡头**，一张卡里 4 行 `.p-plan`，行内三段（名称 / 说明 / 动作链接）：

| # | 名称（`.p-plan-id`） | 说明（`.ev-meta`） | 动作（`.ev-link`） |
| --- | --- | --- | --- |
| 1 | 事故 **3** 条 | 最近 12-08 09:02 | 去处理 |
| 2 | 残留配置锁 | 持有进程已不存在 | 回收 |
| 3 | 安全模式仍在生效 | 写操作被暂停 | 解除 |
| 4 | 中断复制残留 **1** 个 | 未完成的档案副本 | 清理 |

实测盒子：整块 **542×161**（占 body 582 = **27.66 pp 面积**；§6 里的 24.25 pp 是按 664 算的旧值，**以 27.66 为准**）。四行行高一致，卡内无分组头、无底色差异。

## 2. 数据从哪来（全部现成，不用动 API）

| 行 | 需要 | 来源（`RecoveryStatus`） | 状态 |
| --- | --- | --- | --- |
| 1 事故 N 条 | 条数 + 最近时刻 | `incidents.length` + `incidents[].createdAt` 取最大 | ✅ |
| 2 残留配置锁 | 是否存在 + 说明 | `lock.attention === true`（`lock.state` 决定「持有进程已不存在」这类说明） | ✅ |
| 3 安全模式 | 是否生效 | `safeMode.blocked`（`safeModeStuck` 是「结案但保护仍开着」的子态） | ✅ |
| 4 中断复制残留 | 条数 | `incompleteCopies.length`；`incompleteCopiesUnreadable` 时显示「读不到」 | ✅ |

四类与 `healthBandView()` 的 `issues` **完全同源** —— band 已经证明这些字段都在。**不需要新增 API、不需要改契约。**

## 3. 最小实现

| # | 改哪 | 内容 | 量 |
| --- | --- | --- | --- |
| 1 | `src/client/recovery/recovery-view.ts` | 新增 `healthTodoRows(status)`：返回 `{ key, params, metaKey, metaParams, actionKey, target }[]`，**顺序固定同稿**；只出键与参数（不拼句子） | +1 纯函数，+4 例单测（四类各一 / 读不到 / 全绿空数组） |
| 2 | `HealthCards.tsx` | 第 5 路 `status()` **已经在手**（band 用它）：同一份 `RecoveryStatus` 再算一次 `healthTodoRows`，在 band 与网格**之间**渲染一张卡（`role="list"`，每行 `role="listitem"`） | +1 渲染单元（约 14 行） |
| 3 | `config-manager.module.css`（工兵） | 新类 `.envPage .todo` / `.todoRow` / `.todoName` / `.todoMeta` / `.todoAction` | +6~8 条 |

**动作语义建议（要产品点头）**：稿每行都有动作（去处理 / 回收 / 解除 / 清理），但健康段目前**没有写权限编排**（`useRecoveryWrite` 的写槽在 `RecoveryPanel` 里）。建议健康段里这些链接**只导航到维护页**（`onOpen('layout')`），与四张摘要卡的「进来只做导航、不执行动作」保持同一口径；真要就地执行，得把 `write-slots` 提到健康段，风险高一档。

## 4. 预期（推算，算法同 band）

| 方案 | 对齐度（假设） | 可收 | `env-health-attention` 落点 |
| --- | ---: | ---: | ---: |
| 只补 band（当前，band 无 CSS） | — | 已实测 +0.17（几乎为零，因为缺 todo 的位移抵消） | **17.21 %** |
| band CSS + todo 都写完 | 0.30（按 band 实测兑现比） | 27.66 × 0.30 = **8.3 pp** | **≈ 8.9 %**（推算，可能进门） |
| 同上，对齐度 0.5 | 0.50 | 13.8 pp | ≈ 3.4 %（过于乐观，不采信） |

**兑现比 0.30 的来源**：band 面积 5.67 pp、实测只收 1.68 pp ⇒ 0.30。这是**当前 CSS 未写**状态下的比值；CSS 写完会提高，但提高多少要实测。

**上界提醒**：27.66 pp 是**面积**，不是可加收益 —— attention 实测总差只有 17.21 % 就说明缺失块与位移、重叠互相抵消。

## 5. 结论

- `.p-todo` 是 env 剩下**唯一没试过的结构项**，数据零成本（同一份 `RecoveryStatus`），只需 1 个纯函数 + 1 个渲染单元 + 一组作用域 CSS。
- 按 band 的实测兑现比推算，补完 band CSS + todo 后 `env-health-attention` 落在 **≈8.9 %**（**推算**，有进门的可能）；单独补 todo 或单独补 band 都不够。
- **顺序建议**：先等工兵把 band 四条 CSS 写完 → 我复测 band 的真实兑现比 → **用那个比值重算 todo 的推算**，再决定 todo 值不值得做（这是用实测收敛推算，不是拍脑袋）。

## PASS / FAIL / NOT VERIFIED

- **PASS**：todo 四行结构与文案逐字取证 · 四行数据全部映射到现成 `RecoveryStatus` 字段（与 band 同源）· 最小实现三处改动点明确 · 推算给出算法与实测锚点（band 兑现比 0.30）· 面积按 body 582 修正为 27.66 pp
- **FAIL**：无
- **NOT VERIFIED**：① 补完后的真实像素（未实现）· ② 兑现比 0.30 是「CSS 未写」状态下的值，band CSS 落地后要用实测替换 · ③ 动作链接「只导航 vs 就地执行」是产品决定，未定

## 13. `.p-todo` 落盘（tsx + 字典 + 纯函数）+ 实测：**结构对了，像素反而变差**

### 13.1 实现（一处提交，未写 CSS）

| 文件 | 改动 |
| --- | --- |
| `src/client/recovery/recovery-view.ts` | 新增 `healthTodoRows(status)` + 三个键联合（名称 / 说明 / 动作）。四行顺序按稿：事故 → 残留锁 → 安全模式 → 中断复制；动作**只出键**，`target` 统一为导航（健康段没有写权限编排，就地执行会把两个写入口并成一处）。「最近 12-08 09:02」用稿的 `MM-DD HH:mm`（**不用** `formatRecoveryTime` 那套 `YYYY/M/D HH:mm:ss`） |
| `src/client/environment/maintenance/HealthCards.tsx` | `todo` state + 同一份 `status()`（第 5 路已在手，不增请求）+ 在 band 与 `.metricGrid` 之间渲染 `role="list"` 四行（名称 / 说明 / spacer / 动作按钮，按钮只 `onOpen('layout')`） |
| `src/client/locales/sessions.ts` | `environment.health.todo.*` **14 键** zh/en 成对 |
| 测试 | +4 例（四行顺序与「最近」取最新时间 / 四个动作键互不相同 / 读不到走 unreadable / 全绿与旧宿主空数组）→ **33 pass / 0 fail** |

**渲染文本与稿逐字一致**（probe 实跑）：
`事故 3 条 / 最近 12-08 09:02 / 去处理` · `残留配置锁 / 持有进程已不存在 / 回收` · `安全模式仍在生效 / 写操作被暂停 / 解除` · `中断复制残留 1 个 / 未完成的档案副本 / 清理`

### 13.2 实测（`.ev-body`，入仓脚本）

| 状态 | attention | 说明 |
| --- | ---: | --- |
| 补 todo 之前 | **12.80 %** | 基线（band + 位移都修好） |
| **补 todo、无 CSS（当前落盘状态）** | **15.48 %** | **+2.68 pp（变差）** |
| 补 todo + 按稿 CSS（近似注入） | **13.97 %** | 仍比 12.80 差 1.17 pp |
| ＋ 再把卡行高压到稿的 149（注入） | **13.47 %** | 最好也就这样，仍差 0.67 pp |

### 13.3 为什么会变差（几何实测，三个数）

| 元素 | 稿 | 实现（无 todo CSS） | 差 |
| --- | --- | --- | ---: |
| `.p-todo` | 161 高 | **92** | **−69**（裸文本：4×19 + 间隙，没有 14/16 内距与 33 行高） |
| `.p-metrics` 顶 | 263 | **195** | −68 |
| 卡行高 | **149**（attention 态） | **169**（`grid-auto-rows:169px` 是 health 态的取值） | +20 |
| 网格底 | 573 | **614** | **溢出 582 的比对框 32 px** |

**链条**：todo 没有 CSS ⇒ 只占 92 px ⇒ 网格上移 ⇒ 网格自身又高 350（169 行 ×2）⇒ **底部溢出 32 px**。所以「对齐」在这屏根本发生不了，反而把 metrics 区顶到稿的 todo 区上，差异更分散。

**⚠️ 一个必须点出的结构性矛盾**：`grid-auto-rows: 169px` 是**health 态**的稿值（卡 169），而 **attention 态的稿卡只有 149** —— 同一条规则在两种状态下不可能同时正确。这不是 CSS 能解的，要用「按态取值」（tsx 传 state 或用 `:has()`/父类）才成立。

### 13.4 两个推算都被否掉（如实记）

| 估法 | 原始推算 | 实测 |
| --- | ---: | ---: |
| 我的「面积上界 × 残差」 | 上界 5.23 pp，落点 **10.3 %** | **变差 1.17~2.68 pp** |
| 工兵的「band 兑现比 0.94」 | 5~9 %（进门） | 同上 |

**结论（明确）**：`.p-todo` **补不上 attention 的差**。原因是这屏的差不在 todo 区，而在 **metrics 区残差 15.48 % = 8.25 pp**（文本内容 + 字体度量），且**卡行高两态冲突**。**attention 在纯像素口径下没有可做的结构项了。**

### 13.5 建议（两条路，要你选）

1. **保留 todo 实现**（我倾向这条）：稿里就有这一块，渲染它是对的；像素从 12.80 涨到 15.48 是「**指标惩罚了正确结构**」——因为对齐后 metrics 区的**内容差**暴露了。这与今晚「条数≠像素」是同一类现象的另一面：**像素也会惩罚正确结构**。
2. **回退 todo**：只留 band。像素回到 12.80，但 attention 缺稿上真实存在的一块，明早给人看时是「少一个区块」。

**无论选哪条**：attention 都进不了 10 % —— 差在 metrics 的内容/字体，不在结构；这一屏该和 `env-health` 一样记「CSS 到头 + 内容差」，不再排人。

### 13.6 交给工兵的四组 CSS（值全部取自稿的 computed）

| 选择器 | 声明 |
| --- | --- |
| `.envPage .todo` | `display:block; padding:14px 16px; border:1px solid color-mix(in srgb, var(--cm-text-1) 12%, transparent); border-radius: var(--cm-r-surface); background: var(--cm-surface-1)` |
| `.envPage .todoRow` | `display:flex; align-items:center; column-gap:8px; padding:4px 0; border-bottom:1px solid color-mix(in srgb, var(--cm-text-1) 12%, transparent); font-size:12.5px; line-height:18.75px` |
| `.envPage .todoRow:last-child` | `border-bottom:0` |
| `.envPage .todoName` | `flex:1 1 auto`（不换行靠父级 `min-width:0`，与稿一致） |
| `.envPage .todoMeta` | `font-size:12px; line-height:18px; color: var(--cm-text-2)` |
| `.envPage .todoAction` | `font-size:12.5px; line-height:18.75px; font-weight:600; color: var(--cm-accent-label)` |

**写完也要复跑**：按 §13.2 的表，预期落在 13.5~14.0（仍高于 12.80）——**写之前先决定要不要保留**（§13.5）。

### 13.7 PASS / FAIL / NOT VERIFIED

- **PASS**：`healthTodoRows` 纯函数 + 4 例单测（33 pass）· 四行文案与稿**逐字一致**（含 `MM-DD HH:mm` 时间格式）· 渲染单元位置（band 与网格之间）· 无新增请求轮次 · 四个观测点的实测（12.80 / 15.48 / 13.97 / 13.47）· 几何拆解定位到「todo 无 CSS 92 vs 161」+「卡行高两态冲突 169 vs 149」+「网格溢出 32 px」· 两个推算被实测否掉并如实记录
- **FAIL**：补 todo 后 attention **变差**（12.80 → 15.48）；两套推算（10.3 % / 5~9 %）均未兑现
- **NOT VERIFIED**：真 CSS 落盘后的最终值（我这轮只做近似注入）· 「保留 vs 回退」是产品决定，未定 · `:has()`/按态取行高是否可行（未试）

## 13.5 裁决（2026-12-10 00:2x，Chief）：**保留 todo，不回退**

三条理由（原样入档）：

1. 稿里有这块，渲染它是**结构正确**；像素从 12.80 涨到 15.48 是「**指标惩罚正确结构**」—— 对齐之后 metrics 区的内容差被暴露出来，那不是 todo 的错。
2. 这与今晚「条数降、像素不动」是同一现象的另一面：**像素也会惩罚正确结构**。两个方向都撞过，才说明这把尺子的边界在哪。
3. 回退能拿回 2.68 pp，但会让 attention 缺稿上真实存在的一块，明天用户拿稿对照会问「为什么没有」。**数字好看不该靠删真实元素换。**

⇒ 结论：**保留实现，并把 §13.6 的 CSS 写完**。停在「无样式的 15.48 %」是最差状态（既没进门、又不像稿）。

## 13.6 交给工兵的四组 CSS（值全部取自稿的 computed；**请落地**）

| 选择器 | 声明 |
| --- | --- |
| `.envPage .todo` | `display:block; padding:14px 16px; border:1px solid color-mix(in srgb, var(--cm-text-1) 12%, transparent); border-radius: var(--cm-r-surface); background: var(--cm-surface-1)` |
| `.envPage .todoRow` | `display:flex; align-items:center; column-gap:8px; padding:4px 0; border-bottom:1px solid color-mix(in srgb, var(--cm-text-1) 12%, transparent); font-size:12.5px; line-height:18.75px` |
| `.envPage .todoRow:last-child` | `border-bottom:0` |
| `.envPage .todoName` | `flex:1 1 auto` |
| `.envPage .todoMeta` | `font-size:12px; line-height:18px; color: var(--cm-text-2)` |
| `.envPage .todoAction` | `font-size:12.5px; line-height:18.75px; font-weight:600; color: var(--cm-accent-label)` |

依据：卡 `padding 14/16`、`r16`、`1px` 描边、四行各 `33` 高（`padding 4/0` + 行高 `18.75`，末行无下边线）。

## 13.8 单列结论：`grid-auto-rows: 169px` 是**按 health 态定的固定值**，attention 态会打架

| 态 | 稿的卡高 | `.envPage .metricGrid` 现取值 | 结果 |
| --- | ---: | --- | --- |
| `env-health` | **169** | `grid-auto-rows: 169px` | ✅ 正确 |
| `env-health-attention` | **149** | 同上（169） | ❌ 卡高多 20，网格 350 vs 稿 310 |

**明天若要修，正确做法是按态取值**（`:has()` 或按父级 `data-tone` 分支），**不是**把 169 直接改成 149 —— 那会立刻破坏 `env-health`（它现在 7.19 % 正是靠 169 对齐的）。

## 13.9 本轮复测（工兵清 `metricCard` 的 `margin-bottom` 之后）

| 项 | 修前 | 修后 | 说明 |
| --- | ---: | ---: | --- |
| `metricCard` 卡盒 | 265×**159** | **265×169** ✅ | 与稿逐像素相同（间距不再双写 + 行高不再被压） |
| `env-health` `.ev-body` | 7.94 % | **7.19 %** | **白赚 0.75 pp**（这一条修了两件事） |
| `env-health-attention` `.ev-body` | 15.48 % | **15.44 %** | todo 仍无 CSS，等 §13.6 落地后再定 |

> 14 屏口径提醒不变：env 只认 `.ev-body`；整槽位含稿的 44 px 页签条（实现没有），不可混引。

## 13.10 当前状态与最终预期

| 屏 | 现在 | 写完 §13.6 后（推算） | 结论 |
| --- | ---: | ---: | --- |
| `env-health` | **7.19 %** ✅ | — | 已进门（env 第 2 屏，全项目第 6 屏） |
| `env-health-attention` | 15.44 %（todo 无 CSS） | **13.5~14.0 %** | 写完 CSS 定最终数；若在 13.5 附近即记「**结构已正确、内容差主导**」，**不再排人** |

## 13.5 裁决（2026-12-10 00:2x，Chief）：**保留 todo，不回退**

三条理由（原样入档）：

1. 稿里有这块，渲染它是**结构正确**；像素从 12.80 涨到 15.48 是「**指标惩罚正确结构**」—— 对齐之后 metrics 区的内容差被暴露出来，那不是 todo 的错。
2. 这与今晚「条数降、像素不动」是同一现象的另一面：**像素也会惩罚正确结构**。两个方向都撞过，才说明这把尺子的边界在哪。
3. 回退能拿回 2.68 pp，但会让 attention 缺稿上真实存在的一块，明天用户拿稿对照会问「为什么没有」。**数字好看不该靠删真实元素换。**

⇒ 结论：**保留实现，并把 §13.6 的 CSS 写完**。停在「无样式的 15.48 %」是最差状态（既没进门、又不像稿）。

## 13.6 交给工兵的四组 CSS（值全部取自稿的 computed；**请落地**）

| 选择器 | 声明 |
| --- | --- |
| `.envPage .todo` | `display:block; padding:14px 16px; border:1px solid color-mix(in srgb, var(--cm-text-1) 12%, transparent); border-radius: var(--cm-r-surface); background: var(--cm-surface-1)` |
| `.envPage .todoRow` | `display:flex; align-items:center; column-gap:8px; padding:4px 0; border-bottom:1px solid color-mix(in srgb, var(--cm-text-1) 12%, transparent); font-size:12.5px; line-height:18.75px` |
| `.envPage .todoRow:last-child` | `border-bottom:0` |
| `.envPage .todoName` | `flex:1 1 auto` |
| `.envPage .todoMeta` | `font-size:12px; line-height:18px; color: var(--cm-text-2)` |
| `.envPage .todoAction` | `font-size:12.5px; line-height:18.75px; font-weight:600; color: var(--cm-accent-label)` |

依据：卡 `padding 14/16`、`r16`、`1px` 描边、四行各 `33` 高（`padding 4/0` + 行高 `18.75`，末行无下边线）。

## 13.8 单列结论：`grid-auto-rows: 169px` 是**按 health 态定的固定值**，attention 态会打架

| 态 | 稿的卡高 | `.envPage .metricGrid` 现取值 | 结果 |
| --- | ---: | --- | --- |
| `env-health` | **169** | `grid-auto-rows: 169px` | ✅ 正确 |
| `env-health-attention` | **149** | 同上（169） | ❌ 卡高多 20，网格 350 vs 稿 310 |

**明天若要修，正确做法是按态取值**（`:has()` 或按父级 `data-tone` 分支），**不是**把 169 直接改成 149 —— 那会立刻破坏 `env-health`（它现在 7.19 % 正是靠 169 对齐的）。

## 13.9 本轮复测（工兵清 `metricCard` 的 `margin-bottom` 之后）

| 项 | 修前 | 修后 | 说明 |
| --- | ---: | ---: | --- |
| `metricCard` 卡盒 | 265×**159** | **265×169** ✅ | 与稿逐像素相同（间距不再双写 + 行高不再被压） |
| `env-health` `.ev-body` | 7.94 % | **7.19 %** | **白赚 0.75 pp**（这一条修了两件事） |
| `env-health-attention` `.ev-body` | 15.48 % | **15.44 %** | todo 仍无 CSS，等 §13.6 落地后再定 |

> 14 屏口径提醒不变：env 只认 `.ev-body`；整槽位含稿的 44 px 页签条（实现没有），不可混引。

## 13.10 当前状态与最终预期

| 屏 | 现在 | 写完 §13.6 后（推算） | 结论 |
| --- | ---: | ---: | --- |
| `env-health` | **7.19 %** ✅ | — | 已进门（env 第 2 屏，全项目第 6 屏） |
| `env-health-attention` | 15.44 %（todo 无 CSS） | **13.5~14.0 %** | 写完 CSS 定最终数；若在 13.5 附近即记「**结构已正确、内容差主导**」，**不再排人** |

## 13.11 CSS 落盘 + 最终数（2026-12-10 00:3x）

### 13.11.1 红测试的根因就是缺这组 CSS（已清）

`node --test "src/client/**/*.test.ts"` 失败项：
```
✖ ref-01 TSX 引用的每个 css.<name> 都必须在 module.css 里存在
```
原因：`HealthCards.tsx` 引用了 `css.todo` / `css.todoRow` / `css.todoName` / `css.todoMeta` / `css.todoAction`，而 `module.css` 里**还没有这五个类**（本轮之前是「只写 tsx 不写 CSS」的中间态）。
**写完 §13.6 那组 CSS 后自动转绿**：`1198 tests / 1198 pass / 0 fail`，`check:css` **46 pass / 0 fail**，`typecheck` **0**、`build` **0**。

### 13.11.2 实测（`.ev-body`）

| 屏 | 上轮（todo 无 CSS） | **CSS 落盘后** | 结论 |
| --- | ---: | ---: | --- |
| `env-health` | 7.19 % | **7.19 %** | 未变 ✅（todo 只在有事态渲染，条件写对） |
| `env-health-attention` | 15.44 % | **14.89 %** | −0.55 pp |
| `env-health-attention`（整槽位，仅参考） | — | 26.17 % | 含稿 44 px 页签条，不可混引 |

**推算落点 13.5~14.0 ⇒ 实测 14.89，高 0.9~1.4 pp**：又把一次推算按下来了（第三次）。

### 13.11.3 几何与区域残差（final）

| 元素 | 稿 | 实现 | 差 |
| --- | --- | --- | ---: |
| band | y=40 / 38 高 | y=40 / **39** | +1 |
| `.p-todo` | y=90 / **161** | y=91 / **164** | +3 |
| `.p-metrics` | y=263 / **310** | y=267 / **350** | **+40** |
| 卡行高 | **149** | **169** | +20 |

| 区域 | 面积 | 残差 | 折算进 body |
| --- | ---: | ---: | ---: |
| band（38 px） | 6.53 pp | 30.91 % | 2.02 pp |
| `.p-todo`（161 px） | 27.66 pp | **18.64 %**（已画出来，仍差） | **5.16 pp** |
| metrics（310 px） | 53.26 pp | **15.49 %** | **8.25 pp** |

**关键实验**：把行高压到稿的 **149** → **14.91 %**（基本不变）。⇒ 卡高不是杠杆，**metrics 区的 15.49 % 是内容/字体**（与 `env-health`、`env-rollback` 同型）。

### 13.11.4 写死结论

> **`env-health-attention` 最终 = 14.89 %（`.ev-body`）。结构已正确（band + 待办块 + 四卡齐全），剩余差由 metrics 区 8.25 pp（文本/字体）+ band 2.02 pp + todo 自身 5.16 pp 构成。不再排人。**

- 该屏与 `env-health`（7.19 %）的差异**不是结构**：`env-health` 没有待办块、band 是 ok 态短文案，metrics 区残差同量级但面积小。
- **`grid-auto-rows:169px` 两态冲突仍是将来项**：health 稿 169 / attention 稿 149，本次实测证明「直接改 149 不降像素」，所以将来真要修也**按态取值**（`:has()` / `data-tone` 分支），不许改固定值。

### 13.11.5 PASS / FAIL / NOT VERIFIED

- **PASS**：红测试根因定位并转绿（`ref-01` ← 缺 5 个 `css.todo*`；`1198/1198`、`check:css 46/46`、typecheck 0、build 0）· CSS 六组落盘（全部 `.envPage` 作用域、基类未动）· 两屏复测（health 7.19 未变 / attention 14.89）· 区域残差三块 + 149 行高实验 · 最终结论写死「不再排人」
- **FAIL**：attention **14.89 %** 未进 10 %；推算 13.5~14.0 未兑现（高 0.9~1.4 pp）
- **NOT VERIFIED**：todo 自身 18.64 % 残差的进一步拆分（行高 164 vs 161 的 3 px 是否主要来源，未逐行量）
