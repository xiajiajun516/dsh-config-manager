# 收尾复核：今晚落地表 / 回归 / 停手清单 / 遗留声明

> 2026-12-10 夜间收尾。本轮**未改任何 CSS**（回归全绿，无需修的）。
> 全部数字同一份构建、`--settle 1600`。

## 1 落地表（我今晚的提交，逐条给前后与口径）

| 提交 | 改了什么 | 实测前后 | 口径 | 保留 |
| --- | --- | --- | --- | --- |
| `73775788` | 分段条形态：项 `pad 0 10→0 14`、`radius 12→999`、`line-height 21→12.5`、选中**反色实心**、容器去灰底 `gap 2→8` | **23.17 → 18.75（−4.42）**；带内 **98.30 → 1.12（−97.18）** | 整槽位 / 分段条带 | ✅ |
| `9d3cc2b0` | 条目内 `.badge` 18 → 19（作用域 `.marketItem`） | **18.75 → 17.71（−1.04）**；卡区 21.50 → 20.19 | 整槽位 / 卡区 | ✅ |
| `8d5784e3` | 卡头 chrome 145 → 156（搜索·下拉 28→30、meta 底内距 6→10、meta 徽章 18→19） | **17.71 → 15.72（−1.99）**；卡区 20.19 → 17.69 | 整槽位 / 卡区 | ✅ |
| `b469ceae` | `export` 页级类 `.exportPage` + `padding-top: 12`（不动 `.viewBody`） | **11.73 → 10.92（−0.81）** | 整槽位 | ✅ |
| `b469ceae` | 夹具补 `history` 端口名（原 `syncHistory`） | U1 组 5 屏假错误条消失，**像素 0.00** | 整槽位 | ✅（卫生） |
| `91bb0b31` | 卡高 18px（pad-bottom 10 + 列表区 8） | 强制 528 只 **−0.05** ⇒ 低于 0.2 门槛 | 整槽位 / 卡区 / 行区 | ❌ 判定不落地 |
| `9d3cc2b0` / `1eceeb38` / `86cab178` / `41038464` | 诊断与工具（无样式） | — | — | ✅ |

**工具入仓 6 个**（每个都有文档）：`computed-probe`（读实现 computed，含 `--inject`）、`design-probe`（直读**稿** computed）、
`tree-probe`（容器逐层展开，稿/实现同格式）、`inject-color-match`（色值全对齐实验）、
`ink-ceiling-sweep`（49 屏隐藏树全扫）、`console-probe`（抓运行时错误条）。

## 2 完整回归

| 项 | 结果 |
| --- | --- |
| `npm run typecheck` | **0** |
| `npm run build` | **0**（2274 ms） |
| `npm run check:css` | **0**（孤儿 0） |
| `node --test "src/client/**/*.test.ts"` | **1198 pass / 0 fail**（退出码 0） |

**3 屏复测（按各自口径）**

| 屏 | 台账值 | 复测 | 判定 |
| --- | ---: | ---: | --- |
| `library` | 0.7 | **0.73** | ✅ 未变 |
| `env-health`（`.ev-body`） | 7.19 | **7.19** | ✅ 逐位 |
| `market-browse`（整槽位） | 15.72 | **15.72** | ✅ 逐位 |
| 加测 `export` | 10.92 | **10.92** | ✅ 逐位 |
| 加测 `env-repair`（`.ev-body`） | 9.33 | **9.38** | ⚠️ +0.05 漂移（未定位，非本轮改动） |

## 3 停手清单（这些屏不该再投 CSS，每屏一句理由）

| 屏 | 值 | 理由（今晚数据） |
| --- | ---: | --- |
| `market-browse` | 15.72 | blank 13.84：稿的墨就这么多，缺口 5.72 只能靠**补内容**；颜色全对齐只值 −0.12，行高/卡高三变体全为负 |
| `sync-conflict` | 10.45 / 10.06 | **外壳口径差**：产品里 `TaskPanel` 必须存在 ⇒ 整槽位永远进不了；剩余 4pp 分散在整个 blockStack |
| `sync-confirm` | 12.86 / 12.45 | 同上；且分组/手风琴结构已在实现里，差的是产品语义（列全量 vs 只列需决策） |
| `sync-workdir` | 10.42 | 稿 356.5 高 vs 实现 805 高、2 块 vs 8 块，两个页面；gap 0.42 是稿墨稀（blank 9.30）的假象 |
| `sync-settings` | 12.46 | 唯一剩项底部按钮 1.7pp < 缺口 2.46 |
| `export` | 10.92 | 剩 0.92 全在 `secretFields`（106 高产品功能区），**需产品决定** |
| `history` | 25.79 | net **+16.12**：全项目画得最错，墨全在错处 ⇒ 需重排内容，不是调参 |
| `env-cleanup` | 33.66 | 无结果渲染单元（tsx）+ 底页差下限 12.31 |
| `about-update` / `sync-push-preview` / `sync-banners` | 60.78 / 41.98 / 37.49 | blank 57.46 / 41.16 / 36.60 ⇒ **内容量本身不足** |
| `picker` / `env-profile-drawer` / `chat-rollback-preview` | 35.55 / 42.66 / 26.86 | net **0.00**：实现画的墨与稿对齐度为零 |

## 4 遗留声明（必须让对方知道）

**① 我动过 `同步页重构` 的夹具文件**：`audit/harness/sync-page-screens.tsx`，**+7 行**（1 个 mock 字段 + 6 行注释）：

```ts
history: () => Promise.resolve({ entries: [] }),   // 新增（原文件只有 syncHistory）
```

- **为什么**：`SyncLogList.tsx:82` 调 `api.history()`，夹具键名不匹配 ⇒ `lazyApi` 返回 null ⇒ `reading 'entries'` ⇒ U1 组 5 屏渲染假错误条。
- **影响**：5 屏不再有假 banner；**像素 0.00pp 变化**（那 banner 在 y≈778，视口外）。
- **对方需要知道**：若回滚这行，假错误条会回来；`syncHistory` 现在成了没人调的冗余键，可留可删。

**② CSS 已开始拆分，出现一处重复**（不属我职责，提请 `分片官` 核）：
`base.module.css:3334` 与 `config-manager.module.css:3437/8512` 都定义 `.marketFilterMeta` ——
拆分后若两者都被 import，同一类会有两份声明（值相同，视觉无差，但属拆分卫生问题）。
本轮我的规则全部健在（`.exportPage` 在 `config-manager.module.css:8034`，市场批在 8474~8512）。

**③ 一处未解释的漂移**：`env-repair` 9.33 → 9.38（+0.05）。非本轮改动（env 组我只写过 `envPage` 四组，早前提交），
留作 NOT VERIFIED。
