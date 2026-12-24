# 已知硬限制

这里记的是**当前架构下做不到**或**做了会出事故**的事，不是待办。写进来看的目的是：下一个 agent 不要在同一个方向重试三遍。

- 最后核对：2026-11-24

## 1. 凭据值无法回滚

DSH 不回读已写入的凭据明文，插件也无法凭 ref 反查值。因此「导入/导出后把凭据恢复成原样」在值层面不可实现；
能做的只有：值有无的判定、引用槽位的一致性、以及失败时如实报告。任何「备份里的凭据能还原成历史版本」的说法都是错的。

## 2. 插件安装/卸载需要重启才生效
>
> **类型：平台行为判断（仓内不可证）**。可用 `dsh-plugin-*` 观察，但本仓库没有测试覆盖宿主加载行为。

运行中的宿主不会热加载插件目录变化。因此导入报告里的「已安装」是**磁盘事实**，不是「当前进程已生效」；
界面必须说明「重启后生效」，自动化流程不得假装已经生效。

## 3. MCP 没有管理 API

只能靠组合 patch 行导入（见 `docs/evidence/` 对应域）。因此 MCP 分区的导入是「合并一段 YAML」，不是「调用宿主 API 注册服务器」；
冲突只能按行合并 + 显式提示，不能靠宿主兜底。

## 4. 浏览器侧界面状态（localStorage）不随迁移搬走
>
> **类型：设计约束（有意为之，非缺陷）**。

界面状态的三个载体，迁移行为**不一样**，不要混为一谈：

| 载体 | 内容 | 跨机器迁移？ |
|---|---|---|
| 磁盘 `ui-prefs.json` | 上次选择的同步通道等（`src/sync/ui-prefs.ts`，路由 `src/routes/sync.ts` 的 `/sync/ui-prefs`） | **会**：随 `self` 分区进备份/同步 |
| `sessionStorage` | 会话级草稿（导出/导入流程、表单值） | **不会**：由 `run-store.ts` 的 `toPersistedState()` **显式白名单**放行，默认拒绝；刷新可恢复、换机器不带走 |
| `localStorage` | 面板选择等纯浏览器侧 UI 状态 | **不会**：用户换机后看到默认页，而不是远端那台最后停留的页 |

只有最后一行是这条限制的内容，**有意的**：把浏览器侧 UI 状态塞进备份会让「恢复」意外改变界面。
**不是「已解禁」**：解禁要新增载体收集面 + 导入映射 + 迁移用例，并接受恢复时界面被改动。

## 5. 运行中的 DSH 不会重读会话日志
>
> **类型：平台行为判断（仓内不可证）**。2026-10-22 真机观察；本仓库能证明的只是「我们因此选了 fork + 归档」，证不了宿主行为本身。

宿主把活动会话缓存在内存里；离开再回来、整页刷新都不重读磁盘，平台也没有 drop/reload API。
⇒ **就地截断会话日志不可能对当前会话生效**。回退只能 fork + 归档（推理见 `docs/architecture/recovery.md`）。

## 6. gist 端点不接受任何条件请求头
>
> **类型：外部服务行为 + 平台判断（仓内不可证）**；实证是 2026-08-11 的 issue #110 复现（见 `docs/evidence/sync-channel.md`），不是本仓库测试。

任何 `If-Match`/`If-None-Match`/`If-Modified-Since`/`If-Unmodified-Since` 都会被回 400。
⇒ gist 通道无法做条件写，只能「写后复核 + 有界重做（≤3 轮，冲突抛 index-conflict）」缓解。
**残余窗口关不上**：别人恰好在你「重读索引」和「PATCH」之间写入的条目仍会被整体覆盖（被覆盖的只是索引条目，载荷文件不丢，可从历史入口找回）。

## 7. DSH 的 cookie 认证不覆盖本插件的 exact 路由
>
> **类型**：前半句（DSH 的 cookie 策略）是**平台行为判断**，属宿主代码、仓内不可证；后半句（exact 表先命中）由 `tests/route/route-parity.test.ts` 钉住。

DSH 把 cookie 拒绝挂在 `kind:'prefix', path:'/api'` 的 RPC 承载路由上，而派发是 exact 表先命中。
⇒ 本插件每条 exact 路由的**唯一认证边界是 kit 的访问面围栏**（完整清单的唯一事实源是 `tests/route/route-parity.test.ts` 的 `ROUTE_SNAPSHOT`）：回环请求直接放行，回环之外委托宿主 `connection.admit`（DSH 0.3.0+，优先：Host/bind 地址 + Origin 同源 + 凭据校验，返回 `{peer}` 放行或 `{rejection:401|403|503}`；旧宿主回退 `connection.requestRejection`；委托拿不到时退回严格回环）。401/403 是访问方式拒绝码；503 映射 `host-trust-unavailable` 是宿主校验服务暂不可用（可重试，不属于访问方式错误）。插件自身不做会话校验 ⇒ 经代理/隧道暴露时必须另加认证，不能指望宿主。

## 8. 分区载荷版本只能「硬失败」，没有降级读取

读写器遇到不认识的载荷版本必须报错，而不是尽力解析：半解析的备份比拒绝更危险。
⇒ 兼容性策略是「新读旧可以，旧读新必须拒绝并提示升级插件」。

## 9. 加密容器必须先解锁才能进任何解析路径

ZIP 解析器面对加密容器只会给底层错误。所有接受归档的入口都必须先 `readContainerKind()` 判形态；
新增入口漏了这道闸门时，用户会看到「备份损坏」，而不是「请输入密码」。

## 10. 桌面端 `desktop` 档案是保留档案

启动/删除/改名一律以 `managedProfile` 拒绝；版本只能取 `profileContext.installAnchor`，不能按磁盘依赖树猜。

## 11. 插件自身是 bundle 包，隔离实例必须按 bundle 挂载

隔离实例里要生效，必须进 `dsh.profile.bundles`；直接拷 `node_modules` 不等于「已安装」。

## 12. 目标侧 realpath 围栏判不了硬链接

恢复前的目标侧防护用 `realpath` + 中间段解析挡 symlink/junction 写穿（`src/core/restore.ts` 的 `assertPlanTargetsSafe`）。
⇒ **同卷硬链接到 home 之外的路径拦不住**（硬链接没有可解析的跳转层）；UNC 路径、8.3 短名、大小写不敏感的卷也**未实测**，不能声称已覆盖。

## 13. 恢复崩溃后不能「无条件接着做」

续跑只在能逐项证明时成立：目标文件被用户改过、含插件卸载、或 journal 由别的入口创建，一律退回 423 `transaction-recovery-required` 等人工 reconcile（判定器 `judgeRestoreResume`，`src/core/restore-resume.ts:106`）。
⇒ 这里只记这条限制；判定条件、三个入口的 operationType 分工与续跑机制见 `docs/architecture/backup-restore.md` §3.3，不在此重复。

## 14. 插件卸载是不可自证的外部副作用

`pluginRemove` 记 `external=true` 且不带指纹（`dsh plugin remove` 可能只改 package.json、未 prune node_modules）。
⇒ 恢复里只要出现插件卸载，崩溃后 reconcile 一律给 needs-attention，**不会**判 recovered —— 这是刻意的保守，不是缺陷。

## 15. 审计侧的两个「看似能做其实不能」

- **不能从文件名推断模块职责**：本仓库有多个「名字像 X、实现是 Y」的历史文件（例如 `core/rollback.ts` 是导入补偿引擎，不是回滚点引擎）。
- **不能把设计文档当实现**：`docs/archive/` 是上游设计存档，可能早于实现；判断行为一律读代码 + 跑测试。

## 16. git 通道的瘦身只对「新建工作副本」生效

partial clone（`--filter=blob:none`）+ sparse-checkout 只在**首次 clone** 时应用。已有的全量工作副本不会被静默改造（`isPartialClone()` 只读判定，不写配置、不重写对象库）——
它们只受益于「远端没变就零 fetch」与 `--no-tags`。要让存量副本真的变小，只能走「重建工作副本」这条显式路径（会重新 clone，本地未推送的提交会先被 adopt 或拒绝）。
⇒ **老 git（partial clone < 2.19、cone sparse-checkout < 2.25）自动回落全量 clone**：功能不受影响，但「只拉同步内容」这条优化在那种环境里不存在。判定依据是 git 的 `unknown option` 类报错，不是版本号探测。

