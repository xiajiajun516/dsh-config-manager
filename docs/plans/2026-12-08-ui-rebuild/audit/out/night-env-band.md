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

## 9. 接入清单（给工兵照抄；本轮不写渲染代码）

> 依据：§2 数据源、§8 推算。所有行号取 HEAD `14f91872` 的 `HealthCards.tsx` / `RecoveryPanel.tsx`。

### 9.1 `HealthCards.tsx` 的确切改动（4 处）

| # | 位置 | 改什么 |
| --- | --- | --- |
| 1 | L45 旁（`const [cards, setCards] = useState…` 之后） | `const [band, setBand] = useState<HealthBandView \| null>(null)` |
| 2 | L56 `const rollbackFn = …` 之后、L57 `Promise.allSettled([` 里**加第 5 路** | `call(recoveryApi.status === undefined ? undefined : () => recoveryApi.status.call(recoveryApi))`（`recoveryApi` 已在手，**同一批不增请求轮次**），解构改成 `([layoutRes, coverageRes, sessionRes, rollbackRes, statusRes])` |
| 3 | L176 `setCards(next)` **之前** | `if (statusRes.status === 'fulfilled') setBand(healthBandView(statusRes.value))`；`else setBand(null)` —— **拿不到就不画 band，绝不写「本机状态正常」**（与「读不到 ≠ 没有」同口径） |
| 4 | L180 守卫 | `if (cards.length === 0) return null` → `if (cards.length === 0 && band === null) return null` |

**`HealthCardView` 类型不用扩**：band 不是第五张卡，是网格上方的一行，走**独立 state**（扩进 `cards` 会让它被 `.metricGrid` 的两列栅格排进去）。

### 9.2 渲染单元 JSX 骨架（12 行，先省略右侧「上次体检」）

```tsx
{/* L183 <div className={css.metricGrid}> 之前 */}
{band !== null && (
  <div className={css.band} data-tone={band.tone} role="status">
    <span className={css.bandDot} data-tone={band.tone} aria-hidden="true" />
    <span className={css.bandText}>
      {band.tone === 'ok'
        ? t('environment.health.band.ok')
        : `${t('environment.health.band.alert', { count: String(band.categories) })}${t('environment.health.band.sep')}${detail}`}
    </span>
    <span className={css.statusSpacer} />
    {band.actionable && (
      <button type="button" className={css.bandAction} onClick={() => { onOpen('layout') }}>
        {t('environment.health.band.action')}
      </button>
    )}
  </div>
)}
```

`detail` 由**纯数据**拼（不在 tsx 里拼中文）：建议在同一个 `recovery-view.ts` 里加

```ts
/** 只给键与参数，排序 = 稿的顺序（事故 → 残留锁 → 安全模式 → 中断复制） */
export function bandDetailParts(v: HealthBandView): { key: string; params?: Record<string, string> }[]
```

渲染层 `parts.map((p) => t(p.key, p.params)).join(t('environment.health.band.sep'))`。

**右侧「上次体检 03:00」这一轮不渲染**，留一行注释说明：实现里没有任何「本次体检时刻」字段（`grep generatedAt|scannedAt|timestamp` 在 `coverage-audit-view.ts` 0 命中）；为装饰性元信息扩 API 契约不值。**按 §8 推算：省略右侧 → 10.71%；完整 → 9.86%。**

### 9.3 文案字典键（`src/client/locales/sessions.ts`，zh / en 各一条）

| 键 | zh | en |
| --- | --- | --- |
| `environment.health.band.ok` | 本机状态正常：没有待处理的恢复事项 | Everything is healthy: nothing to recover |
| `environment.health.band.alert` | 有 {count} 件事需要处理 | {count} item(s) need attention |
| `environment.health.band.sep` | ： | : |
| `environment.health.band.incidents` | {count} 条事故 | {count} incident(s) |
| `environment.health.band.lock` | 1 个残留锁 | 1 stale lock |
| `environment.health.band.safeMode` | 安全模式 | safe mode |
| `environment.health.band.incomplete` | {count} 个中断复制残留 | {count} interrupted copy(ies) |
| `environment.health.band.incompleteUnreadable` | 中断复制残留（读不到） | interrupted copies (unreadable) |
| `environment.health.band.action` | 去处理 | Review |

