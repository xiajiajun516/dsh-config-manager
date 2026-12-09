# env「状态带 `.p-band`」最小方案（env 唯一还能进门的路）

> 依据：`night-env.md` §十五/§二十（`.ev-body` 口径实测）。`env-health` 现状 **14.96 %**，其中 band 缺位占 **5.7 pp 面积**。
> 本文件只做方案，不改任何代码/CSS。

## 1. band 是什么（稿的两态，逐字取）

| | `env-health`（正常） | `env-health-attention`（有事态） |
| --- | --- | --- |
| 容器 | `.p-band` **542×33**，`data-tone="ok"` | `.p-band` **542×38**，`data-tone="alert"` |
| 左侧圆点 | `.sy-dot`（无 danger 修饰） | `.sy-dot.sy-dot-danger` |
| 主句 | 「本机状态正常：没有待处理的恢复事项」 | 「有 4 件事需要处理：3 条事故 · 1 个残留锁 · 安全模式 · 1 个中断复制残留」 |
| 右侧 | `.p-band-meta`「上次体检 03:00」 | 链接 `.ev-link`「去处理」 |
| 结构 | 圆点 + 文本 + spacer + 元信息 | 圆点 + 文本 + spacer + 可点链接 |

band 是**纯展示行**：两态只有 tone / 圆点配色 / 文案 / 右侧元素不同，没有任何容器嵌套。

## 2. 数据从哪来（grep 证据，不猜）

`HealthCards` **已经持有** `recoveryApi`（`HealthCards.tsx:29` 形参、`:20` 类型 `LayoutRecoveryApi`，已在用它拉 `layoutRepairSessions` / `sessions` / `rollbackPoints`）。而 `LayoutRecoveryApi = RecoveryPort & Partial<…>`（`recovery-api.ts:75`），`status()` 就在 `RecoveryPort` 上 —— **不需要新增 API、不需要改契约**。

| band 要的字段 | 现成来源 | 状态 |
| --- | --- | --- |
| 正常 / 有事态 | `toRecoveryView(status).state`（`NORMAL` / `RECOVERY_REQUIRED` …）与 `recoveryRequired` | ✅ 已有 |
| 事故条数（3 条） | `status.incidents.length` | ✅ 已有 |
| 残留锁（1 个） | `status.lock.attention === true` | ✅ 已有 |
| 安全模式 | `status.safeMode.blocked` / `safeModeStuck` | ✅ 已有 |
| 中断复制残留（1 个） | `status.incompleteCopies.length`（另有 `incompleteCopiesUnreadable` 表示读不到） | ✅ 已有 |
| 合计「4 件」 | 上面四类的和（纯函数算） | ✅ 可派生 |
| **「上次体检 03:00」** | **无**：coverage/disk/recovery 三个视图模型里都**没有**任何「本次体检时刻」字段（`grep generatedAt\|scannedAt\|timestamp` 在 `coverage-audit-view.ts` 0 命中） | ❌ **无数据源** |

**结论**：band 的四类计数全部现成；**右侧「上次体检 03:00」在实现里没有数据源** —— 建议**不渲染这一段**（不是加字段）：加时间戳要动 API 契约，为一个装饰性元信息不值。

## 3. 最小实现（改 2 处 + 1 组 CSS）

| # | 改哪 | 内容 | 量 |
| --- | --- | --- | --- |
| 1 | `src/ui/recovery/recovery-view.ts`（或同层纯函数文件） | 新增 `healthBandView(status)`：返回 `{ tone: 'ok'\|'alert', toneKind, parts: {incidents, lock, safeMode, incomplete}, actionable }`，**只做归类，不出文案**（文案键留给字典） | +1 纯函数 + 单测 3 例（全绿 / 单类 / 读不到残留） |
| 2 | `src/client/environment/maintenance/HealthCards.tsx` | ① 在现有 `Promise.allSettled` 里加第 5 路 `recoveryApi.status()`（同一批，不新增请求轮次）；② 在 `<div className={css.metricGrid}>` **之前**渲染一个 `<div className={css.band} data-tone={…}>`，内含 `StatusDot` + 主句 + 右侧链接（alert 态才给「去处理」，点击 = `onOpen('layout')` 或切维护页） | +1 渲染单元（约 12 行 JSX） |
| 3 | `config-manager.module.css`（**工兵写**） | 新类 `.envPage .band`：高度 33/38、圆角、`color-mix` 底色（ok/alert 两档）、字号 12.5/行高 18.75、圆点对齐、链接色 —— 具体值从稿 `.p-band` 折叠表取（`style-diff` 的 ring 已有） | +8~10 条声明 |

