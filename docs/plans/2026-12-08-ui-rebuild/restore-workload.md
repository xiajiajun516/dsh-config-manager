# library-page 6 屏工作量分解（2026-12-09 · 只算不改）

> 目的：回答「43 屏还要多久」的前置问题 —— 这 6 屏里有多少是**填表**（改 CSS 值）、
> 多少是**重写视图**（补结构）、多少是**改文案**。
> 结论先说：结构差只占 1.7%，且 5 个弹窗屏的结构**已经存在**（我上一批的「结构未实现」判错了，见 §7）。

## 0 数字从哪来（可复现）

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs
foreach ($s in 'library','restore','consult','inspect','delete','pull') {
  node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space library-page --screen $s `
    --md docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-$s.md `
    --json docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-$s.json
}
```

三分法口径：

| 类 | 判定 | 工具字段 |
| --- | --- | --- |
| **样式差** | 元素都在、层次一致，只是 CSS 值不同 | `改` 行折叠后的声明数 |
| **结构差** | 稿有而实现没有的元素/块，或元素数不一致 | `缺 / 多`（另用 DOM outline 复核块级） |
| **文案差** | 元素与样式一致，只有文字/相对时间不同 | `文案`（只比叶子元素、忽略空白） |

## 1 分解表（6 屏 · 默认状态）

| 屏 | 「改」行 | 样式差（折叠声明） | 结构差（缺/多） | 文案差 | 稿声明状态 | 已覆盖 |
| --- | --- | --- | --- | --- | --- | --- |
| library | 0 | 0 | 0 / 0 | 0 | 8 | 1（default） |
| restore | 305 | 115 | 5 / 1 | 12 | 3 | 1（plan） |
| consult | 276 | 121 | 0 / 1 | 13 | 2 | 1（report） |
| inspect | 468 | 170 | 0 / 10 | 18 | 2 | 1（result） |
| delete | 64 | 64 | 2 / 0 | 1 | 2 | 1（file） |
| pull | 78 | 78 | 0 / 1 | 2 | 3 | 1（pull） |
| **合计** | **1191** | **548** | **20** | **46** | **20 种状态** | **6 / 20** |

- **结构差 20 / 1191 = 1.7%**，远低于「5 屏都超过 50%」的预判线。
- 样式差 548 条唯一声明（去重后 442 条，见 §3），是工作量大头。
- 文案差 46 条里，绝大多数是相对时间口径（稿写死「上周 / 3 天前」，实现按冻结时刻算）。

## 2 结构差明细（这才是「要不要重写」的答案）

| 屏 | 结构差 | 判定 |
| --- | --- | --- |
| delete | 缺 2 行：稿有「等宽文件名」一段 + 「只删 exports 里这一份」第二段说明；实现只有一句 `confirmMessage` | **真缺元素**（改一处组件即可，不是重写） |
| restore | `.lb-stat` 13 vs 5、`.lb-group-name` 5 vs 4、`.lb-prow-stat` 7 vs 5 | 计数差：**数据行数不同**（稿 12 条还原 vs 实现 15 条），非结构 |
| consult | 多 1（`.lb-stat` 9 vs 13 的同一徽章重复计入） | 徽章数量：稿 9 枚、实现 13 枚（多出「硬阻断/需处理」两枚），**语义更细，不是缺陷** |
| inspect | 多 10（徽章 8 vs 18、组名 3 vs 7） | 实现把「分区徽章」与「摘要徽章」都算进 `inspectBadge`，计数翻倍；分组 3 vs 3 齐 | 
| pull | 多 1（转圈元素 1 vs 5：Spinner 内部有 4 个 SVG 部件） | 选择器粒度问题，非结构 |

**结论：5 个弹窗屏的结构都在。** 还原 `restore` 的 DOM outline（`audit/out` 里可复跑）：

```
稿 : .lb-stats → .lb-group ×5（.lb-group-head + .lb-prow*）
实现: .restorePlan → .statRow + .restorePlanCard ×4（.restorePlanGroupHead + .collapse > .restorePlanList > .restorePlanRow）
```

分组卡、组头、行、行内 +/- 全有对应物，只是**类名与嵌套层级**不同。

## 3 样式差 548 条不是 548 次修改：根因只有 4 类

442 条唯一声明按「出现屏数」聚合：

| 命中屏数 | 条数 | 说明 |
| --- | --- | --- |
| 5 屏 | 14 | 弹窗壳（边框 0 vs 1px、阴影、overflow）|
| 4 屏 | 15 | 弹窗正文排版（字号 14 vs 12.5、行距、色）与底栏 |
| 3 / 2 屏 | 3 | — |
| 1 屏 | 410 | 每屏独有块（计划统计、维度卡、分组、进度条…） |

**根因 4 类**（改这四处，548 条里大部分一起消）：

1. **徽章只有 1 档，稿有 3 档**：
   - 稿 `.lb-badge` 12px/18、pad 0 6、r5 ← 实现 `.badge` **只对得上这一档**
   - 稿 `.lb-stat` 12px/17、pad 1 7、r6、tabular-nums（restore / consult / inspect 三个屏都在用）
   - 稿 `.lb-dim-score` 12.5px、pad 0 6、r4、tabular-nums（consult 用）
   → 仅 `.lb-stat` 一类就贡献 restore 46 + consult 27 + inspect 37 行。
2. **弹窗壳整套值不同**（14 条 × 5 屏）：稿 `border: 1px --dsh-line`、`radius-lg`、`0 24px 64px .28`；
   实现 `border: 0`、`0 0 0 .5px` 多层阴影。
3. **弹窗正文排版**（8 条 × 5 屏）：稿 14px/`--dsh-fg`、gap 12；实现 12.5px/`text-2`、无 gap。
4. **按钮原语**（弹窗底栏 12 条 × 4 屏）：稿 `.sy-btn` 32 高、pad 0 14、r 12、13px/1；
   实现 28 高、pad 0 10、r 8、12px/1.25。

## 4 每屏真实工作量（按根因去重后）

| 屏 | 独有块 | 估计改动面 |
| --- | --- | --- |
| restore | 计划统计徽章 / 分组卡 / 组头 / 行内 +/- / 路径 | 1 个视图（`RestorePlanView`）内的 5 个类 |
| consult | 维度卡 / 维度名 / 维度分 / 触发项 / 建议横幅 | `ConsultCard` 内 5 个类 |
| inspect | 分组卡 / 组头 / 明细行 / 行前点 / 分区徽章 | `BackupInspectView` 内 5 个类 |
| delete | 正文两段（结构缺） | `ConfirmDialog` 加 1 个可选槽位 |
| pull | 进度轨 / 进度条 / 转圈 / 文件名 | `pull` 那一段 4 个类 |

## 5 状态乘数（别漏）

| 屏 | 稿声明状态 | 已覆盖 |
| --- | --- | --- |
| library | default / filtered / nomatch / empty / loading / sourcefail / expanded / menu | 1 / 8 |
| restore | plan / diff / report | 1 / 3 |
| consult | report / loading | 1 / 2 |
| inspect | result / encrypted | 1 / 2 |
| delete | file / remote | 1 / 2 |
| pull | pull / download / failed | 1 / 3 |

合计 **20 种状态**，现有夹具覆盖 6 种（每屏默认那一种）。状态屏要各自造夹具，**这是本空间最大的未计量部分**。

## 6 建议顺序

1. 先改 2 个共享原语：`Modal` 壳 + `Badge` 三档尺寸（一次覆盖 5 屏的 29 条跨屏声明，并让后续屏不用再各自 hack）。
2. 再按屏补独有块（每屏 5 个类左右，`style-diff` 逐轮收敛）。
3. `delete` 的结构缺（两段正文）单独做，它需要 `ConfirmDialog` 加一个 description 槽位。
4. 状态屏最后做，每屏 1–2 种状态，按 `compare_design` 验收。

## 7 修正：上一批「restore 结构未实现」是误判

上一批我只看了 `compare_design` 的 34% 与两处红框就下结论。实际 DOM outline：

- 稿：`.lb-stats` + `.lb-group`(组头 + 行)
- 实现：`.restorePlan` → `.statRow` + `.restorePlanCard`(组头 + 列表 + 行)

**分组卡存在**。34% 的来源是：① 弹窗宽度 514 vs 520（`.dialogWide` 的 96% 上限压过了 `.dialogLibrary` 的 520）；
② 数据行数不同（稿 12 条还原 / 实现 15 条）；③ 壳与正文的排版值（见 §3 第 2、3 条）。

这条误判会直接影响工期判断（「重写 5 个视图」vs「改 2 个原语 + 5 个类」），在此更正。
