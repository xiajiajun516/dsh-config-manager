# PR 流程与正文写法（pr-workflow）

> 定位：文档维护、版本与协作规范 ｜ 真源：scripts/ 与 .github/ ｜ 最后核对：2026-12-29

本文件是 PR 规则与正文写法的唯一出处；正文骨架见 `.github/PULL_REQUEST_TEMPLATE.md`，可执行步骤见项目 skill `.dsh/skills/pr-submit/SKILL.md`。issue 与发版收尾见 `docs/agents/issue-tracker.md`、`.dsh/skills/issue-intake-response/SKILL.md`。

## 1 授权与边界

- **只在用户明确要求时提 PR**：用户说「提 PR / 提交 PR / 开 PR / 更新 PR」才 push 当前分支并创建或更新 PR；默认不推送远端。这句话授权 push 与创建或更新，不包含 merge。
- **只管当前分支**：base 是仓库默认分支（当前 `main`）；不碰其他分支与 PR。目标仓库必须是 `xiajiajun516/dsh-config-manager`，fork 场景先用 `gh repo view --json nameWithOwner` 确认。
- **不 merge、不 force push**：不执行 `git push --force` 或 `--force-with-lease`，不执行合并；不替用户关闭 issue（见 §5）。
- **一个 PR 一个主题**：一个可评审的改动单元；无关改动拆开。正文需要很多图才能说清时，先检查 PR 是否过大。
- **草稿**：只有用户明确要求草稿，或明确接受未验证项时，才用 draft PR，并在正文写清未验证项；未达标时不开 ready PR。

## 2 提 PR 前的门

- 分支名须符合 `<type>/<topic>`：type ∈ `feat|fix|chore|refactor|perf|docs|test`，topic 须以小写字母或数字开头，且只含小写字母、数字、`.`、`_`、`-`；`dependabot/**` 与 `scripts/check-branch-name.mjs` 的 `LEGACY_EXEMPT`（临时存量豁免，所列 PR 关闭或合并后即删）除外。CI 在 `pull_request` 上运行该脚本拦截，本地可 `node scripts/check-branch-name.mjs <branch>` 复跑。
- 当前分支不是 base，且相对 base 有提交（`git log origin/<base>..HEAD` 非空）。
- 工作区干净；本 PR 的改动已提交，提交信息风格为 `type(scope): 摘要` 或 `type: 摘要`。
- 计划存在时：`walkthrough.md` 状态为 `done`，AC 逐条为 PASS / FAIL / NOT VERIFIED，FAIL 为 0，NOT VERIFIED 写清原因；`node scripts/check-plans.mjs` 通过。
- 本轮 `npm run check:all` exit 0；相关测试或构建已跑；声称完成前按 `docs/agents/workflow.md` §7 留证据。检查之后又改了文件，要重跑。
- 用户可见的功能、行为与修复已写入 `CHANGELOG.md` 的 `## [Unreleased]`（见 skill `changelog-writing`）。
- 正文与命令输出不含凭据；需要展示时用 `<REDACTED>`。
- 未达标的处理：停下修，或把 FAIL / NOT VERIFIED 如实写进正文；不得把未验证写成通过。

## 3 标题与正文

- 标题与提交信息同风格：`type(scope): 摘要` 或 `type: 摘要`；摘要用中文，命令与错误串保留原文。issue 号不强制写进标题。
- 正文骨架固定四段（`.github/PULL_REQUEST_TEMPLATE.md`）：Summary、Evidence、Spec / Plan、Merge Danger。不放开场白，不用「见 diff」代替；每段都填，确实不适用就写「无」。
- 领域概念用本仓词汇；词表规则见 `docs/agents/domain.md`（当前没有 `GLOSSARY.md`，按 `docs/` 既有写法）。

### 3.1 Summary

- 选择**能说清改动的最小视图**，不要写成小作文；评审者已经打开了 diff，摘要只负责先让他看懂形状：
  - 逻辑 / 算法 → 伪代码
  - 运行时控制流 → 调用树
  - UI 结构 → 组件树（标出关键 state 与模块边界）
  - 文件职责 / 大重构 → 浅层文件树
  - 组件交互或数据流 → Mermaid
  - 既有形状里的局部变化 → 按形状写的 diff（组件树 / 文件树 / 调用树 / 状态流）
- 图放在它支撑的短句旁边；只保留回答当前问题所需的调用、文件、props、状态与边界。
- 用 1 个或少数几个视图，很少需要所有视图；不要让正文变成图集。

