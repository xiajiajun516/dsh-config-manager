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

---

## 第二轮（2026-12-08 夜）：不需要产品决策的 6 条

> 第一轮修完 6 条后，按「用户可感知 + 不需要裁决」再取 6 条。需要产品决策的（首页 A1 五个附注键、产物库 A3 补还是删、首页 C 的 DESIGN.md 漂移）本轮不做。

### 批 4 · 环境页错误文案（env-P01 / P02）

**根因**

- P01：`dsh-profile-manager.ts:346` 抛 `copyFailed: <原因>`，但 `locales/profiles.ts` 无该键、`EnvironmentPanel.tsx:80` 的 `ERROR_CODES` 也不含 ⇒ 用户看到「操作失败：copyFailed: EACCES…」
- P02：`locales/profiles.ts:147` 的「档案仍在磁盘上」真实路径不可达 —— manager 抛的是裸 OS 错误，而 `profileErrorText` 靠 `message.includes(code)` 匹配，永远匹配不上 ⇒ 用户看到 `EPERM…` 不知道档案还在盘上

**文件作用域**

- `src/client/environment/EnvironmentPanel.tsx`
- `src/client/locales/profiles.ts`
- `src/profiles/dsh-profile-manager.ts`
- 对应 `*.test.ts`

**验收**

1. 复制失败显示中文可读文案（含「已回滚」语义），不再是英文码原文
2. 删除失败显示「档案仍在磁盘上」+ 原因，不再裸 `EPERM`
3. 错误码表与字典键一一对应，无孤儿键

**基线红证**：贴 `dsh-profile-manager.ts:346` 的 `copyFailed` 抛出点 + `locales/profiles.ts` 无该键的 grep 结果 + `profileErrorText` 的 `includes` 匹配逻辑

---

### 批 5 · 环境页假报与静默（env-I08 / I12）

**根因**

- I08：`RecoveryPanel.tsx:434` 只看 `res.ok`，`ok=true, removed=false` 时仍弹「已回收」
- I12：`RecoveryPanel.tsx:284-287` 两个 rejection 是空函数 ⇒ crash/rescue 查询失败静默，两块整块消失，与「确实没崩溃」完全同形

**文件作用域**

- `src/client/recovery/RecoveryPanel.tsx`
- 对应 `*.test.ts`

**硬禁**：`src/client/recovery/recovery-view.ts` 与 `recovery-view.test.ts` **正在被别人改**（`M`），绝对不碰。若修法必须动它们 → 停手报队长。

**验收**

1. `removed=false` 时不再说「已回收」，改为「未回收 + 原因」
2. crash/rescue 查询失败落可见错误（`actionError` 或独立标志），不再静默消失
3. 「读不到」与「确实没有」在界面上可区分

**基线红证**：贴 `RecoveryPanel.tsx:434` 与 `:284-287` 改前原文

---

### 批 6 · 磁盘卡遗留数据 + 历史损坏条目（env-D01 / history-A8）

**根因**

- D01：`disk-usage-view.ts:194-206` 的 `legacyRows` + `core/disk-usage.ts:122` 的 `LEGACY_DATA_DIRS` 都算好了，但 `DiskUsageCard.tsx:167-249` 只渲染 `vm.rows`，`vm.legacy` 零读取 ⇒ 用户看到「总计很小但磁盘在涨」
- A8：`HistoryPanel.tsx:266-273` 只渲染 `corrupted` 计数，不列文件名、无清理动作 ⇒ 知道有坏文件但不知道是哪些

**文件作用域**

- `src/client/environment/maintenance/DiskUsageCard.tsx`
- `src/ui/disk-usage-view.ts`
- `src/client/history/HistoryPanel.tsx`
- 对应 `*.test.ts`

**验收**

1. 磁盘卡显示遗留数据行（`dataDir/checkpoints` 这类），并入合计或单独成组并说明「不随清理删除」
2. 历史页列出损坏条目文件名，至少能定位
3. 两处都不许把「读不出」显示成 0

**基线红证**：贴 `DiskUsageCard.tsx` 只渲染 `vm.rows` 的片段 + `HistoryPanel.tsx:266-273` 改前原文

---

### 第二轮共同纪律

同第一轮：snapshot → 只 `git add` 本批路径 → 禁 `git add -A` / 绝不 push / 禁 reset·checkout·clean → 验证跑 `npm run typecheck` + 本批 `node --test` → 不跑全量 `npm test`。

**新增一条**：完成前必须跑 `npm run arch:check`。第一轮批 1 漏跑这条，引入了循环依赖（`client-types → history-api → history-model → client-types`），到队长验收才发现。

