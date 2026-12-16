# Walkthrough — PR 分支命名门禁

> 状态：done

## 1 改动

- `scripts/check-branch-name.mjs`（新增）：导出 `BRANCH_TYPES`、`LEGACY_EXEMPT`、`branchNameError(name)` 纯函数；CLI 从参数或 `BRANCH_NAME` 读取分支名，非法或缺失时非零退出并打印规则、示例与文档指针。
- `tests/check-branch-name.test.ts`（新增）：合法 / 非法 / 豁免 / 存量 / CLI 单测。
- `.github/workflows/ci.yml`（改）：Setup Node.js 之后、共享 action 之前新增 `Branch name guard` 步骤（`if: github.event_name == 'pull_request'`，`BRANCH_NAME: ${{ github.head_ref }}`）。
- `tests/ci-workflow-contract.test.ts`（改）：新增 C-6 锁定 ci.yml 门禁位置与传参、publish.yml 无此步骤，并同步文件头契约清单。
- `docs/contributing/pr-workflow.md`（改）：§2 分支名规则与脚本指针；§6 自检补一条。
- `.dsh/skills/pr-submit/SKILL.md`（改）：第 2 步补命名规则指针。
- `docs/audits/agent-context-inventory.generated.md`（改）：随 skill / 文档改动重新生成。
- 计划三件套：`docs/plans/2026-12-16-branch-name-guard/`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 分支名门禁单测（红） | `node --test tests/check-branch-name.test.ts` | FAIL（`ERR_MODULE_NOT_FOUND`：脚本尚未创建） |
| 分支名门禁单测（绿） | `node --test tests/check-branch-name.test.ts` | PASS：4/4 通过，exit 0 |
| CI 契约测试（红） | `node --test tests/ci-workflow-contract.test.ts` | FAIL：C-6 报 `ci.yml#verify 缺少 Branch name guard 步骤` |
| CI 契约测试（绿） | `node --test tests/ci-workflow-contract.test.ts` | PASS：6/6 通过，exit 0 |
| 相关测试合并跑 | `node --test tests/check-branch-name.test.ts tests/ci-workflow-contract.test.ts` | PASS：10/10 通过，exit 0 |
| 类型检查 | `npm run typecheck` | PASS，exit 0 |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 全量门禁 | `npm run check:all` | PASS，exit 0 |
| 全量测试 | `npm test` | PASS：tests 8970，pass 8966，fail 0，skipped 4，exit 0 |
| 文档体例 | `npm run docs:lint` | PASS：0 issues（175 files） |
| 计划三件套 | `node scripts/check-plans.mjs` | PASS：24 个计划目录（archive 0）；OK |
| 文档路径 | `node scripts/check-doc-paths.mjs` | PASS：missing=0，unlisted=0 |
| 项目 skill 守卫 | `node scripts/check-skills.mjs` | PASS：7 个项目 skill；OK |
| prose 防复述 | `npm run check:prose` | PASS：扫 13 份 / 10 条规则；OK |
| agent 上下文盘点 | `node scripts/audit-agent-context.mjs --check` | PASS：agent-context inventory OK（113 文件） |

注：`docs:lint` 首次在计划表内因未转义 `|` 报 2 处，改完后复跑 0 issues。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 门禁单测 4 组：合法 12 例、非法 17 例、豁免精确匹配、CLI 参数 / 环境变量 / 缺省非零退出 |
| AC2 | PASS | C-6 + 单测锁定位置与传参；publish.yml 无该步骤；`ci-workflow-contract` 6/6 通过 |
| AC3 | PASS | typecheck、typecheck:tests、check:all、npm test 全部 exit 0 |
| AC4 | PASS | pr-workflow.md §2/§6 与 skill 指针已加；prose / 计划 / 路径 / 上下文盘点守卫通过 |

## 4 决策 / 偏差（Ruling）

- 无（实现与计划一致；`LEGACY_EXEMPT` 按计划精确列出 `fix-sync-v2-conflict`、`dsh-a2569207-17a6`）。

## 5 未验证 / 遗留

- 实际 GitHub Actions 运行尚未验证（未 push、未建 PR，用户未授权）；本地以 `BRANCH_NAME` 跑脚本的等价行为已由 CLI 单测覆盖。
- 存量豁免是临时债：PR #208 / #209 关闭或合并后需从 `scripts/check-branch-name.mjs` 的 `LEGACY_EXEMPT` 删除对应条目并同步测试预期。
