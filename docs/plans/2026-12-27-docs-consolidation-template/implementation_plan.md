# 方案 A：文档激进瘦身与单一精简模板（implementation plan）

**Goal:** 按用户选定的方案 A，彻底移除工作树中的已归档/历史冗余文档，并建立统一的 `docs/_template/doc.md` 模板与格式规范，让活文档全部对齐同一结构。

**依据：** 用户指令（2026-12-27 选定方案 A）；`docs/contributing/doc-maintenance.md`；`docs/plans/README.md`。

## 0 已核实事实

- `docs/` 下共 426 份 `.md`：`docs/plans/` 313（含 `archive/` 65 个已完结计划约 195 份）、`docs/archive/` 26、`docs/evidence/` 28（其中 14 份在 `src/tests/AGENTS/architecture/contributing/known-issues` 中零引用）。
- 活文档/测试中引用 `docs/archive/` 或 `docs/plans/archive/` 的条目共 43 处（含 `docs/index.md`、`DEVELOPERS.md`、`tests/i18n-*.test.ts` 等），`scripts/doc-index-coverage.mjs` 等 5 个脚本含 `docs/archive` 分区逻辑。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新建 `docs/_template/doc.md` 作为统一活文档模板（顶部元信息行 + 标准 4 节：`边界与职责` / `核心机制与规则` / `取舍与已知限制` / `验证锚点`） | 「代码即真相」最大化，结构简单可直接套用，不强行保留冗余章节 |
| 2 | 移除 `docs/plans/archive/` 下全部 65 个已完结计划（保留 `archive/README.md` 说明从 git 历史回溯）及整目录 `docs/archive/`（26 份） | 彻底削减工作树文件数，历史可通过 git 历史取回 |
| 3 | 删除 `docs/evidence/` 中 14 份零引用的历史 UI/同步审计文件 | 已被代码/CSS 守卫吸收且无任何测试或规则引用 |
| 4 | 清理活文档与测试中对已删归档路径的引用，并同步更新 `doc-index-coverage`、`check-doc-paths`、`check-doc-links`、`check-doc-versions`、`docs/index.md`（8 分区 → 7 分区） | 保持 `npm run check:all` 0 违规 |
| 5 | 为保留的活文档（`docs/architecture/`、`docs/ui/`、`docs/known-issues/`、`docs/evidence/`）统一补齐标准元信息头与 4 节骨架，同时不丢失既有技术判据与 `check-prose` 兼容性 | 满足“所有 docs 文档统一格式和模板”且不破坏规则守卫 |

## 2 改动面

- `docs/_template/doc.md`（新建）：统一活文档模板
- `docs/contributing/doc-maintenance.md`、`docs/index.md`：更新模板规范、移除 `docs/archive/` 分区说明
- `docs/plans/archive/2026-*`（删除）、`docs/archive/`（删除）、`docs/evidence/` 14 份零引用文件（删除）
- `scripts/doc-index-coverage.mjs`、`scripts/check-doc-paths.mjs`、`scripts/check-doc-links.mjs`、`scripts/check-doc-versions.mjs`、`tests/doc-index-coverage.test.ts`、`tests/i18n-*.test.ts`
- `docs/architecture/*.md`、`docs/ui/*.md`、`docs/known-issues/*.md`、`docs/evidence/*.md`（统一模板头与四段结构）
- 文档面：`docs/_template/doc.md`、`docs/index.md`、`docs/contributing/doc-maintenance.md`、`docs/architecture/core.md`、`docs/evidence/README.md`

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `docs/_template/doc.md` 存在且被 `docs/contributing/doc-maintenance.md` 引用 |
| AC2 | `docs/archive/` 目录已移除；`docs/plans/archive/` 不含子计划目录；14 份零引用 `docs/evidence/` 文件已移除 |
| AC3 | 保留的活文档（`architecture/`、`ui/`、`known-issues/`、`evidence/` 非 README）均具备统一顶部元信息行（`> 定位：`） |
| AC4 | `npm run check:all` 0 违规；`npm run typecheck:tests` 通过；受影响的测试全部通过 |

## 4 边界 / 风险

- `check-prose-duplication.mjs` 硬编码扫描 `docs/architecture/*-rules.md`，改写格式时不得删除 `AGENTS.md` 指针或触发复述规则。
- `doc-index-coverage.mjs` 被 `tests/doc-index-coverage.test.ts` 单测引用，移除 `docs/archive` 分区时须同步更新对应测试用例。

## 5 非目标

- 不修改任何 `src/**` 业务代码；不删除仍有测试/规则引用的 13 份 `docs/evidence/` 文件。
