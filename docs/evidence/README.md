# docs/evidence/ — AGENTS.md 的经验 / 证据库

> **规则在 `AGENTS.md`；这里只放「为什么」**：真机事故经过、量化数据、复现步骤、复核脚本、历史沿革。
> 条目骨架来自 `AGENTS.md` 下移时的原文，之后按需在规则之外**补真机成因、量化数据与复现锚点**（因此个别小节篇幅远大于对应规则）。
> 更早一次下移的存档（含 2026-09/10 事故叙事）已冻结在 `docs/archive/2026-10-known-pitfalls.md`；与本文冲突时**以本文与代码为准**。
> 非规则参考材料（概览 / 目录结构 / 常用命令 / 本机环境注意 / UI 自查清单）在 `docs/overview.md`。

| 域文件 | 收录内容 | 对应 `AGENTS.md` 小节（`## Rules` 下） |
| --- | --- | --- |
| `git-and-release.md` | git 同步 origin / 删文件前 git status / 禁用 checkout -- 回滚 / LF↔CRLF / pnpm 发布年龄 / CI 平台矩阵与 tests 类型检查 / 构建与测试的 TEMP 口径（有损 slug 反解） | 通用（任何改动） |
| `profiles-and-instances.md` | profile 语义 / desktop 独占 / 复制档案 relink 与中断残留 / 隔离实例挂载 bundles / cordis.patch.yml !!js / pnpm 同树布局 | Profile / 插件数据 / 打包 |
| `foreign-import.md` | 外部来源迁移：三处「文档说支持、代码没有」/ 插件≠目录拷贝的三条证据 / 会话字节幂等 / 「写了没接线」/ 静默截断修复 / 真值表护栏缺失 / 本机 Claude Code 实测形态 | 会话 / 导入导出 / 外部来源 |
| `sessions-import-export.md` | 会话日志字节改写 / 可见性来源 / 子代理父子 / 排序时间 / 前缀映射 / recursive-walk / 归档缓存与预览同口径 / 格式版本体检落点 | 会话 / 导入导出 / 外部来源、架构与路由 |
| `sessions-repair-diagnostics.md` | v0 打包行 / 检测口径 G-24 / 复核门与 catalog / 外部来源合成行 / 面板侧写路径 / 两侧诚实 / codec 锚点链 / 格式版本「按目标机写」 | 会话 / 导入导出 / 外部来源 |
| `security-and-credentials.md` | 凭据计划项「值的有无」/ 加密载荷 / 批量按钮 / 磁盘清理候选集 / DCA1 形态判定 / SAFE MODE / 值形状 G-36 / Secret 默认不导出 / sessionStorage 白名单 | 安全不变量、备份 / 恢复 / 回滚点 |
| `sync-channel.md` | 同步分区逐分区放行 / 会话管理五条语义 / 只读端点无界挂起与首页骨架（2026-10 真机） | 同步（`src/sync/`）；对外契约见 `docs/contracts/sync-channel-v1.md` |
| `recovery-console.md` | CLI 与救急台同门 / 灾备下线 / 救援模式与 reconcileBundles / 离线救急台 token 边界 / 用户消息接管与换代适配 / 环境锁残留四层回收与「只认可证」 | 备份 / 恢复 / 回滚点、UI |
| `packaging-and-bundle.md` | bundle 是 cjs / 自包含护栏 / issue #57–#60 四条的真机成因 / MemFs | Profile / 插件数据 / 打包、架构与路由 |
| `plugin-data-migration.md` | 第三方插件数据目录的位置取证与收录口径 / 区域相对排除 / 声明缓存按 home 键 / 目录形态判定 / 离线 CLI 为何不收集 | Profile / 插件数据 / 打包 |
| `plugin-data-sync.md` | `pluginData` 进离线备份（`c93ba609`）的判据：扫描器端口化（GUI/CLI 同一份）/ 归档名带 root 段 / 三条跳过边界与告警键 / GUI 与 CLI 收录面差异 / CLI 参数与校验时机；**同步侧四条语义全是规划中**，含「为何现在不能写成已支持」的三条可证事实 | Profile / 插件数据 / 打包、同步（`src/sync/`） |
| `dsh-go-native-plugin.md` | dsh-Go 原生插件：设置行恒跳网页版的三层证据 / 视图无密码类型 / files 边界 / 导出到手机的落点 / placement 与 pending 预算 / 4 面板信息架构取舍 / 协议缺口 G-1..G-6 | 架构与路由、UI |
| `ui-design-system.md` | **原生设计资源取证方法**（asar 最小解析器 / 411 个 `--dsw-*` 定义集与引用集做差）/ 坑：`--dsw-alias-state-info-primary` 不存在导致 `--cm-info` 静默失效 / 刻意保留的偏离（12.5px 正文等）/ 无真机时的视觉核验方法 / 与 DSH 原生组件对齐推导与对比度核验 / `.stitch-refactor` 照稿重构新增类台账 | UI（样式权威仍是 `DESIGN.md`） |
| `coverage-audit.md` | 体检四桶口径与 `partial`/`unscanned` / 链接与 junction 不跟随的实测成因 / 四道预算常量与命中后的可见行为 / `extras` 与 `pluginData` 收录面差异 / `meta/extras/` 载体为何不能落 `extras/` / `--deep` 侧车的判读力（无摘要只能判不了）/ 60 s 缓存与失效点 | 会话 / 导入导出 / 外部来源、Profile / 插件数据 / 打包 |
| `sync-v2-audit-engine.md` | Sync 2.0 引擎只读审计：14 条风险（R-01..R-14）按触发条件与证据分级，含「远端被清空无拦截」「manifest 损坏致快照静默消失」「基线语义 ≠ 共同祖先」等 | 同步（`src/sync/`） |
| `sync-v2-sources-review.md` | `src/sync/v2/engine/sources.ts` 只读审查：五个端口数据源逐个对照 §6.2/§6.5 与 R-04/R-08，10 条发现（2 条高危：版本恢复非条件写、撤销无法重建被删对象且归因错成 missing）+ 1 条正向纪律 | 同步（`src/sync/`）、备份 / 恢复 / 回滚点 |
| `sync-v2-audit-ui.md` | Sync 2.0 界面只读审计：十项能力判定（无 4 / 半 4 / 有 2）、25 个 sync 端点实际只覆盖 3 项能力、可复用清单三档、`DESIGN.md` 可判死违规写法、20 项验收的 UI 判据与 NOT VERIFIED 项 | UI（样式权威仍是 `DESIGN.md`）、同步（`src/client/sync/`） |
| `sync-v2-dataplane-audit.md` | Sync 2.0 数据面错误传播与超时边界只读审计：12 条非信封出口（A1–A6）、423 七跳与三处丢码、`withTimeout` 7 处覆盖 / 6 项未覆盖、引擎压平 E1–E12、客户端压平 C1–C5、给锁口径的失败形状表 F1–F11（参考件）；结论只对工作区快照成立（非 HEAD `08e00938`） | 同步（`src/sync/v2/`）、架构与路由 |
| `sync-workdir-diagnostics.md` | 工作副本「读不出」诊断并进唯一实现 `workdirDetail`（SYNC-DIAG-01）：扩前 facts/unreadable 两支 → 扩后八类 stage（pending/failed/missing/incomplete/partial-path/partial-origin/mismatch/ok）、missing 只列事实字段、出口只用既有键（字面量联合由 typecheck 兜）、展示副本过 `redact` 而 facts 原文不动；含仍缺的三类（无宿主错误码来源 / incomplete 无独立句子 / severity 未加）与 NOT VERIFIED | UI（`src/ui/sync-settings-view.ts`、`src/client/sync/WorkDirCard.tsx`）、同步（工作副本自检） |
| `home-ui-wiring.md` | 首页接线台账（2026-12-07）：三区块 + 1 弹窗的结构、11 个可点项「控件 → handler → 落点 → 端点」四方对照、状态变化表、5 个只读请求的分桶与骨架纪律；缺口 11 条（A 类 5 个附注文案键永不可达、B 类 2 处冗余/死字段、C 类 4 处注释与 `DESIGN.md` 漂移）；设计台共享 CSS 跨目录三轮实测与「生成式复用」解法 | UI（`src/client/home/`）、架构与路由 |
| `sync-ui-wiring.md` | 同步页接线台账（2026-12-04）：51 个可点项「控件 → handler → 路由」三方对照，45 已接 / 6 未接；四条 `/sync/v2/*` 端点客户端零方法（`routes.ts:166` 注释为硬证据）、两条死客户端方法（`pull` / `applyMerge`）、`download`/`deleteSnapshot` 只在产物库有调用方、v2 任务三动作半接（缺 executor） | UI、同步（`src/client/sync/`） |
| `environment-ui-wiring.md` | 环境页接线台账（2026-12-08）：层级全树（档案列表 5 弹窗 / 维护与诊断 11 块 / 诊断四卡与其弹窗、子组件 / 5+6 个确认框）、跨页入口 9 条与命令 dispatch 守卫、控件 → handler → 端点三方对照、状态变化与写槽互斥；能力到不了 39 条（A 外壳 2：溢出后红点消失、注释与实现相反；P 档案 10：当前档案永远删不掉、`copyFailed`/`deleteFailed` 文案不可达、会话格式基准整列沉默；I 事故 14：`rescue.open` 定位不到卡、`confirm` 端点零调用、跨 key 并发写、`restartHint` 死分支；D 诊断 13：`legacyRows` 算而不画、对账模式整套死码、`nextSteps` 被硬编码表替换） | UI（`src/client/environment/`、`src/client/recovery/`）、架构与路由 |
| `library-ui-wiring.md` | 产物库接线台账（2026-12-07）：页面层级全树（行展开 / 7 个弹窗 / 4 条 Task 流程 / 命令与跨页入口）、四源各自加载与 stale-while-revalidate、四类行动作矩阵「控件 → handler → 端点」三方对照、状态变化与条件分支；缺口 9 条（A：排序无入口、置顶三重断链、`unreadable` 徽章永不产出、死文案键；B：远端「查看与对比」有落地副作用、空态文案说成「备份文件」；D：拉取文案、排序、置顶残留、空态四处待定） | UI（`src/client/library/`）、架构与路由 |
| `activity-ui-wiring.md` | 活动记录接线台账（2026-12-08）：`task.kind='runs'` → `RunsCenter` 的区块树与卡片六行、3 条入口、5 个可点项三元对照（cancel / decision / execute-skip + 跨域 lock recover）、两条通道的序号守卫与决策框自动弹/忽略记忆、四态与锁卡三态；能力到不了 7 条（A1 `RunKind` 8 类只为 `import` 开终止/跳过、A2 `cancelUnsupported` 死文案、A4 无刷新按钮、A5 零历史链接）+ 注释把「含刚结束」写成「进行中」 | UI（`src/client/common/RunsCenter.tsx`）、架构与路由 |
| `history-ui-wiring.md` | 迁移历史接线台账（2026-12-08）：5 区块层级、2 条入口、10 个可点项三元对照、「两条独立请求且 retention 失败静默吞」、首屏骨架刻意复刻真实几何的由来；能力到不了 8 条（A1 导出 JSON 返回值被丢弃=点了没产出、A2 面板读全量而首页同端点传 `limit:100`、A3 `total/scanned/limit` 零渲染、A4 `from/to/sections` 无控件、A5 `filterToQuery` 零生产调用、A6 导出参数漏 recent/query、A7 `defaultMaxEntries` 无控件）+ `pending` 被折进 skipped 统计 | UI（`src/client/history/`）、架构与路由 |
| `about-ui-wiring.md` | 关于页接线台账（2026-12-08）：5 卡 + 2 弹窗层级、2 条入口、17 个可点项三元对照、更新检查四态与「自动弹三个前提」、GitHub Releases 失败五档；能力到不了 7 条（A1 `ReleaseNotesDialog` 双实例、A2「已更新待重启」关面板即丢导致重复弹、A3/A4 CLI 命令无复制、A5 访问范围卡纯文案、A6 无检查时间）+ 壳层与关于页实例 `onClose` 语义相反 | UI（`src/client/about/`）、架构与路由 |
| `ui-consistency-audit.md` | Mockup 44 屏 + 1 外壳 UI 一致性审计（2026-12-08）：5 个设计空间清单与共享层副本校验（5 份 `sync-ui.css` 仅注释差 ⇒ 基准唯一）/ 基准签名（字号 7 档、控件高度声明 3 档·实测 7 值、圆角 3 档 + 5 处字面量、`--sy-*` 11 色）/ 4 份私有层变量与硬编码分布（home 56 处 font-size、library 33 处）/ `DESIGN.md` 控件高度三档与 26·30·34·40·44 六个值的**口径冲突取证**（`:212` IconButton 26px 与 `:310` 28×28 自相矛盾）+ `.libraryFilter` 24 与 `.librarySort` 30 同排混高 | UI（样式权威仍是 `DESIGN.md`） |
| `three-pages-cross-flow.md` | 三页交叉一致性台账（2026-12-08，用户第 5 步独立验收项）：外壳层 8 条一致项（TaskShell/escToClose/resetKey/焦点/redact/danger 纪律）+ 视觉不一致 5 条（正文根容器、顶行形态、三种加载态、两套错误态、三种卡片变体）+ 交互不一致 4 条（刷新手段、读失败出路、「读不到」三策略、弹窗 Esc 语义）+ 命名冲突 3 组（活动 / 活动记录 / 最近活动 指向两套数据源）+ 跨页断链 3 条（X1 首页最近活动→完整历史、X3 访问范围→维护与诊断）+ 12 条 Mockup 一致性判据 | UI（三页同时）、架构与路由 |

