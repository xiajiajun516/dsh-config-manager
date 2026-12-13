# UI 一致性审计 —— 修复清单（可执行）

> 配套报告：`ui-consistency-audit.md`（问题判定与证据）。
> 本清单只给**改法**：`file:line` + before → after + 影响面 + 验证命令。
> 生成：2026-12-08 ｜ 状态：**未执行**，等待授权。清单本身不改任何文件。

## 0. 执行顺序与原则

1. 顺序 = P0 → P1 → P2 → P3。**P0 全部在 3 个文件内，先做完再动别的。**
2. 每改完一组，跑该组的验证命令，绿了再进下一组。
3. **不改 `sync-ui.css` / `dsh-shell.css`**（生成物，唯一源在 `sync-page`）。
4. **不改 `sync-page/`**（它是基准，改了基准所有结论作废）。
5. `three-pages` / `environment-page` 有 build 脚本（`build-pages.mjs` / `build-redesign.mjs`）—— **改之前先确认改的是手写层还是生成物**：生成物会被重跑覆盖，必须改脚本。

**先看分层——改错层等于白改**（下表为实测，不是推测）：

| 文件 | 性质 | 怎么改 |
|---|---|---|
| `*/*-ui.css`（`tp-ui` / `tp-x1` / `env-ui` / `home-ui` / `library-ui`） | **手写层** | ✅ 直接改 |
| `*/{sync-ui,dsh-shell}.css`（4 个副本） | **生成物** | ❌ 改 `sync-page/` 源 → `node build-shared.mjs` |
| `three-pages/*.html` | **生成物** | ❌ 改 `build-pages.mjs` → `node build-pages.mjs` |
| `environment-page/*.html` + 12 份内联 `<style>` | **生成物** | ❌ 改 `build-redesign.mjs` → `node build-redesign.mjs` → `node build-shared.mjs` |

**唯一写盘点**：
- `environment-page/_shared.mjs:114` `fs.writeFileSync(path.join(HERE, file), out)`（`renderPage` 在这里落盘）
- `three-pages/build-pages.mjs:665` `fs.writeFileSync(p.file, out)`，`:644` 写生成头注释
- `build-redesign.mjs:75-247` 是**一个 173 行的 `CSS` 常量**，被 `style: \`${CSS}…\`` 拼进 12 屏——**不是 12 份复制**（这解释了 P3-3 的「12 屏各 176 行」）

**推论**：env 的 12 屏内联 style 只有 1 个源；改 `<style>` 里任何规则 → 改 `build-redesign.mjs` 的 `CSS` 常量一次，重跑，12 屏同时生效。

---

## P0 · 4 条，全部是「样式没生效」，不是风格问题

### P0-1 `library-ui.css:70` 字面 `\n` 拆行

**影响**：`library` 6 屏的展开箭头——hover 无背景反馈、`[data-open]` 态不增亮。

before（1 行塞 3 条规则，中间是字面 `\n` 而非真换行）：
```css
[data-slot="main"] .lb-chev { opacity: 0.55; }\n[data-slot="main"] .lb-row:hover .lb-chev, [data-slot="main"] .lb-row[data-open] .lb-chev { opacity: 1; }\n[data-slot="main"] .lb-chev:hover { background: var(--dsh-line); color: var(--dsh-fg); opacity: 1; }
```

after（拆成 3 行，其余字节不变）：
```css
[data-slot="main"] .lb-chev { opacity: 0.55; }
[data-slot="main"] .lb-row:hover .lb-chev, [data-slot="main"] .lb-row[data-open] .lb-chev { opacity: 1; }
[data-slot="main"] .lb-chev:hover { background: var(--dsh-line); color: var(--dsh-fg); opacity: 1; }
```

**验证**：
```powershell
Select-String -Path ".tmp/design/library-page/library-ui.css" -Pattern '\\n' -Encoding UTF8   # 期望 0 命中
```

**风险**：零。拆出来的 3 条规则原文未改。

---

### P0-2 `library-restore.html:193-198` 三处 `undefined` 上屏

**影响**：`library-restore` report 状态的「需人工处理」行，用户直接看到英文 `undefined`。

before：
```html
<div class="lb-prow">
  <span class="lb-stat lb-stat-undefined">undefined</span>
  <span class="lb-prow-path" title="undefined">undefined</span>
  <span class="lb-prow-stat"><i style="font-style:normal;color:var(--sy-undefined)">undefined</i></span>
  
</div>
```

after（示意值，**内容由设计侧定**；关键是「不留 undefined、不引用未定义 token」）：
```html
<div class="lb-prow">
  <span class="lb-stat lb-stat-warn">需人工 1</span>
  <span class="lb-prow-path" title="snap-2026-12-07-2215 · 分区索引损坏">snap-2026-12-07-2215</span>
  <span class="lb-prow-stat"><i style="font-style:normal;color:var(--sy-warn)">索引损坏，需重建</i></span>
</div>
```

**依据**：`--sy-warn` 定义在 `sync-ui.css:31`（`#8f5406` / dark `#e2a53c`）；`.lb-stat-warn` 在 `:190` 已使用，是现存类。

