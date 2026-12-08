# 视觉冒烟（visual smoke）· 三轮接线的第一次真实渲染

> 作者：重构审计 · 2026-12-08 · 唯一派活方：重构总队长
> 方法出处：`docs/evidence/ui-design-system.md` §「视觉核验方法（无真机安装时的替代）」
> 为什么做这个：环境页（`ad4542da`）、首页库（`ede56bb7`）、设计系统官（`9b3063a9`）三份交付**全都把同一件事写进 NOT VERIFIED**——本机无插件渲染路径，25 屏一次真实渲染都没看过。这份是把那件事补上。

## 0. 能证明什么 / 不能证明什么

照 `ui-design-system.md` 的原口径，**分开写，不混**：

| 能证明 | 依据 |
| --- | --- |
| token 链真的解析（不是 invalid 值静默失效） | 58 个 `var(--dsw-*/--dsh-*)` 引用 vs 461 个原生定义做差集；79 个 `--cm-*` 全部递归解析到具体值（§4.1） |
| 两个主题都翻转 | 原生定义集 `body`（446 条）与 `body[data-ds-dark-theme]`（249 条）两份都进了页面；31/79 个 `--cm-*` 在两侧解析出不同值（§4.2） |
| 文字与底色对比度可读 | 无头浏览器按 564×690 真实渲染后量 computed 色值（§5，含每条的比值） |
| 控件盒模型正常 | 同一次量测里的「超出框 / 切开 / 叠压」三项（§5） |
| CSS Modules 的 hash 类名真的存在 | 页面用的是**编译产物里的真实类名**（`H87Y1q_*`），不是手写类名 |

| 不能证明 | 为什么 |
| --- | --- |
| 真实 React 树的分页交互、状态机跳转 | harness 是手写标记，没有 React、没有 store、没有 router |
| Portal / 层叠顺序（`z-index` 在真实 DOM 里的相对关系） | 菜单在 harness 里是静态 `position:absolute`，没走 Radix Portal |
| 溢出临界宽度（Stepper 到底多宽会裁） | 只验了真实文案与压测文案两个点，未做宽度扫描（见 §6 验不了 ③） |
| 真机上的字体回退（`--dsw-font-family` 在本机装了没有） | harness 用的是本机浏览器字体栈，与 Electron 渲染栈不完全同一 |

## 1. 复现命令（4 步，全部只读）

```bash
# ① 构建（插件 CSS 内联进 lib/client.js）
TEMP=.tmp/buildtmp npm run build          # ✔ Build complete，退出码 0

# ② 抽插件 CSS + 原生主题 CSS
node .tmp/vs/extract.mjs                  # → .tmp/vs/plugin.css（131,377 字符，类前缀 H87Y1q）
node .tmp/vs/check-theme.mjs              # → .tmp/vs/native-theme.css（14 个主题 css 合并）

# ③ 拼 harness（真实 hash 类名 + 真实主题 + 真实插件 CSS）
node .tmp/vs/build-harness.mjs            # → .tmp/vs/site/{light,dark}.html

# ④ 起本地 http（file:// 直开会报 Navigating to local URL is not allowed）
node .tmp/vs/serve.mjs                    # → http://127.0.0.1:58123/light.html
```

量测用宿主的无头浏览器链路（`preview_page` → `check_design` / `look_design`），尺寸固定 **564×690**（= 设置分区槽位真实可用尺寸）。

### 与文档给的方法的两处偏差（记账）

| 文档写的 | 实际 | 原因 |
| --- | --- | --- |
| 从 `<install>/resources/app.asar` 读 | **没有 app.asar**，已被 purge 成展开目录 | 本机 `resources/` 下只有 `app.asar.purge-manual.bak`；真实文件在 `resources/app/dsh/node_modules/@deepseek-ai/…`，直接读盘 |
| 原生 `@deepseek-ai/dsh-client-ui-primitives/lib/*.module.css` | **该包不存在**（本版 DSH 把 primitives 拆进各 `dsh-client-ui-*` 包，全盘 202 个 `.module.css`） | 本轮验的是**本插件自己的**组件样式，原生 Tag 不在验的范围内，故不阻塞；需要时按包名去取 |

## 2. 截图

| 文件 | 内容 |
| --- | --- |
| `.tmp/visual-smoke/light-full-1.jpg` | 浅色整屏（上半：Stepper / 档案行 / 命令菜单） |
| `.tmp/visual-smoke/light-full-2.jpg` | 浅色整屏（下半：接线新增元素 / token 色板 / 外壳类） |
| `.tmp/visual-smoke/dark-full.jpg` | 深色整屏 |
| `.tmp/visual-smoke/light-stepper-crop.jpg` | 浅色 Stepper 局部（`check_design` 给的 1.99:1 证据图） |

