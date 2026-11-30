# 第三方插件数据目录声明（`dsh.dataDirs`）v1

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
        "env": ["MY_PLUGIN_DATA_DIR"],
        "exclude": ["cache", "downloads", "user-media"]
      },
      {
        "path": ".my-plugin/user-media",
        "role": "assets"
      }
    ]
  }
}
```

读法：

- 第一条：`~/.my-plugin/` 是配置；如果用户用 `MY_PLUGIN_DATA_DIR` 指到别处，这条就跳过（不按默认路径乱读）；目录里的 `cache/`、`downloads/` 永远不收集。
- 第二条：`~/.my-plugin/user-media/` 是用户自己的素材，进「资产」分区（体积大，默认不勾选）。
- `cache/` 不需要单独声明成一条区域 —— 它已经在第一条的 `exclude` 里，整段不收集。

**父子区域不要重叠**：每一条 `path` 都会被**独立地整棵递归收集**，路径以系统主目录为基准，彼此之间不去重。所以「父目录声明一次、再把它的子目录按别的 `role` 声明一次」会让同一批文件被收两遍（一份进配置分区、一份进资产分区），`role` 反而失去意义。

要换分类，就得在父区域用 `exclude` 把子目录挖掉，再单独声明它 —— 上面例子里 `user-media` 同时出现在父区域的 `exclude` 和第二条里，就是这个意思。同理，想让某个子目录被标成 `cache`，也要先在父区域 `exclude` 掉它；只写 `"role": "cache"` 而不挖洞，父区域照样会把它收进配置分区。

### 字段

| 字段 | 必填 | 含义 | 常见写法 |
|---|---|---|---|
| `path` | 是 | **相对系统主目录（`~`）的路径**，用 `/` 分隔；文件、目录都行 | `.my-plugin`、`.my-plugin/config.json`、`.dsh/my-plugin` |
| `role` | 否 | 这条是**什么数据**：`config`（配置与轻量状态，默认）/ `assets`（体积大的用户数据）/ `cache`（可再生产物，不收） | `"config"` |
| `env` | 否 | 会**整体搬走**这个目录的**环境变量名**；变量设到别处时这条跳过并给原因 | `["MY_PLUGIN_DATA_DIR"]` |
| `exclude` | 否 | 仅目录用：区域内的哪些子路径**永远不收**（相对该目录） | `["cache", "tmp", "downloads"]` |

### 三条容易踩的坑

1. **`path` 不是绝对路径**。写 `~/.my-plugin`、`C:/Users/me/.my-plugin`、`/home/me/.my-plugin` 都会被拒 —— 只写相对系统主目录的那一段（`.` 开头）。
2. **不要写 `..`**，也不要留空段（`a//b`）。含 `..` 或空段的声明会被判非法。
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

如果你的声明换算后**和内置可收集区域**（`config` / `assets`；内置的 `cache` 不参与）是同一个目录，**内置优先**：

- 这条声明被丢弃，导出告警 / 调研信息里报 `adapter.pluginDataDeclaredShadowed`（包名 + 路径，不含文件内容）；
- 只丢命中的那几条，同一声明的其它区域照常生效。

例：内置表已收录 `~/.dsh-wallpaper-engine/`，你再声明 `".dsh-wallpaper-engine"` → 这条被丢弃；但同一份声明里的 `".dsh-wallpaper-engine/user-media"`（未被内置收录）仍然生效。

### `@$` 是保留前缀（身份，不是路径）

- 以 `@$` 开头的 `path` **一律拒绝**（`reserved-prefix`），因为 `@$` 是工具内部给「`$DSH_HOME` 内文件」的身份标记（如 `@$bot`），不是让你写的路径。
- 它让「同一个 home 相对路径」和「`$DSH_HOME` 下的同路径」**不再互相冒充**；它**不承诺**跨版本可读（见 §4）。

## 3. 语义与保证

**用户能感知到的行为**

- **单元 = 区域**：每个区域在导出选择器里是一个可单独勾选的单元（id = `<分区>:<身份键>`，例如 `pluginData:@$bot`、`pluginAssets:.mnemon/data`），能看到文件数与体积。
- **默认不勾选**：`pluginData` / `pluginAssets` 两个分区都属 `defaultIncluded = false`，用户要显式勾选（并按区域选）。
- **缓存永不收录**：`role: "cache"` 与 `exclude` 命中的内容不进包 —— 备份不是缓存转储。

