# 插件数据（`pluginData`）进备份 / 进同步：证据与判据

> 规则与口径在 `docs/contracts/sync-channel-v1.md` §8 与 `docs/known-issues/known-limits.md` §28；
> 这里只放「为什么这么定、代码在哪一行、验过什么、没验什么」。
> 时间：2026-12-07 ｜ 基线 HEAD `c93ba609` ｜ 计划：`docs/plans/2026-12-07-plugin-data-sync/`

## 1 一句话现状

- **离线 CLI（`dcm backup`）已经收 `pluginData`**：T3 / T4 / T5 已落（`7b1fcb2e`、`c93ba609`）。
- **同步侧还没接**：`pluginData.syncOptIn` 仍是 `'off'`，`src/sync/**` 里搜不到任何 `pluginDataInclude`。
  同步版的四条语义（自己一份副本 / 自动同步不带 / 勾掉远端保留 / 64 MiB 硬上限）**全部是规划**。

## 2 用户已裁定的四条（决策，不是实现）

| # | 裁定 | 落点（计划里的字段） |
|---|---|---|
| D1 | 白名单**继承备份那份的键形与粒度**，但同步**存自己一份副本**，不与备份共用 | 同步侧新字段 `pluginDataInclude: string[]`；首启从备份 `includeItems.pluginData` 复制一次 |
| D2 | **自动同步不带**插件数据 | 与 `sessions` 同档（只有显式勾选的手动同步才带） |
| D3 | 勾掉某区域后**远端那份保留**，不加删除按钮 | 删除只走既有「跟随远端删除」开关 |
| D4 | 同步单包 **64 MiB 硬上限**，超限报码不静默缩 | 采集面收窄 + 写入前判体积 |

口诀：**备份与同步的两份白名单同形不同份** —— 同形是为了「备份勾过什么，同步首启直接沿用」；
不同份是为了「改备份不改变同步行为」（D1 的后半句）。

## 3 区域表从哪来：同一份扫描器，不手抄

这是「CLI 与 GUI 收录面不漂移」的唯一支点。

- 唯一实现：`src/core/plugin-data-declared.ts:131` 的 `scanDeclaredDataSourcesVia(read, profile, max)`，
  读取端口是 `:42` 的 `DeclaredReadPort = (relPath) => Promise<Uint8Array>`。
- GUI 侧包装：`:123` 的 `scanDeclaredDataSources(ctx)` = `scanDeclaredDataSourcesVia((rel) => ctx.fs.readFile(rel), ctx.profile)`。
- 离线侧直接传 `node:fs/promises`：`src/core/backup-plan.ts:396-398`。

为什么非抽端口不可：CLI 的硬约束是**绝不 import DSH 门面**（peer 缺失也要能跑），而
「哪些插件声明了哪些目录」这件事只能有一份实现。此前 `OFFLINE_EXCLUDED_SECTIONS` 把 `pluginData`
整条排除，理由写在 `src/core/backup-plan.ts:80-91` 的注释里（手抄区域表必然与注册表漂移）；
端口化之后那条理由消失，`pluginData` 才在 `:73` 进了 `OPT_IN_BACKUP_SECTIONS`。

## 4 归档命名带 root 段

- 契约：`plugin-data/<osHome|dshHome>/<relPath>/<file>`。
- 代码：`src/core/backup-plan.ts:516-545`，root 段拼在 `:538`；区域类型是 `:377-381` 的
  `PluginDataAreaTarget { root: 'osHome' | 'dshHome'; relPath; base }`。
- 成因：区域身份 = `root + relPath`。`osHome` = 系统主目录、`dshHome` = `$DSH_HOME`，
  两个根下的同名 `relPath`（例如插件都爱用 `.demo/data`）是**两个不同区域**；不带 root 会在包内撞名。
- 实测：`src/core/plugin-data-offline.test.ts:54-68` 用两个临时 home 造出同名 `.demo/data`，
  断言条目正好是 `plugin-data/osHome/.demo/data/a.json` 与 `plugin-data/osHome/.demo/secret/b.json`，
  且 `out.included` 含 `pluginData`。

## 5 三条边界：逐区域跳过并告警

`src/core/backup-plan.ts:391-427`（`resolvePluginDataAreas`）按顺序判：

| 顺序 | 判据 | 代码 | 告警键 |
|---|---|---|---|
| 1 | 白名单收窄（`includeItems` 给了集合，键不在其中） | `:408` | 无（用户自己的选择） |
| 2 | 根是 `absolute` → 不收 | `:409-413` | `core.backupPlan.pluginDataAbsoluteSkipped` |
| 3 | `envOverrides` 中任一环境变量被设置（非空）→ 不收 | `:414-422` | `core.backupPlan.pluginDataEnvOverridden` |
| 4 | 声明非法 → 只丢那一条 | `:399-401` | `core.backupPlan.pluginDataDropped`（带 `reason`） |

区域内部再筛一层（`:529`）：`isReservedInternalRel(norm) || isSensitivePluginFile(norm)` 命中即
`excluded += 1` 并跳过 —— 凭据 / 私钥 / `dsh-ssh.json` 这类整文件即秘密的文件，**即便区域被显式选中也不收**。
判据定义在 `src/core/backup-plan.ts:155`（`isSensitivePluginFile` = 文件名黑名单 ∪ 凭据形态）。

