# 弹窗族统一方案（2026-12-09 夜 · 分片官，只读取证）

明早决策用。所有结论都带源码行或今晚实测数字；**推算的地方逐条标注**。

## 1. 根因结论：**是同一个原语**，不是各屏各写

| 判据 | 证据 |
| --- | --- |
| 唯一实现 | `src/client/common/primitives/Modal.tsx:2` ——「基于 `@radix-ui/react-dialog` 的统一弹窗原语」，`:10` 写明它提供 `aria-modal / role=dialog、body 滚动锁定、Portal 渲染到 document.body`，`:13` 说明视觉沿用 `dialogMask / dialogCard / dialogHeader / dialogBody` 类 |
| Portal 挂载点 | 同文件 `:39-40`：Portal 指回插件根节点，**不是 `document.body`**（落在宿主弹窗的层叠上下文内） |
| 引用面 | **19 个文件** import 它，覆盖清单里的每一屏：`LibraryActions`（library 5）、`SyncSettingsDialog` / `ChannelConfigDialog` / `AutoApplyPickerDialog` / `SyncDiffDialog` / `SyncRestoreDialog` / `SyncPushDialogs`（sync）、`EnvironmentPanel` / `RollbackCard` / `SessionHealthDialog`（env）、`ReleaseNotesDialog`（about）、`RunsCenter`（activity-cancel）、`Drawer`（env 两个抽屉） |
| 抽屉不是另一套 | `common/layout/Drawer.tsx:5` 自己写着「与居中弹窗**逐条相同**，差别只有定位与尺寸」，`:18` `import { Modal }`，`:43-45` 直接复用 `Modal.Header/Body/Footer` |
| 唯一例外 | `chat/RollbackReviewDialog.tsx` 是内联手写 `css.dialogMask`（`Modal.tsx:6` 的注释也点名了这类历史写法）。**它不在我们要改的 13 屏里** |

**所以「稿画页内弹窗、实现全屏遮罩」不是十几种实现差异，是一个原语的行为 + 各屏自己的宽高类。**

共用 / 自有 分界：

| 共用（改一次影响全部） | 各屏自有（必须逐屏配） |
| --- | --- |
| Portal 到插件根、全屏 `dialogMask`、固定居中定位 | 内容组件（哪块正文） |
| 焦点陷阱、ESC、遮罩点击关闭、`aria-modal`、body 滚动锁 | 宽度/高度类（`dialogLibrary` / `dialogWide` / `dialogSync` / `dialogTop`） |
| 卸载时机（Radix 整棵 unmount） | 是否 `scroll`、页脚按钮组 |

## 2. 两条路线的代价

### 路线甲：改 `Modal` 原语一次统筹

- **一处改动**（`Modal.tsx`）理论上能救 **13 屏 + library 5 屏 = 18 屏**的容器形态。
- **波及面**：19 个 import 文件里的**每个弹窗**都会跟着变 —— 包括今晚不打算动的：导入向导（`PathPickerDialog`）、插件更新（`PluginUpdateDialog`）、会话健康（`SessionHealthDialog`）、导出确认、home 的排程/选择器弹窗。这些屏的稿**没有**做过「页内区块」的设计意图确认，一次改会让它们同时偏离稿。
- **`AutoApplyPickerDialog.tsx:8` 那条记录适用**：原文是「视图切换若把根元素从 `<Modal>` 换成别的组件，Radix 的 Portal / 遮罩 / 卡片会整棵 unmount → remount，遮罩淡入与卡片入场动画各重播一次 —— 用户看到的就是「先把设置弹窗关掉、再开一个新的」」。**但它约束的是「同一次交互内切换根元素」，不是「修改原语的默认定位」** —— 只要定位改动在挂载前决定、不引起 remount，这条不构成阻断。
- 代价：一次改动同时改变 18 屏视觉，**无法单屏回退**；验证成本高。

### 路线乙：逐屏加「页内模式」变体

- 实际做法仍是**改一处原语**（加一个默认关闭的 additive prop，如 `inline` / `inlineWidth`），然后**每个目标屏 1 行 opt-in**。
- 要改：`Modal.tsx` 1 处 + 每屏 1 行（13~18 行）。**不动内容组件**。
- 波及面：0 —— 不 opt-in 的弹窗行为完全不变。
- 回退：**单屏单提交可 `git revert`**。
- 代价：每屏要配自己的页内宽度/位置（稿的弹窗各不相同：settings 520、push-preview 544、rollback 抽屉 480…）。

### 推荐：**乙的粒度 + 甲的复用**（一处实现、按屏开关）

理由三条，都是今晚的数字：

1. 逐屏 opt-in 才能保住「今晚不动的 6 个弹窗」不被带偏（甲会全改）。
2. 一处实现才有复用价值 —— 18 屏各写一套 inline 容器就是 18 份焦点/ESC/滚动锁代码。
3. 单屏可回退对夜里最要紧：`env-profile-drawer` 已被证明「按稿盒子摆反而更差 3.6pp」，试点失败必须能一键退回。

## 3. 分批：先 2 屏试点，验证三件事

