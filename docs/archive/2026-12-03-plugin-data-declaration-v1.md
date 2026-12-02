# 第三方插件数据目录声明（`dsh.dataDirs`）v1

> **已归档（2026-12-03）**：本文件描述的是 v1 声明格式，已被 `../contracts/plugin-data-declaration.md` 取代；写声明请看那份。

> **一句话**：插件在自己的 `package.json` 里写清楚「我的数据放在哪」，`dsh-config-manager` 就能在备份 / 换机 / 迁移时把这些数据一起带走。
>
> 状态：本仓已实现并上线的约定（2026-10-14 起）。字段形状仍是 v1，已有字段的含义不变。

## 1. 为什么需要它

用户换一台电脑时，希望把 DSH 的配置一起搬过去。DSH 自己的配置有三个固定位置（`settings.yaml`、`cordis.patch.yml`、profile 目录），这些我们都能找到。

**但插件自己的数据没有统一约定**，现实里至少三种形态：

- `~/.my-plugin/`（直接放系统主目录）
- `~/.dsh/my-plugin/`（放在 DSH 配置目录里）
- 由插件自己算出来的别的路径

工具不可能猜对每一个。以前的做法是维护一张「已知插件 → 已知目录」的内置表——插件一改路径，备份就**悄悄少一块**，而且往往很久以后才发现。

所以开了这条**声明通道**：插件自己说数据在哪，工具照着走。这样路径改了，声明跟着改，备份不会漏。

## 2. 声明位置与形状

声明写在**插件包根目录**的 `package.json` 里，放在 `dsh` 字段下（和 `dsh.bundle` / `dsh.client` 同级）。

### 最小例子（只有一个目录）

比如你的插件把数据都放在 `~/.my-plugin/`：

```json
{
  "name": "dsh-my-plugin",
  "dsh": {
    "dataDirs": [
      { "path": ".my-plugin" }
    ]
  }
}
```

这样就够了：`role` 不写默认是 `config`（配置类），工具会把它当成「该插件的配置数据」。

### 完整例子（配置 + 用户素材 + 缓存）

比如数据分三份：配置、用户上传的大文件、能重新生成的缓存：

```json
{
  "name": "dsh-my-plugin",
  "dsh": {
    "dataDirs": [
      {
        "path": ".my-plugin",
        "role": "config",
        "label": "插件设置",
        "env": ["MY_PLUGIN_DATA_DIR"],
        "exclude": ["cache", "downloads", "user-media"]
      },
      {
        "path": ".my-plugin/user-media",
        "role": "assets",
        "label": "用户上传的素材"
      }
    ]
  }
}
```

读法：

- 第一条：`~/.my-plugin/` 是配置；如果用户用 `MY_PLUGIN_DATA_DIR` 指到别处，这条就跳过（不按默认路径乱读）；目录里的 `cache/`、`downloads/` 永远不收集。
- 第二条：`~/.my-plugin/user-media/` 是用户自己的素材，进「资产」分区（体积大，默认不勾选）。
- `cache/` 在本例里被父条的 `exclude` 挡掉，所以整段不收集；反过来，想表达「这是缓存」而不想靠 `exclude` 时，单独声明一条 `role: "cache"` 就够（见下）。

**父子区域重叠要看角色**：每一条 `path` 都**独立地整棵递归收集**，路径以系统主目录为基准。子条与父条**同角色**时，同一分区内不会重复收录（保留最先命中的那条，并在导出告警里报重叠计数，见 §3）；子条写了**不同角色**（比如把 `user-media` 声明成 `assets`）才会让同一批文件在两个分区里各进一份 —— 那是跨分区的正常结果，不是包内重名条目。

要让子目录进**另一个分区**，就在父区域用 `exclude` 把子目录挖掉，再单独声明它 —— 上面例子里 `user-media` 同时出现在父区域的 `exclude` 和第二条里，就是这个意思。

**子目录想标成 `cache`，不需要父区域 `exclude`**：任何 `role: "cache"` 的区域都会自动成为一个「洞」，从比它更浅的父区域里整棵挖掉（`cacheHolesOf` `src/core/plugin-data-registry.ts:423`、`isUnderCacheHole` `:446`，判据是 root 相等 + 完整段边界）。收集侧与**导入侧**都跳过洞内路径（`src/adapters/plugin-data.ts:571` 收集、`:773` / `:877` 导入白名单与执行前复核）—— 导入时也不会把文件写回洞里。`exclude` 用来表达另一件事：「不想被标成 cache、但也别收」的目录（`downloads`、临时目录）。

### 字段

