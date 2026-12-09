# `inline` 交互四项实测（真按键 + 真 DOM）

- 对象：`env-rollback`（`inline=true`，工兵 `85cefadd`）vs `sync-settings`（普通模态，对照）
- 方法：Playwright 真按键 `Escape` / `Tab`，读 `document.activeElement`、`#root[aria-hidden]`、`body[data-scroll-locked]`、`[data-cm-dialog][role]`
- 只读；未改 `src/**` / `*.module.css` / `.tmp/design/**`；基线 `HEAD 85cefadd`

---

## 0. 结论表（每格都是实测，不是读代码）

| 项 | `inline`（env-rollback） | 模态（sync-settings） | 差异是否来自 `inline` |
| --- | --- | --- | --- |
| 遮罩节点 `[class*="dialogMask"]` | **不存在** | 存在 | ✅ |
| `#root` 的 `aria-hidden` | **`null`**（背景未隐藏） | **`"true"`**（背景被隐藏） | ✅ |
| `body[data-scroll-locked]` | **`null`**（不锁滚动） | **`"1"`**（锁） | ✅ |
| `aria-modal` | `null` | `null` | — 两边都没有（Radix 只在特定配置写，`Modal` 未显式设置） |
| **焦点约束**：主动 `focus()` 一个弹窗外的页面按钮 | **能停留**（activeElement 就是它） | **被立刻拽回**（`focus()` 不生效） | ✅ |
| **焦点约束**：从外部再按一次 `Tab` | **留在外部**（落到页面「档案」按钮） | **被拽回弹窗内**（「同步内容」） | ✅ |
| `Escape` 关闭 | **能关**（关闭后 `[data-cm-dialog]` 为 false） | 能关 | 一致 |
| 关闭后焦点落在哪 | `body` | `body` | 两边相同（见 §3，**夹具伪差**） |
| `role` | `dialog` | `dialog` | 一致（建议见 §4） |

**一句话**：`inline` 把「遮罩 / 背景隐藏 / 滚动锁 / 焦点陷阱」四项全部去掉了，`Escape` 仍然能关，其余弹窗零影响（工兵对照组已验：`sync-settings` 20.1→20.92、`library` 0.7→0.73）。

---

## 1. `Escape`：**验了**

| 屏 | 按 ESC 前 | 按 ESC 后 |
| --- | --- | --- |
| `env-rollback`（inline） | `dialog:true, overlay:false`，activeElement = 页面「刷新」按钮 | **`dialog:false`**，activeElement = `body` |
| `sync-settings`（modal） | `dialog:true, overlay:true`，activeElement = 弹窗内「关闭」 | **`dialog:false, overlay:false`**，activeElement = `body` |

⇒ 非模态下 Radix 的 `DismissableLayer` **仍然处理 ESC**，`inline` 没有破坏关闭路径；`onEscapeKeyDown` 的 busy 守卫（`busy` 时 `preventDefault`）未改动。

---

## 2. `Tab` 焦点循环：**验了，且判据要换**

**第一次测法有坑，先记下来**：直接按 `Tab` 40 次，**两侧都是 0 次跑出容器**。这**不能**推出「两边都还在陷阱里」——因为 `env-rollback` 容器内有 **30 个**可聚焦元素（页面共 46），`sync-settings` 有 **21 个**（共 39），40 次 Tab 本来就可能还在容器里打转。

**正确判据**（本轮采用）：**主动把焦点移到容器外，看它能不能停留、再按 Tab 会不会被拽回**。

| 判据 | `inline` | 模态 |
| --- | --- | --- |
| `outsideBtn.focus()` 后 `activeElement` 是否是它 | **是**（「健康」按钮） | **否**（被拽回） |
| 再按 `Tab` 落点 | **容器外**（「档案」按钮，`insideDialog:false`） | **容器内**（「同步内容」） |

⇒ **`inline` 下焦点确实不困在块里**（页内块的正确行为）；模态下仍是陷阱。
`Modal.tsx` 用的是 `modal={inline ? false : true}`，这是 Radix 关陷阱的官方杠杆，比逐条 hack 可靠。

---

## 3. 「关闭后焦点回 `body`」是**夹具伪差**，不是 `inline` 缺陷

两侧 ESC 关闭后 `activeElement` 都落到 `body`。原因：**夹具是程序化打开弹窗**（`setDiffOpen(true)` 之类），DOM 里没有 `<Dialog.Trigger>`，Radix 的 `onCloseAutoFocus` 没有可还原的触发元素。
⇒ 真实产品里点按钮打开、ESC 关闭时，Radix 会**默认还原到触发元素**。**这条要在真机验一次**（`audit/real-device-probe.mjs` 那条路），不要拿夹具结论当产品结论。

---

## 4. `role`：建议 `inline` 时改 `region`（照 `TaskShell`）

