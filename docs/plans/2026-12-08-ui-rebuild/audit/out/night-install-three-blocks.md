# `market-install` 三块实施规格（标题块 / 步骤条 / 任务卡）

- 只出规格，未改任何实现 / CSS / 夹具
- 稿值全部取自 `.tmp/design/market-chat/*.css` 原文，标 **稿实测**；推算标 **推算**
- 真实基线：`market-install`（真实路径，含 `headRow`）= **8.64%**（`88389dc1`）

## 0. 先说优先级（免得明天排错队）

**install 现在 8.64% 本来就达标**（带「像素奖励空白」限定：57.68% 面积残差 0，前 36.5% 面积平均残差 20%）。
⇒ 这三块是**结构正确性**，不是进门路径。**任何能让别屏入门的活都优先于它**（当前候选：`sync-confirm` 的产品语义决策、`market` 是否立专属色板 token）。

## 1. 标题块（`.sy-head`，50 高）

### 稿的结构与值（全部稿实测）

```css
/* .sy-head：无固定高度，50 由内容撑出 */
.sy-head  { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.sy-title { margin:0; font-size:18px; font-weight:600; letter-spacing:-0.01em; }
.sy-meta  { margin:3px 0 0; font-size:13px; color:var(--sy-muted); display:flex; align-items:center; gap:6px; }
.sy-dot   { width:6px; height:6px; border-radius:50%; background:var(--sy-ok); flex:none; display:inline-block; }
```

内容：`装回本地` + `前端工程规范 · 正在下载`（带 6×6 绿点）。

### ⚠ 关键约束：**不能复用 `SectionTitle`**

| 项 | 稿 | 实现 `SectionTitle` | 差 |
| --- | ---: | ---: | --- |
| 标题字号 / 权重 | **18 / 600** | `--cm-fs-title` = **13 / 700** | 差 5px、权重反 |
| 标题行高 | 27（18×1.5） | 20（13×1.5） | 7 |
| 副标题字号 | **13** | `--cm-fs-meta` = **11** | 2 |
| 副标题 margin-top | **3** | 1 | 2 |

⇒ 必须**新增作用域样式**（例如 `.installHead / .installHeadTitle / .installHeadMeta`），**不许改 `--cm-fs-title`**（全站共用，`detail` / 各空间标题都吃它）。

**顺带**：`market-detail` 的 `.sy-head` 同样是 18/600，实现也是 13/700 —— 这条规格可**原样迁移到 detail**（那边 1.18pp 里也含这一项）。

### 实现侧改哪里

`src/client/market/MyConfigsInstall.tsx:58-63` 的下载中分支，把 `Skeleton` 之前插标题块：

```tsx
<div className={css.installHead}>
  <div>
    <h2 className={css.installHeadTitle}>{t('myconfigs.item.install')}</h2>
    <p className={css.installHeadMeta}><span className={css.installHeadDot} />{t('install.download.meta', { name: detailName })}</p>
  </div>
</div>
```

### 字典

| 文案 | 键 | 状态 |
| --- | --- | --- |
| 装回本地 | `myconfigs.item.install` | **现成**（值逐字一致） |
| `{name} · 正在下载` | **无** | 新增 `install.download.meta`（zh `'{name} · 正在下载'` / en `'{name} · Downloading'`） |

### 验收与推算

- 现：标题块带（562×50 @84）残差 **44.72%**、3.37pp
- 补后：推算降到 **12~18%**（量级参照 browse 页头带 14.18%）⇒ 收 **2.0~2.5pp**
- **但**：标题块一加，骨架整体下移 ⇒ 步骤条/任务卡带会同步错位，**净收益要实测，推算 1~2pp**

## 2. 步骤条（6 格 + 在标题之后）

| 项 | 稿 | 实现 | 
| --- | --- | --- |
| 格数 | **6**（下载 / 预览 / 选择内容 / 冲突 / 确认 / 结果） | 4（无冲突时）/ 5（有冲突） |
| 当前格 | 第 1 格「下载」`is-on` | 第 1 格「预览」current |
| 位置 | **标题块之后**：`sy-head` 54..104 → `hm-wire-steps` 114..134（间距 10） | **最前**：`wizardStepperRow` y=0 h=25，标题在它之下 |

### 建议顺序：**先换序，再补格**（不要反过来）

理由：补格不改位置 ⇒ 若先补格，步骤条仍在 y=0、标题块补上后在它**下面**，与稿顺序相反（稿标题在上、步骤条在下），两块同时错位；先换序则之后每补一块都落在正确纵向位置，**每批都能单独量出收益**。

### 实现改法（两处，都必须只在 install 生效）

1. **换序**：给 `MarketImportReview` 加一个 prop（如 `stepperAfterHead?: boolean`），为真时把 `wizardStepperRow` 渲染在 `SectionTitle` **之后**。**默认 false**，`market-detail` 保持「步骤条在前」（它的稿就是步骤条在前：54/84）。
2. **补格**：`src/ui/import/market-import.ts:149` `MarketReviewStep` 追加 `'download'`；`marketReviewSteps` 改成接受 `{ hasConflicts, includeDownload? }`，`includeDownload` 为真时返回 `['download','preview','select','conflicts'?,'confirm','result']`；`MyConfigsInstall` 的下载中态传 `includeDownload: true` 且 `step='download'`。
   - **`detail` 不许传 `includeDownload`**，否则 5 格变 6 格，把已对齐的屏改坏（回归项）。
3. **字典**：新增 `review.step.download`（zh `下载` / en `Download`）**一个键**。

### 验收与推算