图在 `.tmp/` 下（已 gitignore），**不入库**；本文给路径与复现命令。

## 3. 逐项判定表

三项加粗的是总队长点的「最可能出问题」。

| # | 对象 | 验的是什么 | 浅色 | 深色 | 判定 |
| --- | --- | --- | --- | --- | --- |
| 1 | **环境页 `Stepper` 五步** | 564 宽内是否折行 / 裁切 | 不折行、不裁切 | 同 | **通过**（附机制风险，§5 R5） |
| 2 | **`⋯` 命令菜单** | 定位、右对齐、危险项 | 右端对齐（`data-align=end` 生效）、「删除」红字 | 同，红字仍可辨 | **有问题**（深色 4.05:1，§5 R3） |
| 3 | **`.profileRow` 行距** | `padding` 是否单源、元素是否换行 | `10px 14px` 单源确认；名称/徽章/按钮/`⋯` 同行 | 同 | **通过** |
| 4 | 分析页条目数徽章 | 两枚徽章是否挤压换行 | 「条目 1577」「12 个分区」同行不换行 | 同 | **通过**（深色 info 徽章 4.44:1，§5 R4） |
| 5 | 选择器「匹配 X 个分区 · Y 个条目」 | 工具条是否换行 | 与两枚徽章同一行放下 | 同 | **通过** |
| 6 | `46.7 MB` / `1.50 GiB` 格式化值 | 对齐、是否出现裸字节 | `kvRow` 基线对齐，无裸字节 | 同 | **通过** |
| 7 | `LAYOUT_ONLY` 外壳类（`viewBody`/`activityRows`/`snapshotList`/`statusBar`） | 是否被守卫改坏 | 滚动容器正常、状态条 28px 在位 | 同 | **通过** |
| 8 | token 链 | 是否有引用无定义的静默失效 | 56/58 解析，2 个有 fallback | 同 | **通过**（§4.1） |
| 9 | 双主题翻转 | 是否有硬编码不翻 | 31/79 翻转；硬编码仅 `#0000` 透明 | — | **通过**（§4.2） |

## 4. 特别检查三项

### 4.1 token 链是否真解析（不是 invalid 静默失效）

按 `ui-design-system.md` 的判据**逐条比对定义集与引用集做差，不凭「看着像蓝的」**：

```text
原生定义集（14 个主题 CSS 合并，去重）  = 461 个 --dsw-*/--dsh-*
  ├ body{…}                      = 446
  └ body[data-ds-dark-theme]{…}  = 249 条覆盖
插件引用集（var(--dsw-*/--dsh-*)）      = 58
  ├ 有定义                              = 56
  └ 无定义                              = 2
```

两个无定义的，**都带 fallback，所以不会静默失效**，但会悄悄取兜底值：

| token | 用在哪 | 兜底 |
| --- | --- | --- |
| `--dsh-chat-content-width` | 聊天接管区宽度 `calc(var(…,748px) * .702)` | 748px |
| `--dsh-content-font-size` | `--cm-fs-base` 在 `.chatEntryScope` 里的覆盖 | 14px |

全盘搜 `--dsh-content-font-size:` 的定义处数 = **0**（扫了 `resources/app` 下全部 css/js）。⇒ **聊天接管区的字号恒为 14px、宽度恒按 748px 算，不随宿主的「内容字号」设置变化**。这条要报，但**不是** §「已知的坑」里那种整条声明作废——它有兜底。

顺带核了那个著名的坑：`--dsw-alias-state-info-primary` **不在插件的 58 个引用里**（差集里没有），也就是说 2026-10-17 那次修复至今仍然成立。

`--cm-*` 自身：**79 个全部递归解析成功**，浅色/深色两侧都解析出具体值，0 个悬空。

### 4.2 两个主题是否都翻转

- 插件 CSS 里 `[data-ds-dark-theme]` 出现 **0 次**，`prefers-color-scheme` 出现 **0 次** ⇒ 插件**没有任何自己的深色分支**，深色完全靠原生 token 翻转。这是正确的架构（颜色三层单向依赖），代价是：**任何硬编码色值都会在深色下不翻**。
- 实测硬编码：hex 字面量去重后**只有 `#0000`（透明）**，6 处全是 `border:… solid #0000` / `border-color:#0000`（占位不画边），**不是色值欠债**。`rgb()/rgba()` 字面量 **0 处**。⇒ 设计系统官报的「硬编码 0 处」成立，口径是「唯一 hex 是 transparent」。
- 翻转覆盖率：31/79 个 `--cm-*` 两侧值不同；其余 48 个是尺寸/动效/z-index/圆角，本来就不该翻。