**工具这边的纪律**

- **只读已安装的那份 `package.json`**：读 `profiles/<profile>/node_modules/<pkg>/package.json`；未安装 = 没有声明，不会去别处找。
- **写侧白名单**：导入时只有「内置来源的区域」与「本机已安装插件声明的区域」下的路径允许写；**包里的路径本身不构成授权**（恶意包不能借声明写到 home 的其他位置）。白名单之外一律在计划里判 Error、执行期零写入。
- **敏感值不因声明而放行**：区域里命中敏感文件名 / 敏感路径形状的条目在收集期就被剔除并计数，声明无法把凭据文件变成可备份内容。
- **不读内容**：按路径收集文件，不解析、不上传、不分析。

### 区域级失败 vs 来源级失败（两套口径，别混用）

代码里有两层入口，语义不同：

| 入口 | 一条坏区域的影响 | 用途 |
|---|---|---|
| `parseDeclaredAreas(pkg, manifest)`（**新口径**） | **区域级**：只把该条放进 `dropped`（`reason`：`not-an-object` / `reserved-prefix` / `invalid-path`），其它区域照常返回；`dsh.dataDirs` 缺省 / 非数组 / 空数组 → 视为没声明 | 逐区域裁决，配合 §2.2 的重叠消解 |
| `parseDeclaredDataDirs(pkg, manifest)`（**旧契约，冻结**） | **来源级**：`dropped` 非空 → 整条返回 `null`，该插件本次完全不被识别 | 历史签名，仍有调用方在用（`src/adapters/plugin-data-declared.ts` 的 `scanDeclaredDataSources`） |

差别只在「一条坏区域是否连坐整条声明」。**当前收集路径仍走旧包装**，所以此刻的**实际行为是来源级**：写了一条非法 `path`，该插件本次整体不被识别（而不是只少一个区域）。

⇒ 自检请按**最严格**那套：宁可不写，也不要写一条会被拒的 `path` 去连坐其它区域。

## 4. 版本与兼容

- **没写 / 写空**：`dataDirs` 缺省、不是非空数组 → 等价于没声明，绝不影响内置来源与其它声明。
- **`role` 不认识不是作废**：只认 `assets` / `cache`，其余（缺省、拼错）**静默回落 `config`**；`env` / `exclude` 里的非字符串项**逐项丢弃**，不影响该条目。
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
| `".my-plugin"` + `role: "assets"` | ✅ 生效，进资产分区 | 角色合法 |
| `".my-plugin"` + `role: "Cache"`（大小写错） | ⚠️ 生效但按 `config` | 不认识的角色静默回落 |
| `"~/.my-plugin"` | ❌ 丢弃这一条 | 绝对路径不允许 |
| `"C:/Users/me/.my-plugin"` | ❌ 丢弃这一条 | 盘符路径不允许 |
| `".my-plugin/../other"` | ❌ 丢弃这一条 | 含 `..` |
| `"@$bot"` | ❌ 丢弃这一条 | `@$` 是保留身份前缀 |
| `".dsh-wallpaper-engine"`（已被内置收录） | ⚠️ 丢弃这一条并告警 | 内置优先，避免同一目录两个来源 |
| `"a//b"` | ❌ 丢弃这一条 | 含空段 |
| 父 `.my-plugin` 与子 `.my-plugin/user-media` 都声明（父未 `exclude` 掉它） | ⚠️ 同一文件被收两遍 | 每个 `path` 独立整棵递归，区域之间不去重 |
| 子目录只想标成缓存：父区域没 `exclude` 它 | ❌ 不起作用 | `role: "cache"` 不负责从父区域里剔除 |
| `path` 拼错但同一声明的其它条合法 | ⚠️ 当前**整条声明**都不识别 | 收集路径仍走旧包装（来源级），见 §3 |

**自查命令（维护者本地）**：装好本插件 → 设置页导出 → 预览里的「第三方插件数据」；或 `dcm export` 看报告里的 `pluginData` 区域与告警（`pathInvalid` / `declaredShadowed` / `envOverridden` 等，不会静默）。