> `sep` 是独立键：稿用「：」连主句与明细，拼接分隔符不能硬编码（i18n 守卫）。
> `incidents` / `incomplete` 带 `{count}`；`lock` / `safeMode` 是**类别**（每类恒 1），按稿原句不显示数字。

### 9.4 CSS 声明清单（交工兵；值全部是稿的 computed，实测取自两态）

**`.envPage .band`**（hit 2 屏 ×1）

| 属性 | 值 | 依据 |
| --- | --- | --- |
| `display` / `align-items` | `flex` / `center` | 稿 `.p-band` |
| `column-gap` | `8px` | 稿 `gap:8px` |
| `padding` | `6px 12px` | 四边实测 6/12 |
| `border-radius` | `8px` | 稿 |
| `border` | `1px solid`，颜色 = **tone 色 35%** | 实测 `border-top-width:1px`，色为 tone 色 `.35` |
| `font-size` / `line-height` / `font-weight` | `12.5px` / `18.75px` / `400` | 稿 |
| 底色/字色（ok） | 底 `rgba(21,122,70,.1)`、字 `rgb(21,122,70)` | 走 `color-mix` + token |
| 底色/字色（alert） | 底 `rgba(173,33,25,.08)`、字 `rgb(173,33,25)` | 同上 |
| 高度 | **不写死**：ok 自然 33、alert 自然 38 | 内容 + padding + 1px 边框 |

**`.envPage .bandDot`**（hit 2）

| 属性 | 值 |
| --- | --- |
| `width` / `height` | `6px` / `6px` |
| `border-radius` | `50%` |
| `background-color` | `[data-tone="ok"]` = `rgb(21,122,70)`；`[data-tone="alert"]` = `rgb(173,33,25)`（token/color-mix） |

**`.envPage .bandText`**（hit 2）：`font-size:12.5px; line-height:18.75px; font-weight:400;`（颜色继承 band）

**`.envPage .bandAction`**（hit 1，仅 alert）

| 属性 | 值 | 依据 |
| --- | --- | --- |
| `font-size` / `line-height` / `font-weight` | `12.5px` / `18.75px` / `600` | 实测 link 为 flex + 600 |
| `color` | `rgb(57,103,199)`（稿 `color(srgb .2255 .4033 .779)`） | 走 `--cm-*` 强调色 |
| `column-gap` / `row-gap` | `4px` | 实测 |

> 颜色一律 `--cm-*` / `color-mix`，不写字面量 rgb（`css-token-guard` 会拦）；`font-size:12.5px` 若被 `css-scale-guard` 挡，按既有档位（`--cm-fs-run` 一类）取值，**不要取整回旧档**。

### 9.5 一个产品决定（指到具体行，不是抽象描述）

补 band 后「同一句话」会在**两处存在**，但**不在同一屏**：

| 位置 | 代码 | 何时出现 | 文案 |
| --- | --- | --- | --- |
| 健康段（补 band 后） | `HealthCards.tsx` 新增 band | health 段 | 「本机状态正常：没有待处理的恢复事项」/「有 N 件事需要处理：…」 |
| 维护页·有事态 | `RecoveryPanel.tsx:539-541` `SectionTitle.subtitle` | `needsAttention` 为真 | `t('recovery.requiredHint')`「有需要处理的恢复事项」 |
| 维护页·空态 | `RecoveryPanel.tsx:612-614` `statusLine + recoveryEmptyBar` | 确知无事项 | `t('recovery.empty')`「暂无需要处理的恢复事项。」 |

