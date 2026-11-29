# 第三方插件数据目录声明（`dsh.dataDirs`）v1

> 状态：**本仓实现并已落地的约定**（2026-10-14）。它是「让别的插件也能被配置管理器迁移」的钩子：
> 插件在自己的 `package.json` 里声明数据目录，配置管理器的「第三方插件数据」分区自动识别。
>
> **2026-11-29 修订**（声明形状仍是 v1，已有字段含义不变）：补 §2.2 的两种根（`osHome` / `dshHome`）与
> `@$` 保留前缀、§3 的「区域级失败 / 来源级失败」区别，并把 §4 的版本部分改写为**零变更**（本批不动任何版本号）。

## 1. 为什么需要它

DSH 的配置有三个权威存储（`settings.yaml`、`cordis.patch.yml`、profile 目录），但**插件自己的数据目录没有统一约定**：
现实里散落在 `~/.dsh-<name>/`、`~/.<name>/`、`~/.dsh/<name>/` 三种形态，位置只有插件自己知道。
配置管理器因此把「已知插件」写成内置来源表（`src/core/plugin-data-registry.ts`），并为**未知插件**提供本条声明通道。

## 2. 声明位置与形状

声明写在插件包根目录的 `package.json` 的 `dsh` 字段下（与 `dsh.bundle` / `dsh.client` 同级）：

```json
{
  "name": "dsh-my-plugin",
  "dsh": {
    "dataDirs": [
      { "path": ".my-plugin", "role": "config", "env": ["MY_PLUGIN_DATA_DIR"], "exclude": ["cache", "bin"] },
      { "path": ".my-plugin/uploads", "role": "assets", "env": ["MY_PLUGIN_DATA_DIR", "MY_PLUGIN_UPLOAD_DIR"] }
    ]
  }
}
```

### 字段

| 字段 | 必填 | 含义 |
|---|---|---|
| `path` | 是 | **系统主目录（`~`）相对 POSIX 路径**（文件或目录）。绝对路径、盘符路径（`C:/…`）、含 `..` 或空段的值 → 该**区域**被丢弃（区域级失败，见 §3），同一声明的其余区域照常生效。以 `@$` 开头 → 命中保留前缀，同样丢弃该区域（理由见 §2.2） |
| `role` | 否 | `"config"`（缺省）＝配置与轻量状态 → 进 `pluginData` 分区；`"assets"` ＝大体积用户数据 → 进 `pluginAssets` 分区；`"cache"` ＝可再生产物，**两个分区都不进**，只在调研信息里出现 |
| `env` | 否 | 会**整体搬走**该区域的环境变量名（字符串数组）。变量存在、且取值展开后**不等于该区域的默认绝对路径** → 该区域**跳过并报码**，绝不按默认位置读（等价写法不算覆盖：设成默认值不会让区域消失） |
| `exclude` | 否 | 仅目录区域：永不收集的**区域相对**子路径（如 `cache`），防止把可再生产物打进备份 |

## 2.1 根是**系统主目录**，不是 DSH 的配置目录

`path` 相对的是**系统主目录**（Windows = `%USERPROFILE%`，macOS/Linux = `$HOME`），因为这类数据的事实位置就在那里
（`~/.dsh-wallpaper-engine/`、`~/.mnemon/` …），而 DSH 的配置根是 `$DSH_HOME`（通常是 `~/.dsh`）—— **两者是不同的根**。

配置管理器为这两个分区单独接了一扇**以系统主目录为根**的文件门面；宿主没提供它（旧版本宿主）时，
**声明产生的 `osHome` 区域**什么都不读、什么都不写，并在导出告警/导入计划里如实说明原因（绝不退回 `$DSH_HOME` 去读一个不存在的路径，
那会把「放在别处」伪装成「没有数据」）。内置来源里那些 `dshHome` 区域（`storages/…`、`bot/…`）不受此限：它们走 `$DSH_HOME` 门面。

## 2.2 两种根、`@$` 保留前缀、同一物理目录只有一个来源

声明能写的只有**系统主目录相对路径**（§2.1），但区域在内部有**两种根**（`PluginDataArea.root`，
`src/core/plugin-data-registry.ts` 的 `PluginDataRoot`）：

| `root` | 物理根 | 谁产生 |
|---|---|---|
| `osHome` | 系统主目录（宿主提供的主目录门面） | **声明产生的每一条区域**；内置来源里 `~/.xxx` 类区域 |
| `dshHome` | `$DSH_HOME`（宿主已解析，经 `$DSH_HOME` 门面访问） | 内置来源（`storages/…`、`bot/…`） |

