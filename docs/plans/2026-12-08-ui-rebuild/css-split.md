# CSS 拆分（阶段 6 · Step A，2026-12-09）

> 目标：把 `src/client/config-manager.module.css` 拆成「1 个公共层 + 10 个空间层」，
> 让两个人能同时改 CSS 而不冲突。
>
> **本文是 Step A 的交付记录**。Step A 只切文件，不改任何 `.tsx` 的 import。

## 0. 三条硬约束（先量后定方案）

### 0.1 类名 hash 跨文件不撞 —— 拆分安全

`tsdown.config.ts` 的 `cssModulesPlugin()` 用 lightningcss 编译：

```ts
transformCss({ filename: filePath, code: Buffer.from(code), cssModules: true, minify: true })
```

`filename` 传的是真实文件路径。**实测**（`.tmp/w159-hash-check.mjs`，同一份 CSS 内容喂三个文件名）：

| 文件名 | 导出 |
| --- | --- |
| `config-manager.module.css` | `{"badge":"dUFUJW_badge","title":"dUFUJW_title"}` |
| `base.module.css` | `{"badge":"_5zjT0a_badge","title":"_5zjT0a_title"}` |
| `library.module.css` | `{"badge":"_0yqgiq_badge","title":"_0yqgiq_title"}` |

三个不同前缀 ⇒ 同名类在拆开后的文件里各有独立命名空间，**不会互相覆盖**。

### 0.2 `@import` **不透传** exports —— 这是 Step A 只能做「影子拆分」的原因

**实测**（`.tmp/w159-import-check.mjs`）：聚合层 `@import "./part.module.css"; .local{…}` 的导出是
`{"local":"YixxJG_local"}` —— 被导入文件的 `.badge` / `.title` **不在**聚合层的 exports 里，
而且 lightningcss 在 CSS Modules 模式下**不展开** import（产物里 `@import` 原样保留）。

推论：**不能让 `config-manager.module.css` 变成纯 `@import` 聚合层**。一旦原文件不再持有那些类，
105 个 `import css from '.../config-manager.module.css'` 立刻拿到 `undefined`，全站无样式。

所以 Step A 的实际形态是：

- 11 个新文件就位（内容是原文件的 section 副本）
- **原文件 `config-manager.module.css` 一个字不改**
- Step B 才逐个目录切换 import，切完再删原文件

### 0.3 hash 含文件名 ⇒ 切换瞬间整体重算

类名 hash 由「文件名 + 内容」算出。Step B 每切换一个 import，那个文件的类名 hash 就变一次。
**这在构建期完成、运行时一致，不是运行时风险**；但意味着 Step B 不能「改一半跑起来看」——
必须整目录切换、构建、验证三屏，再切下一个目录。

## 1. 拆分表

源文件 **8962 行 / 20 个 section / 803 个唯一类名**。

| 目标文件 | 角色 | 包含 section | 行数 | 类数 |
| --- | --- | --- | ---: | ---: |
| `base.module.css` | 公共层 | tokens / host-tokens / shell / primitives / surfaces / data-display / overlays / view-spacing / responsive / motion | 3642 | 301 |
| `page-home.module.css` | 空间层 | home | 757 | 62 |
| `page-backups.module.css` | 空间层 | backups | 125 | 11 |
| `page-export-import.module.css` | 空间层 | export-import | 1720 | 180 |
| `page-foreign-import.module.css` | 空间层 | foreign-import | 151 | 11 |
| `widget-rollback.module.css` | 空间层 | rollback | 291 | 27 |
| `widget-consult.module.css` | 空间层 | consult | 327 | 31 |
| `widget-merge-market.module.css` | 空间层 | merge-market | 712 | 75 |
| `widget-coverage.module.css` | 空间层 | coverage | 322 | 40 |
| `mirror-chat.module.css` | 空间层 | chat-entry | 543 | 40 |
| `legacy.module.css` | 空间层 | legacy-views | 504 | 62 |

（行数含各文件头的 11 行说明；类数由 lightningcss 编译后的 exports 统计。）

**完整性验证**（`.tmp/w159-verify.mjs`）：11 个文件全部编译成功，类名并集 **803 = 源 803**，
**缺失 0、多余 0**。

## 2. 公共层边界是怎么定的

**判据**：`kind=base` 的 10 个 section 是「105 个文件都会用到」的那批 —— 原语（按钮/徽章/输入/弹窗壳）、
表面与浮层、token 层、响应式与动效。它们改动频率低，单写者不构成瓶颈。

**没有按「谁在用」重新分组**，因为：

- `@section` 是历史演化出来的真实边界，注释里大量判据指向 section id（`docs/plans/.../design-system-skeleton.md` §2 的锚点表就按这张表切）；重新分组会让那些指针全部失效。
- 按「类的引用方」分组需要每次都跑引用分析，边界会随代码漂移 —— 那不是一个能长期守住的边界。

## 3. 公共层里的一个真问题（Step B 之后必须处理）

`base/primitives`（1260 行）里混着**空间专属类**：

