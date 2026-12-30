# PR 流程 ｜ 周期复盘与卡点证据

> 定位：记录 PR / CI 流程的量化卡点与处置证据（不是流程规则；规则见 `docs/contributing/pr-workflow.md`） ｜ 真源：GitHub Actions API（run/job 级记录）+ `git log --first-parent` ｜ 最后核对：2026-12-29

## 1. 边界与口径

- **周期**：`v0.19.0` tag（2026-12-27T01:28Z）→ `#272` 合入（2026-12-29T21:17Z）。
- **样本**：该窗口内 `main` 上的 `pull_request` / `push` CI run 全部 73 次；合入或关闭的 PR 共 21 个（`#248`–`#272`，其中 `#260/#261/#264/#265` 是 issue 号不是 PR）。
- **复现**（只读）：
  - `gh api "repos/xiajiajun516/dsh-config-manager/actions/workflows/ci.yml/runs?created=%3E%3D2026-12-27T01:28:00Z&per_page=100"`
  - 对每个 run 取 `.../actions/runs/<id>/jobs`，看 `conclusion`、`started_at`、`completed_at`、`steps`
  - `gh pr list --state all --limit 80 --json number,createdAt,mergedAt,closedAt,changedFiles,additions,deletions,reviews,comments`
  - `git log --first-parent --oneline v0.19.0..HEAD`

## 2. 量化结果

### 2.1 PR 侧（21 个，全部合入，0 个遗留 open）

| 指标 | 数值 |
|---|---|
| 创建 → 合入中位数 / 最大 | 11.8 分钟 / 49.7 分钟（`#255`） |
| 必需检查（ubuntu+windows）绿灯后的等待：中位数 / 最大 | 2.7 分钟 / 46.7 分钟（`#255`，等批量合入） |
| 在必需检查完成前合入 | **6 / 21**（`#249`、`#250`、`#256`、`#257`、`#258`、`#269`） |
| 在必需检查失败时合入 | **2 / 21**（`#258` windows 红、`#269` ubuntu+windows 红） |
| 有 review / 有评论 | 1 / 21（仅外部 PR `#262`），其余 20 个为 0 review、0 评论 |
| 改动文件数 > 50 的 PR | `#253`（315 文件）、`#271`（112）、`#258`（53） |

### 2.2 CI 侧（73 次 run）

| 事件 | success | failure | cancelled |
|---|---|---|---|
| `pull_request`（40） | 15 | 9 | 9 |
| `push` main（33） | 12 | 7 | 21 |

- **12 / 73（16.4%）次 run 为「必需检查已全绿、只因 macOS job 从未开跑而在 15 分钟后被 cancelled」**：6 次 PR + 6 次 push。这些 macOS job 的 `steps` 为空、`started_at→completed_at` 恒为 15.0–15.2 分钟，即 runner 一直没接管（容量原因，2026-12-14 已登记，见 `docs/evidence/git-and-release.md`「macOS arm64 托管 runner 容量不足…」）。
- 另有 9 次 PR run 是「仅 macOS 非 success（含被新提交取消）」；push run 有 21 / 33 次被 `concurrency` 取消（批量合入 / 连续直接推送）。
- 代价最高的一条必需检查失败链：`#269` 的 `route-parity` 快照仍是 99 条路由、实际已 100 条（ubuntu + windows 同时红）。该 PR 14:40:44Z 创建、14:42:17Z 合入；随后 `v0.20.0` 首次 publish（run `52544967538`，14:47Z）失败；15:50 本地时间由直接推送的 `9bad6fde test(routes): 更新路由快照计数（99 → 100）` 修复并把 tag 重指到 `9bad6fde`，14:56Z publish 成功、Release 发布。**一次「合入时必需检查还红」的代价：1 次失败发布 + 1 次改 tag + 1 个绕过 PR 的直接提交。**
- `#258` 的 windows 红来自间歇测试 `src/sync/autosync-scheduler.test.ts`「收尾必须恢复监听」（`2 !== 1`）；12-29 12:55Z main push（run `52525077644`）也在同一处红。**该文件已在 v1 同步下线时移除（HEAD 上不存在）**，属于已被后续重构消除的历史偶发；同类偶发需按 `ci.yml` 头注释先 `gh run rerun --failed` 复核。
- **流程覆盖不足**：周期内 `main` 首父提交 59 个 = 21 个 PR 合入 + 4 个 release + 4 个 bot 刷新 + **30 个直接推送**（50.8%，含 sync v1 下线的 12 个 refactor 连推与 `#269` 后的路由快照修复）。直接推送同样受 CI 门禁约束，但不经过 PR 模板、评审与分支命名门禁。

## 3. 卡点判断（按影响排序）

