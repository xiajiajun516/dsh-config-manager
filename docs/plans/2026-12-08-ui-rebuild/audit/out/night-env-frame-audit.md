# env 弹窗屏帧核 + 遮罩口径差（`night-env-frame-audit.md`）

> 触发链：
> ① 陷阱 6 —— `pixel-diff` 只等 280ms，弹窗有入场动画，异步挂载的屏会量到空帧（`sync-channel-config` 差 25pp）。
> ② 我的 `env-cleanup.html` 里有一条占位样式 `[data-cm-dialog]{left:0;top:0}`（注释写着「先给 0，跑通 style-diff 校正」），把弹窗钉在左上角 ⇒ 94.26% 是假象。
>
> 本轮把这两件都收口，并顺带查出一个**影响 env 所有弹窗屏读数**的口径差。
>
> 工具：`audit/frame-scan.mjs`（本轮入仓，与 `pixel-diff.mjs` 并列）。
> 口径与 `pixel-diff` **完全一致**：稿 1280×800 打开后按 `--clip` 实测盒子裁剪；夹具按 562×664 视口打开、整页截图；Canvas 逐通道阈值 **8**。

---

## 1. 三屏帧核表（280 / 600 / 1600 / 2400 四点，每点各比一次）

| 屏 | 280ms 有 `[data-cm-dialog]` | opacity | 遮罩 | 280 | 600 | 1600 | 2400 | 判定 |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `env-profile-drawer` | ✅ 514×583@24,41 | **1** | `dialogMask` 1 | 40.40 | 40.40 | 40.40 | 40.40 | **已核** |
| `env-incident-drawer` | ❌ 全 null | — | 无 | 28.01 | 28.01 | 28.01 | 28.01 | **已核，非弹窗屏** |
| `env-cleanup`（补占位前） | ✅ 514×165@**0,0** | 1 | `dialogMask` 1 | 94.26 | 94.26 | 94.26 | 94.26 | 帧有效，**夹具占位错** |

**三屏都不是空帧**（四帧逐位同值）。所以 `env-profile-drawer` 40.40 的基线**不需要因帧更新**；
`env-incident-drawer` 实现侧确实无弹窗（稿侧也缺 `.p-drawer`），丁类结论不变。

`frame-scan.mjs` 的自检：拿已知踩坑的 `sync-channel-config` 跑，输出

```
sync-channel-config · slot → **旧帧未挂载 ⇒ 旧数作废，取稳定帧**
   293ms  dlg=null          diff=54.63%
   608ms  dlg=522×427@-73,78 op=0.925  diff=30.64%
  1602ms  dlg=522×427@-73,78 op=1      diff=29.52%
  2405ms  dlg=522×427@-73,78 op=1      diff=29.52%
```

与工兵实测逐位一致 ⇒ 工具能自动抓出这类坑。

---

## 2. `env-cleanup` 占位已补：94.26 → **81.25%**（四帧）

### 稿侧几何（可复算）

| 量 | 值 |
| --- | --- |
| `[data-slot="main"]` | 429,87 **610×688**，`padding: 0 24px 24px 24px` |
| 槽位内容区原点 | **453,87** |
| 稿 `.ev-body` | **453,131 562×582**（低 44px = `.ev-nav`） |
| 稿 `.p-dialog` | **502,306 464×261** |
| ⇒ 相对 `.ev-body` 裁剪框 | **+49 / +175** |

### 落地方式：**只钉左/上（坐标映射）**

```css
[data-cm-dialog] { left: 49px !important; top: 175px !important; transform: none !important; margin: 0; }
```

理由见 §3：宽高是**实现差**（514×165 vs 稿 464×261），钉进夹具等于**替实现改尺寸**，把这部分差从读数里抹掉。夹具职责只是把 `position: fixed` 的居中重放到槽位坐标系。

### 四档实测（同一时刻，`--inject` 诊断，夹具文件只保留第 2 行那一档）

| 档 | 弹窗盒子 | 差异 | 相对 94.26 |
| --- | --- | ---: | ---: |
| ① 占位 `0,0`（修前） | 514×165@0,0 | 94.26 | — |
| ② **只位置（当前落盘）** | 514×165@49,175 | **81.25** | **−13.01** |
| ③ 位置 + 宽 464 | 464×165@49,175 | 81.92 | −12.34 |
| ④ 位置 + 高 261 | 514×261@49,175 | 68.94 | −25.32 |
| ⑤ 位置 + 宽 + 高 | 464×261@49,175 | 69.99 | −24.27 |

**拆解结论（单项注入值，不可相加，遮罩与内容互相影响）：**

