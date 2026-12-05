# P0 整改 · 阶段台账

> 一页看全：裁定、阶段状态、挂起决策、阻塞项、提交链。**群消息不算台账，这里才算。**
> 每次阶段状态变化必须回写本文件；本文件不替代阶段报告（任务书 §10）。

## 1. 裁定（用户已定，不再讨论）

| 项 | 裁定 | 日期 |
|---|---|---|
| 审查 §15.2 与 §12 的门槛矛盾（审查 C6） | **走方案乙**：按 §12 分阶段前置，不要求 7 条全清才开 1a | 2026-12-05 |
| 1a 前置 | RV-04（顺带补表+补测试）+ RV-09（拆 1a/1b）+ RV-12（数字对账）；**Q14 挂待裁决、1a 不裁决** | 同上 |
| RV-01 / RV-02 | Phase 2 开工前 | 同上 |
| RV-03 / RV-05 / RV-06 | 1b 开工前 | 同上 |
| RV-07 | Phase 3 开工前 | 同上 |

## 2. 阶段状态

| 阶段 | 状态 | 前置 | 出口条件 | 提交 |
|---|---|---|---|---|
| Phase 0 基线复核 | **完成** | — | 任务书 §3 八项全覆盖 | `c74ba0aa` / `0ae2f80f` |
| **1a 抽离（零行为）** | **冻结**（2026-12-05 01:35 命中任务书 §11 第 1 条，见 §7） | RV-04/09/12（文档侧）+ Q14 挂起 + **基线必须干净** | 逐字等价 0 差异 + B-1..B-4 全绿 + 未接入三道判据 | 待生成 |
| Phase 2 终态+闭环 | 未开始 | RV-01 闭环设计（Q12）+ RV-02 终态表（Q13） | 部分失败→`NEEDS_ATTENTION`；有「解决后释放」路径与测试 | — |
| 1b 接入 | 未开始 | Q14、Q15、RV-03、RV-05、RV-06、门面桩（A5） | 4 用例红→绿；「判定后换 symlink」写入失败 | — |
| Phase 3 收集一致 | 未开始 | RV-07（Q17） | self=5 项 + 漂移守卫绿 + GUI/CLI 敏感名一致 | — |
| Phase 4 并发 | 未开始 | Q1/Q2 回填（B2）、Q16（RV-08） | 并发用例全绿；超时后无并发写 | — |
| Phase 5 全量回归 | 未开始 | 1a–4 全部合入 | `typecheck` / `check:all` / `depcruise` / 平台用例 | — |

## 3. 挂起决策（未答不许开工对应阶段）

| Q | 内容 | 卡住 |
|---|---|---|
| Q12 | `NEEDS_ATTENTION` 解决后其 pin 住的快照是否立即释放 / 时效豁免 / 永久保留 | Phase 2 |
| Q13 | `RECOVERED` 是否豁免快照保护 | Phase 2 |
| Q14 | `ENOTDIR` 收紧为拒绝，还是维持现状放行 | 1b（**1a 不裁决，只钉现状**） |
| Q15 | 导入越界是计划期整包阻断，还是写入时逐项失败 | 1b |
| Q16 | 导出超时后不释放锁等后台落定，还是标僵尸由后台释放 | Phase 4 |
| Q17 | GUI `pluginFiles` 是否接入与 CLI 同源的敏感名黑名单 | Phase 3 |

## 4. 阻塞项台账（含跨阶段待回填）

