# Walkthrough — issue #224 Gitee 认证头大小写

> 状态：done

## 1 改动

- `src/sync/git/credential-auth.ts`：`credentialHeaderEnv()` 输出的认证头从 `AUTHORIZATION: basic` 改为规范的 `Authorization: Basic`；文件头注释示例同步。
- `src/sync/git/credential-auth.test.ts`（新增）：3 条直接单测——https 完整前缀与 base64、http 源双作用域、空令牌/非法 URL 返回空 env。
- `src/sync/git/git-transport.test.ts`、`src/market/git-file-writer.test.ts`、`src/sync/v2/providers/git-provider.test.ts`：3 处旧前缀断言改为 `Authorization: Basic`。
- `CHANGELOG.md`：`## [Unreleased]` › `### 🐛 修复 · Fixed` 追加 #224 中英双语一条（位于 #222 后）。
- `docs/plans/2026-12-24-issue-224-basic-auth-scheme/`：计划三件套。
- 未改：credential helper 路线、provider 注入逻辑、同步协议、配置 schema、其它 issue。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红证据 | `node --test src/sync/git/credential-auth.test.ts`（实现前） | FAIL：返回 `AUTHORIZATION: basic b2F1dGgy...`，期望 `Authorization: Basic b2F1dGgy...`；2 条失败 |
| 目标与相关测试 | `node --test src/sync/git/credential-auth.test.ts src/sync/git/git-transport.test.ts src/market/git-file-writer.test.ts src/sync/v2/providers/git-provider.test.ts` | PASS：113 tests / 113 pass / 0 fail / 0 skipped，duration_ms 175333.65，exit 0 |
| 类型检查 | `npm run typecheck` | PASS：exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：59 个计划目录（archive 0），OK，exit 0 |
| 文档盘点 | `node scripts/audit-agent-context.mjs` | PASS：写入 `docs/audits/agent-context-inventory.generated.md`（119 文件），工作区无 diff |
| 文档 lint（首轮） | `npm run check:all` | FAIL：仅计划文档 8 处 MD038（code span 尾部空格）；已改为 `Authorization: Basic` 后复跑通过 |
| 全量门 | `npm run check:all` | PASS：exit 0（含 shape/architecture/docs/css/layout/typecheck） |
| 全量测试 | `npm test`（系统 TEMP，后台运行） | PASS：9624 tests / 9620 pass / 0 fail / 4 skipped / duration_ms 406554.3507 / exit 0 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 新增单测断言 `http.https://gitee.com/.extraheader` 值严格等于 `Authorization: Basic <base64>`，http 源双作用域均同前缀，空令牌/非法 URL 返回 `{}` |
| AC2 | PASS | 先红输出显示旧实现小写前缀；改后 113/113 通过；3 处既有断言同步更新 |
| AC3 | PASS | 相关测试 113/113、typecheck exit 0、`npm run check:all` exit 0、全量 `npm test` exit 0（9624 / 9620 pass / 0 fail / 4 skipped / 406554.3507ms） |
| AC4 | PASS | `CHANGELOG.md` Unreleased › Fixed 已追加 #224 中英双语条目；walkthrough 状态 done、AC 逐条记录 |

## 4 决策 / 偏差（Ruling）

- Ruling: 只把认证头前缀改为 `Authorization: Basic`，不额外改 header 名之外的 provider 逻辑 — 根因在 request header scheme 大小写（Gitee 401） — 代价是其它非标准网关的兼容性仍依赖 curl/git 的标准行为。
- Ruling: 新增独立单测文件而不是塞进 `git-transport.test.ts` — 直接钉住 `credentialHeaderEnv()` 输出，避免对 provider 路径过度断言 — 代价是 `src/sync/git` 多一个测试文件（未触及布局上限）。

## 5 未验证 / 遗留

- 未用真实 Gitee 令牌做端到端 `ls-remote` 复验（本机无该令牌）；以报告者最小验证与单测覆盖，需真实远端确认时请报告者升级后反馈。