| 字段 | 必填 | 含义 | 常见写法 |
|---|---|---|---|
| `path` | 是 | **相对系统主目录（`~`）的路径**，用 `/` 分隔；文件、目录都行 | `.my-plugin`、`.my-plugin/config.json`、`.dsh/my-plugin` |
| `label` | 否 | 这条在导出选择器里的**显示名**（≤40 字符）。纯展示：不进单元 id、不参与冲突判定、不进包。没写就显示 home 相对路径（内置来源的显示名由工具按界面语言提供，不用你写） | `"壁纸设置"`、`"用户上传"` |
| `role` | 否 | 这条是**什么数据**：`config`（配置与轻量状态，默认）/ `assets`（体积大的用户数据）/ `cache`（可再生产物，不收） | `"config"` |
| `env` | 否 | 会**整体搬走**这个目录的**环境变量名**；变量设到别处时这条跳过并给原因 | `["MY_PLUGIN_DATA_DIR"]` |
| `exclude` | 否 | 仅目录用：区域内的哪些子路径**永远不收**（相对该目录） | `["cache", "tmp", "downloads"]` |
| `id` | 否 | 这条数据的**稳定身份**（`[a-z0-9][a-z0-9._-]{0,39}`，同一插件内唯一）。写了它，目录改名也不丢勾选状态；形状非法或重名会让**这一条**被丢弃并给原因 | `"wallpapers"` |
| `backup` | 否 | 这条数据**要不要随包带走**。**本版只有 `skip` 有实际效果**：`role: "cache"` 的区域永远不进包——`sectionOfRole`（`src/core/plugin-data-registry.ts:239`）只认 `config` / `assets`，`cache` 返回 `null`，`areaSection`（`:257`）因此恒为 `null`，写 `take` 也不生效；非法值（非 `skip`）按 `take` 处理（`parseDeclaredAreas` 里 `backup === 'skip' ? 'skip' : 'take'`，且只有 `skip` 会被写回区域对象 `:852`）。想把缓存也带走是 **v2 的计划**（`cache + take` 落资产分区，见 v2 契约 Q5），本版不支持 | `"skip"` |
| `include` | 否 | 只收这些**区域相对**子路径（前缀匹配），其余不收 —— 适合「一个大目录里只有一两个子目录值得备份」 | `["settings", "themes"]` |
| `required` | 否 | 标了它，这条数据在本机**一个文件都没有**时会在导出报告里点名（否则「本来没配」和「文件丢了」长得一样） | `true` |

### 三条容易踩的坑

1. **`path` 只写「相对系统主目录的那一段」**。三种写法都会被拒，但原因不同：`~/.my-plugin` —— 含 `~` 段（意图是家目录，拼出来却是 `<home>/~/.my-plugin`，静默收错位置比判非法更糟）；`C:/Users/me/.my-plugin` —— 盘符绝对路径；`/home/me/.my-plugin` —— 以 `/` 开头的绝对路径。逐条对照见 §5 速查表。
2. **不要写 `..`、不要留空段、也不要整段只写 `.`**：`..`、空段（`a//b`）、`.` 段（`a/./b`）都会被判非法（`normalizeHomeRel` 逐段检查，`src/core/plugin-data-registry.ts:294`）。
3. **`path` 用的是 `/`**（POSIX 风格）。Windows 上也写 `a/b`，不要写 `a\b`。

## 2.1 根是**系统主目录**，不是 DSH 的配置目录

这是最容易搞混的一点，先把两个概念分开：

| 说法 | 实际位置 | 举例（Windows / macOS） |
|---|---|---|
| **系统主目录**（`~`） | 当前用户的家目录 | `C:\Users\me` / `/Users/me` |
| **`$DSH_HOME`** | DSH 自己的配置根，**通常**是 `~/.dsh` | `C:\Users\me\.dsh` / `/Users/me/.dsh` |

`path` 相对的是**系统主目录**，所以：

- 数据在 `~/.my-plugin/` → 写 `".my-plugin"`
- 数据在 `~/.dsh/my-plugin/`（即 `$DSH_HOME` 里）→ 写 `".dsh/my-plugin"`（**仍然按系统主目录写**，不要写 `@$`，也不要写绝对路径）

为什么这么定？因为这类数据的真实位置本来就散在家目录各处（`~/.dsh-wallpaper-engine/`、`~/.mnemon/` …）。工具为这两个分区单独接了一扇「以系统主目录为根」的门；宿主版本太老、没提供这扇门时，**声明产生的区域什么都不读、什么都不写**，并在导出告警 / 导入计划里说明原因 —— 绝不会退回 `$DSH_HOME` 去读一个不存在的路径，把「放在别处」伪装成「没有数据」。

