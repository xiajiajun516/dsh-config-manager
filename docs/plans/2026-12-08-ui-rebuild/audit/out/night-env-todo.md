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
