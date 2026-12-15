# 全项目 UI 重构 · 最终报告

> 2026-12-09。范围：`dsh-config-manager` 的 54 屏界面落地 + 全局 Design System + 真实业务接线。
> 计划与过程文档见本目录 `implementation_plan.md` / `task.md` / `walkthrough.md` 与 `audit/`。

---

## 1 一句话结论

**功能面全部落地，代码层面全绿，P0 崩溃已修且真机验证。**

剩余三项不是缺陷，是**结构性债务与验不了的部分**：阶段 5（目录重组）、阶段 6（颜色中间层）、以及 1 项需要登录态的边界验证。

---

## 2 交付物

### 2.1 代码

| 类别 | 内容 |
| --- | --- |
| 组件层 | `common/ui.tsx` 16 原语；`common/layout/` **7 件**（PageHeader / Toolbar / SectionCard / TwoColumn / RowList / Drawer / DiffView）；`common/controls/` **4 件**（StatTile / StatTiles / KeyValueList / SearchInput） |
| 样式 | 单一出口 `config-manager.module.css`，**9115 行**（计划起点 9239，净 −124）；棘轮上限同步降到 9115 |
| 守卫 | client 下 **7 条**：token / scale / layout-only / motion / ref / icon-layer / nav-menu-clip |
| 页面 | 首页库 13 · 同步 13 · 三页组 7 · 环境 12 · market chat 9 = **54 屏** |

### 2.2 文档与工具（本目录 27 个文件）

| 文件 | 作用 |
| --- | --- |
| `implementation_plan.md` / `task.md` / `walkthrough.md` | 计划 / 盘面 / 验证记录（487 行，含三条假红灯与真机清单） |
| `screen-map.md` + `.json` | 45 屏 → 真实代码映射（三跳法） |
| `design-system-skeleton.md`（651 行） | 20 个分节锚点 + 机读判据 |
| `snap-ledger.md`（412 行） | **219 条** snap 台账，四级分类 |
| `four-faces.md`（251 行） | 四面验证 45 项 |
| `audit/real-device-*.mjs` + `paths.json` | 真机巡检框架（45 屏路径表，按钮名取自真机 dump） |
| `audit/persist/boundary/api-probe.mjs` | 三个可复跑探针 |
| `audit/baseline-shots/` | 45 屏 131 张基准图（610×688） |

---

## 3 数字总账

| 项 | 值 |
| --- | ---: |
| 本重构线提交（`b25fa111..HEAD`，触及本线路径） | **105** |
| 全量测试 | **8261 / 8257 pass / 0 fail / 4 skip** |
| `typecheck` / `build` | 0 / 0 |
| `check:css` | **43 pass**，孤儿 **0** |
| 守卫文件 | 7 |
| `module.css` | 9115 / 上限 9115（**余量 0**） |
| 硬编码色值 | **0 处**（去注释后实测） |
| 中间层覆盖率 | 72%（`var(--cm-*)` 955 vs 组件规则直用 `--dsw-*` 371） |
| 真机巡检 45 屏 | 白屏 **0** / pageerror **0** / `#185` **0** |

---

## 4 缺陷与修复

### 4.1 P0：点「维护与诊断」整个插件区白屏（已修 + 真机验证）

| 项 | 内容 |
| --- | --- |
| 症状 | 插件根 400 ms 内从 DOM 消失，之后 6 s 不回，右侧永久空白 |
| 错误 | `React error #185` = Maximum update depth exceeded |
| 影响 | 环境页 12 屏里 **6 屏**进不去 |
| 根因 | `use-recovery-write.ts:66` 的 selector 用 `.map()` 返回新数组，`useSyncExternalStore` 用 `Object.is` 比引用 ⇒ 判定「每轮都变」⇒ 强制重渲染 |
| 决定性证据 | 同文件 L68 注释写着「数组引用只在 store 真变时换」，代码没做到 |
| 解释力 | 全仓 13 处 `useSyncExternalStore`，只有这一处用 `.map()`，也只有这个页面崩 |
| 修复 | 按 `writes` 数组引用缓存 keys（`6306bd3a`） |
| 真机 | **13 次采样 / 6.5 秒全部 `present: true`**，0 pageerror，0 `#185`，面板正常渲染 |

### 4.2 产物库 24 行展不开（已修 + 真机验证）

`a1f4f120` 给 `.artifactRow` 加 `display: flex`，但第三个子元素 `.artifactDetailWrap` 没有 flex 规则 ⇒ 变成第三列 ⇒ 行头压到 194px、标题名宽 0 ⇒ 动作区与展开键重叠 ⇒ 点展开落到「导入」上。

修复：`flex-wrap: wrap` + `flex: 1 0 100%`（`44c7754a`）。真机 **25/25 行可展开**，`rowH` 61 → 235。

### 4.3 其他已修

| 缺陷 | 修复 |
| --- | --- |
| 浅色 Stepper「✓」对比度 1.99:1 | 早已走 `--cm-ok-label` 文字档；实测 **5.09**（暗 7.23，最不利 6.20） |
| `--cm-danger` 悬空 token（3 处） | 改 `--cm-error`；新增 `token-06` 守它 |
| HEAD 断引用（4 个 `historyGroup*`） | 补进 CSS；新增 `css-ref-guard` 守它 |
| `scale-05` 不覆盖单边 padding | 属性面 5 → **24 条**；3 处 18px → `--cm-sp-8` |
| `MoreMenu` 分隔线导致键盘停在分隔上 | `options` 只从 `selectable` 生成 |

