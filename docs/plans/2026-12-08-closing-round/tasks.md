# 任务分解（2026-12-08 收尾第一轮）

## 批 1 · 导出修复（history-A1 / A6 / A3 / A2）

**根因**：`handleExport` 拿到 `{ok, generatedAt, text}` 后不读返回值、不建 blob，只 `toast.ok`；导出请求参数漏 `recent`/`query`；`list()` 零参数。

**文件作用域**（只许动这些）

- `src/client/history/HistoryPanel.tsx`
- `src/client/history/history-api.ts`
- `src/routes/history.ts`
- `src/client/sync/history-model.ts`
- `src/client/locales/history.ts`（如需新文案键）
- 对应 `*.test.ts`

**禁碰**：`src/client/ConfigManagerSection.tsx`、`CHANGELOG.md`、`docs/evidence/README.md`

**验收**

1. 导出 JSON / Markdown 都产生真实文件（Blob + `a[download]` + 文件名含时间戳）
2. 导出参数带 `recent` / `query`，与屏幕所见一致
3. `list()` 传上限，且 `total`/`scanned`/`limit` 至少有一个渲染点（告诉用户「窗口 ≠ 全量」）
4. 失败路径：导出失败要落 `ErrorBanner`，不能只 toast

**基线红证要求**：贴 `HistoryPanel.tsx:142-156` 改前代码 + `node --test tests/route/history-export-route.test.ts` 改前输出

---

## 批 2 · 档案删除修复（env-P07）

**根因**：删除按钮无运行判据（`EnvironmentPanel.tsx:722-728`）+ 路由前置 `instanceRunning`（`routes/profiles.ts:214`）+ 当前行不渲染停止按钮（`:468`）⇒ 无路可走。

**文件作用域**

- `src/client/environment/EnvironmentPanel.tsx`
- `src/routes/profiles.ts`
- `src/ui/dsh-profiles-view.ts`
- `src/client/locales/profiles.ts`（如需新文案键）
- 对应 `*.test.ts`

**禁碰**：`src/client/ConfigManagerSection.tsx`、`src/core/restore.ts`、`CHANGELOG.md`、`docs/evidence/README.md`

**验收**（三选一，优先第 1 种）

1. 当前行也给「停止」入口（`record.current` 时渲染停止而非不渲染），删前可停
2. 删除确认框在「有实例在跑」时给「先停止」联动按钮
3. 路由允许「删除当前档案」时先自动停（需明确这是不是产品想要的）

**硬约束**：不许放宽路由前置直接允许删在跑实例——那是数据风险。

**基线红证要求**：贴 `EnvironmentPanel.tsx:468` 的 `!record.current &&` + `routes/profiles.ts:214` 的 `instanceRunning` 判据 + 改前 `node --test src/ui/dsh-profiles-view.test.ts` 输出

---

## 批 3 · 写盘互斥修复（env-I11）

**根因**：`withRecoveryWrite` 无在飞检查；12 个 `WRITE_KEY` 共用单槽；各按钮只 disabled 自己的 key。

**文件作用域**

- `src/client/recovery/use-recovery-write.ts`
- `src/client/run-store.ts`
- `src/client/recovery/RecoveryPanel.tsx`
- 对应 `*.test.ts`

**禁碰**：`src/client/ConfigManagerSection.tsx`、`CHANGELOG.md`、`docs/evidence/README.md`

**验收**

1. 任一 key 在飞时，其他 key 的写按钮也 disabled（全局互斥）
2. 晚到的 `finally` 不抹掉新动作的槽（现有 key 校验保留）
3. 单测覆盖：并发两写只允许一个

**基线红证要求**：贴 `use-recovery-write.ts:15-31` + `run-store.ts:1904-1906` 改前代码 + 改前 `node --test src/client/recovery/use-recovery-write.test.ts` 输出

---

## 共同纪律

- 改前：`node "$env:USERPROFILE\.dsh\scripts\git-checkpoint.mjs" snapshot "<这一步>"`
- 完成前：commit（只 `git add` 本批文件，**禁 `git add -A`**，绝不 push）
- 验证：`npm run typecheck` → 本批相关 `node --test <单文件>`；**不要跑全量 `npm test`**（57 条他人在飞会让结果不可归因）
- 新增代码禁中文字符串字面量（i18n 守卫）；文案进字典
- CHANGELOG 由队长统一写，成员在报告里给建议条目文本