**结论**：三处**不会同屏重复**（health 段与维护页是两个 subView），技术上不冲突；需要产品点头的只是**表达一致性**——健康段用「带色条 + 圆点 + 行动链接」，维护页用「副标题 + 一行状态行」。
**若将来把 band 复用到维护页**，必须**同时删掉 612-614 那行**，否则同屏两处说同一句话。

## 10. band 已接入渲染（本轮实测，含对 §8 推算的更正）

### 10.1 改了什么（一处提交）

| 文件 | 改动 |
| --- | --- |
| `src/client/recovery/recovery-view.ts` | 新增 `bandDetailParts(v)` + `HealthBandDetailKey`（**返回键与参数，不拼句子**；顺序按稿：事故 → 残留锁 → 安全模式 → 中断复制；锁与安全模式是**类别**，不带数字；读不到走 `incompleteUnreadable`） |
| `src/client/environment/maintenance/HealthCards.tsx` | ① `const [band, setBand] = useState<HealthBandView \| null>(null)`；② `Promise.allSettled` 加**第 5 路** `recoveryApi.status()`（同一批，不增轮次）；③ `.then` 末尾 `setBand(statusRes fulfilled ? healthBandView(…) : null)`；④ 守卫改 `cards.length === 0 && band === null`；⑤ 网格**之前**渲染 band（圆点 + 主句 + spacer + alert 时「去处理」） |
| `src/client/locales/sessions.ts` | `environment.health.band.*` **10 个键**，zh/en 成对（`ok` / `alert{count}` / `headSep` / `sep` / `incidents{count}` / `lock` / `safeMode` / `incomplete{count}` / `incompleteUnreadable` / `action`） |
| `src/client/recovery/recovery-view.test.ts` | +3 例（顺序与参数 / 读不到 / 全绿空数组），合计 **29 pass / 0 fail** |

**没动**：`*.module.css`（四条 CSS 留给工兵）、`.tmp/design/**`、`HealthCards` 之外任何渲染。

### 10.2 渲染结果与稿逐字对比（probe 实跑）

| 屏 | 实现 | 稿 | 一致 |
| --- | --- | --- | --- |
| `env-health` | 「本机状态正常：没有待处理的恢复事项」 | 同 | ✅ 逐字 |
| `env-health-attention` | 「有 4 件事需要处理：3 条事故 · 1 个残留锁 · 安全模式 · 1 个中断复制残留」+「去处理」 | 同 | ✅ 逐字 |
| DOM 结构 | 4 张卡 + band，band **紧贴网格之前**，`data-tone` = `ok` / `alert` | 稿 band 在分段条与网格之间 | ✅ |

> 澄清一处用词：卡片数**不是 3 → 4**（覆盖面卡在 `af3965fb` 就修好了，一直是 4 张）。band 是**网格上方新增的一行**，不是第五张卡；放进 `cards` 会被两列栅格排掉。

### 10.3 实测（`.ev-body` 口径，入仓脚本）

| 屏 | 接入前 | **接入后（无 band CSS）** | 注入 §9.4 四条 CSS 后 |
| --- | ---: | ---: | ---: |
| `env-health` | 14.96 % | **13.28 %**（−1.68） | 13.65 % |
| `env-health-attention` | 17.04 % | **17.21 %**（+0.17） | 16.35 % |

### 10.4 与 §8 推算的差，逐项拆（不迁就数字）

§8 推算「省略右侧 ⇒ 10.71 %」，实测 **13.28 %**，**差 2.6 pp**。拆账：

| 项 | 面积 | 说明 |
| --- | ---: | --- |
| band 无样式（本轮状态） | 5.67 pp | 容器没有 `css.band` 类（CSS 里还没这个类）⇒ 只有裸文本、**没有底色/圆角/内距**，band 区匹配率只有约 **0.30**（收回 1.68 / 5.67） |
| 网格对齐 | — | **已对齐**：impl 网格顶 82 vs 稿 85，仅差 3 px（band 自身占 ~32 px，高度接近稿的 33） |
| 卡栅格残差 | ~8 pp | 与 §二十一致（内容 + 字体度量），band 不影响它 |

