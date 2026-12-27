# 文档维护规则（doc-maintenance）

> 定位：文档维护、版本与协作规范 ｜ 真源：scripts/ 与 .github/ ｜ 最后核对：2026-12-27

判定「这次改动要不要写文档、写到哪」的唯一出处。写法上只做**能当场判定的判据**，
不追求覆盖率与形式完整；文档的价值是让下一个改这块的人（含 AI）少读错东西。

> 与其它文档的分工：跨模块红线与路由表在 `AGENTS.md`（硬上限 12 KiB，由 `scripts/check-agents-budget.mjs` 拦截结构与预算，`scripts/check-prose-duplication.mjs` 拦截「把机制已钉住的结论写回文字」）；单域硬判据在 `docs/architecture/*-rules.md`；机制细则在 `DEVELOPERS.md`；
> UI/视觉数值在 `DESIGN.md`（唯一权威）；本页只管「文档本身怎么维护」。

---

## 1. 30 秒判定

1. 这次改动是否改变了其中任一：**对外格式/契约**、**用户可见行为**、**分层与目录约定**、**某条已写下的规则判据**、**某段「为什么」的结论**？
2. 是 → 找到承载它的**那一份**文档（§2 地图），只改那一段。
3. 否 → 不写文档，改动由代码、类型与测试表达。
4. 任何时候都**不新建「实现讲解」类文档**：先看现有域文档能否多一节。

三条硬口径：

- 一条事实只写一处，另一处写指针（重复 = 两处都会漂移）。
- 未验证的架构/接口/数据格式写「待确认」，不写推测。
- 计划不能写成已实现。
- 活文档统一格式与模板见 `docs/_template/doc.md`（顶部元信息行 `> 定位：… ｜ 真源：… ｜ 最后核对：…` + 四节结构：`边界与职责` / `核心机制与规则` / `取舍与已知限制` / `验证锚点`）。

## 2. 载体与唯一归属

| 事实类型 | 唯一落点 | 不该出现在 |
|---|---|---|
| 项目介绍、安装、使用、开发入口 | `README.md` / `README.zh-CN.md` | `AGENTS.md` |
| AI/人开发时必须遵守的硬规则（判据一行） | `AGENTS.md` | 各域文档的规则段（那里只放证据/细节） |
| 机制细则、命令全表、发布与 CI 流程 | `DEVELOPERS.md` | `docs/architecture/` |
| 版本号规则（SemVer 判定、预发布命名、历史保留、发布前检查） | `docs/contributing/versioning.md` | `DEVELOPERS.md`（只留命令与阶段表） |
| UI/视觉/token/组件视觉规范 | `DESIGN.md` | `docs/architecture/client-ui.md`（那里只写代码落点与守卫） |
| 分层、依赖方向、路由全景、关键数据流、结构性债 | `docs/architecture/core.md` | 域文档（域文档只指向它） |
| 某域的当前实现（入口/调用链/上限/失败语义） | `docs/architecture/<域>.md` | `AGENTS.md` 的坑段 |
| 客户端装配、页面、状态、i18n、原语清单 | `docs/architecture/client-ui.md` | `DEVELOPERS.md` |
| 对外契约（第三方能照着实现） | `docs/contracts/` | 域文档（改写链接指向 spec） |
| 一次性取舍的「为什么」 | `docs/architecture/<域>.md` 的取舍段（口径 → `core.md` §7） | `docs/evidence/`（那里是可复用经验与证据） |
| 有明确起止的实施计划、任务清单与交付记录 | `docs/plans/<YYYY-MM-DD>-<slug>/`（`implementation_plan.md` / `task.md` / `walkthrough.md`） | 域文档 |
| 真机事故、量化数据、复现脚本 | `docs/evidence/<域>.md` | `AGENTS.md`（只留一行判据 + 指针） |
| 已知债、硬限制 | `docs/known-issues/tech-debt.md`、`known-limits.md` | 域文档（域文档指过来） |
| 用户可见的功能/行为/修复 | `CHANGELOG.md` 的 `## [Unreleased]` | 域文档（域文档写行为，不写「本次更新」） |
| 「这条约束该写成文字还是写成机制」、已转机制的清单、面向 agent 文本的盘点 | `docs/audits/agent-context-audit-2026-12-12.md` | `AGENTS.md`（那里只留「机制优先」一行） |

