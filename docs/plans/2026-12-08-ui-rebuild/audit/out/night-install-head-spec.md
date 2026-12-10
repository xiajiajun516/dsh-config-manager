# `market-install` 页头挂载规格（含一处前提更正）

- 只出规格，未改任何实现 / 夹具 / CSS
- 文案键值逐条核过 `src/client/market/market-locales.ts`；Dump 全部为本轮实测

## ① 前提更正：install 分支**本来就有标题行**，缺的是「页头 + 稿的标题块」

`src/client/market/MyConfigsView.tsx:778-789`（installOpen 分支）：

```tsx
if (installOpen && install !== null) {
  return (
    <div className={css.viewBody}>
      <div className={css.headRow}>
        <SectionTitle title={t('detail.title')} subtitle={install.itemId} />
        <span className={css.statusSpacer} />
        <Button disabled={install.importing} onClick={closeInstall}>{t('myconfigs.wizard.back')}</Button>
      </div>
      {renderInstall()}
    </div>
  )
}
```

⇒ 实现**不是「没有页头」**：它有一条 `headRow`（`SectionTitle('条目详情')` + 返回按钮「返回我的配置」）。

**但夹具没走这条路径**：`market-install-download` 直接渲染 `MyConfigsInstall`，绕过了 `MyConfigsView` 的 `headRow`。所以 `8.38%` 里「页头带 52.81% / 3.50pp」**含夹具偏差**，不能整块算成「补页头的收益」。

**先决条件**：先让 install 夹具走真实渲染路径（或等效补上 `headRow`），量出「有 headRow 时」的基线，再谈换成 `MarketPageHead` 的收益。

## ② 稿的两个东西要分清（你的描述把两者合成一个了）

稿 `market-install` 的 DOM 实测：

| 块 | y / 高 | 内容 | 类 |
| --- | --- | --- | --- |
| **页头** | 0 / **44** | 返回链「**返回我的配置**」**97×26** + 标题「**配置市场**」**60×23** | `.mc-head` |
| **标题块** | 54 / **50** | 主标题「**装回本地**」+ 副标题「**前端工程规范 · 正在下载**」 | `.sy-head` |
| 步骤条 | 114 / 20 | 6 格（下载 current） | `.hm-wire-steps` |
| 任务卡 | 144 / 110 | 任务 / 从 xiajiajun516/dsh-configs 拉取 / 下载 运行中 取消 / 进度 | `.sy-card` |

⇒ 「装回本地 / 正在下载」**不在页头里**，在页头下方的标题块里。页头标题是「配置市场」。

实现侧的对应关系因此是：
- `headRow` 现在承担**标题块**的角色（但文案错：`detail.title`＝「条目详情」），**没有页头**；
- 页头要新增（`MarketPageHead`），标题块的文案要改（装回本地 + 正在下载）。

## ③ 精确挂载点与 props（零新键，值逐字一致）

挂载点：`src/client/market/MyConfigsView.tsx:778` 的 install 分支，**在 `<div className={css.viewBody}>` 内、`headRow` 之前**插入：

```tsx
<MarketPageHead
  backLabel={t('myconfigs.wizard.back')}   /* = 「返回我的配置」，稿 97×26 */
  onBack={closeInstall}                     /* 已在 :199 定义，与 headRow 里同一个 */
  title={t('section.label')}                /* = 「配置市场」，稿 60×23 */
/>
```

| 位置 | 稿文案 | 键 | 现值 | 判定 |
| --- | --- | --- | --- | --- |
| 页头返回 | 返回我的配置 | `myconfigs.wizard.back` | **返回我的配置** | ✅ 现成、逐字一致 |
| 页头标题 | 配置市场 | `section.label` | **配置市场** | ✅ 现成、逐字一致 |
| 标题块主标题 | 装回本地 | `myconfigs.item.install` | **装回本地** | ✅ 现成、逐字一致 |
| 标题块副标题 | 前端工程规范 · 正在下载 | 无 | — | ❌ **需新增 1 键**：`install.download.meta` = `'{name} · 正在下载'`（en `'{name} · Downloading'`） |