**不需要**：新 API、新契约、新的跨屏共用组件。

## 4. 预期（推算，附算法）

- band 面积 33/582 = **5.67 pp**；该区域现在 **99.7 % 不同**（§二十实测）。
- 注入「33px 空白占位」实测只降 **0.41 pp**（14.96 → 14.55）⇒ **差的不是位移，是 band 自己的像素**（位移已经把下方内容对齐了）。
- 故 band 与稿对齐度取 0.8~1.0：**收 4.5~5.7 pp** → `env-health` **14.96 → 9.3~10.5 %**。
- 注意右侧「上次体检」无数据会留空 ⇒ 对齐度取 0.85 更现实 → **约 10.1 %，可能刚好卡在门线上**。
- **标：推算**。实现后须用 `pixel-diff.mjs --screen env-health --clip .ev-body` 实测（脚本已入仓）。

## 5. 风险

| 风险 | 说明 | 归属 |
| --- | --- | --- |
| band 不是跨屏共用 | 稿只有 `env-health` / `env-health-attention` 两屏画 band，其余 10 屏没有 ⇒ 不会波及别的屏 | 无 |
| 与维护页 `statusLine` 语义重复 | `RecoveryPanel` 已有 `<div className={statusLine + recoveryEmptyBar}>` + `t('recovery.empty')`「暂无需要处理的恢复事项。」——**同一件事的另一种表达**。补 band 后会出现两处 | **产品/交互决定**：band 只在健康段、statusLine 只在维护页，还是合并 |
| 右侧时刻缺数据 | 不加字段 ⇒ 右侧留空或只放「去处理」链接（alert 态本来就只有链接） | 已定：不加字段 |
| 只补 band 不够 attention | attention 还要待办块（见 §6） | 结构 |

## 6. `env-health-attention` 17.04 % 分解（与 env-health 同格式）

| 项 | 面积 pp | 实测/依据 | 性质 | CSS 能收 |
| --- | ---: | --- | --- | --- |
| 缺 `.p-band`（38 px） | **5.72** | 稿实测 38/664；该区现状 99.7 % 差 | **结构** | ❌ |
| 缺待办块 `.p-todo`（161 px，4 行） | **24.25（上界）** | 稿实测 161/664；实现完全无此块 | **结构** | ❌ |
| 卡栅格区残差（文本 + 字体度量） | ≈7 | 类比 env-health 的 8.2 × 该屏面积占比 | **内容** | ❌（env-health 已证天花板 0.14 pp） |
| 分段行 / 间隙 / 其他 | ≈1 | 余量 | CSS 微 | 部分，实测累计 0.03 pp |
| **合计** | — | **实测 17.04 %** | — | **≈0.03 pp** |

> 24.25 pp 是**面积上界**，不是可加收益：attention 实测总差 17.04 % 就说明缺失块与位移、重叠互相抵消，实际收益必须实现后测。

**attention 靠什么降**：
1. 只补 band → 推算 **17.04 − 5.7 ≈ 11.3 %**（仍不达标）；
2. 再补待办块（4 行 + 卡头）→ 推算 **8~10 %**（上界 24 pp，实际取决于行内容与稿一致性）；
3. **要进门必须两件一起做**，单独补 band 不够。

## 7. 结论（给明天排队用）

- band 是 env 里**性价比最高的一处结构补件**：不动契约、不加 API、只动 1 个 tsx + 1 个纯函数 + 一组作用域 CSS，`env-health` 推算落到 **9.3~10.5 %**（有进门的可能，但有 0.1~0.5 pp 的风险卡在门线）。
- **attention 单靠 band 进不了门**，还要待办块；两件都做才可能到 8~10 %。
- band 与维护页 `statusLine` 的**语义重复**需要一句产品决定（我不擅自动）。

## PASS / FAIL / NOT VERIFIED

- **PASS**：band 两态结构与文案逐字取证 · 四类计数全部映射到现成 `recoveryApi.status()`（含 `HealthCards` 已持有该端口的证据）· 「上次体检」无数据源（grep 0 命中）· 最小实现三处改动点明确 · 预期给出算法与实测锚点（占位注入 0.41 pp）· attention 分解表齐
- **FAIL**：无
- **NOT VERIFIED**：① 补 band 后的真实百分比（本轮只推算，未实现）· ② band 对齐度 0.8~1.0 是假设，需要用实现后的实测收敛 · ③ 待办块的实际收益（面积上界 24 pp，不可加）

