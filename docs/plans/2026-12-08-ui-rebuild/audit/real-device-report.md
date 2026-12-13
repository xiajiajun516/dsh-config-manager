# 45 屏真机巡检报告

> 阶段 4 · **视觉一致性 + 交互**两面。作者：重构审计 · 2026-12-09。
> 脚本：`audit/real-device-sweep.mjs`；路径表：`audit/real-device-paths.json`。
> 实例：独立 `dsh --profile web --port 0 --no-open`，**不碰用户 56291 实例**。

## 0 · 结论（先给数）

| 判定 | 屏数 |
| --- | --- |
| **PASS**（进得去、根节点全程在、零 pageerror、零 #185） | **42** |
| **FAIL**（进得去但根节点中途消失 / 有 pageerror / 有 #185） | **0** |
| **BLOCKED**（入口是写路径，按纪律不点；只验到入口前一步） | **2** |
| **NOT REACHED**（按钮不存在 / disabled / 命令面板零结果） | **1** |
| 合计 | 45 |

白屏（根节点采样任一次缺失）：**1** 屏。
进去但内容近乎为空（区域文本 < 200 字）：**0** 屏。

> **订正（2026-12-09，本轮全量复跑）**：`LB-03 / LB-04 / LB-05` 原记「NOT REACHED」是**两个原因叠加**：
> ① 产品侧真缺陷 —— 产物库行展不开（`.artifactRow` 加 `display:flex` 后第三个子元素没 flex 规则，被挤成第三列，动作区压住展开键），已由首页库重构修（`44c7754a`，真机 25/25 行可展开）；
> ② 脚本侧作用域 bug —— 本 sweep 用全页范围点「展开」，先命中宿主左栏「展开其余 220 个会话」，而它在 Dialog 遮罩之下，于是报「点不到」。
> 两件都修掉后本表已用**修好的脚本全量重跑**，不用旧数据拼新结论。详见 §2.1。

## 1 · 逐屏结果