**现状**：两侧都保留 `role="dialog"`，都没有 `aria-modal`。

**仓库既有约定**：`src/client/task/TaskShell.tsx:62-63`

```
// 不用 role="dialog"：导航条仍可点，这不是模态对话；aria-modal 也会谎报语义。
role="region"
```

这行注释和 `inline` 的处境**逐字对应**：页内块、导航仍可点、不是模态对话。

**建议**：`inline === true` 时把 `role` 改成 `region`（保留 `aria-label={title}` 作为可访问名）。

**风险实测**：全仓 grep `role="dialog"` / `[role=dialog]` 在 `src/**` 的 `.ts/.tsx/.css` 里 **0 命中** ⇒ 改 role 不会打断任何选择器或测试。

**但这是无障碍语义决策，要产品点头**：
- 保留 `dialog`（无 `aria-modal`）：合法（非模态 dialog 是 WAI-ARIA 认可的形态），读屏会播「对话框」；
- 改 `region`：与仓库页内面板一致，读屏播「区域」，不暗示模态。

---

## 4.5 待用户决定 · `role`（**不要自己改**）

| 选项 | 具体做法 | 好处 | 代价 | 读屏播报 |
| --- | --- | --- | --- | --- |
| **A 保留 `dialog`** | `role="dialog"` 不变（现状），仍不设 `aria-modal` | 零改动；非模态 dialog 是 WAI-ARIA 认可的合法形态 | 对页内块暗示「这是个对话框」，与「页内区块」的实际形态不符 | 「对话框」 |
| **B 改 `region`** | `inline === true` 时 `role="region"`，保留 `aria-label={title}` | 与仓库既有页内面板**逐字一致**（`TaskShell.tsx:62-63`）；不暗示模态 | 需改 `Modal.tsx` 一行（按 `inline` 分支） | 「区域」 |

**技术视角的建议：B（改 `region`）**，三条理由：
1. `TaskShell.tsx:62-63` 的注释与 `inline` 处境**逐字对应**——「导航条仍可点，这不是模态对话；`aria-modal` 也会谎报语义」；
2. `inline` 下遮罩、焦点陷阱、滚动锁、`aria-hidden` **四项全无**（本轮实测），模态语义一件都不成立；
3. **改 role 不会打断任何东西**：全仓 `role="dialog"` / `[role=dialog]` 在 `src/**` 的 `.ts/.tsx/.css` **0 命中**（实测）。

**但这是无障碍语义决定，不由实现方拍板**：
- 若用户选 A，则「页内块也是 dialog」这条要写进 `DESIGN.md`，后续所有页内化屏照此执行；
- 若用户选 B，改 `Modal.tsx` 一处（`role={inline ? 'region' : 'dialog'}`），并补一句单测断言两种模式下 role 不同。

**当前状态：未改。** 现网 `inline` 与模态**都是 `role="dialog"`**，等用户点头后再动。

---

## 5. 给用户点头用的四条（逐条附本轮实测）

| 语义 | 问题 | 本轮实测 | 建议 |
| --- | --- | --- | --- |
| ESC | 页内块还要不要 ESC 关？ | **能关**（两侧都关，且关闭路径未改） | 保留 |
| 焦点陷阱 | 页内块该不该把人锁住？ | **已经不锁**（主动聚焦外部能停留、Tab 不拽回） | 保持不锁 |
| 遮罩点击 | 没有遮罩了，「点空白关闭」怎么办？ | 遮罩节点**已不存在** ⇒ 该语义**消失** | 用「返回 / 取消」按钮替代（`TaskShell` 就是这么做的） |
| `aria-modal` / `role` | 页内块还是对话框吗？ | `aria-modal` 两侧都无；`role` 现仍是 `dialog`；0 处选择器依赖 | **改 `role="region"`**（照 TaskShell） |

---

## 6. 判定

| 项 | 判定 |
| --- | --- |
| ESC 关闭（真按键） | **PASS（验了）**：两侧都能关 |
| Tab 焦点循环（真按键 + 外部聚焦判据） | **PASS（验了）**：inline 不困、modal 仍困 |
| 遮罩 / `aria-hidden` / 滚动锁 | **PASS（验了）**：inline 三项全无、modal 三项全有 |
| `role` 建议 | **PASS**：建议 `region`，有 `TaskShell:62-63` 同源理由、grep 0 依赖；**当前未改**，待用户点头（§4.5） |
| 关闭后焦点还原 | **NOT VERIFIED**：夹具无 `Dialog.Trigger`，两侧都落 `body`，属夹具伪差；真机未验 |
| 其余 17 个弹窗零影响 | **PASS（引工兵实测）**：`sync-settings` / `library` 对照组在 0.8pp / 0.03pp 内 |
| `env-rollback` 剩余 15.9% 构成 | **NOT VERIFIED**：本轮未拆 |