---

## 5 验证证据

| 面 | 项数 | 结果 |
| --- | ---: | --- |
| ① 持久化（同 tab 刷新 / 新上下文 / **真重启**） | 25 | **25 PASS** |
| ② 边界（空 / 超长 / 巨量 / 权限 / 断网 + 伪造 Host） | 10 | 9 PASS / **1 NV** |
| ③ API 集成（5 只读 + 405/404 错误路径） | 7 | **7 PASS** |
| ④ 交互（LB-03/04/05） | 3 | **3 PASS**（由首页库重构真机复跑） |

伪造 `Host: evil.example` → **HTTP 403 `untrusted-authority`**，认证边界实测有效。
断网（API 全 abort）→ 可读错误，不静默成功。

---

## 6 未验证（1 项，附原因与继续验的方法）

| 项 | 为什么验不了 | 怎么继续验 |
| --- | --- | --- |
| 环境页档案名非法字符 | 独立 `web` 实例里「创建档案」是 `disabled`（宿主枚举无可写目标）；「改名」是写路径，按纪律不点 | 在能建档案的环境里，用 `profiles/create` 传 `/`、`..`、超长名、emoji，看是否 400 + 可读文案 |

---

## 7 四条已知假红灯（都不是回归）

说「全量 0 fail」必须带前提：**同一时刻没有别的进程在跑同一条读盘路径**。

| # | 位置 | 形态 | 单跑 |
| --- | --- | --- | --- |
| 1 | `sync/autosync-scheduler` | 「收尾必须恢复监听」`2 !== 1` | 97/97 |
| 2 | `sync/v2/state/task-queue` | A3 —— **已彻底删墙钟断言**，改为三条行为断言 | 24/24 |
| 3 | `foreign/trae-sqlcipher` | 拿 `os.tmpdir()` 全局目录比「前后相等」，跨进程争用 | 7/7 |

第 4 类是**已修掉的**：`library/restore-unified-diff` 曾断言「`RollbackDiffPane` 不得有 `layout` prop」，把 C-3 的合法扩展判成缺陷；已改成按作用域断言（`recovery` 实现侧不得 `unified`）。

---

## 8 遗留与未开始

### 8.1 阶段 5 · 目录结构重组（未开始）

`src/` 顶层 14 个域分得清，但域内几乎全平铺：`core` 231 文件 / `foreign` 122 / `ui` 117 / `utils` 75 / `adapters` 58。命名空间靠文件名前缀。

**前置门**：阶段 3/4 收口 + 工作树干净。现在工作树有 **56 处未提交改动**（32 属 `dataDirs v3` 线、6 属本线在飞、其余 docs/tests），不满足。

### 8.2 阶段 6 · 颜色中间层收口（未开始）

颜色没换，是**引用路径没走完**：72% 走 `--cm-*`，**371 处组件规则直用 `--dsw-*`**。代价是「改一处语义色，那 371 处不跟随」。

**6.5 是唯一验收判据**：临时把 `--cm-text-3` 改红，截图确认全站次级文字都变红，改完还原。

### 8.3 其他

| 项 | 说明 |
| --- | --- |
| 工作区 56 处未提交 | 32 属 `dataDirs v3` 线；`recovery/recovery-view.ts` 是 **12-06 遗留**的 #169 横幅工作，与本轮无关 |
| `module.css` 余量 0 | 任何新样式必须先删等量行 |
| `v2` 九条端点契约族 | 契约节 + conformance 全缺，独立工程 |
| `market` / `chat` 在独立实例里是空态 | 独立 profile 未登录，属环境 |

---

## 9 回滚

- 单点回滚：每个提交都可用 `git revert <sha>`
- 阶段回滚：`git restore --source=<ref> --staged --worktree -- .`
- 快照：`refs/agent-checkpoints/*`（每次写盘前自动建立）

---

## 10 后续建议（按收益排序）

1. **补 `v2` 契约族**（九条端点一次做完）—— 现在文档看起来像「v2 不存在」
2. **阶段 6 颜色收口** —— 371 处，脚本可做，做完「改一处色全站生效」才成立
3. **阶段 5 目录重组** —— 等树静，一个域一个提交，同轮改 AGENTS.md 的查库序
4. **三条假红灯的真修** —— 都把断言指向自己控制的状态（本次的 `restore-unified-diff` 是范例）
5. **`view-04` 的「恰好一处」改「零处」** —— 与确定态进度条绑定

---

## 附：本轮的判断优先级（三次冲突，同一排序）

| 冲突 | 采用 | 放弃 |
| --- | --- | --- |
| `.dangerButton` 实心 vs 描边 | **产品形态** | 稿的实心 |
| C-1 隐藏 ↺ vs 置灰+原因 | **定稿稿** | 我的文字规格 |
| C-3 截断 400 行 vs 完整加载 | **用户本人原话**（2026-10-15「我需要能完整的加载」） | 定稿稿 |

⇒ **用户原话 > 定稿稿 > 我的文字规格 > 稿的自由取值**。

这就是在这个仓库里做取舍时应遵守的序。
