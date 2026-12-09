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

生成脚本：`.tmp/w159-split.mjs`（不入库，`.tmp/` 被忽略）；验证脚本：`.tmp/w159-verify.mjs`。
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

**库目录 6 个 tsx 里切了 3 个**：`ArtifactRow` / `ArtifactDetail` / `LibraryPanel`。
另外 3 个（`BackupInspectView` / `LibraryActions` / `RestorePlanView`）**一个产物库类都不用**，
它们引用的 `restorePlan*` / `inspect*` / `pull*` / `report*` 定义在 `page-export-import` / `widget-merge-market` 节里 ——
切它们就得让 library import 别的空间层，属于归属问题，留待裁决（明细见 W166 报告）。