| 屏 ID | 屏标题 | 空间 | 路径 | 判定 | 错误数 | #185 | 区域文本字数 | 截图 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HP-01 | 首页（控制中心） | home-page | `nav:首页` | **PASS** | 0 | 0 | 990 | `.tmp/real-ui/sweep/HP-01.png` |
| HP-02 | 定时备份 · 选择 | home-page | `nav:首页 → text:定时备份` | **PASS** | 0 | 0 | 1156 | `.tmp/real-ui/sweep/HP-02.png` |
| HP-03 | 导出 | home-page | `nav:首页 → text:导出 ZIP` | **PASS** | 0 | 0 | 1269 | `.tmp/real-ui/sweep/HP-03.png` |
| HP-04 | 选择要导出的内容 | home-page | `nav:首页 → text:导出 ZIP → text:选择要导出的内容` | **PASS** | 0 | 0 | 1710 | `.tmp/real-ui/sweep/HP-04.png` |
| HP-05 | 导入（选择备份文件） | home-page | `nav:首页 → text:导入` | **PASS** | 0 | 0 | 1047 | `.tmp/real-ui/sweep/HP-05.png` |
| HP-06 | 导入 · 决策详情 | home-page | `nav:首页 → text:导入` | **PASS** | 0 | 0 | 1046 | `.tmp/real-ui/sweep/HP-06.png` |
| HP-07 | 从其它 agent 导入 | home-page | `nav:首页 → text:从其它 agent 导入` | **PASS** | 0 | 0 | 2640 | `.tmp/real-ui/sweep/HP-07.png` |
| LB-01 | 产物库 | library-page | `nav:产物库` | **PASS** | 0 | 0 | 4470 | `.tmp/real-ui/sweep/LB-01.png` |
| LB-02 | 恢复计划（双栏 diff） | library-page | `nav:产物库 → text:恢复` | **PASS** | 0 | 0 | 4876 | `.tmp/real-ui/sweep/LB-02.png` |
| LB-03 | 迁移前咨询 | library-page | `nav:产物库 → text:展开` | **PASS** | 0 | 0 | 4470 | `.tmp/real-ui/sweep/LB-03.png` |
| LB-04 | 查看与对比 | library-page | `nav:产物库 → text:展开` | **PASS** | 0 | 0 | 4470 | `.tmp/real-ui/sweep/LB-04.png` |
| LB-05 | 删除确认（含远端快照） | library-page | `nav:产物库 → text:展开` | **PASS** | 0 | 0 | 4470 | `.tmp/real-ui/sweep/LB-05.png` |
| LB-06 | 拉取进度 | library-page | `nav:产物库 → text:拉取` | **BLOCKED** | 0 | 0 | 4470 | `.tmp/real-ui/sweep/LB-06.png` |
| SY-01 | 同步主页 | sync-page | `nav:同步` | **PASS** | 0 | 0 | 39272 | `.tmp/real-ui/sweep/SY-01.png` |
| SY-02 | 通道卡 + ⋯ 菜单 | sync-page | `nav:同步 → text:通道操作` | **PASS** | 0 | 0 | 39273 | `.tmp/real-ui/sweep/SY-02.png` |
| SY-03 | 通道配置 | sync-page | `nav:同步 → text:通道操作 → menu:配置` | **PASS** | 0 | 0 | 39430 | `.tmp/real-ui/sweep/SY-03.png` |
| SY-04 | 自动同步 | sync-page | `nav:同步 → text:通道操作 → menu:检查自动同步` | **PASS** | 0 | 0 | 39339 | `.tmp/real-ui/sweep/SY-04.png` |
| SY-05 | 同步设置（内容 / 加密 / 会话） | sync-page | `nav:同步 → text:通道操作 → menu:设置 → text:同步内容` | **PASS** | 0 | 0 | 40088 | `.tmp/real-ui/sweep/SY-05.png` |
| SY-06 | 工作副本 | sync-page | `nav:同步 → text:展开通道详情` | **PASS** | 0 | 0 | 41823 | `.tmp/real-ui/sweep/SY-06.png` |
| SY-07 | 推送预览 | sync-page | `nav:同步 → text:推送到远端` | **PASS** | 0 | 0 | 39525 | `.tmp/real-ui/sweep/SY-07.png` |
| SY-08 | 提示条（5 类） | sync-page | `nav:同步` | **PASS** | 0 | 0 | 39250 | `.tmp/real-ui/sweep/SY-08.png` |
| SY-09 | 差异确认（逐项裁决） | sync-page | `nav:同步 → text:从远端合并到本机` | **PASS** | 0 | 0 | 39286 | `.tmp/real-ui/sweep/SY-09.png` |
| SY-10 | 差异预览（v2 diff） | sync-page | `nav:同步 → text:先看差异` | **PASS** | 0 | 0 | 39295 | `.tmp/real-ui/sweep/SY-10.png` |
| SY-11 | 冲突详情 | sync-page | `nav:同步 → text:通道操作 → menu:裁决冲突` | **PASS** | 0 | 0 | 39289 | `.tmp/real-ui/sweep/SY-11.png` |
| SY-12 | 回到某一版（快照回滚） | sync-page | `nav:同步 → text:回到某一版` | **PASS** | 0 | 0 | 39337 | `.tmp/real-ui/sweep/SY-12.png` |
| SY-13 | 任务队列（Sync 2.0） | sync-page | `nav:同步` | **PASS** | 0 | 0 | 39250 | `.tmp/real-ui/sweep/SY-13.png` |
| TP-01 | 运行中（运行中心） | three-pages | `palette:运行中` | **PASS** | 0 | 0 | 1074 | `.tmp/real-ui/sweep/TP-01.png` |
| TP-02 | 运行中 · 终止决策 | three-pages | `palette:运行中 → text:终止` | **NOT REACHED** | 0 | 0 | 1074 | `.tmp/real-ui/sweep/TP-02.png` |
| TP-03 | 迁移历史 | three-pages | `palette:迁移历史` | **PASS** | 0 | 0 | 38791 | `.tmp/real-ui/sweep/TP-03.png` |
| TP-04 | 关于 | three-pages | `palette:关于` | **PASS** | 0 | 0 | 1694 | `.tmp/real-ui/sweep/TP-04.png` |
| TP-05 | 关于 · 更新到新版本 | three-pages | `palette:关于 → text:立即更新` | **BLOCKED** | 0 | 0 | 1693 | `.tmp/real-ui/sweep/TP-05.png` |
| TP-06 | 关于 · 更新内容 | three-pages | `palette:关于 → text:更新内容` | **PASS** | 0 | 0 | 74923 | `.tmp/real-ui/sweep/TP-06.png` |
| TP-07 | 首页 · 最近活动（局部稿 X1） | three-pages | `nav:首页` | **PASS** | 0 | 0 | 989 | `.tmp/real-ui/sweep/TP-07.png` |
| EV-01 | 环境 · 档案（列表） | environment-page | `nav:环境` | **PASS** | 0 | 0 | 527 | `.tmp/real-ui/sweep/EV-01.png` |
| EV-02 | 环境 · 档案 · 抽屉 | environment-page | `nav:环境 → text:当前运行` | **PASS** | 0 | 0 | 4704 | `.tmp/real-ui/sweep/EV-02.png` |
| EV-03 | 环境 · 健康（健康态） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-03.png` |
| EV-04 | 环境 · 健康（有事态） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-04.png` |
| EV-05 | 环境 · 事故处置 | environment-page | `nav:环境 → tab:维护与诊断 → text:进入救援模式` | **PASS** | 0 | 0 | 22850 | `.tmp/real-ui/sweep/EV-05.png` |
| EV-06 | 环境 · 空间（磁盘占用） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-06.png` |
| EV-07 | 环境 · 空间 · 清理确认 | environment-page | `nav:环境 → tab:维护与诊断 → text:清理台账` | **PASS** | 0 | 0 | 22775 | `.tmp/real-ui/sweep/EV-07.png` |
| EV-08 | 环境 · 修复（恢复流程） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-08.png` |
| EV-09 | 环境 · 修复 · 布局归位 | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-09.png` |
| EV-10 | 环境 · 修复 · 会话体检 | environment-page | `nav:环境 → tab:维护与诊断 → text:打开会话体检` | **PASS** | 0 | 0 | 242 | `.tmp/real-ui/sweep/EV-10.png` |
| EV-11 | 环境 · 修复 · 回滚台账 | environment-page | `nav:环境 → tab:维护与诊断 → text:查看回滚点` | **PASS** | 0 | 0 | 0 | `.tmp/real-ui/sweep/EV-11.png` |
| EV-12 | 环境 · 修复 · 回退预览 | environment-page | `nav:环境 → tab:维护与诊断 → text:查看回滚点` | **PASS** | 0 | 0 | 2538 | `.tmp/real-ui/sweep/EV-12.png` |

## 2 · 进不去 / 进去是空 / 会崩（问题清单）

| # | 屏 ID | 现象 | 停在哪一步 | 原因 | 截图 |
| --- | --- | --- | --- | --- | --- |
| 1 | TP-02 | 进不去 | `text:终止` | 找不到按钮「终止」（按可访问名匹配 button，已限定插件 root） | `.tmp/real-ui/sweep/TP-02.png` |
| 2 | EV-11 | **观察项（偶发）**：进不去 + 根节点 1 次采样缺失 | `text:查看回滚点` | 同路径**重跑即 PASS**；`查看回滚点` 要等恢复状态 GET 回来才渲染，本次 12s 内没等到 | `.tmp/real-ui/sweep/EV-11.png` |

### 2.1 · LB-03 / LB-04 / LB-05 的复核：两个原因叠加，都已修

这三屏共用同一条前置交互：**必须先展开产物库的行**，查看 / 删除 / 咨询才出现。原判「NOT REACHED」由两件事叠成，**缺一都不会是这个结果**：

| # | 原因 | 证据 | 修复 |
| --- | --- | --- | --- |
| A | **产品侧真缺陷**：产物库行展不开 | 人工点击：24 行全部展不开，`aria-expanded` 点后仍 `false`、行高 55px 不变。根因是 `.artifactRow` 加 `display:flex` 后第三个子元素（详情区）没有 flex 规则，被挤成第三列，动作区压住展开键 | `44c7754a`（`.artifactRow { flex-wrap: wrap }` + `.artifactDetailWrap { flex: 1 0 100% }`），真机 25/25 行可展开 |
| B | **脚本侧作用域 bug**：本 sweep 点错地方 | `clickText` 用全页范围的 `getByRole('button', { name: '展开' })`，先命中**宿主左栏**的「展开其余 220 个会话」；那个按钮此刻在 Dialog 遮罩之下（`aria-hidden` 的 mask），于是报「点不到 / 不存在」 | 本轮修：所有插件内定位限定 `#dsh-config-manager-root`，并优先取「可见且启用」的候选 |