⇒ **页头零新键**（两个键的值与稿逐字相同，可直接用），只有标题块副标题需 1 个新键。

## ④ `45 → 44` 的作用域：这条要改成裸类，两个前缀都不够

`MarketPageHead` 用的类 `marketHead / marketHeadBack / marketHeadTitle` **只在该文件里出现**（grep 全 `src/client` 实证：`MarketPageHead.tsx` 3 处，无第二个使用者）。

⇒ 第 4 条可以写成**裸类**：

```css
.marketHead {
  border-bottom: none;
  box-shadow: inset 0 -1px 0 var(--cm-line-1);
}
```

理由两条：① 它是组件专用类，不存在污染共用类的风险（不是 `.segGroup` 那种）；② install 分支的根是 `viewBody`，**既不是 `.marketView` 也不是 `.marketReviewPage`** ⇒ 工兵现有的 `.marketView .marketHead, .marketReviewPage .marketHead` **覆盖不到 install**，install 侧会停在 45。

## ⑤ 夹具必须先补一条（否则本批的收益测不出来）

`market-install-download.tsx` 现在直接渲染 `MyConfigsInstall`。要测页头收益，夹具需要**等效复现 `MyConfigsView` 的 install 分支**：`viewBody` > `MarketPageHead`（或等效的 headRow 占位）+ 标题块 + `MyConfigsInstall`。

两种做法：

| 做法 | 成本 | 保真度 |
| --- | --- | --- |
| A. 夹具走完整 `MyConfigsView`（传齐 props 并让它 `installOpen=true`） | 高（要十几组 props + install 状态） | 最高，能连 `headRow` 的 28px 返回按钮一起测 |
| **B. 夹具手工复现 install 分支（marketHead 占位 + SectionTitle + MyConfigsInstall）** | 低 | 高（结构一致，只少 `headRow` 的 `Button` 尺寸差） |

建议 **B**（夹具是测量工具，不是产品）；A 只在怀疑 `MyConfigsView` 还有别的差异时才做。

## ⑥ 验收五项

| # | 项 | 应为 |
| --- | --- | --- |
| 1 | 页头盒子 | **562×44**（44 含底边） |
| 2 | 返回链 | **97×26**（稿实测） |
| 3 | 页头标题 | **60×23**（稿实测） |
| 4 | 页头带残差（562×44） | 52.81% → **?**（必须先修夹具，否则不可比） |
| 5 | `market-install-download` 整槽位 | 8.38 → **?**（两套口径：整槽位 + 页头带） |

**推算**：夹具补上 headRow 后，页头带残差会降到 browse 的 14.18% 量级（两键文案逐字一致 ⇒ 前提成立度高）⇒ 收益 ≈ 6.63% × (52.81 − 14.18) ≈ **2.56pp**，落点约 **5.8%**。这是推算，前提是夹具先修。

**注意**：这个落点会让 install **更低于门**（8.38 → 5.8），但它仍是「像素奖励空白」那一类 —— 稿 5 块实现只有 2 块，别把它当「结构已对齐」。

## ⑦ PASS / FAIL / NOT VERIFIED

- **PASS**：前提更正（install 分支已有 `headRow`，夹具绕过了它）；稿的两个块分清（页头「配置市场」44 / 标题块「装回本地·正在下载」50，DOM 实测）；挂载点行号与 props（`closeInstall` 在 :199）；四类文案键逐个核值（三个现成逐字一致、一个需新增）；`marketHead` 是组件专用类（grep 实证 ⇒ 可裸写，且两个前缀覆盖不到 install 这个事实）。
- **FAIL**：夹具当前绕开真实渲染路径 ⇒ 8.38 里含夹具偏差，本轮未能给出「补页头后的真实值」。
- **NOT VERIFIED**：补页头后的真实像素（5.8 是推算）；`headRow` 那枚 28px 返回按钮与稿 26px 的差（走做法 B 时测不到）；install 页头带 3.50pp 里「缺页头」与「headRow 文案错」各占多少。