**声明方不能指定 `root`**：`parseDeclaredAreas` 产出的区域恒为 `osHome`（它只校验并归一化路径文本、决定角色与环境变量，不改变根的归属），
根由「这条路径物理上落在哪」决定，不由声明文本决定。

### `$DSH_HOME` 内的路径怎么声明

仍按 **OS 相对写法**：`$DSH_HOME` 是 `~/.dsh`、某插件的数据在 `~/.dsh/foo/`，就写 `".dsh/foo"`。
**不要写绝对路径，也不要写 `@$`** —— 前者被 §2 拒收，后者是保留前缀（下一节）。

判定「这条声明是否落在 `$DSH_HOME` 之内」由两个纯函数完成（`src/core/plugin-data-registry.ts`）：

- `dshHomePrefixInOsHome(osHomeDir, dshHomeDir)` → `$DSH_HOME` 相对系统主目录的前缀（`~/.dsh` → `.dsh`；两根重合 → `''`；`$DSH_HOME` 在系统主目录之外或判不出 → `null`）。
- `dshHomeRelOfOsHomeRel(prefix, rel)` → 把声明路径换算成 `$DSH_HOME` 相对路径（**段边界**比较：`.dshx/bot` 不算 `.dsh` 之内；Windows 大小写不敏感）。

换算结果只用于**重叠判定**，不改变该声明的根：`$DSH_HOME` 内的声明仍按 `osHome` 经主目录门面读取，
只是「它和某个内置 `dshHome` 区域是不是同一个物理目录」这件事现在可判定了。

### 同一物理目录只能有一个来源（内置优先）

声明换算后与**内置可收集区域**（`config` / `assets`；内置 `cache` 不参与）落在同一目录时，内置优先：

- 该条声明区域被**丢弃**，并在导出告警/调研信息里报 `adapter.pluginDataDeclaredShadowed`（包名 + 路径，不含文件内容）。
- 只剥命中的那几条：同一声明的其它区域照常生效。
- 前缀判不出（`null`）时不做换算，只按字面 OS 路径比较 —— **不猜**。

理由：同一批文件若被两个来源同时认领，导出会出现两份副本、导入则可能对同一路径产生两条互相打架的计划项。

### `@$` 是保留前缀（身份，不是路径）

`@$` 是本仓库内部的**身份前缀**，不是给插件用的目录名，也不接受第三方解释：

- **单元身份**（`areaKey`）：`osHome` 区域 = `<rel>`；`dshHome` 区域 = `@$` + `<rel>`（例：`@$bot`）。
- **包内引用**（`encodeRootRef`）：`osHome` = `<rel>`；`dshHome` = `@$/` + `<rel>`（例：`@$/bot`）。解码 `splitRootRef` **只接受** `@$/rel`；`@$foo`、裸 `@$`、含反斜杠、`..` 等一律返回 `null`（不剥前缀猜根）。
- 因此**声明里的 `path` 以 `@$` 开头一律拒绝**：`parseDeclaredAreas` 记 `dropped[].reason = 'reserved-prefix'`，整条区域丢弃，不剥前缀、不改写、不回退。

**理由 = 身份碰撞**：`@$/…` 的含义固定为「`$DSH_HOME` 下的某个区域」，且它是包内引用与单元 id 的唯一根标记。
若外部声明也能造出这个形状，一个恶意或写错的包就能让包内条目指向另一棵根、或顶替内置区域的身份 ——
声明通道因此对这一前缀没有解释权（`src/core/plugin-data-registry.ts` 的 `splitRootRef` 与 `parseDeclaredAreas` 两处各自拒绝，任一处漏掉都能被绕过）。

## 3. 语义与保证

- **单元 = 区域**：每个区域在导出选择器里是一个可单独勾选的单元（id = `<分区>:<身份键>`，身份键见 §2.2：`osHome` 区域是路径本身，`dshHome` 区域带 `@$` 前缀，如 `pluginData:@$bot`），可以看到文件数与体积。
- **默认不勾选**：两个分区都属 `defaultIncluded = false`；用户显式勾选且按区域选择。
- **缓存永不收录**：`role: "cache"` 与 `exclude` 命中的内容不进包 —— 备份不是缓存转储。
- **读取口径**：只读**当前 profile 实际安装**的那份 `package.json`（`profiles/<profile>/node_modules/<pkg>/package.json`）；未安装 = 无声明，不会去别处找。
- **写侧白名单**：导入时只有「内置来源的区域」与「本机已安装插件声明的区域」下的路径允许写；包里的路径本身**不构成授权**（恶意包不能借此写到 home 的其他位置）。白名单之外的一律在计划里判 Error、执行期零写入。
- **敏感值不因声明而放行**：区域里命中敏感文件名/敏感路径形状的条目在收集期就被剔除并计数，声明无法把凭据文件变成可备份内容。