### 「我的数据在哪 → 我该怎么写」

| 你实际的数据位置 | `path` 写什么 |
|---|---|
| `~/.my-plugin/` | `".my-plugin"` |
| `~/.my-plugin/user-media/` | `".my-plugin/user-media"` |
| `~/.dsh/my-plugin/`（`$DSH_HOME/my-plugin/`） | `".dsh/my-plugin"` |
| `~/.config/my-plugin/`（Linux 习惯） | `".config/my-plugin"`（同样不写绝对路径） |
| 由环境变量决定、且没有默认值 | 先定一个默认位置再声明，并把变量名写进 `env` |
| 在系统主目录**之外**（如 `D:\data\…`） | 目前不支持：`path` 只能相对系统主目录 |

## 2.2 两种根、`@$` 保留前缀、同一物理目录只有一个来源

内部有**两种根**（工具自己用的概念，声明方不需要写）：

| `root` | 物理根 | 谁产生 |
|---|---|---|
| `osHome` | 系统主目录（`~`） | **每条声明产生的区域**；内置表里 `~/.xxx` 一类区域 |
| `dshHome` | `$DSH_HOME` | 内置表（`storages/…`、`bot/…`） |

**声明方不能指定 `root`**：`parseDeclaredAreas` 产出的区域恒为 `osHome`，它只校验 / 归一化路径文本、决定角色与环境变量。

### `$DSH_HOME` 内的路径怎么声明

仍然按「系统主目录相对」写。判定「这条声明是不是落在 `$DSH_HOME` 之内」由两个纯函数完成：

- `dshHomePrefixInOsHome(osHomeDir, dshHomeDir)` → `$DSH_HOME` 相对系统主目录的前缀（`~/.dsh` → `.dsh`；两根重合 → `''`；`$DSH_HOME` 在系统主目录之外或判不出 → `null`）。
- `dshHomeRelOfOsHomeRel(prefix, rel)` → 把声明路径换算成 `$DSH_HOME` 相对路径（**按段**比较：`.dshx/bot` 不算 `.dsh` 之内；Windows 大小写不敏感）。

换算结果只用于**重叠判定**，不改变该声明的根：`$DSH_HOME` 内的声明仍按 `osHome` 经主目录门面读取。

### 同一物理目录只能有一个来源（内置优先）

如果你的声明换算后**相等、或落在某个内置可收集区域的子树内**（`config` / `assets`），**内置优先**。判定走 `coveredBy` → `isRelWithin`（`src/core/plugin-data-registry.ts:576`、`:300`，按完整段边界比较），所以「声明在内置目录之下」也算命中，不只「同一个目录」；判定只看路径前缀，不看内置区域的 `excludeRel`。内置的 `cache` 不参与覆盖判定：`builtinCoverage`（`:560`）只收可收集角色——内置知道但不带走的数据，不该挡住你对同一路径的声明。

- 这条声明被丢弃，导出告警 / 调研信息里报 `adapter.pluginDataDeclaredShadowed`（包名 + 路径，不含文件内容）；
- 只丢命中的那几条，同一声明的其它区域照常生效。

例：内置表已把 `~/.dsh-wallpaper-engine/` 整棵子树收为 `config` 区域，所以你声明 `".dsh-wallpaper-engine"`、或它下面的任何子目录（如 `".dsh-wallpaper-engine/my-sub"`）都会被丢弃；而同一份声明里的 `".dsh/my-plugin"`（不在任何内置可收集区域内）照常生效。注意：覆盖判定只看路径前缀，**不看**内置区域的 `excludeRel` —— 内置 `exclude` 掉、实际不收集的子目录，也仍然算「已被内置覆盖」，不能靠 `exclude` 给它腾出声明空间。

### `@$` 是保留前缀（身份，不是路径）

- 以 `@$` 开头的 `path` **一律拒绝**（`reserved-prefix`），因为 `@$` 是工具内部给「`$DSH_HOME` 内文件」的身份标记（如 `@$bot`），不是让你写的路径。
- 它让「同一个 home 相对路径」和「`$DSH_HOME` 下的同路径」**不再互相冒充**；它**不承诺**跨版本可读（见 §4）。

## 3. 语义与保证

**用户能感知到的行为**