| 类 | 出现 | 实际归属 |
| --- | ---: | --- |
| `artifactRow` 一族 | 15 处 | 产物库（library） |
| `artifactAxis` | 4 处 | 产物库 |
| `diffUnified` 一族 | 7 处 | 产物库 / 恢复计划 |

它们住在 `primitives` 是历史原因（产物库功能后加，塞进了原语层）。
**后果**：产物库组改这些类 = 改公共层 ⇒ 与所有人在同一个文件上冲突，拆分对它没有帮助。

**建议**：Step B 完成后做一次二次切分，把 `artifactRow` / `artifactAxis` / `diffUnified` 一族
移到 `page-library.module.css`（新建）或并入 `legacy.module.css`。这件事**不在 Step A 做** ——
Step A 的边界必须与现有 `@section` 对齐，否则完整性验证就没有判据。

## 4. Step B 的做法（待确认后执行）

1. **先切一个目录**：`src/client/library/`（6 个文件）。把 `import css from '../config-manager.module.css'`
   改成 `import css from '../base.module.css'` + `import page from '../page-library.module.css'`，
   引用改写为 `page.artifactRow` / `css.badge`。
2. 构建 → 三屏真机（环境 / 同步 / 首页，都不依赖登录态）→ 确认无白屏、样式在位。
3. 逐个目录推进：`home`(3) → `chat`(3) → `environment`(2) → `export`(2) → `import`(9) →
   `recovery`(9) → `sync`(30) → `market`(8) → `about`(4) → `task`/`consult`/`history`(各 1) →
   `common`(25) → `ConfigManagerSection.tsx`(1)。
4. 全部切完后删 `config-manager.module.css`，把棘轮表里的单文件上限换成「每个新文件各自的上限」。

## 5. 风险清单（Step B 最容易漏的地方）

| 风险 | 为什么容易漏 | 缓解 |
| --- | --- | --- |
| **同一个类在两个文件里都定义** | 拆分时按 section 切，但同一个类可能有多条规则散在不同 section（`.card` 在 primitives、`.card + .card` 在别处） | Step B 前先跑一次「类名 × 所在 section」的全表，确认没有跨 section 的同名类 |
| **`css.X` 改成 `page.X` 时漏改一处** | 一个文件里可能有 20+ 处引用，手改必漏 | 用脚本按文件重写，改完跑 `css-ref-guard` 的变体（扫 `css.` / `page.` / `base.` 全部前缀） |
| **`color-mix` 里的类名没换** | 只在 `className={css.x}` 里换，`color-mix` 里是变量不是类名，不受影响 —— 但 `.diffUnified` 那种拼接 `css.a + ' ' + css.b` 的手写拼接会漏一个 | 脚本按 `\bcss\.` 全局匹配，不依赖 `className` 上下文 |
| **`common/` 25 个文件的循环依赖** | 公共层组件自己也引用页面类（如 `RunsCenter` 引 `.runsSummary`，而 `.runsSummary` 在 widget section） | 切换前先跑一遍「common 下的 tsx 引用了哪些非 base 类」，把这些类并入 base 或让 common 也 import 空间层 |
| **守卫失效** | 三道 CSS 守卫都硬编码 `config-manager.module.css` 单文件 | Step C 才改；Step B 期间守卫只扫旧文件 ⇒ **新文件里的违规不受检**。Step B 必须与 Step C 同轮或紧邻 |

## 6. 交付清单

- 11 个 `.module.css`（`src/client/` 下，与 `config-manager.module.css` 同目录）
- 原 `config-manager.module.css` **未改动**（`git status` 可核对）
- 本文档
- 验证脚本与结果见 §1 末尾

生成脚本：`.tmp/w159-split.mjs.bak`（已改名为 `.bak`，**禁止重跑**；不入库，`.tmp/` 被忽略）；验证脚本：`.tmp/w159-verify.mjs`。
两份脚本都是幂等的 —— 重跑会按当前源文件重新切。

> **Step B 开始后不要再跑切分脚本。** 切出来的 11 个文件从此是手改的源；
> 重跑会按 `config-manager.module.css` 覆盖它们，把 Step B 的搬家、钩子类、选择器改写全部冲掉
> （W166 实测踩过：`--apply` 与手工编辑混用会丢改动）。要重新切，先删掉 Step B 的所有改动。

## 7. Step B 第一批（W166）实测出来的三条规矩

样板目录 `src/client/library/` 已经切完，三道门全绿。以下是这一步踩出来的、后面每个目录都会遇到的规矩。

### 7.1 跨分片的类名引用一律失配 —— 实测，不是推测

lightningcss 的 CSS Modules 会给**文件里每个类选择器**加本文件前缀，不管那个类是不是在本文件定义。
实测（`.tmp/w166-composes-probe.mjs`）：

| 写法 | 编译产物 | 后果 |
| --- | --- | --- |
| `.artifactTitle > .chip` | `.<page>_artifactTitle > .<page>_chip` | DOM 上是 `.<base>_chip` ⇒ 规则静默失效 |
| `.artifactTitle > :global(.chip)` | `.<page>_artifactTitle > .chip` | 同样失配（元素带的是 hash 类） |
| `composes: chip from './base.css'` | 导出 `composes` 依赖 | 依赖 tsdown 解析，未验证，别用 |

