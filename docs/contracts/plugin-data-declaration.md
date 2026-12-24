# 插件数据目录声明 `dsh.dataDirs`

> **语言 / Language**：中文 | [English](./plugin-data-declaration.en.md)
>
> **协议版本：当前支持 `dsh.dataDirsVersion = 1` 与 `2`**。协议版本与 DSH 软件版本独立治理：未写 `dsh.dataDirsVersion` 时默认按 `1` 解释，v1 行为保持不变；`2` 在 v1 基础上新增 `root` 字段（`osHome` / `dshHome`）。未知版本会被宿主与离线校验器明确拒绝（错误码 `unsupported-protocol-version`）。
>
> **状态区分**：本文档严格区分 **Stable（MVP 已稳定支持）**、**Limited（已有实现但存在明确限制）**、**Future（当前版本暂缓，未实现）**，详见第 7 节「能力矩阵」与第 8 节「暂缓能力与未来扩展」。
>
> **主目录外路径说明**：`allowOutsideHome: true` 指向主目录之外的合法非禁区目录时，宿主会为每个声明区域构造栅栏收敛在该目录内的受限文件通道，支持端到端导出、恢复、导入前快照与回滚；系统目录/盘根/主目录上级/符号链接根一律拒绝，跨机恢复若目标机解析路径不同则整块拒绝（0 字节写入）。旧宿主未提供该通道时仍安全跳过并报码，绝不退回主目录。
>
> 这篇文档写给**写 `package.json` 的插件作者**：告诉你每个字段怎么填、填错会看到什么、几个字段一起写时谁说了算。

## 1. 三分钟上手

声明写在插件 `package.json` 的 `dsh.dataDirs` 里，是一个数组，每个元素描述**一个目录或一个文件区域**；同级还支持可选的协议版本字段 `dsh.dataDirsVersion`（当前支持整数 `1` 与 `2`，省略时默认按 `1` 解释）。路径默认相对用户主目录（Windows 的 `C:/Users/你`，macOS 的 `/Users/你`），用 `/` 分隔；v2 可在区域上写 `"root": "dshHome"` 改为相对 DSH 家目录（`$DSH_HOME`，默认通常是 `~/.dsh`）解析。

> **用户自定义数据（issue #179）** 使用同一份 `dsh.dataDirs` 协议与同一个解析/校验器，规则存放在 `$DSH_HOME/dsh-config-manager/custom-data.json` 的 `rules[]` 数组里（多规则版：`{ rules: [{ id, name, dataDirsVersion?, dataDirs }] }`，规则元数据与跨规则约束见 `docs/contracts/custom-data.md`），归属固定为 `customData` 分区；`role` 只作展示，`config` 与 `assets` 都进入该分区，`cache` 与 `backup: 'skip'` 仍不采集。文件/目录同形的语义与插件声明一致。
>
> **直接写绝对路径（v2）**：顶层区域可以写绝对 `path`，但必须同时写 `allowOutsideHome: true` 与固定 `id`（图形化手选主目录外目录即生成这种规则）；系统禁区/盘根仍被拒绝，运行时仍走受限绝对路径通道与跨机路径校验。这是对「写死绝对路径要额外开关」的落地；子区域不允许直接写绝对路径（请用 `resolve`/`env`）。

下面三个例子都可以整段粘进 `package.json`（JSON 不能写注释，说明都放在代码块外面）。

### 例 A：最简单的单目录

```json
{
  "dsh": {
    "dataDirs": [
      {
        "path": "AppData/Local/MyPlugin/themes",
        "label": "主题",
        "role": "assets"
      }
    ]
  }
}
```

**这样写会发生什么**：DSH 在**用户手动导出**或**定时备份手动勾选对应分区/区域**时只收 `~/AppData/Local/MyPlugin/themes` 这一个目录（含子目录）里的文件，放进"插件资源"一类；界面和备份报告里显示成"主题"。自动/定时备份的默认模式不包含插件数据分区（不自动带上任何插件目录），用户可在定时备份的分区树中按需勾选整分区或指定某个插件数据区域。恢复时写回同一位置；目录不存在且未标 `required: true` 时静默跳过，不报错。

### 例 B：目录会被环境变量搬走，且有敏感文件要排除

```json
{
  "dsh": {
    "dataDirs": [
      {
        "path": "AppData/Roaming/MyPlugin",
        "label": "MyPlugin",
        "role": "config",
        "env": ["MYPLUGIN_HOME"],
        "exclude": ["workshop-credentials.json", "*.log", "diag", "**/tmp/**"]
      }
    ]
  }
}
```

**这样写会发生什么**：先看环境变量 `MYPLUGIN_HOME` 有没有设、是不是非空——设了就去它指向的目录收文件，没设就用上面的 `path`。`workshop-credentials.json`（不含通配符的普通名称）按区域根下的相对路径精确匹配，不会进包（若要匹配任意层级的同名文件，应写 `**/workshop-credentials.json`）；`*.log`（不含 `/` 且包含通配符）按文件名在任意层级都不进包；区域根下的 `diag` 整个目录不进包（不会误伤 `nested/diag`）；`**/tmp/**` 匹配任意层级的 `tmp` 目录及其子树。设了变量但目录不存在时，这次收集跳过（不会去翻默认目录凑数）。

### 例 C：一个大目录，里面几个子目录要单独算（嵌套 `children`）

```json
{
  "dsh": {
    "dataDirsVersion": 1,
    "dataDirs": [
      {
        "path": "AppData/Roaming/wallpaper-engine",
        "label": "Wallpaper Engine",
        "role": "config",
        "id": "main",
        "children": [
          {
            "path": "projects",
            "label": "创意工坊项目",
            "role": "assets"
          },
          {
            "path": "media",
            "label": "媒体库",
            "role": "assets",
            "id": "media",
            "resolve": { "from": "AppData/Roaming/wallpaper-engine/config.json", "key": "mediaPath" },
            "allowOutsideHome": true
          },
          {
            "path": "cache",
            "label": "缓存",
            "role": "cache"
          }
        ]
      }
    ]
  }
}
```

**这样写会发生什么**：整个 wallpaper-engine 目录按"配置"收；`projects`、`media` 两个子目录按"资源"单独收，界面上它们也能各自被勾选；`cache` 声明成缓存，它自身**不进配置/资源备份**。**父子所有权扣除是 v1 固定协议语义（不可关闭）**：父目录自动跳过所有 `children`（包括 `projects`、`media`、`cache` 以及 `backup: "skip"` 子区域）覆盖的子树，扫描期直接剪枝，无需父区域手写 `exclude`，避免同一份文件跨分区重复备份（见 5.3/5.4）。**位置随父，策略独立**：父级 `role`、`backup`、`include`、`exclude`、`required` 只作用于父级扣除子区域后的自有文件，一律不向下继承——因此父级可以直接写 `include: ["config.json"]` 只保留根目录配置、默认排除大量未知缓存，同时 `children` 各自独立生效。`media` 用 `resolve` 读了插件自己的 `config.json`；如果 `mediaPath` 把媒体库搬到了父目录之外（例如另一个盘），在满足 `allowOutsideHome` 与安全检查时它会脱离父目录作为独立区域生效，且因写了手写 `id` 位置变化也不丢用户勾选。

**先记住三句话**：路径默认相对主目录，写死绝对路径要额外开关（`allowOutsideHome`）；`role` 决定进哪一类（配置 / 资源 / 缓存）；父目录里的子目录想单独对待就放进 `children`（位置随父，策略独立）。

> **版本演进原则**：后续协议版本原则上保持已有字段语义稳定；若出于安全性、正确性或架构演进需要破坏性变更，必须通过新的 `dsh.dataDirsVersion` 明确声明并定义迁移规则与兼容行为。本规范不对尚未设计或实现的未来版本作具体兼容承诺。

## 2. 字段逐个

每个字段四段：**是什么**、**什么时候要写**、**最小例子**、**和别的字段一起用**（含"两个字段打架时谁说了算"）。

### 2.0 `dsh.dataDirsVersion`（顶层可选）

**是什么**：写在 `dsh` 对象下、与 `dataDirs` 同级的协议版本号整数，用来区分 `dsh.dataDirs` 协议版本与 DSH 软件版本。当前有效值是 `1` 与 `2`：`1` 是原始协议；`2` 在 `1` 的基础上增加区域字段 `root`（见 2.13），v1 声明行为不变。

**什么时候要写**：推荐在新编写的声明中显式写上版本号；既有 v1 声明无需修改即可继续使用。要使用 `root` 字段时必须写 `"dataDirsVersion": 2`。

**最小例子**：

```json
{ "dsh": { "dataDirsVersion": 1, "dataDirs": [{ "path": ".config/my-plugin", "role": "config" }] } }
```