**验证**：
```powershell
Select-String -Path ".tmp/design/library-page/*.html" -Pattern 'undefined' -Encoding UTF8        # 期望 0
Select-String -Path ".tmp/design/library-page/*.css"  -Pattern 'sy-undefined' -Encoding UTF8     # 期望 0
```

**风险**：低。只改 1 屏 1 处；示意文本可随时替换。

---

### P0-3 `env-rollback-preview.html` 三个类零定义

**影响**：回退预览的差异表（`.p-table`）落浏览器默认样式——默认边框、默认字体、默认单元格内距，与同页 `.ev-card` 完全不同的观感。`.p-num`（10 处）承担数字列对齐，也全失效。

**落点**（全部集中在这 1 屏）：

| 类 | 行 | 处理 |
|---|---|---|
| `.p-num` ×10 | `268`（th×2）、`279`、`280`、`290`、`291`、`301`、`302`、`312`、`313` | **改用已定义的 `.ev-num`**（`env-ui.css:179`，`tabular-nums`） |
| `.p-table` ×1 | `266` | **补定义**（基准没有表格样式，必须自建） |
| `.p-fix` ×1 | `254` | **删掉**（`.ev-title` 已自带 flex + spacer，该修饰类无作用） |

**落点在生成器，不在 html**（实测：`.p-num` / `.p-table` / `.p-fix` 在 `build-redesign.mjs` 的 `CSS` 常量里 **0 处**，但 body 模板里有）：

| 类 | 生成器行 | 原文 |
|---|---|---|
| `.p-fix` | `build-redesign.mjs:66` | `const previewHead = (right = '') => \`<div class="ev-title p-fix">` |
| `.p-num` | `:705`、`:706`、`:719`（×2 th） | `<td class="p-num">${lines}</td>` 等 |
| `.p-table` | `:717` | `<table class="p-table" style="margin-top:6px">` |

**改法 1 — 换类名（`.p-num` → 已有的 `.ev-num`），改生成器**：
```powershell
$g = ".tmp/design/environment-page/build-redesign.mjs"
$t = [System.IO.File]::ReadAllText((Resolve-Path $g), [System.Text.Encoding]::UTF8)
$t = $t -replace 'class="p-num"', 'class="ev-num"'
$t = $t -replace '<div class="ev-title p-fix">', '<div class="ev-title">'
[System.IO.File]::WriteAllText((Resolve-Path $g), $t, (New-Object System.Text.UTF8Encoding($false)))
```

**改法 2 — 补 `.p-table` 定义**：加进 **`env-ui.css`**（手写层，一次加载），**不要**加进生成器的 `CSS` 常量——那块会被原样拼进 12 屏的 `<style>`，继续加规则等于把 P3-3 的 173 行再养胖。

```css
/* 差异表：与 .ev-card 同边框节奏，行高对齐 §4 的表格行 */
[data-slot="main"] .p-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--ev-fs-table);
  color: var(--dsh-fg);
}
[data-slot="main"] .p-table th,
[data-slot="main"] .p-table td {
  padding: 6px 8px;
  text-align: left;
  vertical-align: middle;
  border-bottom: 1px solid var(--ev-line);
}
[data-slot="main"] .p-table th {
  font-weight: 500;
  color: var(--sy-muted);
}
[data-slot="main"] .p-table tr:last-child td { border-bottom: 0; }
```

**改法 3 — 重跑生成器**：
```powershell
Set-Location ".tmp/design/environment-page"
node build-redesign.mjs
node build-shared.mjs
```

**为什么必须走生成器**：`_shared.mjs:114` 的 `fs.writeFileSync` 会在每次 `node build-redesign.mjs` 时覆盖 `env-rollback-preview.html`。直改 html 会**在下次构建时无声回滚**——这类"改了但没生效"正是本审计 P0-1 的同型问题。

**验证**：
```powershell
Select-String -Path ".tmp/design/environment-page/*.html" -Pattern 'p-num|p-table|p-fix' -Encoding UTF8   # 换完后 p-num/p-fix 应为 0；p-table 保留 1（已有定义）
```

---

### P0-4 `--dsh-emphasis` 12 处引用、0 处定义 → 开关恒为绿色

**判定修正（合并时更新）**：不是「声明失效」。原文是 `var(--dsh-emphasis, var(--sy-ok))`，**带显式 fallback**，所以 fallback 恒定生效。作者显然知道可能没定义，但把兜底色选成了 `--sy-ok`（绿），基准是 `--dsh-accent`（蓝）。

**影响**：`environment-page` 12 屏的开关开态全部是**绿色 55% 混色**，其余三页与基准是**蓝色实色**。

**落点：1 处，不是 12 处**（实测）。它在 `build-redesign.mjs:144` 的 `CSS` 常量里（常量范围 `L75-247`，共 173 行），被拼进 12 屏：

```css
/* build-redesign.mjs:144 */
[data-slot="main"] .p-switch[data-on] { background: color-mix(in srgb, var(--dsh-emphasis, var(--sy-ok)) 55%, transparent); }
```

12 屏 `env-*.html:82`（`env-cleanup` 是 `:83`）那份是**副本**，改常量重跑后自动同步。