**所以空间层不能写「`.本层类 .公共类`」这种后代微调。** 两种正当写法：

1. **钩子类透传**：公共原语接受 `className`（`Chip` 已有；`MoreMenu` 本批新增），空间层把自己的类传进去，
   选择器两侧就都是本文件的类。样板里两处：`.artifactTitle > .artifactChip`、`.artifactActions .artifactMore > button`。
2. **改成元素选择器**：微调对象是「本容器里的按钮」这类结构位置时，写 `.libraryFooter button`
   而不是 `.libraryFooter .ghostButton`（后者要写公共层的类名）。特异性 0,1,1 仍压得过原语的 0,1,0。

钩子类不属于源文件，`w159-verify.mjs` 里有一份 `HOOK_CLASSES` 白名单；**新增钩子必须登记进这一节**。

### 7.2 骨架规则会被落在「第一个用到它的空间」里

`.viewBody`（页面根纵向 flex：`flex:1 1 auto / display:flex / column / min-height:0 / min-width:0`）
原本长在 `export-import` 节。单文件时靠层叠对**所有**页面生效，拆开后产物库拿不到 ⇒ `display:block`，
列表撑不开、页脚上浮。实测像素差 **17.8%**，而 computed-style 对比报 **0 行**（映射表只比属性，不比布局来源）。

判据：**页面骨架类（`.viewBody` / `.shellMain` / `.pagePad`）只能住 base。** 切下一个目录前先跑
「本目录用到的类，定义在哪个 section」，凡不是 base 的骨架类，先搬进 base 再切。

### 7.3 三道门缺一不可，`style-diff` 单独放不出来 7.2

| 门 | 抓什么 | 本批结果 |
| --- | --- | --- |
| `npm run build` | 语法/引用/打包 | exit 0 |
| `style-diff.mjs --space library-page --screen library` | 逐条 computed style | 0 行（**漏掉了 7.2**） |
| `compare_design`（1280x800，只比 main 槽位） | 像素 | 0.7%（切分前基线也是 0.7%，图 sha 一致） |
| `npm run check:css` | token 三层 / scale / 孤儿 | exit 0，孤儿 0 |

**教训**：`compare_design` 的 `size` 要填外壳自己的 1280×800，填 562×664 会把槽位裁成 109×577，
差出 35.8% 的假阳性。

## 8. Step B 之后的再切分记录（W166）

`base/primitives` 里的产物库专属类已搬到 `page-library.module.css`：

- 17 个类、38 个规则块、171 行：`artifactRow` 一族（`artifactRow` / `artifactRowHead` / `artifactAxis` /
  `artifactDot` / `artifactMain` / `artifactTitle` / `artifactName` / `artifactNameMono` / `artifactMeta` /
  `artifactBadges` / `artifactActions` / `artifactExpand` / `artifactDetailWrap` / `artifactDetailInner` /
  `artifactDetail` / `artifactList`）+ `rowPrimary`
- **`diffUnified` 一族没有搬**：它被 `common/data/DiffTable.tsx` 使用（跨空间），留在 base，归属待裁。
- 搬入判据用「哪个 tsx 用」核对：`artifact*` 只被 `src/client/library/` 用（`Skeleton.tsx` 那条是注释）。

**库目录 6 个 tsx 里切了 3 个**（第一批）：`ArtifactRow` / `ArtifactDetail` / `LibraryPanel`。

### 8.1 第二批（W173）：按「引用面」补齐 6 个文件

判据（Chief 裁定）：**单一空间用 → 搬进该空间；多空间用 → 留 base。**

| 族 | 原位置 | 搬到 | 依据 |
| --- | --- | --- | --- |
| `restorePlan*`（10 类 / 13 块 / 120 行） | page-export-import | **page-library** | 只有 `RestorePlanView` 用 |
| `inspect*`（7 类 / 7 块 / 51 行） | widget-merge-market + page-export-import | **page-library** | 只有 `BackupInspectView` / `LibraryActions` 用 |
| `confirmNote*`（2 类 / 2 块 / 22 行） | widget-merge-market | **page-library** | 只有 `LibraryActions` 用 |
| `diff*`（23 类 / 29 块 / 198 行） | page-export-import | **base** | `diffPane` 还被 recovery、`diffStatAdd/Del` 还被 `common/data/DiffTable` 用 |
| `statRow` / `statRowStack` / `statRowWrap`（3 类 / 5 块 / 35 行） | page-export-import | **base** | **29 个 tsx 用**（全空间） |
| `pull*`（6 类 / 6 块 / 51 行） | widget-merge-market | **base** | import + library 两个空间用 |
| `report*`（15 类 + 3 类 / 23 块 / 186 行） | page-export-import + widget-merge-market | **base** | 20 个 tsx 用（about/common/consult/env/export/import/library/recovery/sync） |

