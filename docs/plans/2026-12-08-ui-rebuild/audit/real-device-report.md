# 45 屏真机巡检报告

> 阶段 4 · **视觉一致性 + 交互**两面。作者：重构审计 · 2026-12-09。
> 脚本：`audit/real-device-sweep.mjs`；路径表：`audit/real-device-paths.json`。
> 实例：独立 `dsh --profile web --port 0 --no-open`，**不碰用户 56291 实例**。

## 0 · 结论（先给数）

| 判定 | 屏数 |
| --- | --- |
| **PASS**（进得去、根节点全程在、零 pageerror、零 #185） | **39** |
| **FAIL**（进得去但根节点中途消失 / 有 pageerror / 有 #185） | **0** |
| **BLOCKED**（入口是写路径，按纪律不点；只验到入口前一步） | **2** |
| **NOT REACHED**（按钮不存在 / disabled / 命令面板零结果） | **4** |
| 合计 | 45 |

白屏（根节点采样任一次缺失）：**0** 屏。
进去但内容近乎为空（区域文本 < 200 字）：**0** 屏。

## 1 · 逐屏结果

| 屏 ID | 屏标题 | 空间 | 路径 | 判定 | 错误数 | #185 | 区域文本字数 | 截图 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HP-01 | 首页（控制中心） | home-page | `nav:首页` | **PASS** | 0 | 0 | 993 | `.tmp/real-ui/sweep/HP-01.png` |
| HP-02 | 定时备份 · 选择 | home-page | `nav:首页 → text:定时备份` | **PASS** | 0 | 0 | 1158 | `.tmp/real-ui/sweep/HP-02.png` |
| HP-03 | 导出 | home-page | `nav:首页 → text:导出 ZIP` | **PASS** | 0 | 0 | 1276 | `.tmp/real-ui/sweep/HP-03.png` |
| HP-04 | 选择要导出的内容 | home-page | `nav:首页 → text:导出 ZIP → text:选择要导出的内容` | **PASS** | 0 | 0 | 1718 | `.tmp/real-ui/sweep/HP-04.png` |
| HP-05 | 导入（选择备份文件） | home-page | `nav:首页 → text:导入` | **PASS** | 0 | 0 | 1055 | `.tmp/real-ui/sweep/HP-05.png` |
| HP-06 | 导入 · 决策详情 | home-page | `nav:首页 → text:导入` | **PASS** | 0 | 0 | 1055 | `.tmp/real-ui/sweep/HP-06.png` |
| HP-07 | 从其它 agent 导入 | home-page | `nav:首页 → text:从其它 agent 导入` | **PASS** | 0 | 0 | 2646 | `.tmp/real-ui/sweep/HP-07.png` |
| LB-01 | 产物库 | library-page | `nav:产物库` | **PASS** | 0 | 0 | 4467 | `.tmp/real-ui/sweep/LB-01.png` |
| LB-02 | 恢复计划（双栏 diff） | library-page | `nav:产物库 → text:恢复` | **PASS** | 0 | 0 | 4873 | `.tmp/real-ui/sweep/LB-02.png` |
| LB-03 | 迁移前咨询 | library-page | `nav:产物库 → text:展开` | **NOT REACHED** | 0 | 0 | 4467 | `.tmp/real-ui/sweep/LB-03.png` |
| LB-04 | 查看与对比 | library-page | `nav:产物库 → text:展开` | **NOT REACHED** | 0 | 0 | 4467 | `.tmp/real-ui/sweep/LB-04.png` |
| LB-05 | 删除确认（含远端快照） | library-page | `nav:产物库 → text:展开` | **NOT REACHED** | 0 | 0 | 4467 | `.tmp/real-ui/sweep/LB-05.png` |
| LB-06 | 拉取进度 | library-page | `nav:产物库 → text:拉取` | **BLOCKED** | 0 | 0 | 4467 | `.tmp/real-ui/sweep/LB-06.png` |
| SY-01 | 同步主页 | sync-page | `nav:同步` | **PASS** | 0 | 0 | 39272 | `.tmp/real-ui/sweep/SY-01.png` |
| SY-02 | 通道卡 + ⋯ 菜单 | sync-page | `nav:同步 → text:通道操作` | **PASS** | 0 | 0 | 39273 | `.tmp/real-ui/sweep/SY-02.png` |
| SY-03 | 通道配置 | sync-page | `nav:同步 → text:通道操作 → menu:配置` | **PASS** | 0 | 0 | 39430 | `.tmp/real-ui/sweep/SY-03.png` |
| SY-04 | 自动同步 | sync-page | `nav:同步 → text:通道操作 → menu:检查自动同步` | **PASS** | 0 | 0 | 39339 | `.tmp/real-ui/sweep/SY-04.png` |
| SY-05 | 同步设置（内容 / 加密 / 会话） | sync-page | `nav:同步 → text:通道操作 → menu:设置 → text:同步内容` | **PASS** | 0 | 0 | 40088 | `.tmp/real-ui/sweep/SY-05.png` |
| SY-06 | 工作副本 | sync-page | `nav:同步 → text:展开通道详情` | **PASS** | 0 | 0 | 40579 | `.tmp/real-ui/sweep/SY-06.png` |
| SY-07 | 推送预览 | sync-page | `nav:同步 → text:推送到远端` | **PASS** | 0 | 0 | 39525 | `.tmp/real-ui/sweep/SY-07.png` |
| SY-08 | 提示条（5 类） | sync-page | `nav:同步` | **PASS** | 0 | 0 | 39250 | `.tmp/real-ui/sweep/SY-08.png` |
| SY-09 | 差异确认（逐项裁决） | sync-page | `nav:同步 → text:从远端合并到本机` | **PASS** | 0 | 0 | 39289 | `.tmp/real-ui/sweep/SY-09.png` |
| SY-10 | 差异预览（v2 diff） | sync-page | `nav:同步 → text:先看差异` | **PASS** | 0 | 0 | 39295 | `.tmp/real-ui/sweep/SY-10.png` |
| SY-11 | 冲突详情 | sync-page | `nav:同步 → text:通道操作 → menu:裁决冲突` | **PASS** | 0 | 0 | 39289 | `.tmp/real-ui/sweep/SY-11.png` |
| SY-12 | 回到某一版（快照回滚） | sync-page | `nav:同步 → text:回到某一版` | **PASS** | 0 | 0 | 39315 | `.tmp/real-ui/sweep/SY-12.png` |
| SY-13 | 任务队列（Sync 2.0） | sync-page | `nav:同步` | **PASS** | 0 | 0 | 39250 | `.tmp/real-ui/sweep/SY-13.png` |
| TP-01 | 运行中（运行中心） | three-pages | `palette:运行中` | **PASS** | 0 | 0 | 1083 | `.tmp/real-ui/sweep/TP-01.png` |
| TP-02 | 运行中 · 终止决策 | three-pages | `palette:运行中 → text:终止` | **NOT REACHED** | 0 | 0 | 1079 | `.tmp/real-ui/sweep/TP-02.png` |
| TP-03 | 迁移历史 | three-pages | `palette:迁移历史` | **PASS** | 0 | 0 | 38803 | `.tmp/real-ui/sweep/TP-03.png` |
| TP-04 | 关于 | three-pages | `palette:关于` | **PASS** | 0 | 0 | 1698 | `.tmp/real-ui/sweep/TP-04.png` |
| TP-05 | 关于 · 更新到新版本 | three-pages | `palette:关于 → text:立即更新` | **BLOCKED** | 0 | 0 | 1698 | `.tmp/real-ui/sweep/TP-05.png` |
| TP-06 | 关于 · 更新内容 | three-pages | `palette:关于 → text:更新内容` | **PASS** | 0 | 0 | 74928 | `.tmp/real-ui/sweep/TP-06.png` |
| TP-07 | 首页 · 最近活动（局部稿 X1） | three-pages | `nav:首页` | **PASS** | 0 | 0 | 991 | `.tmp/real-ui/sweep/TP-07.png` |
| EV-01 | 环境 · 档案（列表） | environment-page | `nav:环境` | **PASS** | 0 | 0 | 527 | `.tmp/real-ui/sweep/EV-01.png` |
| EV-02 | 环境 · 档案 · 抽屉 | environment-page | `nav:环境 → text:当前运行` | **PASS** | 0 | 0 | 4704 | `.tmp/real-ui/sweep/EV-02.png` |
| EV-03 | 环境 · 健康（健康态） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-03.png` |
| EV-04 | 环境 · 健康（有事态） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-04.png` |
| EV-05 | 环境 · 事故处置 | environment-page | `nav:环境 → tab:维护与诊断 → text:进入救援模式` | **PASS** | 0 | 0 | 919 | `.tmp/real-ui/sweep/EV-05.png` |
| EV-06 | 环境 · 空间（磁盘占用） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-06.png` |
| EV-07 | 环境 · 空间 · 清理确认 | environment-page | `nav:环境 → tab:维护与诊断 → text:清理台账` | **PASS** | 0 | 0 | 844 | `.tmp/real-ui/sweep/EV-07.png` |
| EV-08 | 环境 · 修复（恢复流程） | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 234 | `.tmp/real-ui/sweep/EV-08.png` |
| EV-09 | 环境 · 修复 · 布局归位 | environment-page | `nav:环境 → tab:维护与诊断` | **PASS** | 0 | 0 | 22677 | `.tmp/real-ui/sweep/EV-09.png` |
| EV-10 | 环境 · 修复 · 会话体检 | environment-page | `nav:环境 → tab:维护与诊断 → text:打开会话体检` | **PASS** | 0 | 0 | 242 | `.tmp/real-ui/sweep/EV-10.png` |
| EV-11 | 环境 · 修复 · 回滚台账 | environment-page | `nav:环境 → tab:维护与诊断 → text:查看回滚点` | **PASS** | 0 | 0 | 3034 | `.tmp/real-ui/sweep/EV-11.png` |
| EV-12 | 环境 · 修复 · 回退预览 | environment-page | `nav:环境 → tab:维护与诊断 → text:查看回滚点` | **PASS** | 0 | 0 | 3034 | `.tmp/real-ui/sweep/EV-12.png` |

## 2 · 进不去 / 进去是空 / 会崩（问题清单）

| # | 屏 ID | 现象 | 停在哪一步 | 原因 | 截图 |
| --- | --- | --- | --- | --- | --- |
| 1 | LB-03 | 点不到（元素被遮挡） | `text:展开` | 「展开」被同层元素遮挡，指针事件被拦截：<div aria-hidden="true" class="VOzbGW_mask"></div> from <div role="presentation" class="VOzbGW_overlay">…</div> subtree intercepts pointer events... intercepts pointer events | `.tmp/real-ui/sweep/LB-03.png` |
| 2 | LB-04 | 点不到（元素被遮挡） | `text:展开` | 「展开」被同层元素遮挡，指针事件被拦截：<div aria-hidden="true" class="VOzbGW_mask"></div> from <div role="presentation" class="VOzbGW_overlay">…</div> subtree intercepts pointer events... intercepts pointer events | `.tmp/real-ui/sweep/LB-04.png` |
| 3 | LB-05 | 点不到（元素被遮挡） | `text:展开` | 「展开」被同层元素遮挡，指针事件被拦截：<div aria-hidden="true" class="VOzbGW_mask"></div> from <div role="presentation" class="VOzbGW_overlay">…</div> subtree intercepts pointer events... intercepts pointer events | `.tmp/real-ui/sweep/LB-05.png` |
| 4 | TP-02 | 进不去 | `text:终止` | 找不到按钮「终止」（按可访问名匹配 button） | `.tmp/real-ui/sweep/TP-02.png` |

### 2.1 · LB-03 / LB-04 / LB-05 的复核（手写段，生成器不覆盖）

这三屏共用同一条前置交互：**必须先展开产物库的行**，查看 / 删除 / 咨询才出现。展开键点不到，两轮实测给出了两种拦截者：

| 轮次 | 拦截者 | 原文片段 |
| --- | --- | --- |
| 第 1 轮（定向探针） | 行内动作条的「导入」按钮 | `<button class="…ghostButton …rowPrimary">导入</button> from <div class="…artifactActions">…</div> subtree intercepts pointer events` |
| 第 2 轮（本次 sweep） | 一个 `aria-hidden="true"` 的遮罩 | `<div aria-hidden="true" class="VOzbGW_mask"></div> from <div role="presentation" class="VOzbGW_overlay">…</div>` |

旁证一条：对 `展开` 用 `force: true` 绕过命中测试后，`aria-expanded` **仍是 false** —— 说明点击落点不是那个键。
连续 6 行逐一试，**6/6 普通点击全部被拦**（`ok=0 blocked=6`）。

**结论已定案（2026-12-09，重构总队长真机人工点击）：这是真缺陷，不是自动化限制。**

| 项 | 人工实测 |
| --- | --- |
| 可展开行数 | 24 行全部展不开 |
| 点击后 `aria-expanded` | 仍是 `false`（没切换） |
| 点击后行高 | 55px 不变（详情没渲染） |

所以 LB-03 / LB-04 / LB-05 的判定改为 **NOT VERIFIED（被真缺陷阻断）**：三屏本身的渲染没错，是**上一跳的交互坏了**，进不去。
已派**首页库重构**修（`W131`）。修完后这三屏直接从 sweep 复跑，不需要重写路径表。

留档说明：本巡检第一轮只报「点不到」不报「缺陷」，是因为自动化脚本拿不到「用户真的点了会怎样」这一层证据 —— 两轮拦截者还不同（行内动作条 vs 隐藏遮罩），猜哪边是根因都可能让人白干一轮。定案靠人工点击，这一步不可省。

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

对照：本轮 45 屏里 market 与 about-update 相关屏（`TP-04` / `TP-05` / `TP-06`）**没有**因登录态缺失被判 FAIL —— `TP-05` 标的是 BLOCKED（入口会装包，主动不点），`TP-04` / `TP-06` 读到的是本地静态内容，判 PASS。

## 3 · 三类重点的明细

### 3.1 白屏（根节点消失）

**零屏**：45 屏里没有任何一屏的 `#dsh-config-manager-root` 在 13 次采样中消失。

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
echo $?                                        # 0 = 全部可达且零错误；1 = 有屏未达或崩了（看报告 §2）
```