1. **合入门禁未强制**：周期内 `main` 无分支保护（`GET .../branches/main/protection` → 404 `Branch not protected`）、`allow_auto_merge=false`、`delete_branch_on_merge=false`。结果：21 个 PR 中 6 个没等必需检查就合入、2 个在必需检查红时合入；`#269` 直接导致 v0.20.0 首次发布失败。**这是唯一能同时解释「失败发布 + 改 tag + 红 PR 被合入」的根因**，需要在仓库设置侧开启（不是代码改动）；2026-12-29 已按用户决定开软门禁，见 §4。
2. **macOS 观察项污染必经信号**：项目规则已写明 macOS 不是 required gate（`docs/contributing/pr-workflow.md` §4），但它仍挂在 `ci.yml` 的 `pull_request` / `push` 矩阵里；runner 容量不足时 job 15 分钟后 cancelled，整个 run 记为 `failure`。73 次 run 里 12 次（16.4%）的红灯全部由它造成，且每次要等 15 分钟；PR 上「绿/红」信号与必需两平台脱节。
3. **批量合入 + 连续推送取消 main 验证**：33 次 push run 中 21 次被 `concurrency` 取消；批量合入（`#254`–`#258` 在 2 分钟内落地）让每个 PR 的绿灯失去意义，失败定位只能靠事后追补。配合卡点 1，直接推送还绕过了 PR 流程。
4. **评审退化为 CI 单点**：20 / 21 个 PR 无 review、无评论，最大 315 文件的 `#253` 与 112 文件的 `#271` 均在无 review 下 5–12 分钟合入。这是质量风险线索而非耗时卡点；在强制必需检查之后，建议对 `Blast Radius: medium/high` 或 >50 文件的 PR 增加一条人工 review 记录，而不是增加一道会拖慢流程的自动检查。

## 4. 已实施与仓库设置

- **已实施（本轮，分支 `chore/pr-flow-optimization`）**：把 macOS 观察项从 `ci.yml` 拆出为独立 `.github/workflows/ci-macos.yml`（仅 `schedule` 与 `workflow_dispatch`，仍 `uses` 共享 `.github/actions/verify`），`ci.yml` 只保留 ubuntu + windows 硬门禁；同步契约测试与流程文档。**效果口径**：PR / 主干 run 不再因 macOS runner 未接管而变红（本轮可消除 12 / 73 次 15 分钟红灯），macOS 结果改为夜间收集，不再阻塞或污染合入信号。
- **仓库设置（2026-12-29 用户决定，已落地，不在代码内）**：
  - `main` 分支保护：required status checks = `Typecheck / Test / Build (ubuntu-latest)` + `Typecheck / Test / Build (windows-latest)`，`strict=false`；不要求 review（`required_pull_request_reviews=null`），`enforce_admins=false` —— **保留直接推送 `main` 的通道**。代价如实写：管理员仍可绕过必需检查，因此对账号本人这是**软门禁**，之前 6 个早于绿灯的合入只能降低概率、不能硬拦；要硬拦需 `enforce_admins=true`（会同时堵住直推）。
  - `delete_branch_on_merge=true`：合并后自动删分支。
  - `allow_auto_merge=false`（按用户决定保持关闭）：绿灯后仍需人工点合入，2.7–46.7 分钟的等待不会自动消失。
- **2026-12-30 修订（star-history 报错的根因修复，仓库设置 + workflow）**：
  - 根因：经典分支保护开启后，`star-history.yml` 用 `GITHUB_TOKEN`（`github-actions[bot]`）直推 `main` 被 `GH006: 2 of 2 required status checks are expected` 拒绝（run `52732558640`）；`contributors.yml` 同模式，只是保护开启前已跑过。
  - `main` 保护迁到 repository ruleset（id `30900984`，含 required status checks、deletion、non_fast_forward），classic protection 已删除（两套规则叠加，classic 的必需检查不认 ruleset 的 bypass）。
  - bypass 列表：仓库管理员角色（保留管理员直推通道）+ 自建 GitHub App `dsh-config-manager-chart-bot`（App ID `6467598`，已安装到本仓库）。GitHub 个人仓库的实测限制：内置 GitHub Actions app 不能作 bypass actor（API 422 `must be part of the ruleset source or owner organization`），Deploy key 在 github.com 不支持（API 把 `actor_id` 归一为 `null`，文档注明仅 GHES 可用）。
  - `star-history.yml` / `contributors.yml` 改用 `actions/create-github-app-token@v3.5.0`（SHA 固定）签发安装令牌做 checkout 与 push（secrets：`CHART_BOT_CLIENT_ID` / `CHART_BOT_APP_PRIVATE_KEY`）；`GITHUB_TOKEN` 保留 `contents: write` 用于读 API 数据（stargazers 列表接口自 2026-07 起只对管理员/协作者开放，实测 `contents: read` 会被 403 拒），推送不再用它。App 令牌推送不是 `GITHUB_TOKEN` 事件，会触发 `main` 的 `ci.yml` push 验证（预期行为）。
- **候补（未做）**：macOS runner 长期容量不足时把 `ci-macos.yml` 的 `runs-on` 换成 `macos-26-intel` 并观察；需要缩短绿灯后等待时再评估是否逐 PR 手动合入并避免连续推送取消 main 验证。

## 5. 验证锚点

- `node --test tests/ci-workflow-contract.test.ts` — 钉住「ci.yml 只有 ubuntu+windows、ci-macos.yml 只有 macOS 且仅 schedule/workflow_dispatch、三者共用同一 verify action」。
- `npm run check:docs` — 文档链接 / 版本 / 路径守卫。
- `gh run list --workflow ci.yml` 与 `gh run list --workflow ci-macos.yml` — 合入后确认 PR / push run 不再出现 macOS job，macOS 只在独立 workflow 出现。