**改法 A（保守，只修色相，1 行）**——加进 `env-ui.css`（手写层）：
```css
[data-slot="main"] { --dsh-emphasis: var(--dsh-accent); }
```
`var()` 第一参数随即生效，fallback 不再被用。**但 `55%` 混色还在**——基准是实色 `var(--dsh-accent)`，所以 A 只解决「绿变蓝」，不解决「半透明 vs 实色」。

**改法 B（推荐，与基准对齐，改生成器 1 行）**：
```powershell
$g = ".tmp/design/environment-page/build-redesign.mjs"
$t = [System.IO.File]::ReadAllText((Resolve-Path $g), [System.Text.Encoding]::UTF8)
$t = $t -replace 'color-mix\(in srgb, var\(--dsh-emphasis, var\(--sy-ok\)\) 55%, transparent\)', 'var(--dsh-accent)'
[System.IO.File]::WriteAllText((Resolve-Path $g), $t, (New-Object System.Text.UTF8Encoding($false)))
Set-Location ".tmp/design/environment-page"; node build-redesign.mjs; node build-shared.mjs
```
B 同时解决三件事：颜色对、实色对、不再依赖一个从未定义的变量。

**附带的独立性**：开关的尺寸/圆角/圆点还有 7 项差异（属 P1-3），与本条分开修。本条只修开态底色。

**验证**（改 B 后）：
```powershell
Select-String ".tmp/design/environment-page/build-redesign.mjs" -Pattern 'dsh-emphasis' -Encoding UTF8   # 期望 0
Select-String ".tmp/design/environment-page/env-profiles.html" -Pattern 'dsh-emphasis' -Encoding UTF8    # 期望 0（重跑后）
```

---

## P1 · 16 条，按组修（组内同源）

### 组 A · 圆角与线宽（P1-4 / P1-5 / P1-14 / P2-1）

| 目标 | 落点 | before → after |
|---|---|---|
| tp 的 7px → sm 8px | `tp-ui.css:44 :61 :100 :233 :404 :427 :522`、`tp-x1.css` `.hm-card-act` | `border-radius: 7px` → `border-radius: var(--tp-r)`（`--tp-r` 已纯转发 `--dsh-radius-sm` = 8px） |
| tp 的 3/4/5/9/10/14px | `tp-ui.css` 其余字面量 | 按语义归到 `var(--tp-r)`（小件）或 `var(--dsh-radius-md)`（12，弹层/中件）或 `var(--dsh-radius-lg)`（16，卡/弹窗） |
| env 三档低一档 | `env-ui.css` 的 `--ev-r-1/2/3` | `4px/6px/8px` → `8px/12px/16px`（对齐 `--dsh-radius-sm/md/lg`） |
| 0.5px 线 → 1px | `environment-page` 12 屏 + `env-ui.css`，共 **63 处** | `0.5px` → `1px`（批量） |
| history 内联骨架 8px vs `.tp-select` 7px | `history.html:175-180` | 随「tp 7px→8px」一起归位后，两者自然一致 |

**批量命令（0.5px → 1px，先预览）**：
```powershell
Get-ChildItem ".tmp/design/environment-page" -File -Include *.html,*.css -Recurse |
  Select-String -Pattern '0\.5px' -Encoding UTF8 | Measure-Object | Select -Expand Count   # 期望 63
```
> 正式替换前先复制到 `.tmp/fixbackup/`，逐文件核对命中数再写。

**注意**：`border-radius: 7px` 在 `tp-ui.css:522` 是 `.tp-skel-btn`（骨架），与 `history.html` 内联骨架的 8px 是同类元素——统一到 `var(--tp-r)` 后 P2-1 一并消解。

---

### 组 B · 字号（P1-6 / P1-7 / P1-8）

| 目标 | 落点 | before → after |
|---|---|---|
| tp 20px 超基准 H1 | `tp-ui.css:318` `.tp-sumnum` | `font-size: 20px` → `18px`（H1 档） |
| tp 14.5px 弹窗标题 | `tp-ui.css:568` `.tp-dtitle` | `font-size: 14.5px` → `15px`（H2 档，`.sy-dialog-title` 同档） |
| library 13.5px | `library-ui.css` 2 处 | `13.5px` → `13px`（Body）或 `14px`（H3）——**按该处元素语义选，需逐处看上下文** |
| env base 12.5 → 13 | `env-ui.css` 的 `--ev-fs-base` | `12.5px` → `13px`（Body） |
| env table 12 → 12.5 | `env-ui.css` 的 `--ev-fs-table` | `12px` → `12.5px`（Small） |
| env `--ev-fs-metric` 同值异义 | `env-ui.css` | 值 18px 不变；**改注释说明它借用 H1 档**，或在 §2 补一条「指标数字复用 H1」 |

**注意**：`--ev-fs-base` / `--ev-fs-table` 改动会波及 12 屏所有正文与表格（因内联 style 引用这两个变量）。这是**预期的全局效果**，但要一次改、一次验。

---

### 组 C · 开关与图标（P1-3 / P1-12）

**开关**：`.p-switch` 7 项全部对齐基准 `.sy-switch`（`sync-ui.css:247-250`）：