**`diffUnified*` 仍在 base**（被 `common/data/DiffTable.tsx` 跨空间使用），与 `diff*` 同处公共层。

第三处钩子类：`.restorePlanGroupHead .groupLabel` → `.restorePlanGroupHead .restorePlanGroupLabel`
（`RestorePlanView` 里 `<span className={`${css.groupLabel} ${page.restorePlanGroupLabel}`}>`）。

### 8.2 「骨架/布局规则散落」是反复出现的坑，先扫再切

第二次踩到同一类问题：`.statRow` 的 `display:flex / align-items / flex-wrap / gap` 长在 `export-import` 节，
base 只留了 `.viewBody > .statRow` 的 margin 归零。切完 `RestorePlanView` 后统计表变 `display:block`。

**切目录前先跑这件检查**（`.tmp/w173-misfiled.mjs`）：把「本目录 tsx 用到的类」逐个数出来，
看它们有哪些规则落在 base 以外的分片里 —— 命中就是骨架规则散落，先搬进 base 再切。

## 9. Step A′ 去重对账（W166，2026-12-09 收尾）

> 口径：行数一律按**字节里的 `\n` 个数**（`readFileSync` + `match(/\n/g)`），
> 不用 PowerShell `Get-Content` —— 本机实测同一文件两者差 501 行（8467 vs 8968），
> `Get-Content` 在这批文件上不可信，用它算出来的行数一律作废。
> 类名一律以 **lightningcss 编译后的 exports** 为准；正则只作交叉印证。

### 9.1 类名集合对账

| 量 | 数 |
| --- | ---: |
| 主文件 `config-manager.module.css`（lightningcss exports） | **803** |
| 主文件（去注释后 `/\.([A-Za-z_][\w-]*)/` 正则） | 786 |
| 12 个分片并集（lightningcss exports） | **805** |
| 12 个分片并集（去注释正则） | 788 |

- **差集（主有分片无）= 0**
- **差集（分片有主无）= 2**：`artifactChip`、`artifactMore` ——
  不是丢内容，是 §7.1 的**钩子类**（空间层把自己的类透传给公共原语用，源文件里本来没有）。
  已登记在 `w159-verify.mjs` 的 `HOOK_CLASSES` 白名单。
- 原始正则（含注释文本）口径：主 846 / 分片 849，多出的 3 个是
  `artifactChip`、`artifactMore`、`module`（来自注释里的 `.module.css` 字样），非真实类。

判定：**类名零丢失、零多余**（钩子类按白名单计）。

### 9.2 行数对账

| 量 | 行 |
| --- | ---: |
| 主文件 | **8968** |
| 12 个分片合计 | **9140** |
| 其中各文件头（注释块 + 后随空行）合计 | 159 |
| 差值（分片 − 主） | **+172** |
| 扣掉文件头后的残差 | **+13** |

残差 13 行的构成：20 个 section 末尾空行在拼接时的归并（`w159-split.mjs` 用 `\n\n` 连接）
＋ `page-library.module.css` 头部多出的搬家说明行。**不是内容差异** ——
内容有没有少，用下面这条判据单独证，不靠行数：
用当前主文件重跑切分到 `.tmp/expected/`，10 个非 base 分片与实际文件**逐字节相同**（`Buffer.equals`）；
base 搬库后再做「整块减去搬走区间」的**行级多重集比对**，只剩 3 行差异，
全部是 §7.1 的刻意改写（`.chip` → `.artifactChip`、`.navMoreRoot` → `.artifactMore` ×2）。

### 9.3 base.module.css 减少的行去哪儿了

重切产出 → 搬库后 → 实际落盘：`3626 行 body → 3508 行 body → 3529 行（含 21 行文件头）`。

| 去向 | 行 |
| --- | ---: |
| 搬到 `page-library.module.css`（37 条顶层规则 + 1 条 `@media` 子规则，逐字搬运） | 142 行能在 page 里逐字找到 |
| 搬家时连带搬走的注释块（描述已搬走规则的注释） | 14 |
| 连续空行压成 2 个（搬家处的断口） | 5 |
| 刻意改写的 3 条 selector（旧写法消失、新写法在 page 里） | 3 |
| 其余（`@media` 内未搬的 10 条子规则与它们的注释原样留下） | 0（不增不减） |

**产物库时间线段的权威归属（逐条）**：

| 类 | 现在定义在哪 | base 里还有吗 |
| --- | --- | --- |
| `.artifactList` / `.artifactRow` / `.artifactRowHead` / `.artifactAxis` / `.artifactDot` / `.artifactExpand` / `.artifactMain` / `.artifactTitle` / `.artifactName` / `.artifactNameMono` / `.artifactMeta` / `.artifactBadges` / `.artifactActions` / `.artifactDetailWrap` / `.artifactDetailInner` / `.artifactDetail` | `page-library.module.css` | **没有**（`base` 里 `.artifact*` 开头的规则行 = 0，只剩 2 处注释文字引用） |
| `.artifactChip` / `.artifactMore`（钩子） | `page-library.module.css` | 没有（源文件里本就没有） |
| `.rowPrimary` | 只在 `page-library.module.css` 作为 `.artifactActions .rowPrimary` 出现 | 源文件与 base 都没有单独定义，不是原语 |

