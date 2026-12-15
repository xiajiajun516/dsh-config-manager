# Walkthrough — 计划工作流最小闭环

> 状态：done

## 1 改动

- 新增 `docs/plans/README.md`（触发门槛、目录命名、三件套、生命周期、历史迁移映射、校验说明）与 `docs/plans/_template/` 三件套模板。
- 迁移历史计划：`2026-12-07-plugin-data-sync/`、`2026-12-08-closing-round/`、`2026-12-08-ui-rebuild/` 的 `plan.md` / `tasks.md` / `verify.md` → `implementation_plan.md` / `task.md` / `walkthrough.md`；`2026-12-11-overnight/report.md` → `walkthrough.md`；平铺 `2026-12-sync-2.0-rearchitecture.md` → `2026-12-02-sync-2-rearchitecture/implementation_plan.md`（目录日期取原创建日）。只改名与同步路径引用，未改历史结论。
- 同步引用：`docs/evidence/` 四份同步/接线文档、`src/sync/v2/contracts.ts` 注释、`docs/plans/2026-12-08-ui-rebuild/` 内 `FINAL-REPORT.md` / `task.md` / `audit/` 等。
- 新增 `scripts/check-plans.mjs` 与 `tests/check-plans.test.ts`，接入 `package.json` 的 `check:docs`（由此进入 `check:all`）。
- `AGENTS.md` 新增「先复述再写计划」一条；`docs/index.md` 与 `docs/contributing/doc-maintenance.md` 登记计划工作区、新守卫与历史迁移口径。
- `config/markdownlint-cli2.jsonc` 的 `ignores` 增加 `.tmp-*`：根目录遗留的忽略态临时文件 `.tmp-release-notes.md` 之前会让 `docs:lint` 直接失败，与本次文档改动无关。
- 因为 `AGENTS.md` 规则数变化，重新生成 `docs/audits/agent-context-inventory.generated.md`（`node scripts/audit-agent-context.mjs`）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查（源码） | `npm run typecheck` | PASS，exit 0 |
| 类型检查（测试） | `npm run typecheck:tests` | PASS，exit 0（先修掉测试里的 `errors[0]` 严格索引报错） |
| 相关单测 | `node --test tests/check-plans.test.ts tests/doc-index-coverage.test.ts` | PASS，18 tests / 18 pass / 0 fail |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS，`plans: 6 个计划目录；OK` |
| 文档门 | `npm run check:all` 中的 `check:docs` | PASS：`docs:lint` 124 个文件 0 issues、`check-doc-paths` missing=0、`check-plans` OK、versions 不一致 0、`AGENTS.md` 7280 B / 硬上限 12288 B（条数 25 / 36）、`check:prose` OK、agent-context inventory OK |
| 全量门 | `npm run check:all` | 首次因 `agent-context-inventory.generated.md` 未随 `AGENTS.md` 更新而失败；重生成并 `--check` OK 后复跑 **PASS，exit 0** |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `docs/plans/README.md`、`docs/plans/_template/` 三件套齐全；本次计划目录三件套齐全 |
| AC2 | PASS | 旧名已迁移；旧路径搜索只剩 `docs/plans/README.md` 迁移映射表与本次计划中的历史事实描述；`check-doc-paths` missing=0 |
| AC3 | PASS | `check-plans` 8 条单测覆盖历史豁免、坏目录名、新计划缺件、task 勾完缺 walkthrough、平铺文件、模板缺件与真实仓库；已挂进 `check:docs` |
| AC4 | PASS | `AGENTS.md` 新增规则且预算 OK；`docs/index.md` 与 `doc-maintenance.md` 已登记，不再与 `docs/plans/` 现状矛盾 |
| AC5 | PASS | typecheck、typecheck:tests、相关单测与 `check:all` 均通过 |

## 4 未验证 / 遗留

- 未跑全量 `npm test`：本轮只改文档、校验脚本与测试文件，已跑相关单测、`typecheck:tests` 与 `check:all`。
- 未提交 Git、未建 PR（本次未要求）。
- 历史计划未补齐缺失的三件套文件，未迁移归档；后续如要冻结历史计划再单独处理。
