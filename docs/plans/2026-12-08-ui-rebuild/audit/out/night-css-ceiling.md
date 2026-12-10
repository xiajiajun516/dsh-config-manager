# 纯 CSS 还原的天花板：证据与结论

> 结论写在最前：**样式值这条路已经走到头。**剩余差距全部落在三类 CSS 改不动的地方——
> 结构差（实现缺渲染单元）、内容与字体度量差（稿与实现的数据/字重不同）、口径差（稿把外壳画进槽位、弹窗底页省略）。
> 继续挤声明数不会带来像素收益；下一步必须动 tsx 结构或修夹具/口径。
>
> 数据截止：`188beb9e`（2026-12-09 夜）。所有百分比都是实测，口径与工具写在每条后面。

## 1 已收的 CSS 批次（都有前后实测）

| 批次 | 提交 | 「改」变化 | 像素变化（实测） |
| --- | --- | ---: | --- |
| 渠道卡标题 15px/600 | `c7c11713` | 4 屏各 −5 | 未单测 |
| 设置行去分隔线 / 13px / gap10 | `030d6824` | auto 199→105 | 未单测 |
| 空间作用域：栅格 / 按钮 / 页头 / 副标题 | `4058b458` | 8 屏 | 未单测 |
| 同步页徽章压回文字态 | `f570af48` | 1056→946 | **−0（sync-main 19.6→18.3 主要来自同时落地的栅格）** |
| 等宽路径自足化 | `cf4e187e` | 946→887 | 未单测 |
| `sync-hint` 映射拆条（不是样式） | `4828bdb3` | 759→602 | 不适用（映射） |
| market 徽章药丸参数 | `166f6884` | 379→171 / 330→146 | 25.3→**25.4（+0.1，等于不动）** |
| `.envPage` 四组 23 条 | `c34b725a` | env 2007→1508 | env-health 15.9 基线（组 E 前） |
| 组 E 指标卡内排版 + 栅格约束 | `e427a338` / `46a67236` | env-health 115→75 | 15.9→**14.96（−0.94）** |
| 推送预览明细行圆角行卡 | `188beb9e` | push-preview 105→**67** | 45.6→**44.3（−1.3）** |
| **设置弹窗「同步内容」页签 740 高** | `071e952f` | settings 275→**139**（映射拆条同批） | 33.6→**20.1（−13.5）** |

**十一批的规律**：只有 **4 批**让像素真的动（栅格、等宽、`pp.item`、弹窗高度），其中幅度最大的是**弹窗高度（−13.5pp，一条声明级改动）**；
两批（market 徽章、`.syncPage` 徽章）条数大降、像素不动；其余因是映射或未单独测像素，不计。
**越靠近「容器/盒模型」的改动，像素收益越大；越靠近「文字参数」的改动，收益越小甚至为零。**

## 2 三条「CSS 改不动」的实测证据

### 2.1 结构差：实现缺渲染单元（改值无解）

| 屏 | 当前 | 缺什么 | 证据 |
| --- | ---: | --- | --- |
| `sync-main` | 18.5% | 稿有「概览卡 + 推送进度条 7/12」，实现没有 | compare_design 红块 1 为 562×400 整卡 |
| `sync-workdir` | 10.0% | 稿单卡 ↔ 实现整页 + 实现多两个功能按钮（隐藏后仅 −0.4pp） | 夹具隐藏实验 |
| `sync-settings` | 33.6% | 稿弹窗 740 高 ↔ 实现更矮；左贴边实验 −0.3pp 无效 | `f570af48` 前后 + 左贴边探针 |
| `env-health` | 14.96% | 缺 `.p-band` 状态带（**5.7pp**） | `pixel-diff --inject` 三档 A/B |
| `env-cleanup` | 94.26% | done 档无结果页（`DiskUsageCard` 只 `setReport()` + toast） | 代码 `L117/L124-127` |
| `env-rollback` / `-preview` | 52.76 / 55.38 | 全屏 mask 值 **36.5 / 34.2pp** | `pixel-diff` 去 mask 注入实测 |

### 2.2 内容与字体度量差（CSS 收不到）

`env-health` 那 14.96% 的账：band 5.7pp + **卡栅格残差 ≈8pp** + 分段行 1.3pp。
那 8pp 已定位到**文本内容与字体度量**（`4 个会话 vs 6 个会话`、`1,284`、字重字距），不是 padding/行高——
组 E 把 padding 14/16、行高 27/20/18 全部按稿写上后，A/B 实测：**有组 E 14.96 / 无组 E 14.94，打平**。
`market-detail` 同族：稿 26 组事实 ↔ 实现 11 组，250 行是「稿信息块更多」。

### 2.3 口径差（不是实现差，别派工）

| 差 | 值 | 来源 |
| --- | ---: | --- |
| env 外壳（`.ev-nav` + `.ev-status` 画进槽位） | 11.14pp | 环境夹具 §十五 实测 |
| three-pages 外壳（`.tp-nav` + `.tp-status`） | 11.4pp | 同步页重构 DOM 实测；且中段自有 14~53% 差，外壳非主块 |
| 弹窗屏「底页」（稿 main 槽位只有 veil + dialog） | ≈16% 面积 | 同步页重构 §5.5 陷阱 3 |

## 3 env 的两列数字（`.ev-body` 口径，可复算）

