# `market-install` 档位不匹配：12.95 → **8.38%（同档）** + 补 download 阶段的规格

- 新夹具：`audit/harness/market-install-download.{tsx,html}` + `entry.tsx` 两行挂载
- 口径：稿 `[data-slot="main"]` 内容区 562×664、夹具同宽同高、阈值 8、稳定帧 1600ms
- 夹具时刻：本轮自建 `harness.js`（`BUILD OK`）

## ① 核心发现：此前 12.95% 是**档位不匹配**造成的假差

稿 `market-install.html` 声明三档，**baked（不设 state）是 `download`**：

```html
<meta name="dsh-states" content="download:下载中, downloadfail:下载失败, same:五步对映">
```

DOM 实测：`[data-for="download"]` → `display:flex`（可见），`downloadfail` / `same` → `display:none`。

而原夹具 `market-install` 走 `InstallBody`，把 `install.detail` 传成**非 null**（`installDetail`），于是 `MyConfigsInstall` 渲染的是**复核预览态**（`MarketImportReview`：5 步 + 安装内容卡 + 徽章 + 下一步）。

⇒ 此前那个 12.95 一直是「**稿的下载中** ↔ **实现的复核态**」，两个阶段不可比。

而实现侧**本来就有下载中态**（`MyConfigsInstall.tsx:58-63`：`Skeleton count={3}` + `myconfigs.install.landing`），只是夹具从没渲染过它。

## ② 同档比较：**8.38%**

新夹具 `market-install-download`（`detail: null` + `error: null`），实现侧 DOM 实测就是下载中态：

| 元素 | rect |
| --- | --- |
| `skeletonRoot`（3 条骨架 11px） | y=8/27/46，高 49 |
| `hint`「落地后直接进「条目详情」同一套五步，不另开界面。」 | y=57，h=17 |

| 口径 | 值 |
| --- | ---: |
| 整槽位（562×664） | **8.38%**（两帧 8.40 / 8.39，差 0.01 属抗锯齿） |
| 原夹具（复核态，档位不匹配） | 12.95%（**作废**） |

## ③ 但这个达标是「空白稀释」出来的，必须一起报

逐块（稿的 5 块 + 末尾空白，加总对上 8.38）：

| 块 | rect | 面积 | 残差 | **pp** |
| --- | --- | ---: | ---: | ---: |
| **页头 `.mc-head`** | 562×44 @(0,0) | 6.63% | **52.81%** | **3.50** |
| 任务卡 `.sy-card`（下载任务） | 562×110 @(0,144) | 16.57% | 10.08% | 1.67 |
| 标题 `.sy-head`（装回本地 / 正在下载） | 562×50 @(0,54) | 7.53% | 15.65% | 1.18 |
| 步骤条（6 格） | 562×20 @(0,114) | 3.01% | 21.77% | 0.66 |
| 提示行 `.sy-hint` | 562×18 @(0,263) | 2.71% | 16.20% | 0.44 |
| **稿末尾空白** | 562×383 @(0,281) | **57.68%** | **0%** | **0** |
| 块间空隙（未覆盖） | — | — | — | 0.93 |

**57.68% 的面积残差精确为 0**（两侧都空白）。所以 8.38% 全部来自前 **36.5% 面积**，那片平均残差 **20.4%**（7.45 / 0.365）。

⇒ 结论要分两句写：
- **数值上 8.38% 已达标（< 10%）**，台账应记这个值，12.95 作废；
- **结构上并未对齐**：稿 5 块里实现只有 2 块（骨架落在任务卡位、提示行在位），缺页头、标题、步骤条；最大的差是页头 **3.50pp（残差 52.81%）**。

这是「**像素奖励空白**」——与今晚的「像素惩罚正确结构」互为镜像。达标值成立，但不能说这屏「一比一了」。

## ④ 补 download 阶段的规格（任务前提已变，按实测重写）

**前提更正**：不需要「新增 download 阶段」——`MyConfigsInstall.tsx:58-63` 已有该分支。真正要补的是**下载中态的外壳与卡片形态**（现在只有 3 条骨架 + 一行提示）。

### 4.1 步骤条：要加 `'download'` 键，但**只在 install 屏的第一步**

- 联合类型：`src/ui/import/market-import.ts:149` `MarketReviewStep = 'preview' | 'select' | 'conflicts' | 'confirm' | 'result'` → 追加 `| 'download'`
- `marketReviewSteps(hasConflicts)`（同文件:152）需要第二个维度。建议签名改为 `marketReviewSteps(opts: { hasConflicts: boolean; includeDownload?: boolean })`，`includeDownload` 为真时返回 `['download', 'preview', 'select', 'conflicts'?, 'confirm', 'result']`
- **注意**：`detail` 屏必须**不传** `includeDownload`（稿 detail 是 5 格、首格「预览」），否则 detail 会变成 6 格 —— 那就把已对齐的屏改坏了
- 字典：新增 `review.step.download`（zh `下载` / en `Download`）**一个键**；`review.stepAria` 已有 `{current}/{total}` 可直接用

### 4.2 标题文案：两个键，现货已有 ≠ 稿