**试点 A：`sync-push-preview`（44.3%）**
- 依据：主块是「弹窗整块位置 + 底页露出 ≈16% 面积」（今晚实测红块 1/2/3/6）；改成页内后底页不再透出，预计 **−8~12pp（推算）**。
- 免验部分：映射与 `pp.item` 刚做完，改完的差异归因干净。

**试点 B：`env-rollback`（52.76% `.ev-body`）**
- 依据：去全屏遮罩实测值 **36.5pp**（环境夹具注入实验），是全家最大的一块。
- 预计：去遮罩后落在 **22.2% 附近（推算，来自身注入实验）**，仍不达标，但验证「mask 值」这条假设。

**试点必须验的三件事**（任一不成立就停）：
1. 像素确实下降（用 `pixel-diff.mjs --clip .ev-body` / `compare_design`，不看声明数）。
2. ESC / 焦点陷阱 / 遮罩点击 / body 滚动锁在页内模式下**没有丢**（见 §4）。
3. 关闭后焦点回到触发元素。

**成功后按「mask 值」从大到小铺开（推算值注明来源）**：

| 顺序 | 屏 | 现在 | 预期（推算） | 备注 |
| ---: | --- | ---: | ---: | --- |
| 1 | `env-rollback` | 52.76% | ~22% | 试点 B |
| 2 | `env-rollback-preview` | 55.38% | ~26% | mask 34.2pp |
| 3 | `sync-push-preview` | 44.3% | ~32~36% | 试点 A |
| 4 | `env-profile-drawer` | 43.9% | **先定抽屉几何再说** | mask 14.9pp，但按稿盒子摆 **−3.6pp**（内容为居中 480 宽排的），必须先决定「抽屉宽度/内容重排」 |
| 5 | `env-incident-drawer` | 27.8% | ~14% | 缺抽屉容器 + 背板，非 mask |
| 6 | `about-release-notes` | 37.2% | 未估 | 稿弹窗偏左被裁切，页内化后还有 4 处文案差 |
| 7 | `activity-cancel` | 35.4% | 未估 | 同上；夹具数据已对齐（12/2），差值全是容器 |
| 8 | library 5 屏 | 14.3%（inspect） | 逐屏 | Portal 模态 ↔ 页内区块 |
| 9 | `sync-settings` / `autosync` / `channel-config` | 33.6 / 28.3 / 29.9 | 见下 | **这三屏的第一大块不是 mask，是弹窗高度**（稿 740 vs 实现更矮）与夹具坐标，页内化不解决高度 |

## 4. 交互清单（改容器后逐项会变什么）

| 语义 | 现在（Radix Modal） | 页内模式后 | 要不要产品决定 |
| --- | --- | --- | --- |
| ESC 关闭 | Radix 提供 | 页内块没有天然 ESC；需自己挂 keydown 且只在「该块为当前焦点域」时生效 | **要**（页内块要不要响应 ESC） |
| 焦点陷阱 | 有（`aria-modal`） | 页内块**不应**陷阱（否则用户困在页面里） | 要（确认「不陷阱」） |
| 遮罩点击关闭 | 有 | 无遮罩 ⇒ 语义消失，改为「返回/取消」按钮 | 要 |
| `aria-modal` | `true` | 应为 `false`/不设，并保留 `role="dialog"` 或改成 `region` | 要（读屏语义） |
| body 滚动锁 | 有 | **不能锁**（页内块与页面共存） | 不要（技术上显然） |
| 卸载时机 | Radix 整棵 unmount（`AutoApplyPickerDialog.tsx:8` 记录的动画重播风险） | 页内块常驻/条件渲染，需避免「先关再开」的观感 | 不要（实现细节） |
| 焦点还原 | Radix 提供 | 需自己记录触发元素并 `focus()` 回去 | 不要（必须做） |

**结论：ESC / 焦点陷阱 / 遮罩语义 / `aria-modal` 四项需要产品点头；滚动锁与焦点还原是必须实现、不需要讨论的。**

## 5. 一句话建议

**先做试点 A + B（各 1 屏、各 1 提交、可单屏 revert），验完像素与四项交互语义，再按 mask 值从大到小铺。**
不要把 `sync-settings` 三屏混进这条线 —— 它们的主块是**弹窗高度**，不是遮罩，页内化不会让它们进门。

## PASS / FAIL / NOT VERIFIED

- **PASS**：根因判为同一原语（19 文件 + Drawer 复用 + 唯一内联例外）；两条路线代价；分批与试点验证项；交互六项逐条。
- **FAIL**：13 屏里没有一屏能靠「只改 CSS」走到门 —— 这条已在 `night-css-ceiling.md` 与台账「CSS 已到顶」清单交叉确认。
- **NOT VERIFIED**：试点后的真实 pp（全是推算，来源已标注：mask 值来自环境夹具注入实验，底页 16% 面积来自今晚红块实测）；`env-profile-drawer` 的抽屉几何未定；`sha256` 徽章缺字段（`sync-conflict-preview.ts:12-17` 无 hash）未往 engine 层查。