---

## 第三轮（2026-12-08 深夜）：6 条，全部避开在飞文件

> 在飞不能碰：`recovery-view.ts`、`recovery-locales.ts`、`recovery-view.test.ts`、`ConfigManagerSection.tsx`。
> 因此 I01（救援定位）、I05（事故排序）、I09（SAFE MODE 细节）、about-A1（弹窗双实例）本轮全部跳过。

### 批 7 · 环境页四件（invalidNameInput / P03 / P06 / P10）

**文件作用域**：`src/client/environment/EnvironmentPanel.tsx`、`src/client/locales/profiles.ts`、`src/routes/profiles.ts`、`src/ui/dsh-profiles-view.ts` + 对应 `*.test.ts`

1. **`invalidNameInput` 漏项**：`DshProfileErrorCode` union 里有它，`ERROR_CODES` 没有（只有 `invalidName`）⇒ 补表 + 补字典键。与批 4 的 P01 同类。
2. **P03 版本风险徽章整列沉默**：`routes/profiles.ts:79` 回传 `currentSessionFormatVersion`，客户端从不读，改用档案行自己的 `sessionFormatVersion`（值来自该档案的 `node_modules`）⇒ 当前档案没装依赖时基准恒 null，整列不显示风险。改用路由回传的基准。
3. **P06 外部实例端口是死文本**：`routes/profiles.ts:41-47` 心跳来源的 `url` 硬编码 `null`，卡片只在 `url !== null` 时给「打开」⇒ 「:3277 · 外部实例」既不能打开也不能复制端口。至少给端口复制。
4. **P10 详情里的档案目录无复制按钮**：`EnvironmentPanel.tsx` 的 `dir` 只有 mono 文本，同页其它可复制文本都有 `CopyButton` ⇒ 补一个。

**基线红证**：贴 `ERROR_CODES` 数组（无 `invalidNameInput`）、`routes/profiles.ts:41-47` 的 `url: null`、详情里 `dir` 的 mono 片段。

### 批 8 · 关于页三条（A2 / A3+A4 / A6）

**文件作用域**：`src/client/about/AboutPanel.tsx`、`src/client/about/about-locales.ts` + 对应 `*.test.ts`

1. **A2「已更新到 vX，待重启」只活在组件 state**：关面板即丢，重开再检查会再弹「立即更新」，再点安装走一遍注定失败的路径。改成能跨挂载保留（同页其它状态怎么存的就怎么存，别新造机制）。
2. **A3/A4 CLI 命令无复制按钮**：安装命令（约 60 字符）+ 4 条 CLI 命令都只是文本。补 `CopyButton`（本页已在环境信息与升级命令用过两次，照现有用法）。
3. **A6「检查更新」不显示上次检查时间、也不说明是否来自缓存**（`force=false` 走宿主 10 分钟缓存）⇒ 显示检查时间与来源。

**基线红证**：贴 `AboutPanel.tsx:58-59`（`updated` 状态定义）、`:240-248`（无 CopyButton 的命令块）、`:198-206`（检查更新按钮无时间显示）。

### 批 9 · 类型缺口 + 回滚上限（reason / D10）

**文件作用域**：`src/ui/types.ts`、`src/client/recovery/RecoveryPanel.tsx`、`src/client/recovery/RollbackCard.tsx`、`src/ui/rollback-view.ts` + 对应 `*.test.ts`

1. **`RecoveryLockRecoverResult` 缺 `reason`**：宿主拒绝分支回传（`recovery-orchestrator.ts:516`），客户端类型没声明，批 5 只能用 `as ... & { reason?: unknown }` 硬读。补进类型，去掉 cast。
2. **D10 回滚留存上限用编译期常量**：`RollbackCard.tsx` 用 `ROLLBACK_MAX_POINTS_*` 写死「每会话 20 / 全局 50」，而宿主 `rollback-view.ts:379-384` 回传真实 `maxRecords/maxRecordsPerSession/maxGuards` ⇒ 宿主调过上限时用户按错数字删回滚点。改用宿主回传值，缺省回落常量。

**基线红证**：贴 `ui/types.ts` 的 `RecoveryLockRecoverResult` 定义（无 `reason`）+ 批 5 的 cast 行 + `RollbackCard.tsx` 用常量的片段。

### 第三轮共同纪律

同前两轮，另加两条：

- **提交前必须 `git diff --cached --name-only` 核暂存面**（`src/index.ts` 事故：别人的 `git add` 会跨进程留在索引里）。
- 完成前必跑 `npm run arch:check`。