**哪些是权威**：`config-manager.module.css` 仍是当前唯一生效路径（102 个 tsx 还 import 它，
`main` 里的副本必须留着，否则中间态白屏）；`page-library.module.css` 是产物库的**唯一分片副本**，
`base.module.css` 已删干净 —— **不存在两份分片副本**。等 Step 6 删主文件时，
主文件里的这份副本随之消失，不会残留。

**没搬走、留在 base 的**：`diffUnified` 一族 7 处。它被 `src/client/common/data/DiffTable.tsx`
（以及恢复计划的差异视图）使用，跨空间 → 归属待裁决，不跟着产物库走。

### 9.4 「切 import 后样式不丢」的验证命令与实测退出码

| 命令 | 退出码 | 结果 |
| --- | ---: | --- |
| `node .tmp/w159-verify.mjs` | **0** | 12 个分片全部 lightningcss 编译通过；并集 805 / 源 803；缺失 0、多余 0（钩子 2 已白名单） |
| `node .tmp/w166-refcheck.mjs` | **1** | 扫 106 个 import CSS 的文件、**2297 处** `css.*` / `page.*` 引用；唯一命中是 `MoreMenu.tsx` 注释里的示例写法 `css.x`，判定**误报**，真实缺失 0 |
| `npm run build` | **0** | `Build complete in 2006ms` |
| `npm run check:css` | **0** | 44 项守卫全过；`[css-orphans]` 报孤儿 7 类（报告模式，不阻断） |
| `node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs` + `compare_design(library, 1280x800)` | — | **0.7%**（切分前基线 0.7%） |

**孤儿 7 类的解释**（不是真孤儿）：`.artifactDetail`/`.artifactDot`（文档在描述）+
`.artifactBadges`/`.artifactMain`/`.artifactMeta`/`.artifactName`/`.artifactNameMono`（可随时删）。
它们都是**主文件里的产物库副本**，在 3 个 tsx 切到 `page-library` 之后失去引用。
`check-css-orphans.mjs` 现在只扫主文件，看不见 `page-library.module.css` ——
这正是 §5 说的「守卫硬编码单文件」，**Step C 必须改成多文件**，否则每切一个目录就多出一批假孤儿。

**A/B 排除法（这一步的关键证据）**：把 `ArtifactRow` / `ArtifactDetail` / `LibraryPanel`
的 import 临时回退成 `config-manager.module.css`、其余不动，重出图 → **0.7%**；
切回 `base` + `page-library` → **0.7%**。两次同值 ⇒ 切 import 没有改变渲染。

### 9.5 本轮的并发写入事故（写进文档，避免重犯）

同一时段有另一个写者在对同一批文件做同样的工作，实测到的现象：

- `base.module.css`、3 个 library tsx 在工作区里被**回滚到 HEAD**，`page-library.module.css`（未跟踪）被删掉；
- 两次读取之间文件行数变化（`base` 3263 → 3705 → 3477 → 3522），测到的中间态里 `page-library` 缺选择器行；
- 复核时发现这批改动已被另一个提交 `bdacfe62` 收录（含 `base` / `page-library` / 3 个 tsx / 本节文档）。

后果与结论：拆分期间 `src/client/*.module.css` 的写权限必须收敛到一个人；
任何一次 `w159-split.mjs --apply` 都会覆盖手工编辑过的分片（§6 的警告就是这么来的）。
测量一律先拍 sha、连测两次确认盘面稳定，再取数。

## 10. 夜间裁决记录（2026-12-09 · W175）

### 10.1 裁决：Step B 推迟，样式回到单一路径

两条路径并存（99+ 个 tsx 读主文件、6 个 library 文件读分片）时，任何一次改类都要双写，夜间必分叉。
**裁决 = 回退 library 的 import，Step B 放到 57 屏改完之后一次性做。**

回退明细（提交 `4bd5a10f`，6 个文件 / 11 条 import，全部改回 `../config-manager.module.css`）：

| 文件 | 回退到 |
| --- | --- |
| `library/ArtifactRow.tsx` | `bdacfe62~1` |
| `library/ArtifactDetail.tsx` | `bdacfe62~1` |
| `library/LibraryPanel.tsx` | `bdacfe62~1` |
| `library/BackupInspectView.tsx` | `7fec0539~1` |
| `library/LibraryActions.tsx` | `7fec0539~1` |
| `library/RestorePlanView.tsx` | `7fec0539~1` |

回退后复测：`node .tmp/w173-imports.mjs` → 读主文件 **106 个文件 / 106 条**，读分片 **0 条**。
`typecheck` 0 / `build` 0 / `check:css` 0，`compare_design(library, 1280x800)` **0.7%**（与回退前同值 ⇒ 回退没改渲染）。

