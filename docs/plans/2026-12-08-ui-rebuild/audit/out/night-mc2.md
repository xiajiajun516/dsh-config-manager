# night-mc2 · redact 加固 + market-dialogs + 深色两屏阻塞 + 徽章新占比

作者：首页夹具
时间：2026-12-09 夜 第五轮

---

## 0 结论摘要

| 项 | 结果 |
| --- | --- |
| `redact()` 空入参加固 | **完成**，单测 **14 pass / 0 fail**（新增 3 组），提交 `29224986` |
| `market-dialogs` 夹具 + 出数 | **完成：55 行 / 折叠 55 / 缺 0 / 多 0** |
| `market-browse-dark` / `market-detail-dark` | **阻塞**：harness 只有亮色 token 快照（见 §3） |
| 第 3 屏（我选的 `market-install`） | **未做**（本轮时间用在这里的两处收窄上，见 §5） |
| 徽章在三屏的占比 | **41.2%**（474 / 1150）—— **不是 67%**，我上一轮算错了分母（见 §4） |

---

## 1 `redact()` 空入参加固（已提交 `29224986`）

**改法**（`src/security/redaction.ts`，两处）：

```ts
function redactPipeline(text: string | null | undefined, …): string {
  if (text === null || text === undefined || text === '') return ''
  …
}
export function redact(text: string | null | undefined, …) { … }
export function createRedactor(…): (text: string | null | undefined) => string
```

守卫放在 `redactPipeline`（**唯一实现**，`redact` 与 `createRedactor` 共用），所以两条路径同时覆盖；
`replaceSensitiveField` 保持内部、签名字面仍收 `string`（它的入参已由 pipeline 保证非空）。

**单测**（`src/security/redaction.test.ts`，新增 3 组，同文件既有 11 组未动）：

| 用例 | 断言 |
| --- | --- |
| `undefined / null / ''` 都不抛错 | `doesNotThrow` + 返回 `''` |
| 正常字符串行为不变 | `redact('password: hunter2')` 不残留原文；`redact('note: hello')` 原样 |
| `createRedactor()` 实例同样吃空入参 | `r(undefined) === ''`，非空仍脱敏 |

**验证**：`node --test src/security/redaction.test.ts` → **tests 14 / pass 14 / fail 0，退出码 0**。

**typecheck 真实退出码 = 1，但不是我的改动**：

```
src/client/environment/maintenance/HealthCards.tsx(127,22): error TS2304: Cannot find name 'sessionCardHeadline'.
```

该文件 `git status` 显示 `M`（环境夹具正在加 `.envPage` 挂点与主数字函数），`sessionCardHeadline` 还没从
`src/ui/session/session-inventory-view.ts` 导出。我的改动是「参数类型放宽 + 入口守卫」，不可能产生这个错。
**待环境夹具把那个导出补上后，typecheck 才会回到 0。**

---

## 2 `market-dialogs`（M-6 disclaimer-download 态）

- 组件：`ConfirmDialog`（`open/title/message/description/confirmLabel/cancelLabel/closeLabel` + `children` 放「不再提示」）。
- 底页：**必须同时渲染**——弹窗走 Radix portal 挂在 `#root` 外，只渲弹窗会让 style-diff 拿到空画布。这里挂的是 `market-myconfigs` 的底页（稿就是「返回我的配置」）。
- 稿的默认态就是 `disclaimer-download`（html 的 `data-state` 已是它），所以不需要 `--design-state`。

| 项 | 值 |
| --- | --- |
| 参与映射条目 | 20 |
| 改 / 折叠 | **55 / 55** |
| 缺 / 多 | 0 / 0 |
| 改行最多 | 弹窗卡片 12 / 主按钮 10 / 次按钮 10 / 头行 4 / 页脚 4 |

**两处映射收窄**（都是我第一版写宽了，改的是映射不是实现）：

1. `mc.dlgPrimary` / `mc.dlgGhost` 原来写 `button[class*="primaryButton"]`，会把**底页那一整页**的按钮算进来（稿 1 实 10）⇒ 收窄到 `[class*="dialogCard"] button[…]`。
2. `mc.dlgCard` 原来标 `layout`，而弹窗宽度差属于**尺寸**属性，`layout` 白名单里没有 width ⇒ 一直是「改 0 行」。改标 `geometry` 后才出数（这条差点让我报「这屏零差异」）。
3. `mc.dlgBody` 原来排除 `dialogBodyScroll`，而实现这个弹窗正文**就是** scroll 变体 ⇒ 排除后 0 命中（记「缺」）。去掉排除后归零。

