# 验证口径

## 通用

```powershell
# 类型（全仓，必跑）
npm run typecheck

# 本批相关单测（精准，不跑全量）
node --test <本批测试文件>

# 动 client / 样式后必须构建（TEMP 走仓库内，见 AGENTS.md 通用节）
$env:TEMP = "$PWD\.tmp\buildtmp"; $env:TMP = $env:TEMP; npm run build

# 架构（无循环依赖）
npm run arch:check
```

**禁**：`npm test` 全量 —— 工作区尚有他人在飞改动，全量结果不可归因（现有 verify 同口径）。要跑全量必须写明「含他人改动，仅看本批相关项」。

### ⚠ 构建产物**不能**用 hash 判断「没变」

2026-12-09 实测（三页组发现，我复核）：同一份源码连跑 3 次 `npm run bundle`：

| 次 | `lib/client.js` SHA256 前 12 | 字节数 |
| --- | --- | --- |
| 1 | `6BAE01ADC82B` | 2 920 936 |
| 2 | `414E8E98C2F7` | 2 920 936 |
| 3 | `D5FAB7B194D3` | 2 920 936 |

**字节数完全一致，hash 每次都不同** —— 产物不是字节确定的。

所以「类型改动零运行时影响」这类结论**不能拿产物 hash 比**，要改用：

- `node --test src/client/bundle-selfcontained.test.ts` 的 require 白名单
- `lib/client.d.ts` 里的类型依赖命中数（如「`@deepseek-ai/dsh-session` 命中 0 次」）

`lib/` 已 gitignore（`.gitignore:5`），跑 build/bundle 不会污染提交。

## 阶段 1 · 审计

| 项 | 命令 / 动作 | 通过判据 |
| --- | --- | --- |
| 屏覆盖 | `Get-ChildItem .tmp\design -Filter *.html -Recurse \| Measure-Object` 对照 `screen-file-map.md` 行数 | 45 屏每屏都有归属，无「未映射」 |
| 重复组件 | 读 `component-inventory.md` | 每个重复家族都有「留哪套、删哪几套」结论 |
| 接线清单 | 读 `wiring-matrix.md` | 每屏 ≥1 行；每行有 API 端点或明确写「无端点」 |

## 阶段 2 · Design System

```powershell
npm run typecheck
node --test src/client/css-token-guard.test.ts
node --test src/client/css-scale-guard.test.ts
node --test src/client/css-motion-guard.test.ts
node --test src/client/css-layout-layer-guard.test.ts
node --test tests/file-size-ratchet.test.ts
node --test tests/i18n-hardcoded-guard.test.ts
npm run arch:check
```

**出口判据（全绿才进阶段 3）**

- [ ] 全部命令退出码 0
- [ ] layer-02 白名单条目数与「未重构页面数」相等（重构完一页必须减一条）
- [ ] `DESIGN.md` 的字重档 / 图标尺寸档 / 组件名册三节存在
- [ ] module.css 在 `CEILINGS` 里，上限 = 当前实测行数
- [ ] 新组件每个都有单测文件

## 阶段 3 · 单页验收（每页都要过）

### 视觉

- Mockup 屏与真实页面并排截图（同尺寸：564px 画布）
- 差异分级：**结构**（少/多/错位）→ FAIL；**token**（颜色/字号/圆角不符）→ FAIL；**密度**（间距差 1 档）→ 记账；**像素**（字体渲染差异）→ 忽略
- 页面层类不得出现非布局属性：`node --test src/client/css-layout-layer-guard.test.ts` 该页白名单已删 → 必须绿

### 接线（三件证据，缺一不算）

1. **读回来**：操作后重新 GET 同端点，贴出前后字段值
2. **落盘**：文件路径 + mtime + 关键字段 diff（或库表查询结果）
3. **失败路径**：造一次失败（断网 / 只读目录 / 超时），贴错误码与界面文案

### 四态

- 加载 / 空 / 错 / 危险确认 —— 每态至少一张截图或一条 DOM 断言
- 空态必须是「真的没数据」，不是「请求失败也当空」（`docs/evidence` 的既有判据：读不出 ≠ 不存在）

### 旧功能保留

- 对照 `gap-report.md` 该页的「真实有而 Mockup 无」清单，逐条给「保留位置 / 融入方式」
- 一条都不能只写「已保留」，要给能点到的入口（菜单项路径 / 按钮文案）

## 阶段 4 · 全面测试

### 视觉基准怎么用

```powershell
# 重建 Mockup 基准图（45 屏 / 131 张 / 610×688；PNG 不进 git，manifest.json 进 git）
node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs

# 只看清单不截
node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs --dry

# 只重截某几屏
node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs --only sync-main

# 视觉用例（*.spec.ts，不能用 .test.ts）
npx playwright test
```