**owner 口径**：改动方即 owner——谁改了文档描述的行为，谁在同轮维护该文档；本仓不设逐文档 owner 列，避免与索引双写漂移。

## 3. 新增功能

**必须更新**（任一成立即触发，且同轮完成）：

| 改动性质 | 落点 |
|---|---|
| 对外可观察的数据格式、协议、错误码 | `docs/contracts/` + `tests/conformance/`（契约在前） |
| 用户能看见的行为、文案、交互 | `CHANGELOG.md`（按 `changelog-writing` skill 落位） |
| 新目录、新分层、新守卫脚本、新 CI 步骤 | `docs/architecture/core.md`（+ `AGENTS.md` 若属硬规则） |
| 新的长期约束（上限、不可逆操作、失败语义） | `docs/architecture/<域>.md` 或 `docs/known-issues/known-limits.md` |
| 非显然的坑（踩过一次、下次还会踩） | 先 `docs/evidence/<域>.md` 写证据 → 再 `AGENTS.md` 补一行判据 |

**不需要更新**：纯内部实现与命名调整；能被类型、测试、函数签名直接表达的行为；
性能优化（行为不变）；为目录里每个文件写说明；为普通组件/工具函数写 md。

**新建文档的门槛**（四条全满足才建，否则扩现有文档）：

1. 它覆盖一个**域**，不是一份文件、一个组件、一次改动；
2. 现有域文档塞不进去，或塞进去会破坏那份文档的主题；
3. 预计会被查阅 3 次以上（同一问题反复解释过）；
4. 能写出可验证断言（代码位置、测试名、错误码、上限值）。

## 4. 修改现有功能

文档里的**断言句**是可验证的：凡带 `file:line`、路由路径、错误码、上限数值、测试名的句子，
改完代码后按下面两步核对：

```bash
node scripts/check-doc-paths.mjs            # 路径/文件是否还存在
rg -n "<改动的符号名|路由|错误码>" docs AGENTS.md DEVELOPERS.md DESIGN.md
```

### 4.1 每句断言必须能归到四类之一

| 类型 | 长什么样 | 写法 |
|---|---|---|
| **已由代码确认的事实** | 文件/符号/上限/错误码/测试名 | 直接写，带锚点（符号名优先，行号只是快照） |
| **当前实现的设计约束** | 「必须」「禁止」，由结构或守卫决定 | 写判据 + 指向守卫（测试名或单一实现文件） |
| **根据平台经验得出的判断** | 宿主/外部服务行为，如「gist 拒一切条件头」「运行中的 DSH 不重读会话日志」 | **必须标注**「平台行为判断，仓内不可证」+ 观察日期与出处；结论可写，但不得伪装成代码事实 |
| **尚未验证的假设** | 没实测、没测试、没读源码 | 写「待确认」+ 怎么验证；**不得**陈述为结论 |

第三、四类最容易变成谣言：猜错一次，下一个 agent 会当规则抄三遍。标注成本只有一句，别省。

- **行号漂移不算失修**：本仓库约定「行号是写作时快照，符号名才是锚」，重构后只要符号名与路径仍在，行号可以不动；顺手改更好。
- **接口/数据格式变化**：先改 `docs/contracts/`，再跑 `tests/conformance/`；`compat-matrix.md` 需要时加版本行。
- **默认值/上限变化**：域文档的上限表 + 客户端常量（如 `src/ui/rollback-view.ts`）+ CHANGELOG 一起改。
- **行为语义变化**：改域文档的「失败语义」段，并在 `docs/evidence/` 记一句为什么（避免下次被人当 bug 改回去）。