| # | 项 | 状态 | 解除动作 |
|---|---|---|---|
| B1 | 审查 §15.2 与 §12 门槛矛盾（C6） | **已解除**（用户定方案乙） | — |
| **B2** | **计划 §3.3 头两行与 §14 的 Q1/Q2 已被任务书 §1 关闭**（Q1 不加锁外只读旁路；Q2 不给 `--force`/`--allow-running`），计划文本仍列为待定 | **未解除** | Phase 4 开工前回填计划 §3.3/§14，标注「已由任务书 §1 裁定」。**不得在群里搁置。** |
| B3 | 门面桩是否具备 `lstat`/`realpath`（审查 A5） | 未解除 | 1b 开工前读透 `src/adapters/test-helpers.ts`，给「有意拒绝 / 补能力」的裁决 |
| B4 | 5 个产品问题未答（Q12/13/14/15/17） | 部分挂起 | 见 §3 |
| B5 | 13 个 P0 文件 drift 现为 0，但整改期为活仓库 | 持续 | **每次开工前重跑**：`git log --oneline 5f56393a..HEAD -- <13 文件>`，非 0 即命中任务书 §11 第 2 条 |

## 5. 提交链（只本地，绝不 push）

| SHA | 内容 | 回滚 |
|---|---|---|
| `e188d24a` | 基线（审查落盘） | — |
| `c74ba0aa` | Phase 0 基线复核 + 1a 派工方案 | `git revert c74ba0aa` |
| `0ae2f80f` | 回填任务书原文口径（七项对齐 + 核-8 + brief 原文） | `git revert 0ae2f80f` |

## 6. 本阶段（1a）验收清单

- [ ] `src/utils/target-safety.ts` 四符号原样搬入，只导出 `createTargetSafetyChecker`
- [ ] `src/core/restore.ts` 仅「删 `:314-380` + 加 import」，其他行零变化
- [ ] V1 逐字等价：归一化后 0 差异行
- [ ] V2 `restore-target-symlink.test.ts` B-1/B-2/B-3/B-3b/B-4 全绿；`restore.test.ts` 全绿
- [ ] V3 `target-safety.test.ts` 覆盖 5 个返回码 + home 不存在投影 + `ENOTDIR` 现状
- [ ] V4 未接入：`git grep target-safety` 在 adapters/routes/cli/phase3-host = 0；`createTargetSafetyChecker` 全仓恰 3 行
- [ ] V5 `npm run typecheck` 0 错
- [ ] V7 `npm run check:all` 0 违规
- [ ] 报告按任务书 §10 五段，含**存在性红**口径（不写「已验证测试能捕获缺陷」）

## 7. 事件记录

### E1 · 2026-12-05 01:35 · 1a 冻结（任务书 §11 第 1 条）

**触发**：`围栏抽离` 开工前自检报「工作区 4 条」，请求裁决是否按 pin 哈希开工。队长独立复核为 **7 条**，约一分钟后 **9 条**，且在持续增长：

```
 M src/routes/index.ts                  M src/routes/sync-v2.ts
 M src/routes/kit.ts                    M src/routes/sync-v2-wiring.test.ts
 M src/sync/v2/engine/assemble.ts       M tests/route/route-fence.test.ts
 M tests/route/route-parity.test.ts     ?? src/sync/v2/engine/host-run.ts
 ?? src/sync/v2/engine/host-run.test.ts
```

**判定**：命中 §11 第 1 条（发现未提交的他人工作）与第 6 条（无法证明不覆盖他人工作）。1a 冻结，A 未写任何文件。

**两条硬理由**：① 条目在分钟级增长 ⇒ 对方在实时写入，「收工复验同一哈希」这条判据不成立；② V1 等价判据原锚 `git show HEAD:`，HEAD 被对方提交推动即失效。

**教训（写进下次派单规则）**：按目录筛（`src/sync/v2/`）会漏外围文件。工作区清单只认 `git status --porcelain` 全量输出，不认按目录过滤的结果。

**对后续阶段的影响**：这批在飞工作已伸到 `src/routes/*` 与 `tests/route/*`，而 Phase 4 的落点（`routes/export-gate.ts`、`src/index.ts`）与 `routes/kit.ts` 同族。**Phase 4 开工前必须重新对齐落点与行号，不得沿用今日判断。**

**解除条件**（待用户选）：甲 等对方提交；乙 批准「固定 SHA 基线」例外（V1 锚 `0ae2f80f`）；丙 从 `0ae2f80f` 建独立 worktree（需授权，任务书 §2.1 禁擅自切分支）。