### 区域级失败 vs 来源级失败（两套口径，别混用）

`src/core/plugin-data-registry.ts` 里有两层入口，语义不同：

| 入口 | 一条坏区域的影响 | 用途 |
|---|---|---|
| `parseDeclaredAreas(pkg, manifest)`（**新口径**） | **区域级**：只把该条放进 `dropped`（带 `reason`：`not-an-object` / `reserved-prefix` / `invalid-path`），同一声明的其它区域照常返回；形状不认识（`dsh.dataDirs` 缺省、非数组、空数组）→ 视为没声明 | 逐区域裁决，配合 §2.2 的重叠消解 |
| `parseDeclaredDataDirs(pkg, manifest)`（**旧契约，冻结**） | **来源级**：`dropped` 非空 → 整条返回 `null`，该插件本次完全不被识别 | 历史签名，仍有调用方在用（`src/adapters/plugin-data-declared.ts` 的 `scanDeclaredDataSources`） |

两者的差别只在「一条坏区域是否连坐整条声明」。**当前收集路径仍走旧包装**，所以此刻的**观测行为是来源级**：
某插件写了一条非法 `path`，它本次整体不被识别（而不是只少一个区域）。新口径已经实现并有单测
（`src/core/plugin-data-registry.test.ts` 的 `parseDeclaredAreas` 用例），但**尚未接进收集路径** ——
在接线完成前，第三方插件应按「**最严格**」的那套自检：宁可不写，也不要写一条会被拒的 `path` 连坐其它区域。

## 4. 版本与兼容

- 数组缺省 / `dataDirs` 不是非空数组 → **没有声明**（等价于没声明），绝不影响内置来源与其它声明。
- **区域级 vs 来源级按 §3 的表读**：新口径逐条丢弃、其余生效；旧包装（当前收集路径）任一区域非法即整条 `null`。原文里「整条声明作废」是旧包装的历史语义，**不是**声明格式本身的规则。
- **`role` 不认识不是作废**：只认 `assets` / `cache`，其余（缺省、拼错）**静默回落 `config`**；`env` / `exclude` 里的非字符串项**逐项丢弃**，不影响该条目。
- 该约定是**附加**信息：删掉 `dsh.dataDirs` 只等于「配置管理器不再自动识别该插件的数据」，不影响插件自身运行。
- 未来字段只做**追加**语义；已有字段的含义不改变。
- **本批（A/B/C 数据来源扩展）版本零变更**：`package.json` / `PLUGIN_VERSION` / `compat-matrix.md` 与各分区载荷的 `version` 全部保持原值（`SECTION_DATA_VERSION = 1`），《bundle-format-v1.md》的 schema 也不动。
  - 「第三方插件数据」是**文件类分区**：包里没有它的 JSON 载荷，`version` 由接收侧在重建 `{version:1, files}` 时给出（《bundle-format-v1.md》的「两类分区的落盘形态差异」与「已知分区内的未知字段」两节）。因此新增的 `@$/…` 与 `plugin-data/<pkg>/…` 条目**不构成跨版本闸门**，也不改变任何分区载荷的版本号。
  - 反向兼容是**逐条路径裁决**，不是整包拒收：0.13 导入本批产出的包时，`@$/…` 与 `plugin-data/<pkg>/…` 逐条判 `adapter.pluginDataPathNotAllowed`，**不落盘、不覆盖**，这些路径上的数据因此不恢复（同一分区里普通主目录相对路径的条目在 0.13 仍按老规则处理）；包里其余分区照常按各自规则导入（判据与边界 → `docs/known-issues/known-limits.md` 的「0.13 无法恢复第三方插件数据」一节）。
  - `@$` 只是**本版内部**的身份标记：它让「同一个 home 相对路径」与「`$DSH_HOME` 下的同路径」不再互相冒充，但**不承诺**跨版本可读 —— 0.13 会把它们判成不允许的路径（见上一条）。