| 属性 | env 现值 | 基准值 |
|---|---|---|
| `width` | 28px | **34px** |
| `height` | 16px | **20px** |
| `border-radius` | 8px | **999px** |
| 关态 `background` | `--dsh-line` | **`--dsh-hover`** |
| 开态 `background` | `color-mix(...55%, transparent)` | **`--dsh-accent`（实色）** |
| 圆点 `width/height` | 12px / 12px | **16px / 16px** |
| 圆点 `background` | `--dsh-card` | **`#fff`** |
| 圆点 `left`（开态） | 14px | **16px** |
| 圆点 `box-shadow` | `0 1px 2px rgba(0,0,0,.2)` ✓ | 同（无需改） |

**落点**：`env-ui.css` 的 `.p-switch` 规则（**不是** 12 屏内联那份——内联那份是 `.p-switch` 的重复定义，见 P1-10 的同类问题）。**先确认哪一份在实际生效**（内联 `<style>` 在 `<head>` 后、`env-ui.css` 之前还是之后决定优先级），再改那份。

**图标**：`tp-x1.css` 的 `.hm-card-act svg`：`width/height: 12px` → `14px`（基准小号档），`stroke-width: 1.8` → `1.6`。其余三目录未见 1.8。

---

### 组 D · 弹窗与抽屉（P1-1 / P1-2 / P2-3）

**统一目标**（`sync-ui.css:229-235`）：`position:fixed` 居中、`width:520px`、`max-height:740px`、`border-radius:var(--dsh-radius-lg)`（16）、`box-shadow:0 24px 64px rgba(0,0,0,.28)`、遮罩 `rgba(15,17,21,.32)` + `backdrop-filter:blur(3px) saturate(.9)`、`z-index` 30（遮罩）/ 31（弹窗）。

| 偏离 | 落点 | 改法 |
|---|---|---|
| home-picker 单独 620 | `home-ui.css` 或 `picker.html` | 删掉 `max-height:620`，继承 740 |
| library 全改 absolute + 668 | `library-ui.css` | `position:absolute`→`fixed`、`668`→`740`；遮罩同步 `fixed` |
| library 宽度 460 / 420 | `library-pull` / `library-delete` 行内 | 收回到 520（如确需窄弹窗，**先在 `DESIGN.md` 立档**，不在此清单私自决定） |
| tp 620 / radius 14 / shadow 60 / z40 / 遮罩色 | `tp-ui.css` 的 `.tp-dialog` / `.tp-veil` | 620→740、14→16、`0 60px`→`0 24px 64px`、`.24`→`.28`、z40→31、遮罩 `rgba(12,14,18,.34)`→`rgba(15,17,21,.32)`、补 `saturate(.9)` |
| env 抽屉 180 左置 | `env-incident-drawer.html:253` 行内 | 改回 `.p-drawerwrap` 右置 340；或反过来改基座——**二选一需定**（见 §9-⑩ 同类归属问题） |

**P2-3**（library `absolute`）与 P1-1 是同一处改动，合并做。

---

### 组 E · 过渡（P1-15）

四目录 `transition` 实测：home **0** / library **2** / tp **0** / env **1**（基准 6 类元素）。

**统一目标**（`§8`）：
```css
--sy-ease: cubic-bezier(0.23, 1, 0.32, 1);   /* 已在 sync-ui.css，直接引用 */
```
- 可交互元素背景/颜色：`transition: background 150ms var(--sy-ease), color 150ms var(--sy-ease)`
- 菜单项/选项：`120ms`
- transform（按钮/选择行）：`160ms`
- `:active`：`scale(.92)` 图标钮 / `scale(.97)` 按钮 / `scale(.995)` 选择行

**落点**：四份私有层的按钮/图标钮/输入/选择/菜单项/行 hover。**这是覆盖面最广的一条**，建议按「先按钮与图标钮，再行与菜单，最后 transform」三批走。

---

### 组 F · 派生色（P1-16）

env 的 `color-mix()` **88 处** → 基准的具名 soft token：
- `--sy-ok-soft`（`sync-ui.css:30`）
- `--sy-warn-soft`（`:32`）
- `--sy-danger-soft`（`:34`）
- `--sy-info-soft`（`:36`）

**注意**：`color-mix` 用于 tint 是 `AGENTS.md` UI 段允许的写法（限定 `var(--cm-*)`）。这里是 mockup 层绕开 soft token 自算，**改完要逐屏看色差**——`55%` 混色与 `--sy-*-soft` 的 `.10/.14` alpha 不等价，会真的变色。

这条**不建议批量替换**，按语义逐处对。

---

### 组 G · 输入框底色（P1-13）

`home-ui.css:184` 对 `.sy-input` 的同特异度覆盖：
```css
/* before */
[data-slot="main"] .sy-input { background: var(--dsh-card); }
/* after：删掉这一行，回到基准 */
/* sync-ui.css:252 的 .sy-input 用 background: var(--dsh-bg) */
```

**先确认用途**：如果这行是给加密态输入框（`export` 屏 encrypt 状态）特意做的，**不能直接删**——应改成只作用于那个状态（`[data-state="encrypt"] .sy-input`）。删除前先问这一处是谁加的。

---

### 组 H · 多实现收敛（P1-9 / P1-10 / P1-11）