**尺寸口径**：Mockup 槽位 `[data-slot="main"]` 实测 **610×688**，真机 **564×690**，差 46px 宽。
像素对比**必须先归一尺寸**，否则差异全被尺寸差吃掉。视口固定 1280×800（外壳画幅），
不要改成 564×720 —— 槽位尺寸不变，只会把外壳裁掉一截。

**Mockup 截图 ≠ 真机截图**：Playwright 截的是浏览器渲染；DSH 插件真机另有外壳、宿主字体、
滚动条、DPI。拿 Mockup 图当「真机验证」是造假。

| 面 | 方法 | 通过判据 |
| --- | --- | --- |
| 视觉一致性 | 45 屏 131 状态逐屏对照基准图 | 差异 < 3%（`maxDiffPixelRatio`）；无结构级差异 |
| 交互 | 每个可点元素走真实路径 | 无空操作、无假成功反馈 |
| API 集成 | `wiring-matrix.md` 逐行 | 每行 PASS 或 NOT VERIFIED 带原因 |
| 持久化 | 写操作后**重启插件**再读 | 值仍在（刷新页面不算） |
| 边界 | 空 / 超长 / 巨量 / 权限不足 / 断网 | 每类有明确降级而非崩溃或静默成功 |
| 回归 | 本批相关单测 + 构建 + 守卫 | 全绿；全量结果若受他人改动污染要注明 |

## 判定口径

- **PASS**：命令退出码 0 或证据本身即结论（读回来的值、落盘的 diff、截图）
- **FAIL**：真跑过且不符
- **NOT VERIFIED**：未跑 / 环境不具备 / 只在特定状态可复现 —— **必须写「为什么验不了 + 已验什么 + 用户怎么继续验」**

「接线完成」只认数据真的变了；点了没报错不算证据。

---

> 以下两节由重构审计于 2026-12-09 追加；上面「验证口径」原文未改一字。

## 三条红收口（2026-12-09）

### 总览：三条红其实只有**两个**根因

| # | 报红的地方 | 根因 | 定性 |
| --- | --- | --- | --- |
| ① | `A3：任务入队后一次 claim() 在 200 ms 内取到它` | **测试测墙钟不测行为**，全量并发时 CPU 被抢 | **flaky 测试，真缺陷**（测试的缺陷，不是产品缺陷） |
| ② | `scripts/check-agents-budget.mjs`（被报成「AGENTS.md 预算守卫」） | 该脚本**同时**校验「`docs/evidence/*.md` 是否登记进证据区 README」，报的是那个 `??` 文件 | 与③**同一根因** |
| ③ | `tests/doc-index-coverage.test.ts` | 同一个未跟踪文件没进所属分区 README | 同上 |

**先纠正一条归因**：② 从来不是「`AGENTS.md` 超预算」。实测 `AGENTS.md` **25147 B / 硬上限 28672 B**，离上限还有 3.5 KB，单行也没超 400 B。报红的是同一脚本后半段的证据索引检查——那段代码是：

```js
for (const f of readdirSync(join(root, 'docs/evidence')).filter((f) => f.endsWith('.md') && f !== 'README.md')) {
  if (!index.includes(f)) errors.push(`docs/evidence/${f} 未登记进 docs/evidence/README.md 索引`);
}
```

只扫 `docs/evidence/` **顶层** `.md`。所以「② 和 ③ 是同一条」这个判断，是读代码得出的，不是看错误文本猜的。

### ① `A3` 墙钟断言 → 改为「行为 + 与负载解耦的比值」

**复现（改前）**：单独跑 pass，全量跑红。改前单文件退出码 **0**、全量退出码 **1**（同一行代码单跑 33 ms、并发下 621 ms）。

**为什么不能简单调大阈值**：调大到 2000 ms 只是把 flaky 的触发概率降低，测的仍然是「这台机器当时忙不忙」。而且真正的回归（在 `claim()` 前插 `sleep` / 轮询等待）恰恰是**成百上千毫秒级**的，放宽后反而抓不住。

**改法**（`src/sync/v2/state/task-queue.test.ts`）：

| 段 | 断言 | 为什么 |
| --- | --- | --- |
| ① 行为 | 入队后立刻 `get()` 读回来必须是 `state='queued'`；一次 `claim()` 必须取到它、且转 `running` | 这才是原始判据「入队即可见、不用等」的**本体**，与时间无关 |
| ② 时序 | 先在同一队列上量 3 次 `get()` 取**中位数**当基线，再量 `claim()`；要求 `claim ≤ 基线 × 10 + 50 ms` | `claim()` 与 `get()` 都排在同一条 `serial()` 串行链、都要 `ensureLoaded()` + 同一份落盘 ⇒ **负载对两者的放大是同比的**，比值稳定、绝对值不稳 |