关键 token 双侧值（`node .tmp/vs/resolve2.mjs`）：

| token | 浅色 | 深色 |
| --- | --- | --- |
| `--cm-text-1` | `rgb(15, 17, 21)` | `rgb(249, 250, 251)` |
| `--cm-text-3` | `rgb(129, 133, 140)` | `rgb(173, 178, 184)` |
| `--cm-surface-1` | `rgb(255, 255, 255)` | `rgb(35, 35, 36)` |
| `--cm-accent` | `rgb(65, 118, 230)` | `rgb(122, 170, 255)` |
| `--cm-error` | `rgb(236, 19, 19)` | `rgb(242, 90, 90)` |
| `--cm-primary-fill` | `rgb(15, 17, 21)` | `rgb(249, 250, 251)` |
| **`--cm-ok`** | `rgb(34, 197, 94)` | **`rgb(34, 197, 94)`（不翻）** |
| **`--cm-warn`** | `rgb(245, 158, 11)` | **`rgb(245, 158, 11)`（不翻）** |

`--cm-ok` / `--cm-warn` 不翻是**两条值得记的**：深色下它们照样是这个绿/黄，而它们的消费点都是 `color-mix(... 10~16%, transparent)` 的淡底 → 见 §5 R1（浅色就已经 1.99:1）。

### 4.3 对比度是否可读

无头浏览器量到的 computed 色值（不是我按 token 手算的）：

| 场景 | 前景 / 背景 | 比值 | 门槛 | 判定 |
| --- | --- | --- | --- | --- |
| 浅 · Stepper 已完成点「✓」 | `#22C55E` / `#DCF6E5` | **1.99:1** | 4.5 | **有问题** |
| 浅 · Stepper 当前步数字「4」 | `#FFFFFF` / `#4176E6` | **4.23:1** | 4.5 | **有问题（差 0.27）** |
| 浅 · 分组小标题 / 待办步骤 | `#81858C` / `#FFFFFF` | 3.71:1 | 4.5 | 原生口径（见下） |
| 深 · info 徽章「运行中」 | `#7AAAFF` / `#394150` | **4.44:1** | 4.5 | **有问题（差 0.06）** |
| 深 · 菜单「删除」 | `#F25A5A` / `#2F2F33` | **4.05:1** | 4.5 | **有问题** |
| 深 · danger 按钮「删除」 | `#F25A5A` / `#2C2C2E` | **4.24:1** | 4.5 | **有问题** |

3.71:1 那条**不是本插件引入的**：`.groupLabel` 用的是原生 `--dsw-alias-label-tertiary`，配 `--dsw-alias-bg-layer-2`。要改得动原生 token，属于跨层决策，本轮只报不改。

## 5. 有问题的逐条（屏 / 元素 / 选择器 / 数字）

> 供派修复用。以下选择器都是 `config-manager.module.css` 里的真实源类名（编译后带 `H87Y1q_` 前缀）。

**R1 · 严重 · 浅色 · Stepper 已完成点对比度 1.99:1**

- 元素：`.stepperDot[data-state='done']`（17×17 圆点里的 `✓`）
- 现状：`color: var(--cm-ok)` + `background: color-mix(in srgb, var(--cm-ok) 16%, transparent)`
- 实测：`#22C55E` 配 `#DCF6E5` = **1.99:1**（要求 4.5）
- 影响面：**所有用 `Stepper` 的地方**（恢复流程 5 步、导入向导若用同原语），每个已完成步骤都有一个低对比标记
- 可选修法（**只报，不动**）：底色降到 8% 并把字形加深（`color-mix(ok 60%, #000)`），或改用「描边 + 实心勾」两极；`.badge[data-kind=ok]`（10% 底）同源，建议一并核

**R2 · 中 · 浅色 · Stepper 当前步白字 4.23:1**

- 元素：`.stepperDot[data-state='current']`（白字配 `--cm-accent`）
- 实测：`#FFFFFF` / `#4176E6` = **4.23:1**
- 注：**主按钮不受影响**——`.primaryButton` 用 `--cm-primary-fill`（浅色 `rgb(15,17,21)` 黑底），黑白对比 ~17:1

**R3 · 中 · 深色 · danger 文字 4.05 / 4.24:1**