- **P1-9 骨架两套**：`history.html:175-180` 内联手写（`border-radius:8px`/`7px` 直接写在 `style` 里）vs `about.html:77-80` 用 `.tp-skel-*` 组件。
  → **统一用组件那套**：history 的 6 个 `<span class="tp-skel" style="…">` 改成 `.tp-skel-*` 类 + 宽度属性类，不写行内 `style`。
  收益：同时消掉 P2-1（同页 8px vs 7px 自相矛盾）与 P3-4 的一部分行内 style。
- **P1-10 状态派发两套**：library 私有层的 `.lb-b-on` **0 处使用**（死代码）→ 删；实际派发是 6 份页内 `<style>` → 归并进 `library-ui.css`。
  机制二选一（`[data-state]` 属性派发 vs 类派发）**需定**：基准与 home 用属性派发，建议统一到属性派发。
- **P1-11 徽标 3 套 → 2 套**：基准自己有 `.sy-tag`（radius 6）与 `.sy-pd-badge`（radius 5）两套，第三套私有实现删掉，归到这两套之一。

---

## P2 · 1 条独立（另 2 条已并入 P1）

### P2-2 `.p-cols` 300px vs 行内 330px

`env-repair-layout` / `env-repair-sessions` 两屏行内写 330px，基座是 300px。
→ **统一到 300px**（基座为准），并确认 330 不是为修某个溢出临时加的。330 不在 8 栅格上，本身也不合理。

---

## P3 · 4 条，工作量最大，收益是「以后好改」

### P3-3 env 的内联 `<style>`：**1 个常量被拼 12 次**（先做这条，其余会变简单）

**真相（实测，纠正原始事实表的表述）**：不是 12 份各写各的。`build-redesign.mjs:75-247` 是**一个 173 行的 `CSS` 常量**，被每屏的 `style: \`${CSS}…\`` 拼进去，12 屏各得一份副本。

| 事实 | 数据 |
|---|---|
| `CSS` 常量 | `build-redesign.mjs:75-247`，**173 行** |
| 拼接后每屏 | 176 / 177 行 |
| 12 屏合计 | **2115 行**，是基座 `env-ui.css`（547 行）的 **3.9 倍** |
| 9 屏字节相同 | `sha 2D087C4D`（另 3 屏尾部多追 1 行，故 177 行） |
| 共享块规则数 | **94 条** |
| 单屏实际用到 | **7–19 条**（**79%–93% 是死规则**） |
| 基座自述 | `env-ui.css:2`「基座，勿在屏里重定义」—— 12 屏全部违反 |

**修法（比原估简单得多，改 1 个文件）**：

1. 把 `CSS` 常量（173 行）**整段移入 `env-ui.css`**——基座只加载一次。
2. 生成器里 `style: \`${CSS}…\`` → `style: \`…\``，只留该屏真正独有的追加行（如 `[data-slot="main"] .p-link { text-decoration: none; }`）。
3. 移入后与 `env-ui.css` 已有规则**重复的**删掉（这一步消掉 79%–93%）。
4. 重跑：
   ```powershell
   Set-Location ".tmp/design/environment-page"; node build-redesign.mjs; node build-shared.mjs
   ```
5. 逐屏 `check_design` 确认无回归。

**为什么这条先做**：做完后 P1-3（开关）、P1-14（0.5px）、P1-15（transition）、P1-16（color-mix）、P2-2（`.p-cols`）的落点从「12 × N 处」收敛成「1 × N 处」，`<style>` 总量降 79%+。

### P3-4 行内 `style` 41 处

与 P3-3 同批处理：`style="width:58%"`、`style="margin-top:6px"` 这类布局内联值，移进类或 CSS 变量。

### P3-1 字号字面量

home 56 / library 33 / tp 38 处 `font-size:` 字面量（成员口径含 `font:` 简写为 62 / 39）。
→ **在组 B 修完之后再做**：先把档位收敛到 7 档，再把重复档位提成变量（`--tp-fs-*` 或直接用 `--sy-*` 体系）。顺序反了会白做两遍。

### P3-2 深色主题

home / library 私有层**零自定义属性** → 深色下行为未定义。
→ **需先定策**（§9-③）：是「只做浅色稿」还是漏做。若要做，补 `[data-theme="dark"]` 覆盖（基准 `sync-ui.css:17-28` 覆盖 10 个 `--sy-*`）。

---

## 附录 A · 不建议在本轮做的

| 项 | 原因 |
|---|---|
| 改 `DESIGN.md` 的控件高度三档 | §9-① 是规范侧决策（IconButton 26 vs 28 自相矛盾），改了会牵动实现层 8683 行 CSS 的判据 |
| Mockup → 实现层 `--cm-*` 映射 | §9-⑦ 已裁定不做：映射目标本身不唯一 |
| 把 tp 的 9px / 10px / 3px 圆角保留 | 基准只有 3 档 + 5 处受控字面量，这五档无出处，应归并 |
| 统一 `scrollbar-gutter` | §6 排除项 4：env 的 `scrollbar-gutter:stable` 是有意防抖，不改 |

## 附录 B · 一次跑完的验证