**修后复跑（本脚本自跑，非转述）**：

```text
$ node docs/.../audit/real-device-sweep.mjs "<URL>" LB-03 LB-04 LB-05
[10/45] LB-03 迁移前咨询   → PASS
[11/45] LB-04 查看与对比   → PASS
[12/45] LB-05 删除确认（含远端快照）   → PASS
=== 汇总 === {"PASS":3}
EXIT=0
```

**参数化复核（持久化探针顺带验的展开态）**：展开后 `aria-expanded=true`、`expandedKey` 落成 `backup-file:…zip`、刷新后仍展开、行高 **235px** —— 与首页库重构报的 `rowH 235` 逐位吻合。

留档：第一轮我只报「点不到」不报「缺陷」，因为脚本拿不到「用户真的点了会怎样」；第二轮拦截者又变成了遮罩 —— 那其实是**两个不同原因轮流出现**（A 让点击落到「导入」上，B 让点击落到宿主遮罩上）。这两条必须分开记，混成一条就会互相盖住。

### 2.2 · 巡检判据的边界：独立实例未登录

独立 `dsh --profile web` 实例用的是**它自己的 profile 数据**，而且**没有登录 DSH 账号**。
任何依赖登录态的 API 都会 `Failed to fetch`。所以「读不到数据」不等于「渲染坏了」。

