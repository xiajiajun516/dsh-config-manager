# 工作副本「读不出」诊断条目（SYNC-DIAG-01）

> 本文件是**证据/经验**：缺陷定位、覆盖矩阵、脱敏出口、验证与 NOT VERIFIED 项。
> 规则本体在 `AGENTS.md`（安全不变量「脱敏在出口」）与 `docs/architecture/client-ui-rules.md`（文案走 i18n 键）。
> 交付形态：**只有一份实现** —— `workdirDetail()`（`src/ui/sync-settings-view.ts`），本票把诊断粒度并进它的返回形状；
> 原先另起的 `src/client/sync/workdir-diagnostics.ts` 及其单测**已删除**（`git rm`，同批提交），不留第二份平行判定。

## 1. 扩前是什么形状（已提交 `442157d2` 的 Bug B 修复）

`workdirDetail()` 把「自检失败」从事实网格里分了出来，但**一支只有一句话**：

| 分支 | 扩前返回 | 覆盖 | 缺 |
|---|---|---|---|
| `facts` | `{ kind:'facts', facts: F }` | 有事实就渲染网格 | 不知道「有事实但字段不全」（path 缺失 / origin 缺失 / exists 或 match 未给）该怎么表达 |
| `unreadable` | `{ kind:'unreadable', reason: string \| null }` | 有 error 就给宿主原文 | 「还没回来」与「报错了」共用一支，`reason === null` 时界面回落 `workdir.unknown`，两种失败又合成同一句 |
| `null` | 无信息 | 非 git 通道 / 未配置 | — |

于是用户看到的仍是同一句状态文案的两种复制：明细里「路径」「origin」都靠 `?? t('workdir.unknown')` 兜。

## 2. 扩后覆盖矩阵（八类 stage 互斥）

`workdirDetail()` 两支都新增 `stage` / `fields` / `nextStep`（`src/ui/sync-settings-view.ts:1071`）：

| 输入 | stage | fields.missing | nextStep（只指既有入口） |
|---|---|---|---|
| `{}`（无 facts 无 error）、`{ facts: undefined }`、空/空白 error | `probe-pending` | `['path','origin']` | `workdir.retryProbe` + hint `workdir.unreadableHint` |
| `{ error: '...' }` | `probe-failed` | `['path','origin']` | 同上 |
| `{ facts: { exists: false } }` | `workdir-missing` | 缺的照列（通常 `['origin']`） | `none`（首次同步才 clone，不给破坏性出口） |
| `{ facts }` 缺 `exists`、或字段齐但缺 `match` | `facts-incomplete` | 按实缺 | `workdir.retryProbe` |
| `{ facts: { exists: true, path 缺/空 } }` | `facts-partial-path` | `['path']` | `workdir.retryProbe` |
| `{ facts: { exists: true, path 有, origin: null } }` | `facts-partial-origin` | `['origin']` | `workdir.retryProbe` |
| `{ facts: { ..., match: false } }` | `workdir-mismatch` | `[]`（齐全） | `workdir.relink` |
| `{ facts: { ..., match: true } }` | `workdir-ok` | `[]` | `none` |

判定顺序即优先级：先「自检有没有结论」（pending / failed），再「结论里缺哪一段」（missing 只由 `exists === false` 触发 →
incomplete → partial-path → partial-origin），最后才是 `match` 的两种结论。**「不存在」不会被说成「读不出」，「还没回来」也不会被说成「不存在」。**

两种「读不出」的文案键**不同**：`probe-pending → workdir.diag.pendingReason`（一句自己的话）；
`probe-failed → workdir.reason`（既有标签）+ 宿主原文（已脱敏）。任何一类都不回落成 `workdir.unknown`。

## 3. file:line 证据（2026-12-12 实测）