```powershell
# P0 四项（改完后全部应为 0 命中，除 p-table 定义那 1 处）
Select-String ".tmp/design/library-page/*.css" -Pattern '\\n' -Encoding UTF8
Select-String ".tmp/design/library-page/*.html" -Pattern 'undefined' -Encoding UTF8
Select-String ".tmp/design/environment-page/*.html" -Pattern 'p-num|p-fix' -Encoding UTF8
Select-String ".tmp/design/environment-page/*.html" -Pattern 'p-table' -Encoding UTF8   # 期望 1（合理保留）

# P0-4 变量已定义
Select-String ".tmp/design/environment-page/env-ui.css" -Pattern 'dsh-emphasis' -Encoding UTF8   # 期望 1

# 圆角与字号回归（各目录目标值）
Select-String ".tmp/design/three-pages/*.css" -Pattern 'border-radius:\s*(3|4|5|7|9|10|14)px' -Encoding UTF8  # 期望 0
Select-String ".tmp/design/three-pages/tp-ui.css" -Pattern 'font-size:\s*(14\.5|20)px' -Encoding UTF8        # 期望 0
```

## 附录 C · 回滚

改前先整目录复制（`.tmp/` 已被 `.gitignore:51` 忽略，不会污染仓库）：
```powershell
New-Item -ItemType Directory -Force ".tmp/fixbackup" | Out-Null
Copy-Item ".tmp/design/*-page/*.css" ".tmp/fixbackup/" -Force
Copy-Item ".tmp/design/*-page/*.html" ".tmp/fixbackup/" -Force
```
回滚：从 `.tmp/fixbackup/` 复制回去。**不要用 `git checkout --`**（`AGENTS.md` 禁令）。

---

## 执行记录（2026-12-08 20:10，P0 四条已落地）

用户授权「执行全部」后，按 §0 顺序执行 **P0 四条**。**P1–P3 未动。**

### 改动文件（5 个手写/生成源 + 13 个生成物）

| 文件 | 改动 |
|---|---|
| `library-page/library-ui.css` | `:70` 一行 3 规则含 2 个字面 `\n` → 拆成 L70–L72 三行 |
| `library-page/build-pages.mjs` | `:428` `planRow('warn','人工',…)` **位置参数 → 对象参数** |
| `environment-page/build-redesign.mjs` | `:144` 开关 `color-mix(…var(--dsh-emphasis, var(--sy-ok)) 55%…)` → `var(--dsh-accent)`；`class="p-num"`×4 → `class="ev-num"`；`<div class="ev-title p-fix">` → `<div class="ev-title">` |
| `environment-page/env-ui.css` | 末尾追加 19 行 `.p-table` 定义（547 → **566 行**） |
| 生成物 | `library-restore.html`（`3A33A375B85B`→`B87650CDE4DB`）+ env 12 屏全部重出 |

### P0-2 的根因（与原清单表述不同，已修正）

不是「缺数据」。`build-pages.mjs:428` 用**位置参数**调用 `planRow`：

```js
planRow('warn','人工','mcp/servers.json','2 项','warn',false,'…')   // ← 错
```

而 `planRow`（`:343`）签名是**对象解构**：

```js
const planRow = ({ tone, tag, path, statText, statTone, ... }) => …
```

→ 每个字段取到 `undefined`，于是 `lb-stat-${tone}` 拼出 `lb-stat-undefined`、`title="${path}"` 拼出 `title="undefined"`、`var(--sy-${statTone})` 拼出 `var(--sy-undefined)`。**一处调用修正，三处 undefined 同时消失。**

### 验证（13 项全 PASS）

| 项 | 断言 | 结果 |
|---|---|---|
| P0-1 | `library-ui.css` 字面 `\n` | **0** |
| P0-1 | L70/71/72 三条规则独立成行 | **PASS** |
| P0-1 | `.lb-row:hover .lb-chev` / `[data-open]` / `.lb-chev:hover` 各 1 | **1 / 1 / 1** |
| P0-2 | library 6 屏 html `undefined` | **0** |
| P0-2 | `lb-stat-undefined` / `sy-undefined` | **0 / 0** |
| P0-3 | env 12 屏 `p-num` / `p-fix` | **0 / 0** |
| P0-3 | `ev-num`（原 13 + 改入 10） | **23** |
| P0-3 | `env-ui.css` 中 `.p-table` 选择器 | **5 条** |
| P0-3 | 12 屏均 `<link env-ui.css>` | **12/12 YES**（否则 `.p-table` 不生效） |
| P0-3 | rollback-preview 标签闭合 table/tr/td/th/tbody/thead | **全部 OK**（5/5、16/16、4/4） |
| P0-4 | env 12 屏 `dsh-emphasis` | **0** |
| P0-4 | `.p-switch[data-on]` = `var(--dsh-accent)` | **12/12** |
| P0-4 | `55%` 混色残留 | **0** |

### 回归（未受影响的文件必须字节不变）

| 文件 | 期望 hash | 实际 |
|---|---|---|
| `library.html` | `DD19E5DD8C2B` | **一致** |
| `library-consult.html` | `C4DEE0C4AE7C` | **一致** |
| `library-delete.html` | `BC9DB6D4F1F2` | **一致** |
| `library-inspect.html` | `85DE3398DBC7` | **一致** |
| `library-pull.html` | `22F70BE1F37D` | **一致** |

→ `planRow` 修正只影响 report 状态，library 其余 5 屏**字节未变**。

### 回滚

`.tmp/fixbackup/` 存了 6 个文件的改前副本（`目录--文件名` 命名）。

