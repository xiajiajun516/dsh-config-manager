---
name: repo-self-update
description: 在 dsh-config-manager 里增删改规则、工作流文档、AGENTS.md 入口或项目 skill 时使用。
---

# 仓库自更新（repo-self-update）

操作流程见 `docs/agents/workflow.md` §2–§3；硬规则以 `AGENTS.md` 为准，本 skill 只给动作顺序。普通功能开发不走这里，走 `plan-writing`。

## 何时使用

- 「把这条约定固化下来」「加一个 skill / 规则」「改 `AGENTS.md`」。
- 发现某条规则被代码或真实案例证伪，需要删改。
- 需要新增或重构工作流 / 协作流程文档。

## 步骤

1. **先判该不该加**：谁会因此做错事？能否用测试 / 脚本 / 类型代替文字？现有规则文件能否放下？是约束还是多步骤流程？任一为否则不加。
2. **选落点**：
   - 跨模块硬判据与域路由 → `AGENTS.md`（先看预算，超限就下沉）
   - 某域硬规则 → `docs/architecture/*-rules.md`
   - 开发流程 / 自更新协议 → `docs/agents/workflow.md`；其他协作流程 → `docs/agents/`
   - 计划规则 → `docs/plans/README.md`
   - 可复用多步骤操作 → `.dsh/skills/<kebab>/SKILL.md`
3. **先查重**：`ls .dsh/skills`、`rg -n "<关键词>" docs AGENTS.md .dsh`；能扩写现有文件就不新建。
4. **写或改**：skill 的 `name` 等于目录名，触发语放 `description`；正文只写步骤与输出格式，规则链接到唯一出处；新增 / 改名 / 删除 skill 后同步 `docs/agents/workflow.md` §4 表；新增文档要在所属分区 README 与 `docs/index.md` 两跳登记（见 `docs/contributing/doc-maintenance.md`）。新写规则条文用 RFC 2119 等级词（MUST / SHOULD / MAY），删改规则要写明被哪条真实案例证伪。
5. **自检并收口**：
   - `node scripts/check-skills.mjs`（skill 的 frontmatter / 目录名 / 正文）
   - `node scripts/check-agents-budget.mjs`（动了 `AGENTS.md`）
   - `node scripts/check-doc-paths.mjs`（动了文档）
   - `node scripts/check-prose-duplication.mjs`（动了指令层正文）
   - 动了 skill 或 `AGENTS.md`：`node scripts/audit-agent-context.mjs` 后跑 `node scripts/audit-agent-context.mjs --check`
   - 最终 `npm run check:all`
6. **回复里说明**：改了哪些规则 / 文档 / skill、为什么放这个落点；未验证的写 NOT VERIFIED。

## 写作自检（writing-for-agents）

- **指针**：`AGENTS.md` 的行与 skill 的 `description` 是 context pointer；写清触发的分支 / 条件，删掉不改变行为的 no-op、同义重复和身份复述。
- **两种负载**：常驻上下文（`AGENTS.md`、description）越短越好；只对部分分支需要的参考下沉到独立文件，用指针带过去（渐进披露）。
- **信息层级**：步骤在最上；概念的定义、规则、caveat 放在一起；原文过长时按分支或阶段拆分，别在一个文件里堆成 sprawl。
- **完成判据**：每个步骤要有可检查的结束条件，并尽量穷尽（「每条规则都应用到每个改动文件」而不是「检查一遍」）。
- **精简**：同一含义只写一处；不复述环境（`package.json` scripts、目录、`--help`），只写不看就找不到的约定、理由与坑；优先正面表述，用已有词承载概念，不用长解释。

## 输出格式

改动文件清单 + 落点理由（为什么放这而不是别处）+ 验证结果（PASS / FAIL / NOT VERIFIED）。
