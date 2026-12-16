# PR 分支命名门禁（branch-name-guard）（implementation plan）

**Goal:** 给 PR 源分支加机器校验：分支名须符合 `<type>/<topic>`；规则写进 `docs/contributing/pr-workflow.md`，CI 在 `pull_request` 事件上拦截不合规分支名。

**依据：** 用户 2026-12-16 选定「方案二：机器校验」。约束见 `AGENTS.md`（机制优先、一道门、只改与任务直接相关的代码）与 `docs/agents/workflow.md` §2（改 `.github/workflows/**` 既有语义需用户明确授权——本次不改既有语义，仅在 `ci.yml` 新增 PR 专属步骤，方案二即该项授权）；PR 规则唯一出处 `docs/contributing/pr-workflow.md`；计划规则 `docs/plans/README.md`。

## 0 已核实事实

- 现状没有分支名校验：`.github/workflows/ci.yml` 只调用共享 composite action `.github/actions/verify/action.yml`（19 步阶梯）；`scripts/` 无分支名脚本，`tests/` 无相关测试。
- `tests/ci-workflow-contract.test.ts` 把共享 action 的 19 步与 `LADDER` 逐字锁定，禁止阶梯命令回流到 workflow；只允许调用方语义留在 workflow（如 Checkout / Setup Node.js）。
- `ci.yml` 触发：`pull_request → main`、`push → main`、`workflow_dispatch`；PR 源分支名在 `github.head_ref`（fork PR 同样是源分支名）。
- 历史 PR 源分支：除 dependabot 外绝大多数符合 `feat|fix|chore|refactor|perf/<topic>`；当前 2 个开放 PR 不合规：#208 `fix-sync-v2-conflict`、#209 `dsh-a2569207-17a6`（自动生成命名）。
- 规则落点是 `docs/contributing/pr-workflow.md` §2；操作步骤在 `.dsh/skills/pr-submit/SKILL.md` 第 2 步；`AGENTS.md` 已有路由，不新增条目。
- 当前工作区有他人未提交改动（CSS / CHANGELOG / fixtures 等）与其它计划目录；实施须另起分支，只暂存本次文件，不碰他人改动。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 分支名规则：`<type>/<topic>`，type 为 `feat`、`fix`、`chore`、`refactor`、`perf`、`docs`、`test` 之一；topic 以小写字母或数字开头，其后只含小写字母、数字、`.`、`_`、`-`（正则 `^[a-z0-9][a-z0-9._-]*$`） | 覆盖历史合规分支（含 `fix/dsh-0.3-compat` 的点号）；拒绝大写、空格、空 topic 等不一致命名 |
| 2 | 豁免：`dependabot/**` 前缀；`LEGACY_EXEMPT` 精确列出当前 2 个开放 PR 分支 `fix-sync-v2-conflict`、`dsh-a2569207-17a6`，脚本注释写明两 PR 关闭/合并后删除 | 不破坏现有开放 PR；新分支一律按规则 |
| 3 | 校验逻辑放 `scripts/check-branch-name.mjs`：导出纯函数 `branchNameError(name)` 供单测直接调用，CLI 从参数或 `BRANCH_NAME` 环境变量读入，失败退出码 1 并打印规则、示例与豁免 | 机制唯一事实源，本地可复跑；文档只写指针 |
| 4 | CI 在 `ci.yml` 的 verify job 里 Checkout + Setup Node.js 之后、共享 action 之前新增 PR 专属步骤 `Branch name guard`：`if: github.event_name == 'pull_request'`，`env: BRANCH_NAME: ${{ github.head_ref }}` | `publish.yml` / push main 没有分支名语义；共享 action 契约禁止 `if`/`env` 与调用方语义混入，不扩充 19 步阶梯 |
| 5 | 文档：`docs/contributing/pr-workflow.md` §2 加一条分支名门（规则 + 脚本指针 + 存量豁免说明）；`.dsh/skills/pr-submit/SKILL.md` 第 2 步补一句按 pr-workflow §2 命名；不改 `AGENTS.md`；更新受影响自动生成清单 | 单一出处、防复述；AGENTS.md 已有路由不重复写规则 |

## 2 改动面

- `scripts/check-branch-name.mjs`（新增）：`branchNameError` 纯函数 + CLI。
- `tests/check-branch-name.test.ts`（新增）：单测（合法 / 非法 / 豁免 / 存量 / 边界 / 报错文案）+ CI 连线断言（ci.yml 有该步骤、仅 pull_request、传 `github.head_ref`；publish.yml 无该步骤）。
- `.github/workflows/ci.yml`（改）：新增 `Branch name guard` 步骤。
- `docs/contributing/pr-workflow.md`（改）：§2 分支名门一条 + §6 自检清单补一条（仅一行）。
- `.dsh/skills/pr-submit/SKILL.md`（改）：第 2 步补分支名指针。
- 文档面：上述两处文档 + 本计划三件套；skill 改动后按 `docs/agents/workflow.md` §3 运行 `node scripts/audit-agent-context.mjs --check` 并在需要时重生成清单。
- 不写 `CHANGELOG.md`：纯开发流程门禁，不是插件用户可见功能/行为。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `branchNameError` 单测：各类合法分支返回 `null`；缺 type、错 type、大写、空格、空 topic、非法字符均返回带规则/示例的报错；`dependabot/...` 与 `LEGACY_EXEMPT` 放行 |
| AC2 | `ci.yml` 在 `pull_request` 上执行该步骤并传 `github.head_ref`；`push main` / `publish` 不执行；`tests/ci-workflow-contract.test.ts` 保持绿 |
| AC3 | 本轮 `npm run typecheck`、`npm run typecheck:tests`、相关测试、`npm run check:all` 均 exit 0 |
| AC4 | `pr-workflow.md` §2 写明规则 + 脚本指针；skill 第 2 步有指针；`node scripts/check-plans.mjs`、`check-doc-paths.mjs`、`check-prose-duplication.mjs` 通过 |

## 4 边界 / 风险

- fork PR：`github.head_ref` 仍为源分支名；dependabot fork 分支以 `dependabot/` 开头，已覆盖。
- 非 PR 事件（`push main` / `workflow_dispatch`）步骤被 `if` 跳过；本地手工运行无入参时 CLI 非零报错，不静默通过。
- 不做自动重命名或大小写归一化：不合规就红并给出期望格式。
- `LEGACY_EXEMPT` 是临时债：测试断言该表；两个存量 PR 关闭后要删条目，文档里写明。
- 工作区脏：只 `git add` 本次文件，提交前核对暂存区不含他人改动。

## 5 非目标

- 不校验 PR 标题、提交信息或 issue 分支命名以外的规范。
- 不改 `publish.yml` 与共享 verify action 的 19 步阶梯。
- 不推送、不建 PR、不合并（未获用户授权）。
