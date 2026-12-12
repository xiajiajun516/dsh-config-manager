# 工作副本「读不出」诊断条目（SYNC-DIAG-01）

> 本文件是**证据/经验**：缺陷定位、旧新口径对照、脱敏出口、接线三行与 NOT VERIFIED 项。
> 规则本体在 `AGENTS.md`（安全不变量「脱敏在出口」）与 `docs/architecture/client-ui-rules.md`（UI 文案走 i18n 键）。
> 代码：`src/client/sync/workdir-diagnostics.ts`（纯函数）；单测：`src/client/sync/workdir-diagnostics.test.ts`。

## 1. 缺陷现状（2026-12-12 实测行号，基线 HEAD `08e0093`）

用户实测「点『明细』只看到同一句状态文案」。三处同源，根因是**两种不同的失败被合成一类**：

| 位置 | 现状 | 后果 |
|---|---|---|
| `src/ui/sync-settings-view.ts:904-913`（合并点 `:908` 与 `:910`） | `workdirStateKey` 先 `error !== undefined → 'workdir.unknown'`，再 `facts === undefined → 'workdir.unknown'` | 「自检报错」与「自检结果还没回来」拿到**同一个键**，状态徽章与横幅都失去区分度 |
| `src/client/sync/WorkDirCard.tsx:91-95` | `alertSummary` 在 `stateKey === null` 时回落 `t('workdir.unknown')` | 横幅只说「读不出」，不说「还没回来 / git 报错」 |
| `src/client/sync/WorkDirCard.tsx:147-148`、`:154-157` | `detail === null` 回落 `t('workdir.unknown')`；`unreadableReason === null` 时 `reason` 行也回落同一句 | 弹窗里「路径」「origin」「原因」是同一句话的不同副本，零诊断信息 |

已修掉的部分（同域在飞改动，本次不改那两文件）：`workdirDetail()`（`sync-settings-view.ts:944-955`）已经能把
`{ facts }` 与 `{ error }` 分成 `facts` / `unreadable` 两支；`WorkDirCard` 的 unreadable 分支不再伪造 path/origin 两行。
**仍缺的**是「同一支内部再分层」：`unreadable` 只有一句 `reason`，没有 stage / 缺失字段清单 / 出口指向。

## 2. 新口径对照表（旧文案 → 新分类）

`buildWorkDirDiagnostics(input)` 返回判别联合，`stage` 八类互斥；`reasonKey` 每类一句自己的话，
**任何一类都不回落成 `workdir.unknown`**（单测逐条断言 `reasonKey !== 'workdir.unknown'`）。

| 输入 | 旧口径 | 新 `stage` | 新 `reasonKey` | 出口 `nextStep` | `hintKey` |
|---|---|---|---|---|---|
| `workDir === undefined` | 不渲染（`workdirDetail` → null） | 返回 `null`（与既有语义对齐） | — | — | — |
| `{}`（无 facts 无 error） | `workdir.unknown` | `probe-pending` | `workdir.diag.pendingReason` | `retryProbe` | — |
| `{ error }` | `workdir.unknown` | `probe-failed` | `workdir.diag.failedReason` | `retryProbe` | `workdir.unreadableHint`（内含「看 DSH 日志」） |
| `{ facts: { exists: false } }` | `workdir.missing` | `workdir-missing` | `workdir.diag.missingReason` | 无（首次同步才 clone） | — |
| `{ facts }` 缺 `exists` 或缺 `match` | 落进事实网格，字段靠 `??` 兜 | `facts-incomplete` | `workdir.diag.incompleteReason` | `retryProbe` | `workdir.unreadableHint` |
| `{ facts: { path: null/'' , exists: true } }` | 路径行显示「读不出工作副本状态」 | `facts-partial-path` | `workdir.diag.pathUnavailableReason` | `retryProbe` | `workdir.unreadableHint` |
| `{ facts: { origin: null, exists: true } }` | origin 行显示同一句 | `facts-partial-origin` | `workdir.diag.originUnavailableReason` | `retryProbe` | `workdir.unreadableHint` |
| `{ facts: { match: false } }` | `workdir.mismatch` | `workdir-mismatch` | `workdir.diag.mismatchReason` | `relink` | — |
| `{ facts: { match: true } }` | `workdir.match` | `workdir-ok` | `workdir.match`（复用结论键） | 无 | — |

