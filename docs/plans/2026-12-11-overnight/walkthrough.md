# 夜间自主工作报告（2026-12-11 00:44–01:0x）

> 授权：用户睡前明确「只做不需要我决策的事情，明早给清单」。
> 判定（`AGENTS.md` §4）：**BATCH** —— 5 条互不牵连、无未定口径的项；不做 LARGE 项（账本 / 契约族 / F-1 都要契约或裁决）。
> 回滚：每批一个 commit，`git revert <sha>`；改动前快照 `refs/agent-checkpoints/20261211-004435-F-2-SY-08`（整树回退用 `node ~/.dsh/scripts/git-checkpoint.mjs restore <ref> --apply`）。

## 1 做完的（3 批 commit）

| # | 事项 | commit | 用户能感知到什么 |
| --- | --- | --- | --- |
| 1 | **F-2 未推提交清单** | `5d761deb` | 工作副本卡现在逐条列出「重新克隆会丢掉的那几个提交」（sha + 标题，最多 5 条）；超过 5 条写「另有 N 个未列出」；读不出写「提交清单读不出」。此前只有一句「本版不显示」 |
| 2 | **视图零内联样式 + 确定态进度条** | `f598596c` | 视觉不变；守卫 `view-04` 从「必须 1 处 style」收紧到「必须 0 处」，宽度唯一落点收进新原语 `ProgressFill` |
| 3 | **同步页文档订正** | `f48c865d` | 三份文档不再说谎：接线台账补 2026-12-11 复核表；`sync-2.0` 计划 §17 记录「executor 已落地」「五源只剩 conflict/undo」；`sync-plan` §18 补记本轮 |

### 1.1 F-2 的口径（为什么这样算对）

- **同源**：清单与 `ahead` 用同一组 `HEAD --not --remotes` ⇒ 清单长度 ≤ ahead 永远成立，不会出现「说有 2 个、列出 3 个」。
- **三态如实**：`ahead === 0` → `[]`（确知为空，**零子进程**）；`ahead > 0` 但 `git log` 失败 → `null`（读不出 ≠ 没有）；非 `detail` 自检 → `null`（未查询）。
- **只读端点不起进程**这条规矩没被破坏：清单只在 `detail` 自检里算，缓存仍是 `inspectFactsCache` 的 10 s TTL，且只有同步页要 `detail`。

## 2 验证（真实退出码）

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | **exit 0**（两批代码改完后各跑一次） |
| `node --test src/sync/git/git-transport.test.ts` | **exit 0**，83 pass / 0 fail（新增 3 条 F-2 用例） |
| `node --test src/client/sync/sync-sy01-sy06-sy07-sy09.test.ts src/client/sync/sync-locales.test.ts src/ui/sync-settings-view.test.ts` | **exit 0**，60 pass / 0 fail |
| `node --test src/client/sync/v2/sync-v2-views.test.ts` | **exit 0**，7 pass（`view-04` 已按新口径改） |
| 引用 `ProgressBar` 的 6 个测试文件 | **exit 0**，全绿（含 `run-store` 58、`progress-view` 10） |
| `npm run arch:check` | **exit 0**，807 modules / 4878 deps，0 违规 |

**PASS**：F-2 三条判据、`view-04` 收紧、文档订正事实性。
**FAIL**：无。
**NOT VERIFIED**：**真机视觉**（本机无插件渲染路径，`WorkDirCard` 的清单行只在宿主实机能看；证明到什么程度：源码级 + 纯函数级 + 宿主侧单测全绿，未截图）。

## 3 跳过项（`AGENTS.md` §0：跳过必须报）

| 跳过 | 原因 | 代价 |
| --- | --- | --- |
| `CHANGELOG.md` 未加条目 | 该文件在工作区有他人在飞改动（`M`），单独提交它会把别人的行一起带进来 | 本轮两项用户可感知改动暂未进 `Unreleased`；建议明早由你落（条目文本见 §5） |
| 全量 `npm test` | 工作区 25 条他人未提交改动，红不可归因（收尾轮纪律同此） | 只跑了受影响的 9 个测试文件 |

## 4 明早需要你拍的（我没动，因为产出形状不唯一）

1. **SY-08 ②③「换通道」按钮去点哪里？** 三种产出都不同：切活跃通道 / 打开该通道配置 / 打开「添加通道」。选一个我就接（约 30 分钟）。
2. **SY-01 卡内要不要摘要两条差异？** 与「先看差异」弹窗重复表达，加不加是产品口径。
3. **undo 账本要不要开一整轮？** 对象库 + `ledger/<txId>.jsonl` + `.done`，口径已写死在 `sync-2.0` §16.4（先写字节→append→done；缺 `.done` 整 tx 不返回）；一晚能落库设计 + 半个实现，但不该在你睡着时改同步写路径。
4. **两个旧文案键怎么处理？** `workdir.noCommitList` / `noCommitListWhy` 现在是孤儿（渲染已撤），删除要动 `engine-locale.test.ts` 的冻结指纹。

## 5 建议的 CHANGELOG 条目（你落或让我落）

- 同步页「工作副本」卡现在会列出**还没上传的提交**（sha + 标题，最多 5 条），并说明「重新克隆工作副本会丢掉这些」；超过 5 条会写明还有几个没列出，清单读不出时也会直说，不再只有一句「本版不显示」。