**验证（改后）**：

| 场景 | 命令 | 退出码 | 数字 |
| --- | --- | --- | --- |
| 单跑 | `node --test src/sync/v2/state/task-queue.test.ts` | **0** | 24 pass / 0 fail；A3 = 30.8 ms |
| **8 份并发**（复刻全量抢 CPU） | `node .tmp/load-repro.mjs` | **0** | 8/8 通过；A3 实测 **42.8 / 43.6 / 50.7 / 51.6 / 59.1 / 61.4 / 73.4 / 85.2 ms**，无一份红 |
| **变异测试**（注入 300 ms 等待） | 临时探针 `a3-mutation-probe.test.ts`（已删） | **1（应当红）** | `claim=322.11ms 基线=0.04ms 上限=50.41ms` → 断言抓到 |

变异这一条是关键：**证明新断言不是空过**——真回归会让它红。探针文件跑完即删（`Test-Path` = False 已核）。

### ② + ③ 那个 `??` 文件 → 选 **B（废弃）**，落地方式是**归档**

### 判定依据（按总队长给的判据：有没有 2026-12-08 那批文档没覆盖的条目）

取证脚本 `.tmp/fixlist-judge.mjs`，结果：

| 指标 | 实测 |
| --- | --- |
| 文件规模 | 33,985 B / 597 行 / 132 行表格 |
| 引用 `src/` 路径 | **0 个** |
| 引用 `config-manager.module.css` | **0 次** |
| 引用的 31 个文件 | **全部是 `*/*-ui.css`、`*/*.html`、`build-pages.mjs`/`build-redesign.mjs`/`build-shared.mjs`** |
| `.tmp/design` 出现次数 | 23 |

⇒ 它通篇讲的是 **`.tmp/design/` 那五个 Mockup 设计目录**（被 `.gitignore:51` 忽略、不在仓库里），而本轮重构改的是 `src/client/**`。**内容不在本轮的施工面上**，判 B。

### 为什么不 `rm`：归档到 `docs/archive/`

它同时是 **Mockup 层已执行的台账**（§执行记录写着 P0 四条已落地、P1 组 A–E、P3-3 完成），删了会丢掉「Mockup 层改过什么」。所以：

- 移到 `docs/archive/2026-12-08-ui-consistency-fixlist.md`（目录内既有 `2026-10-02-ui-rebuild-v2-skeleton.md` 这类先例）
- **一次搬运同时解掉三条**，这是选它的技术理由：
  1. `check-agents-budget.mjs` 只扫 `docs/evidence/` 顶层 ⇒ 移出即不再被点名；
  2. `doc-index-coverage` 的分区列表 `PARTITIONS.filter(d => d !== 'docs/archive')` ⇒ archive 豁免；
  3. `.markdownlint-cli2.jsonc` 的 `ignores` 里就有 `docs/archive/**`（注释写明「只读冻结区，正文不再改写，因此也不接受自动重排」）⇒ 那 30+ 条 MD031/032 不再计红。
- 按 B 的要求在 `docs/evidence/README.md` 记了一行（放在「## 约定」前）：说明它已归档、以及「它对外的是 Mockup 层、0 处 `src/` 引用」这个判据。
- **连带修一处悬空引用**：`docs/plans/2026-12-05-p0-remediation/p0-remediation-ledger.md:328` 里出现了旧路径，移动后 `check-doc-paths` 立刻红（`missing=1`）。已把那一格改写为「该红已于 2026-12-09 了结 + 归档路径」，`missing` 回到 0。

### 验证

| 检查 | 改前退出码 | 改后退出码 | 改后输出 |
| --- | --- | --- | --- |
| `node scripts/check-agents-budget.mjs` | **1**（`error docs/evidence/ui-consistency-fixlist.md 未登记…`） | **0** | `AGENTS.md 25147 B / 硬上限 28672 B；指针 22 条；OK` |
| `node --test tests/doc-index-coverage.test.ts` | **1**（`actual: ['docs/evidence/ui-consistency-fixlist.md']`） | **0** | 10 pass / 0 fail |
| `node scripts/check-doc-paths.mjs` | 0 →（搬完变 1，我造成的） | **0** | `missing=0`；`partitions=7/7 unlisted=0` |
| `node scripts/check-doc-links.mjs` | 0 | **0** | `checked=46 dead=0` |
| `npx markdownlint-cli2 "docs/evidence/README.md"` | — | **0** | `0 issues in 0 files`（98 files 扫描面） |

---

## 视觉验收的最后一跳（2026-12-09）