---

## 3 深色两屏为什么做不了（阻塞，不是偷懒）

`market-browse-dark` / `market-detail-dark` 的稿是 `data-theme="dark"`，**实现侧的深色不是靠类名**，而是靠宿主注入的
`--dsw-*` token 换值（`src/client/config-manager.module.css` 里没有任何 `[data-theme="dark"]` 选择器）。

而 `audit/harness/styles/tokens.css` 是**亮色快照**（文件头写 `captured: 2026-12-09T11:32`，402 个 `--dsw-*`，无暗色块）。

⇒ 若现在硬建这两屏，比出来的是「稿暗色 vs 实现亮色」，**全是颜色 artifact**，数字没有意义。

**要解锁需要什么**：一份**暗色** `--dsw-*` token 快照（与 tokens.css 同口径），或在 harness 里按稿的暗色值手写一份
暗色变量块并经 DESIGN.md 记录来源。前者最好，走真机探针（`audit/real-device-probe.mjs`）在暗色主题下抓一次即可。
**这一步做完，两屏只是因为换一份 token 就能测**，夹具代码已经就绪（复用 `market-browse` / `market-detail` 的 fixture）。

---

## 4 徽章占比重算（更正我上一轮的 67%）

| 屏 | 改 | 其中徽章 |
| --- | --- | --- |
| market-browse | 379 | 246 |
| market-myconfigs | 330 | 228 |
| market-detail | 441 | 0（该屏没有徽章类条目参与） |
| **合计** | **1 150** | **474 = 41.2%** |

**上一轮报的 67% 是错的**：分母只算了 browse + myconfigs（709），分母里没有 detail。
按现在的三屏算，徽章仍是**单一最大组**（41.2%），但不再是压倒性多数。

**对排班的含义**：同步页那套「作用域徽章 = 纯文本」的写法可以直接复用到 market 两屏（browse + myconfigs），
一次收 **474 行**；detail 要另找主块（事实项 139 + 事实值 56 + 事实标签 55 = 250 行，那是「稿信息块更多」的结构差，改 CSS 吃不到）。

---

## 5 第 3 屏我选了 `market-install`，但这轮没做完——原因如实说

选它的理由：它复用 `MarketImportReview`（本轮刚解开的那屏），`MyInstallState` 与 `market-detail` 的 plan/selection 同源，
是剩余 8 屏里**第二便宜**的一屏（最便宜的是两个 dark，被 token 卡住）。

没做完的原因：本轮的时间花在 §2 的三处映射收窄与 §1 的加固验证上；`MyConfigsInstall` 的 props 里
`install: MyInstallState` / `installRef` / `pickerSelection` / `repoUrl` / `onBack` 等需要先造一份 `MyInstallState`，
起手就得读 `ui/overview/my-configs-view.ts` 的形状，硬凑会重演 `market-detail` 那三次「缺必填字段」。
**下一轮建议第一件就做它**（夹具半边已经有了）。

---

## 6 提交与判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| `redact` 加固 + 单测 | **PASS** | 14 pass / 0 fail；提交 `29224986` |
| `market-dialogs` 出数 | **PASS** | 55 / 折叠 55 / 缺 0 / 多 0，`pageerror` 0 |
| 深色两屏 | **FAIL（阻塞已定位）** | §3：缺暗色 token 快照，硬建只会产出颜色 artifact |
| 第 3 屏 `market-install` | **NOT VERIFIED（未开始）** | §5 |
| typecheck | **FAIL（非本改动）** | 退出码 1，唯一错误在 `HealthCards.tsx:127`（他人未提交改动） |
| build | **NOT VERIFIED** | 同样的 `sessionCardHeadline` 缺失会阻断 build；本轮未重复跑（结论已由 typecheck 给出） |
| 徽章新占比 | **PASS** | 474 / 1150 = **41.2%**，逐屏可复算 |

实测退出码：`node --test src/security/redaction.test.ts` → `0`；`style-diff --space market-chat --screens market-dialogs` → `0`；`npm run typecheck` → `1`（原因见 §1）。