**和别的字段一起用**：它是整份声明最先判定的门禁（见 5.1）。如果写成 `1`/`2` 之外的值（例如 `3`、`"1"`、`0`），运行时与离线校验器都会整份拒绝并报 `unsupported-protocol-version`，绝不会按旧版本猜测解析。注意它写在 `dsh` 下，**不要**写进单个区域对象里（写进区域对象会被当成未知字段）。

### 2.1 `path`（必填）

**是什么**：这个目录相对所在根的位置，用 `/` 分隔，例如 `AppData/Roaming/MyPlugin`。顶层默认相对用户主目录（`root: "osHome"`）；v2 写 `"root": "dshHome"` 时相对 DSH 家目录（`$DSH_HOME`，见 2.13）。如果这条声明位于父区域的 `children` 中且继承父的根，`path` 改为相对父区域写（见 2.5）。

**什么时候要写**：永远要写。不写这条声明无效（整条被丢弃，不会猜一个位置）。不要写绝对路径、不要用 `~`、不要出现 `.` 或 `..`、不要以 `/` 结尾——这些都会被判为非法路径而丢弃整条。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": ".config/my-plugin", "role": "config" }] } }
```

**和别的字段一起用**：`env` 命中且非空时，`path` 只是"没设环境变量时的退路"；`resolve` 成功时 `path` 也只是退路；两者都不成立才用 `path` 本身。冲突时的顺序是 **`env` > `resolve` > `path`**。组合反例：同时写 `env`、`resolve` 和一个绝对路径——`path` 非法会让整条声明被丢弃，**`env` 和 `resolve` 都救不回来**（合法性先判，解析后判）。想用绝对路径，改走 `allowOutsideHome`（见 2.12）。

### 2.2 `role`

**是什么**：这个目录属于哪一类数据——`"config"`（配置，默认）、`"assets"`（媒体、资源、二进制）、`"cache"`（可重建的缓存）。

**什么时候要写**：目录里主要是图片、音频、模型等大文件时写 `assets`，它们会进"插件资源"；纯缓存写 `cache`，它不进配置备份、也不会出现在父目录的备份里。不写就是 `config`。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": "AppData/Local/MyPlugin/cache", "role": "cache" }] } }
```

**和别的字段一起用**：`role` 与 `backup` 联手决定"进不进包、进哪一类"——`role: "cache"` 默认不进包，即使父目录被收；`role: "assets"` 进包但不进配置类。组合反例：写 `role: "cache"` 又想让它进包，同时写 `backup: "take"`——它会被当作资源收进包（不是配置），不会被悄悄忽略。**谁说了算：`role` 定类别，`backup` 只能开关"进不进包"，改不了类别。**

### 2.3 `label`

**是什么**：给人看的名字，界面上显示成"主题""媒体库"这种。支持两种写法：

- **单字符串**：1–40 字符的非空字符串（不含控制字符），所有语言下原样展示；
- **多语言对象**：按 DSH 语言键（推荐 `"zh"` / `"en"`，也兼容标准 BCP-47 如 `"zh-CN"` / `"en-US"` / `"ja"`）映射的对象，1–20 个键，每个值为 1–40 字符的非空无控制字符字符串。

**什么时候要写**：想让用户看懂这一项是什么就写；不写就用目录名。面向中英文双语用户时推荐写 `{ "zh": "...", "en": "..." }`。

**最小例子**：

```json
{
  "dsh": {
    "dataDirs": [
      {
        "path": "AppData/Local/MyPlugin/themes",
        "label": { "zh": "主题", "en": "Themes" }
      }
    ]
  }
}
```

**和别的字段一起用**：多语言对象按当前界面语言实时解析，回退顺序为 **精确匹配 → 主语言前缀（如 `zh-CN` ↔ `zh`）→ `en` → `zh` → 首个键值**。`label` 只影响显示，不参与身份判定、不进包、不影响去重——所以两个区域 `label` 重名完全没事。组合反例：只改 `label` 想"换一个目录"——不会，目录由 `path`/`env`/`resolve` 决定，改名字不搬数据。**谁说了算：身份看 `id` 与路径，`label` 只负责显示。**

### 2.4 `id`

**是什么**：这个区域的稳定名字，用来给用户勾选状态一个固定归属。

**什么时候要写**：目录可能被环境变量或配置文件搬走时建议写；`allowOutsideHome: true` 时必须写。其余区域（含带 `children` 的父区域）不写也行——DSH 按路径生成身份。规则：小写字母、数字、`.`、`_`、`-`，首字符不能是符号，最长 40 字符；**同一个 `dataDirs` 声明树里不能重名**（与是否绝对路径、是否嵌套无关）。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": ".config/my-plugin", "id": "main" }] } }
```

**和别的字段一起用**：`resolve` 让路径随配置变化时，`id` 保证用户的勾选不会因为路径变了而丢失。两个插件都写 `id: "main"` 也不冲突——区域身份天然带包名命名空间（`<分区>:id:<包名>/<id>`）。`children` 里的子区域可以省 `id`：若父区域有 `id`，子区域身份自动派生为 `<父id>/<相对段>`，否则按展开后的完整相对路径生成（见 2.5）。组合反例：写 `allowOutsideHome: true` 却没有手写或派生 `id`——整条被丢弃并提示"需要 id"。**谁说了算：`allowOutsideHome: true` 的区域缺 `id` 时该条声明无效；其余区域不写 `id` 就按父身份或路径生成身份。**

### 2.5 `children`

**是什么**：嵌套在当前区域下的子区域数组，每个元素都是完整的区域对象，用来把父目录内的子目录划出来按独立策略对待。最大嵌套深度为 **5 层**（顶层为第 1 层）。

**什么时候要写**：父目录整体要备份、但其中某些子目录要按不同类别对待（例如父是配置、子是媒体或缓存），或者父目录只用 `include` 白名单 / `backup: "skip"` 容器来避免列举大量缓存目录、而需要备份的子目录放进 `children` 独立声明。父区域**不需要**为了挂 `children` 而强迫写 `id`，也可以是 `backup: "skip"` 或 `role: "cache"`（仅充当路径与 `env` 容器）。子区域的 `path` 相对父目录写（`"fontsets"`、`"media/assets"` 都行）。

**最小例子**：

```json
{
  "dsh": {
    "dataDirs": [
      {
        "path": "AppData/Roaming/my-plugin",
        "include": ["config.json"],
        "children": [
          { "path": "media", "role": "assets" }
        ]
      }
    ]
  }
}
```

父区域只收根目录的 `config.json`（其余未声明的缓存/临时子目录默认排除）；`media` 从父区域划出，不受父 `include` 限制，独立按 `assets` 收集。

**和别的字段一起用（位置随父，策略独立）**：

- **定位随父**：未自带 `env`/`resolve` 的子区域会自动随父搬家；v2 中省略 `root` 的子区域继承父的根，显式写与父不同的 `root` 立即脱离父目录（`path` 按自己的根解析，不再从父目录扣除）。若子区域自带 `env`/`resolve` 且解析到父目录之外（例如媒体库改到另一块盘），在满足 `allowOutsideHome` 与安全校验的前提下允许脱离父目录独立生效，不再从父目录扣除。
- **策略独立**：父区域的 `role`、`backup`、`include`、`exclude`、`required` 只作用于父区域扣除子区域后的自有文件，**一律不向下继承**。
- **冲突拦截**：若父区域的静态字面 `exclude` 直接覆盖了某个子区域的 `path`（例如父写 `exclude: ["media"]` 又在 `children` 里声明 `path: "media"`），离线校验器与解析器直接报 `child-excluded-by-parent` 并丢弃该冲突子区域。
- **空数组非法**：`children` 一旦声明必须是非空数组（否则报 `invalid-children`）。**谁说了算：父子所有权扣除优先于父级过滤；静态字面 `exclude` 覆盖子路径判声明冲突报错。**

### 2.6 `env`

**是什么**：环境变量名数组，用来覆盖目录位置。

**什么时候要写**：目录可能被安装器或用户搬到别处（多盘机器、便携安装常见）。不写就只能收 `path` 写死的位置。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": "AppData/Roaming/my-plugin", "env": ["MYPLUGIN_HOME", "MYPLUGIN_DIR"] }] } }
```

**和别的字段一起用**：`env` 的优先级最高——按数组顺序检查：

- 未声明 `env` 或 `env: []`（空数组）：没有有效 `env` 覆盖，继续执行 `resolve`（无 `resolve` 则用 `path`）。
- 非字符串元素：跳过该项并产出诊断 `declaration.pattern-ignored`，不影响其余有效元素。
- 未设置或空白变量：继续检查下一个；若全部变量均未设置或为空白，继续执行 `resolve`（无 `resolve` 则用 `path`）。
- **第一个非空变量**被视为用户明确提供的位置：若其规范化失败（`position.env-invalid`）、越权（`position.not-allowed` / `position.forbidden`）或不符合安全要求，直接跳过整个区域并产出指明该变量名的诊断（**不继续尝试后续变量，也不回退 `resolve` 或 `path`**）。