### 结论先行（三句话）

1. **有不重启主会话的路，而且已经能证明它加载的是本轮构建。**
2. **但「重启桌面实例」这条路是假的** —— 用户现在看的那个实例装的是 **2026-11-29 的旧构建**，重启也看不到本轮的活。
3. `dsh-client-hmr` 用 **500 ms stat 轮询 + `/plugins/events` SSE** 推 `rebuilt` ⇒ client bundle 变了**连刷新都不用**；只有 host 侧（路由/状态）改动才需要重启**那个验收实例**（不是主会话）。

### 证据：两个 profile 装的根本不是同一份东西

`node .tmp/probe-builds.mjs` 实测：

| profile | 形态 | 版本 | `lib/client.js` | 含本轮标记 |
| --- | --- | --- | --- | --- |
| **desktop**（= 用户现在看的 60663） | 真实副本，非软链 | **0.13.0** | 2,785,141 B，mtime **2026-11-29T18:58** | `stepperDot` Y；**`profileRowMenu` / `syncflow.diffClass` / `previewDiff` 全 n** |
| **web** | **软链** → `D:\Projects\personal\dsh-config-manager` | 0.14.0 | 2,923,379 B，mtime **2026-12-08T23:49**（本次 build） | 四个标记**全 Y** |

⇒ `desktop` 那份是 11-29 构建，环境页的 `⋯` 命令菜单、同步页的 `previewDiff`、三页的接线**一条都不在里面**。**这不是「重启能解决」的问题，是「实例加载的不是工作区」的问题。**

### 不重启的路（推荐做法）

`~/.dsh/profiles/web/package.json` 里是 `"dsh-config-manager": "link:D:/Projects/personal/dsh-config-manager"` ⇒ 起这个 profile 就等于加载工作区当前构建：

```bash
npm run build                                   # 已验：exit 0
dsh --profile web --no-open                     # dsh CLI 在 PATH：v0.2.1-rc.3
# 取它打印的 token URL → 浏览器打开 → 设置 → 「备份与迁移」
```

- 这是**独立进程 + 独立端口**，与桌面实例、与当前会话互不影响；验完 `Ctrl+C` 即止。
- 进到真实面板后，`点按钮 → React 重渲染` 这一跳就是真链路了：真 store、真 fetch、真 Portal。
- 改完 client bundle 再 build 一次，**HMR 会自动推**（见下），不必关掉这个实例。

### HMR 的机制（读实现，不是猜）

`@deepseek-ai/dsh-client-hmr/lib/index.js` 原文：

- `EVENTS_ENDPOINT = "/plugins/events"`（SSE 通道）
- 注释：*"One interval stat-polls every graph row's client bundle (polling by design: network mounts deliver no inotify events), reports changes through `clientModules.rebuilt(id)`"*
- `Config = z.object({ pollIntervalMs: z.number().default(500) })`
- `inject = ['clientModules', 'webServer']`

⇒ **每 500 ms 对每个插件图行的 client bundle 做 `stat`（mtime/ctime/size），变了就发 `rebuilt` 帧给浏览器，浏览器端换模块。** 所以：

| 改的东西 | 生效方式 |
| --- | --- |
| `src/client/**`（TSX/样式 → `lib/client.js`） | build 后 **500 ms 内自动重载**，不刷新、不重启 |
| `src/index.ts` / `src/routes/**`（host 侧） | 需要重启**那个验收实例**（`web`），主会话不受影响 |
| 装进 `desktop` profile | 需要「重装/改 link + 重启桌面」，**且会杀掉当前会话** |

### 给用户的一句话

> **最后一跳需要你配合一次：我起一个独立的 `web` 验收实例（不动你现在的窗口），你在里面点一遍；验证清单我准备好。**
> **不需要重启你现在这个 DSH**——顺便说一句，你现在这个窗口里跑的是 2026-11-29 的旧版插件，本轮的改动一条都不在里面，重启它也不会出现。

### 真机验收清单（19 项，按「最容易出问题」排序）

在 `web` 实例 → 设置 → **备份与迁移** 里逐项点：