- **单元 = 区域**：每个区域在导出选择器里是一个可单独勾选的单元（id = `<分区>:<身份键>`，例如 `pluginData:@$bot`、`pluginAssets:.mnemon/data`），能看到文件数与体积。
- **显示名可以是人话**：写了 `label` 就显示它（悬停补上路径），没写就只显示 home 相对路径 —— 界面不会替你发明「数据目录 / 大文件」这类泛称。
- **默认不勾选**：`pluginData` / `pluginAssets` 两个分区都属 `defaultIncluded = false`，用户要显式勾选（并按区域选）。
- **缓存永不收录**：`role: "cache"` 与 `exclude` 命中的内容不进包 —— 备份不是缓存转储。
- **同一分区内不会重复收录**：多条区域重叠（父子声明、两个插件声明同一路径）时保留最先命中的那条，并在导出告警里报「有 N 个文件同时落在多条声明区域内」；去重发生在**分区内**（`src/adapters/plugin-data.ts:502-506` 的 `seen` 集合 + `:588-589` 的重叠告警），所以包内不会出现重名条目。**跨分区不去重**：同一物理文件如果既在 `pluginData` 又在 `pluginAssets` 的区域里（例如父条 `config`、子条 `assets`），它会各进一份 —— 那是两个分区各自的合法内容，不是重名。

**工具这边的纪律**

- **只读已安装的那份 `package.json`**：读 `profiles/<profile>/node_modules/<pkg>/package.json`；未安装 = 没有声明，不会去别处找。
- **写侧白名单有三类来源**：① 内置来源的区域；② 本机已安装插件的自述声明；③ **预留根** `$DSH_HOME/plugin-data/<pkg>/` —— 由 `reservedRootSources`（`src/core/plugin-data-registry.ts:681`）生成三条区域（根 `plugin-data/<pkg>` 为 `config` 且 `excludeRel: ['assets','cache']`、`…/assets` 为 `assets`、`…/cache` 为 `cache`），且只对**本 profile `dependencies` 里装了的包**、**磁盘上确实存在该目录**时才生成（`src/adapters/plugin-data.ts:216` 起的 `reservedSources`）。**包里的路径本身不构成授权**（恶意包不能借声明写到 home 的其他位置）。白名单之外一律在计划里判 Error、执行期零写入。
- **敏感值不因声明而放行**：区域里命中敏感文件名 / 敏感路径形状的条目在收集期就被剔除并计数，声明无法把凭据文件变成可备份内容。
- **不读内容**：按路径收集文件，不解析、不上传、不分析。

### 区域级失败 vs 来源级失败（两套口径，别混用）

代码里有两层入口，语义不同：

| 入口 | 一条坏区域的影响 | 用途 |
|---|---|---|
| `parseDeclaredAreas(pkg, manifest)`（**新口径**） | **区域级**：只把该条放进 `dropped`（`reason`：`not-an-object` / `reserved-prefix` / `invalid-path` / `invalid-id` / `duplicate-id`），其它区域照常返回；`dsh.dataDirs` 缺省 / 非数组 / 空数组 → 视为没声明 | 逐区域裁决，配合 §2.2 的重叠消解 |
| `scanDeclaredDataSources(ctx)`（**当前收集路径**） | **逐区域**：返回 `{ sources, dropped }`，坏的只丢那条并进 `dropped`，合法区域照常收集 | pluginData 与插件树共用这一份扫描 |

差别只在「一条坏区域是否连坐整条声明」。**当前收集路径已改为逐区域**（审计 A4）：写了一条非法 `path` 只丢那一条，同一声明的其它区域照常收集，导出告警会点名「哪个插件的哪条路径、因为什么原因被忽略」。旧包装 `parseDeclaredDataDirs` 保留只为冻结的历史签名，收集侧不再使用。

⇒ 自检仍建议每一条都写对：被拒的那一条会进导出告警，用户会看到「这个插件的某目录没带上」。

## 4. 版本与兼容

- **没写 / 写空**：`dataDirs` 缺省、不是非空数组 → 等价于没声明，绝不影响内置来源与其它声明。
- **`role` 不认识不是作废**：只认 `assets` / `cache`，其余（缺省、拼错）**静默回落 `config`**；`env` 里非字符串与**空串**逐项丢弃（`src/core/plugin-data-registry.ts:839-840`），`exclude` / `include` 里的非法项同样逐项丢弃，不影响该条目。环境变量被设成空值或纯空白等于「没设」，该区域**不跳过**、照常按默认路径读（`src/adapters/plugin-data.ts:439` 的 `envOverrideOf`）。
- **删掉声明只等于「不再自动识别」**：不影响插件自身运行。
- **未来字段只做追加**，已有字段含义不变。
- **本版（数据来源扩展）版本零变更**：`package.json` / `PLUGIN_VERSION` / `compat-matrix.md` 与各分区载荷的 `version` 全部保持原值（`SECTION_DATA_VERSION = 1`），`bundle-format-v1.md` 的 schema 不动。
  - 「第三方插件数据」是**文件类分区**：包里没有它的 JSON 载荷，接收侧重建 `{version:1, files}` 时给出 `version`。
  - 反向兼容是**逐条路径裁决**，不是整包拒收：0.13 导入本批产出的包时，`@$/…` 与 `plugin-data/<pkg>/…` 逐条判 `adapter.pluginDataPathNotAllowed`，**不落盘、不覆盖**，这些路径上的数据因此不会恢复；同一分区里普通主目录相对路径的条目在 0.13 仍按老规则处理，其它分区照常导入。
  - `@$` 只是**本版内部**的身份标记，不承诺跨版本可读。