## 5. 重构

| 重构类型 | 文档动作 |
|---|---|
| 模块搬家、函数拆合、文件改名（对外行为不变） | 不写新文档；改受影响文档里的路径；必跑 `check-doc-paths` |
| 分层/依赖方向变化 | 同轮改 `docs/architecture/core.md` §2 与 `.dependency-cruiser.cjs`，并把理由写进同节 |
| 对外行为变化（哪怕只是「顺手」） | 按 §4 当作功能变更处理，不能只写「重构」 |
| 发现文档描述的行为其实是错的 | **以代码为准改文档**；若是当初的取舍，把「为什么」补进对应域文档的取舍段；若只是笔误，commit message 说明即可 |

区分口径：**外部观察不到的变化**（内部结构）不写文档；**可观察到的变化**（输出、错误码、上限、页面行为）必须写。
重构期间不要顺手重写整份文档——只修被这次重构证伪的句子。

## 6. AI 开发流程

**改前读什么**（按任务域，禁止整库读）：

| 任务 | 先读 |
|---|---|
| 备份/导出/导入/恢复/加密 | `docs/architecture/backup-restore.md` + `docs/contracts/bundle-format-v1.md` |
| 同步/合并/自动同步/配置档案 | `docs/architecture/sync.md` + `docs/contracts/sync-channel-v1.md` |
| 对话回退/回滚点/救援台/CLI 写入门 | `docs/architecture/recovery.md` |
| 外部来源导入（Claude Code / Codex / Cursor…） | `docs/architecture/foreign-import.md` |
| 客户端/页面/样式/i18n | `docs/architecture/client-ui.md` + `DESIGN.md` |
| 加路由/改分层/改入口 | `docs/architecture/core.md` + `AGENTS.md`「架构与代码基线」 |
| 发布/版本/CI | `DEVELOPERS.md` + `docs/architecture/profiles-and-packaging-rules.md` |

**怎么找文档**：`docs/index.md` §1「我想做什么」是唯一起点；不要 grep 整个 `docs/` 猜。
找不到对应文档 = 这块是空白 → 按 §3 判据决定扩写还是新建，不要默认「没文档就不用写」。

**改前**：确认要改的这段事实在 §2 表里的**唯一**落点，别顺着「README 里也有一句」去重复维护；非平凡改动先按 `docs/plans/README.md` 复述确认并建计划。

**完成前自检三项**：

1. 被我改动的行为，文档里是否还留有与之矛盾的句子（`rg` 关键词，含 `AGENTS.md` 与 `DEVELOPERS.md`）；
2. 用户可见 → `CHANGELOG.md` 同轮写了没；
3. `node scripts/check-doc-paths.mjs && node scripts/check-doc-versions.mjs`（改过 `AGENTS.md` 再加 `node scripts/check-agents-budget.mjs`）。

**禁止**：为「完成任务」批量新建 md；把设计计划写成已实现；把代码贴进文档；写没有代码/测试支撑的架构描述；删掉仍有价值的历史决策（应标「已废弃」并说明）。

## 7. 长期维护

| 时机 | 做什么 | 谁做 |
|---|---|---|
| 每次发版 | 四个文档守卫（CI 已接体例、路径、版本；外链在发版前跑）+ CHANGELOG 顶部亮点段 | 自动化 + 发版者 |
| 每次真机事故/线上问题 | 先写 `docs/evidence/<域>.md` 证据，再回 `AGENTS.md` 补一行判据 | 当事人 |
| 每季度，或「连续两次发现文档说法被代码证伪」 | 跑 §7.2 清单人工审一遍活文档 | 维护负责人 |

### 7.1 能自动化的（当前清单）

