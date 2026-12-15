# Walkthrough — 治理项 P1 + P2 落地

> 状态：done

## 1 改动

- **P1-5 skill 索引机检**：`scripts/check-skills.mjs` 现在要求每个合法 skill 的 `.dsh/skills/<name>/SKILL.md` 出现在 `docs/agents/workflow.md`（并校验 workflow 文件存在）；`tests/check-skills.test.ts` 补未登记与缺索引文件用例。
- **P1-8 文档审计 skill**：新增 `.dsh/skills/technical-documentation/SKILL.md`（审计 / 重构 / 创建 / 维护 / 一致性五模式，规则指向本仓 `docs/contributing/*` 与 `docs/agents/workflow.md`），并登记到 workflow §4。
- **P1-6 文档删除/退场四问**：`docs/contributing/doc-maintenance.md` 新增 §7.4（MERGE / MOVE / ARCHIVE / DELETE 与删除前四问）。
- **P1-7 权限边界**：`docs/agents/workflow.md` §2 增加「不得无授权改 `LICENSE` / `SECURITY.md` 等发布法律文件或 `.github/workflows/**` 既有语义」。
- **P1-9 `.aiexclude` 不适用**：对已安装 DSH（desktop，`DSH_INSTALL_DIR` 在 app.asar 内）检索 `docs` 767 个文件与 `@deepseek-ai` 源包 5057 个文件，`aiexclude` / `aiignore` 均 0 命中；不添加这两个文件，结论记入 workflow §2 读取边界。
- **P2-10 活跃计划总览**：`scripts/check-plans.mjs` 新增 `--list`（列出活跃计划名称、walkthrough 状态与 task 完成数，历史未标注显示「未标注」）；补 `parseTaskCounts` / `listPlans` 单测；`docs/plans/README.md` §5 加说明。
- **P2-11 状态/owner 口径**：`docs/index.md` 写明状态口径（活文档 / 只读冻结 / 工具生成 / 过程记录）；`docs/contributing/doc-maintenance.md` §2 写「改动方即 owner」。评估后不加逐文档 owner 列（本仓无角色 owner 体系，逐行维护易漂移）。
- **P2-12 pre-commit 钩子**：新增 `.githooks/pre-commit`（跑 check-doc-paths / check-plans / check-skills / check-agents-budget），设 git index 可执行位 100755；`docs/agents/workflow.md` §5 写明启用命令；未替用户修改本地 `core.hooksPath`。
- **P2-13 文档结构检查评估**：现有 markdownlint 已覆盖标题层级、单 H1、表格、围栏、链接片段等；扫描 7 个分区文档的命名与空壳只命中两处合理例外（README 无 H2、`plugin-data-declaration.en.md` 语言后缀），未新增自研结构检查脚本。
- **P2-14 RFC 2119**：workflow §2 与 `repo-self-update` skill 写明新增 / 重写的规则条文用 `MUST` / `SHOULD` / `MAY`，存量不强制回改。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`（新增 skill 与文档改动）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 相关单测 | `node --test tests/check-skills.test.ts tests/check-plans.test.ts` | PASS：21 tests / 21 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 10 个计划目录（archive 0）；OK` |
| 活跃计划列表 | `node scripts/check-plans.mjs --list` | PASS：10 个活跃计划，输出状态与 task 计数 |
| skill 守卫 | `node scripts/check-skills.mjs` | PASS：`skills: 4 个项目 skill；OK` |
| 本地钩子 | `git -c core.hooksPath=.githooks hook run pre-commit` | PASS，exit 0（四个守卫全过） |
| 钩子权限 | `git ls-files -s .githooks/pre-commit` | `100755` |
| 改动文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs docs/agents/workflow.md docs/contributing/doc-maintenance.md docs/index.md docs/plans/README.md "docs/plans/2026-12-15-governance-p1-p2/*.md"` | PASS：6 files 0 issues |
| 文档路径与索引 | `node scripts/check-doc-paths.mjs` | PASS：missing=0、unlisted=0 |
| 其他守卫 | `check-doc-versions`、`check-agents-budget`、`check:prose`、`check:shape`、`check:css`、`check:layout`、`typecheck` | 全部 PASS |
| 全量门 | `npm run check:all` | **FAIL（外部原因）**：在 `docs:lint` 失败于未跟踪文件 `docs/audits/2026-12-15-plugin-data-dirs-review.md` 的 3 处 MD032；该文件不是本轮产物，未改动、未提交。`audit-agent-context --check` 也因该文件落在磁盘上而提示清单不一致 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | check-skills 21 条相关单测全绿；未登记 fixture 报错；`technical-documentation` skill 已登记并自动发现 |
| AC2 | PASS | `doc-maintenance.md` §7.4、workflow 权限边界 / 读取边界 / RFC 2119 约定已写入 |
| AC3 | PASS | `--list` 输出 10 个活跃计划状态与 task 计数；单测与 README 已补 |
| AC4 | PASS | `.githooks/pre-commit` 模式 100755，`git hook run` exit 0，workflow 写明启用方式，未改本地 git 配置 |
| AC5 | PASS | `docs/index.md` 状态口径、`doc-maintenance.md` 的 owner 口径已补；未加逐文档 owner 列 |
| AC6 | PASS | 未新增 `.aiexclude`/`.aiignore`，结论记录在 workflow 与 walkthrough；未新增自研结构检查脚本 |
| AC7 | NOT VERIFIED | 相关单测、typecheck:tests、各守卫与 scoped docs:lint 均 PASS；但 `npm run check:all` 被外部未跟踪文件阻断，未能完整转绿 |

## 4 未验证 / 遗留

- 全量 `npm run check:all` 待工作区中的外部文件 `docs/audits/2026-12-15-plugin-data-dirs-review.md` 被修复或移走后重跑；它的未跟踪状态同时导致 `audit-agent-context --check` 报清单不一致（本轮清单是在该文件出现前生成的）。
- 未跑全量 `npm test`（本轮只改 skill、校验脚本、测试、文档与钩子配置）。
- 未 push 远端；未启用本地 `core.hooksPath`（仅验证了钩子可运行）。
