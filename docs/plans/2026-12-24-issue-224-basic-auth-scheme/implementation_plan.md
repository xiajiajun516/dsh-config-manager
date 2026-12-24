# issue #224：Gitee 同步认证头使用规范大小写 Basic（implementation plan）

**Goal:** 修复 GitHub issue #224：把 git 预发送认证头从 `AUTHORIZATION: basic` 改为规范的 `Authorization: Basic`，让对 scheme 大小写敏感的远端（如 Gitee）不再 401，并用测试钉住完整前缀。

**依据：** GitHub issue #224（含最小验证）；适用规则 `AGENTS.md`、`docs/plans/README.md`、`docs/architecture/sync-rules.md`、`docs/evidence/sync-channel.md`；`AGENTS.md` 验证顺序与变更记录要求。

## 0 已核实事实

- `src/sync/git/credential-auth.ts:75`：`const authorization = \`AUTHORIZATION: basic ${Buffer.from(...)}\``；同文件第 20 行注释也写小写 scheme。
- 该 env 经 `GIT_CONFIG_COUNT` 注入所有 HTTP(S) git 网络命令：调用点包括 `src/sync/v2/providers/git-provider.ts:2105`、`src/sync/git/git-transport.ts:1862`、`src/sync/workdir/v2-workdir.ts:531`、`src/sync/v2/timeline/remote-timeline.ts:347/365`、`src/sync/v2/namespace/api.ts:92`、`src/market/git-file-writer.ts:273`；`credential.helper` 被同时清空。
- 既有断言旧小写前缀：`src/sync/git/git-transport.test.ts:463`、`src/market/git-file-writer.test.ts:325`、`src/sync/v2/providers/git-provider.test.ts:419`。
- 仓库内没有 `credentialHeaderEnv()` 的独立单测文件（`src/sync/git/*.test.ts` 仅有 clone-auth / exec-kill / probe / transport 四份）。
- issue #224 报告的最小验证：同一令牌、只把 `basic` 改成 `Basic`，Gitee 的 `ls-remote` 从 401 的 `terminal prompts disabled` 变为 exit 0；本机无真实 Gitee 令牌，真实远端复现交由报告者证据，不伪造真机结果。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `credentialHeaderEnv()` 输出 `Authorization: Basic <base64>`（header 名与 scheme 都用规范大小写），同步更新同文件注释 | 最小根因修复；覆盖所有依赖该 helper 的 git 网络路径，不改 provider 侧注入逻辑 |
| 2 | 新增 `src/sync/git/credential-auth.test.ts`，直接断言完整前缀、base64 值、http/https 双作用域、空令牌与非法 URL 的空 env 行为 | 先红后绿；防止将来再写回任意 scheme 大小写；不碰现有大测试文件体量 |
| 3 | 更新 3 处既有断言为规范前缀；不改其测试意图与其它断言 | 旧断言固化了错误行为，必须同步 |
| 4 | 不改 `credential.helper` 清空、不增加回退分支、不改其它认证路径 | 根因只在请求头大小写；额外逻辑会扩大范围 |
| 5 | `CHANGELOG.md` Unreleased › Fixed 追加一条中英双语（issue #224）；计划三件套落 `docs/plans/2026-12-24-issue-224-basic-auth-scheme/` | 用户可见修复同轮记录；遵循 `changelog-writing` 与计划规则 |

## 2 改动面

- `src/sync/git/credential-auth.ts`：`authorization` 常量前缀改为 `Authorization: Basic`，更新文件头注释里的示例。
- `src/sync/git/credential-auth.test.ts`：新增独立单测（完整前缀、值、作用域、空值边界）。
- `src/sync/git/git-transport.test.ts`、`src/market/git-file-writer.test.ts`、`src/sync/v2/providers/git-provider.test.ts`：旧断言前缀更新。
- 文档面：`CHANGELOG.md`（Unreleased › Fixed）、`docs/plans/2026-12-24-issue-224-basic-auth-scheme/` 三件套；若 `audit-agent-context` 盘点因新增文件需要同步则重生成 `docs/audits/agent-context-inventory.generated.md`。无架构/契约口径变化，不改 `docs/contracts/`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `credentialHeaderEnv('https://gitee.com/owner/repo.git', 'oauth2', token)` 返回的 `http.https://gitee.com/.extraheader` 值严格以 `Authorization: Basic` 开头并等于正确 base64(user:token)；`http://` 源同时注入 http/https 两个作用域；空 token 与非法 URL 仍返回 `{}` |
| AC2 | 新增单测在旧实现下因小写前缀失败（先红证据）；改后与 3 处更新后的既有断言全部通过 |
| AC3 | 相关测试（credential-auth、git-transport、git-file-writer、git-provider）全绿；`npm run typecheck`、`npm run check:all`、`node scripts/check-plans.mjs` exit 0；全量 `npm test`（系统 TEMP）exit 0 并记录数字 |
| AC4 | `CHANGELOG.md` Unreleased › Fixed 含一条中英双语 #224 条目；plan 三件套 `walkthrough.md` 状态 done、AC 逐条判定并附真实命令证据 |

## 4 边界 / 风险

- 认证头的 header 名（`Authorization`）对 HTTP 本不区分大小写；但 scheme 在部分网关（Gitee）实际区分大小写。规范大小写对标准实现同样有效，无兼容副作用。
- 其它调用点已有测试只检查 env 存在/不含 token；本次仅对 `credentialHeaderEnv()` 的直接输出做精确断言，不额外扩大对每个 provider 的断言。
- 无真实 Gitee 令牌做端到端验证；以报告者的最小验证 + 单元测试覆盖，并在 walkthrough 如实标注未验证项。

## 5 非目标

- 不改 Git credential helper 路线、不改同步协议或配置 schema、不改其它 issue。
- 不提交/推送/建 PR 除非本地验证通过后按仓库流程处理；不发布版本、不改标签/台账（issue 收尾另按 `issue-intake-response` 推进）。