- **路径存在性**：`node scripts/check-doc-paths.mjs`（反引号路径与相对链接；不含 docs/evidence/ 与 known-gaps 台账等历史区）。
- **计划工作区**：`node scripts/check-plans.mjs`（目录命名、新计划必填件、task 勾完后的 walkthrough、模板完整性）。
- **项目 skill**：`node scripts/check-skills.mjs`（frontmatter、name 与目录名一致、description 与正文非空、必须在 `docs/agents/workflow.md` §4 登记；覆盖 `.dsh/skills/*`）。
- **索引可达性（两跳）**：同一个脚本的 `[doc-index]` 段——① 七个分区各自的 `README.md` 必须在 `docs/index.md` 的表格行/列表项出现；② 分区内每份 md 的裸文件名必须在所属分区 `README.md` 出现（`docs/overview.md` 由 `index.md` 直连）。
- **版本声明一致性**：`node scripts/check-doc-versions.mjs`（三处版本号 + 活文档里标注适用版本的句子）。
- **体例**：`npm run docs:lint`（`markdownlint-cli2`，规则与豁免理由 → `docs/contributing/doc-quality.md`）。
- **外链可达性**：`npm run docs:links`（`markdown-link-check`；网络抖动会让 PR 变红，故不进 CI 默认步骤，发版前跑）。
- **行为锚点**：现有测试（`tests/route/`、`tests/conformance/`、各 `*.test.ts`）与架构护栏（`npm run arch:check` / `npm run arch:unused`）。文档断言与测试冲突时，以测试为准改文档。

### 7.2 必须人工判断的（季度清单；首次执行约 25 分钟，后续视改动范围而定）

1. 索引收录：**已自动化**（§7.1 第二类），人工只看分区 README 的条目描述是否还准确。
2. 每份 `docs/architecture/*.md` 的「入口 / 上限 / 失败语义」是否仍与代码一致。
3. `docs/known-issues/tech-debt.md` 里「已修」条目是否都带提交或测试名。
4. `docs/known-issues/known-limits.md` 是否有已经解禁的条目。
5. `docs/architecture/core.md` §7 的裁决口径（优先序、抽象准入五问、平台强制边界）是否与当前实现冲突 —— 冲突时改 §7，不另立文档。
6. `node scripts/check-agents-budget.mjs` 是否超过 10 KiB 警戒线（超了就把单域细节下移 `docs/architecture/*-rules.md`）。

#### 首次执行记录（2026-10-23）

本节六项第一次按字面实跑，结果如下（耗时未精确计时，均为取证 + 核对，不含写文档）：

| 项 | 结果 | 证据 | 耗时 |
|---|---|---|---|
| ① 索引覆盖 | **通过**：当时五目录 19 份全部在 `docs/index.md`（0 缺失），2026-10-28 整理后 24 份仍 0 缺失；**2026-11-06 起的口径是两跳**（分区 README → 文件），同一脚本校验 | 逐文件比对表格 + `node scripts/check-doc-paths.mjs` 的 `[doc-index]` 段 | ~2 min |
| ② 模块文档与代码 | **通过**（抽查 4 份）：路由清单由 `tests/route/route-parity.test.ts:228`/`:287`/`:289` 钉住；入口/上限/失败语义与实现一致 | 上述测试 + 逐份核对源码 | ~12 min |
| ③ tech-debt 已修项 | **基本通过**：16 条已修中 14 条直接带测试名；#2 只写文件与文案键，靠同表 F8 行补测试名（可接受）；未修 11 条仍标修 | `docs/known-issues/tech-debt.md` | ~3 min |
| ④ known-limits 已解禁 | **通过**：15 条无「已解禁仍留档」；但 §5 与 §7/§12 的部分表述属**平台判断**，已按 §4.1 标注 | `docs/known-issues/known-limits.md` | ~2 min |
| ⑤ 裁决口径与实现 | **通过**：§7 优先序与抽象准入五问未与实现冲突；原 ADR-0001–0006 的前提当时逐条核对过（2026-12-02 退役，结论并入 `core.md` §7 与各域文档） | `docs/architecture/core.md` §7 + 上表测试 | ~3 min |
| ⑥ AGENTS 预算 | **未通过（已知债 #12）**：28657 B / 28672 B，距硬上限 15 B，超警戒线 2033 B。`📌 常见坑` 一节 12462 B（43.5%）；>200 B 的单行 54 条共 13776 B | `node scripts/check-agents-budget.mjs` + 分节字节统计 | ~3 min |