**路径基准与规范化规则**：

- `path`：顶层区域相对用户主目录；位于 `children` 中时相对父区域。
- `env`：绝对路径按授权规则处理；**相对路径与 `~/` 统一相对用户主目录**（不因是否嵌套在 `children` 中改变基准，插件声明不得借 `$DSH_HOME` 绕过主目录限制）。
- `resolve`：`from` 与解析得到的相对目录路径均相对用户主目录。
- `~`：仅允许 `~/` 首段展开（不允许裸 `~` 或 `~user` 等模糊写法）。
- 规范化：反斜杠 `\` 统一折为 `/` 并去掉尾斜杠；含 `..`、`.`、空段（`//`）、NUL、UNC（`\\server\share` / `//server/share`）、Windows 盘符相对路径（`D:folder`）、裸 `~`、盘根或文件系统根均判规范化失败，产出错误诊断 `position.env-invalid`（含变量名）并**安全跳过该区域**。
- 等价比较：按目标平台大小写语义执行（Windows 大小写不敏感、POSIX 严格区分大小写），规范化后与默认路径等价则视为未覆盖；跨卷/挂载点或非标准大小写卷的物理等价不在 v1 承诺范围内。

与 `allowOutsideHome` 一起用：变量指到主目录之外，必须同时写 `allowOutsideHome: true`，否则该区域本轮**收集 0 个文件**并产出带变量名的 `position.not-allowed` / `position.forbidden` 诊断（不会继续尝试后续变量，也不会回落 `path`）。**谁说了算：`env` 先于一切；第一个非空变量定胜负，失败或越权即跳过整个区域，全未设/全空白或等价默认路径则继续 `resolve`。**

### 2.7 `resolve`

**是什么**：让 DSH 去读插件自己的一个配置文件，用里面某个键的值决定目录位置。写法是 `{ "from": "配置文件相对路径", "key": "键名" }`。`from` 相对用户主目录，仅允许可选 `~/` 首段展开（不允许裸 `~` 或 `~user` 等模糊写法）。注意 `path` 里不允许任何 `~/` 写法。

**什么时候要写**：插件把数据位置存在自己的配置里（例如用户把媒体库放在另一个盘）。

**最小例子**：

```json
{
  "dsh": {
    "dataDirs": [
      {
        "path": "AppData/Roaming/wallpaper-engine/media",
        "id": "media",
        "resolve": { "from": "AppData/Roaming/wallpaper-engine/config.json", "key": "mediaPath" }
      }
    ]
  }
}
```

**和别的字段一起用**：顺序是 `env` > `resolve` > `path`；`resolve` 只读**一个**普通配置文件、只取**一层**键（`key: "a.b"` 不支持）。失败严格分两类（详见 5.6）：**普通读取失败**（`missing`、`unreadable`、`too-large`、`not-regular`、`bad-json`、`key-absent`、`empty`、`invalid-value`）回退 `path` 并产出告警；**安全边界失败**（符号链接文件、符号链接祖先目录、Windows junction/重解析点、路径越界、绝对路径、非法路径段、无法验证的安全对象）产出 `resolve.unsafe-path` 错误诊断、**拒绝读取且跳过该区域（绝不静默回退 `path`）**。与 `id` 一起用：写了固定 `id` 后位置随配置变也不会丢用户勾选；与 `children` 一起用：若子区域经 `resolve` 解析到父目录之外（且满足 `allowOutsideHome` 与安全校验），它脱离父目录作为独立位置生效；未授权或落在系统禁止路径时会给出告警并**收集 0 个文件（绝不回落到 `path`）**。**谁说了算：`env` 压 `resolve`；普通失败回退 `path`，安全边界失败与未授权越界一律停收不回退。**

### 2.8 `exclude`

**是什么**：不进包的黑名单，数组；每一项都按**相对区域根**的路径写（子区域相对自己的根，不是父的根）。