| 位置 | 内容 |
|---|---|
| `src/ui/sync-settings-view.ts:1071` | `export function workdirDetail<F>(...)`：唯一判定入口 |
| `src/ui/sync-settings-view.ts:949` | `WorkdirDiagStage` 八类联合 |
| `src/ui/sync-settings-view.ts:978` | `WorkdirNextStep`：`entry`/`key` 都是**字面量联合**，拼错或指向不存在的按钮在 typecheck 阶段就红 |
| `src/ui/sync-settings-view.ts:1029` | `readWorkdirFacts`：展示副本（path/origin 过 `redact`）+ `missing` + 布尔字段的运行时读取（脏值退化 null，不抛） |
| `src/ui/sync-settings-view.ts:1047` | `workdirFactsStage`：stage 判定顺序 |
| `src/ui/sync-settings-view.ts:1057` | `workdirFactsNextStep`：出口映射（mismatch → relink，其余按需重探） |
| `src/ui/sync-settings-view.ts:18` | 引入既有 `redact`（与 `rollback-view.ts` / `session-inventory-view.ts` 同一做法） |
| `src/client/sync/WorkDirCard.tsx:95` | 横幅优先给真实原因 / 该支自己的句子 |
| `src/client/sync/WorkDirCard.tsx:159` | 明细「读不出的原因」：`unreadableReason ?? t(detail.reasonKey)` |
| `src/client/sync/WorkDirCard.tsx:170-183` | 路径 / origin 行按 `detail.fields` 渲染，缺哪项说哪项 |
| `src/client/sync/WorkDirCard.tsx:199` | 重探按钮由 `detail.nextStep.entry === 'retryProbe'` 驱动（字段没读全也能就地重探） |
| `src/client/sync/sync-locales.ts:75,78,79`（zh）/ `:877,880,881`（en） | 新增 3 键 |

## 4. 出口脱敏

- `readWorkdirFacts()` 里 path / origin 的**展示副本**过 `redact()`（远端 URL 的 userinfo、`token=` 一类 query 掩码），
  `facts` 原文原样带出（诊断函数不改数据源，调用方仍可读原始字段）。
- unreadable 支的 `reason` 是宿主原文，返回前同样过 `redact()`；`WorkDirCard` 渲染前再套一层（幂等，不变形）。
- 返回形状里没有任何 token / password 类字段；单测用 `JSON.stringify(detail.fields)` 整条 grep 假凭据（`ghp_…` / `sk-live-…`）证明零泄露。

## 5. 相对原 goal 仍缺的类（诚实列出）

1. **错误码字段没进形状**：宿主 `workDir.error` 就是自由文本字符串（`sync-api.ts` 的 `{ error: string }`），
   没有可依赖的 `code` 字段；本票不凭空造一份「从 stderr 猜 code」的启发式（那会变成第二个判定源）。
   要做需宿主侧先回结构化错误（跨端改动，未在本票范围）。
2. **`facts-incomplete` 没有独立句子**：它与 pending/partial 共用 `workdir.retryProbe` 出口，界面显示事实网格 + 重探按钮；
   没有为它单独加一句文案（避免为不常见形态增键）。
3. **`severity` 未加**：徽章语义仍由既有 `workdirStateKey` / `workdirStateBadgeKind` 决定，未在这支里重复一套色档判定。

## 6. 验证（真实退出码）

| 项 | 命令 | 结果 |
|---|---|---|
| 归并前基线（删掉平行模块后） | `node --test src/ui/sync-settings-view.test.ts` | 44 pass / 0 fail，exit 0 |
| 归并前基线（删掉平行模块后） | `node --test "src/client/sync/*.test.ts"` | 365 pass / 0 fail，exit 0 |
| 扩形状后 | `node --test src/ui/sync-settings-view.test.ts` | **50** pass / 0 fail，exit 0（+6 条） |
| 扩形状后 | `node --test "src/client/sync/*.test.ts"` | **366** pass / 0 fail，exit 0（+1 条 WorkDirCard 渲染守卫） |
| 类型 | `npm run typecheck` | exit 0 |
| i18n 硬编码守卫（`src/client,src/ui` 作用域） | `$env:DCM_I18N_GUARD_SCOPE='src/client,src/ui'; node --test tests/i18n-hardcoded-guard.test.ts` | 17 pass，exit 0 |

新增用例覆盖：八类 stage 互斥（`new Set(stage).size === 8`）、两种「读不出」键不同且都不是 `workdir.unknown`、
`missing` 只列事实字段（齐全时为 `[]`）、出口键只可能 `workdir.retryProbe` / `workdir.relink`、
展示副本脱敏而 `facts` 原文不动、`facts` 传脏值退化成 `probe-pending` 不抛异常。

## 7. NOT VERIFIED

1. **真机界面未验**：`WorkDirCard` 的渲染分支已改，但没有在运行中的 profile 里制造一次真实自检失败再看弹窗。
   验法：同步页连续两次触发 workdir 自检（一次 `{}` 未回、一次 `{ error }`），对比明细里的两句话与出口按钮。
2. **英文界面未实机验收**：3 个新键的英文值已落 `sync-locales.ts:877-881`，未在 UI 切语言实测。
3. **未跑 `npm run build`**：本批改动在 `src/ui` + client 渲染 + 字典，未验证产物；接线后按纪律
   `npm run build` → `src/client/bundle-selfcontained.test.ts` 复验。