**结论：推算的 10.71 % 只有在 band 的 CSS 与稿一致时才可能达到；本轮只做完「数据 + 结构」，像素只能先收 1.68 pp。**

**attention 反而 +0.17**：它缺待办块（`.p-todo` 161 px），band 插进来把网格又往下推了 3 px，位移补偿抵消了 band 自身的收益。**attention 的降法不变：补待办块**（§6）。

### 10.5 交给工兵的四条 CSS（本轮不写，值已实测）

| 选择器 | 声明（稿的 computed） |
| --- | --- |
| `.envPage .band` | `display:flex; align-items:center; column-gap:8px; padding:6px 12px; border-radius:8px; font-size:12.5px; line-height:18.75px; border:1px solid`（颜色 = tone 色 35%） |
| `.envPage .band[data-tone="ok"]` | 底 `rgba(21,122,70,.1)`、字 `rgb(21,122,70)` |
| `.envPage .band[data-tone="alert"]` | 底 `rgba(173,33,25,.08)`、字 `rgb(173,33,25)` |
| `.envPage .bandDot` | `6×6; border-radius:50%; background:currentColor` |
| `.envPage .bandText` | `font-size:12.5px; line-height:18.75px; font-weight:400`（颜色继承） |
| `.envPage .bandAction` | `font-size:12.5px; line-height:18.75px; font-weight:600; color: <强调色>` |

**高度不要写死**：ok 自然 33、alert 自然 38（内容 18.75/24 + padding 12 + 边框 2）。
**写完后我复跑一次 10.3 那张表**——那时的数才是 §8 推算的检验值。

### 10.6 PASS / FAIL / NOT VERIFIED

- **PASS**：数据层（`healthBandView` + `bandDetailParts`）与渲染接上 · 两屏 band 文案与稿**逐字一致** · `data-tone` 正确 · band 位置紧贴网格之前 · 网格对齐差仅 3 px · `typecheck` 0 · `build` 0（2.6 s）· `recovery-view.test.ts` **29 pass / 0 fail** · 未写任何 `*.module.css`
- **FAIL**：像素只收 1.68 pp（推算 4.25），`env-health` 仍 **13.28 %**；`env-health-attention` **+0.17 pp**（band 插入把缺待办块的位移放大了一点）
- **NOT VERIFIED**：① 工兵写完四条 CSS 后的真实落点（我这轮注入的近似 CSS 反而让 health 到 13.65，说明**注入不等于真写**，必须等他落地后复跑）· ② 「右侧时刻」省略造成的对齐损失（0.84 pp 面积）未单独实测

## 11. band CSS 落地后的实测（含一条**意外收获**：修 10px 位移，env-health 进门）

### 11.1 三层实测（`.ev-body`，入仓脚本）

| 状态 | `env-health` | `env-health-attention` |
| --- | ---: | ---: |
| 接入前 | 14.96 % | 17.04 % |
| 接入后·无 band CSS（本仓 §10） | 13.28 % | 17.21 % |
| **接入后·有 band CSS（工兵落地的真实 CSS）** | **13.65 %** | **16.67 %** |
| **再有 + `.segGroup{margin-bottom:0}`（诊断注入）** | **7.94 %** ✅ **进门** | **12.80 %** |

> 注意第三层：**有 band CSS 反而比无 CSS 差 0.37 pp**（13.65 vs 13.28）。这不是 band 写错了，见 §11.2。

### 11.2 为什么"写了 CSS 反而更差" —— 10 px 位移

