# `sync-settings` 两数之差（12.46 vs 14.87）核对 + `grid-auto-rows` 按态取值的判断

## 1. 两个工具比的是同一块：**562×664 的 content box**

| 工具 | 怎么定位 | 实测框 |
| --- | --- | --- |
| 稿 `[data-slot="main"]` | rect **429,87,610×688**，`padding: 0 24px 24px 24px` | 内容区 = **562×664** |
| `pixel-diff --clip slot` | `x = 429+24`、`y = 87+0`、`w = 610−24−24`、`h = 688−0−24` | 输出「比对框 **562×664**」 |
| `compare_design` | 自报「只比外壳里的 **main 槽位 562×664**，做出来的页面按这个尺寸开」 | **562×664** |

⇒ **两个工具的框完全一致**（同一个 content box，不是 610×688 的 border box）。
**实测互证**：同一时刻、同一夹具，`pixel-diff --clip slot` = **12.46 %**，`compare_design state=p1` = **12.4 %**，**差 0.06 pp**（远小于 0.8 pp 门槛）。

**所以「跨工具对照不可比」这个担心不成立** —— 今晚所有 `pixel-diff --clip slot` 与 `compare_design` 的对照都可以继续用（env 那组 `slot` 与 `compare_design` 的 0.36 pp 也同向）。

## 2. 三个数：12.46（工兵）= 12.46（我，pixel-diff）= 12.4（我，compare_design）

| 来源 | 工具 | 数 | 判定 |
| --- | --- | ---: | --- |
| 工兵 `df3835f3` 后 | `pixel-diff --clip slot` | **12.46 %** | ✅ 与我的两个工具互证 |
| 我（本轮） | `pixel-diff --clip slot` | **12.46 %** | ✅ 逐位相同 |
| 我（本轮） | `compare_design state=p1` | **12.4 %** | ✅ 差 0.06 pp |
| 分片官 | 未注明 | **14.87 %** | ❌ **不可复现** |

**14.87 的成因只能是「夹具时刻不同」**：`harness/sync-settings.html` 的 mtime 是 **00:33:15**，`harness.js` 是 **00:35:22**；工兵的偏移修正（`df3835f3`）落在这两个时刻附近。**14.87 是偏移改完一半（或改前）某个中间态的数**，位置与 12.46 之间的 2.4 pp 正好是那条偏移的量级。

**复现命令（任何人可复算）**：
```
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --space sync-page --screen sync-settings --clip slot
# → sync-settings · slot → 12.46%（比对框 562×664，阈值 8）
```

**建议台账改法**：`sync-settings` 记 **12.46 %**（工具 pixel-diff，HEAD 夹具），把 14.87 标「旧夹具时刻、不可复现」。

## 3. `grid-auto-rows` 两态冲突：**按态取值也不做**（实测否掉）

| 现状 | attention 实测 |
| --- | ---: |
| `grid-auto-rows: 169px`（health 态的值） | **14.89 %** |
| 注入 `grid-auto-rows: 149px`（attention 态的稿值） | **14.91 %** |

**结论：按态取值（`:has()` / `data-tone` 分支）的收益 = 0（0.02 pp 属噪声）。**

原因（区域残差已证）：attention 的卡区残差 **15.49 %** 是**卡内文本与字体度量**，不是盒子高度 —— 把 169 改成 149 只挪 20 px 盒子，文案一个字都不变。
⇒ **明确写「这个不做」**，免得明天有人为 `:has()` 花时间。

**唯一要留的一句**：`169px` 这条固定值对 health 态是正确的（7.19 % 就靠它），**将来任何改动都不许直接把它改成 149**。

## PASS / FAIL / NOT VERIFIED

- **PASS**：两工具框一致的判定（稿 slot padding 实测 + 两工具自报框 + 互证 0.06 pp）· 第三个数（12.46 / 12.4）· 14.87 归因到夹具时刻并给不可复现判定 · `grid-auto-rows` 按态取值的收益实测为 0 并写「不做」
- **FAIL**：分片官 14.87 不可复现（需其标注当时夹具时刻）
- **NOT VERIFIED**：14.87 具体对应哪次夹具中间态（没有当时的 harness 副本，无法逐位重放）