## 17. 同步作用域按档案分开，但不等于分权限

- **只分「同步到哪、用谁的凭据」**：非默认档案的同步配置与凭据槽位各自独立（默认档案沿用历史位置），但插件数据根本身仍是全机一份 —— 全局写锁、SAFE MODE 落盘态、崩溃可续跑事务日志都长在那棵树上，因此 `config.dataDir` **不能**当作档案隔离手段（那样会拆锁、拆 SAFE MODE、拆事务日志）。
- **两个档案指向同一个仓库时会互相覆盖**：作用域只保证「A 档案的配置不会改到 B 档案的配置」，不保证两个档案推同一仓库时内容不打架 —— 那是用户的配置选择，冲突照常按同步冲突处理。
- **定时备份与备份库仍是全机的**：`sync/backup-schedule.json`（排期 / 保留策略）与 `exports/`、`snapshots/` 不随档案分开；快照只是**标注**来源档案（可筛选），不是按档案分库，删除与回退也不受档案限制。
- **新档案的首次启动会继承一次老设置**：非默认档案第一次启动时会把历史根里的同步目标 / 选择 / 自动同步开关 / UI 偏好复制一份过来（凭据值只在进程内搬一次），此后两边独立。这是升级兼容，不是持续镜像 —— 之后在任一档案里改配置都不会影响另一边。

## 18. 早期版本写坏的字符串字段只能手工改回（写侧已修，历史数据不自动修）
>
> **类型：有意为之（issue #135 的取舍）**。写侧从 0.9.0 起给每个字符串值加引号，但**已写坏的字段仍留在盘上**；插件不会替用户猜「这个 null 原本是不是空字符串」。

- **什么时候会遇到**：v0.1.57 – v0.8.2 期间，插件改写过 profile 的补丁层（导入/合并/同步/救援写回都算）之后，某些插件配置在重启后消失或报校验错误。
- **怎么判断是这件事**：在那个 YAML 里看到本该是字符串的位置变成裸 `null`、`true`/`false`、裸数字（`7`、`16`）或 `.inf`；尤其原值是**空字符串**时最典型 —— 空串被写成 `key:` 后读回就是 `null`。判断依据是「值类型不对」而不是「值不见了」：键还在，类型变了。
- **怎么改回**：把该值改成带引号的字符串字面量 —— 空串写 `''`、空字符串数组项写 `- ''`、原本是数字样子的串写 `'007'`。改完不需要重启插件，宿主下次加载即生效。**别把本该是数字/布尔的字段加上引号**：加引号只用于「原本就是字符串」的字段。
- **为什么不自动修**：`null` 无法区分「原本是空字符串」「原本是 YAML `null`」与「字段被删过又补回」，序列化后的类型信息已经丢失；自动改写会把真实 `null` 变成空串，属于用可能正确的修复换确定的破坏。因此只有写侧前沿修复 + 文档指引，没有巡检/自动修复入口。
- **同一处修复盖不到的两件事（不要以为从此全安全）**：① **键名不在 `forceQuotes` 范围** —— 只有值被加引号；键名另有一道写前检查（空键名与 4.x 会改判的数值/布尔样式键名 ⇒ 该项不写并报错），但**它只拦「本插件将要写的那一项」**：早期版本已经写坏的键名、以及别的工具直接写出的坏键仍在盘上，需要手工改（把 `012: 1` 改成 `'012': 1`）。② **裸 `!!js` 无源码**：`{ __jsExpr: '' }` 写成 `key: !!js` 时 4.x 读成 `null`（5.x 读成 `''`）；`!!js ''` 两端一致。判据与实测 → `docs/evidence/profiles-and-instances.md`。

## 19. git 通道的 `latest/` 视图对老版本客户端不兼容（只影响换仓库 / 历史重写）

> **类型：有意为之（issue #141 的取舍）**。派生视图要进仓库根白名单，而白名单是**老版本**里的硬编码集合。

- **老版本会怎么表现**：0.9.0 之前的客户端只在 `adopt` 路径（换仓库、远端历史被重写后重建工作副本）校验仓库根目录 —— 见到白名单之外的顶层目录就**拒绝采纳**（fail-closed），报「远端布局不认识」。日常 push / pull / list / download **不受影响**：那里只读 `snapshots/` 与 `snapshots-encrypted/`，顶层多一个目录天然被忽略。
- **怎么绕过**：把插件升级到同一版本；或换一个不含 `latest/` 的仓库/前缀再采纳。
- **为什么不给老版本留后门**：白名单放宽成「任意顶层目录」等于放弃「这个仓库是不是本插件的同步仓库」这条判据，代价是误采纳别人的仓库；宁可 fail-closed 并要求两端同版本。
- **同一取舍的另一面**：`latest/` 是**可重建的派生物**，删掉不影响任何读路径，下一次 push 会补回来 —— 所以「老版本看不了」不会造成数据损失。

## 20. 宿主对同一 id 的多行 patch 只认「首行有没有 config」，报错文案会把原因说反（issue #144）

> **类型：上游行为（issue #144 的规避取舍）**。宿主写前校验与宿主自己写回用的不是同一套定位规则；插件能做的只有「不产出重复行」。

- **什么时候会遇到**：同一个插件 id 在**生效 patch 链**里出现两行 —— 最常见是 bundle 层已经 `insert` 了该 id，档案的 `cordis.patch.yml` 又写一行同 id 的 `insert` 块（或源机导出时它就是一条平铺行，导入到「该 id 只由 bundle 提供」的机器上）。
- **症状**：在面板里保存该插件的配置时报 `Configuration for "<id>" is overridden by a home patch or command-line overlay` —— 但盘上并没有 home patch 覆盖它。**文案与真实原因不符**：真实原因是链上有重复行，不是「被别的层盖住」。
- **判据（宿主侧两处语义不一致，已实证）**：写前校验取「链上第一个同 id 行的 `config`」（`find`），撞上一条没有 `config` 的 `insert` 行就抛上述文案；而宿主自己写回时是按位置找**最后一个**同 id 行并排除 `insert` 行（`findLastIndex` + 非 insert）。两种定位规则对不上，所以「校验拒绝」与「写入成功」能在同一份文件上同时出现。
- **本仓怎么规避**：写任何 patch 行之前，先判断该 id 是否已由 bundle 层提供 —— 是则只写**顶层 targeting 行**（`name` 必须与 bundle `insert` 成员里的 `name` 逐字一致，否则宿主按 `name mismatch` 整行丢弃）；写后自检发现同 id 重复，即降级成顶层 targeting 行并告警，不把重复行留在盘上。
- **为什么不自己修宿主**：宿主以 asar 分发，属上游代码；而且即使把文案改准，重复行本身仍是非法状态 —— 本仓该做的是**不产出**重复行，并把可直接反馈上游的复现步骤留在 issue #144 里（上游当前没有公开 tracker）。
- **修复落点（0.9.2）**：写侧改按**整条生效链**判定 id 是否已存在（bundle 层 + profile 层 + home 层，索引在 `core/patch-chain.ts`）；已存在只写顶层覆盖行，导入清单显示「覆盖已存在条目」并注明提供层；`applyPatchChanges` 另有一道降级兜底（insert + 已被别层提供 ⇒ 改写成覆盖行），覆盖 mcp / prompts / 插件激活行这三条写入者。**上游行为本身未变**：宿主仍是「首匹配校验 + 最后匹配写入」，报错文案照旧把原因说反 —— 本仓仍会撞上这条文案，只是本插件不再产出触发它的重复行。

## 21. 体检与 `extras` 的边界

> **类型：混合**（一部分是设计约束，一部分是平台行为判断）。以下每条都给判据位置；证据与实测数据 → `docs/evidence/coverage-audit.md`。