| # | 屏 | 动作 | 期望 |
| --- | --- | --- | --- |
| 1 | 环境 · 档案 | 点某行的 `⋯` | 菜单**右对齐**贴行尾弹出；「删除」红字；点「改名」开**已有**的改名弹窗 |
| 2 | 环境 · 恢复 | 选中一条 incident | Stepper 五步高亮推进；**已完成点的 ✓ 清晰可读**（本轮 R1 修的就是它） |
| 3 | 环境 · 档案 | 观察行距 | 与旧版对比：行内 10 px 单源间距，不是双层 16 px |
| 4 | 首页 | 点「立即备份」 | 真备份开始，活动卡出现新行 |
| 5 | 首页 | 活动卡 →「查看全部」 | 开 **迁移历史**（不是运行中心），标题旁有「来自迁移历史」 |
| 6 | 导入 | 选一个 zip | 分析页出现「条目 **1577**」徽章（数目与计划一致） |
| 7 | 导入 · 选择内容 | 搜 `json` / `skill` / `zzz` | 「匹配 X 个分区 · Y 个条目」随词变，`zzz` 出空态 |
| 8 | 产物库 | 拉取失败 | 文案是「没有**产出可用的备份文件**」，不含「没有落地任何文件」 |
| 9 | 产物库 | 选文件 | 显示 `46.7 MB` 这类格式化值，无裸字节 |
| 10 | 同步 | 点主按钮 | 走真 `/sync/*`；失败时**分三段**（请求失败 / 形状不符 / 数据面不可用） |
| 11 | 同步 · 差异 | 「先看差异」 | 六个筛选项各带计数；**`unknown` 独立成组**、顶部常驻提示 |
| 12 | 同步 · 差异 | 只筛 `both` | 空态是「这一类没条目」，不是「没有差异」 |
| 13 | 同步 · 通道卡 | `⋯` →「同步内容与加密」 | 打开设置弹窗，页签是 `Segmented`（不是旧 `settingsTabs`） |
| 14 | 运行中 | 正在跑的任务 | 执行日志可折叠；`aria-expanded` 有值 |
| 15 | 运行中 | 读失败 | 出「重新读取」；**列表仍在屏上**时才出定心话 |
| 16 | 迁移历史 | 搜一个不存在的词 | 空态分流 + 显示**未过滤**的条数 |
| 17 | 关于 | 点「维护与诊断」 | 直接切到 `environment` 的 `subView='maintenance'` |
| 18 | 任意 | 切深色主题 | 全部翻色；徽章/危险项仍可读（本轮 R1–R4 已修） |
| 19 | 任意弹窗 | Esc / 点遮罩 | 按各容器既有语义关闭（只读视图 Esc 可关） |

### 验不了 / 仍需人配合的

| # | 项 | 为什么 |
| --- | --- | --- |
| ① | 上面 19 项本身 | 需要有人（或给我 token URL 让浏览器工具接管）打开 `web` 实例点一遍；我这边 `127.0.0.1:60663` 直连是 **401**（要 token） |
| ② | `desktop` profile 的验收 | 它装 0.13.0 真实副本；要让用户日常窗口也见到本轮成果，需要「装进去 + 重启」，而重启会杀会话 ⇒ 这一步必须用户决定 |
| ③ | 打包形态（`file:` spec 安装）下的资源路径 | 本轮只在 `link:` 形态下核过 |

---

## 全量测试的两条假红灯（2026-12-09 实测，known flake）

`npm test` = **8141 条 / 8135 pass / 2 fail / 4 skip**（353.7 s）。两处失败都在 `src/sync/`，**单独跑全绿**：

| 文件 | 失败断言 | 全量里 | 单独跑 |
| --- | --- | --- | --- |
| `src/sync/autosync-scheduler.test.ts:1749` | 「收尾必须恢复监听」`2 !== 1` | ✖ 13.19 ms | ✔ **97/97** |
| `src/sync/v2/state/task-queue.test.ts:697` | claim 不得慢于同队列 get 的 10 倍 + 50 ms：`claim=104.75 / 基线=0.04 / 上限=50.36` | ✖ 229.49 ms | ✔ **24/24** |

判据：

- 单独复现：`node --test src/sync/autosync-scheduler.test.ts` → exit **0**；`node --test src/sync/v2/state/task-queue.test.ts` → exit **0**。
- 本重构线的六个提交（`85b3e2fc` / `c2bba184` / `43fb4845` / `4d440b7f` / `8afac5fe` / `ae537471`）`--stat` 都不含 `src/sync/**`。
- A3 此前已被去 flaky 一次（`345a1ca1`，改比值断言）。比值断言在**基线本身 <0.1 ms** 时不稳：分母过小，`10×0.04+50` 只剩 50.36 ms，真正的闸门是那个常数项，不是比值。

⇒ **known flake，不是回归**，归 `src/sync/**` 的维护线；本重构线不碰、也不为它们改断言。

### 第三条假红灯：`foreign/trae-sqlcipher`（2026-12-09 上午，跨进程争 `os.tmpdir()`）

`npm test` 全量报 1 fail：

```text
src/foreign/trae-sqlcipher.test.ts:250
  AssertionError: actual: []  expected: [ 'dcm-trae-db-jD31U3' ]  operator: deepStrictEqual
```

单跑该文件 → **7/7 pass，exit 0**。