判定的**优先级即顺序**：先问「自检有没有给出结论」（pending / failed），再问「结论里缺哪一段」
（missing 只由 `exists === false` 触发 → incomplete → partial-path → partial-origin），最后才是
`match` 的两种结论。这样「不存在」（`exists === false`）不会被误报成「读不出」，
「还没回来」也不会被误报成「不存在」。

同时每类都给出 `severity`（`ok` / `info` / `warn`）、`fields{path,origin,errorCode,missing}` 与
`detail`（已脱敏的错误原文）。`fields.missing` 只列**事实字段**（`path` / `origin`）——
自检成功时「没有错误码」不是缺失，不许拿它凑数。

## 3. 出口脱敏位置

出口只有一处：`makeDiag()` 是全部八类的唯一构造点，`path` / `origin` / `errorCode` / `detail`
在写入返回值前逐项过 `redact()`（`src/security/redaction.ts:161`，幂等，可安全重复套用）。

- 远端 URL userinfo（`https://oauth2:<token>@host/repo.git`）→ 密码段 `***REDACTED***`，用户名保留可读；
- URL query 里的 `token=` / `password=` / `api_key=` 等 → 值掩码；
- `field=value` / `field: value` / JSON 形态的敏感字段名（复用 secret-scanner 的 `isSensitiveFieldName`）→ 值掩码；
- 错误码本身也过一遍（`{ code: 'token=abc123' }` 这类畸形输入不得成为绕过通道）。

返回值结构里**没有任何 token / password 类字段**，脱敏后的文本只是展示副本；
单测用 `JSON.stringify(diag)` 整条 grep 假凭据（`ghp_…` / `sk-live-…`）证明零泄露。

## 4. 接线三行（交给共享文件作者「同步报错修复」落笔）

1. **调用点**：`src/client/sync/WorkDirCard.tsx:49`（`const stateKey = workdirStateKey(workDir)` 之后）新增
   `const diag = buildWorkDirDiagnostics({ workDir })`；`:91-95` 的 `alertSummary` 改用
   `t(diag.reasonKey)`（`diag === null` 时保留现有回落）；`:147-160` 的 unreadable 分支用
   `diag.reasonKey` + `diag.detail` + `diag.fields.errorCode` 渲染，缺失字段按 `diag.fields.missing` 逐项标缺；
   页脚按钮按 `diag.nextStep` 择一显示（`retryProbe` / `relink` / `reclone` 都是既有按钮，不新增）。
2. **函数签名**：`buildWorkDirDiagnostics(input: WorkDirDiagnosticsInput | null | undefined): WorkDirDiagnostics | null`，
   入参 `{ workDir?: { facts?: WorkDirFactsInput | null; error?: string | { message?; code? } } }`。
   纯函数：同步、无 I/O、不改入参、无新依赖（只 import `../../security/redaction.ts` 的 `redact`）。
3. **期望行为**：`workDir === undefined` → `null`（这一区不渲染）；`{}` → `probe-pending`；
   `{ error }` → `probe-failed`（`detail`/`errorCode` 有值，缺失项列在 `fields.missing`）；
   `paths/origin` 任一缺失 → `facts-partial-path` / `facts-partial-origin`，且**两者 `reasonKey` 不同**；
   正常匹配 → `workdir-ok`。任何返回文本都已过 `redact()`。

## 5. 需要新增的 i18n 键（zh / en，落到 `src/client/sync/sync-locales.ts`；本票不改该文件）