- **`profiles/**` 不进单元，只列清单**：体检把 `profiles/<其他档案>` 记一行 `skipped/otherProfile` 并**不下钻**；当前档案的 `profiles/<name>` 只作为 `plugins` / `mcp` / `prompts` 等 profileScoped 分区的落点出现，本身**不产生 `extras` 单元**（`profiles` 在 extras 的排除表里）。所以报告里出现 `profiles/` 只说明「这里有一份档案目录」，不说明它的内容会被搬走。判据：`src/schema/coverage-map.ts:202`（`profiles` 分支）、`src/schema/coverage-map.ts:249-262`（排除表含 `profiles`）、`src/core/coverage-audit.ts` 的 `otherProfile` / profileScoped 处理。
- **`settings.yaml` 的 `covered` 只到文件级，不能证明「没搬的配置也不存在」**：体检把整份 `settings.yaml` 归 `settings` 分区（静态根就是这一个文件），而导出侧只搬**已注册 namespace** 的记录（`pickRecord`）。因此「体检说 covered」不能推出「文件里每一项都被搬走」，也不能反证「没搬的那部分不存在」——那些 namespace 只是没被登记，不是被证明为空。判据：`src/schema/coverage-map.ts:66-73`、`src/adapters/settings.ts:181-190`。
- **`--deep` 没有侧车时只能判「判不了」**：体检接口没有 `readFile`，`contentUnverified` 恒为 true；`--compare` 能证的只有「尺寸不同 ⇒ 一定变了」与「两侧摘要不同 ⇒ 一定变了」。同尺寸又没摘要 ⇒ `unknowns/no-hash`；至少一侧缺尺寸 ⇒ `unknowns/no-size`。侧车只在 `--out` 时落盘，`--deep` 不给 `--out` 时会明确说「本次没有出口，对比时不会有内容判定力」。判据：`src/core/coverage-audit.ts:36-49`、`src/cli/audit-compare.ts:110-170`、`src/cli/audit.ts:41`。
- **「跳过原因」只有本页口径**：宿主按 `offset`/`limit` 切 `entries`，且不提供 `skipTotals`；视图模型的 `summarizeSkips(entries, {scope})` 缺省 `scope:'page'`，明细缺失时 13 行全部是「未知」而不是 0。任何「N 个文件因为 X 被跳过」的文案都必须带「仅当前页 / 仅本次报告」的限定——把一页的计数说成全量就是过度宣称。判据：`src/ui/coverage-audit-view.ts:374`、`:396`、`:258`；`src/routes/audit.ts` 的 `runCoverageAuditRoute`（分页只切 `entries`，`totals` / `buckets` / `sections` 恒为整份）。
- **两份 `AuditFs` 实现共存**：宿主路由用 `src/routes/audit-fs.ts` 的 `createHostAuditFs`，CLI 用 `src/cli/audit-fs-node.ts` 的 `createNodeAuditFs`；唯一共享的是冻结接口 `AuditFs`（`readdir` + `stat`，**没有** `readFile`）。两份实现各自负责「`kind` 按 `lstat` 判」与「相对路径拒绝越界」，接口层不共享代码 ⇒ 语义漂移只能靠两边测试发现（`src/routes/audit.test.ts`、`src/cli/audit.test.ts`），改一处不要假设另一处跟着变。
- **`dcm audit --profile` 的档案名从目录推导**：CLI 的「其他档案」名单 = `readdir(profiles/)` 中名字不等于 `--profile`（缺省 `web`）的目录；它不查询运行中的 DSH，也不读宿主的 `profileContext`。名字写错时整片 `profiles/<名字>` 会被当成当前档案继续下钻、真正的其他档案反被当 `otherProfile` 跳过；`profiles/` 读不出时它明确告警「无法识别其他档案」，不按「没有其他档案」处理。判据：`src/cli/audit.ts:408-421`、`src/cli/audit.ts:526`。

## 22. 新客户端 + 旧宿主：安装开关不生效（issue #152）

> **类型：有意为之（跨版本兼容的取舍）**。开关的两半分居不同代码路径，版本不一致时它只能是装饰品。

- **什么时候会遇到**：客户端界面（browser 半）与引擎（host 半）来自不同版本的插件 —— 升级只换了一半、或升级失败回滚后留下的组合。此时同步设置里能看到并切换「恢复时安装/升级插件」，但**引擎侧不认这个字段**。
- **症状**：把开关关掉、跑恢复，插件照样被安装/升级；结果里也不会出现「因开关关闭而跳过」的项。反过来打开时行为与旧版完全一致，所以用户很难自己看出「开关没生效」。
- **判据**：开关的生效面只有一处 —— 引擎构造期的 `installPlugins`（`sync-engine.ts` 的 `opts.installPlugins !== false`，缺字段回落**开**）与随后调用的 `gatePluginInstalls()`（`plugin-removals.ts`）。旧宿主半没有这段读取、也没有 gate，其 `Install`/`Update` 项照旧执行 ⇒ **行为等同默认开**，且提交给引擎的选择对象里那个字段被整条忽略。
- **怎么绕过**：把插件升到同一版本并重启 DSH（宿主半重新加载后才会读新字段）；确认两处版本号一致再试。界面上的开关只表示本机的选择，不表示宿主半认不认它，别拿它当证据。
- **为什么不给旧宿主加兜底**：旧版本的代码已经发出去、无法回改；新版本能做的只有自己内部自洽（默认开 + 缺字段回落开 + 源码守卫 `plugin-switch-source-guard.test.ts` 钉住两半的键名）并把这条限制写明 —— 由旧半去「猜」新字段，猜错方向（把缺字段读成 `false`）会让所有用户突然不装插件。

## 23. 纯点名导致整轮扣下时，机器码仍是 `all-conflicted`

> **类型：有意为之（客户端只有两档文案）**。判定只剩两档，第三档要连同界面文案一起加，不能先放机器码。

- **什么时候会遇到**：整轮推送只因**调用方点名**（`skipSections` 传入的分区）被扣下，既没有待裁决冲突、也没有上一轮未落地分区。**当前没有任何调用方能构造出这个局面**：自动同步传的是本轮 `heldUp`（非空就说明有冲突或叶级扣下）、GUI 立即推送 / 预览与 agent `config_sync_push` 都传 `[]`。
- **症状（若将来出现）**：`skipped:'all-conflicted'`，界面 headline 用**冲突**措辞（「仍有分区待裁决」），而真实原因只是「这次被点名不推」。用户会去找一个不存在的冲突。
- **判据**：`push-skip.ts` 的 `skipped` 只有两档 —— `heldConflicted.length === 0 && heldUnlanded.length > 0 ⇒ 'all-unlanded'`，其余（真冲突、混合、纯点名）一律 `'all-conflicted'`。**明细句是准的**：`explainFullyHeld()` 按来源分句，纯点名只出「点名」那句；不准的只有机器码与 headline 档位。
- **将来怎么办**：要新增会点名的入口（界面「只推选中分区」、#156 的逃生门这类），必须**先**加第三档（如 `all-named`）＋ zh/en 两句文案＋headline 分支，再放开该入口；直接复用 `all-conflicted` 等于把「用户自己选的」说成「需要裁决」。
- **守卫**：`unlanded-all` 与 `all-unlanded-despite-named` 钉住「纯点名不得被误报成 `all-unlanded`」，`explainFullyHeld` 的分派用例钉住明细句；第三档落地时这三处要一起扩。

## 24. 0.13 无法恢复第三方插件数据（`dsh.dataDirs` 与 `$DSH_HOME` 内的插件数据）

> **类型：有意为之（跨版本兼容的取舍）**。新增的路径形态只在新版被承认；旧版把它们逐条判成「路径不允许」，那批数据因此不落盘。

