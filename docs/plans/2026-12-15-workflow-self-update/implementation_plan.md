# 补齐工作流文档与自更新 skill 机制

**Goal:** 补齐 OpsFlow 工作流里还没落地的两块：独立的开发工作流文档（含自更新协议），以及 agent 面（规则 / 文档 / skill）自更新的 skill 与机检。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | 仓库目前没有独立工作流文档：计划规则在 `docs/plans/README.md`，硬判据在 `AGENTS.md`，文档维护规则在 `docs/contributing/doc-maintenance.md`，没有一个集中描述六步流程与自更新权限的 `workflow.md` |
| 2 | 没有自更新 skill；`.dsh/skills/` 目前只有 `changelog-writing` 与 `plan-writing`；`docs/agents/README.md` 是给 agent 的流程入口，但索引里没有工作流文档 |
| 3 | 项目 skill 已有自动发现（`audit-agent-context.mjs`）与正文防复述（`check-prose-duplication.mjs`），但没有校验 frontmatter、`name` 与目录名一致的守卫 |
| 4 | `docs/agents/README.md` §不变量还写着 `AGENTS.md` 的 `## Agent skills` 三段，但当前 `AGENTS.md` 已没有该节，属于过时描述 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 工作流文档放 `docs/agents/workflow.md`（而非 OpsFlow 的 `.agents/rules/workflow.md`） | 本仓库的 agent 流程归 `docs/agents/` 分区，可进两跳索引与现有守卫 |
| 2 | 自更新协议写进 workflow.md：列出允许自更新的对象（`docs/**`、`docs/agents/**`、`.dsh/skills/**`、`AGENTS.md`、`DESIGN.md`、`docs/plans/**`）、触发条件与约束；规则仍以 `AGENTS.md` 为硬判据唯一出处 | 对齐 OpsFlow 的「agent 有权限也有责任维护」但保持本仓单一来源 |
| 3 | 新增项目 skill `.dsh/skills/repo-self-update/SKILL.md`，只给动作顺序（先判该不该加 → 选落点 → 查重 → 写改 → 自检） | 对应 OpsFlow 的 `agent-first-repo`，触发「固化规则 / 加 skill / 改 AGENTS」类任务 |
| 4 | 新增 `scripts/check-skills.mjs` + 单测：校验 `.dsh/skills/*/SKILL.md` 存在、frontmatter 闭合、`name` 等于目录名、`description` 与正文非空 | 让「自更新 skill」不是只靠文字约定；挂进 `check:docs` 与 CI 共享阶梯 |
| 5 | `AGENTS.md` 路由表增加 workflow 一行；`docs/agents/README.md`、`docs/index.md`、`docs/contributing/doc-maintenance.md`、`docs/plans/README.md` 同步入口与守卫清单 | 新文档必须两跳可达，守卫清单不能漂移 |

## 2 改动面

- 新增 `docs/agents/workflow.md`、`.dsh/skills/repo-self-update/SKILL.md`、`scripts/check-skills.mjs`、`tests/check-skills.test.ts`。
- 修改 `package.json`（`check:docs` 链与 `check:skills` 脚本）、`.github/actions/verify/action.yml` 与 `.github/workflows/ci.yml`（增加 skill 守卫步骤与注释）。
- 修改 `AGENTS.md`、`docs/agents/README.md`、`docs/index.md`、`docs/contributing/doc-maintenance.md`、`docs/plans/README.md`。
- 重生成 `docs/audits/agent-context-inventory.generated.md`。
- 文档面：`docs/agents/workflow.md`、`docs/agents/README.md`、`docs/index.md`、`docs/contributing/doc-maintenance.md`、`docs/plans/README.md`（同步 `AGENTS.md` 一行）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `docs/agents/workflow.md` 存在并在 `docs/agents/README.md` 登记；写清流程步骤、自更新协议（对象/触发/约束）、skill 维护规则与当前 skill 表 |
| AC2 | `.dsh/skills/repo-self-update/SKILL.md` 存在且 frontmatter 合规；DSH 能自动发现 |
| AC3 | `scripts/check-skills.mjs` 能拦截缺 `SKILL.md`、坏 frontmatter、name 与目录名不一致、缺 description/正文，单测覆盖；挂进 `check:docs` 与 CI |
| AC4 | `AGENTS.md` 路由表、`docs/agents/README.md` 索引、`docs/index.md`、`doc-maintenance.md`、`docs/plans/README.md` 同步；agent-context 清单重生成后 `--check` 通过 |
| AC5 | 相关单测、`typecheck:tests`、`node scripts/check-plans.mjs`、`node scripts/check-skills.mjs` 与 `npm run check:all` 通过 |

## 4 非目标

- 不引入新依赖、不改用户级 `~/.dsh` 配置。
- 不照搬 OpsFlow 的团队建群/模型选择等组织约束。
- 不迁移现有两个 skill 的内容，只新增自更新 skill。
