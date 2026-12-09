# env 三屏帧核 + `env-cleanup` 真实值（`night-env-frame-audit.md`）

> 触发：陷阱 6 —— `pixel-diff` 只等 **280ms**，弹窗有入场动画，280ms 时 DOM 里可能还没 `[data-cm-dialog]`。
> 同步页重构实测 `sync-channel-config` 在 280ms 无节点 ⇒ 54.63% 是空帧，稳定帧 25.25%。
> 本轮对 env 三个弹窗/抽屉屏按同一三步判据复核。
>
> 工具：`.tmp/night-env/frame-scan.mjs`（不入仓，见 §6）——与 `pixel-diff` **同一口径**：稿 1280×800 打开、按 `--clip` 实测盒子裁剪；夹具按 562×664 视口打开、整页截图；Canvas 逐通道阈值 **8**。
> 采样点：280 / 600 / 1600 / 2400 ms，每点各截一帧并与稿比一次。

---

## 1. 三屏帧核表

| 屏 | 280ms 有 `[data-cm-dialog]` | opacity | transform | 遮罩 | 280ms | 600ms | 1600ms | 2400ms | 判定 |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `env-profile-drawer` | ✅ `dialogContentCenter dialogCard dialogWide` 514×583@24,41 | **1** | `matrix(1,0,0,1,-257,-291.5)`（居中平移，非动画中间态） | `dialogMask` 562×664 opacity 1 | **40.40** | 40.40 | 40.40 | 40.40 | **已核，旧数 40.4 有效** |
| `env-incident-drawer` | ❌ **无节点**（`dialog`/`drawer`/`role=dialog`/遮罩 全 null） | — | — | 无 | **28.01** | 28.01 | 28.01 | 28.01 | **已核，非弹窗屏** |
| `env-cleanup` | ✅ `dialogContentCenter dialogCard` 514×165@**0,0** | **1** | `none` | `dialogMask` 562×664 opacity 1 | **94.26** | 94.26 | 94.26 | 94.26 | **已核，旧数 94.26 有效** |

**三屏都不是空帧。** 差异逐位不随时间变化（四帧同值），说明读数落在稳定态上。

对 Chief 提的三个担心，逐条给结论：

1. `env-profile-drawer` 40.4% —— **不用改基线**。你上轮的结论（补偏移更差、最理想 31.9%、不排人）建立在 40.4 上，40.4 经复核仍成立。
2. `env-incident-drawer` —— 实现侧**没有弹窗**（三帧全 null）。与「稿侧无 `.p-drawer`、实现是整页维护视图」的丁类结论一致；28.01 与旧记的 27.8 差 0.21pp，属夹具时刻噪声（工兵此后动过 incident 夹具），不影响归类。
3. `env-cleanup` 94.26% —— **数字有效，但它不是「实现差」**，见 §2。它不该在「最差屏」的位置上被当成实现质量读数。

---

## 2. `env-cleanup` 94.26 的真相：夹具占位 `left:0;top:0` 未填

`env-cleanup.html` 里有一条夹具样式（注释写着「先给 0，跑通 style-diff 校正」）：

```css
[data-cm-dialog] { left: 0 !important; top: 0 !important; transform: none !important; margin-left: 0; margin-top: 0; }
```

实测弹窗 rect = **514×165@0,0** —— 它被钉在视口左上角，而稿在中下。这是**夹具的占位待办**，不是实现差。

### 稿侧几何（可复算）

| 量 | 值 |
| --- | --- |
| `[data-slot="main"]` | 429,87 **610×688**，`padding: 0 24px 24px 24px` |
| 槽位内容区原点 | **453,87** |
| 稿 `.ev-body` | **453,131 562×582**（比内容区原点低 **44px** = `.ev-nav`） |
| 稿 `.p-dialog` | **502,306 464×261** |
| ⇒ 相对 `.ev-body` 裁剪框 | **+49 / +175** |
| 稿遮罩 `[role=dialog].dsh-modal` | 240,24 **800×752**（居中 800 宽，与裁剪框全相交） |

### 四组实测（诊断性 inject，未改夹具文件）

| 组 | 处理 | 差异 | 相对现状 |
| --- | --- | ---: | ---: |
| 现状 | 夹具 `left:0;top:0`，514×165 | **94.26** | — |
| 只补位置+尺寸 | `left:49;top:175;width:464;height:261;transform:none` | **69.99** | **−24.27pp** |

⇒ **94.26 里 24.3pp 是夹具占位造成的**。补完几何仍有 **69.99%**，剩差是弹窗内部：

| 量 | 稿 | 实现 | 差 |
| --- | --- | --- | --- |
| 宽 | 464 | 514 | **+50** |
| 高 | **261** | **165** | **−96** |

高少 96px ⇒ 稿里那几行说明 / 结果区实现没有对应渲染单元（与已定的「`done` 档无结果渲染单元，`DiskUsageCard.tsx:117` 只 `setReport`、`:124-127` 走 toast」同源）。**这条归结构差，不归 CSS。**