## 8. 追加（同一轮）：纯函数已写、两种渲染的精确推算

### 8.1 `healthBandView()` 已落地，**零行为变化**

| 项 | 内容 |
| --- | --- |
| 位置 | `src/client/recovery/recovery-view.ts`（与 `toRecoveryView` 同文件）。**没放 `src/ui/`** 的原因：`src/ui/` 没有 recovery 目录（14 个流程目录是既定分类），而 recovery 的纯视图模型本来就在 `client/recovery/recovery-view.ts`，同目录已有测试；新开第 15 个目录会违反 `AGENTS.md` 的目录约定 |
| 输入 / 输出 | `RecoveryStatus \| null \| undefined` → `{ tone: 'ok' \| 'alert', categories, issues, actionable }` |
| 文案 | **函数里不拼任何字符串**（i18n 硬编码守卫会拦）；`issues` 给渲染层，句子由字典键拼 |
| 口径关键 | 稿「有 **4** 件事需要处理」= **类别数**（事故 / 残留锁 / 安全模式 / 中断复制），不是 3+1+1+1=6 条 —— 函数返回 `categories`（类别）与每类条数两套数 |
| 读不到 ≠ 没有 | `incompleteCopiesUnreadable` 为真时算**一类**事项，且**不把条数写成 0** |
| 旧宿主兼容 | 缺 `lock` / `safeMode` 字段 → 不误报（`lock=false`、`safeMode=false`），`null`/`undefined` 入参 → `tone:'ok'` |
| 单测 | **+5 例**（全绿 / 稿的有事态 4 类 / 四类各自单测 / 读不到 / 旧宿主缺字段）：`recovery-view.test.ts` **26 pass / 0 fail** |
| 是否接渲染 | **没接**：`HealthCards.tsx` 一行未动，`typecheck` 0、`build` 0，零行为变化 |

### 8.2 两种渲染的推算（含 band 右侧那段的实测面积）

先量清楚：稿 health 的 band 是 **542×33**（占 body 582 高 = **5.67 pp**），右侧 `.p-band-meta`「上次体检 03:00」宽 **80 px = band 宽的 14.8 % ⇒ 0.84 pp**；主句 213 px。
（attention 态 band 是 542×**38** = **6.53 pp** —— 修正 §6 里写的 5.72，那是按 664 算的旧值。）

| 渲染方案 | band 区对齐度（假设） | 可收 | `env-health` 推算落点 |
| --- | ---: | ---: | ---: |
| **完整渲染**（圆点 + 主句 + 右侧「上次体检」） | 0.90 | 5.67 × 0.90 = **5.10 pp** | **≈ 9.86 %**（进门） |
| **省略右侧**（只渲染圆点 + 主句 + spacer） | 0.75（0.90 − 0.148） | 5.67 × 0.75 = **4.25 pp** | **≈ 10.71 %**（差 0.7 pp，门外） |

对齐度 0.90 的依据：band 是纯展示行（底色/圆角/字号/圆点都能按稿写），剩下的差只在字形位置；参照 `sync-settings` 那条 `min-height` 单独就换来 13.5 pp 的经验，容器/盒模型类改动兑现率高。

**与实测锚点的一致性**：只注入「33 px 空白占位」时实测 14.96 → **14.55**（只收 0.41 pp）—— 因为那一段仍是空白、不是 band；这正说明**收益来自 band 自己的像素，不是位移**，与上表「5.1 / 4.25 pp」不矛盾。

### 8.3 给明天的结论

- **不扩契约也能进门**（推算 9.86 %），前提是右侧那段**要么不渲染、要么能拿到时刻**。
- 只渲染左侧 → **10.71 %**，差 0.7 pp 卡在门外 ⇒ **要不要为「上次体检 03:00」加字段，直接决定这屏能不能过 10 %**。加字段 = 动 API 契约（三选一里最贵的那档），而这个时刻**是装饰性元信息**（`grep generatedAt|scannedAt|timestamp` 在 coverage 视图 0 命中）。
- **建议**：先按「省略右侧」实现（不扩契约），实测若确实落在 10.7 %，再拿这个 0.7 pp 去申请扩字段 —— 用实测数字申请，比现在拍板合理。
- attention 侧不受影响：它的 band 右侧本来就是链接「去处理」（38 px，7.0 % ⇒ 0.46 pp），**不需要任何新数据**，完整可渲染。