- **什么时候会遇到**：用新版导出、用 **0.13** 导入一个含 `@$/…`（`$DSH_HOME` 内的插件数据）或 `plugin-data/<包名>/…` 条目的包。反过来（旧版导出、新版导入）没有这条限制。
- **症状**：落到这些路径上的计划项**逐条判 Error**，报 `adapter.pluginDataPathNotAllowed`（路径不允许），执行期记 `failed` —— **不落盘**，也不触碰目标路径上已有的内容。同一分区里用普通主目录相对路径的条目在 0.13 仍按老规则处理，所以后果是**分区级**：那一批数据不恢复，而不是整包拒收。
- **不是整包拒收（两处可证）**：Error 项不参与「任一失败即整体回滚」的判定 —— `src/core/analyzer.ts:967` 的 `hardFailed` 显式排除 `item.kind === 'Error'`；它也不会进启动快照/回滚范围 —— `src/core/backup.ts` 的 `planItemWritesTarget` 对 Error 返 `false`。包内其它分区照常导入。
- **判据**：Error 项直接记 `failed` 且**不调用** `applyItem`（`src/core/analyzer.ts:1328-1331`，注释原文「硬失败项：如实记 failed，不调用 applyItem（也不写目标）」）；`@$` 形态的包内引用在本树有 7 处拒绝点（`src/adapters/plugin-data.ts` 导出读取 `:429`；导入 `analyzeImport` `:532`/`:538`/`:549`、`applyItem` `:636`/`:640`/`:654`，2026-11-29 按实际源码复核）。**旧版那一侧只能以计划记述为据**：跨版本后果写在 `docs/archive/2026-11-29-plugin-data-abc.md` 的 D16 / R17，0.13 的源码不在本工作树（本树是下一版的开发线），本次**未能**现场复跑 0.13 导入。
- **怎么绕过**：把配置管理器升到与导出侧同一版本再导入；或先只恢复 `pluginData` / `pluginAssets` 之外的分区，插件数据让插件在本机重新生成本地版本。`dsh.dataDirs` 声明与 `$DSH_HOME/plugin-data/<包名>/` 预留根都**不改变**这一点：它们是「识别哪些目录算插件数据」的规则，不是「跨版本解码」。

## 25. Sync 2.0 数据面：任务/设备/冲突（分区级）/版本读侧已接；差异需宿主注入，撤销缺账本

> **类型：有意为之（按源落地，缺源如实报缺）**。端口宁可回 503 也不返回空数组 —— 空数组会把「不知道」显示成「确知为空」。

- **什么时候会遇到**：调用 v2 的差异预览（`POST /sync/v2/diff`）、Dashboard 计数（`GET /sync/v2/dashboard`）、设备表（`GET /sync/v2/devices`）、冲突三方（`POST /sync/v2/conflict`）、版本恢复（`POST /sync/v2/restore`）、撤销计划（`POST /sync/v2/undo`）。
- **症状（2026-12-03 WS-H 接线后）**：`devices`、任务族四个动作、`conflicts`（分区级事实）走本机读入器；`conflicts` 对「没有 pendingMerge 的路径」回 404 `not-found`（确知没有冲突），对「pendingMerge 覆盖的分区」回 503 `state-unreadable`（v1 只记到分区级，没有对象级三侧 hash）。`versions.resolve` 已接本机快照；`restore` 要宿主注入 `restoreVersion` + `withMutationGate`，缺省回 503。`diff`/`dashboard` 仍回 503 `capability-missing`（缺远端观测器；可用 `createLocalDiffDeps` 组装，扫描/加密/远端观测由宿主注入）。`undo` 仍回 503 `capability-missing`（缺变更账本）。**绝不**把「读不出」显示成「没有任何差异 / 没有设备 / 没有冲突」。
- **为什么**：`SyncV2EngineOptions`（`src/sync/v2/engine/port.ts:128-137`）里只有 `queue` 必填，其余五个是可选注入源；`createSyncV2Engine` 对每个源走 `requireSource`（`:191`），六处调用点 `:213`(diff) `:326`/`:346`(devices) `:355`(conflicts) `:369`(versions) `:388`(undo) 缺则抛 `capability-missing`。原因是这五个源在 v2 里**没有实体**：`SyncGroup`（`src/sync/v2/coordinator/sync-group.ts:120-124`）只暴露 `run()`，没有 preview/diff；v1 的 `SyncState`（`src/sync/sync-state.ts:66-81`）字段里**没有任何设备标识**，没有设备注册表可适配；v2 没有版本存储与撤销账本。补它们等于新增功能（差异引擎 / 设备表 / 版本历史 / 撤销器），不是接线。
- **判据**：`tests/sync-v2-engine-wiring.test.ts` 六条用例钉住「`queue` 有真源 → 空队列给空列表」与「`diff`/`devices`/`dashboardCounts` 缺源 → `capability-missing`」两端；路由侧 `src/routes/sync-v2.ts:126` 的 `STATUS_OF_REASON` 把非 `not-found` 的端口异常一律落 503，`runDataPlane`(`:278-300`) 显式注释「绝不把异常吞成空数据」。
- **将来怎么办**：每个源实现后**只需**在 `src/index.ts` 的 `makeSyncV2Engine()`（`syncV2EngineSingleton` 那一处）给 `createSyncV2Engine({ ... })` 多传一个成员，路由与界面零改动 —— 端口的十个方法签名是冻结契约。落地顺序建议按用户感知排：`diff`（差异预览，用户最先问「这次会同步什么」）→ `devices` → `versions`/`undo` → `conflicts`。

## 26. Sync 2.0 单对象上限 64 MiB，超限直接拒绝（v2 没有流式入口）

> **类型：临时上限（v2.1 做流式后撤除）**。上限不是「尽量处理到 500 MB」，而是「超过就 fail-closed 报错」——被 OOM 杀掉的是整个 DSH 宿主，一次可诊断的拒绝远优于它。

- **什么时候会遇到**：v2 加密通道里任何单个对象（分区载荷、附件、清单本身）明文超过 `SYNC_V2_MAX_OBJECT_BYTES`（`64 * 1024 * 1024`，`src/sync/v2/contracts.ts` 顶部常量）。
- **症状**：`seal` / `open` / 清单序列化三个入口都报 `object-too-large`（加密侧 `SealedBlobError`，清单 `ManifestValidationError`），`detail` 只给机器可读的 `bytes=<实际> limit=<上限>`；**不产生任何密文或清单产物**，进程状态不受影响（紧接着的 1 MiB 对象仍可正常加解密）。`open` 侧阈值放宽到 2×（128 MiB）：先按 base64 字符数预检（防伪造超大密文撑爆内存），解码后再按真实字节数精确判定。
- **为什么**：v2 的 `SnapshotCipher.seal` 与 provider 的 `read`/`write` 都以完整 `Uint8Array` 为界（`contracts.ts` 的 `RemoteObjectRef` 读写签名），整块进内存是结构性的；真流式要改这两处全量字节签名，属 MAJOR 契约变更，留到 v2.1。实测（`src/sync/v2/security/object-size-cap.test.ts`，`NODE_OPTIONS=--expose-gc`）：64 MiB 明文 seal 后留存 **85.45 MiB（1.34×）**，但 seal 期间的分配上界约 **405 MiB**（cipher 输出、两次 `Buffer.concat` 副本与 base64 字符串同时在世）；8 MiB 档留存 10.67 MiB（1.33×）。64 MiB 对应的瞬时峰值仍可接受，512 MiB 对象则要 ~3 GiB 瞬时内存。
- **判据**：`object-size-cap.test.ts` 五条用例 —— 恰好 64 MiB 往返逐字节一致；64 MiB + 1 被拒且 `detail=bytes=67108865 limit=67108864`；拒绝后 1 MiB 仍成功；**反向自检** 65 MiB 调用后内存增量 < 8 MiB（证明上限检查发生在 `cipher.update` 之前，实测 0.01 MiB）；清单上限按 UTF-8 字节判定（`中文名` 3 字符 = 9 字节）。
- **将来怎么办**：v2.1 若引入流式 `read`/`write`（改 `contracts.ts` 的 `RemoteObjectRef` 体积签名），撤掉这三个上限检查并改回「流式处理 + 分块校验」；在那之前不要为了「支持大文件」放宽常量。

## 27. Sync 2.0 单对象恢复的加密与 WAL 边界（JSON 分区与远端 `provider.read` 已支持）

> **类型：有意为之（加密快照与崩溃 WAL 边界）**。明文文件类分区、JSON 分区（经适配器结构化写回）与非加密远端 `provider.read` 第二字节源均已支持；加密快照与崩溃 WAL 仍在支持面外。