| 元素 | 稿 | 实现 | 差 |
| --- | --- | --- | ---: |
| 分段条 `.ev-seg` / `.segGroup` | 28 高、**无下边距** | 28 高、**`margin-bottom: 10px`** | +10 |
| `.p-band` / `.band` 顶 | 40 | **50** | +10 |
| `.p-metrics` / `.metricGrid` 顶 | 85 | **95** | +10 |
| band 高度 | 33 | **33** ✅ | 0 |
| band 宽度 | 542 | **542** ✅ | 0 |

band 的**尺寸与配色已经与稿完全一致**（33 高 / 542 宽），但整块比稿低 10 px；无 CSS 时 band 只有文字高（~19 px），反而"歪打正着"接近稿的顶边，所以那版数字略好。
**根因不在 band，在分段条容器**：`.segGroup` 自带 `margin-bottom: 10px`（实测子元素 `mb:10px`，行高 38 = 28 + 10），而稿的间距由 `.ev-body` 的 `row-gap:12px` 提供 —— 等于**间距被写了两次**。

### 11.3 修掉这 10 px 的实测（一条声明，作用域）

注入 `[class*="envPage"] [class*="segGroup"]{margin-bottom:0}`：

| 屏 | 修前 | **修后** | 收益 |
| --- | ---: | ---: | ---: |
| `env-health` | 13.65 % | **7.94 %** | **−5.71 pp** 🎯 首次进 10% 门 |
| `env-health-attention` | 16.67 % | **12.80 %** | −3.87 pp |

（把 `.actionRow` 硬压成 `height:28px` 得到**完全相同**的 7.94 / 12.80 —— 证明那 10 px 就是这一条下边距，没有别的来源。）

**交给工兵的一行**（作用域，不动共用类）：
```css
.envPage [class*="segGroup"] { margin-bottom: 0; }
```

### 11.4 与 §8 推算的对照

| | 推算（§8） | 实测 |
| --- | ---: | ---: |
| `env-health`（省略右侧时刻） | 10.71 % | **7.94 %** |

**实测比推算好 2.8 pp**：推算只算了 band 自身的 5.67 pp 面积，**没算"修位移会连带对齐网格"**这一层（网格 350 px 高，10 px 位移在里面制造的差比 band 面积本身更大）。

### 11.5 一个口径提醒

修完后 **整槽位**口径是 **20.96 %**（比修前的 17.44 % 更高）—— 因为整槽位里包含稿的 `.ev-nav`（44 px）而实现没有，位移一改，内容相对那段空白的位置就变了。**env 只认 `.ev-body`**，整槽位数字仅作参考，不要混着引用。

### 11.6 结论

1. **band 方案兑现且超额**：`env-health` 14.96 → **7.94 %**，env 第二屏进门（第一屏 `env-repair` 9.33 %）。
2. **attention 仍差 2.8 pp**（12.80 %）：它缺 `.p-todo`（27.66 pp 面积），补完按 §`night-env-todo.md` 推算可到 ~8.9 %。
3. **顺序**：先让工兵落那一行 `margin-bottom:0`（1 条声明，作用域）→ 我复跑确认 7.94 → 再做 todo。

### 11.7 PASS / FAIL / NOT VERIFIED

- **PASS**：band CSS 落地后的三层实测（含"有 CSS 反而差"的反常并定位到 10 px）· 10 px 根因定位到 `.segGroup{margin-bottom:10px}`（子元素实测 + 两条等价注入互证）· **`env-health` 7.94 % 首次进门** · 与 §8 推算的差值有解释（位移层未计入）
- **FAIL**：`env-health-attention` 12.80 % 未进门（缺 todo）；`env-health` 的 7.94 目前靠**注入**验证，要等工兵落那一行才是真实状态
- **NOT VERIFIED**：落盘后的复跑（等 1 行 CSS 提交）· todo 补完后的真实值

## 12. `margin-bottom:0` 落盘复跑 + 区域残差 + `.p-todo` 的现实判断