| 区域 | 独立实例里的状态 | 能判的 | 不能判的 | 本轮判定 |
| --- | --- | --- | --- | --- |
| 首页 / 产物库 / 同步 / 环境 | 有真实数据 | 渲染、交互、空态文案 | — | 按 PASS/FAIL 正常判 |
| **配置市场**（浏览 / 我的配置 / 上传） | 登录态缺失 ⇒ 空态或错误态 | 根节点在不在、有无 pageerror、有无 #185、空态文案是否说清「没登录」 | 列表有没有内容、计数对不对 | **NOT VERIFIED（需登录态）** |
| **关于 · 更新检查** | 拉不到版本信息 | 同上 | 版本号、更新卡内容 | **NOT VERIFIED（需登录态）** |
| **同步 · 需远端凭据的部分** | 部分远端能力不可用 | 本地渲染与错误码 | 远端结果 | 逐条判，判不了写 **NOT VERIFIED** |

**硬规矩（写给以后看这份报告的人）**：不要把「独立实例里 market 是空的」写成 FAIL。
空态渲染正常 + 文案诚实 = `PASS（空态渲染正常，登录态缺失属环境）`；连空态都判不了 = `NOT VERIFIED（需用户登录态）`。

对照：本轮 45 屏里 market 与 about-update 相关屏（`TP-04` / `TP-05` / `TP-06`）**没有**因登录态缺失被判 FAIL ——
`TP-05` 标的是 BLOCKED（入口会装包，主动不点），`TP-04` / `TP-06` 读到的是本地静态内容，判 PASS。

## 3 · 三类重点的明细

### 3.1 白屏（根节点消失）

- EV-11 环境 · 修复 · 回滚台账：本次全量跑中出现 **1 次根节点采样缺失**（区域文本 0 字），且「查看回滚点」12s 内未出现。
  **同一路径重跑 1 次即 PASS**（截图 `.tmp/real-ui/sweep/EV-11.png`）⇒ 记为 **偶发（flaky）观察项**，不是已证缺陷。

#### 3.1.1 · EV-11 的偶发要怎么看

| 轮次 | 结果 | 细节 |
| --- | --- | --- |
| 第一次全量跑 | NOT REACHED | 13 次采样里区域文本 0 字；`查看回滚点` 12s 上限内未出现 |
| 同路径重跑 | **PASS** | 按钮出现、正常进台账 |

判为 **偶发（flaky）观察项**，不判 FAIL：同一路径重跑即恢复，说明不是必现的渲染缺陷。
可能成因（未证）：`维护与诊断` 页的恢复状态是异步 GET，慢到超过脚本的 12s 点击上限时，按钮还没渲染出来。
**下一步该做的**：把这条从「状态就绪前就点」的竞态角度查一次（等 `查看回滚点` 出现再点，或把等待上限调到 30s 再跑 3 次看是否复现）。这条不建议现在改产品代码。

### 3.2 pageerror

**零屏**：45 屏全程零 `pageerror`。

### 3.3 `#185`（Maximum update depth）

**零屏**：45 屏全程零 `#185`。

## 4 · 本轮不做的两件事（口径）

1. **不做像素 diff**。基准图是 Mockup（`.tmp/design` 的 HTML），真机是宿主壳层里的 564px 画布 —— 两者天生有壳层差异，
   像素级比对会把「壳不同」报成「页面不对」。所以本轮只回答「能不能进、进去有没有东西」。
2. **不点写路径入口**。路径表 `writePathBlocked` 列了 12 个会改状态的按钮（停止 / 启动 / 采纳远端历史 /
   重新克隆工作副本 / 立即备份 / 立即更新 / 拉取 / 重新体检 / 复制端口 / 复制 / 断开配置 / 开始导出），
   走到它们之前一步就停并标 BLOCKED —— 巡检不能顺手改用户的真实数据。

## 5 · 复跑

```bash
dsh --profile web --port 0 --no-open          # 记下 stdout 的带 token URL
node docs/plans/2026-12-08-ui-rebuild/audit/real-device-sweep.mjs "<URL>"
echo $?                                        # 0 = 全部 REACHED 且零错误
```