- **什么时候会遇到**：对 v2 的 `POST /sync/v2/restore` 传入落在加密快照里的版本 hash，或本机无快照且远端通道已加密/未配置。
- **症状**：加密快照在 `readObjectBytes` 阶段报 `object-bytes-undetermined`（端口翻成 `restore-aborted`）；远端返回被篡改字节报 `object-bytes-unusable`（硬拒不写盘）。**绝不**拿密文冒充明文对象字节。
- **为什么**：本机快照 → ledger 对象库 → 远端 `provider.read` 三级读源均要求明文字节并强校验 sha256；JSON 分区复用 `applyJsonSectionPayload` 经适配器 `validate/analyzeImport/applyItem/finalizeApply` 结构化写回并留 `pre-restore/<section>.json` 安全副本；文件类分区复用 v1 `RestoreExecutor` 的 `savePreRestore` + `writeHome`。崩溃 WAL 需要 `journalCtx`，端口签名暂未透传 ⇒ 本轮只有 `pre-restore/` 副本。
- **锁**：restore handler 整体在 `src/routes/sync-v2.ts` 的 `withMutationGate` 内，`MutationLockContext` 无法跨层传进冻结的端口签名；host 侧注入的 `withMutationGate` 是**直通**（`async (_op, run) => run()`），不是重复上锁，否则会 double-acquire 死锁。
- **判据**：`src/sync/v2/engine/host-restore.test.ts` 七条 —— 文件类写后读回 hash 命中、noop、写失败回滚、真锁单次 acquire、JSON 分区适配器写回与 noop、远端 `provider.read` 第二字节源与篡改硬拒、以及 `removeLocalObject` 前置校验。
- **将来怎么办**：如需支持加密快照单对象恢复，需在会话内存态透传解密密钥并验明文 hash；如需崩溃 WAL，需将 `journalCtx` 接入执行器。

## 28. 插件数据（`pluginData`）的收录面：CLI 与 GUI 不同，且只能按区域取舍

> **类型：有意为之（离线侧守「绝不 import DSH 门面」与「绝不手抄区域表」两条硬约束）。**

- **什么时候会遇到**：用离线 CLI（`dcm backup --sections pluginData`）搬插件数据；或这个分区里的插件恰好用到了 `absolute` 根 / `envOverrides`。
- **症状**：同一个 `pluginData` 分区，GUI 导出与离线 CLI 收出来的条目数**可以不等**。两处差异：①`absolute` 根的区域 GUI 会收（按区域取受限门面 + 符号链接 / junction 逃逸校验），离线 CLI 直接跳过；②声明了 `envOverrides` 且该环境变量确实被设置的区域，GUI 按环境值重定位后读取，离线 CLI 不复现该重定位、跳过。两处都**逐区域告警**（`core.backupPlan.pluginDataAbsoluteSkipped` / `core.backupPlan.pluginDataEnvOverridden`），不静默。
- **还有一条粒度限制**：`--include-items` **只能按区域**（`pluginData:<relPath>`），不能按文件。目录内是任意二进制，单文件级取舍会让导入与回退面爆炸。
- **为什么**：「哪些区域存在」两侧不漂移 —— 区域表来自已装插件自述的 `dsh.dataDirs`，扫描器只有一份实现（`src/core/plugin-data-declared.ts:131` 的端口版，GUI 与 CLI 共用）。但**位置解析**（绝对路径授权、环境变量归一化）住在 adapter 里、要读 `HostContext`，而 CLI 的硬约束是绝不 import DSH 门面 ⇒ 离线侧只能跳过并如实报，不能猜一个位置。
- **判据**：`src/core/backup-plan.ts:409-422`（两条跳过 + 告警）、`:529`（区域内部再筛敏感名与保留内部路径）；`src/core/plugin-data-offline.test.ts` 三条用例钉住「`--sections pluginData` 被接受」「归档名带 root 段」「白名单收窄」；键形在解析期拒绝见 `src/cli/index.ts:415-417`。
- **怎么绕**：需要完整收录面时用 GUI 导出（按权威 adapter 语义走）；离线包当「保守子集」用，使用前先看 warnings 里被跳过的区域清单。

## 29. `/sync/v2/undo` 已全链路闭环（含同步页「可撤销的同步操作」入口）

> **类型：已闭环（记录演进锚点）**。撤销账本（`<syncDir>/v2/ledger/`）、三段式接口（`action: 'list' | 'detail' | 'diff' | 'preview' | 'apply'` + `planId`）与同步页「可撤销的同步操作」卡片（最近 5 条 + 全量页）均已落地。

- **什么时候会遇到**：在同步页「可撤销的同步操作」卡片或全量页点击「撤销」，或调用 `POST /api/dsh-config-manager/sync/v2/undo`。
- **行为**：`action: 'list'` 只读列出已提交事务摘要（cursor 分页 + 路径搜索/来源/分区/时间筛选；摘要含 `sectionId`、来源计数与代表路径），`detail` 给出逐路径动作/来源/撤销判定，`diff` 返回事务内路径的 before→after 有界差异（二进制/缺内容/超限返回不可用原因）；`action: 'preview'`（缺省）返回带 `planId` 的 `SyncV2UndoView`（缺 `.done` 返 404）；`action: 'apply'` 必带 `planId` 并过 `withMutationGate`，盘面变化时返 HTTP 409 `plan-changed`，已人工改动的 `moved-on` 路径进 `skipped` 绝不覆盖。
- **判据**：`tests/conformance/sync-v2-api.test.ts`、`src/sync/v2/engine/assemble.test.ts`、`tests/sync/v2-undo-list-detail.test.ts`、`src/ui/sync-v2/undo-view.test.ts` 与 `src/client/sync/sync-api.test.ts`。

## 30. `SyncApi.pull()` / `applyMerge()` 已删：客户端死方法清理，不是能力下线

> **类型：清理（只删客户端）**。宿主端点、引擎方法、agent 工具全部保留 —— 被删的只有「没人调的浏览器侧方法」。

- **什么时候会遇到**：读到旧文档/旧调用方在找 `SyncApi.pull()` 或 `SyncApi.applyMerge()`，或想知道「手动拉取」还在不在。
- **症状**：客户端没有这两个方法了（commit `06cfccd2`，同时移除 `SYNC_API` 里只服务它们的两个常量与 `sync-api.test.ts` 的三例）。但**后端一切照旧**：
  - `POST /api/dsh-config-manager/sync/pull` 端点在，内部调 `engine.pull(...)`（`src/routes/sync.ts:552`、`:573`）；
  - agent 工具的 `config_sync_pull` 仍在用 `engine.pull`（`src/core/model-tools.ts:641`）；
  - 引擎实现本身在 `src/sync/sync-engine.ts:1270`；
  - `/sync/apply-merge` 端点同样保留（`src/routes/sync.ts:1440`）。
- **为什么删**：`pull()` 全仓只有测试在调（`src/client/sync/sync-api.test.ts` 的 S-03/S-20/S-27），`applyMerge()` 零调用。留着会让人以为同步页有「手动拉取」「手动合并」入口，实际界面从来没有过。
- **判据**：`src/client/sync/sync-api.ts:723` 的注释写明「客户端方法 `SyncApi.applyMerge` 已随死代码清理删除，**宿主端点仍在**」；`src/client/common/infra/routes.ts:165-171` 的 `SYNC_V2_API` 只有 tasks/dashboard/devices/run，也没有这两个常量；后端存活由上面四处 file:line 逐条可证。
- **将来怎么办**：界面真需要手动拉取/合并时，按 §31 一起接（新增客户端方法与界面入口），**不是**把旧方法恢复回来——旧方法没有界面语义。

## 31. v2 的 `diff` / `conflict` / `restore` 界面入口部分接入（数据源已补齐）

> **类型：部分接入**。`conflict` 已有同步页摘要卡与「未裁决冲突」工作台（搜索/筛选/证据/逐条与批量裁决）；`diff` / `restore` 仍无同步页独立界面入口。

