---
name: technical-documentation
description: 在 dsh-config-manager 里审计、重构、创建、维护文档或消解文档冲突时使用。覆盖扫过时/重复/断链、按唯一归属落点改文档、登记两跳索引与跑文档守卫。
---

# 技术文档工作（technical-documentation）

规则的唯一出处：`docs/contributing/doc-maintenance.md`（落点与维护）、`docs/contributing/doc-quality.md`（体例与豁免）、`docs/agents/workflow.md`（自更新权限）。本 skill 只给操作顺序。

## 通用前置

1. 读 `docs/index.md`、相关分区 `README.md` 与 `docs/contributing/doc-maintenance.md` §2。
2. 先拿基线：`npm run check:docs`（至少跑 `node scripts/check-doc-paths.mjs` 与 `npm run docs:lint`）。
3. 只信代码：文档里的路径 / 符号 / 默认值先在代码或配置里确认；找不到写 `> 待确认：<问题>`。
4. 不改历史：`docs/archive/` 与 `docs/plans/archive/` 正文不改写。

## 模式一：审计（先出清单，不直接改）

1. 范围：`docs/` 下的活文档分区（`docs/index.md` 的两跳索引面）。
2. 按证据分类：KEEP（与代码一致）/ REWRITE（过时或结构乱）/ MERGE（重复或子集）/ MOVE（放错分区）/ ARCHIVE（失效但有追溯价值）/ DELETE（无价值且通过删除四问，见 `docs/contributing/doc-maintenance.md` §7.4）。
3. 交叉检查：重复（同一表格或数值两处以上）、过时（路径 / 符号在代码里不存在）、孤儿（没有任何入口链接）、未登记（不在分区 README）、规则冲突（`AGENTS.md` 与 `docs/` 说法相反）。
4. 对外文档 / 指南加审：审 `README*`、`DEVELOPERS.md`、`docs/contracts/` 或用户向操作指南时，按需读 [references/review-checklist.md](references/review-checklist.md) 补审「任务闭环与可读性」，仅报告实质影响正确性、安全或任务完成的缺陷。
5. 输出：分类统计 + 逐文档判定表 + 红灯清单 + 建议顺序（先消事实冲突，再合并重复，最后清孤儿）。

## 模式二：重构

按「事实冲突 → 合并重复 → 迁移错位 → 删除孤儿 → 修索引」顺序；每步后跑 `node scripts/check-doc-paths.mjs`；不改技术结论，只改表述与组织。

## 模式三：创建

1. 先过 `docs/contributing/doc-maintenance.md` §3 的新建门槛与查重；定分区与唯一归属。
2. 动笔前先定**文档契约**：目标读者、读者诉求、前置条件、成功验证信号、明确不覆盖范围。
3. 需要结构骨架时（README / How-to / Concept / Reference / Troubleshooting）按需读 [references/document-patterns.md](references/document-patterns.md)；写正文（单 H1、相对链接、无 front matter、命令与输出分离）。
4. 同轮登记分区 README 与 `docs/index.md`；跑 `npm run check:docs`。

## 模式四：维护

按 `docs/contributing/doc-maintenance.md` §2 找到唯一落点；同轮更新文档（用户可见变更同步 `CHANGELOG.md`）；改对外文档或操作步骤时对照 [references/review-checklist.md](references/review-checklist.md) 做一次任务闭环自检；改完跑 `npm run check:docs` 与相关测试。

## 模式五：一致性

目标是消解冲突而不是列清单：按 §2 找权威落点；权威处保留并补全，其余改链接；规则级冲突当次合并结论并删掉被否的一方；输出「冲突 → 裁决 → 落点」三列表；跑 `npm run check:all`。

## 输出格式

改动或判定清单 → 证据（文件 / 符号 / 命令输出）→ 验证结果（PASS / FAIL / NOT VERIFIED）→ 遗留问题。