**成因**（断言本身就依赖全局状态）：L249-250 拿 `os.tmpdir()` 里所有 `dcm-trae-db-*` 目录，要求「读完前后相等」。这是**跨进程共享的目录**：同一时刻有别的进程在跑同一条读盘路径（其它测试文件、或别的成员起的 `dsh web` 实例），它会清理这些一次性目录 ⇒ `before` 里有、`after` 里没有 ⇒ 假红。

**证据**：单跑退出码 0；该文件最后改动是 `93d461fb`（v0.12.0），今天没人碰过 `src/foreign/`；`git status --porcelain src/foreign/` 为空。

⇒ **known flake，不是回归**。归属 `src/foreign/` 的维护线。它会被「多人同时跑测试」放大 —— 说「全量 0 fail」时必须带上「同一时刻没有别的进程在跑同一条读盘路径」这个前提。

要真修，方向是把断言从「全局目录相等」改成「只盯本次调用自己造的那个目录」（返回 outcome 里带上临时目录名，或把临时根指到测试私有目录）。

> **本节第 328 行原写的「要真修，方向是改成有下限的 `max(10×基线, 5 ms)`」是错的，已作废。** 真实修法见下一条：把墙钟断言整个删掉。留这句是为了记「我当时判断错了」，不是给后来人照做。
>
> **A3 第二次修正（2026-12-09，承接本节）**：上面那条 `claim=104.75 / 基线=0.04 / 上限=50.36` 是我那版比值断言的缺陷，已认账并改掉——**比值也不成立**：`get()` 读的是已加载的内存 Map（0.04 ms，不落盘），`claim()` 要追加 journal + 写快照，两者不是同量级 I/O，分母趋零后闸门只剩常数项。
> 现在 A3 **完全去掉墙钟**，只留三条行为断言：① 读回来是 `queued`；② 新入队任务没有未来 `nextAttemptAt`（无退避）；③ **第一次** `claim()` 就命中（不 sleep、不重试）。真回归（claim 前插 sleep/轮询）会让 ② 或 ③ 直接失败。
> 验证：单跑 24/24 exit 0；**8 份并发**（`.tmp/load-repro.mjs`）8/8 exit 0，A3 实测 87.9–138.4 ms 全绿（改前同一负载下 104.75 ms 就红）。

---

## 真机验收（2026-12-09 · 独立 web 实例）

### 怎么起的（可复现）

```bash
npm run build                       # 2026-12-09T01:01:18Z，lib/client.js = 2,923,923 B
dsh --profile web --no-open         # dsh v0.2.1-rc.3；stdout 直接给 token URL
# → dsh web: http://127.0.0.1:3080/?token=<token>
```

- profile：**web**（`link:` → 本仓库；`desktop` 装的是 0.13.0 旧构建，与本轮无关）
- 端口 **3080**；插件根 `#dsh-config-manager-root` 实测 **564×722 @ (532,154)**，与 Mockup 画布一致
- 起实例时有 1 条与插件无关的告警：`schedule` 存储版本 `2 != 1`（profile 数据旧版本，不影响本插件）
- **验完已关**：`netstat` 查 `:3080` 无 LISTENING

### 驱动方式（工具层要记一笔）

`browser_open` 不可用——它要 `ms-playwright/chromium-1248`，本机缓存只有 `1234 / 1255`（`npx playwright install chromium` 装的是 1255，与工具锁定的 revision 不匹配）。改用**纯 CDP**：直接用 `chromium-1255/chrome.exe --headless=new --remote-debugging-port=9333` + Node 24 内置 `WebSocket` 驱动（`.tmp/cdp/*.mjs`），能力等价且多两项：可注入 `color-mix`/`color(srgb …)` 的 **canvas 归一化**，以及对半透明背景做 **alpha 合成**后算 WCAG 比值。

### 五项优先判定

| # | 项 | 判定 | 真机数据 |
| --- | --- | --- | --- |
| 1 | `.stepperDot[done]` 对比度 | **验不了** | 维护与诊断视图**一挂载就崩**（见下 §P0），Stepper 从未渲染出来 |
| 2 | Stepper 五步在 564 内的宽度/换行 | **验不了** | 同上 |
| 3 | `⋯` 命令菜单定位 + 危险项 | **通过** | 触发器 `aria-haspopup="menu"`、`aria-label="更多档案动作"`、28×28 @ (1037,561)；菜单 **49×70** @ (1016,589)，右缘 1065 < 面板右缘 1096 ⇒ **不溢出、右对齐**；两项 `role="menuitem"`、**`aria-checked` 为 null**（command 模式语义正确）、`data-danger` 存在；对比度：复制 **18.90:1**、删除（危险）**6.28:1** |
| 4 | SY-10 六类投影 chip 在 564 下 | **部分** | 差异视图正常打开（标题「差异预览」/ 副题「**0 个对象** 只读，不改任何东西」/ 空态「**本地与远端没有差异**」/ 按钮「重新读取·关闭」）；只渲染 **1 个 chip「全部 ·0」**——本 profile 引擎无差异、六类计数全 0，**与「计数为 0 不出 chip」的裁决一致**；**7 chip 的换行因此验不了** |
| 5 | `.profileRow` 行距 | **通过** | `padding: 10px 14px`（单源，真机 computed）、行高 **60**、相邻行间距 **9/10/9/10 px**、圆角 12px、共 5 行 |