- 现：步骤条带（562×20 @114）残差 **40.39%**、1.22pp
- 换序 + 补格后推算降到 **20~25%**（参照 detail 的 21.77%）⇒ 收 **0.5~0.7pp**
- 回归：`market-detail` 必须仍 **5 格、步骤条在标题之前**（当前 22.72 或 22.46，按夹具档位）

## 3. 任务卡（`.sy-card` 110 高）

### 稿的结构与值（全部稿实测）

```css
.hm-card       { display:flex; flex-direction:column; min-height:0; flex:1 1 auto; }
.hm-card-head  { display:flex; align-items:center; gap:8px; padding:12px 14px 8px; flex:none; }
.hm-card-title { flex:1 1 auto; font-size:12.5px; font-weight:700; letter-spacing:.02em; color:var(--sy-muted); }
.hm-card-hint  { margin-left:auto; font-size:12px; color:var(--sy-muted); }
.hm-run-head   { display:flex; align-items:center; gap:8px; padding:0 14px 8px; }
.hm-run-title  { font-size:12.5px; font-weight:600; }
.hm-chip       { font-size:12px; line-height:18px; padding:1px 8px; border-radius:6px; }
.hm-run-name   { flex:none; width:76px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.hm-run-count  { flex:none; width:32px; font:400 12px/1.4 var(--dsh-font-code); color:var(--sy-muted); font-variant-numeric:tabular-nums; }
.hm-run-bar    { flex:1 1 auto; min-width:0; height:4px; border-radius:2px; background:var(--dsh-hover); overflow:hidden; }
.hm-run-bar i  { display:block; height:100%; border-radius:2px; background:var(--dsh-accent); }
.sy-hint       { font-size:12px; color:var(--sy-muted); line-height:1.5; }
```

四段结构：卡头（「任务」+ 右侧「从 xiajiajun516/dsh-configs 拉取」）→ 运行行（「下载」+ chip「运行中」+ 按钮「取消」32 高）→ 进度行（名称 76 + 计数 32 + 条 4px）→ 卡外 hint。

### 数据约束（已读类型，两处写死）

| 稿元素 | 数据源 | 结论 |
| --- | --- | --- |
| 进度条 `hm-run-bar` 的填充宽度 | `MarketDownloadResult` **无进度字段** | **只能画不定态**（无 value 的 4px 条，或纯底条不填） |
| 计数 `1/1` | 无来源 | 只能写死或省略（**建议省略**，写死＝伪造） |
| 名称 / 来源仓库 | `detail.name` / `detail.repo ?? repoUrl` | 有 |
| 「运行中」chip | 下载中即运行中 | 有（静态） |

### 产品决定（不解决就画不出稿）

**下载能不能取消？** 实现现在**没有取消下载的入口**（`MyConfigsInstall` 的 `onBack` 只在失败态用）。若不支持取消，稿那个 32 高「取消」按钮**不能画**（假按钮禁止），该带会留一处缺口——要在差异清单里写明，而不是硬画。

### 验收与推算

- 现：任务卡带（562×110 @144）残差 10.08%、1.67pp（旧夹具数，真实路径下未单独量）
- 补后推算 0.6~1.0pp（原因：卡片形态是对的，但「无进度」与「无取消」两处仍是差）

## 4. 三批切分与各自验收

| 批 | 内容 | 动的文件 | 验收 | 推算收益 |
| --- | --- | --- | --- | ---: |
| **P1 标题块** | 新增标题元素 + 2 个字典键（`install.download.meta`）+ 作用域 CSS（18/600 / 13 / margin 3 / dot 6） | `MyConfigsInstall.tsx` + `market-locales.ts` + CSS | 标题块带 44.72% → ?；`detail` 回归不变 | 1.0~2.0 |
| **P2 步骤条** | `MarketImportReview` 加 `stepperAfterHead`（默认 false）+ `marketReviewSteps` 加 `includeDownload` + 1 字典键 | `MarketImportReview.tsx` / `market-import.ts` / 字典 | 步骤条带 40.39% → ?；**`detail` 仍 5 格、步骤条在前**（回归） | 0.5~0.7 |
| **P3 任务卡** | 任务卡四段替换 `Skeleton count={3}` | `MyConfigsInstall.tsx` + CSS | 任务卡带 10.08% → ?；hint 位置回归 | 0.6~1.0 |
| 合计 | | | 8.64 → **推算 5.5~6.5** | 2.1~3.7 |

**P3 必须等「取消」的产品决定**；P1、P2 无外部依赖，可先做。

**顺序建议 P1 → P2 → P3**：P1 会整体下移内容，P2 的换序在 P1 之后量才不会重复归因。

## 5. 一个必须先说的坑

`MarketImportReview` 是 **detail 与 install 共用**的组件。P2 的两个开关（`stepperAfterHead` / `includeDownload`）**必须默认关闭**，并且要在提交前跑一次 `market-detail` 的读数回归 —— 它现在是 5 格对上稿，改坏即成负收益。

## 6. PASS / FAIL / NOT VERIFIED

- **PASS**：三块的稿值与结构（逐条 CSS 原文）；「不能复用 `SectionTitle`」的实证（13/700 vs 18/600、11 vs 13）；步骤条「先换序再补格」的理由；两处开关必须默认关闭 + detail 回归项；任务卡两处数据缺失（无进度/无取消）与「只能不定态」；三批切分与验收；优先级说明。
- **FAIL**：本轮只出规格，未落任何一批；install 现状 8.64 的「结构未对齐」仍在（5 块里 2 块）。
- **NOT VERIFIED**：三批各自与合计的真实像素（2.1~3.7 是推算，且三块会互相移动位置）；真实路径下任务卡带的单独残差（10.08% 是旧夹具数）；「取消下载」的产品语义（决定 P3 能否完整）。