- **什么时候会遇到**：想在同步页看「这次会同步什么」「冲突三方是什么」「回到某一版」，或接手实现这三屏。
- **现状**：三条界面端点在宿主侧**都是活的**——`/sync/v2/diff`、`/sync/v2/restore`、`/sync/v2/conflict`（`src/routes/sync-v2.ts` 里各自搜 `path: '/api/dsh-config-manager/sync/v2/diff'`、`…/restore'`、`…/conflict'`）；`/sync/v2/snapshot-objects`（同文件搜 `snapshot-objects`，声明 + 守卫数组两处）**宿主侧也已活**。`conflict` 已由 `SyncConflictWorkbench`（同步页摘要卡入口）与 `SyncConflictResolveCard` 接入；客户端 `SYNC_V2_API`（`src/client/common/infra/routes.ts` 搜 `export const SYNC_V2_API`）仍只有五个键 `tasks` / `dashboard` / `devices` / `run` / `snapshotObjects` ⇒ `diff` / `restore` 仍无同步页独立界面入口。冲突三方原文读不出时工作台只显示摘要与哈希，内容级 diff 仍取决于 preview 的 `text` 是否非空。
- **已补（W62 / `af643553`）**：`restore` 缺的「按 `snapshotId` 列对象 + hash」数据源，已由只读端点 `GET /api/dsh-config-manager/sync/v2/snapshot-objects?snapshotId=<快照目录名>` 补齐：
  - **与 restore 同一份推导**：读的是 v1 同步快照目录 `<snapshotsDir>/<snapshotId>/`，复用 `readSnapshotFacts` + `resolveHomeBase` + `joinObjectPath`（`src/sync/v2/engine/snapshot-objects.ts` 搜 `listSnapshotObjects`），与 `POST /sync/v2/restore` 实际取字节的 `readObjectBytes`（`src/sync/v2/engine/local-readers.ts` 搜 `readObjectBytes`）同源 ⇒ **列得出 = 恢复得回**；`snapshotId` 就是目录名（与 v1 `POST /restore` 的 `join(snapshotsDir, snapshotId)` 同一约定）。
  - **答案形状**：`available:true` + `data = { snapshotId, createdAt, objects: [{ path, hash, size | null }], nonObjectSections, skipped: { redacted, excluded, other } }`（类型 `SyncV2SnapshotObjects`，`src/sync/v2/view-types.ts` 搜 `interface SyncV2SnapshotObjects`）。
  - **文件类分区与明文 JSON 分区均已纳入 `objects`**：明文 JSON 分区（如 `config/settings.json`）在磁盘存在时直接作为可恢复对象列出；仅缺少对象文件或无 JSON 路径声明的分区归入 `nonObjectSections`。
  - **脱敏 / 排除的条目不进 `objects`**，只计入 `skipped.redacted` / `skipped.excluded`：它们的字节已不是本机原件，恢复等于把占位写回本机。
  - **加密快照回 `snapshot-encrypted-locked`，绝不回空清单**；远端独有对象自 2026-12-18 起支持 `v2git:` / `v2hist:`（见 §39）。
  - **八种失败机器码**（写进 `detail`，形如 `<code>: <cause>`；常量 `SNAPSHOT_OBJECTS_FAILURE_CODES` 在 `snapshot-objects.ts` 搜同名）：`snapshot-id-invalid`（`invalid-request` / 400）、`sync-root-missing` / `snapshot-not-found` / `snapshot-manifest-foreign`（`not-found` / 404）、`snapshot-manifest-corrupt` / `snapshot-encrypted-locked` / `snapshot-unreadable` / `snapshot-hashes-incomplete`（`state-unreadable` / 503）。
  - **历史成因**（已解决）：`/sync/v2/diff` 的条目只有 `path` + `class`、不带 hash（`SyncV2DiffEntry`）；hash 只出现在 `/sync/v2/conflict` 的三侧里；v1 `POST /sync/snapshots-list` 不回对象清单。这三条正是当初「没有数据源」的来源，现由新端点一次性解决。
- **判据**：`src/routes/sync-v2.ts` 搜 `snapshot-objects`；`src/client/common/infra/routes.ts` 搜 `snapshotObjects`；读取器 `src/sync/v2/engine/snapshot-objects.ts`（`listSnapshotObjects` / `isSnapshotDirName` / `SNAPSHOT_OBJECTS_FAILURE_CODES`）；类型 `src/sync/v2/view-types.ts` 的 `SyncV2SnapshotObjects`；实测 `node --test src/sync/v2/engine/snapshot-objects.test.ts`（11 pass）与 `node --test src/routes/sync-v2.test.ts`（44 pass）。三份设计稿在 `.tmp/design/sync-page/`（`sync-diff.html` / `sync-conflict.html` / `sync-restore.html`），`.tmp/` 不进仓（`.gitignore`），稿子本身不是契约、以端点为契约。
- **将来怎么办**：界面只需消费 `snapshotObjects`，**不要**再新增第二个列对象端点；`restore` 屏仍按**单对象**逐个写、各留安全副本，**不要**画成「整份快照事务」。

## 32. 回滚点四方法不是断线（已有调用方，别在同步页补重复入口）

> **类型：澄清**。这四个客户端方法都**已接**，属「环境 › 回滚点卡片」，不在同步页范围。

- **什么时候会遇到**：体检把 `rollbackPointStorage` / `rollbackPrefs` / `setRollbackEnabled` / `purgeRollbackPoints` 判成「无调用方」，于是有人打算在同步页补一个入口。
- **症状 / 事实**：`rollbackPointStorage` 在 `src/client/index.ts:177` 有调用；`rollbackPrefs`、`setRollbackEnabled` 与 `purgeRollbackPoints` 在 `src/client/recovery/use-rollback-ledger.ts` 均有 `typeof` 守卫与调用接线。
- **为什么写进限制**：按「断线」去补，会在已经能用的回滚点卡片旁边再长一个**重复入口**，两处各写一次状态、互相打架。
- **判据**：上面五个 file:line（`typeof` 守卫意味着宿主没提供该能力时卡片自动降级，而不是留着死按钮）。
- **将来怎么办**：这四个方法要改就在回滚点卡片里改；同步页不碰。

## 33. `workspaces` 顶层的归档 / 置顶集按并集同步：**取消**归档与**取消**置顶不跨机传播

> **类型：设计取舍（#180 已定口径，不回退）**。并集只增不减，所以「多出来」的能传过去，「少掉」的传不过去。

- **什么时候会遇到**：A 机归档 78 条、B 机拉取后归档 0 条（已修，`#180`）；修好之后，若在 A 机**取消**归档某条会话，B 机不会跟着取消，两边会各自保留自己的归档态。
- **现状 / 为什么**：`mergeWorkspacesSection` 对分区顶层 `archivedSessionIds` / `pinnedSessionIds` 取**并集**（与记录内 `sessionIds` 同一个 `unionSessionIds`，`src/sync/workspace-merge.ts` 搜 `unionIdSet`）。理由是两侧风险不对称：多一个 id 在另一端最坏只是「看不见」（会话正文仍在 `sessions` 分区），少一个却会让已归档会话在目标机静默复活；而「谁删了它」在跨机场景下无法证明，推冲突只会让每轮同步都要人裁一次。
- **同一个取向的第二处**：导入侧 `restoreArchiveSet()` 也只做正向 `archiveSession()`、不反归档（`src/adapters/workspaces.ts` 搜 `restoreArchiveSet`）⇒ 备份 / 恢复路径同样是「只能加不能减」。两处口径一致，不是各自为政。
- **连带后果**：置顶集因此不保证「最近置顶在前」的全局顺序（本地在前、远端独有按原序追加）。要恢复成「一端说了算」必须引入可证明的变更来源（tombstone / 时间戳），那是另一条设计，不在并集口径里。
- **判据**：`node --test src/sync/workspace-merge.test.ts`（含 `#180` 九条：远端新增并集、本地新增保留、无祖先并集、两侧都读不到不出字段、单侧读得到如实取、置顶同款、坏值按读不到、计数、通用入口不判冲突）。
- **将来怎么办**：要做「取消归档也能同步」，先给这两个集合加可证明的变更来源（谁在什么时候取消的），再谈合并；不要在并集上叠「按长度取大」或「按时间取新」这种猜法。