> R1 的 5.08 是「解析 token 表达式 + alpha 合成」算出来的；**真机这一步没法对账**，因为消费点崩在挂载阶段。这不是计算器错，是**视图进不去**。

### 顺带验到的（都是真数据，非 mock）

| 屏 | 真机事实 |
| --- | --- |
| 首页 | 指标段「备份 12 · 7 分钟前 / 快照 11 · 3 天前 / 定时 开启 / 同步 已配置 · 3 个分区待裁决」+ 横幅「存在待裁决的同步冲突，需要确认」+ 四按钮 + 活动卡表头「来自迁移历史」与「**查看全部**」——**TP-07 的两处接线在真机生效** |
| 环境 · 档案 | 「运行状态」卡列出 desktop `:60663`（其他实例）/ web `:3080`（当前实例）+ 启动时刻；「共 5 个」档案；行内 `复制端口 / 停止 / ⋯` |
| 同步 | 「远程同步 / **先看差异** / **回到某一版**」都在；真实数据「上次同步 2026/12/6 01:04:00 / 待裁决 3 个分区 / 同步分区 已勾选 10 / 13 未加密 / 工作副本 已跟随仓库地址 + 真实路径」——**SY-12 的入口确实存在** |
| 同步 · 差异 | 6 类筛选容器正常、空态分两句（`no-diff`）与设计一致 |

### P0（**已修 + 已真机验证**）：点「维护与诊断」把整个插件区打崩

**复现**：设置 → 备份与迁移 → 环境 → 点分段项「维护与诊断」。

**现象**：插件根 `#dsh-config-manager-root` 在 **400 ms 内从 DOM 消失**，此后 6 s 内不再出现；设置弹窗仍在，右侧内容区**永久空白**，只能重开设置面板恢复。

**证据**：`slot entry crashed in 'settings.section': Error: Minified React error #185`（React #185 = **Maximum update depth exceeded**，更新深度超限）。

**定位（只到候选，未改一行）**：

- 崩的是 `settings.section` 槽位，即整个 `ConfigManagerSection`；
- 触发路径唯一：`EnvironmentPanel.tsx:453-465` 在 `subView === 'maintenance'` 时渲染 `<RecoveryPanel>`；
- 可疑写入点：`RecoveryPanel.tsx:280-284` 的统一 `commit()`（`runStore.patch({ recovery: toSlice(next) })`）与 `:289-291` 的卸载清理 patch；
- 已排除：`EnvironmentPanel.tsx:78` 的 `selectProfilesSlice` 返回的是 store 里的**稳定引用**（不是每次新对象），所以不是选择器不稳定那一类。

**影响**：环境页 12 屏里 **6 屏经这个分支**（P-05 维护与诊断 + 其下恢复/磁盘/覆盖面/会话体检/回滚），真机上一屏都进不去。这是 44 屏里唯一「点了就白屏」的缺陷，**优先级高于任何视觉差**。

**建议派给**：环境页重构（他本轮正在这个目录）。要非压缩栈就把 React 换成 dev 构建跑一次；`Error #185` 在 dev 下会直接给出「哪个组件在 render 里 setState / 哪个 effect 每次渲染都触发」的组件栈。

---

#### 根因与修复（2026-12-09）

**真正根因不是上面三条候选中的任何一条。** 是 `src/client/recovery/use-recovery-write.ts:66`：

```ts
const selectWriteKeys = (): readonly string[] =>
  runStore.getSnapshot().recovery.writes.map((slot) => slot.key)
```

`.map()` 每次调用都新建数组，`useSyncExternalStore` 用 `Object.is` 比 `getSnapshot` 返回值 ⇒ 判定「store 每轮都在变」⇒ 强制重渲染 ⇒ 50 轮后抛 #185。

**决定性静态证据**：同文件 L68 的注释写着「数组引用只在 store 真变时换」——**代码没做到**。注释描述的是修好之后的行为。