### 12.1 落盘复跑（入仓脚本，注入与不注入**逐位相同** ⇒ 真数）

| 屏 | `.ev-body` | 整槽位（**仅参考**） |
| --- | ---: | ---: |
| `env-health` | **7.94 %** ✅ 进门 | 20.96 % |
| `env-health-attention` | **12.80 %** | 24.03 % |

- 修前：13.65 / 16.67 ⇒ 这一行换来 **−5.71 / −3.87 pp**。
- **口径警告（写死）**：env 只认 `.ev-body`。整槽位含稿的 `.ev-nav` 44 px（实现没有），修完位移后它反而**升高**（17.44 → 20.96），**两者不可混引**。

### 12.2 区域残差（本轮给工具加了 `--offset-top`，可独立复算）

做法：稿用 `--clip <选择器>` 取真实盒子，夹具用 `--offset-top <实测 y>` 对齐同一块，再比。

| 区域 | 面积占 body | 残差 | 折算进 body |
| --- | ---: | ---: | ---: |
| band 条（health，33 px） | 5.67 pp | **16.83 %** | 0.95 pp |
| band 条（attention，38 px） | 6.53 pp | **30.91 %** | 2.02 pp |
| `.p-todo` 那一条（attention，161 px） | 27.66 pp | **18.89 %**（现在是实现卡片顶在那儿） | 5.23 pp |
| metrics 区（attention，310 px） | 53.26 pp | **15.48 %** | 8.25 pp |

> 我的临时区域脚本（`attention-decompose.mjs`）一开始给出 14.56 %，与入仓工具对不上 —— **那脚本有缺陷，已作废**，本节只用入仓工具的数（工具两次运行、注入/不注入全部一致）。

### 12.3 `.p-todo` 能不能让 attention 进门：**不能保证，落在门线附近**

两条实测摆在一起：

1. **只补空间**（把网格下推 161 px、不画内容）：12.80 → **12.27 %**（只 −0.53 pp）⇒ **收益不在"对齐"，在"把那条画出来"**。
2. **那一条现在的残差 18.89 %**（面积 27.66 pp）⇒ 补 todo 的**可收上限 = 5.23 pp**。

| todo 画到什么程度 | 该区残差 | 收益 | attention 落点 |
| --- | ---: | ---: | ---: |
| 与 band 同水平 | ~17 % | 0.5 pp | 12.3 %（几乎无效） |
| 做到 10 % | 10 % | 2.5 pp | **10.3 %**（门外 0.3 pp） |
| 完美对齐 | 0 % | 5.2 pp | 7.6 %（进门） |

**判断（明确）**：做法正确、值得做，但**做完大概率仍差 0.3~2.5 pp**。原因是 attention 的另一半差不在 todo，而在 **metrics 区 15.48 % 残差 = 8.25 pp** —— 那是**文本内容 + 字体度量**（与 `env-health` 同型、与 `env-rollback` 同型），**CSS 收不动**。

**给明天的一句话**：`env-health-attention` 补 todo 是「把 12.8 拉到 8~11」的动作，**不是进门保证**；若落地后仍在 10 % 外，剩下的差归「内容/字体」，不再有结构项可补。

### 12.4 与 §8/§11 推算的关系

| | 推算 | 实测 |
| --- | ---: | ---: |
| `env-health`（省略右侧时刻） | 10.71 % | **7.94 %** |
| `env-health-attention`（补 band 后） | 17.04 − 6.5 ≈ 11.3 % | **12.80 %**（band 30.91 % 残差，比推算差 1.5 pp） |

**结论**：health 比推算好（位移层未计入），attention 比推算差（band 在 attention 态残差 30.91 %，比 health 的 16.83 % 高一倍 —— 因为稿的 alert 态文案更长、宽度不同）。

### 12.5 PASS / FAIL / NOT VERIFIED