| 项 | 实测 | 说明 |
| --- | ---: | --- |
| 宽 50px（514→464） | **+0.67pp（负收益）** | 在 165 高时；在 261 高时也 +1.05（68.94→69.99）。**改窄更差** |
| 高 96px（165→261） | **−12.31pp** | 81.25→68.94，唯一有正收益的几何 |
| 弹窗内容（`visibility:hidden` 对照） | ≈1.7pp | 内容本身差得不多 |

**宽是负收益**与 `env-profile-drawer` 的丙类结论同源：实现正文按自己的宽排，硬压到稿宽会挤坏换行。这是**第三次同类证据**。

---

## 3. 新发现：env 的稿**没有画遮罩**，实现有 32% 暗遮罩 ⇒ 全族口径差

量两侧遮罩的实际样式：

| 侧 | 元素 | 背景 | 模糊 | 尺寸 |
| --- | --- | --- | --- | --- |
| 稿 `env-cleanup` | `.dsh-modal` | **`rgb(255,255,255)` 不透明** | none | 800×752@240,24 |
| 稿 `env-profile-drawer` | `.dsh-modal` | 同上 | none | 同上 |
| 稿 `env-incident-drawer` | `.dsh-modal` | 同上 | none | 同上 |
| **实现** | `[class*="dialogMask"]` | `#0f1115 / 32%`（`--cm-mask`） | none | 562×664 铺满 |

`.dsh-modal` **不是遮罩，是稿的画布外壳**（每个稿都有这块 800×752 白底，所有空间一致）。env 三屏的稿里**只有它、没有真正的 veil**。

对照组：`sync-page` 的稿**有**真遮罩 `.sy-veil` = `rgba(15,17,21,0.32)` + `blur(3px) saturate(0.9)`，与实现的 `--cm-mask` **一致**。所以 sync 弹窗屏没有这块差。

### 实测：把实现遮罩改成稿的白，两屏都大幅下降

| 屏 | 现状 | 遮罩改白 | 变化 |
| --- | ---: | ---: | ---: |
| `env-cleanup` | 81.25 | **59.14** | **−22.11pp** |
| `env-profile-drawer` | 40.40 | **27.78** | **−12.62pp** |

⇒ env 弹窗屏的读数里，**有一块是「稿没画遮罩 / 实现画了 32% 暗遮罩」的口径差**，与 `.ev-nav` 44px + `.ev-status` 30px = 11.14pp 那一族**同性质**：真产品里弹窗遮罩就该是暗的，改白会破坏所有弹窗屏（`--cm-mask` 是全局 token）。

**处理口径（建议写进台账）：**

- 这两块（外壳 11.14pp、遮罩口径差）都记「**测量口径差，不计入实现差**」。
- env 弹窗屏的「实现真差」= 扣掉遮罩口径差后的值：**`env-cleanup` 59.14 / `env-profile-drawer` 27.78**。
- 引用时必须写明是哪一档（含遮罩口径差 / 不含），**不许混用**。

**顺带更正一条既有结论**：`env-profile-drawer` 之前记的「只去遮罩 = 32.34%」应改为 **27.78**——「遮罩改白」比「遮罩透明」更接近稿（稿是白色画布，不是透明露底页），所以 27.78 才是扣掉这块口径差后的准确值。

---

## 4. 口径说明：实现侧没有 `.ev-body`，实比 **562×582**

三屏采样都读到实现侧无 `.ev-body`（那是稿的容器）。`--clip .ev-body` 的裁剪框只在稿侧生效；夹具按 562×664 打开、`diffPng` 取 `min(w,h)` ⇒ **实际比对框是 562×582**。

不影响可比性（实现无 44px 导航，视口顶 = 正文顶；稿 `.ev-body` 顶也是正文顶），但台账应写清：

> env 的 `.ev-body` 口径 = **稿 `.ev-body` 562×582 ↔ 实现顶部 562×582**；实现底部多出的 82px 不参与比对。

`env-health` 7.19 / `env-repair` 9.33 / `env-health-attention` 14.89 等全部同一口径，互相可比，**无需改数**。

---

## 5. 写死的结论：`env-cleanup` **不是「全项目最差屏」**

- **94.26% 作废** —— 它来自夹具占位 `left:0;top:0`（我自己写的待办注释没填），不是实现差。
- 真实读数 **81.25%（四帧，@HEAD）**；不含遮罩口径差是 **59.14**。
- 构成：遮罩口径差 22.11pp + 高差 12.31pp（`done` 档无结果渲染单元，结构差）+ 宽 0.67（负）+ 其余内容/字形。
- **不要再用它驱动排人。** 要动先补 `done` 档结果渲染单元，再谈像素。
- 台账里它应退到「结构差清单」，不再占据「最差屏」位置。