**这次跑不出来的两项**（不算失败，是清单本身的边界）：

- ①②仍是人工活：① 只要 `docs/evidence/README.md` 继续用裸文件名收录，任何「路径必须出现」的脚本都会误报；② 路由校验若用正则扫 `path:` 字面量，会漏掉 `src/index.ts` 里另一种声明形态（本次误报 4 条）。
- 「运行中的 DSH 不重读会话日志」一类平台断言，仓内只能证明「我们选择了 fork + 归档」，证不了宿主行为；按 §4.1 标注即可，不要试图用测试证明。

### 7.3 怎么识别过时 / 重复 / 无价值

- **过时**：文档句子与代码矛盾，且代码有测试背书 → 改文档（不是改测试）。
- **重复**：同一事实出现在两份活文档 → 保留 §2 表规定的唯一落点，另一处改成一句指针。
- **无价值**：删掉后，下一个改这块的人**不会因此犯错** → 合并进域文档或删除；删除要在 commit message 写明内容去了哪里，不要静默消失。

### 7.4 删除 / 退场前四问

识别为过时 / 重复 / 无价值后，先选动作再动手：

| 动作 | 判据 | 做法 |
|---|---|---|
| MERGE | 两份讲同一事实，或一份是子集 | 并入唯一落点 → 旧路径登记「旧名 → 新址」→ 删旧文件 → 修所有入链 |
| MOVE | 内容有效但放错分区 | 移动 → 更新分区 README 与 `docs/index.md` → 修入链 |
| ARCHIVE | 有追溯价值但不再是活事实 | 先把仍有效的结论抽进活文档，再删除文件并通过 git 历史回溯 |
| DELETE | 内容为假 / 纯临时且无追溯价值 | 过下面四问再删 |

删除前四问（答不上来就不删）：

1. 被代码、脚本、测试或 CI 引用吗？
2. 被其他文档、README 或索引链接吗？
3. 含不可替代的技术决策或证据吗？含 → 先抽到活文档或 `docs/evidence/`。
4. 属于发布 / 法律必需文件（`LICENSE`、`SECURITY.md` 等）吗？是 → 不许删。

删除要在 commit message 写明内容去了哪里，不要静默消失。

## 8. 明确不做

- 不按“每个源码文件写一份 md”重建 `docs/`；统一活文档格式请按 `docs/_template/doc.md` 执行。
- **不在分区之外新建自由目录**：`docs/` 下只允许 `docs/index.md`、`docs/overview.md`、七个分区目录、`docs/_template/`，以及计划工作区 `docs/plans/` 与审计快照 `docs/audits/`。不再在工作树保留归档目录，过期稿件从 git 历史取回（2026-12-02 已清掉 `reviews`/`research`/`proposals`/`design`；2026-12-27 移除归档存档）。
- 不为每个源文件生成索引或说明（源码索引会立刻腐烂）。
- 不引入文档生成器、frontmatter 校验、覆盖率指标等新系统（linter 不算：`markdownlint` 只判体例，不产出内容）。
- 不把 `CHANGELOG.md` 当架构说明，不把 `docs/evidence/` 当规则清单。
- 不在 `AGENTS.md` 里存证据或单域细则（12 KiB 硬上限，只放跨模块判据与路由表）。