> **已归档（2026-12-09）**：`ui-consistency-fixlist.md`（2026-12-08 生成的 597 行 / 132 行表格修复清单）已移到 [`docs/archive/2026-12-08-ui-consistency-fixlist.md`](../archive/2026-12-08-ui-consistency-fixlist.md)。
> 它面对的是 `.tmp/design/` 那五个 Mockup 设计目录（全篇 **0 处 `src/` 引用、0 处 `config-manager.module.css`**，31 个文件引用全是 `*/*-ui.css` 与 `build-*.mjs`），而真实重构改的是 `src/client/**`；其判定与证据部分仍由本区 [`ui-consistency-audit.md`](./ui-consistency-audit.md) 承载，落地口径由 `docs/plans/2026-12-08-ui-rebuild/` 那八份文档承载。
> 归档而非删除：它是 Mockup 层已执行的台账（P0 四条、P1 组 A–E、P3-3 均有执行记录），将来回头看 Mockup 层仍有参照价值；`docs/archive/**` 是只读冻结区，不进 markdownlint 与索引检查。

## 约定

1. **只写证据**：事故经过、量化数字、复现与复核脚本、历史沿革；规则（必须/绝不 + 判据）写回 `AGENTS.md` 对应小节并在那里留指针。反向也成立：从 `AGENTS.md` 下移的非规则材料，概览类进 `docs/overview.md`，证据类进本区。
2. **新增一条坑的顺序**：本区写透 → `AGENTS.md` 补一行规则 + 指针；不要把证据写回 `AGENTS.md`（守卫 `node scripts/check-agents-budget.mjs` 会拦）。
3. 文件名 kebab-case，一个域一个文件；跨域内容放最相关的一处，别复制两份。
4. 域文件按主题命名而不是按日期；带日期的事故记录写在小节标题里（如 2026-10-07 真机事故）。
