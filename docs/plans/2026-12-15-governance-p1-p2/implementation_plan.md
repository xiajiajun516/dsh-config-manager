# 治理项 P1 + P2 落地

**Goal:** 按上一轮对比清单落地 P1、P2 中可执行项：skill 索引机检、文档删除四问、自更新权限边界、文档审计 skill、活跃计划 `--list`、pre-commit 钩子、状态/owner 口径与约束等级词约定；记录 `.aiexclude` 不适用与不再自研结构检查的决策。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `scripts/check-skills.mjs` 目前只校验 skill 自身 frontmatter/目录名/正文，不检查 `docs/agents/workflow.md` §4 的「当前项目 skill」表是否登记了新 skill |
| 2 | `docs/contributing/doc-maintenance.md` 有 §7.3「怎么识别过时/重复/无价值」，但没有删除/退场四问；`docs/agents/workflow.md` §2 没写 `LICENSE` / `SECURITY.md` / CI 语义的修改边界 |
| 3 | `.dsh/skills/` 现有 3 个 skill（`plan-writing`、`repo-self-update`、`changelog-writing`），没有文档审计/一致性类 skill |
| 4 | 对已安装 DSH（desktop，`DSH_INSTALL_DIR` 在 app.asar 内）检索文档 767 个文件与 `@deepseek-ai` 源包 5057 个文件，均未出现 `aiexclude` / `aiignore`；DSH 当前不消费这两个文件名 |
| 5 | `scripts/check-plans.mjs` 无 `--list`，9 个活跃计划目录没有总览输出；仓库无 `.githooks/pre-commit` |
| 6 | `docs/index.md` 有分区「性质」列但没有统一的状态口径；`docs/contributing/doc-maintenance.md` 没有明确「改动方即 owner」口径 |
| 7 | 现有 markdownlint 已开启标题层级、单 H1、表格、围栏、链接片段等规则；对 7 个分区文档扫描命名与空壳，只命中 `docs/ui/README.md`（README 无 H2）与 `docs/contracts/plugin-data-declaration.en.md`（语言后缀），无实际漂移 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `check-skills` 增加索引校验：每个合法 skill 的 `.dsh/skills/<name>/SKILL.md` 必须出现在 `docs/agents/workflow.md`，且 workflow 文件必须存在 | 对齐 OpsFlow 的「规则/技能必须在入口登记」，防止手写表漂移 |
| 2 | 在 `doc-maintenance.md` 新增 §7.4 文档删除/退场四问（含 MERGE/MOVE/ARCHIVE/DELETE 与旧名→新址），workflow 约束补权限边界 | 补 OpsFlow 文档策略里最实用的两条治理规则 |
| 3 | 新增 `.dsh/skills/technical-documentation/SKILL.md`（审计 / 重构 / 创建 / 维护 / 一致性五模式，规则指向本仓文档），并在 workflow §4 登记 | 补齐文档治理的按需操作手册 |
| 4 | 不建 `.aiexclude`/`.aiignore`；在 workflow 约束记录「DSH 未消费这两个文件名」的结论 | 避免增加不被工具读取的伪边界；结论留档供后续复核 |
| 5 | `check-plans --list` 输出活跃计划、状态与 task 完成数；补单测与 README 说明 | 解决活跃计划无总览，且不再手写易漂移的计划大表 |
| 6 | 新增 `.githooks/pre-commit` 跑 4 个快检（doc-paths / plans / skills / agents-budget），文档写明启用命令；不改用户本地 git 配置 | 对齐 OpsFlow 的提交前快检，但不替用户开启钩子 |
| 7 | owner/status 只落口径：`docs/index.md` 写状态口径（活文档 / 只读冻结 / 生成物 / 过程记录），`doc-maintenance.md` 写「改动方即 owner」；不加逐文档 owner 列 | 本仓无角色 owner 体系，逐行维护成本高且易漂移 |
| 8 | 不新增自研文档结构检查脚本；规则文档新写条目统一使用 RFC 2119 等级词（MUST / SHOULD / MAY），存量不强制回改 | 遵循「优先现成工具」；现有 markdownlint + check-doc-paths 已覆盖主要结构检查 |
| 9 | P0 清单（CI 缺口、doc-quality/core/doc-maintenance 旧数）本轮不改 | 用户明确本轮只做 P1 + P2 |

## 2 改动面

- `scripts/check-skills.mjs`、`tests/check-skills.test.ts`：skill 索引校验。
- `scripts/check-plans.mjs`、`tests/check-plans.test.ts`：`--list` 与任务计数/状态汇总、单测。
- `.dsh/skills/technical-documentation/SKILL.md`：新增文档五模式 skill。
- `docs/agents/workflow.md`：skill 表、权限边界、读取边界记录、RFC 2119 约定、pre-commit 启用说明。
- `docs/contributing/doc-maintenance.md`：§7.4 删除/退场四问、改动方即 owner 口径。
- `docs/index.md`：状态口径说明。
- `docs/plans/README.md`：`--list` 说明与文档审计 skill 指引（如适用）。
- 新增 `.githooks/pre-commit`。
- 文档面：`docs/agents/workflow.md`、`docs/contributing/doc-maintenance.md`、`docs/index.md`、`docs/plans/README.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `check-skills` 在本仓通过；fixture 证明未在 `workflow.md` 登记的 skill 会报错；新增 `technical-documentation` skill 已被登记并自动发现 |
| AC2 | `doc-maintenance.md` §7.4 有删除/退场四问与动作表；`workflow.md` 有权限边界、读取边界记录与 RFC 2119 约定 |
| AC3 | `check-plans.mjs --list` 输出活跃计划状态与 task 完成数；单测覆盖；README 有说明 |
| AC4 | `.githooks/pre-commit` 存在且可执行（git index 100755），能运行 4 个快检；workflow 写明启用方式；未替用户改 git 配置 |
| AC5 | `docs/index.md` 有状态口径、`doc-maintenance.md` 有「改动方即 owner」；未新增逐文档 owner 列 |
| AC6 | 未新增 `.aiexclude`/`.aiignore`，结论记录在 workflow/walkthrough；未新增自研文档结构脚本 |
| AC7 | 相关单测、`typecheck:tests`、`check-skills`、`check-plans`、`npm run check:all` 通过；`walkthrough.md` 写清 PASS/FAIL/NOT VERIFIED 并提交 |

## 4 非目标

- 不处理 P0 项（CI 与 `check:all` 缺口、`doc-quality.md` / `core.md` / `doc-maintenance.md` 旧口径）。
- 不迁目录到 `.agents` 或 `.dsh`；不改用户级 `~/.dsh` 配置；不启用本地 git hooks 配置。
- 不补 `GLOSSARY.md`、不引入新依赖或新 CI job。