## 6 GUI 与 CLI 的收录面差异（故意如此）

| 面 | `absolute` | `envOverrides` 命中 | 依据 |
|---|---|---|---|
| GUI | 收（受限门面 `ctx.absoluteFsOf` + 逃逸校验） | 收（按环境值重定位后读） | `src/adapters/plugin-data.ts:375`、`:1326-1345`（`envPositionOf`） |
| 离线 CLI | 跳过 + 告警 | 跳过 + 告警 | `src/core/backup-plan.ts:409-422` |

差异成因：位置解析住在 adapter 里、要读 `HostContext`（`ctx.env` / `ctx.absoluteFsOf` / `process.platform`），
离线侧不复现它。**宁可少带并报，不猜一个位置** —— 猜错的后果是把 A 机器的数据写成 B 机器的路径。

顺带两条同族边界：`pluginAssets` 仍只走 GUI、`customData` 不进离线（`OFFLINE_EXCLUDED_SECTIONS`，
`src/core/backup-plan.ts:92`）。

## 7 CLI 参数与校验时机

| 参数 | 语义 | 代码 |
|---|---|---|
| `--sections pluginData` | 收该 profile 全部声明区域 | `src/core/backup-plan.ts:73`（进 `OPT_IN_BACKUP_SECTIONS`）、`:341-361`（`parseSectionsArg`） |
| `--include-items pluginData:<relPath>` | 区域级白名单；裸 `relPath` 自动补前缀 | `src/cli/index.ts:1368-1374` |
| 键形非法（含冒号但不以 `pluginData:` 开头） | **解析期**拒绝 | `src/cli/index.ts:415-417` |
| `--profile <name>` | 决定读哪个档案装的插件（缺省 `web`）；backup 自 `c93ba609` 起接受 | `src/cli/index.ts:133`（进 `VALUE_FLAGS`）、`:161`（`FLAG_ALLOWED_COMMANDS` 的 backup 一行）、`:146`（`BACKUP_REJECTED_FLAGS` 里**没有**它） |

**踩过的回归**（记录，防再犯）：`--profile` 一度被塞进 `BACKUP_ONLY_FLAGS`，等于「只有 backup 能用」，
把 `restore --profile` 全拒了（四例红）。正确做法是「不进 `BACKUP_ONLY_FLAGS`、从 `BACKUP_REJECTED_FLAGS` 移除、
加进 `FLAG_ALLOWED_COMMANDS` 的 backup 项」。

## 8 已验证 vs 未验证

**已验（本工作树可复跑）**

| 命令 | 覆盖 | 结果（2026-12-07 本轮实跑） |
|---|---|---|
| `node --test src/core/plugin-data-offline.test.ts tests/cli/flags-plugin-data.test.ts` | 六条：`--sections pluginData` 被接受 / 归档名带 root 段 / 白名单收窄 / backup 接受 `--sections pluginData` + `--include-items` / backup 接受 `--profile` / 非 `pluginData:` 键形被拒 | `tests 6 / pass 6 / fail 0`，exit 0 |
| `npm run typecheck` | 全仓类型 | 本轮未重跑（切片 1 落地时为 exit 0；本轮只碰 markdown） |

**未验（NOT VERIFIED，别在文档里写成已通过）**

1. **真机 `dcm backup --sections pluginData --include-items <relPath>`**：没在装了声明插件的真实 home 上跑过，
   因此「解包后 `plugin-data/<root>/…` 条目与 `manifest.sections.pluginData=true`」只有单测夹具证据，没有真机证据。
   复跑方式：`dcm backup --sections pluginData --profile web --dry-run` 先看清单（dry-run 零锁零写），确认区域非空后去掉 `--dry-run`。
2. **同步侧全部四条**（自己一份副本 / 自动同步不带 / 勾掉远端保留 / 64 MiB 上限）：代码不存在，**零证据**。
   可证事实只有「不支持」：`src/schema/section-registry.ts:406` 的 `syncOptIn: 'off'`，
   以及 `buildSyncSectionCatalog` 的过滤条件 `src/schema/section-catalog.ts:46`。

## 9 为什么今天不能把同步侧写成「已支持」

三条独立证据，任一条都足够：

1. 注册表 `pluginData.syncOptIn = 'off'`（`src/schema/section-registry.ts:406`）⇒ 分区不进同步目录。
2. `buildSyncSectionCatalog` 只放 `portable ∪ OPT_IN_SYNC_SECTIONS`（`src/schema/section-catalog.ts:46`），
   而 `OPT_IN_SYNC_SECTIONS` 由 `syncOptIn !== 'off'` 派生（`src/schema/section-registry.ts:518-524`）。
3. `src/sync/**` 里没有任何 `pluginDataInclude` 字段或解析（全仓检索为空）。

因此 `docs/contracts/sync-channel-v1.md` §8.5 一律按「规划中」写，落地后由接入方把该节改成契约并补实测。
