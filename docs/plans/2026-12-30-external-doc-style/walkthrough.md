# Walkthrough — 对外文档样式统一

> 状态：done

## 1 改动

- `README.md`：语言切换当前语言加粗；`What is this?` 的 emoji 前置；统一 `Config Marketplace`、`Artifact library`、`API key`、`dry-run` 用法；补齐与中文版一致的 SHA-256 便携 ZIP 与 29/30 历史会话表述；Security 段新增 `SECURITY.md` 链接。
- `README.zh-CN.md`：语言切换当前语言加粗；emoji 前置；UI 标签由「」统一为加粗；统一 `Dry-Run` 与斜杠两侧空格；Security 段新增 `SECURITY.md` 链接；修正开发者入口链接空格。
- `SECURITY.md`：去掉重复「滚动发布」；移除过期 `>= 0.1.x`；表格分隔线统一为紧凑写法；`DEVELOPERS.md` 改为可点击链接。
- `docs/contracts/bundle-format-v1.md`：当前适用版本 `0.1.85` → `0.20.0`，并改用「适用插件版本」措辞。
- `docs/contracts/plugin-data-declaration.en.md`：当前适用版本 `0.19.1` → `0.20.0`。
- `scripts/check-doc-versions.mjs`：补充识别「适用版本：」与 `Applicable plugin version`，防止英文版与旧措辞漏检。
- `docs/audits/agent-context-inventory.generated.md`：因 bundle-format 文件字节变化重新生成。
- 新增计划三件套 `docs/plans/2026-12-30-external-doc-style/`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 体例 | `npx --yes markdownlint-cli2@0.24.2 --config config/markdownlint-cli2.jsonc` | PASS：150 files，0 issues |
| 路径与索引 | `node scripts/check-doc-paths.mjs` | PASS：`missing=0`、`partition-unlisted=0` |
| 版本声明 | `node scripts/check-doc-versions.mjs` | PASS：`current=0.20.0 声明句=9 不一致=0` |
| 计划校验 | `node scripts/check-plans.mjs` | PASS：18 个计划目录，OK |
| 变更日志 | `node scripts/check-changelog.mjs` | PASS：OK（`[Unreleased]` 2 entries） |
| Agent 上下文盘点 | `node scripts/audit-agent-context.mjs --check` | PASS：OK（85 文件） |
| 其余文档守卫 | `node scripts/check-skills.mjs`、`check-agents-budget.mjs`、`check-prose-duplication.mjs`、`check-capability-map.mjs`、`check-design-format.mjs` | PASS |
| 空白错误 | `git diff --check` | PASS（无输出） |

注：本地 `node_modules` 初始为空；体例检查用 npx 同版本执行；为运行依赖 `js-yaml` 的两个守卫，执行了 `npm install --omit=dev --legacy-peer-deps`（仅安装 2 个运行时包，未改 `package.json` / `package-lock.json`）。全量 `npm run check:docs` 中的 `docs:lint` 仍因缺少 devDependencies 未以 npm script 形式运行，但同一命令已由 npx 通过。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | markdownlint 150 files，0 issues |
| AC2 | PASS | `check-doc-paths`：`missing=0`、`partition-unlisted=0` |
| AC3 | PASS | `check-doc-versions`：`声明句=9 不一致=0`（新增 bundle-format 与英文契约两条声明） |
| AC4 | PASS | 中英 README 章节结构、语言切换、术语与 UI 标签强调已对齐（diff 复核） |
| AC5 | PASS | `SECURITY.md` 重复措辞与过期版本限定已移除，链接经 `check-doc-paths` 校验 |

## 4 决策 / 偏差（Ruling）

- `Security` / `安全` 标题保留无 emoji：避免改变 `#security` / `#安全` 锚点导致外部深链失效。
- 中文「其它」保留：与界面文案「从其它 agent 导入」一致。
- 新增 `scripts/check-doc-versions.mjs` 识别英文与「适用版本：」写法：超出纯文档改动，但直接防止本次发现的两处漏检复发。

## 5 未验证 / 遗留

- 未执行完整 `npm run check:docs`（本地 devDependencies 未安装，`markdownlint-cli2` 不可用）；已用 npx 同版本执行体例检查，并逐项运行其余脚本。
- 未运行 `npm test` / `npm run check:all`：本次未改运行时逻辑，且 devDependencies 未安装。
- 外部链接可达性 `npm run docs:links` 未跑（需要网络与 devDependencies）。
- 仓库外是否已有指向 `README.md#what-is-this-` 的深链未知；仓内无该锚点引用。