## 34. 恢复路径的 osHome 分区落位已闭合（`pluginData` / `pluginAssets` 恢复到系统 home）

> **类型：已闭合（R3，`b2a7da92`）**。`makeRestoreExecutor`（`src/core/restore/exec.ts:199`）与 `executeRestorePlan`（`src/core/restore/exec.ts:59`）已按 `RestoreAction.targetRoot` 分流文件系统门面：`targetRoot === 'osHome'` 经 `fsForSection(host, 'pluginData')` 走系统 home（`host.homeFs` + `osHomeDirOf(host)`），缺 `homeFs` 时 fail-closed 拒绝，绝不静默写进 `$DSH_HOME`。

- **判据**：`src/core/restore/exec.test.ts` 两条用例（`pluginData` 恢复落进 `homeFs`、`$DSH_HOME` 零写入；缺 `homeFs` 报错且 `$DSH_HOME` 零写入）+ `src/sync/v2/engine/host-restore.test.ts` 的 BUG-17 用例。

## 35. 四面同根分区的对象归属：`sectionId` 已进契约（原缺口已闭合，残留一条 R2 项）

> **类型：已闭合（`3230d3cf` + `a1b9d2cf`）**。本节原先登记的是「`sectionId` 没进持久化契约，从远端清单读回来的对象仍只能按前缀判归属」；该缺口已修：字段进 `ObjectEntry`、`validateObjectEntry` 原样往返、生产者链（`markLanded` → 本机基线与远端清单两边都写）已接。下面保留原现场，末尾记唯一残留。

- **什么时候会遇到**：`pluginData` / `pluginFiles` / `pluginAssets` / `extras` 四个分区的对象根都是空串（`resolveSyncV2ObjectBase`，`src/sync/v2/engine/section-scan.ts:114`），远端清单里同一层路径**用前缀区分不开**。
- **症状**：判归属时四个分区互相串台 —— 例如只推 `extras`，会把远端的 `pluginData` 对象当成「本机已删」的候选，继而按删除传播处理。
- **现在的口径**：
  - 契约：`ObjectEntry.sectionId?: SectionId`（`contracts.ts:50`，可选，缺省 = 未知）；`validateObjectEntry` 校验后**原样保留**（`model/manifest.ts:360-368`），缺失不拒绝整份清单。
  - 生产者：`markLanded`（`executor.ts:443`）带 `item.sectionId` → `LandedObjectRecord.sectionId?`（`coordinator/types.ts:97`）→ `advanceLocalBaseline`（`landed-baseline.ts:170`）与 `buildRemoteManifest`（`:247`）两边都写，**有才写、没有不写**。
  - 消费：`sectionIdOfEntry`（`executor.ts:246`）→ `ownsObject`（`:260`）「有字段只认它、无字段才回退 `pathBelongsToSection`」。
- **唯一残留（归 R2）**：远端 listing 里**首次出现、且基线/本机都没有该路径**的对象 —— `RemoteObjectRef` 不带 `sectionId`，`execute` 拿不到远端清单，只能回退前缀。彻底消掉需把远端清单传进 `execute` 按 `manifest.objects[path].sectionId` 反查（接口扩展）。**旧清单回退前缀是兼容要求，不是缺口。**
- **判据**：`runtime.test.ts` 的 `n)`（真 push → 读回清单 → `sectionId === 'settings'` 且 `sectionIdOfEntry` 仍正确）、`landed-baseline.test.ts`（不带 ⇒ `hasOwnProperty` 为 false）、`manifest.test.ts`（往返 + 旧清单读回 `undefined`）、`executor.test.ts`（四同根 tagged 用例）。

## 36. Sync 2.0 加密通道完整性门：范围与边界

> **类型：契约边界 + 性能取舍**。加密通道在每次远端清单 CAS 尝试前，校验待提交新清单引用、提交前在固定 pin/当前远端可读的对象；`mismatch`/`missing`/`unsupported` 一律拒绝提交（任务错误 `kind='integrity'`、不可重试），失败时零清单写入、基线不推进。

- **什么时候会遇到**：远端存量对象损坏或被外部改写/删除时，加密通道的提交会被阻止，直到远端修复；这是 `docs/contracts/sync-v2-api-v1.md` §8 要求的 fail-closed 行为。
- **已声明边界**：Git batch 本轮新写/改写对象仍在工作副本暂存、固定 pin 树不可读，由写后 committed-tree 复核覆盖；CAS 冲突重试时竞争提交引入/改写的新对象不在轮初 pin 可读范围，本客户端不校验（依赖对方自身过门，后续可改用写前新 pin 视图补验）；多 group 非 batch 极端场景下后一个 group 的门拒绝时，前一个 group 的清单可能已写出（正常单 group 入口不受影响）；非 batch 门位于 `enterCommit` 之后，校验耗时期间到达的取消按 too-late 处理。
- **性能**：每次 CAS 尝试（含重试）对目标集串行读取、解密/拼块并比对摘要；大清单/加密附件场景可能带来明显延迟与通道限流压力，未做批处理或跨轮缓存。
- **错误文本**：仅 `integrity gate refused (R-02 <code>)`，不含对象路径、摘要或凭据；定位依赖机器码与任务记录。
- **判据**：`src/sync/v2/engine/integrity-gate.test.ts`、`src/sync/v2/coordinator/autosync-controller-wiring.test.ts`、`src/sync/v2/state/queue-lock.test.ts`。
- **将来怎么办**：如需扩大校验覆盖，可在 `observeFreshForRetry` 的新 pin 只读视图上补验竞争对象；如需恢复取消窗口，可在 `enterCommit` 前先跑首轮门、仅 CAS 重试时循环内重跑；性能问题优先评估并发上限与同轮缓存，不放开 fail-closed。

## 37. Sync 2.0 差异句柄、路由边界与只读写盘

> **类型：安全边界 + 已声明的缓存写**。diff 观测改用一次性句柄与有界缓存，路由参数严格校验，错误出口统一脱敏。

- **句柄**：`ObservationHandle` 仅可 preview 一次，句柄表最多 64 条、TTL 60s（LRU 淘汰）；伪造/过期/已用/`groupId` 不匹配分别报 `observation-invalid`/`observation-expired`；安全门与 preview 消费同一句柄。`assemble.observeConflictRemote` 每轮只读 `observation.remote` 而不 preview，会占槽位直到过期/淘汰，极端并发下可能挤占 `/diff` 句柄槽。
- **只读写盘**：GET 与失败/非法请求零写盘；`POST /diff` 成功 fresh 仍写文档化的 `<syncDir>/v2/diff-overview-cache.json`（先画出来 + 必须 fresh 重验的契约），不属于用户数据。
- **参数与 `/migration`**：`/versions` `limit` 1–100、`fetch` 0/1；`/run` `maxTasks` 1–64、`sections` 非空且去重/允许；`/migration` 的 `sections` 重复/未知/不允许分区 400，显式 `sections: []` 仍按「不迁移任何分区」处理（待产品澄清是否改为拒绝）。
- **判据**：`src/sync/v2/engine/diff-handle-isolation.test.ts`、`route-param-bounds.test.ts`、`snapshot-detail-redaction.test.ts`、`src/sync/v2/state/queue-lock.test.ts`。

## 38. Sync 2.0 队列锁显式恢复与剩余残余

> **类型：运维恢复边界**。`SyncV2QueueLock.reclaimProvableStaleLock()` 是 T4A/B-17 唯一新增的显式恢复入口：仅回收可证明失效的锁（死进程/OS 身份不符），活跃 owner、损坏/`UNKNOWN_STATE`、仅时间过期启发式的锁一律保留；常规 `acquire/guard/runExclusive` 绝不自动删锁，需人工在确认无进程运行时显式调用。

- **仍存在的非阻断残余**：只读加载期 journal 残行修复/payload 告警仍可能在队列锁下写盘；active task 为队列实例级集合；host-autosync 一轮分 enqueue/runOnce 两次取锁；queue lock/队列实例缓存按传入 syncDir 字符串分键（调用方须传 canonical 路径）；匿名锁上下文须 `bindSyncV2LockContext`。
- **判据**：`src/sync/v2/state/queue-lock.test.ts`（可证 stale 回收、活跃 owner 保留、`UNKNOWN_STATE` 原字节保留、启发式过期拒绝、常规路径不删锁）。