| 稿 | 现有可用键 | 值 | 处理 |
| --- | --- | --- | --- |
| 「装回本地」 | **无** | — | 新增 `install.download.title`＝`装回本地` / `Install locally` |
| 「前端工程规范 · 正在下载」 | `review.preview.meta` = `{name} · 只读解析完成` | 语义反了（解析完成 vs 正在下载） | 新增 `install.download.meta`＝`{name} · 正在下载` / `{name} · Downloading` |

`review.preview.title/meta`（`market-locales.ts:114-115`）**不要改**——那是复核态用的。

### 4.3 徽章行与按钮：下载中态应**不渲染**，条件写在 `MarketImportReview` 之外

- 现在 `statRow`（已选 N/N、将改动 N 项、需重启）与 `actionRow`（返回列表 / 下一步）都在 `MarketImportReview` 里渲染；下载中态**根本走不到**它（`detail === null` 时不 render `MarketImportReview`）⇒ **这一项已经天然满足，不需要改代码**
- 上一轮把它们算成「可消收益 1.63 + 0.57pp」是基于「夹具渲染复核态」的误判，**从收益表里删掉**
- 真正需要在下载中态出现的按钮是稿的**「取消」**（`sy-btn`，32 高，在任务卡内）。`MyConfigsInstall` 现在没有「取消下载」入口；`onBack` 只在失败态用

### 4.4 任务卡 + 进度：**进度条只能画成不定态**（已验类型）

`MarketDownloadResult`（`src/market/types.ts:196`）字段只有 `zipPath` / `analysis` / `plan` + `MarketItemDetail` 的字段；
`MarketItemDetail`（同文件:174）**没有进度、没有字节数**。

⇒ 三件事写死：
1. **进度条（稿 `hm-run-bar` 4px）只能是不定态**（`ProgressBar` 无 value 形态），因为没有任何进度来源；
2. 稿的 `1/1`（`hm-run-count`）在下载中**没有数据源**（还没开始下载就没有「已 1/1」）⇒ 要么按不定态省略，要么写死 `1/1`（伪造，不建议）；
3. **「体积 46.7 MB」同样无数据源**（`MarketItemDetail` 无 size 字段），与上一轮结论一致。

### 4.5 批次切分（建议 3 批，各自可独立验收）

| 批 | 内容 | 验收 |
| --- | --- | --- |
| **P1 纯 CSS/外壳**（1 批） | 页头（已由工兵建 `MarketPageHead`，挂到 install 父层，返回链「返回我的配置」） | `market-install-download` 8.38 → ?；页头带残差 52.81% 应显著下降；`market-detail` 22.72 回归不变 |
| **P2 步骤条 + 标题（纯值 + 字典）** | `'download'` 键 + `marketReviewSteps` 可选参数 + 2 个标题键 + 渲染顺序（**标题在步骤条之前**，只在这个态） | `market-install-download` 步骤条带 0.66 → ?、标题带 1.18 → ?；`market-detail` 仍 5 格（不许变 6 格） |
| **P3 任务卡形态（结构）** | 任务卡（标题 + 来源行 + 运行中徽章 + 取消按钮 + 不定态进度条）替换 `Skeleton count={3}` | 任务卡带 1.67 → ?；需补「取消下载」的行为（取消谁、`onBack` 还是新回调） |

**P3 依赖一个产品决定**：下载中能不能取消？没有取消入口的话稿的「取消」按钮无法实现（不能画一个假按钮）。

## ⑤ 对既有结论的影响

| 项 | 旧 | 新 |
| --- | --- | --- |
| `market-install` 台账值 | 12.95（复核态） | **8.38（同档，稿 baked `download`）**，12.95 作废 |
| 「补 download 阶段上界 5.2pp」 | 5.2pp | **不适用**：不需新增阶段；需补的是外壳（页头 3.50 + 标题 1.18 + 步骤条 0.66 + 任务卡形态 1.67） |
| 「`statRow` 1.63 + `actionRow` 0.57 可消」 | 2.20pp | **删掉**（下载中态本来就不渲染它们） |
| 达标屏数 | 6 屏（library / home-import / library-delete / env-health / sync-v2-tasks / env-repair） | **+1 = 7 屏**（`market-install` 8.38，但须标「数值达标、结构未对齐」） |

## ⑥ PASS / FAIL / NOT VERIFIED

- **PASS**：档位不匹配的判据（`dsh-states` + `data-for` display 实测）；同档后 **8.38%**（两帧 8.40/8.39）；逐块加总 7.45+0.93=8.38；空白带残差精确 0（57.68% 面积）这一「空白稀释」事实；`MarketDownloadResult` / `MarketItemDetail` 无进度/无体积字段（读类型确认）；`statRow`/`actionRow` 在下载中态天然不渲染（读 `MyConfigsInstall.tsx:58-63` 确认），旧收益须删；三批切分。
- **FAIL**：`market-install` 结构仍未对齐（稿 5 块 ↔ 实现 2 块，页头带残差 52.81%）；12.95 作废需台账改数。
- **NOT VERIFIED**：补页头 / 步骤条 / 任务卡后的真实像素（三批均未做 POC）；`market-install` 的 `downloadfail` 与 `same` 两档未建夹具（只有 baked 档可比）；「取消下载」的产品语义（有没有取消入口，决定稿那个按钮能否实现）。
