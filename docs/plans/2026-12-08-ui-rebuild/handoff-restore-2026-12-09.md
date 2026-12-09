# 还原交接单（2026-12-09）

> 前一位「还原队长」已停。本文件是新接手成员的唯一入口。
> 以下数字全部是我（Chief）在 2026-12-09 17:58–18:05 实测，不是转述。

## 1 你接手的是什么

把 `.tmp/design/` 里 5 个空间的 Mockup 稿，一比一还原成 `src/client/` 的 React 实现。
仓库：`D:\Projects\personal\dsh-config-manager`（framework: same，React + CSS Modules）。

**设计目录只读**：`.tmp/design/**` 一个字都不许改。

## 2 实测现状

### 已达标：1 屏 / 44 屏

| 屏 | 差异 | 提交 |
| --- | --- | --- |
| 产物库首页 | `compare_design` **2.4%** | `e9eceac8` |

### 已建的地基（可复用，不用重建）

| 提交 | 内容 |
| --- | --- |
| `b4b140a0` | `Button` 增 `lg` 档：32 高 / `padding: 0 14` / 13px / `border-radius: 12` |
| `b38868c2` | 库页弹窗档 + 遮罩改压暗（照 `library-page` 稿） |

`src/client/config-manager.module.css`：**9034 行 / 棘轮上限 9115**（余量 81 行）。
这个文件是**单写者制** —— 同一时刻只许你一个人写。

### 五个设计空间与剩余屏数

顺序不许乱（前面的屏定下地基，后面复用）：

| 空间 | 屏数 | 状态 |
| --- | --- | --- |
| `.tmp/design/library-page/` | 6 | 1 屏达标，剩 **5** |
| `.tmp/design/home-page/` | 7 | 未开始 |
| `.tmp/design/environment-page/` | 12 | 未开始 |
| `.tmp/design/three-pages/` | 7 | 未开始 |
| `.tmp/design/market-chat/` | 12 | 未开始 |

每个空间都有 `handoff/HANDOFF.md`（2026-12-09 16:36 生成），里面写了每屏的文件、目标路由、跳转、设计变量、该抽成组件的部分、交互与状态、素材、验收方式。**先读它，再动任何代码。**

### 暗色稿

`market-chat` 有 3 个 `-dark.html`；`environment-page`、`home-page` 也有暗色规则。
这几屏 `compare_design` 要**量两次**：浅色一次、`dark: true` 再一次。

## 3 验收门（用户 2026-12-09 亲自定，已提交 `582b8b03`）

**`compare_design` 差异 < 10%** 才算这屏过。

| 项 | 要求 |
| --- | --- |
| 门 | **< 10%**（唯一来源 `docs/plans/2026-12-08-ui-rebuild/audit/shot-spec.mjs` 的 `MAX_DIFF_PIXEL_RATIO = 0.1`） |
| 流程 | 改代码 → 起开发服务器 → `compare_design` 实测 → 过门 → 提交 → 下一屏 |
| 提交 | **每屏一次提交**，message 里带该屏的实测百分比 |
| 不许 | 拿「能进屏、零报错、有渲染分支」当还原完成 —— 那只是结构对齐 |
| 不许 | 估百分比。必须是 `compare_design` 打出来的数 |

**关键策略（上一任就是栽在这里）**：达 10% **立刻落屏提交**，把剩下的 3–10% 差异记进待修清单，继续下一屏。
不要在一屏上反复微调到 3%。44 屏全部过 10% 之后，再统一做一轮「10% → 更细」的收尾。

上一任 4 小时只交出 1 屏达标，就是因为一屏一磨。

## 4 怎么起开发服务器

```powershell
dsh --profile web --port 0 --no-open
# stdout 打印： dsh web: http://127.0.0.1:<port>/?token=…
```

拿这个 URL 喂 `compare_design`。探针脚本在 `docs/plans/2026-12-08-ui-rebuild/audit/real-device-probe.mjs`。

`compare_design` 的 `url` 传开发服务器地址（如 `http://localhost:5173/library`），`screen` 传设计稿文件名（如 `library` 或 `library.html`），`dark: true` 量暗色。

## 5 撞车防护（硬规矩）

工作树长期有别人在飞。**每次动手前先 `git status --porcelain`，有未提交改动的文件一律跳过并记进跳过清单。**

- `src/client/sync/**` 现在归 `同步页重构`（阶段 5.7 迁目录，transient）。**不碰。**
- `src/client/library/**` 目前的脏改动是 import 路径修正（`ui/artifact-view.ts` → `ui/library/artifact-view.ts`），也是别人的。等你开工时它应该已经干净了；仍脏就跳过。
- 提交**一律带 pathspec**：`git commit -m "..." -- <你的文件>`。这个仓库已发生 5 次「提交带走别人暂存内容」。提交后 `git show --stat` 核对自己的文件清单。

## 6 上一任留下的、你可以直接用的

`docs/plans/2026-12-08-ui-rebuild/` 下：

| 文件 | 用途 |
| --- | --- |
| `DESIGN.md`（仓库根） | 字重 4 档 / 图标尺寸 4 档 / 组件名册 —— **动样式前必读** |
| `audit/snap-ledger.md` | 219 条快照台账，逐屏差异来源 |
| `audit/visual-smoke.md` | 58 个 token 引用 vs 461 个原生定义的差集 |
| `verify.md` | 验收矩阵 |
| `audit/shot-spec.mjs` | 尺寸与阈值的唯一来源（视口 1280×800 / 槽位 610×688） |

**219 条台账里「snap 到旧档」的结论一律作废** —— 那是差距的根因。稿是视觉权威：稿有而守卫不认的值，加进允许集并写进 `DESIGN.md`。

## 7 报告口径

每批（一个空间收尾或每 5 屏）报一次：Changed（提交 sha + 屏名 + 实测百分比）/ Validation / 跳过清单 / PASS-FAIL-NOT VERIFIED 逐项。

申请成员只能通过 `delegate_work` 找 Chief，一次说清几个、各自名字/职责/工作目录/brief/禁止重叠的文件。