**什么时候要写**：目录里有敏感文件（凭据、token）、日志、临时文件，或某些子目录不该进备份。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": "AppData/Roaming/my-plugin", "exclude": ["workshop-credentials.json", "*.log", "diag", "**/tmp/**"] }] } }
```

**和别的字段一起用**：`include` 与 `exclude` 共用同一套匹配规则（见 5.5）：不含通配符的普通名称按区域根下相对路径精确匹配（不会匹配 `nested/diag`）；不含 `/` 且含通配符（如 `*.log`）按文件名在任意层级匹配；含 `/` 的模式按区域根相对路径匹配；`*` 不跨 `/`，`**` 跨任意层且作为完整段命中目录自身及子树。`exclude` 命中就是**硬排除**，`include` 绝不能恢复被排除的内容；父区域的 `exclude` 不向下继承给 `children`，但若父级静态字面 `exclude` 直接覆盖了某个 `child.path`，离线校验器与解析器会直接报 `child-excluded-by-parent` 冲突。

**每一项都会被当作路径校验**：结尾带 `/`、以 `/` 开头、含 `~` 段、`.`、`..`、空段，都判非法，该项会被丢弃、不生效，**并作为告警出现在收集报告里**（最多展开 20 条，指明是哪个声明、哪个字段、哪一项；超出 20 条时附带 `+N` 溢出计数，并在 `report.diagnostics` 中产出结构化机器码）。所以写 `diag`，不要写 `diag/`；整个目录靠名字命中，不需要斜杠。`include` 的每一项同理，`env` 里的非法项也一样会进报告（见 2.6）。

组合反例：`exclude: ["diag/**"]` 整个 `diag` 都不进包（`**` 跨任意层，作为整段时还命中目录自身）；写成 `["diag/*"]` 只排掉下一层，更深的文件照收。**谁说了算：本区域内 `exclude` 永远优先于 `include`；跨父子边界策略各自独立，静态字面冲突直接报错。**

### 2.9 `include`

**是什么**：白名单，只有匹配的文件才收；不写就是全收。

**什么时候要写**：目录里大多数文件与本插件无关，只想收其中几类。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": "AppData/Roaming/my-plugin", "include": ["themes/**", "settings.json"] }] } }
```

**和别的字段一起用**：语法与 `exclude` 相同；与 `exclude` 同时写时先按 `include` 选、再按 `exclude` 剔，`exclude` 命中一律不收；与 `children` 一起用时父级白名单只过滤父级自有文件（未声明的缓存/临时子目录默认排除），`children` 划出的子区域不受父级 `include` 限制、各自按自身策略生效。组合反例：只有 `include: ["themes/**"]` 却指望 `settings.json` 也进包——不会，白名单之外的自有文件一律不收。**谁说了算：本区域内 `exclude` 永远赢；子区域独立于父级 `include`。**

### 2.10 `required`

**是什么**：布尔值，标记"这个目录必须存在"。默认 `false`。

**什么时候要写**：目录缺失意味着用户环境异常、你希望用户看见提示而不是静默少收。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": ".config/my-plugin", "required": true }] } }
```

**和别的字段一起用**：与 `env`/`resolve` 一起用时，解析出的目录不存在同样会报出来，而不是悄悄回落去收别的目录；与 `allowOutsideHome` 一起用时，没拿到授权也会报出来（仍然不会写盘）。组合反例：`required: true` 但目录本来就可选——每次收集都多一条错误提示。**谁说了算：`required` 只影响"缺失要不要叫"，不改变收集范围。**

### 2.11 `backup`

**是什么**：这个区域进不进备份包。取值 `"take"`（进包）或 `"skip"`（不进包）。

**统一默认值（所有组件唯一口径）**：

```ts
effectiveBackup = explicitBackup ?? (role === "cache" ? "skip" : "take");
```

**什么时候要写**：目录很大且可重建、或内容不适合进包时写 `"skip"`；希望把某个 `role: "cache"` 目录强制纳入资源备份时显式写 `"take"`。

**最小例子**：

```json
{ "dsh": { "dataDirs": [{ "path": "AppData/Roaming/my-plugin/logs", "backup": "skip" }] } }
```

**和别的字段一起用**：`backup` 只管"进不进包"，类别由 `role` 决定；`role: "cache"` 缺省 `skip`，显式写 `backup: "take"` 会按资源收进 `pluginAssets`（不再被 cache 洞剔除）；与 `children` 一起用时，父 `skip`（或 `role: "cache"`）可以充当纯路径/`env` 容器，不影响 `children` 里的子区域——子区域自己 `take` 就照收，反之子 `skip` 也会从父区域自动扣除。组合反例：`backup: "skip"` 加上 `role: "assets"`——仍然不进包，`role` 不会把 `skip` 顶掉。**谁说了算：显式 `backup` 优先于默认值；`skip` 永不进包；父子 `backup` 各自独立。**

### 2.12 `allowOutsideHome`

**是什么**：布尔开关，允许这个区域被解析到主目录之外（外置盘、NAS 映射盘）。默认 `false`。

**什么时候要写**：`env` 或 `resolve` 可能把目录指到主目录外面。只写 `path` 的声明不需要它，也写不了绝对路径。

**最小例子**：

```json
{
  "dsh": {
    "dataDirs": [
      {
        "path": "AppData/Roaming/my-plugin",
        "id": "main",
        "env": ["MYPLUGIN_DATA"],
        "allowOutsideHome": true
      }
    ]
  }
}
```

**和别的字段一起用**：只有 `env`/`resolve` 真的把路径解析到主目录外时才生效；必须写 `id`；解析结果若落在下面任何一类位置，或落在主目录的上级，会被拒绝并提示"不允许的路径"：

- Windows：盘符根（`C:/`、`D:/`…）、`X:/Windows`、`X:/Program Files`、`X:/Program Files (x86)`、`X:/ProgramData`、`X:/Users`、`X:/Users/<其他用户>`、`$Recycle.Bin`、`System Volume Information`。
- macOS / Linux：`/`、`/etc`、`/usr`、`/var`、`/bin`、`/sbin`、`/lib`（含 `lib32`/`lib64` 这类同名前缀）、`/boot`、`/dev`、`/proc`、`/sys`、`/root`、`/home`、`/home/<其他用户>`。

**边界与当前版本状态**：未写 `allowOutsideHome: true` 或路径指向系统根目录/主目录上级时，该区域本轮**收集 0 个文件**、给出告警与结构化修复提示（提示补写 `allowOutsideHome: true`），**绝不会偷偷回落去收默认 `path`**。写了 `allowOutsideHome: true` 且带固定 `id`、并解析到非禁区目录时，宿主会为该目录构造**栅栏严格收敛在该目录内**的受限文件通道，支持导出、恢复、导入前快照与回滚；区域根若为符号链接/Windows junction 则以 `scan.unsafe-path` 拒绝，跨机恢复若目标机解析出的外部路径与包内不一致则整块拒绝（0 字节写入）；旧宿主未提供该通道时仍安全跳过并提示。组合反例：写了 `allowOutsideHome: true` 但只有 `path`、没有 `env`/`resolve`——`path` 本身不能出主目录，开关不会起作用。**谁说了算：默认关闭；未授权与系统禁区一律 0 文件且不回落，已授权目录经受限通道端到端收发。**

### 2.13 `root`（协议 v2 新增，可选）

**是什么**：区域路径的基准根，取值 `"osHome"`（系统主目录，默认）或 `"dshHome"`（DSH 家目录 `$DSH_HOME`，默认通常是 `~/.dsh`）。只在 `dsh.dataDirsVersion: 2` 下合法。

**什么时候要写**：插件数据在 `$DSH_HOME/<插件名>/` 下（例如 `$DSH_HOME/dsh-pet`）、而不是 OS 主目录顶层时写 `"root": "dshHome"`。顶层省略时默认 `osHome`；`children` 里省略时继承父区域的 `root`。

**最小例子**：

```json
{ "dsh": { "dataDirsVersion": 2, "dataDirs": [{ "path": "dsh-pet", "root": "dshHome", "role": "config" }] } }
```

上面这条表示 `$DSH_HOME/dsh-pet`。

**和别的字段一起用**：

- `path` 相对所选根解析；`path` 仍禁止以 `@$` 开头（`reserved-prefix`）。
- 子区域显式写与父不同的 `root` 即视为脱离父目录：`path` 按自己的根解析、不拼父路径、不挂父子扣除关系，照常走非父子重叠检测。
- **`env`/`resolve`（仅 v2）**：先求出解析后的物理位置再归类 —— 落在 `$DSH_HOME` 内 ⇒ `dshHome`；否则落在 OS 主目录内 ⇒ `osHome`；两者之外 ⇒ `absolute`（按 2.12 需要 `allowOutsideHome: true` 与 `id`）。相对形态的值按声明 `root` 的基准解析；`$DSH_HOME` 嵌在 OS 主目录内时更具体的 `$DSH_HOME` 优先；两权重合时取 `dshHome`。v1 声明保持旧口径（即使物理位置落在 `$DSH_HOME` 内仍记 `osHome`）。
- `dshHome` 根（以及默认 `$DSH_HOME=~/.dsh` 时经 OS 主目录路径映射到 `$DSH_HOME` 的声明）不得认领宿主控制面与噪声路径，完整清单见 5.13。
- `root` 只在 v2 合法：v1 声明里出现 `root` 时，运行时按未知字段告警并忽略（区域仍按 `osHome` 解析），离线校验器与 `dcm doctor` 报 `root-requires-v2`；v2 里取值不是 `osHome` / `dshHome` 时整条丢弃并报 `invalid-root`。
- **身份与包内表示**：沿用内置 `dshHome` 区域的 `@$` 编码 —— 单元键为 `@$dsh-pet`、包内 ref 为 `@$/dsh-pet/...`、`manifest.areas[].root` 为 `dshHome`；换机恢复按目标机当前 `$DSH_HOME` 重算，不记录源机绝对路径（需要用户由 `id` 或声明路径保持勾选身份，规则同 2.4）。

## 3. 组合速查表

看场景找行；"—"表示不用写。

| 场景 | `path` | `role` | `children` | `env` | `resolve` | `exclude` / `include` | `backup` | 实际发生什么 |
|---|---|---|---|---|---|---|---|---|
| 只想备份配置 | 配置目录 | `config` | — | — | — | — | 默认 | 整个目录（含子目录）进配置备份 |
| 只排除敏感文件 | 配置目录 | `config` | — | — | — | `exclude: ["*-credentials.json","*.log"]` | 默认 | 这两类文件在任何层级都不进包，其余照收 |
| 大量缓存，只收少量配置 + 资源 | 父目录 | `config` | `[{ path: "uploads", role: "assets" }]` | — | — | `include: ["config.json"]` | 默认 | 父只收 `config.json`（其余缓存默认排除），`uploads` 独立按资源收 |
| 父目录里划出资源 | 父目录 | `config` | `[{ path: "media", role: "assets" }]` | — | — | — | 默认 | 子目录的文件不进父包，单独作资源配置，可单独勾选 |
| 根目录仅作容器 | 根目录 | — | `[{ path: "presets", role: "config" }]` | `["MYPLUGIN_HOME"]` | — | — | `skip` | 根目录自身不进包，子目录随 `MYPLUGIN_HOME` 一起搬家并备份 |
| 外部大目录跟着环境变量走 | 默认位置 | `assets` | — | `["MYPLUGIN_DATA"]` | — | — | 默认 | 变量设了就收变量指向处；没设收默认位置 |
| 现实路径在主目录外 | 默认位置 | 任意 | — | 或 `resolve` | 或 `{...}` | — | 默认 | 需加 `allowOutsideHome: true` 且写 `id`；未加时收集 0 文件并提示（不回落 `path`）；已加且不在禁区时经受限绝对路径通道正常导出/恢复/回滚（跨机路径不同则拒写） |
| 缓存不占备份 | 缓存目录 | `cache` | — | — | — | — | — | 不进包，也不会出现在父目录的备份里 |
| 插件数据在 `$DSH_HOME` 下（协议 v2） | 插件自己的目录名 | `config` | — | — | — | — | 默认 | 加 `root: "dshHome"` 与 `dataDirsVersion: 2`；表示 `$DSH_HOME/<path>`，包内 ref 为 `@$/...`，恢复按目标机 `$DSH_HOME` 落位；路径不得命中 5.13 禁认领清单 |

## 4. 失败会怎样

声明写错时，多数情况是"这一条被丢弃、其余照常"，报告里出现一条提示。下表是你会看到的说法、原因和改法。

| 你会看到什么 | 为什么 | 怎么办 |
|---|---|---|
| 声明不是对象，已跳过 | 数组里放了字符串、数字、`null` | 每个元素写成 `{ ... }` |
| 路径使用了保留前缀 | `path` 以 `@$` 开头 | `@$` / `@$/` 仅供 DSH 内置区域使用，插件 `dsh.dataDirs` 禁用（出现即整条丢弃） |
| 路径不合法 | 空串、绝对路径、盘符、`~`、`.`、`..`、以 `/` 结尾 | 改成主目录内的相对路径，`/` 分隔 |
| `id` 不合法 | 大写、汉字、首字符是符号、超过 40 字符 | 用小写字母/数字/`.`/`_`/`-`，字母或数字开头 |
| `id` 重复 | 同一个 `dataDirs` 里两条用了同一个 `id` | 每个区域一个唯一 `id` |
| 需要 `id` | 写了 `allowOutsideHome: true` 却没写 `id` | 补 `id` |
| 不允许的路径 | 解析结果落在系统目录（盘符根、`Windows`、`Program Files`、`ProgramData`、`Users`、`/etc`、`/usr`、`/var`、`/bin`、`/sbin`、`/lib*`、`/boot`、`/dev`、`/proc`、`/sys`、`/root`、`/home`）、其他用户的主目录，或主目录的上级 | 换到普通数据目录（如 `D:/MyData/...`） |
| 配置读取失败 | `resolve` 命中普通失败（不存在、读失败、超过 64 KiB、非普通文件如目录、JSON 损坏、缺键、空值或非法键值）或安全边界失败（符号链接/junction/越界/无法验证） | 普通失败回退 `path` 并附原因码；安全边界失败产出 `resolve.unsafe-path`、拒绝读取且跳过该区域（不回退） |
| 配置文件读不到 | 文件不存在或没有读权限 | 确认文件随插件一起存在；读不到或无权限时均退回 `path` 并给出提示 |
| `children` 格式非法 | `children` 不是数组或为空数组 | 移除空的 `children`，或填入至少一个子区域对象 |
| 嵌套层级过深 | `children` 嵌套超过 5 层 | 合并过深的路径段（如直接写 `"a/b/c"`），保持嵌套 ≤ 5 层 |
| 父级 `exclude` 覆盖了子区域 | 父区域的静态字面 `exclude` 命中了某个子区域 `path` | 删除父级冲突的 `exclude`（子区域已自动扣除），或移除该子区域 |
| 该字段在此声明上没有作用 | 写了 `allowOutsideHome` 但没有 `env`/`resolve`；或写了两个互斥字段 | 删掉无用字段 |
| 字段值不合法或拼写未知键 | 结构字段（`path`/`id`/`children`）非法，或可选字段值非法/出现未知键名 | 结构字段非法整条丢弃；`role`/`backup`/`required`/`label`/`resolve`/`allowOutsideHome`/模式数组非法及未知键会发出告警并回退默认值，**区域仍保留** |
| 目录在 home 外且未授权 | 路径解析到主目录外但没有 `allowOutsideHome` | 加 `allowOutsideHome: true` 并写 `id`；未授权时本轮收集 0 文件且不回落 `path` |
| 换机器后路径对不上 | 声明里记的是本机绝对路径，目标机解析结果不同 | 这是预期行为：该区域在目标机上会报错且不写入，不会写到别处 |
| 宿主绝对路径门面未就绪 | 解析到 home 外且已写 `allowOutsideHome: true` | 仅在旧宿主未提供 `absoluteFsOf` 受限通道时出现；该区域会安全跳过并提示，不退回主目录 |
| 协议版本不支持 | `dataDirsVersion` 不是 1 或 2（或为字符串等非整数） | 改回 1 / 2，或省略按 v1 解释 |
| `root` 需要协议 v2 | v1 声明里写了 `root` | 写 `"dataDirsVersion": 2`，并确认 `root` 取值是 `osHome` / `dshHome` |
| `root` 取值非法 | v2 的 `root` 不是 `osHome` / `dshHome` | 改成这两个值之一 |
| 路径不可认领（`reserved-dsh-path`） | `dshHome` 根的路径命中 5.13 清单（如 `profiles`、`sessions`、`credentials`、`settings.yaml`、`.credentials.yaml`、`storages`、`plugin-data`、`dsh-config-manager`、`cache` 等） | 改声明 `$DSH_HOME/<插件自己的目录>` 这类普通目录 |
| 排除项或白名单项写错了（会在报告里提示） | 某一项不是合法相对路径：结尾带 `/`、以 `/` 开头、含 `~` 段、`.`、`..`、空段 | 该项被丢弃、不生效，报告里会列出这一项。去掉结尾的 `/`：写 `diag` 而不是 `diag/` |

## 5. 精确规范

这一节是第 1–6 节背后的完整规则，作者排查疑难时看；只想知道"怎么写"的话，前四节够了。

### 5.1 判定顺序

同时写了好几个字段时，按这个顺序算，前面的结论不会被后面推翻：

1. **协议版本（`dsh.dataDirsVersion`）**：可选整数，省略等价于 `1`；只接受 `1` 与 `2`，其余值（含非整数）一律按 `unsupported-protocol-version` 拒绝整份声明，避免旧宿主误解释未来版本。`root` 只在 `2` 合法：`1` 里出现 `root` 时运行时按未知键告警并忽略，离线校验器与 `dcm doctor` 报 `root-requires-v2`。
2. **条目合法性**：元素必须是对象，否则丢弃该条（`not-an-object`）。
3. **字段类型、未知键与默认值**：离线 Schema 与 `check-plugin-data-declaration.mjs` 对未知键和非法字段严格报 `error`；运行时采取「不丢区域、强制显式告警（绝不静默接受）」策略，忽略未知键与非法可选字段并发出结构化诊断（`declaration.unknown-key` / `declaration.field-ignored`）。缺省值统一为：`role = "config"`、`effectiveBackup = explicitBackup ?? (role === "cache" ? "skip" : "take")`、`allowOutsideHome = false`、`required = false`、`root = parent?.root ?? "osHome"`（顶层默认 `osHome`，子区域随父继承）。结构字段（`path` / `id` / `children` / `allowOutsideHome` 缺 `id` / 非法 `root`）非法一律丢弃对应条目并报码。
4. **`id`、`children` 深度与静态冲突校验**：`id` 格式、整份声明树内唯一；`children` 必须是非空数组且嵌套深度 ≤ 5（超限报 `max-depth-exceeded`）；父级静态字面 `exclude` 不得覆盖子区域 `path`（否则报 `child-excluded-by-parent`）；子区域可以省 `id`（父有 `id` 时派生 `<父id>/<相对段>`）。
5. **`path` 合法性**：空串、绝对路径（`/` 开头或 `X:` / `X:/`）、UNC（`\\server\share` / `//server/share`）、`~`、`.`、`..`、重复分隔符 `//`、以 `/` 结尾、含 NUL ⇒ 丢弃该条（`invalid-path`）。`@$` 开头一律 ⇒ `reserved-prefix` 并丢弃。`path` 基准：顶层区域相对所选 `root`（默认 `osHome`），`children` 中继承父根时相对父区域、显式换根时相对自己的根。
6. **路径求解与父子联动**：`env`（第一个非空、非同默认值的变量）→ 否则 `resolve`（7 类可读性/键校验通过才用，失败退回）→ 否则 `path`。未自带 `env`/`resolve` 的子区域自动随父重算路径（父不可用时按 `position.parent-unavailable` 丢弃）；自带 `env`/`resolve` 并搬出父目录或跨根的子区域允许脱离父目录独立生效（仍受 `allowOutsideHome` 与非父子重叠检测保护）。v2 下解析出的物理位置再按包含关系归根：落在 `$DSH_HOME` 内 ⇒ `dshHome`，否则落在 OS 主目录内 ⇒ `osHome`，两者之外 ⇒ `absolute`；相对值按声明 `root` 的基准解析，两权重合时取 `dshHome`。v1 保持旧口径。
7. **根与授权**：结果在 `osHome` 或 `dshHome` 内 ⇒ 正常收；在两者之外 ⇒ 未写 `allowOutsideHome: true` 或落入系统/主目录上级一律收集 0 文件并告警（绝不回落 `path`），已写 `allowOutsideHome: true` + `id` 则标为 `absolute` 根，经宿主按区域目录构造的受限通道执行导出/恢复/快照/回滚（旧宿主未提供该通道时安全跳过并提示）。`dshHome` 根命中 5.13 禁认领清单的条目在收集/导入前丢弃并报 `reserved-dsh-path`。
8. **父子扣除与扫描期剪枝**：v1 固定协议语义（不可关闭）：仍在父目录内的子区域（含 `config` / `assets` / `cache` / `backup: "skip"`）覆盖的子树自动从父区域收集面中扣除，并在目录扫描期直接剪枝，绝不重复遍历或重复收集。
9. **`exclude` / `include`**：先按 `include` 选（不写就是全收），再按 `exclude` 剔；`exclude` 命中即硬排除。
10. **`role` 与 `backup`**：按统一公式 `effectiveBackup = explicitBackup ?? (role === "cache" ? "skip" : "take")` 判定是否进包；`skip` 不进包，`config` 进 `pluginData`，`assets` 及 `cache + take` 进 `pluginAssets`。
11. **非父子重叠与恢复冲突**：非父子关系的任意区域（跨 `config` / `assets` / `cache` 全分区）发生物理路径重叠或无法确认安全归属时，双方均安全跳过并产出 `overlap.conflict` 诊断；恢复计划期若出现多条写入项指向同一物理目标路径，统一按 `target-conflict` 阻断，绝不静默覆盖。

### 5.2 根与寻址（四种根）

- **系统主目录 `osHome`（默认）**：顶层 `path` 默认相对它解析；`env` 与 `resolve` 解析出**绝对路径**时按 v2 包含关系归类（v1 原样按主目录内/外判定），相对值在 v1 及 `root: "osHome"` 时按主目录解析。Windows 是 `C:/Users/<用户>`，macOS 是 `/Users/<用户>`。
- **DSH 家目录 `dshHome`（协议 v2 声明）**：v2 区域可写 `"root": "dshHome"`，`path` 相对 `$DSH_HOME` 解析（例如 `"dsh-pet"` ⇒ `$DSH_HOME/dsh-pet`）。区域随后与内置 `dshHome` 区域同构：包内 ref 为 `@$/dsh-pet/...`，单元键为 `@$dsh-pet`，跨机恢复按目标机当前 `$DSH_HOME` 重算。插件在 `path` 里仍**不能**写 `@$` 前缀（`reserved-prefix`）；`@$/xxx` 只是包内与内部身份编码。
- **绝对路径**：由 `env`/`resolve` 解析到主目录外时产生，必须 `allowOutsideHome: true`。包里记录这种路径时写成 `//` 加绝对路径，例如 `//D:/GameData/media`（Windows）或 `//home/other/media`（Linux）。`//` 只是包内的写法，你在 `package.json` 里**不能**直接写 `path: "//D:/..."`——`path` 只接受主目录内的相对路径。

### 5.3 父子扣除与策略隔离

父区域声明 `children` 后，仍在父目录内的子区域覆盖的子树从父区域收集面中扣除是 **v1 固定协议语义，不可关闭**：父区域自动跳过所有子区域（包括 `config` / `assets` / `cache` / `backup: "skip"`）覆盖的子树，扫描期直接剪枝避免重复遍历，无需父区域手写 `exclude`。支持最多 5 层嵌套（`MAX_DECLARED_NESTING_DEPTH = 5`）。

**位置随父，策略独立**：

- 子区域 `path` 按父区域相对解析（如 `"media"` 或 `"media/assets"`）；v2 中省略 `root` 的子区域继承父的根，显式写与父不同的 `root` 即脱离父目录（`path` 按自己的根解析，不再从父扣除）；未自带 `env`/`resolve` 的子区域随父搬家；自带 `env`/`resolve` 且解析到父目录之外或跨根的子区域允许脱离父目录独立生效（不再从父扣除，照常走 `allowOutsideHome` 与非父子重叠检测）。
- 父区域的 `role`、`backup`、`include`、`exclude`、`required` 只作用于父区域扣除子区域后的自有文件，一律不向下继承。若父区域静态字面 `exclude` 直接覆盖了某个 `child.path`，直接报 `child-excluded-by-parent` 拒绝。
- 子区域可以省 `id`（父有 `id` 时自动派生 `<父id>/<相对段>`，否则按展开后的完整路径生成）；写了就用自己的。

### 5.4 `role` 与 cache

`config` 与 `assets` 的区别只在"进哪一类"，两者默认都进包（`effectiveBackup = "take"`）。`cache` 是"可重建数据"：默认 `effectiveBackup = "skip"`，不进配置/资源备份，也不会被父区域意外收走；显式写 `backup: "take"` 时按资源收进 `pluginAssets`（不再被 cache 洞剔除）。

### 5.5 `include` / `exclude` 匹配语法（文件匹配、目录命中与扫描剪枝）

为了消除目录语义歧义，协议明确区分三个概念：

- **文件匹配**：`include` 与 `exclude` 均针对扫描产出的**相对区域根的文件路径**逐条求值（两者使用完全对称的匹配规则）。
- **扫描剪枝**：目录扫描器**不按 `include`/`exclude` glob 模式对目录做扫描剪枝**（仅跳过 `node_modules` 与符号链接/junction），因此 `diag/*` 即使在词法上与直接子目录同名，也**不会**意外剪枝其后代文件。
- **目录命中是否递归**：完全由模式形态决定，不依赖隐式猜测：
  1. **不含通配符的普通名称**（如 `diag`、`workshop-credentials.json`）：按区域根下的相对路径精确匹配；命中目录时**递归覆盖该目录及其整个子树**（`exclude: ["diag"]` 排除整棵子树，`include: ["diag"]` 纳入整棵子树；两者均不会命中 `nested/diag`）。
  2. **不含 `/` 且包含通配符的模式**（如 `*.log`）：**只按文件名（basename）匹配**，覆盖任意层级的文件。
  3. **包含 `/` 的单层通配模式**（如 `diag/*`）：`*` 不跨越 `/`，**只匹配直接子级文件**，不递归影响子目录的后代（例如在 `diag/root.txt` + `diag/nested/child.txt` 结构下，`exclude: ["diag/*"]` 只排除 `diag/root.txt` 而不排除 `diag/nested/child.txt`；`include: ["diag/*"]` 只纳入 `diag/root.txt` 而不纳入 `diag/nested/child.txt`）。
  4. **包含 `**` 的跨层模式**：`**` 跨越任意层级（含 0 层），作为完整路径段时匹配目录自身及全部后代（例如 `diag/**` 递归覆盖 `diag` 整个子树，`**/tmp/**` 递归覆盖任意层级的 `tmp` 目录及子树）。
  5. 不支持 `?`、`[...]`、`{a,b}`、以 `!` 开头的取反。
  6. `exclude` 永远优先于 `include`：`include` 不得恢复任何被 `exclude` 排除的内容。

### 5.6 `resolve` 的读取安全边界与失败处理

`resolve.from` 是宿主文件读取边界，必须满足全部安全约束：

- 必须是非空字符串、合法相对路径，**仅允许可选 `~/` 首段展开为主目录**（不允许裸 `~`、`~user` 等模糊写法），拒绝 `.`、`..`、空段（`//`）、反斜杠、NUL、UNC、盘符相对路径、`@$` 保留前缀与绝对路径；
- 解析后必须落在用户主目录内，读盘前逐段 `lstat` + 真实路径围栏校验，**拒绝符号链接文件、符号链接祖先目录、Windows junction/重解析点及无法验证的安全对象**；
- 仅读单个普通文件、上限 64 KiB、只取单层 JSON key（不支持 `a.b`）。

失败严格分为两类（均产出结构化诊断 `resolve.<reason>`）：

- **安全边界失败（拒绝读取，跳过该区域，绝不静默回退 `path`）**：`resolve.unsafe-path`（符号链接文件、符号链接祖先目录、Windows junction/重解析点、路径越界、绝对路径、非法路径段、无法验证的安全对象）。
- **普通读取失败（允许回退 `path` 并附具体原因码）**：`missing`、`unreadable`、`too-large`、`not-regular`（仅普通目录等非链接形态对象）、`bad-json`、`key-absent`、`empty`、`invalid-value`。

### 5.7 导入侧校验

把备份恢复到另一台机器时，`osHome` 内的路径按新机器的 OS 主目录重算，`dshHome` 内的路径（包内 ref 带 `@$/` 前缀）按新机器当前 `$DSH_HOME` 重算；绝对路径按包里记录的原值比对：

- 声明里记的绝对路径与本机解析结果**归一后完全一致**（分隔符统一成 `/`、去掉结尾 `/`、Windows 盘符字母大写，其余逐字符比）⇒ 正常按目标路径模型比对；
- 不一致 ⇒ 该区域整体报"路径对不上"，**一个字节都不写**，不会猜一个近似路径；
- 导入写入仍须通过本机声明白名单（按 `(root, rel)` 精确匹配，见 5.9 与 5.13）并再次过敏感文件与禁认领判据；包内 `@$/profiles/...` 等路径**本身不构成授权**，目标机没有合法声明就逐条拒绝、零字节写入。
- 本机无外置目录门面或未授权 ⇒ 该区域跳过并提示（旧宿主未提供 `absoluteFsOf` 受限通道时按门面缺失提示跳过）。

### 5.8 非父子区域重叠处理

父子区域按 5.3 的固定所有权扣除规则处理。对于**不构成合法父子关系**的任意两个区域（**跨越 `config` / `assets` / `cache` 全分区**，不允许通过不同分区标签绕过检查），v1 按三阶段确定性执行，绝不自行挑选一方覆盖另一方，也不引入自动优先级决胜：

1. **第一阶段（词法路径检查）**：对解析后的路径执行平台适配规范化并按确定性顺序比对，检测完全相同路径（`same-path`）与未通过 `children` 建立合法父子关系的嵌套路径（`unlinked-nesting`），结果不依赖声明数组或加载顺序。
2. **第二阶段（真实路径检查）**：对磁盘上存在的目录执行 `realpath` 检查，检测符号链接/junction 导致的相同目录与嵌套目录（`realpath-overlap`），防止经不同路径绕过物理重叠检查。
3. **第三阶段（错误处理与冲突链）**：`ENOENT` 视为目录不存在（按 `required` 规则处理）；其他无法验证的文件系统错误（如 `EACCES`）判 `realpath-unverifiable` 安全跳过并产出诊断，绝不默认无冲突；形成 A-B、B-C 等多区域冲突链时，所有受影响区域均被确定性跳过，不随声明顺序变化。

内置来源已覆盖的路径上出现插件自述声明时，沿用 5.9 的内置优先阴影规则（`overlap.shadowed`），自述区域丢弃且不重复收集。自动区域优先级决胜（跨来源收敛）在 v1 中暂停（见第 8 节）。

### 5.9 声明从哪里读

- 只读**已安装插件**的 `package.json`：当前档案下 `node_modules/<包名>/package.json` 里的 `dsh.dataDirs`。源码目录里写声明不会生效，装好之后才被读到。
- **插件卸载后的残留可见性**：插件曾声明过的区域会进本机漂移台账；插件被卸载或移除后，如果对应目录在磁盘上仍然存在，导出检查会继续保留该卸载插件的可见记录与提示，而不是悄悄丢失。
- **手动触发与默认/定时触发边界**：`dsh.dataDirs` 声明的区域与内置插件数据区域一致，默认均不进入自动/定时备份；用户可在手动导出或定时备份的「备份范围」树形选择器中显式勾选 `pluginData` / `pluginAssets` 分区或其下具体区域。
- 一个包只有一份 `dsh.dataDirs`；数组里每个元素是一个区域，可通过 `children` 嵌套子区域（最多 5 层，按树中总节点数计入单包 100 / 全局 500 上限）。
- **已安装依赖包扫描上限**：单次扫描按当前 profile `dependencies` 键名码点字典序最多读取 **300** 个已安装插件的 `package.json`（`MAX_DECLARED_PACKAGES`）；超出上限的依赖包不扫描，并产出结构化诊断 `declaration.package-cap-exceeded`（含截断包数 `truncatedPackages`），绝不静默截断。
- **区域数量确定性上限与截断顺序**：
  1. 按 `packageName` 码点字典序排列插件（不依赖依赖表顺序、文件系统遍历或并发完成顺序）；
  2. 同一插件内部严格保留 `dataDirs` 原始数组顺序；
  3. 先应用单插件 **100** 个区域上限，再按上述顺序应用跨插件全局 **500** 个区域上限；
  4. 超出上限的条目不参与运行时处理，每个被截断的插件均产出结构化诊断 `declaration.area-cap-exceeded`（含包名与截断条目数）。
- **告警展示上限**：每条声明的人类可读提示最多展开 **20** 条（`MAX_DECLARED_WARNINGS`），超出部分计入溢出数并产出 `declaration.warnings-truncated` 诊断；结构化的逐区域丢弃诊断不因展示上限而丢失。
- **内置来源优先**：DSH 自己管着若干插件数据目录（内置插件与预留根），分两类，行为不同：
  - 落在**配置类 / 资源类**内置目录里：这条声明被丢弃并提示（在 `report.diagnostics` 中附带 `shadowedBy` 归属包名、分区与路径），不会被拼成"半个目录"；想收里面的子集，只能由 DSH 自己声明。
  - 落在**缓存类**内置目录里：声明本身有效、不会丢弃，但那个目录里的文件在默认配置下不会按配置收走。
- 目录不存在本身不是错误：静默跳过；只有写 `required: true` 时才会报出来。
- 声明只解决"数据在哪"，**不构成写权限**：DSH 只在收集与恢复时读写这些路径，不会因为声明而创建目录或改你的插件。

### 5.10 包里长什么样

- 配置类区域进配置分区，资源类区域进资源分区，两类都按"区域"分组，用户可以逐区域勾选、逐区域看差异。
- `osHome` 内的路径在包里记根内相对位置；`dshHome` 内的路径记 `@$/<根内相对路径>`（单元键 `@$<根内相对路径>`），恢复时按目标机当前 `$DSH_HOME` 重算；绝对路径记成 `//` 加原路径，用于 5.7 的比对。`manifest.areas[]` 对 `dshHome` 区域记 `root: "dshHome"`。
- `label` 只影响本机界面显示，不写进包，也不会因为改名字而产生差异。

### 5.11 Schema、离线语义校验器与运行时职责边界及诊断结构

协议校验与执行按三层清晰划分职责（标准 JSON Schema **不使用自定义扩展**，负责静态结构与递归 `children` 形状，不声称其能独立校验跨元素 `id` 唯一性或跨层级业务语义）：

1. **JSON Schema（`docs/contracts/plugin-data-declaration.schema.json`，标准 Draft 2020-12）**：
   - 负责静态结构校验：字段类型、必填字段（`path`，以及 `allowOutsideHome: true` 时的 `id`）、递归 `children` 非空数组结构、枚举（`role`、`backup`、`root`）、字符串格式与长度、`additionalProperties: false`（未知字段）、协议版本字段定义（`$defs.DataDirsVersion`，枚举 `[1, 2]`）及数组/对象结构。由于 Schema 的根是 `dataDirs` 数组、看不到同级 `dataDirsVersion`，`root` 只在 v2 合法的联动由离线语义校验器、`dcm doctor` 与运行时强制（Schema 仅声明 `root` 的枚举与缺省值）。
2. **离线语义校验器（`scripts/check-plugin-data-declaration.mjs`、`dcm doctor`）**：
   - 在静态结构校验之外，负责跨字段与跨元素语义检查：`id` 全树唯一性、最大嵌套深度（≤ 5）、父级静态字面 `exclude` 与子区域路径冲突、`@$` 保留路径前缀、`dsh.dataDirsVersion` 取值校验、`root` 与版本联动（v1 写 `root` 报 `root-requires-v2`）、`dshHome` 禁认领路径（报 `reserved-dsh-path`）等无法由标准 JSON Schema 独立可靠表达的约束。
   - **发布前必须同时通过 Schema 与离线语义校验器**；不能将运行时宽容解析当作声明合法的依据。
3. **运行时（Runtime：`PluginDataAdapter` 与导入恢复引擎）**：
   - 负责实际运行安全：动态路径解析（`env`/`resolve`）、文件系统对象安全检查、符号链接与 Windows junction 防护、父子位置联动与子区域脱离父目录独立落位、非父子区域物理重叠检测、扫描期 `deductedRel` 剪枝、恢复目标安全检查与宿主能力限制。
   - 对非安全关键的可选字段（如 `label`、`required`、未知键）可有限降级并强制产出结构化诊断（绝不静默）；但涉及路径安全、所有权边界、协议版本或授权的非法声明**必须拒绝或跳过相关区域**，绝不静默忽略后继续执行危险操作。

三端统一产出机器可读诊断结构（`DataDirDiagnostic`），消费方应按稳定 `code` 判定，不依赖自然语言 `message`：

```ts
interface DataDirDiagnostic {
  code: string;
  severity: "error" | "warning" | "info";
  packageName?: string;
  areaId?: string;
  field?: string;
  message: string;
}
```

常用稳定错误/诊断码：`unsupported-protocol-version`、`root-requires-v2`、`invalid-root`、`reserved-dsh-path`、`not-an-object`、`reserved-prefix`、`invalid-path`、`invalid-id`、`duplicate-id`、`invalid-children`、`max-depth-exceeded`、`child-excluded-by-parent`、`id-required`、`invalid-data-dirs`、`declaration.unknown-key`、`declaration.field-ignored`、`declaration.pattern-ignored`、`declaration.area-cap-exceeded`、`declaration.package-cap-exceeded`、`declaration.warnings-truncated`、`resolve.unsafe-path`、`resolve.invalid-value`、`resolve.missing` / `resolve.unreadable` / `resolve.too-large` / `resolve.not-regular` / `resolve.bad-json` / `resolve.key-absent` / `resolve.empty`、`position.env-invalid`、`position.not-allowed`、`position.forbidden`、`position.parent-unavailable`、`position.absolute-unsupported`、`overlap.shadowed`、`overlap.conflict`、`scan.unsafe-path`、`scan.unreadable`、`area.required-missing`、`target-fence:*`、`target-conflict:*`。

> **公共字段与内部策略边界**：插件 `package.json` 仅支持本规范第 2 节及 JSON Schema 列出的公共声明字段；宿主内部实现选项（如内部身份键迁移策略等）不属于公共协议字段，不得写入 `package.json`。

### 5.12 文件系统安全与恢复保证范围

- **扫描期保守链接策略（Stable）**：MVP 默认**不跟随**符号链接、Windows NTFS junction 及其他目录重解析点（区域根、祖先段及子目录均经 `lstat` 校验），遇到即安全跳过并记入报告告警；无法可靠确认的文件系统对象同样安全跳过。
- **恢复期安全防线（Stable）**：恢复前执行本地声明白名单校验、跨分区/跨区域目标路径冲突检测（`target-conflict`）与真实路径围栏（`createTargetSafetyChecker` + `writeFile(..., { symlink: 'reject' })`），阻止经目标符号链接或 junction 写入授权范围之外。
- **回滚与事务边界（Limited）**：复用既有导入前快照（`createSnapshot`）、staging 与 `rollbackOnError`（默认开启）机制；单项写入失败时触发逆序补偿并报告 `ok: false`，绝不将部分成功伪装为完整成功。**不承诺**跨文件系统原子事务或断电级崩溃恢复。
- **残余安全风险（显式声明）**：单次 `lstat`/`realpath` 校验与后续 `open`/`write` 之间仍存在经典的 TOCTOU（检查与使用时间差）窗口；某些非 symlink 形态的平台特殊重解析点（如云盘占位符）在无法被 `lstat` 识别时依赖 `realpath` 边界兜底。

### 5.13 `$DSH_HOME` 禁认领路径（协议 v2）

插件自述声明（`dsh.dataDirs`）不得认领 `$DSH_HOME` 下的宿主控制面、本插件自身控制面或噪声入口。判据按完整路径段、大小写不敏感匹配（Windows 大小写不敏感文件系统防绕过；折叠 `.`/`..` 后比较），命中即整条丢弃并报 `reserved-dsh-path`（导出、离线收集、导入白名单与离线校验器同一份判据）：

- **宿主/控制面文件**：`settings.yaml`、`cordis.patch.yml`、`AGENTS.md`、`.credentials.yaml`；
- **宿主/控制面目录**：`profiles`、`sessions`、`credentials`、`storages`、`attachments`、`skills`、`.agent-presets`；
- **本插件控制面与预留根**：`dsh-config-manager`（含其 `snapshots` / `transactions` / `locks` / `safe-mode` / `recovery-history` / `migration-history` / `vault` / `sync` 等内部子目录）、`sync`、`market`、`exports`、`plugin-data`；
- **结构性噪声**：`node_modules`、`.git`、`cache`、`logs`、`tmp`、`.tmp`。

规则细节：

1. 前缀按完整段边界命中：`storages` 及其子路径都禁止，`storages-extra` 不命中；`profiles-notes` 同理。
2. 只限制**插件自述声明**：内置来源（如 `dsh-storages`、`ds-bot` 的 `bot`）与预留根 `plugin-data/<pkg>` 仍可合法认领它们自己的路径；被内置来源认领的其它路径继续由内置优先阴影处理（5.9）。
3. `osHome` 根声明也受同一规则约束：当 `$DSH_HOME` 嵌在 OS 主目录内时（默认 `$DSH_HOME=~/.dsh`），声明 `.dsh/profiles` 物理上就是 `$DSH_HOME/profiles`，运行时会换算并拒绝；离线收集与导入白名单同口径。
4. `env` / `resolve` 动态解析到禁认领路径时，在位置解析之后按最终 `(root, relPath)` 再判一次，命中即剔除该区域并出诊断，不写盘也不进包。
5. 敏感文件判据（`.credentials.yaml` / `credentials*` / `secrets.*` / `.env*` / token 形态 / 私钥等）与 `isReservedInternalRel` 闸门原样保留，与禁认领规则互为两道独立防线；禁认领不替代敏感判据。
6. 导入侧：包内 `@$/...` 路径必须匹配目标机本机声明或内置来源的白名单（按 `(root, rel)` 精确匹配），即使声明写错了禁认领路径也会在加入白名单前被过滤；未知/越权路径逐条拒绝，零字节写入。

## 6. 术语表

| 词 | 意思 |
|---|---|
| 主目录 / home | 当前用户的家目录。Windows `C:/Users/<你>`，macOS `/Users/<你>` |
| DSH 家目录 | DSH 自己的数据目录（`$DSH_HOME`）；v2 可用 `root: "dshHome"` 声明其中的插件目录，`path` 里仍禁写 `@$/` 前缀（`@$/` 仅包内与内部身份编码） |
| 区域（area） | `dataDirs` 数组里的一个元素，描述一个目录 |
| `id` | 区域的稳定名字，用于跨搬家保持勾选归属 |
| 根 | 路径的基准：系统主目录 `osHome`、DSH 家目录 `dshHome`（v2 声明）、绝对路径 `absolute` 三种；`@$` 是 `dshHome` 的包内/身份编码标记 |
| 硬排除 | `exclude` 命中就绝不进包，`include` 也无法加回 |
| 父子扣除 | 子区域覆盖的子树从父区域里整体划走，父不再重复收 |
| 资源 / 配置 / 缓存 | `role` 的三个取值，决定数据进哪一类、是否进包 |

## 7. 当前 DSH 宿主能力矩阵

| 能力 | 状态 | 说明与限制 |
|---|---|---|
| 基础目录声明（`path` / `role` / `label` / `id` / `required`） | **Stable** | 仅限主目录内安全相对路径 |
| 统一 `backup` 默认值（`cache` 缺省 `skip`，其余 `take`，显式覆盖） | **Stable** | `cache + take` 归入 `pluginAssets` |
| 父子区域所有权扣除（`children`） | **Stable** | v1 固定语义、不可关闭；覆盖 `config`/`assets`/`cache`/`backup: "skip"` 全部子区域；支持最多 5 层嵌套与扫描期剪枝 |
| 非父子区域路径重叠保护（跨全部分区） | **Stable** | 含同路径、未声明 `parent` 的嵌套、符号链接真实路径重叠与不可验证降级；一律诊断 `overlap.conflict` 并安全跳过 |
| `include` / `exclude`（含 `*` 与 `**`） | **Stable** | 不支持 `?` / `[...]` / `{a,b}` / `!` |
| `env` / `resolve` 动态路径（主目录内） | **Stable** | `env` 规范化失败报 `position.env-invalid` 并跳过；`resolve` 仅读单文件、单层键、上限 64 KiB |
| 扫描与恢复期链接/junction 防护 + 恢复目标冲突拦截 | **Stable** | MVP 默认不跟随任何目录链接/junction；存在 TOCTOU 残余窗口 |
| 协议版本治理（`dsh.dataDirsVersion = 1 / 2`）与统一诊断结构 | **Stable** | 省略默认为 1；2 新增 `root`；未知版本整份拒绝 `unsupported-protocol-version`；v1 写 `root` 告警忽略并报 `root-requires-v2` |
| `root: "dshHome"` 声明（协议 v2） | **Stable** | 区域与内置 `dshHome` 区域同构：包内 ref `@$/...`、单元键 `@$...`、按目标机 `$DSH_HOME` 恢复；禁认领路径报 `reserved-dsh-path` |
| `env` / `resolve` 结果按物理包含归类（协议 v2） | **Stable** | 落在 `$DSH_HOME` ⇒ `dshHome`、否则 OS 主目录 ⇒ `osHome`、其余 ⇒ `absolute`；两权重合取 `dshHome`；v1 保持旧口径 |
| 离线校验（Schema / `check-plugin-data-declaration.mjs` / `dcm doctor`） | **Stable** | 严格校验声明合规性，不替代运行时安全检查 |
| `allowOutsideHome` 主目录外绝对路径 | **Stable** | 宿主按区域构造受限绝对路径通道，支持导出/恢复/快照/回滚；拒绝禁区与符号链接根；跨机路径须精确一致（旧宿主无通道时安全跳过） |
| 恢复回滚保护 | **Limited** | 复用导入前快照与 `rollbackOnError`，不保证跨文件系统原子事务或断电恢复 |

## 8. 暂缓能力与未来扩展（Future / Not supported in current version）

以下高级能力明确**不在当前 MVP 支持范围内**，文档绝不将其描述为已支持：

1. 完整的三层或多层通用区域所有权引擎（任意跨包/跨根所有权图求解）—— **Future**。
2. 自动区域优先级决胜与跨插件数据所有权协调 —— **Future**。
3. 完整 TOCTOU 防护框架（`openat` / `O_NOFOLLOW` 全链路句柄锁定）—— **Future**。
4. 硬链接完整保留与恢复 —— **Future**。
5. 完整的文件权限、ACL 和扩展属性（xattr）恢复 —— **Future**。
6. 完整的跨文件系统原子事务系统 —— **Future**。
7. 完整断电恢复与崩溃恢复系统 —— **Future**。
8. 自动处理所有大小写冲突（跨大小写敏感/不敏感文件系统）—— **Future**。
9. 大规模文件变化检测与增量扫描优化 —— **Future**。
10. 完整的多版本协议自动迁移框架 —— **Future**。
11. 复杂的第三方协议认证或注册机制 —— **Future**。
12. 分布式备份和多远程存储协调 —— **Future**。