## 5. 速查：这些声明会被怎么处理

| 你写的 | 结果 | 原因 |
|---|---|---|
| `".my-plugin"` | ✅ 生效（`config`） | 系统主目录相对路径 |
| `".my-plugin"` + `id: "main"` | ✅ 生效；改名后勾选状态仍跟着走 | 稳定身份优先于路径 |
| `".my-plugin"` + `backup: "skip"` | ✅ 保留声明但不进包 | 与 `role` 正交 |
| `".my-plugin"` + `include: ["settings"]` | ✅ 只带 `settings/` 下的文件 | 区域相对前缀 |
| `".my-plugin"` + `required: true`（本机没有） | ⚠️ 照常导出，但报告里点名这条 | 不阻塞导出 |
| `include` 写成绝对路径或含 `..` | ⚠️ 只丢这一项，其余照收 | 与 `exclude` 同口径过滤 |
| `id` 形状非法 / 同一个插件里重复 | ❌ 丢弃**这一条**并给原因 | 身份是勾选状态的锚，不能静默改名 |
| `".my-plugin"` + `role: "assets"` | ✅ 生效，进资产分区 | 角色合法 |
| `".my-plugin"` + `role: "Cache"`（大小写错） | ⚠️ 生效但按 `config` | 不认识的角色静默回落 |
| `"~/.my-plugin"` | ❌ 丢弃这一条 | 含 `~` 段：意图是家目录，拼出来却是 `<home>/~/.my-plugin`，静默收错位置比判非法更糟 |
| `"C:/Users/me/.my-plugin"` | ❌ 丢弃这一条 | 盘符路径不允许 |
| `".my-plugin/../other"` | ❌ 丢弃这一条 | 含 `..` |
| `"@$bot"` | ❌ 丢弃这一条 | `@$` 是保留身份前缀 |
| `".dsh-wallpaper-engine"` 或它下面的子目录（如 `".dsh-wallpaper-engine/my-sub"`） | ⚠️ 丢弃这一条并告警 | 内置优先；覆盖判定含**整棵子树**，且不看内置区域的 `excludeRel` |
| `"a//b"` | ❌ 丢弃这一条 | 含空段 |
| 父 `.my-plugin` 与子 `.my-plugin/user-media` 都声明（父未 `exclude` 它，子条同角色 `config`） | ⚠️ 同一分区内去重：只收一份，保留最先命中的那条 + 告警 | 去重按分区（`src/adapters/plugin-data.ts:502-506`），包内不允许重名条目 |
| 同上，但子条写 `role: "assets"` | ⚠️ 两个分区各收一份（配置 + 资产） | 两个分区独立收集，**跨分区不去重** |
| 子目录只想标成缓存：父区域没 `exclude` 它，单独声明 `{ "path": ".my-plugin/cache", "role": "cache" }` | ✅ 生效：父区域里这块被自动挖掉 | `cacheHolesOf` 把 cache 区域变成洞，收集与导入两侧都跳过（§2 父子重叠段） |
| `{ "path": ".my-plugin/cache", "role": "cache", "backup": "take" }` | ❌ 仍不进包 | `sectionOfRole('cache')` 返回 `null`，`backup: "take"` 本版不生效；v2 才计划支持 |
| `path` 拼错但同一声明的其它条合法 | ⚠️ 只丢那一条并点名，其它条照收 | 逐区域（审计 A4），见 §3 |
| `label` 为空 / 超 40 字符 / 含换行 | ⚠️ 只丢这个显示名，区域照常生效 | 显示名只影响文案，坏形状不被放大成「声明失败」 |

**自查命令（维护者本地）**：装好本插件 → 设置页导出 → 预览里的「第三方插件数据」；或 `dcm export` 看报告里的 `pluginData` 区域与告警（`pathInvalid` / `declaredShadowed` / `envOverridden` 等，不会静默）。