**分片文件一个都没删**（13 个 module.css 全在），它们是对账依据与 Step B 的成品。
⚠ 回退用的 ref 必须写 `~1`：cmd.exe 会把 `^` 当转义吃掉，
`git show bdacfe62^:file` 实际读到的是切换**之后**的版本（本轮踩过，第二次才纠正）。

### 10.2 裁决：library 的 3 个跨空间文件在 Step B 时「多 import」，不并进 base

`BackupInspectView` / `LibraryActions` / `RestorePlanView` 引用的
`restorePlan*` / `inspect*` / `pull*` / `report*` / `confirmNote*` 定义在
`page-export-import` / `widget-merge-market` 里，不是产物库专属类。

**裁决 = Step B 时让这 3 个文件同时 import 那两个空间层的 `*.module.css`，引用写各自的命名空间
（`xp.restorePlanRow` / `mk.pullBar`）。不把这些类搬进 base。**

理由（写成判据，后续照办）：

1. **base 不是杂物间。** 它只放「105 个文件都用的原语/壳/表面/浮层」；把导出空间与市场空间的规则塞进去，
   等于让所有空间为两个空间的样式付改动成本，§2 划边界的工作就白做了。
2. **多 import 的代价是显式的。** 一个文件 import 3 个 module.css 时，跨空间依赖在 import 行上看得见，
   code review 一眼能抓到；搬进 base 之后依赖消失，谁也说不清某条规则为什么在这里。
3. **前缀冲突可避免。** 各空间层用不同局部名（`css` / `page` / `xp` / `mk`），不会互相覆盖。

### 10.3 孤儿归因（Step C 结果）

`check:css` 的孤儿检测改扫全部 `*.module.css`、引用面按「局部标识符 → 所属 module」解析之后：

`[css-orphans] 扫描 13 个 module.css / 定义 787 类 / 代码引用 792 / 闭包后可达 798 / 孤儿 0 类`。

§9.4 里那 7 个「假孤儿」的成因确认：`.artifactDetail` / `.artifactDot`（文档在描述）+
`.artifactBadges` / `.artifactMain` / `.artifactMeta` / `.artifactName` / `.artifactNameMono`（可随时删）
—— 它们**只**出现在 `config-manager.module.css` 里，而 3 个 library tsx 当时已切到 `page-library`，
于是主文件那一份失去引用。定义面扩到 13 个文件后，`page-library` 那份被算作有引用，孤儿归零。
⇒ **没有真孤儿，也没有实现里未引用的类。**

## 11. Step B 重启清单（2026-12-09 22:13 推迟后写）

> 背景：Step B 被推迟到 57 屏全部达标之后（用户提交 `4bd5a10f`，把 library 6 个文件切回主文件）。
> 本节是重启时照做的顺序，**不是**「接着半成品往下做」——重启的第一步是把分片全部丢掉重切。

### 9.1 前置

- 57 屏全部达标。
- 重启前 `src/client/config-manager.module.css` 是**唯一权威**；`base.module.css` / `page-*.module.css` /
  `widget-*.module.css` / `legacy.module.css` / `mirror-chat.module.css` 一律视为**过期影子**。
- `page-library.module.css` 例外：它是二次切分的结论载体（见 §9.3），保留。

### 9.2 重切（旧分片全部丢弃，不要修补）

```bash
# ① 解封切分脚本：w159-split.mjs 已改名 .bak（防手滑重跑），先复制回来
cp .tmp/w159-split.mjs.bak .tmp/w159-split.mjs

# ② 按当时的主文件重切 11 个分片（覆盖式）
node .tmp/w159-split.mjs --apply

# ③ 并集校验：缺失 0 / 多余 0
node .tmp/w159-verify.mjs
```

- **不要在半成品上继续**：推迟期间 57 屏施工会持续改主文件，旧分片缺的规则不会自己补回来。
- 重切后 `page-library.module.css` 仍在，但里面那 40 类会与重切的 `base` 重复 —— 这是 §9.3 要处理的。
- 重切完立刻再跑一次 §9.5 的布局错位检查，数字会和今天的 92 不同（主文件长大了）。

### 9.3 二次切分（手工判过的结论，直接照搬）

按**引用面**判：单一空间用 → 搬进该空间；多空间用 → 留 base。

| 族 | 搬到 | 依据 |
| --- | --- | --- |
| `artifact*` 16 类 + `rowPrimary` | page-library | 只有 `library/` 用 |
| `restorePlan*` 10 类 | page-library | 只有 `RestorePlanView` 用 |
| `inspect*` 7 类 | page-library | 只有 `BackupInspectView` / `LibraryActions` 用 |
| `confirmNote*` 2 类 | page-library | 只有 `LibraryActions` 用 |
| `diff*` 23 类（含 `diffUnified*`） | **base** | recovery + `common/data/DiffTable` 也用 |
| `statRow*` 3 类 | **base** | 29 个 tsx、全空间 |
| `pull*` 6 类 | **base** | import + library |
| `report*` 18 类 | **base** | 20 个 tsx、9 个目录 |
| `.viewBody` 纵向 flex 五条 | **base** | 服务所有页面（原来长在 `export-import` 节） |