- 元素 a：菜单项 `.selectOption[data-danger]`（`color: var(--cm-error)`）压在 `.selectMenu` 的 `--cm-menu-surface`（深色 `rgba(48,49,54,.64)`）上 = **4.05:1**
- 元素 b：`.dangerButton` = **4.24:1**
- 根因同一条：`--cm-error` 深色档 `rgb(242,90,90)` 在深底上不够亮

**R4 · 轻 · 深色 · info 徽章 4.44:1**

- 元素：`.badge[data-kind='info']`（`color: var(--cm-accent)` 深色 `rgb(122,170,255)` 配 10% 淡底）= **4.44:1**，差 0.06

**R5 · 机制风险（非当前缺陷）· `.viewBody` 没有 `overflow`**

- 实测规则：`.H87Y1q_viewBody{flex-direction:column;flex:auto;min-width:0;min-height:0;display:flex}` + `{.viewBody{gap:10px}}`，**无 `overflow`**；`.section{overflow:hidden}`。
- 后果：内容超出可用高度时**不滚动、不被自身裁切**，而是画到 `.statusBar` 上方（我在 harness 里刻意塞满 4 张卡就复现了：量测报「文字叠在一起 — 叠了 6px」）。
- 对重构的含义：**每屏内容高度必须真的放得下**，超 6px 就是叠压，没有任何滚动兜底。这条不是让你改 CSS，是提醒排内容时的硬预算。

**口径冲突（不是缺陷，按 DESIGN.md 为准）**

- `check_design` 报 7 条「字太小：11px（至少 12px）」，全部落在 `.groupLabel`（`--cm-fs-meta`）与 `.stepperLabel`（`--cm-fs-meta`）。
- `DESIGN.md` §4 把 11px 定为 meta 唯一档位，`check_design` 的可读性下限是 12px（移动/触控口径）。**按 `DESIGN.md` 判为合规**，不为消红改画面。

## 6. 验不了（为什么 + 已验什么）

| # | 验不了 | 已验什么 | 卡在哪 |
| --- | --- | --- | --- |
| ① | 真实点击链路（点开 `⋯` → 选「改名」→ 弹窗真的开） | 静态链条：菜单项 → `profileRowMenuPatch` → 与旧按钮逐字相同的 patch 字段（环境页 `ad4542da` 已证） | harness 无 React / 无 store，端口都是替身 |
| ② | Portal 层叠顺序（菜单是否被弹窗盖住） | z-index token 的解析值（`--cm-z-pop`/`--cm-z-modal`/`--cm-z-toast` 全部解析成功） | 静态 `position:absolute` 不走 Radix Portal |
| ③ | Stepper 溢出的**临界宽度** | 两个点：真实文案（`事故列表/预览/确认/执行/校验`）与压测文案（`事故列表与处置/恢复预览/二次确认/执行恢复/结果校验`）在 564 内**都不裁切** | `.stepper` 是 `display:flex; overflow-x:auto` + 隐藏滚动条 ⇒ 真溢出时表现为**静默裁切、可横向滚**，不会换行；没做宽度扫描就没有临界值 |
| ④ | 档案行**行间距**的精确值 | `.profileRow` 自身 `padding:10px 14px`（单源，实测规则）；行是 `role="list"` 容器的直接子元素，容器类名未命中 `profileList/profileRows/profileGrid`（3 个 grep 全 0） | harness 用 8px 间距复刻，而 `.viewBody{gap:10px}` ⇒ **截图的行距比产品紧约 2px**，这个差要记住 |
| ⑤ | 真机字体渲染 | 主题 CSS 里的 `--dsw-font-family` 解析成功（在 461 个定义里） | 浏览器字体栈 ≠ Electron 渲染栈 |

## 7. 结论

**这 25 屏的 CSS 面是健康的**：token 链 0 悬空、硬编码只有 transparent、两主题靠原生翻转、外壳类没被 `LAYOUT_ONLY` 守卫改坏、Stepper 在 564 内不裁、`⋯` 菜单右对齐与危险红字都成立、三处新接线（徽章 / 匹配计数 / 字节格式化）在窄画布里都不挤。

**但有 4 条对比度实打实不达标**，且**都不是三轮接线引入的**——它们是既有 token 档位的组合问题（`--cm-ok` 的 16% 淡底、`--cm-accent` 上的白字、`--cm-error` 的深色档）。其中 R1（1.99:1）值得优先修：它是「全部已完成步骤」的可读性，且 `--cm-ok` 深色档不翻转会放大它。

**给派活的建议**：R1–R4 是一组（都在 `module.css` 的颜色消费点，4 个类），环境页重构手上正在动这个文件，交给他一轮改完最省；R5 不需要改代码，写进各页的内容高度预算即可。