```bash
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-health --clip .ev-body
# env-health · .ev-body → 14.96%（比对框 562×582，阈值 8）
```

| 屏 | 整槽位 | `.ev-body` | 判定 |
| --- | ---: | ---: | --- |
| `env-repair` | 12.7% | **9.33%** | 唯一达标 |
| `env-health` | 17.44% | 14.96% | 未达标（账见 §2.1/§2.2） |
| `env-health-attention` | 19.5% | 17.04% | 未达标 |

尺子核对：`--clip slot` 实测 17.44% ↔ `compare_design` 17.5~17.8%，差 ≤0.36pp。

## 3.9 两处实验结论（2026-12-09 收尾）

### 3.9.1 `sync-settings` 的 20.1% **不是「底页露出」**

只在夹具里隐藏底页（`#root { visibility:hidden }`，弹窗经 Portal 挂在兄弟节点、不受影响）：

| 状态 | compare_design |
| --- | ---: |
| 现状（740 高子类已落） | 20.1% |
| **隐藏底页后** | **20.0%（−0.1pp）** |

**底页几乎不贡献差异**（mask 半透明、底页本身也是白底）。红块 1 仍是 544×664 的整个弹窗，说明剩下的 20% 在**弹窗内部内容**：
稿列的是 12 项分区名 + 右侧等宽值（`settings / ui / providers / plugins / prompts …`），实现是分组卡片（`设置 / Provider 与模型 / 插件清单 / 附加文件 / 插件数据`）。

**推论**：`sync-settings` **不是弹窗族页内化的最大希望**——页内化只改容器，改不到内部内容结构。它应归「内容/结构差」，与 `sync-main` 缺概览卡同类。

### 3.9.2 `sync-autosync` 的 +3.0pp **与 `dialogSyncSettings` 无关（我的归因撤回）**

我上一轮把 28.3→31.3 归因到「夹具 260ms 点击晚于抓图、导致 740 高子类被误挂」。同步页重构把 `openAutosyncTab` 从 260ms 压到 **40ms** 后复测：

| 状态 | compare_design |
| --- | ---: |
| 时序修复前 | 31.3% |
| **时序修复后（40ms）** | **31.3%（未变，截图 hash 相同）** |

而且截图里「设置」页签**已激活**（内容为「每 15 分钟 / 兜底轮询间隔 / 完成」），即 `tab === 'settings'`、我的子类**没有挂载**。所以：

- **归因不成立**：`dialogSyncSettings` 没波及 autosync；
- **28.3% 是旧夹具数据下的数**：同步页重构本轮改过 `sync-page-screens.tsx` 的 fixture 数据（时序之外还有其他改动），差值来自**夹具数据**，不是实现或 CSS；
- 要复核需他们给出「改了哪些字段」，否则 28.3 不应再被引用。

## 5 夹具与实现的耦合坑（`Modal inline` 必须知道的两条）

**坑 1：夹具的 `!important` 会盖掉 `.dialogInline`。**

夹具对 `[data-cm-dialog]` 普遍钉着：
```css
[data-cm-dialog] { position: absolute !important; left: -73px !important; top: -33px !important;
                   transform: none !important; width: 520px !important; }
```
`!important` 优先于普通声明，所以页内化后 **`position` 读数仍是 `absolute`、宽度仍是 520**，
`.dialogInline` 里的 `position: static / width: 100%` 在**夹具里**看不到效果。
⇒ 在夹具里判 inline 是否生效，**别看 position/width，看 `classList` 与正文 `max-height`**。

**坑 2：正文挂 `scroll` 变体时，卡高被正文夹子锁住。**

`.dialogBodyScroll { max-height: 460px }` 会把卡高钉在 460，卡片自身任何高度规则都无效
（`library-restore` 上先撞过、`sync-restore`/`sync-diff` 页内化后高度从 532/411 塌到 204/265 正是这条被放开）。
已加：
```css
.dialogInline .dialogBodyScroll { max-height: none; }
```

**坑 3（我给自己的教训）：先确认测的是哪一屏。**
我一度用 `restore.html`（**library** 屏）去验 `SyncRestoreDialog` 的 inline，得出「零效果」的错误结论；
换回 `sync-restore.html` 后实测 **73.11 → 16.55**。
⇒ **任何「改动无效」的结论，先贴一条 `classList` 或 DOM 证据再下。**

## 4 施工前的判断规则（今晚两次踩坑的沉淀）

1. **先认主块**：拿 `compare_design` 的红块面积，判断主块是「共享原语的参数差」还是「结构/内容差」。
   主块是后者时，写作用域 CSS 只会让「改」条数下降，像素不动（`market-browse` 25.3→25.4、`.syncPage .badge` 都是）。
2. **共享原语一律作用域化**：`.badge` / `.viewBody` / `.mono` / `.reportList` / `.planScroll` 都是多处调用，
   只在空间根或组件根下覆盖（`.syncPage` / `.envPage` / `.marketView` / `.pushPreviewCard` / `.dialogSync`）。
3. **条数只用来判收敛，不能当还原度**：同一屏「改」降 208 行、像素 +0.1pp 的实例已发生两次。
4. **别人给的数必须能自己复算**：不能复算就写 NOT VERIFIED，不拿声明数顶像素数。