### 结论（写死）

- `env-cleanup` **94.26% 是有效帧，但口径上应标注「夹具占位未填」**；对外引用必须带这句，否则它会被误当「全项目最差屏」。
- 去掉夹具占位后真实值 **69.99%**。它仍远在门外，但构成是「弹窗尺寸 + 内容缺渲染单元」，**没有任何 CSS 声明能让它进门**。
- 建议：这屏**不从「最差屏」名单里驱动排人**；若将来要动，先补 `done` 档的结果渲染单元，再谈像素。

---

## 3. 附带发现：实现侧没有 `.ev-body`，`.ev-body` 口径实际比的是 562×582

三屏采样都读到 `evBody: false` —— **实现侧 DOM 里没有 `.ev-body`**（那是稿的容器）。`pixel-diff --clip .ev-body` 的 clip 只在稿侧生效；夹具侧按 562×664 打开、整页截图，`diffPng` 取 `min(w,h)` ⇒ **实际比对框是 562×582**。

这**不影响可比性**（实现无 44px 导航，视口顶 = 正文顶；稿 `.ev-body` 顶 = 正文顶），但要在台账写清：

> env 的 `.ev-body` 口径 = **稿 `.ev-body` 562×582 ↔ 实现顶部 562×582**；实现底部多出的 82px 不参与比对。

对已发布数字的影响：`env-health` 7.19、`env-repair` 9.33、`env-health-attention` 14.89 等**全部同一口径**，互相可比，无需改数。

---

## 4. 与其它成员的对照入口

| 项 | 值 | 说明 |
| --- | --- | --- |
| 陷阱 6 是否影响 env | **不影响** | 三屏 280ms 均已挂载（或本就无弹窗），四帧同值 |
| `env-cleanup` 引用值 | **94.26（夹具占位未填）／69.99（几何对齐后）** | 对外任选其一但必须带括号说明 |
| `env-profile-drawer` | **40.40（已核）** | 与上轮逐位一致 |
| `env-incident-drawer` | **28.01（已核，非弹窗屏）** | 旧记 27.8，差 0.21pp 属夹具时刻 |

---

## 5. 复现命令

```bash
# 三屏帧采样（280/600/1600/2400 四点，每点各比一次像素）
node .tmp/night-env/frame-scan.mjs --screen env-profile-drawer
node .tmp/night-env/frame-scan.mjs --screen env-incident-drawer
node .tmp/night-env/frame-scan.mjs --screen env-cleanup --clicks 立即清理

# 稿侧几何（slot / ev-body / .p-dialog 三个盒子）
node .tmp/night-env/box-cleanup.mjs

# 几何对齐后的像素（诊断性 inject，不改文件）
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-cleanup --clicks 立即清理 \
  --inject 'html body [data-cm-dialog]{left:49px !important;top:175px !important;transform:none !important;margin:0 !important;width:464px !important;height:261px !important;}'
```

---

## 6. 工具位置说明

`frame-scan.mjs` 现在在 `.tmp/night-env/`（临时区）。它补的正是 `pixel-diff` 的空白：**多点采样 + 挂载态读取 + 每帧各比一次**，而 `pixel-diff` 只有单点 280ms。

建议入仓为 `audit/frame-scan.mjs`（与 `pixel-diff.mjs` 并列）。本轮**没有入仓**，原因是本轮只做只读核查、且 `pixel-diff.mjs` 是共享工具，新增文件位置由你定。要入仓我下一轮搬。

---

## 7. PASS / FAIL / NOT VERIFIED

**PASS**
- 三屏按三步判据复核完成（280ms 挂载态 / opacity / 四帧对比），表在 §1
- 三屏全部**不是空帧**，旧数有效；`env-profile-drawer` 基线 40.4 不需更新
- `env-cleanup` 94.26 归因到夹具占位（`left:0;top:0`），几何对齐后 **69.99%（−24.27pp）** —— 四组数据可复算
- 稿侧几何全部实测（slot / ev-body / `.p-dialog` / 遮罩四个盒子）
- 附带发现：实现侧无 `.ev-body`，比对框实为 562×582，已写进 §3

**FAIL**
- `env-cleanup` 几何对齐后仍 **69.99%**，远离 10% 门；且**无 CSS 可收**（差在弹窗尺寸 + 缺结果渲染单元）
- `frame-scan.mjs` **未入仓**（在 `.tmp`）

**NOT VERIFIED**
- `env-cleanup` 那 96px 高差里「缺哪几个渲染单元」没有逐行枚举（只确认了 `done` 档无结果渲染单元这一条既有结论）
- 遮罩对 69.99 的贡献没单独拆（稿遮罩 800×752 与裁剪框全相交、实现遮罩铺满 562×664，两侧都暗 ⇒ 判为对齐，但**未做隐藏 A/B**）
- `env-incident-drawer` 28.01 与旧记 27.8 的 0.21pp 差，未定位到具体夹具改动