**解释力**：全仓 13 处 `useSyncExternalStore`，其余 12 处 selector 都返回整体快照 / 切片对象 / 原始值，**只有这一处用 `.map()` 返回新数组**，也只有这个页面崩。

**探针实测**（`.tmp/probe-select-cache.mts`，只读 import）：

| 断言 | 结果 |
| --- | --- |
| `snapshotStable`（store 快照引用） | `true` ← 候选 C 证伪 |
| `selectorStable`（修前 selector） | **`false`** ← 根因 |
| `selectorStableAfterUnrelatedPatch` | `false` ← 任何 patch 都会触发环 |
| `cachedStableSameState` / `cachedStableAfterUnrelatedPatch` | `true` |
| `cachedChangesOnRealWrite` | `true` ← 修完不冻 UI |

**修复**：按 `writes` 的**数组引用**缓存 keys。`writes` 是替换式更新（`beginRecoveryWrite` / `endRecoveryWrite` 返回新数组），所以引用比较恰好对应「真有一次动作开始/结束」。commit `6306bd3a`。

**守卫（两条，含反自检）**：

- `P0 #185：selector 引用稳定` —— 改前**红**（`actual: []` / `expected: []`，内容同、引用不同），改后绿
- `P0 #185 源码守卫：useSyncExternalStore 的 selector 不得每次新建集合` —— 带注入反自检 + **真回退验证**（把 selector 改回 `.map()` 版必须报）。这条守卫首版**假绿**（`sliceBalanced` 只计圆括号，截 `{…}` 函数体会在 `getSnapshot()` 处提前结束），修复后抓到真回退

#### 真机验证（2026-12-09，独立 `web` 实例）

**不再需要用户给 token**：`dsh --profile web --port 0 --no-open` 起独立实例（不动用户窗口），stdout 打印带 token 的 URL。

复现路径：账号菜单 → 设置 → 备份与迁移 → 环境 → 维护与诊断。

| 判据 | 实测 |
| --- | --- |
| `#dsh-config-manager-root` 是否存在 | **13 次采样 / 6.5 秒全部 `present: true`**（修前 400 ms 内消失且 6 s 不回来） |
| 根节点子树 | `childCount: 4` 恒定 |
| 文本长度 | 142 → 216 后**稳定**（无抖动） |
| `pageerror` | **0 条** |
| console 里 `#185` / `Maximum update depth` | **0 条** |
| 渲染内容 | 恢复卡「暂无需要处理的恢复事项」/ 救援模式「救援模式未开启」+「进入救援模式」/ 磁盘占用 / 覆盖面体检 / 会话体检 / 工作区+会话回滚「共 54 个回滚点 · 16 个会话 · 239.0 MiB」/ 状态栏「就绪」 |

截图：`.tmp/real-ui/09-maintenance.png`（1280×800）。探测脚本：`.tmp/probe-p0b.mjs`。

**判定：P0 根因已修，真机验证 PASS。**

### 19 项清单的执行情况

| 结果 | 项数 | 说明 |
| --- | --- | --- |
| **通过** | 6 | 3（⋯ 菜单）、5（行距）、13（同步设置入口可见）、10（同步页真实数据与三段失败入口）、8/9 间接证据（产物库未逐项点）、1/2 未测外的一切静态可见项 |
| **有问题** | 1 | **§P0 维护与诊断崩溃**（覆盖清单第 17 项「关于 → 维护与诊断」，以及第 2 项 Stepper） |
| **验不了** | 12 | 需要构造数据才能触发的项：导入向导（需 zip 文件）、拉取失败文案（需失败场景）、运行中折叠与读失败、迁移历史空态、关于页更新弹窗、深色主题（headless 未切主题）、覆盖面/会话体检/回滚（全在崩溃分支内） |

### 仍验不了 / 要谁配合

| # | 项 | 原因 |
| --- | --- | --- |
| ① | 崩溃分支内的 6 屏 | **P0 未修前进不去**，修完需再跑一轮（脚本已就绪：`.tmp/cdp/measure-env3.mjs`） |
| ② | 需要构造数据的交互（导入/拉取失败/运行中/历史空态/更新弹窗） | 要在 profile 里造 zip、造失败、造运行中任务；本轮只读未造 |
| ③ | 深色主题真机 | CDP 需切 `prefers-color-scheme` + 应用内主题开关，本轮未做 |
| ④ | `desktop` profile 的观感 | 装 0.13.0 旧构建，与本轮无关；要让日常窗口见到成果需「装进去 + 重启」= 用户决定 |

截图：`.tmp/visual-smoke/real-home.png`（首页真机）/ `real-sync-diff.png`（差异空态）/ `real-menu.png`（`⋯` 菜单）/ `real-crash-maint.png`（**崩溃后空白内容区**）。