### 3.2 Evidence

- 必须是具体的 **Before / After**，不是「测试全绿」这类断言：
  - 视觉改动：截图（Before / After）。
  - 其他改动：改前的真实失败测试与改后的真实通过测试、命令输出、退出码与失败数。
- 能引用计划 `walkthrough.md` 的验证表时，附路径或命令；但 PR 正文要让人不点开也看得到关键证据。
- 证据来自本轮实际运行；脱敏后再写。

### 3.3 Spec / Plan

- 链接对应的 `docs/plans/<YYYY-MM-DD>-<slug>/`（通常写 `walkthrough.md` 或 `implementation_plan.md` 路径）或 issue；没有就写「无」。
- 与 issue 关联用 `Refs #N`（或 `Refs #N, #M`）。**不写 `Closes` / `Fixes`**：本仓 issue 在发版成功后按 `issue-intake-response` 回复并关闭；合并 PR 不应自动关闭。
- Spec / Plan 只负责「对照哪份需求或计划」，不复述其内容。

### 3.4 Merge Danger

- **Door**：`one-way` 或 `two-way`。
  - `two-way`：能靠 revert 或回滚低成本撤回。
  - `one-way`：撤回代价高或撤不回，例如数据格式迁移、删除、公开契约变更、发版或 publish、不可逆写操作。
- **Blast Radius**：`low` / `medium` / `high` 之一，并写影响范围、最坏情况与回滚方式。不要默认填低风险；作者最容易低估自己的改动，这一行是供评审者反驳的明确判断。
- 例子：`**Door:** two-way — 新增一个只读 helper，revert 即恢复。` / `**Blast Radius:** low — 只影响同步页的读取；回滚为 revert 本提交。`

## 4 推送、创建与更新

- 推送当前分支；禁止 force 或 `--force-with-lease`，推送失败就停下报告。
- 先查当前分支是否已有 open PR：有就更新，不重复创建。
- 多行正文写入文件（`.tmp/` 已被 git 忽略），创建或更新统一用 `--body-file`；不要用 `gh api -f body=@file`（它不读文件）。
- 创建或更新后回读 PR，核对四段正文、标题与 base / head；查看 checks 并如实报告 PASS / FAIL / pending；不 merge。
- **checks 等待口径**：PR 上只有 ubuntu / windows 两个必需 checks；macOS 已拆到独立的 `ci-macos.yml`（仅夜间定时 + 手动触发，见 `DEVELOPERS.md`「CI 门禁」与 `docs/evidence/pr-flow.md`），不在 PR 上运行，提 PR 流程也不等待它。结果如实记 PASS / FAIL / pending。
- 精确命令顺序、回读字段与汇报格式见 skill `pr-submit`。

## 5 issue 与 CHANGELOG 收尾

- issue 修复：PR 正文用 `Refs #N`；合并后不关 issue；发版成功后按 `issue-intake-response` 回版本号并加 `fixed`，再按该流程关闭。
- 用户可见改动：`CHANGELOG.md` 的 `## [Unreleased]` 同轮更新；issue 修复条目在末尾加 `（issue #N）`。
- 本流程不包含发版、tag 或 publish；这些按 `docs/contributing/versioning.md` 与对应 skill 执行。

## 6 提交前自检

- [ ] 分支名符合 §2（CI `Branch name guard` 会拦）
- [ ] 当前分支不是 base，`git log origin/<base>..HEAD` 有提交，无无关改动混入
- [ ] 计划 `walkthrough.md` 状态与 AC 判定一致（无计划则跳过）
- [ ] 本轮 `npm run check:all` exit 0；证据已写进 PR 正文
- [ ] 用户可见改动已进 `CHANGELOG.md`；issue 用 `Refs #N`
- [ ] 四段正文齐全、无占位符、无开场白；Summary 用了最小视图；Evidence 有 Before / After；Door / Blast Radius 已填
- [ ] 凭据已脱敏；没有 force push、merge 或自动关闭 issue
- [ ] 创建或更新后已回读 PR 与 checks

## 7 来源

正文写法参考 `mattpocock/skills` 的 `pr` skill（Summary 的视图菜单来自 Dex Horthy 的 `show-me`）；本仓在此基础上加了 Spec / Plan 段、四段模板与上述门禁，不复用其 `GLOSSARY.md` 假设。
