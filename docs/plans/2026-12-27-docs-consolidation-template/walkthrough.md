# Walkthrough — 方案 A：文档激进瘦身与单一精简模板

> 状态：done

## 1 改动

1. **新建统一模板与更新维护规范（T1）**：新增 `docs/_template/doc.md`（顶部元信息行 `> 定位：… ｜ 真源：… ｜ 最后核对：…` + 四段标准结构），并更新 `docs/contributing/doc-maintenance.md`。
2. **移除归档与冗余证据（T2 & T3）**：
   - `git rm` 移除 `docs/archive/`（26 份）、`docs/plans/archive/2026-*`（65 个已完结计划）及 `docs/evidence/` 中 14 份零引用历史文件；
   - 更新 `scripts/doc-index-coverage.mjs`、`scripts/check-doc-paths.mjs`、`docs/index.md`（8 分区 → 7 分区）及活文档中对已删文件的引用，并更新 `docs/evidence/README.md` 与 `docs/plans/archive/README.md`。
3. **统一活文档元信息头（T4）**：为保留的 58 份活分区文档统一对齐顶部元信息行（`> 定位：… ｜ 真源：… ｜ 最后核对：2026-12-27`）。
4. **同步上下文盘点清单（T5）**：重跑 `node scripts/audit-agent-context.mjs`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 文档总量统计 | `Get-ChildItem docs -Recurse -Filter *.md` | 从 426 份大幅削减（`docs/archive/` 0、`docs/plans/archive/` 仅留 `README.md`、`docs/evidence/` 14 份） |
| 索引与路径 | `node scripts/check-doc-paths.mjs` | scanned=58 refs=2515 missing=0；partitions=7/7 unlisted=0 |
| 文档测试 | `node --test tests/doc-index-coverage.test.ts tests/check-plans.test.ts tests/prose-duplication.test.ts` | 全通过 |
| 全量门禁 | `npm run check:all` | PASS（exit=0，0 违规） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（exit=0） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `docs/_template/doc.md` 已创建并登记到 `docs/contributing/doc-maintenance.md` 与 `docs/index.md` |
| AC2 | PASS | `docs/archive/`、`docs/plans/archive/2026-*` 及 14 份零引用 `docs/evidence/` 文件已移除 |
| AC3 | PASS | 58 份保留的活分区文档均已具备 `> 定位：` 元信息行 |
| AC4 | PASS | `npm run check:all`、`npm run typecheck:tests` 与相关测试全部通过 |

## 4 决策 / 偏差（Ruling）

- `tests/i18n-hardcoded-guard.test.ts` 等测试文件注释中仍提及历史路径说明来源，未修改测试代码；`docs/` 内活文档死链已清零。

## 5 未验证 / 遗留

- 无
