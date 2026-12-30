# 对外文档样式统一（implementation plan）

**Goal:** 统一 `README.md`、`README.zh-CN.md` 与 `SECURITY.md` 的排版、术语、双语对齐和导航，并修正对外契约中两处过期的当前版本声明。

**依据：** 用户选择「对外文档样式优化」；对外文档口径见 `docs/index.md` §2；文档维护规则见 `docs/contributing/doc-maintenance.md` §2；体例门见 `docs/contributing/doc-quality.md`；任务闭环自检见 `.dsh/skills/technical-documentation/references/review-checklist.md`。

## 0 已核实事实

- 基线体例：`npx --yes markdownlint-cli2@0.24.2 --config config/markdownlint-cli2.jsonc` → 147 files，0 issues（本地 `node_modules` 为空，用 npx 临时执行）。
- `node scripts/check-doc-paths.mjs` → `missing=0`、`partition-unlisted=0`。
- `node scripts/check-doc-versions.mjs` → `声明句=7 不一致=0`，但只匹配「适用插件版本」与「当前/最新…@版本」，未覆盖英文 `Applicable plugin version` 与「适用版本」。
- README 英文/中文各 252 行，章节结构对齐；存在标题 emoji 位置不统一（`What is this? 🤔`）、UI 标签引号/加粗不统一、术语混用（`Configuration Marketplace` / `Config Marketplace`、`Library` / `Artifact library`、`API Key` / `API keys`、中文 `Dry Run` / `Dry-Run`、斜杠空格不统一）等问题。
- `SECURITY.md` 第 5 行重复「滚动发布」；受支持版本行含过期的 `>= 0.1.x`；表格分隔线风格与 README 不一致；`DEVELOPERS.md` 为代码字体而非链接。
- `docs/contracts/bundle-format-v1.md:11` 仍写 `dsh-config-manager@0.1.85`；`docs/contracts/plugin-data-declaration.en.md:7` 仍写 `0.19.1`，中文版已为 `0.20.0`。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 只改根目录对外文档与两处契约版本声明；不改 CHANGELOG 历史、LICENSE、归档 | 遵循 `docs/index.md` §2 的对外文档口径，控制改动面 |
| 2 | 标题 emoji 统一前置；`Security` / `安全` 保持无 emoji | 保留既有 `#security` / `#安全` 锚点，避免外部深链失效 |
| 3 | 中文 UI 标签统一用 `**加粗**`，保留「搬家工具」等比喻引号 | 与英文版及 review-checklist「界面可见按钮/标签使用加粗」一致 |
| 4 | 英文术语统一为 `Config Marketplace`、`Artifact library`、`API key`、`dry-run`（修饰语）；中文统一为 `Dry-Run`、斜杠两侧空格 | 同一概念只用一个词，减少双语漂移 |
| 5 | 语言切换行把当前语言加粗、另一语言保留链接 | 与常见双语 README 约定一致，明确当前所在版本 |
| 6 | 两处契约版本声明改为 `0.20.0`，并让 `check-doc-versions` 覆盖英文与「适用版本」写法 | 修复现存漂移，同时防止英文版再次漏检 |
| 7 | 中文「其它」不改 | 与界面实际文案「从其它 agent 导入」保持一致 |

## 2 改动面

- `README.md`：语言切换、标题 emoji、术语、与中文版补齐差异。
- `README.zh-CN.md`：语言切换、标题 emoji、UI 标签加粗、斜杠空格、链接空格。
- `SECURITY.md`：重复措辞、过期版本限定、表格分隔线、`DEVELOPERS.md` 链接。
- `docs/contracts/bundle-format-v1.md`、`docs/contracts/plugin-data-declaration.en.md`：当前适用版本。
- `scripts/check-doc-versions.mjs`：补充英文与「适用版本」匹配。
- 文档面：以上即全部；不新增文档。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | markdownlint 0 issues（含改动的根目录文档） |
| AC2 | `node scripts/check-doc-paths.mjs` → `missing=0` 且 `partition-unlisted=0` |
| AC3 | `node scripts/check-doc-versions.mjs` → `不一致=0`，且 `声明句` 覆盖新增的两条声明 |
| AC4 | 中英 README 的章节、语言切换、关键术语与 UI 标签强调一致 |
| AC5 | `SECURITY.md` 无重复措辞、无过期版本限定，链接可解析 |

## 4 边界 / 风险

- 标题 emoji 移动会改变 `What is this?` 的自动锚点；仓内无指向该锚点的链接，风险低。
- `Security` 保留原锚点，避免外部链接失效。
- 不改界面文案与代码行为；中文「其它」与界面保持一致。
- 本地 `node_modules` 为空，体例检查依赖 npx 临时下载；需在验证记录中写明。

## 5 非目标

- 不重排 CHANGELOG 历史条目、不改写 `docs/plans/archive`。
- 不新增 README 章节或文档导航表。
- 不改 `docs/contracts` 的契约正文（仅改当前适用版本与守卫）。
- 不做英文/中文全文逐句重写，只统一已确认的样式与一致性问题。