### 9.4 钩子类（跨分片后代选择器的唯一解）

CSS Modules 给**文件里每个类选择器**加本文件前缀，所以空间层不能写「`.本层类 .公共类`」。已知三处：

| 位置 | 原选择器 | 改成 |
| --- | --- | --- |
| `ArtifactRow.tsx` 的 Chip | `.artifactTitle > .chip` | `.artifactTitle > .artifactChip` + `<Chip className={page.artifactChip}>` |
| `ArtifactRow.tsx` 的 MoreMenu | `.artifactActions .navMoreRoot > button` | `.artifactActions .artifactMore > button` + `<MoreMenu className={page.artifactMore}>`（`MoreMenu` 已支持 `className`） |
| `RestorePlanView.tsx` 的分组标签 | `.restorePlanGroupHead .groupLabel` | `.restorePlanGroupHead .restorePlanGroupLabel` + `className={`${css.groupLabel} ${page.restorePlanGroupLabel}`}` |

还有一类不需要钩子类：**微调的是结构位置而不是某个公共类**时改元素选择器，如
`.libraryFooter .ghostButton, .libraryFooter .primaryButton` → `.libraryFooter button`（0,1,1 仍压得过 0,1,0）。

钩子类是要登记的：`w159-verify.mjs` 里有 `HOOK_CLASSES` 白名单，新增一条必须同时写进本节。

### 9.5 布局属性错位（每批切之前先跑）

```bash
node docs/plans/2026-12-08-ui-rebuild/audit/css-layout-homes.mjs
```

当前输出：**92 处**（**必定失配 9 处** + 跨目录 83 处）。必定失配那 9 处的目标类在 `base` 里也有
⇒ 规则会被本分片前缀改坏，切对应目录前先处理：

`.actionRow`(legacy) / `.cellMeta`(legacy) / `.snapshotList`(page-backups) / `.input`(page-export-import) /
`.pickerList` / `.pickerRoot` / `.pickerUnit` / `.tableScroll` / `.statRow`（page-export-import）

### 9.6 守卫（已完成，不用重做）

`2240bf80` 的四道守卫直接可用：

- `scripts/check-css-orphans.mjs` — 全部 `*.module.css` + 任意模块标识符前缀
- `src/client/css-token-guard.test.ts` / `css-scale-guard.test.ts` — 全部分片，含 `token-07` / `scale-08` 扫描面自检
- `tests/file-size-ratchet.test.ts` — `F-04` 分片上限 / `F-05` 总行数 / `F-06` 登记完整性

### 9.7 棘轮

13 个 module 各有上限（见 `tests/file-size-ratchet.test.ts` 的 `CSS_CEILINGS`），
总量 `CSS_TOTAL_CEILING = 18078` 是**过渡期**值（旧聚合层 8968 + 12 个分片）。
**删掉聚合层后总量必须下调到 ≈9110**；`F-06` 会拦住没登记的新分片。

### 9.8 每批验证（缺一不可）

```bash
npm run typecheck && npm run build && npm run check:css
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space <space>-page --screen <screen>
# compare_design 也必须跑：size 填 1280x800，只比 main 槽位
```

**只跑 style-diff 等于没验证**：`.viewBody` 那次结构性丢失，style-diff 报 0 行、像素差 17.8%。
报数字必须带 HEAD 对照（这是本批引入的，还是本来就有）。

### 9.9 顺序与估计

`home` 3 → `chat` 3 → `environment` 2 → `export` 2 → `import` 9 → `recovery` 9 → `sync` 30 →
`market` 8 → `about` 4 → `task`/`consult`/`history` 3 → **`common` 25（切前先报非 base 类清单）** →
`ConfigManagerSection.tsx` 1

12 批，合计约 **9–11 小时**（按 library 6 个文件两批约 1.5 小时的实际速度外推）。

### 11.10 容量预算：57 屏施工 vs 主文件 9115 行

**问题**：57 屏施工往 `config-manager.module.css` 里加规则，上限 9115、实测已 9016（**余量 99**，且每几分钟在动）。

**400 条新规则要多少行？** 三个口径，取中间的：

| 口径 | 行/规则 | 400 条 |
| --- | ---: | ---: |
| 现状文件平均（8968 行 / 1234 块，含注释与空行） | 5.2 | ≈ 2080 |
| 近期实际增量（`9740ef58` +7、`24d3db85` +31、`8eca7419` +15；按 57 屏 × 15 行外推） | 2–3 | **800–1200** |
| 极限紧凑（一条规则一行） | 1 | ≈ 400 |

判：**现实要 800–1200 行，最坏 2000 行。余量 99 行差一个数量级。**

**能腾多少（逐项实测）**：