**注意**：整个 `.tmp/` 被 `.gitignore:51` 忽略，设计稿不在版本控制里 → **没有 git 回滚点**，只能靠这个备份目录。

单项回滚示例：

```powershell
Copy-Item ".tmp/fixbackup/library-page--library-ui.css" ".tmp/design/library-page/library-ui.css" -Force
```

生成物回滚后需重跑对应 build 才会与源同步。

### 第二轮执行（2026-12-08 20:20–20:35，P1 组 A–E + P1-11 + P2-2）

用户授权「继续推进，除非必须我决策否则不要问」。按 §P1–§P2 执行。

| 组 | 项 | 改动 | 落点 |
|---|---|---|---|
| **A** | P1-4 / P1-5 / P1-14 / P2-1 | tp 的 `7px`×7 + `8px`×5 → `var(--tp-r)`；`3px`×2 → `2px`；alert `9px` → `--dsh-radius-md`；dialog `14px` → `--dsh-radius-lg`；dclose `6px` → `var(--tp-r)`；opt `10px` → `--dsh-radius-md` | `tp-ui.css`、`tp-x1.css` |
| **A** | P1-5 | env `--ev-r-1/2/3` = `4/6/8` → **`8/12/16`**（一处改，12 屏全生效） | `env-ui.css:17-19` |
| **A** | P1-14 | `0.5px` → `1px`：生成器 **6** 处 + `env-ui.css` **2** 处 | `build-redesign.mjs`、`env-ui.css` |
| **B** | P1-6 | tp `20px`→`18px`（H1）、`14.5px`→`15px`（H2） | `tp-ui.css:318` `:568` |
| **B** | P1-7 | library `13.5px`×2 → `14px`（H3，对齐 `.sy-item-name`） | `library-ui.css:79` `:141` |
| **B** | P1-8 | env `--ev-fs-base` `12.5`→**`13`**、`--ev-fs-table` `12`→**`12.5`** | `env-ui.css:20-22` |
| **C** | P1-3 | 开关 7 项对齐基准：`28×16`→**`34×20`**、`radius 8`→**`999`**、关态 `--dsh-line`→**`--dsh-hover`**、圆点 `12`→**`16`**、圆点色 `--dsh-card`→**`#fff`**、开态位移 `14`→**`16`** | `build-redesign.mjs` CSS 常量 |
| **C** | P1-12 | `.hm-card-act svg` `12px`→**`14px`**、`stroke 1.8`→**`1.6`** | `tp-x1.css` |
| **D** | P1-1 | tp：`max-h 620`→**`740`**、`shadow .24/60`→**`.28/64`**、遮罩 `rgba(12,14,18,.34)`→**`rgba(15,17,21,.32)`**、补 **`saturate(.9)`**、`z 40`→**`30`** | `tp-ui.css:544-566` |
| **D** | P1-1 / P2-3 | library：`.lb-dlg` `absolute`→**`fixed`**、`668`→**`740`**；遮罩 `absolute`→**`fixed`** | `library-ui.css:145-146` |
| **D** | P1-1 | home：`max-height 620`→**`740`** | `home-ui.css` |
| **D** | P1-2 | env 抽屉：删掉行内 `grid-template-columns: 180px 1fr`，回到基座 **`1fr 340px`** 右置 | `build-redesign.mjs:861` |
| **E** | P1-15 | 四层补过渡：控件 `150ms` + `transform 160ms`、行/菜单 `120–150ms`，缓动全用 **`--sy-ease`** | 四份私有层末尾 |
| **H** | P1-11 | `.lb-tag`→`12px/r6`、`.lb-badge`→`12px/lh18`、`.lb-stat`→`12px/lh17/padding 1px 7px/r6`（对齐 `.sy-tag` 与 `.sy-pd-badge`） | `library-ui.css` |
| **P2** | P2-2 | env 行内 `330px`×2 → **`300px`**（回到基座栅格） | `build-redesign.mjs:543` `:730` |

**验证：30 项断言 PASS / 0 FAIL。** 四个 build 全部 `exit=0`（`library` / `three` / `home` 的 `build-pages.mjs`、`env` 的 `build-redesign.mjs` + `build-shared.mjs`）。

**基准保护**：`sync-page/sync-ui.css` = `C6BE9BDD14E8`、`dsh-shell.css` = `CA73A5383135`，与审计开始时一致，未被触碰。

### 三处判定修正（勘察后推翻了原清单的判断）

| 原判 | 实测与修正 |
|---|---|
| **P1-13** `.sy-input` 底被覆盖 = 不一致 | `home-ui.css:176-178` 的注释写明：这批 `.sy-*` 类是从 `sync-settings` 页搬来的**页面级样式**，「分区选择弹窗要与它长得一模一样，所以这里补齐同一份数值。改同步页那边时，这段要跟着改」。→ **有意的移植，两份必须同步**，不改，改判为合理差异 |
| **P1-16** `color-mix` 88 处 | 真实源头只有 **10 处**（生成器 6 + `env-ui.css` 4），88 是 12 屏重复计数。但 `--sy-*-soft` 是 `.10`/`.14` alpha，现用 30–45%，替换会**明显变淡**——这是改观感不是修 bug，**留给视觉确认，本轮不动** |
| **P1-9** history 内联骨架 | `history.html:175-180` 的内联 `8px/7px` 在 tp 的 7px→8px 归一后**已与 `.tp-select` 一致**，P2-1 自动消解。改用 `.tp-skel-*` 组件属重构，非一致性缺陷，本轮不做 |