## 39. Sync 2.0 账本与祖先缓存的保留边界

> **类型：已定的有界保留**。撤销账本与 base-blobs 不再无限增长；超出保留期的版本按「不在保留范围」处理。

- **保留**：最新前缀，最多 100 条已提交事务 + 256 MiB（记录 + 去重后存活 blob）；年龄上限默认关闭；最新一条单独超预算仍保留并显示超预算。
- **清理**：轮首/轮末（持 GLOBAL）自动执行，或「环境 › 空间」手动执行（预览带 `planId`、锁内重算比对）。缺 `.done` 的崩溃残留、孤立 `.done`、空事务、旧临时文件与不可达 blob（过 10 分钟保护窗）回收；任一已提交事务记录读坏或任一 baseline 读不出时本轮零删除并在界面/日志报告。
- **保留语义**：已淘汰事务从撤销列表消失、不可再撤销；不在保留证据中的版本恢复返回 `version-not-retained`；base-blobs 只保留当前 baseline 清单引用的祖先字节，下一轮仍可做三方合并。
- **判据**：`src/sync/v2/state/ledger-retention.test.ts`、`base-blob-store.test.ts`、`src/sync/v2/engine/baseline-store.test.ts`、`runtime.test.ts`、`version-catalog.test.ts`、`host-restore.test.ts`、`src/routes/sync-v2.test.ts`、`src/ui/sync-v2/ledger-space-view.test.ts`。

## 39. 从某一版恢复对象：所选版本证据、单锁批量、归档对象与安全副本

> **类型：已闭环（D1-A / D2-A / D3-A / D5-B / D6-B / D7-B / D8-A，2026-12-18）**。

- **证据与取字节**：带 `snapshotId` 的 `/restore` 与 `/restore-batch` 只认所选版本清单（v1 本机快照 / `v2git:` 提交 / `v2hist:` 归档包装）；清单外 `(path,hash)` 整批 404 且零写入。不带 `snapshotId` 的单对象 `/restore` 仍走四源 `VersionCatalog`（命中即停、远端树同一操作只列一次；修复了每次恢复双重解析与无效缓存）。
- **2026-12-18 补丁**：`/restore` 与 `/restore-batch` 不再接受 v1 本地快照目录名（400 `invalid-request`）；恢复弹窗只展示 Sync v2 时间线，不再调用 v1 快照列表。v2 清单新增可选 `deviceName`，恢复列表显示设备名；旧清单仅有 `deviceId` 时本机设备映射 `sync-state.json` 的 `deviceName`，未知旧设备显示「设备未知」。
- **单锁批量**：`/restore-batch` 在一次 `withMutationGate('sync-v2-restore')` 内先校验全部条目，再逐项写入；某项失败只进该项 `failed`，已成功项不回滚；每项支持 `expectedCurrentHash` 写前条件；进度写 operation run（运行中心可见）。
- **S3 / WebDAV 历史对象**：推送归档改为包装清单 `{ schema, schemaVersion, manifest, objects: { [path]: { archiveKey } } }`，对象字节经同一加密/分块栈写到随机键 `history/objects/<uuid>`，按明文 hash 复用；最近 50 版，裁剪时回收未被保留清单引用的归档对象（某份保留清单读不出则跳过本次回收）。旧格式裸 `ManifestV2` 仍可列出但无归档对象索引（旧版本对象被覆盖后取不回）。
- **安全副本**：统一 `<syncDir>/v2/restore-tx/<token>/{meta.json,before.bin}`（token 32 hex，随机不可猜），`safetyCopy = { token, createdAt, existed }`；原本不存在也返回凭证（退回 = 删除）。`GET/POST /restore-copies` 列出与按 `planId` 退回；保留 50 份 / 14 天，在恢复写路径收尾清理，无定时任务。
- **已知边界**：归档对象复制使 S3/WebDAV 每份变化对象多存一份（保留期 50 版）；归档写入/回收失败只记 notice，不阻断已提交主清单，但该版可能缺归档字节；`restore-tx` 的退回写本身也会生成新的安全副本（链式，受上限裁剪）；批量不提供中途取消；`v2hist` 恢复依赖归档清单为包装格式。
- **判据**：`src/sync/v2/engine/restore-batch.test.ts`、`src/sync/v2/model/history-archive-store.test.ts`、`src/sync/v2/timeline/remote-timeline.test.ts`、`src/sync/v2/engine/host-restore.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。

## 40. Git 同步 2.0 同分支 `objects/` 与旧 v1 客户端兼容门槛（阶段 1）

- **什么时候会遇到**：旧版 v1 客户端与 Sync 2.0 共用同一个默认分支（v2 数据在 `<subdir>/objects/`）时，≤v0.13.0 的 `adopt`（换仓库/采纳远端历史）可能因顶层出现 `objects` 而拒绝；v0.15.0 及以上已把 `objects` 纳入 adopt 白名单与 sparse 面。日常 list/pull/upload 在旧版仍可用（v1 sparse 只含自身四目录，不会落地/删除 `objects/`）。
- **`sync-config.json` schemaVersion 5**：新增可选 `git.branch`；旧插件读到 v5 会判为未配置（界面提示升级/未配置），不会静默丢掉分支写到错误分支。仍停留在 `dsh-sync-v2` 的旧 v2 数据会自动继续沿用旧分支，用户也可显式迁移到默认分支（旧分支保留不删）；显式配置了 `git.branch` 时迁移不可用（`branch-explicit`）。
- **WebDAV/S3 统一命名空间**：阶段 2 已把云端 v2 统一到 v1 命名空间内的 `objects/` 子集合/子前缀；旧 `/v2` 位置自动探测沿用，可通过 `/sync/v2/namespace` 显式迁移（见 §41）。
- **判据**：`src/sync/v2/namespace/git.test.ts`、`api.test.ts`、`src/sync/v2/providers/git-shared-branch*.test.ts`、`src/sync/git/git-transport.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。

## 41. WebDAV / S3 统一命名空间与旧 `/v2` 兼容（阶段 2）

- **什么时候会遇到**：升级前已用 Sync v2 的 WebDAV/S3 用户，数据仍在 `<webdav.url>/v2` 或 `<prefix>/v2`；新用户/仅 v1 数据的用户，v2 数据落在 `<webdav.url>/dsh-config-manager/objects` 或 `<prefix>/objects`。自动探测统一位置与旧位置的 `manifest.json`：统一有优先，仅旧有继续用旧位置（不自动切换/复制），都无则用统一；认证/网络/5xx 等探测错误 fail-closed，不猜位置。
- **显式迁移**：`/sync/v2/namespace` 的 `migrate-preview`/`migrate-apply` 复制旧 `/v2` 全部原始键到统一 `objects/`（含 chunks/history/密文，相对键不变），`manifest.json` 最后以条件写落盘并读回校验；旧 `/v2` 零删除。目标已有不同 v2 清单、不同字节对象或额外键时阻断不覆盖；相同字节对象跳过，中断后目标无 manifest 仍走旧位置，重新 preview 可续跑。迁移期间旧位置若仍被其他设备写入，apply 前重读旧 manifest 不一致会返回 `plan-changed`；建议迁移前所有设备停止写旧位置。统一与旧位置存在不同 v2 数据时不会自动合并。
- **WebDAV 深路径**：统一 base 首次写入时在配置根下逐级创建 `dsh-config-manager` 与 `objects` 集合（409 以 PROPFIND 确证），不越过配置根；旧位置只读不创建。真实坚果云/OSS/COS/MinIO 等服务的探测/条件写/建集合行为未在真机复验，由 provider 单测与假服务覆盖。
- **Gist / github-rest / rest**：Gist 的 v2 未启用，`/sync/v2/namespace` 返回 `unsupported`；github-rest/rest 不变。
- **判据**：`src/sync/v2/namespace/{cloud,migrate-cloud,api}.test.ts`、`src/sync/v2/engine/host-diff.test.ts`、`src/sync/v2/providers/{webdav-provider,observe-webdav,observe-s3}.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。