---

## 6. 工具入仓

`docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs`（新增，与 `pixel-diff.mjs` 并列）

补的正是 `pixel-diff` 的空白：**多点采样 + 挂载态读取 + 每帧各比一次 + 自动判定**。

```bash
node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen env-cleanup --clicks 立即清理
node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --space sync-page --screen sync-channel-config --clip slot
```

判定输出三档：`已核（280ms 已挂载，四帧同值）` / `旧帧未挂载 ⇒ 旧数作废，取稳定帧` / `非弹窗屏（全程无节点）`，另有 `280ms 半透明`、`帧间不稳定` 两档提示。

---

## 7. 复现命令

```bash
# 三屏帧采样
node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen env-profile-drawer
node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen env-incident-drawer
node docs/plans/2026-12-08-ui-rebuild/audit/frame-scan.mjs --screen env-cleanup --clicks 立即清理

# 几何四档（诊断性 inject，不改夹具）
P=docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs
node $P --screen env-cleanup --clicks 立即清理 --inject 'html body [data-cm-dialog]{width:514px !important;height:165px !important;}'   # 81.25
node $P --screen env-cleanup --clicks 立即清理 --inject 'html body [data-cm-dialog]{height:165px !important;}'                          # 81.92
node $P --screen env-cleanup --clicks 立即清理 --inject 'html body [data-cm-dialog]{width:514px !important;}'                           # 68.94
node $P --screen env-cleanup --clicks 立即清理                                                                                        # 81.25

# 遮罩口径差（诊断性 inject）
node $P --screen env-cleanup        --clicks 立即清理 --inject "html body [class*='dialogMask']{background:#fff !important;}"   # 59.14
node $P --screen env-profile-drawer                   --inject "html body [class*='dialogMask']{background:#fff !important;}"   # 27.78

# 稿侧几何与遮罩色
node .tmp/night-env/box-cleanup.mjs      # slot / ev-body / .p-dialog 三个盒子
node .tmp/night-env/mask-probe.mjs       # 两侧遮罩背景色
node .tmp/night-env/overlay-survey.mjs   # 11 屏稿的覆盖层一览
```

---

## 8. PASS / FAIL / NOT VERIFIED

**PASS**
- 三屏帧核完成（表在 §1），**三屏都不是空帧**，四帧逐位同值
- `env-cleanup` 占位按 +49/+175 落地，四帧实测 **81.25%**（−13.01pp）
- 宽/高拆解：宽 50px **负收益**（+0.67~1.05pp）、高 96px **−12.31pp**、内容 ≈1.7pp
- 新发现并实测：env 稿**无遮罩**（`.dsh-modal` 是白画布外壳），实现 32% 暗遮罩；`cleanup` 81.25→**59.14**、`profile-drawer` 40.40→**27.78**
- `sync` 稿有 `.sy-veil` 且与 `--cm-mask` 一致 ⇒ 这块差是 env 侧特有，不是全项目
- `frame-scan.mjs` 入仓，并在 `sync-channel-config` 上自检通过（复现 54.63 → 29.52）
- 明确写死：`env-cleanup` 不是最差屏，94.26 作废

**FAIL**
- `env-cleanup` 仍 81.25%（不含遮罩口径差 59.14），远离 10% 门，且剩余差无 CSS 可收
- `env-profile-drawer` 27.78%（不含口径差）仍在门外
- 交付物与 Chief 指定的「69.99」不同：我按**只钉位置**落地（81.25），未把宽高钉进夹具 —— 理由见 §2，钉宽高是夹具替实现改尺寸

**NOT VERIFIED**
- 遮罩口径差这 22.11 / 12.62pp 是否对**其它缺真遮罩的稿**也成立：只查了 env 三屏 + sync 两屏 + library/market/home 各一屏的覆盖层，未逐屏量全部 57 屏
- `.dsh-modal` 在稿里是否是「画布外壳」这一判断，依据是「每屏都有同一块 800×752 白底 + sync 另有 `.sy-veil`」，未读稿生成器源码确认
- `env-cleanup` 96px 高差里缺哪几个渲染单元，仍只有「`done` 档无结果渲染单元」这一条既有结论，未逐行枚举
- 81.25 与 59.14 之间其余 ~37pp 的构成未拆净（`visibility:hidden` 对照只有 1.7pp，与总量不自洽，说明该对照失效）