### 第三轮执行（2026-12-08 20:40，P3-3 完成）

**把 `build-redesign.mjs:75-247` 的 171 行 `CSS` 常量整段移入 `env-ui.css`，生成器置空。**

| 项 | 前 | 后 |
|---|---|---|
| 生成器里的 `CSS` 常量 | 171 行 / 16 KB | **0**（`const CSS = \`\``） |
| 12 屏内联 `<style>` 合计 | **2115 行** | **51 行**（每屏 4–5 行，只剩 `.p-link` 这类单屏追加） |
| `env-ui.css` | 566 行 | 749 行 |
| **12 屏 + 基座总量** | 2681 行 | **800 行**（**净减 1881 行**） |

**为什么安全**：先做了选择器交集比对——`CSS` 常量 **122** 个选择器 vs `env-ui.css` **84** 个，**交集 0**。移入不改变任何层叠结果。

**验证**：
- 常量里的 122 个选择器在 `env-ui.css` 中 **0 缺失**
- 规则块 **206** = 84 原有 + 122 移入，完全吻合
- 大括号 206/206、注释 49/49 **配平**
- 12 屏 `<style>` 1 开 1 闭、`<!doctype>` 1、`</html>` 1，**12/12 OK**
- `node build-redesign.mjs` / `build-shared.mjs` 均 **exit=0**

**P3-4（40 处行内 `style`）判定为保留**：实测样本全是 `margin:6px 0 2px`、`margin-top:10px` 这类**一次性间距微调**，不是绕过 token 取色。改成单用途类反而增加维护面。基准自身也保留 3 处内联（白字/阴影）。

### 第四轮（2026-12-08 20:22，深色主题定案）

用户裁定「补 `[data-theme="dark"]`」。**勘察后结论：不需要补——机制本来完整，实测通过。** 只修了 1 处真破口。

| 事实 | 数据 |
|---|---|
| 深色机制 | `<html data-theme="dark">`（`dsh-shell.css:3` 自述）；`dsh-shell.css:24` 覆盖 **12** 个 `--dsh-*`、`sync-ui.css:17` 覆盖 **10** 个 `--sy-*` |
| 私有层硬编码颜色（精确扫描） | home **0**；library **1**；tp/env 的字面量**全在基准容许例外内**（危险按钮白字 / 遮罩 / 阴影 / 开关 `#fff` 圆点） |
| 唯一破口 | `library-ui.css:189` `rgba(255,255,255,.5)` → `color-mix(in srgb, var(--dsh-bg) 50%, transparent)`（一处表达式同时适配两主题） |
| 修后扫描 | 剩余 5 处颜色字面量，全部为基准例外 |

**实测**：造一份 `<html data-theme="dark">` 副本跑 `check_design`，library 的 **6 个状态 0 问题**（default / filtered / nomatch / empty / loading / sourcefail）。

**为什么原判「深色覆盖不完整」要收回**：`home-ui.css` / `library-ui.css` 的零自定义属性不是「未定义」，而是**完全依赖** `--sy-*` / `--dsh-*`；这两族在深色下都有覆盖，私有层自动跟随。给它们补一套 `[data-theme="dark"]` 覆盖等于**重复定义已有的值**。

**⚠ 工具口径冲突（不计入不一致）**：`check_design` 的 `dark: true` 模式**不写 `data-theme` 属性**，于是 `--sy-*` 仍是浅色值（`#5B6068` 配深底 `#1F1F22` = 2.6:1）、`--dsh-*` 却显示为深色 → 「一半深一半浅」的假象，同一批屏报 **50 条对比度告警**，给 `<html>` 加上属性后**全部归零**。
**后续预览深色：给 `<html>` 加 `data-theme="dark"` 再量，不要用 `check_design` 的 `dark` 参数。**

### 最终仍未做（3 项，均非一致性缺陷）

| 项 | 原因 |
|---|---|
| **P1-10**（library 状态派发两套机制） | 页内 `<style>` 总计仅 **38 行**（不是 176），体积无问题；实质是「`[data-state]` vs 类派发」的机制统一，属重构，**视觉零差异** |
| **P1-16**（`color-mix` → soft token） | 真实源头 10 处；替换会从 30–45% alpha 掉到 `.10`，**明显变淡**，是改观感不是修 bug，留待视觉确认 |
| **P3-1**（字号变量化） | 档位已收敛到基准 7 档（tp/library/env 各自用变量或 3–6 档字面量），变量化是纯债务清理 |

### 回滚

`.tmp/fixbackup/` 共 8 个改前副本。**`.tmp/` 被 `.gitignore:51` 忽略，设计稿无 git 回滚点。**

```powershell
# 全量回滚（源文件）
Get-ChildItem ".tmp/fixbackup" -File | ForEach-Object {
  $n = $_.Name -replace '^(.*?)--', ''
  $dir = ($_.Name -replace '--.*$','')
  Copy-Item $_.FullName ".tmp/design/$dir/$n" -Force
}
# 然后重跑四个 build 让生成物与源同步
```