- **PASS**：`margin-bottom:0` 落盘后复跑 **7.94 / 12.80**（与注入逐位相同 ⇒ 真数）· 两套口径都给并写明不可混引 · 工具新增 `--offset-top`（区域测量可复算）· 四个区域的残差实测 · **todo「能否进门」给出明确判断（不能保证，门线附近，剩余差在 metrics 区 8.25 pp）**
- **FAIL**：`env-health-attention` 12.80 % 未进门；todo 落地后仍可能差 0.3~2.5 pp
- **NOT VERIFIED**：todo 的实际落点（未实现，只能给区间）· band 在 attention 态 30.91 % 残差的进一步拆分（文案长度 vs 字体度量）

> **§13（todo 裁决与卡行高两态冲突）在 `night-env-todo.md`**（同号小节）：保留 todo、CSS 清单、`grid-auto-rows:169px` 是按 health 态定的固定值、attention 稿是 149（要按态取值，不能直接改成 149）。

---

## 13. 判据坑：遮罩浓度只在「跨过阈值」时影响读数（二值判定饱和）

> 起因：`env-profile-drawer` 把实现遮罩从 32% 调到 16%，**读数一分未变（40.40 → 40.40）**，第一反应是「注入没生效」或「遮罩不是主因」。两条都错。

### 13.1 实测

| 量 | 值 |
| --- | --- |
| 遮罩 rect / 被弹窗覆盖 | 562×664 铺满 / 弹窗 514×583 覆盖 **80.3%** ⇒ **可见面积 19.7%** |
| 注入前 computed | `color(srgb .0588 .0667 .0824 / 0.32)` |
| **注入后 computed** | **`rgba(15, 17, 21, 0.16)`** ✅ **规则确实生效** |
| 像素 32% → 16% | **40.40 → 40.40（0.00pp）** |

### 13.2 为什么 0.00pp：判定是二值的

`pixel-diff` 的比较是**逐通道阈值 8 的二值判定**（`|Δ| > 8` 才计为「差」）：

| 遮罩 | 合成色 | 与稿（浅底 ≈255）的差 | 是否 > 阈值 8 |
| --- | ---: | ---: | --- |
| 32% | ≈ **178** | ~77 | **是** |
| 16% | ≈ **217** | ~38 | **是** |

两种浓度都**远超阈值** ⇒ 判定结果完全相同 ⇒ 0.00pp。

**所以 0.00pp 不是「浓度无关」，是「浓度差没有跨过判定的边界」。**

同一屏只有「改白」（让实现也变白，与稿的白画布一致）能把这 19.7% 从「差」翻成「不差」：**40.40 → 27.58**。

对照组（同一手法在别的屏**会**生效）：

| 屏 | 遮罩可见面积 | 32% → 16% |
| --- | ---: | ---: |
| `env-profile-drawer` | 19.7% | **不变** |
| `env-cleanup` | 77.3% | **81.25 → 36.20（−45.05pp）** |

### 13.3 规则（建议入口径表）

> **computed 变了 + 像素没变 = 二值判定饱和**，不是注入失效、也不等于「这条属性不影响像素」。
> 判定顺序：① 读 computed 确认注入落地（口径表 R1）→ ② 若落地而像素不动，检查「两侧在该区域的差是否本来就 > 阈值」→ ③ 只有「差在阈值附近」时，调浓度才会改变读数。

### 13.4 判定

| 项 | 判定 |
| --- | --- |
| 注入生效性 | **PASS**：computed 由 0.32 变 0.16 |
| 0.00pp 的解释 | **PASS**：178 / 217 与稿差 77 / 38，均 > 阈值 8 |
| 对照验证 | **PASS**：`env-cleanup`（可见 77.3%）同手法 −45.05pp ⇒ 不是手法失效 |
| 该规则可推广性 | **NOT VERIFIED**：只验证了「遮罩浓度」这一类；其它属性（字号、行高）是否同样饱和未验 |