| 腾法 | 可腾 | 代价 |
| --- | ---: | --- |
| 注释 ≥4 行的块（98 块 / 580 行）压成一行指针，理由搬 `DESIGN.md` | **≈ 480** | 必须先搬文档，否则文档漂移（`f4224af5` 已做过一轮：13 处腾 132 行） |
| `}` 后的空行（1020 处）按「同族连续规则」收紧，保留区块间空行 | **≈ 300** | 可读性小幅下降；同类规则本来就连读 |
| 删死类 | 0 | 孤儿已经是 0 |
| 合并重复声明集（`display:flex; align-items:center; gap:X` 三连极多） | 未估 | **改 JSX 与类名**，属还原工兵，且改 hash 布局，不建议在 57 屏期间动 |

合计**可腾约 780 行** ⇒ 预算上限可到 **9115 + 780 ≈ 9895**，覆盖 800–1200 的下半段，覆盖不了最坏值。

**建议顺序**：

1. 先做注释压指针（480 行）——唯一「净收益且不碰视觉」的腾法；做完 400 条规则有约 580 行余量。
2. 若 57 屏写到 1200 行以上，再做空行收紧（300 行）。
3. 仍不够 ⇒ **把 Step B 提前到分批版**：不等 57 屏全完，先把某个大空间（`sync` 30 文件 / `export-import`）的 CSS
   挪进自己的 module 并接线，一屏一屏切、一屏一屏验。聚合层一挪走两三千行，预算立刻回血。
   这条与 57 屏施工**可并行**，不需要排队。
4. **不许**的腾法：把规则塞进 `base.module.css` 换空间（917 行的棘轮会立刻接住，且边界白拆）。

**棘轮口径**：`CSS_CEILINGS` / `CSS_TOTAL_CEILING` 用**预算**（主文件 9115 + 12 个分片 9112 = 18227），
不用「当下实测」—— 在途施工会让实测每两分钟变一次，钉实测等于把人训练成忽略红灯。

## 12. Step C：守卫改多文件（W174）

拆分后旧守卫只读 `config-manager.module.css`，新分片里的违规**完全不受检**。四道全改：

| 守卫 | 改成 | 新增自检 |
| --- | --- | --- |
| `scripts/check-css-orphans.mjs` | 定义面 = 全部 `*.module.css`；引用面不再写死前缀 —— 先收集绑定到 `*.module.css` 的局部标识符（`css` / `page` / `base` / 任意命名），再按 `<标识符>.<类>` 取引用 | 无 |
| `src/client/css-token-guard.test.ts` | 全部分片；三层依赖规则与例外表**未放宽** | `token-07` 扫描面覆盖（必须扫到 base + 至少一个 page-*，且分片非空） |
| `src/client/css-scale-guard.test.ts` | 全部分片；允许集与 `SPACING_EXEMPT` **未放宽** | `scale-08` 扫描面覆盖 + 声明量下限（>1000，正则失效会先炸） |
| `tests/file-size-ratchet.test.ts` | 单文件上限拆成 `CSS_CEILINGS`（13 个 module 各一条）+ `CSS_TOTAL_CEILING` | `F-04` 分片上限 / `F-05` 总行数 / `F-06` 每个 module.css 必须登记 |

**两条口径**：

- `scale-05` 的豁免计数按「属性 + 值」**去重**。拆分过渡期同一条规则同时存在于旧聚合层与分片里，
  逐处计会把 1 处数成 2 处（实测 `22px` 从 1 变 2，是计数口径不是新增越界）。
- `CSS_TOTAL_CEILING = 18078` 是**过渡期**总量（旧聚合层 8968 + 12 个分片）。删掉聚合层后
  应落到 ≈9110，届时必须下调；这条存在的意义是「拆完不许变成每个都不超、加起来超了」。

**反自检结论**（守卫必须能红，否则绿灯没有意义）：

| 注入 | 守卫 | 结果 |
| --- | --- | --- |
| `.zzOrphanProbe` 加到 `page-home.module.css` | orphan | 孤儿 1，报 `page-home.module.css:L760`，`--fail` exit 1 |
| `var(--dsw-alias-state-warn-primary)` 写进分片规则 | token-01 | 红，且报「已扫 13 个 module.css，命中文件：[page-home.module.css]」——证明它真在看新文件 |
| `font-size: 10.5px` 写进分片规则 | scale-01 | 红 |
| 新建 `zz-probe.module.css` | F-06 | 红，点名该文件未登记 |
| 往 `base.module.css` 追加 30 行 | F-05 | 红，`18107 > 18078` |

### 12.1 每批切之前的布局错位检查

`docs/plans/2026-12-08-ui-rebuild/audit/css-layout-homes.mjs`：
扫所有空间分片里带布局属性（`display` / `flex*` / `grid*` / `align-*` / `justify-*` / `gap` /
`position` / `overflow*`）的规则，按目标类找到用它的目录，标出「定义在空间分片、却被别的目录用」。

当前输出：**错位 92 处**，其中**必然失配 9 处**（目标类在 base 里也有 ⇒ 规则会被本分片前缀改坏）：
`.actionRow`(legacy) / `.cellMeta`(legacy) / `.snapshotList`(page-backups) / `.input`(page-export-import) /
`.pickerList`(page-export-import) / `.tableScroll`(page-export-import) 等。
这 9 处要在对应目录切换前处理，否则又是一次「拆开就丢样式」。