| 键 | 中文 | English |
|---|---|---|
| `workdir.diag.pendingReason` | 自检结果还没回来（首次加载中，或请求超时前） | The self-check has not returned yet (first load, or before the request times out) |
| `workdir.diag.failedReason` | 自检没跑完，这不是「工作副本不存在」，是没读到 | The self-check did not finish — this is not "no working copy", it is "nothing was read" |
| `workdir.diag.missingReason` | 本机还没有工作副本（首次同步时才会克隆） | No working copy on this machine yet (it is cloned on the first sync) |
| `workdir.diag.incompleteReason` | 自检只回了一部分字段，判断不了是否已跟随仓库地址 | The self-check returned only part of its fields, so it cannot tell whether the origin follows the repository address |
| `workdir.diag.pathUnavailableReason` | 自检回了数据，但没给出工作副本路径 | The self-check returned data but no working-copy path |
| `workdir.diag.originUnavailableReason` | 自检回了数据，但 origin 读不出（常见于空仓库或 .git/config 没有 remote） | The self-check returned data, but the origin is unreadable (often an empty repository or no remote in .git/config) |
| `workdir.diag.mismatchReason` | origin 仍指向旧地址，与当前配置的仓库地址不一致 | The origin still points at the old address, not the configured repository address |

出口键与 `workdir.match` 全部复用既有条目（`workdir.retryProbe` / `workdir.relink` / `workdir.reclone` /
`workdir.unreadableHint` / `workdir.match`），会话里不出现自造键。

## 6. 验证与 NOT VERIFIED

| 项 | 命令 | 结果 |
|---|---|---|
| 单测 | `node --test src/client/sync/workdir-diagnostics.test.ts` | 24 tests / 24 pass / 0 fail，exit 0 |
| 类型 | `npm run typecheck` | exit 0 |
| i18n 硬编码守卫（作用域 `src/client,src/ui`） | `$env:DCM_I18N_GUARD_SCOPE='src/client,src/ui'; node --test tests/i18n-hardcoded-guard.test.ts` | 17 tests / 17 pass，exit 0 |
| 仓库形状 | `node scripts/repo-shape.mjs` | `根条目 29 / 允许 29；OK`，exit 0 |
| 未用导出 | `npm run arch:unused` | exit 0，输出里无 `workdir-diagnostics` |
| 本文档 lint | `npx markdownlint-cli2 --no-globs "docs/evidence/sync-workdir-diagnostics.md"` | 0 issues，exit 0 |

全量 `npm run docs:lint` / `node scripts/check-doc-links.mjs` 当前 exit 1，但失败项全在
`docs/plans/2026-12-08-ui-rebuild/**`（他人未提交内容：MD022/MD032/MD047/MD009 与 `https://github.com/you/dsh-config.git` 404），
与本文档无关；本文档单文件 lint 为 0 issues。

**NOT VERIFIED**

1. **真实界面渲染未验**：本票只交付纯函数与单测，`WorkDirCard.tsx` 的接线由「同步报错修复」落笔；
   接线后需在同步页制造一次「工作副本自检失败」再点「明细」，确认不再出现同一句话两遍。
   验法：临时把 `workDir` 状态改成 `{}` / `{ error }` 两态各渲染一次。
2. **新增 i18n 键未落库**：7 个 `workdir.diag.*` 键此刻不在 `sync-locales.ts` 里，接线前调用方拿到的是原始键名。
   验法：落地后重跑 `$env:DCM_I18N_GUARD_SCOPE='src/client,src/ui'; node --test tests/i18n-hardcoded-guard.test.ts`
   与同步页手工切中/英。
3. **错误码提取是启发式**：`code=` / `(code: ENOENT)` / `errno EPERM` 三类形态可提取；
   git 只给自由文本（如 `fatal: unable to access …`）时 `fields.errorCode` 为 `null`，`detail` 仍保留原文。
   验法：接真机失败样本后核对一条真实 stderr 的提取结果。
4. **未跑 `npm run build`**：本票没有新增 import 方（模块尚未接线）、也没有动 client bundle 相关产物，
   按纪律不 build；接线落地后由改动方按 `npm run build` → `src/client/bundle-selfcontained.test.ts` 复验。
