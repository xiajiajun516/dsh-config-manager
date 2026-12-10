# 三件收口：conflict/confirm 两口径、export 页级作用域、workdir 假错误条

> 2026-12-10 夜间批。本轮**改了两处源码**（`ExportView` 一个类 + 夹具一个 mock 字段）与一条 CSS。
> 所有数字同一份构建、`--settle 1600`、整槽位。

## 1 `sync-conflict` / `sync-confirm`：两口径正式读数（各跑两遍，稳定）

| 屏 | 整槽位 | **taskBody 口径**（去 TaskPanel 外壳） | 差 |
| --- | ---: | ---: | ---: |
| `sync-conflict` | **10.45%** | **10.06%**（两遍同值） | −0.39 |
| `sync-confirm` | **12.86%** | **12.45%**（两遍同值） | −0.41 |

**判定**：`sync-conflict` 在 taskBody 口径下是 **10.06%，仍比门高 0.06pp ⇒ 不算达标**（第 8 屏不成立）。
`sync-confirm` 12.45%，缺口 2.45pp。

**口径说明（重要）**：这两个数是用「隐藏 `taskHead` 45px + 清零 `taskBody` 的 12/16 内距」的**注入**得到的，
它把实现内容重新锚到稿的原点（0,0）与稿同宽（562）。这与 env 用 `.ev-body` 是同一类口径修正。
**但产品里外壳必须存在** ⇒ 这两屏在整槽位口径下永远进不了门；若要把 10.06 当结论，
必须在台账里写「**按 taskBody 口径、且属口径差**」，不能写成「已达标」。

## 2 `export`：页级作用域落地，−0.81pp 兑现

| 项 | 值 |
| --- | --- |
| 改动 | `ExportView.tsx:431` 根节点加 `css.exportPage`（**1 行**）+ CSS `.exportPage { padding-top: 12px }` |
| 作用域 | 只 `.exportPage`，**不动 `.viewBody` 基类**（否则全站页面都会被推下 12px） |
| 稿依据 | `hm-page { padding: 12px }`，内容从 y=12 起；实现的 `viewBody` 无上下内距 |
| 读数 | 11.73% → **10.92%（−0.81pp）**，与注入预测逐位一致 |
| 自检 | 隐藏整棵树 **7.77%**（= 该屏 blank，未变）⇒ 注入链路有效 |

**仍差 0.92pp**。剩差主块是 `secretFields`（106 高：自定义文件名 / 备注）——**藏掉它可再 −1.14（→10.59）**，
但那是产品功能区，**需产品决定**，本轮不动。

## 3 `sync-workdir` 假错误条：根因找到并修掉，但**像素 0.00pp**

**根因**（`console-probe.mjs` 定位）：`SyncLogList.tsx:82` 调的是 **`api.history()`**，
而夹具写的是 `syncHistory` ⇒ 方法名对不上 ⇒ `lazyApi` 对未实现方法返回 **null** ⇒
`data.entries` 抛 `Cannot read properties of null (reading 'entries')` ⇒ 渲染出
「操作失败 Cannot read properties…」的假错误条（56px）。

**影响面比预想大**：**U1 组 5 屏全中** —— `sync-main` / `sync-workdir` / `sync-banners` / `sync-channel-menu` / `sync-v2-tasks`。

**修法**：夹具补 `history: () => Promise.resolve({ entries: [] })`（端口名对齐）。

**修完**：`console-probe` 显示 **0 个错误条**；但 5 屏像素**逐位不变**：

| 屏 | 修前 | 修后 |
| --- | ---: | ---: |
| `sync-workdir` | 10.42 | **10.42** |
| `sync-main` | 18.66 | **18.66** |
| `sync-banners` | 37.49 | **37.49** |
| `sync-channel-menu` | 13.45 | **13.45** |
| `sync-v2-tasks` | 9.34 | **9.34** |

⇒ 那条 banner 在 **y≈778（视口 664 之外）**，**从来没进入画面**，`net +1.12` 与它无关。
**价值是卫生**（夹具不再报假错误、以后滚动到那块也不会被污染），**不是收益**。

## 4 结论

| 项 | 结果 |
| --- | --- |
| conflict 第 8 屏 | **不成立**（taskBody 口径 10.06 > 10） |
| export | **−0.81pp 已落地**，剩 0.92 卡在产品决定（`secretFields`） |
| workdir mock | **已修**，5 屏 0.00pp，纯卫生 |

**给排班**：`export` 是四屏里唯一还能靠 CSS 再降的（0.92，需产品决定是否动 `secretFields`）；
`conflict` / `confirm` 只差口径，不要再往实现上排活；`workdir` 的结构差（805 高、8 个块 vs 稿 2 个块）未变。
