# 第三方插件数据目录声明（`dsh.dataDirs`）v2（提案）

> **状态：提案。DSH 尚未实现本文件描述的任何 v2 语义。**
>
> 本文件描述**目标语义**，落地前**不得**作为实现依据、不得据此修改源码、不得对用户宣称「已支持」。
> 文中凡标注「现状」的段落都对应仓库里已上线的 v1 实现，并给出 `文件:行号` 证据；凡标注「v2」
> 的段落都是尚未存在的目标行为，代码里找不到对应实现是预期结果，不是文档错误。
>
> 一句话：v1 解决「插件说清楚数据在哪」；v2 解决「数据在哪儿不由插件写死——可能由它自己的
> 配置文件决定、可能由环境变量搬走，而且『父目录带上、子目录另算』应该是声明方的正常写法」。

## 0. 与 v1 的关系与阅读约定

| 项 | v1（已实现） | v2（本文件，提案） |
|---|---|---|
| 载体 | `docs/contracts/plugin-data-declaration.md` | 本文件 |
| 状态 | 已上线，字段形状冻结 | 提案，未实现 |
| 字段数 | 9 | 9 + `resolve` + `parent` + `allowOutsideHome`，并修订 `exclude` / `env` / `backup` |
| 兼容承诺 | 已有字段含义不变 | 见 §9、§10 |

阅读标签：

- **【现状】**：v1 代码此刻的真实行为，附 `文件:行号`。
- **【v2】**：目标行为，未实现。
- **【待裁定】**：**无**。Q1–Q13 已全部裁定，裁定结果写在正文对应小节；沿革见 §12（Q13 = 区域身份加包名，用户已拍板）。

**证据纪律**：本文件引用的行号只对应下述两份文件（另加一个扫描模块与一个告警字典）：

- `src/core/plugin-data-registry.ts` —— 区域类型、解析、路径归一、cache 洞、重叠消解
- `src/adapters/plugin-data.ts` —— 收集、导入白名单、环境变量判定
- `src/adapters/plugin-data-declared.ts` —— 已安装插件声明的扫描入口
- `src/adapters/messages.ts` —— 告警码与文案

行号随代码演进会漂移；复核时以函数名为锚（本文每条证据都带函数名），行号只作定位起点。

**读取纪律的修订（v2 起）**：v1 的纪律是「按路径收集文件，不解析内容、不上传、不分析」。v2 起**允许读取声明指定的单个配置文件**（`resolve.from`）——**≤64 KiB、只取单层键、仅为解析路径**（§4.10）；对被收集文件的**内容**仍不解析、不上传、不分析。这句必须留在文档里：否则实现者会误以为纪律已失效（写出任意读文件），或误以为不能读 `resolve`（让 `resolve` 落不了地）。

---

## 1. v2 要解决什么

来源：issue #442 评论 7308488612（wallpaper-engine 的声明草案）与既有实现的能力差。**不是**凭空加字段。

| 诉求 | 【现状】v1 行为 | 【v2】目标 |
|---|---|---|
| `exclude` 支持文件粒度（`workshop-credentials.json`） | 已支持：`isExcludedRel` 对「等于」与「整棵子树」两种形态都命中（`plugin-data-registry.ts:462-478`） | 不变 |
| `exclude` 支持 `*.log` | 已支持：不含 `/` 的模式额外按 basename 比对，任意层级命中（`plugin-data-registry.ts:470-473`） | 不变（保留该兼容口径，见 §7.4） |
| `exclude` 支持目录（`diag/`、`workshop-work/`） | 写**纯目录名**即整棵排除；写 `diag/**` 反而只命中一层（`globSegmentMatch` 把每个 `*` 编成 `[^/]*`，`plugin-data-registry.ts:481-488`） | `**` 跨任意层，且命中目录自身（§7.2） |
| `resolve`：路径从插件自己的 config.json 解析 | 无此字段；全仓没有「读插件配置决定数据位置」的代码 | 新增（§4.10） |
| `parent`：子区域从父区域扣除 | `PluginDataArea` 无 `parent`；父子重叠靠「先命中者收录 + `pluginDataAreaOverlap` 告警」兜底（`plugin-data.ts:586-590`） | 新增（§4.11、§6） |
| `env` 命中后跟着变量走 | 命中即**整条区域跳过**并告警（`plugin-data.ts:439-452` 判定、`:530-534` 跳过） | 跟到变量指向的位置收集（§4.4） |
| 多根 / 任意绝对路径 | 根只有 `osHome` 与 `dshHome` 两档；声明恒为 `osHome`（`plugin-data-registry.ts:840-853`） | 第三种根 `absolute` 只在区域写 `allowOutsideHome: true` 且解析结果确实在 home 外时启用；默认不收录 + 告警（§4.12、§5.5、§9.4） |

**一个必须先说清的事实**：v2 的 `parent` 不是「把 v1 的告警换个说法」。v1 的两个区域各自整棵递归、
按「先命中者」去重（`plugin-data.ts:504-508`、`:586-590`），所以子区域能不能拿到自己的 `role`
取决于声明顺序；v2 改成「最深匹配区域独占」，与顺序无关。

---

## 2. 声明位置与形状（不变）

声明写在**插件包根目录**的 `package.json`，位于 `dsh.dataDirs`（与 `dsh.bundle` / `dsh.client` 同级）：

```json
{
  "name": "dsh-my-plugin",
  "dsh": {
    "dataDirsVersion": 2,
    "dataDirs": [
      { "path": ".my-plugin", "role": "config" }
    ]
  }
}
```

【现状】形状判定（`plugin-data-registry.ts:787-793`）：

- `manifest` 不是对象 → 视为没声明；
- `dsh` 不是对象 → 视为没声明；
- `dataDirs` 缺失 / 不是数组 / 空数组 → 视为没声明（`source: null`，`dropped: []`）。
- 「没声明」与「声明坏了」是两件事：前者不产生任何告警，后者逐条进 `dropped`。

【v2】形状不变。新增一个**声明级**版本标记（不在条目内）：

| 键 | 类型 | 必填 | 默认 | 非法输入 | 作用 |
|---|---|---|---|---|---|
| `dsh.dataDirsVersion` | number | 否 | 缺省视为 `1` | 非 `2` 的整数按 v1 处理 | v2 实现只在 `>= 2` 时启用 `resolve` / `parent` / `**` / 新 `env` 语义 |

> 为什么需要标记：v1 实现**只读它认识的键**（`plugin-data-registry.ts:803-806` 的 rec 形状 + 逐字段取值），
> 未知字段被静默忽略。没有标记时，v2 声明在 v1 主机上会「看起来成功、实际按 v1 语义跑」，而 `**`
> 在 v1 下会**多收**（见 §9.1），这是最危险的一种降级。标记名见上表。

---

## 3. 字段总表

| 字段 | 必填 | 类型 | 默认值 | 非法输入行为 | v2 状态 |
|---|---|---|---|---|---|
| `path` | 是 | string | 无 | **丢弃整条**（`invalid-path` / `reserved-prefix`；v2 起含 `~` 段也丢） | 不变 + `~` 收紧（§4.1、§4.1.1） |
| `label` | 否 | string | 无（界面显示 home 相对路径） | **只丢显示名**，区域照常 | 不变 |
| `role` | 否 | `config` \| `assets` \| `cache` | `config` | **回默认**（静默回落 `config`） | 不变 |
| `env` | 否 | string[] | `[]` | **逐项丢弃**非字符串/空串 | **语义修订**（§4.4） |
| `exclude` | 否 | string[] | `[]` | **逐项丢弃**非法项 | **语法扩展**（`**`，§7） |
| `id` | 否 | string | 无（身份回落 `path`） | **丢弃整条**（`invalid-id` / `duplicate-id`） | 不变 |
| `backup` | 否 | `take` \| `skip` | `cache` → `skip`，其余 → `take` | **回默认**（非 `skip` 一律按 `take`） | 修订：显式 `take` 生效，`cache` + `take` → `pluginAssets`（§4.7） |
| `include` | 否 | string[] | `[]`（整棵） | **逐项丢弃**非法项 | 不变 |
| `required` | 否 | boolean | `false` | **回默认**（只认严格 `true`） | 不变 |
| `resolve` | 否 | object | 无 | **回默认**（`resolve.default`）+ 告警 `resolve-invalid` | 新增（§4.10） |
| `parent` | 否 | string | 无 | **丢弃整条**（`unknown-parent` / `parent-not-ancestor` / `parent-cycle`） | 新增（§4.11） |
| `allowOutsideHome` | 否 | boolean | `false` | **回默认**（只认严格 `true`）+ 告警 `invalid-field`；无 `env`/`resolve` 时另记 `irrelevant-field` | 新增（§4.12、§5.5） |

「非法输入行为」三档的口径：

- **丢弃整条**：该条目不出现在任何分区，进 `dropped`，用户可见原因；
- **丢该项**：只丢数组里的那一个元素，条目其余部分照常；
- **回默认**：按缺省值处理，不告警（除非该字段另有明确告警，如 `resolve-invalid`）。

---

## 4. 逐字段规范

### 4.1 `path`

- **类型**：string。
- **必填**：是。**缺 `path` 或缺省到非字符串 → 整条丢弃**（`plugin-data-registry.ts:813-817`；
  `normalizeHomeRel` 对非字符串返回 `null`，见 `:283-284`）。
- **取值**：相对**系统主目录**（`~`）的 POSIX 相对路径，`/` 分隔，文件或目录同形。
- **归一化规则**（`plugin-data-registry.ts:283-292`，narrower than 直觉）：
  - 反斜杠先折成 `/`；
  - 拒绝：空串、以 `/` 开头、Windows 盘符形态（`^[A-Za-z]:`）、含 NUL、以 `/` 结尾、任一段为
    空串 / `.` / `..`。
- **默认值**：无。
- **非法输入**：丢弃整条。`path` 以 `@$` 开头 → `reserved-prefix`（`:809-812`）；
  其余归一化失败 → `invalid-path`（`:813-817`）。【v2】含 `~` 段同样丢弃整条
  （`invalid-path`，理由与修法见 §4.1.1）。
- **示例**：`.my-plugin`、`.my-plugin/config.json`、`.dsh/my-plugin`。

【v2】`path` 仍然是必填，并承担两个职责：

1. **身份锚**：没写 `id` 时，单元 id 由 `root + path` 决定（`plugin-data-registry.ts:299-310`、`:755`）；
2. **v1 降级路径**：v1 主机忽略 `resolve` / `parent`，此时它按 `path` 收集 —— 至少收在默认位置，
   而不是「什么都不收」。

当 `resolve` 存在时，`path` **不再决定收集位置**（§5.3）——这条与 v1 的「path 就是收集位置」不同，
是 v2 的语义变更，但不破坏 v1 声明：不写 `resolve` 时行为完全不变。

### 4.1.1 `~` 前缀：v1 的 bug 与 v2 的修法

【v1 现状｜缺陷】`normalizeHomeRel`（`src/core/plugin-data-registry.ts:283-292`）的拒绝清单里
**没有 `~` 检测**：

- `~/.my-plugin` 会被原样当作相对路径，最终收进 `<osHome>/~/.my-plugin` —— 一个名字就叫 `~` 的
  目录，而不是用户主目录下的 `.my-plugin`；
- `parseDeclaredAreas` 也不会额外拦截（`:813-817` 只调用 `normalizeHomeRel`）；
- 所以 v1 文档第 94、213 行「写 `~/.my-plugin` 会被拒」与代码不符。这是**代码 bug + 文档写错**，
  v2 落地时必须一起修。

【v2】两条口径分开，不混用：

1. **`path` 拒绝**任何含 `~` 段的值（整条丢弃，reason `invalid-path`）。`path` 永远是「相对系统
   主目录」的纯相对路径，写 `~` 说明声明方误解了基准；放行会静默收错目录，比报错更糟。
2. **`resolve` 的解析结果允许 `~` 前缀**：先展开成绝对路径（与 v1 `env` 判定同口径，
   `src/adapters/plugin-data.ts:443-448`），再判「非空且绝对」与归一化。

判定顺序固定，不得调换：

```text
~ 展开 → 绝对性判定 → 路径归一（normalizeHomeRel）→ ref 编码
```

任一步失败按 §4.10 的三态回落（回 `default` + `resolve-invalid`）。

### 4.2 `label`

- **类型**：string；**必填**：否；**默认**：无（界面显示 home 相对路径）。
- **归一化**（`plugin-data-registry.ts:733-747`）：`trim()` 后非空、长度 ≤ 40、不含控制字符
  （`\u0000-\u001f`、`\u007f`）。
- **非法输入**：**只丢显示名**，不丢区域、不截断、不猜修正。
- **语义**：纯展示。不进单元 id、不参与冲突判定、不进包（`plugin-data-registry.ts:66-73` 的注释即契约）。
- **示例**：`"壁纸设置"`、`"用户上传"`。

### 4.3 `role`

- **类型**：`config` | `assets` | `cache`；**必填**：否；**默认**：`config`。
- **判定**（`plugin-data-registry.ts:818-819`）：只认 `'assets'` 与 `'cache'`，其余（缺省、拼错、
  大小写错、非字符串）**静默回落 `config`**，不告警、不丢条目。
- **分区映射**（`plugin-data-registry.ts:238-243`）：`config` → `pluginData`，`assets` → `pluginAssets`，
  `cache` → 不属于任何分区。
- **示例**：`"assets"`；写 `"Assets"` 会得到 `config`。

【v2】三档不变。`cache` 的扣除语义见 §8。

### 4.4 `env`（语义修订，破坏性）

- **类型**：string[]；**必填**：否；**默认**：`[]`。
- **归一化**（`plugin-data-registry.ts:834-836`）：非数组 → `[]`；非字符串项与空串**逐项丢弃**，
  不影响条目。
- **示例**：`["MY_PLUGIN_DATA_DIR"]`。

【现状】判定与后果（`plugin-data.ts:439-452`、`:530-534`）：

1. 按数组顺序取第一个「存在且非空」的变量；
2. 值做 `~` 展开与分隔符归一（不 `realpath`、不读盘）；
3. **仅当**展开后的绝对路径 ≠ 该区域默认绝对路径时，才算「被覆盖」；
4. 命中即**整条区域跳过**，告警 `adapter.pluginDataEnvOverridden`（`messages.ts:36`），
   绝不去读变量指向的目录。设计理由写在 `plugin-data-registry.ts:21-22`：目标机同名变量可能指向
   完全不同的盘符，按 home 相对路径写进包会落到「看起来对」的错误位置。

【v2】改为「跟过去收」：

1. 按数组顺序取第一个「存在且非空」的变量（顺序语义与 v1 一致，`plugin-data.ts:440-449`）；
2. 做 `~` 展开与分隔符归一；
3. 该值即**本区域本次的有效路径**，收集从该位置开始；
4. **不再**与默认位置比较「是否不同」——设成同一个值时行为等价，比较没有意义；
5. 有效路径必须能编码成包内 ref（见 §5.4）。落在 `osHome` 之外时：默认**不收录** + 告警
   `path-outside-home`；区域写了 `allowOutsideHome: true` 才挂 `absolute` 根收录（§4.12、§5.5）。

> **破坏性**：v1 语义是「宁可跳过也不猜」，v2 是「按声明跟过去」。同一份 v1 声明在 v2 实现下，
> 若用户设了环境变量，导出内容会从「该区域为空 + 告警」变成「从变量位置收集」。对存量包的
> 影响见 §9.2。

### 4.5 `exclude`（语法扩展）

- **类型**：string[]；**必填**：否；**默认**：`[]`。
- **归一化**（`plugin-data-registry.ts:837-839`）：非数组 → `[]`；每项走 `normalizeHomeRel`，
  **非法项逐项丢弃**（含绝对路径、`..`、空段），条目其余部分照常。
- **作用对象**：**区域相对** POSIX 路径（不是 home 相对）。判定前先把 home 相对路径折成区域相对
  （`plugin-data-registry.ts:455-478` 的注释与实现）。
- **匹配规则**：见 §7。
- **示例**：`["cache", "tmp", "*.log", "diag/**"]`。

### 4.6 `id`

- **类型**：string；**必填**：否；**默认**：无（身份回落 `root + path`）。
- **形状**（`plugin-data-registry.ts:749-761`）：`trim()` 后 1–40 字符，`^[a-z0-9][a-z0-9._-]*$`。
- **非法输入**：
  - 给了 `id` 但形状非法 → 丢弃整条（`invalid-id`，`:821-825`）；
  - 同一插件内重复 → **后出现的**那条丢弃（`duplicate-id`，`:826-830`；先出现的保留）。
- **示例**：`"wallpapers"`。

【v2】不变，并新增一个用途：`parent` 用 `id` 引用父区域（§4.11）。因此**可被引用的父区域必须写 `id`**。

### 4.7 `backup`（修订：显式 `take` 必须生效）

- **类型**：`take` | `skip`；**必填**：否；**默认**：`cache` → `skip`，其余 → `take`
  （`plugin-data-registry.ts:246-250`）。
- **非法输入**：**回默认**——非 `skip` 的任何值都按 `take` 处理（`:820`）。
- **语义**：与 `role` 正交。`skip` =「保留声明但不进包」；`take` =「进包」。
- **示例**：`"skip"`。

【现状｜已知缺陷】v1 的显式 `take` **不生效**：

- `:820` 把值归一成 `'skip' | 'take'`；
- `:846` 只在 `backup === 'skip'` 时才写进区域对象；
- 于是「显式 `take`」与「没写」在区域对象上不可区分，`areaBackup()`（`:247-250`）对 `role: 'cache'`
  继续回落 `skip`；
- 测试钉死了这个形状：`src/core/plugin-data-registry.test.ts:513`
  （`assert.equal(byPath('.e')?.backup, undefined, 'backup 只认 skip')`）。
- 且即便显式 `take` 被保留，`areaSection()`（`:257-260`）对 `cache` 仍返回 `null`——`cache` 不属于
  任何分区。所以 v1 文档第 88 行「想让缓存也被带走就写 `take`」是**双重不成立**。

【v2】显式 `take` 生效，`backup` 成为**独立于 `role` 的开关**（已裁定）。落点：

| `role` | 不写 `backup` | 显式 `take` | 显式 `skip` |
|---|---|---|---|
| `config` | `pluginData` | `pluginData` | 不进包 |
| `assets` | `pluginAssets` | `pluginAssets` | 不进包 |
| `cache` | 不进包 | **`pluginAssets`** | 不进包 |

**`cache` + `take` 落 `pluginAssets` 而不是 `pluginData`**（已裁定，替代 v1 文档的暗示）：

- cache 的内容是大体积二进制（transcodes、video-previews），落 `pluginData` 会污染「配置分区」，
  并让「配置分区只装配置」这条现有口径失效；
- `areaSection()`（`:257-260`）现在对 `cache` 恒返回 `null`（`sectionOfRole` `:239-243` 里
  `cache` 本来就没有天然分区），v2 要打破的只是「`backup: 'take'` 时也没有分区」这一点，破例点
  唯一且落在 `pluginAssets`；
- `sectionOfRole` 本身**不改**：`cache` 仍无天然分区，例外只发生在 `areaSection` 的 `backup` 分支。

这是**修复**而不是新语义：v1 文档已经承诺「写 `take` 能带走缓存」，代码从没做到。

### 4.8 `include`

- **类型**：string[]；**必填**：否；**默认**：`[]` = 整棵。
- **归一化**（`plugin-data-registry.ts:831-833`）：每项走 `normalizeHomeRel`，非法项逐项丢弃。
- **语义**：**区域相对**子路径白名单，**整段前缀**匹配（`isWithinAnyPrefix`，`:763-770`）。
  `include: ["settings"]` 收 `settings/` 与 `settings/**`，不收 `settings-backup/`。
- **文件区域**：`path` 指向单个文件时 `include` 不参与过滤（`plugin-data.ts:544-547`）。
- **非法输入**：只丢该项，条目其余部分照常。
- **示例**：`["settings", "themes"]`。

【v2】不变。注意：`include` 是「允许集」，不能绕过 `exclude`（§7.5）。

### 4.9 `required`

- **类型**：boolean；**必填**：否；**默认**：`false`。
- **非法输入**：**回默认**——只认严格 `true`（`plugin-data-registry.ts:849`）。
- **语义**：本机收集结果为 0 个文件时告警 `adapter.pluginDataRequiredMissing`（`plugin-data.ts:580-584`，
  文案 `messages.ts:55`），**不阻塞导出**。
- **示例**：`true`。

【v2】不变。注意判据是「本次真正收进了 0 个文件」，不是「目录不存在」——被 `exclude` / cache 洞 /
敏感文件名全部剔掉也命中。

### 4.10 `resolve`（新增）

- **类型**：object。
- **必填**：否。
- **形状**：

```json
{
  "resolve": {
    "from": "config.json",
    "key": "dataDir",
    "default": ".my-plugin"
  }
}
```

| 子键 | 类型 | 必填 | 默认 | 非法输入 |
|---|---|---|---|---|
| `from` | string | 否 | `config.json`（相对区域根） | 整条 `resolve` 视为不可用 → 回 `default` + `resolve-invalid` |
| `key` | string | 是 | 无 | 缺失/非字符串 → 回 `default`（**不告警**，属「没配」） |
| `default` | string | 是 | 无 | 缺失/归一化失败 → **丢弃整条**（`invalid-path`） |

**语义三态**（照裁定，不扩展）：

1. 解析出的值**非空且绝对** ⇒ 用它作为本区域有效路径；
2. `from` / `key` 缺失、或解析结果为空字符串 ⇒ 回 `default`；
3. 解析结果非法（相对路径、含控制字符、规范化失败）⇒ 与「没配」同形，回 `default`，
   并记告警 `resolve-invalid`。

**失败路径通则**（把上面三态与「越界不回落」统一成一句，不要当两条例外记）：

- **值不成立（读不到 / 空 / 非法）⇒ 回落 `default`**：这是「没有可用的配置」，回落是配置自己
  给的退路；
- **值成立但无权（落在 home 外且未授权，§4.12）⇒ 跳过、不回落**：这是「有配置但不被允许」，
  回落会伪装成成功（用户拿到空数据却以为导出成功，§5.3）。

**`default` 的基准**：相对该区域 `path` 的**父目录**解析（已裁定）。`path: ".my-plugin/user-media"`
时基准是 `.my-plugin`，`default: "user-media"` 等价于 `.my-plugin/user-media`；`path` 为顶层时基准
是系统主目录。

**读取规则**（v2 目标，落地时必须写死；均为已裁定）：

- `from` 相对**区域根**（即有效 `path` 所在目录）解析；不允许 `..` 逃出区域根；
- 只读一个 JSON 文件，只取**单层键名** `key`；不支持 `a.b.c` 点路径（留 v3）；
- 解析结果允许 `~` 前缀：先展开成绝对路径，再判「非空且绝对」与归一化（§4.1.1）；
- 读不到文件 / JSON 解析失败 / 键不存在 → 回 `default`（不告警：文件可能还没生成）；
- **尺寸上限 64 KiB**：读之前先 `stat` 判大小，超过即视为「读不到」→ 回 `default`，并记
  `resolve-invalid`（detail 说明超限）。理由：`resolve` 是来取一个**路径字符串**的，不是来读
  数据文件的；没有上限时，一个 2 GB 的 `config.json` 能让导出卡死。
- **形态**：读之前 `lstat` 必须命中**普通文件**；符号链接 / junction / 目录 / FIFO 一律按
  「读不到」处理（与「文件不存在」同形，不告警）。
- **次数**：同一区域在**一轮收集内只读一次**，不循环读、不重试——同一份配置在一轮里被读两次
  就说明调用点重复了。
- 不做 `realpath`、不跟随符号链接、不读 JSON 之外的格式。

**示例**：

```json
{ "path": ".dsh-wallpaper-engine", "resolve": { "from": "config.json", "key": "dataDir", "default": ".dsh-wallpaper-engine" } }
```

【现状】全仓无 `resolve` 字段、无「读插件配置解析数据路径」的代码。这是 v2 纯新增能力。

### 4.11 `parent`（新增）

- **类型**：string（父区域的 `id`）。
- **必填**：否。
- **默认**：无（顶层区域）。
- **取值**：同一 `dataDirs` 数组内、**写了 `id`** 的另一条区域（已裁定：不跨数组、不跨插件）。
  父区域可以是动态的（自身带 `env` 或 `resolve`）——扣除按**解析后的有效路径**计算，不按静态 `path`。
- **多级**（已裁定）：允许祖父 → 父 → 子，按拓扑序解析；引用成环 ⇒ 环内全部丢弃。
- **非法输入**（全部**丢弃整条子声明**，子区域不出现、不产生洞）：
  - 父 `id` 不存在 / 父区域没写 `id` / 父区域已被丢弃 ⇒ `unknown-parent`；
  - 父区域是 `cache` 或 `path` 指向单文件 ⇒ 同样按 `unknown-parent`（已裁定：不是可被扣除的容器）；
  - 子**有效路径**不在父**有效路径**之下 ⇒ `parent-not-ancestor`；
  - 父子**有效根种类**不一致 ⇒ 同样 `parent-not-ancestor`：`absolute` 只能与 `absolute` 配对；
    home 根（`osHome` / `dshHome`）按路径包含判定，二者互配不额外拒绝（`dshHome` 本就在 `osHome`
    之内，见 §5.4 的 ref 编码）；跨 `absolute` / home 混搭时路径不可比，只能拒绝；
  - 引用成环 ⇒ 环内每条都 `parent-cycle`（不挑「第一个」保留）；
  - 丢弃子声明后，父区域**恢复整棵收集**（不会留下一个洞）。
- **示例**：

```json
[
  { "id": "root",  "path": ".my-plugin" },
  { "id": "media", "path": ".my-plugin/user-media", "role": "assets", "parent": "root" }
]
```

【现状】`PluginDataArea` 没有 `parent` 字段（`plugin-data-registry.ts:61-101`）；父子重叠没有语义，
只有「先命中者收录 + `pluginDataAreaOverlap`」兜底（`plugin-data.ts:586-590`）。

【v2】`parent` 的完整语义见 §6。

### 4.12 `allowOutsideHome`（新增，区域级开关）

- **类型**：boolean；**必填**：否；**默认**：`false`。
- **作用域**：**区域级**——写在区域条目里，不是 `dsh` 声明级，也不是 `resolve` 的子键。
- **只认严格 `true`**：`1` / `"true"` / `{}` 等一律按 `false`，并记字段级告警
  `adapter.pluginDataInvalidField`（文档名 `invalid-field`）。
- **生效条件**：只在该区域**含 `env` 或 `resolve`**、且解析结果落在 `osHome` / `dshHome`
  **之外**时起作用（§5.3）。
- **写了但不生效必须留痕**：没有 `env` / `resolve` 的区域写它，静态 `path` 本来就被约束在 home
  内，开关无效果 ⇒ 记同一条 `irrelevant-field` 告警。理由：用户以为自己已授权「外置盘」，不告警
  就会一直以为数据在包里。
- **不改变 `path`**：`path` 仍必填、仍必须是 home 相对路径、仍拒绝 `~`（§4.1、§4.1.1）。
  开关只作用于**解析结果**，不作用于身份锚。
- **不把 home 内的结果变成绝对根**：解析结果仍在 home 内 ⇒ 照旧按 `osHome` 处理。绝不因为写了
  开关就整条改根——否则 home 内路径失去相对语义，同一份数据还会出现两种身份。
- **示例**：

```json
{
  "id": "we-assets",
  "path": ".dsh-wallpaper-engine",
  "role": "assets",
  "allowOutsideHome": true,
  "resolve": { "from": "config.json", "key": "weAssetsDir", "default": ".dsh-wallpaper-engine/user-media" }
}
```

- **范围约束**：开关只解锁「允许在 home 外取数」，不解锁「任意目录」。生效后的绝对路径还要过
  §5.6 的四条硬约束（系统目录黑名单、不得为 home 祖先 / 等于 home、首次授权必须让用户看见实际
  路径、报告必须逐条显示绝对路径）；命中黑名单 ⇒ **丢整条**（`absolute-forbidden`）。
- **与 `id` 的关系**：启用本开关的区域**必须写 `id`**（§5.5）：身份只能锚在静态声明上，
  绝对路径会随插件配置漂移。缺 `id` ⇒ 丢整条（`id-required`）。`id` 与同数组内其它区域（含
  `osHome` 区域）共用同一命名空间，重名按 `duplicate-id` 丢弃（§5.2）。
- **与 `parent` 的关系**：本区域可参与 `parent`，但父子必须同为 `absolute` 或同为 home 根；
  跨 `absolute` / home 混搭 ⇒ `parent-not-ancestor`（§4.11）。

【现状】无此字段。v1 的 `env` / 路径解析只认 home 内位置（`plugin-data.ts:439-452` 只做
`~` 展开与「是否等于默认位置」判定），落在 home 之外时没有任何表示能力。三个新码
`invalid-field` / `irrelevant-field` / `path-outside-home` 在 v1 字典里都不存在，落地时需在
`src/adapters/messages.ts` 新增文案键。

【v2】这是方案 B 的开关：默认行为不变（不收录 + `path-outside-home`），显式开启后才允许把
外置盘目录挂成第三种根 `absolute`（§5.5）。开关本身不改收集逻辑，只解锁根的选择。

---

## 5. 解析管线与优先级

### 5.1 条目级解析顺序（v2 目标，沿用 v1 的稳定前缀）

1. 条目不是对象 → `not-an-object`，丢整条（`plugin-data-registry.ts:799-802`）。
2. `path` 以 `@$` 开头 → `reserved-prefix`，丢整条（`:809-812`）。
3. `path` 归一化失败 → `invalid-path`，丢整条（`:813-817`）；**v2 起**含 `~` 段也在此步被拒（§4.1.1）。
4. `role` / `backup` 归一（`:818-820`）。
5. `id` 形状 / 重复 → `invalid-id` / `duplicate-id`，丢整条（`:821-830`）。
6. `include` / `env` / `exclude` 逐项过滤（`:831-839`）。
7. `label` 归一（`:841`）。
8. 【v2】`resolve` 形状校验：`default` 必须能归一化，否则 `invalid-path` 丢整条；`key` 缺失不丢。
9. 【v2】`parent` 解析：先按声明序建引用，再拓扑序解析；`unknown-parent` / `parent-not-ancestor` /
   `parent-cycle` 丢整条（环内全丢）。

**顺序是契约的一部分**：`path` 非法时不再看 `id`（所以一条同时写坏 `path` 和 `id` 的声明报
`invalid-path`，不报 `invalid-id`）。

### 5.2 区域身份

- **有 `id`**：单元 id = `<section>:id:<包名>/<id>`（v2 新增包名，见下「身份形状变更与迁移」）；
- **无 `id`**：单元 id = `<section>:<root 编码 + path>`（`plugin-data-registry.ts:299-310`）——
  **不改**，避免无谓的存量失效；
- **`absolute` 根**（§5.5）：**必须写 `id`**；单元 id 同上一条（`<section>:id:<包名>/<id>`）；
- **内置区域与预留根不变**：仍按各自既有 id / key 形状，不参与这次加包名；
- **包名取 `source.packages[0]`**（`plugin-data-declared.ts:75-95` 扫描时每个 source 只对应一个包）。
  npm 包名不含 `:`，因此 `<section>:id:<包名>/<id>` 的分隔符无歧义；`@scope/name` 原样保留
  （`pluginData:id:@scope/name/area`）。
- `id` 在同一个 `dataDirs` 数组内**全局唯一**：`osHome` / `dshHome` / `absolute` 三种区域共用同一
  命名空间（否则 `pluginAssets:<id>` 会撞车）。重名按既有 `duplicate-id` 丢弃，新起的 `absolute`
  区域同样参与判重（`usedIds` 只在单个数组内判重，`plugin-data-registry.ts:807`、`:837`、`:841`）。

**为什么必须加包名（v1 的真实缺陷）**：v1 的 `unitIdOf` 只返回 `'id:' + areaId`
（`src/adapters/plugin-data.ts:659`），外层再拼 `<section>:`（`src/adapters/file-collection.ts:601`），
**全程不含包名**；而 `id` 的唯一性只在同一数组内判（`plugin-data-registry.ts:807`）。⇒ 两个插件
都写 `id: "main"`，两个单元都叫 `pluginData:id:main`，**勾一个等于勾两个**。这不是命名风格问题，
是勾选状态串台：v2 又新增「`absolute` 必须写 `id`」，不修就是把 v1 的缺陷固化进 v2 的规范。

**身份形状变更与一次性迁移**（用户已拍板：接受存量勾选失效并配迁移）：

- 旧键 `<section>:id:<id>` → 新键 `<section>:id:<包名>/<id>`；
- ① 该 `id` 在当前安装集合里**只有一个包**声明 ⇒ 重写为新键；
- ② **多个包同 `id`** ⇒ 无法判定归属，**丢弃该勾选**并记一次告警（文案写明「无法自动迁移，
  需用户重新勾选」）；
- ③ **无 `id` 的旧键形状不变** ⇒ 零迁移。
- 这是一次性迁移，只影响写过 `id` 的区域；内置区域与预留根不参与。

【v2】身份**永远锚在声明上**（`id` 或静态 `path`），不锚在动态解析结果上。否则插件改一次
`config.json`，用户的勾选状态就全部漂移。这条是 v2 使用 `resolve` 的前提。

### 5.3 有效路径优先级

【v2】对每个区域，按下列顺序求「有效路径」：

```text
1. env        第一个非空环境变量（展开 ~）           —— 命中即用
2. resolve    从 JSON 解析出的绝对路径                —— 非空且绝对才用
3. resolve.default                                  —— resolve 存在但步骤 2 不成立
4. path                                             —— 仅当 resolve 不存在
```

- 三个都写时只有 `env` 生效（裁定 2）。
- `resolve` 存在时 `path` 仍必填，但只作身份锚与 v1 降级路径，不参与收集位置（已裁定，§4.10）。
- 有效路径落在 home 内 ⇒ 按 `osHome` 编码 ref；
- 有效路径落在 home 之外 ⇒ **只有** `allowOutsideHome: true` 才挂 `absolute` 根并成功收录
  （§4.12、§5.5）；否则不收录 + 告警 `path-outside-home`。
- 落在 home 外且未授权时**不回落 `default`**：回落等于悄悄换成一个 home 内目录，用户会拿到
  一份空数据却以为导出成功。跳过就是跳过。

### 5.4 包内 ref 编码

- `osHome` 相对路径：直接写 `rel`；
- `dshHome` 相对路径：写 `@$/rel`；
- `absolute` 绝对路径：写 `//` + 去掉前导斜杠的绝对路径（§5.5）；
- 编解码必须互逆，非法形状返回 `null`，绝不剥前缀猜根（`plugin-data-registry.ts:312-346`）。
- 解码顺序固定：`@$/` → `@$` 其余形状一律拒绝 → `//` → 其余按 `osHome` 相对路径。

动态路径的后果：`resolve` / `env` 指向 `osHome` 之外时，默认**没有合法 ref 形态**，这类区域
不收录；`allowOutsideHome: true` 之后才有 `//` 形态（§4.12、§5.5）。

### 5.5 第三种根 `absolute`

**类型**：`PluginDataRoot` 现有两档——注释 `src/core/plugin-data-registry.ts:41-48`、类型
`:49`（`'osHome' | 'dshHome'`）。v2 加第三档 `'absolute'`。

**何时使用**：仅当区域 `allowOutsideHome: true` **且**解析结果确实在 home 之外。home 基准取
目标机本机值（`osHomeDirOf(ctx)` 与 `ctx.homeDir`，`plugin-data.ts:444-448` 同口径），
不做 `realpath`、不跟随符号链接。

**区域形状**：`root: 'absolute'` 时 `relPath` 存放**归一化绝对路径**：

- 反斜杠折 `/`；
- Windows：`^[A-Za-z]:/`；POSIX：`^/`；
- 拒绝：空串、NUL、任何 `~` 段（必须先展开，§4.1.1）、任何 `.` / `..` 段、尾斜杠
  （根 `/`、`D:/` 保留）、连续斜杠、UNC（`//server/share`，见下）；
- 盘符大小写原样保留。

**单元 id 与显示名**：

- `allowOutsideHome: true` 的区域**必须写 `id`**（本文件补的约束，见下「需确认」）；缺 `id` 时
  丢整条，reason `id-required`。
- 单元 id = `<section>:id:<包名>/<id>`（§5.2 同一规则，含包名与迁移）。**不**用解析结果拼身份：否则插件改一次
  `config.json`，用户的勾选状态就全部漂移（§5.2 的前提在这里同样成立）。
- 因此绝对路径**从不进入 keyspace**：osHome key 必须过 `normalizeHomeRel`（`:283-292`）且
  `areaKey` 要求 `norm === rel`（`:306-309`），而绝对路径必然被它拒绝——两类 key 结构上不相交，
  不存在撞车，也不必依赖 `split(':')` 的行为。
- 显示名：`label` 优先；没有 `label` 时显示归一化绝对路径本身（`D:/we-assets`），并加「home 外」
  标记。标记只作用于渲染，**不进单元 id、不进 ref、不进包**（`label` 的定位见 §4.2）。

**包内 ref 编码**：`//` + 去掉前导斜杠的绝对路径。

| 本机绝对路径 | 包内 ref |
|---|---|
| `D:/we-assets`（Windows） | `//D:/we-assets` |
| `/home/u/x`（POSIX） | `//home/u/x` |

解码：剥掉 `//` 之后为空 ⇒ `/`；匹配 `^[A-Za-z]:/` ⇒ 原样；其余补一个 `/` 前缀。

解码**必须发生在任何路径归一之前**：先按前缀定 `root`，再对 `relPath` 做归一（`normalizeAbsPath`）。
反过来做（先去前导斜杠或先跑 `normalizeHomeRel` 再判前缀）会把 `//D:/x` 削成 `D:/x`、把
`//home/u/x` 削成 `home/u/x`，三种 ref 就撞在一起。

`//` 形态**不得**出现在 unit id：unit id 只由区域 `id` 派生（§5.2），与 ref 形态无关；
界面需要的「home 外」标记由渲染层加，不能靠改 id 得到。

**为什么 `//` 不会与现有两类冲突**（这是选它的唯一理由）：

- `normalizeHomeRel`（`:286`）拒绝任何以 `/` 开头的值 ⇒ 今天**不存在**以 `//` 开头的
  `osHome` ref；
- `splitRootRef`（`:333-346`）对 `@$/` 单独分支、其余 `@$` 形状直接拒绝，`//` 不在其中；
- 因此新增 `//` 分支是**纯增量**：旧包里每个 ref 要么 `@$/`，要么 home 相对路径，解码结果不变；
  今天被判非法的 `//…` 从此有定义。
- 反例（不采用）`@abs/` 之类 `@` 前缀：`normalizeHomeRel` 不拒绝 `@abs/x`，它今天就是一个合法的
  `osHome` 相对路径，新前缀会与存量包里的同名目录撞车。
- **必须钉住这个前提**：新增源码级守卫用例（§11 C21），断言 `normalizeHomeRel` 拒绝一切以 `/`
  开头的值。理由：三类 ref 的不相交性**只**靠这一个前提；一旦有人放宽归一函数（比如允许 `/` 表示
  根），`//D:/x` 会与 `osHome` 路径静默撞车，而撞车只会在跨版本恢复时才暴露。

**UNC 不支持**：`//server/share` 与 ref 前缀同形，无法无歧义区分，v2 明确拒绝
（`invalid-path`），不猜。**对用户的可读后果**：网络盘 / NAS / `\\server\share` 形态的数据目录
**不可用**——这不是遗漏，是有意拒绝；想备份网络盘请先映射成本地盘符（映射盘是 `X:/…`，按
`absolute` 处理，同样要过 §5.6 的黑名单）。

**连带口径**（必须与收集/导入共用同一份计算）：

- 归属最长前缀（`:496-509`）先按 `root` 分组再比路径；`absolute` 只与 `absolute` 比；
- cache 洞只对同 root 生效（`isUnderCacheHole` `:441-453`），`absolute` 洞不跨根；
- `exclude` / `include` 仍是**区域相对**（§7.1）：绝对路径区域以自己为基准，`*` 不跨 `/`；
- 导入白名单（`plugin-data.ts:741-803`）新增 `absolute` 分支：只放行与**目标机声明**一致的
  绝对路径（§9.4）。

**细则结论（均已裁定）**：

1. `allowOutsideHome: true` 必须写 `id`；`id` 与同数组内 `osHome` / `dshHome` 区域共用命名空间，
   重名 `duplicate-id`（§5.2）。
2. `absolute` 区域可参与 `parent`，但父子根种类必须一致（同为 `absolute`，或同为 home 根）；
   跨 `absolute` / home ⇒ `parent-not-ancestor`（§4.11）。
3. 导入比对只归一三项（分隔符、尾斜杠、盘符大小写），其余严格逐字节；不按平台猜大小写（§9.4）。
4. 范围不由开关本身定义，而由 §5.6 的四条硬约束定义；命中黑名单或祖先目录 ⇒ 丢整条
   （`absolute-forbidden`）。

### 5.6 `absolute` 路径的范围约束

`allowOutsideHome` 只是**开关**，不是**授权范围**。以下四条**全部是必须**，缺一条都不算落地：

1. **系统目录黑名单**：`absolute` 区域的有效路径不得是系统目录、盘符根、其他用户的家目录、
   系统还原 / 恢复目录。命中 ⇒ **丢整条**，新码 `absolute-forbidden`（需在
   `src/adapters/messages.ts` 新增文案键）。最小清单如下——平台各异，实现侧必须有**单一常量表**，
   不在多处硬编码：
   - **Windows**：任何 `X:/` 根、`X:/Windows`、`X:/Program Files*`、`X:/ProgramData`、
     `X:/Users`（本身）、`X:/Users/<非当前用户>`、`X:/$Recycle.Bin`、
     `X:/System Volume Information`；
   - **POSIX**：`/`、`/etc`、`/usr`、`/var`、`/bin`、`/sbin`、`/lib*`、`/boot`、`/dev`、`/proc`、
     `/sys`、`/root`、`/home`（本身）、`/home/<非当前用户>`；
   - 判定按**归一化后**路径做段前缀比较，大小写口径与 §9.4 一致（Windows 不敏感、POSIX 敏感）；
     不做 `realpath`。
2. **不得是 home 的祖先，也不得等于 home**：`C:/`、`/Users`、`/home` 一类祖先目录按上一条拒
   （`absolute-forbidden`）；等于 home 本身也拒——home 已经有 `osHome` 根，同一目录出现两个身份
   会让用户的勾选状态一分为二。
3. **首次授权必须让用户看见实际路径**：区域第一次以 `absolute` 形态进入导出选择器时，界面必须
   显示**解析后的绝对路径**并要求用户显式确认；确认状态按「包名 + 区域 `id`」记忆。契约只规定
   「必须发生」，不规定控件形态。
4. **报告必须逐条显示绝对路径**：导出 / 导入报告里 `absolute` 区域一律给出解析后的绝对路径，
   不能只给 `label`（label 可能写得很含糊，用户无法据此判断到底授权了哪个目录）。

【现状】v1 不存在 home 外路径，因此没有系统目录护栏可比对；这四条是 v2 新开能力面必须同时带来的
约束。
【v2】第 1、2 条在解析期生效（丢整条，不进收集）；第 3、4 条在 UI 与报告层生效（不改收集结果，
但不满足即视为该能力未完成）。

---

## 6. `parent` 与区域扣除

### 6.1 目标语义

1. 子区域声明 `parent` 后，父区域**不再收录**子区域有效路径及其整棵子树；子区域独占这块路径。
2. 同一份文件只归属**一个最终区域**：按「最深匹配」归属，与声明顺序无关。
3. 父子重叠是**正常写法**，不再产生 `pluginDataAreaOverlap` 告警。
4. 无关区域之间的重叠（两个兄弟声明同一路径、两个插件声明同一路径）仍按 v1 口径：
   只收一次 + `pluginDataAreaOverlap`（`plugin-data.ts:586-590`）。
5. 父区域的 `exclude` 对子区域**仍然生效**，且是硬排除（§7.5）。
6. 父区域可以引用**已解析的动态父区域**：扣除基准是父区域的有效路径（§5.3），不是静态 `path`。
7. 父区域被环境变量搬走时，子区域的扣除基准随之移动；两者必须用**同一次解析结果**，不允许
   父用动态、子用静态各算一遍。
8. 父区域被丢弃（`unknown-parent` 之外的任何原因）⇒ 引用它的子区域同样 `unknown-parent`。
9. 引用范围只限同一 `dataDirs` 数组内，父必须显式写 `id`（已裁定）；不跨数组、不跨插件。
10. 子有效路径必须落在父有效路径之内，否则 `parent-not-ancestor` 丢整条子声明；允许多级，按
    拓扑序解析；成环时环内每条都 `parent-cycle` 丢弃（已裁定）。

### 6.2 与 v1 的差别（为什么这不是「已有能力换个名字」）

| 维度 | v1 | v2 |
|---|---|---|
| 父子重叠 | 两条区域各自整棵递归，先命中者收录 | 父区域主动让位，子区域独占 |
| `role` 归属 | 取决于声明顺序（先命中者） | 取决于区域深度（最深匹配） |
| 告警 | 每次导出报 `pluginDataAreaOverlap` | 父子重叠不告警 |
| 父 `exclude` | 只作用于自己的遍历 | 级联到子区域 |
| 动态父 | 不存在 | 按有效路径扣除 |

【现状】v1 的「先命中者」实现：`plugin-data.ts:503-508`（`seen` + `pushUnique`）、`:565-579`
（逐区域遍历、逐条 push）。单元归属另有一套「最长前缀」逻辑（`plugin-data-registry.ts:496-509`），
与收集侧的去重口径**不是同一套**——这正是 v2 要统一的缝。

### 6.3 扣除的判定口径

- 扣除对象是**有效路径**，按完整路径段比较（`isRelWithin`，`plugin-data-registry.ts:294-297`）：
  `.p/media` 扣 `.p/media/**`，不扣 `.p/media2`。
- 子区域自己的 `exclude` / `include` / cache 洞仍然生效，在扣除之后继续过滤。
- 子区域不能「重新纳入」父区域 `exclude` 掉的内容：排除判定先于归属判定（§7.5）。
- 父区域若是**文件**而非目录（`path` 指向单文件），不能有子区域：按 `unknown-parent` 丢弃子声明
  （已裁定：文件不是可被扣除的容器）。

---

## 7. `exclude` 匹配口径（v2）

### 7.1 匹配对象

- 区域相对 POSIX 路径：区域根为 `.p` 时，文件 `.p/a/b.txt` 的匹配对象是 `a/b.txt`；
- 不以 `/` 开头、不含空段、不含 `..`（归一化阶段已保证，`plugin-data-registry.ts:837-839`）。

### 7.2 通配符

| 写法 | 含义 | 示例 |
|---|---|---|
| `*` | 任意个**非 `/`** 字符，只在一段内 | `*.log` 命中 `a.log`，不命中 `a/b.log`（但见 §7.4） |
| `**` | 任意层（0 层或多层），可跨 `/` | `diag/**` 命中 `diag` 自身、`diag/x`、`diag/x/y` |
| 其他字符 | 字面量，区分大小写 | `Diag` ≠ `diag` |

【v2】`**` 的具体规则：

- 作为**完整段**出现时才具有跨层语义；`a**b` 按两个 `*` 的字面拼接处理（等价于 `a*b` 两次），
  不赋予跨层含义；
- `X/**` 额外匹配 `X` 自身（目录被整体排除）；
- `**/X` 匹配任意深度下名为 `X` 的项；
- `**` 单独出现 = 排除整棵区域（含根）。

### 7.3 不支持的语法

- `!` 反选：不支持，也不预留（与 v1 一致，issue 也确认不需要）。
- `?` / `[...]` 字符类：v2 不支持（已裁定：`exclude` 只支持 `*` 与 `**`，不引入第二套 glob 方言）。
- 正则：不支持。声明里出现正则元字符按字面量处理。
- **UNC / 网络盘路径**（这一条不是通配符语法，是**路径形态**）：`\\server\share` /
  `//server/share` 一律不支持——它与 ref 前缀 `//` 同形，无法无歧义区分（§5.5）。用户可读后果：
  网络盘 / NAS 目录**不可用**，想备份请先映射成本地盘符（`X:/…`、按 `absolute` 处理，同样要过
  §5.6 的黑名单）。

### 7.4 无 `/` 模式的 basename 兼容（保留）

【现状】不含 `/` 的模式除了整路径匹配，还额外按 basename 匹配（`plugin-data-registry.ts:470-473`），
所以 `*.log` 能命中 `sub/dir/a.log`。

【v2】保留这条兼容口径。理由：v1 已上线，`*.log` 是 issue 明确要的写法；改成「必须写 `**/*.log`」
会让存量声明静默失效（从「排掉」变成「不排」＝多收）。新增 `**` 是扩展，不是替换。

### 7.5 `exclude` 是硬排除

- 排除判定先于 `include`、归属、去重；
- 子区域**不能**用 `include` / `parent` / 更深的 `path` 把父 `exclude` 掉的内容重新纳入；
- 命中即不收录、不计数为「缺失」以外的任何成功（`required` 仍按最终 0 文件判定，§4.9）。

---

## 8. `role` 与 cache 挖洞

【现状】`role: 'cache'` 的区域只用于「知道但不带」：

- 收集所有 cache 区域，得到「洞」清单（`plugin-data-registry.ts:405-433`）；
- 任何路径只要落在某个洞内（同 root、整段前缀），在收集侧跳过（`plugin-data.ts:535`、`:571`）；
- 导入侧同样拒绝写入洞内路径（`plugin-data.ts:773`、`:877`）。

**所以 cache 不需要父区域 `exclude` 它**：任何更浅的 `config` / `assets` 区域都会自动避开
`role: 'cache'` 的子区域。v1 文档原先说反了（「只写 cache 不挖洞，父区域照样会收」），是
实现先行于文档的一处偏差，现已在 `c6f71c72` 按代码改正，两份文档口径一致。

【v2】保留该语义，并写清边界：

- `cache` 的洞按**有效路径**计算（动态父/子同样适用）；
- 洞只对**同 root** 生效（`isUnderCacheHole` 先比 root，`:441-453`）；
- `cache` + `backup: 'take'` 落 `pluginAssets`（§4.7），不进 `pluginData`；
- `cache` 区域本身不参与父/子扣除的「归属」竞争——它不产生收录，只产生洞。

---

## 9. 版本与兼容

### 9.1 v2 声明被 v1 实现读到（降级矩阵）

v1 实现只读它认识的键（`plugin-data-registry.ts:803-806`），未知字段静默忽略。逐项后果：

| v2 声明里的东西 | v1 实现的行为 | 后果 | 危险度 |
|---|---|---|---|
| `resolve` | 忽略 | 按静态 `path` 收集 | 低（收默认位置） |
| `allowOutsideHome: true` + 外置盘路径 | 不认识该字段，也不认识 `resolve`，只按静态 `path` 收 | **外置盘数据整块不进包，且不报错** | 中（静默少收，比 `**` 的多收轻但更隐蔽） |
| `parent` | 忽略 | 父、子各自整棵收集；先命中者收录，报 `pluginDataAreaOverlap` | 中（`role` 可能错） |
| `exclude: ["diag/**"]` | `**` 不跨层（`:481-488`） | 只排掉一层；更深层**被多收** | **高（多收）** |
| `env` | 命中即整条跳过（`plugin-data.ts:530-534`） | 区域为空 + 告警 | 中（少收） |
| `role: 'cache'` + `backup: 'take'` | 显式 `take` 被丢（`:820`、`:846`） | 按 `cache` 默认 `skip` | 低 |
| `dsh.dataDirsVersion` | 忽略 | 无影响 | 低 |

**结论**：v2 声明在 v1 主机上**不会崩，但可能多收**（`**`），也可能把子区域的 `role` 收错（`parent`）。
因此：

1. 面向混合版本分发的插件，v2 声明应保证「即使按 v1 解释也不多收」——最省事的写法是
   `exclude` 只用纯目录名与无 `/` 通配（v1 已能整棵排除），把 `**` 留给确定运行 v2 的场景；
2. v2 实现只在 `dsh.dataDirsVersion >= 2` 时启用新语法（§2）；未标记的声明即使写了 `**`
   也按 v1 口径解释，避免「升级宿主后同一份声明行为突变」；
3. 反向（v1 声明被 v2 实现读到）必须逐字节等价 v1：不写新字段 = 旧行为。

**用户可见后果（`resolve` / `parent` 在 v1 主机上失效）**——这是 v2 声明最容易被忽略的降级：

- 插件写了 `resolve` 指向自己配置里的真实目录；v1 主机忽略 `resolve`，只按静态 `path` 收集。
  用户会看到「这个插件的数据导出了」，但拿到的是**静态 `path` 那份，不是插件此刻真正在用的目录**；
  如果 `path` 只是随手写的占位，用户会得到一份空或过期的数据，而且**不报错**。
- `parent` 同理：父、子各自整棵收集，子区域的 `role` 可能在去重后归错（例如本该进
  `pluginAssets` 的落进 `pluginData`），只留一条 `pluginDataAreaOverlap` 告警。
- 因此声明作者必须把 `path` 写成「真实的默认位置」，而不是为了占位随便填——它是 v1 机上唯一的
  收集依据（§4.1「身份锚 + 降级路径」）。

### 9.2 对存量备份 / 恢复的影响

- **包内身份不变**：ref 仍是 home 相对路径（`@$/` 前缀表示 `dshHome`），v2 不引入新形态。
- **导出侧**：`env` 语义改变后，同一份声明可能从「空 + 告警」变成「从变量位置收集」；
  `resolve` 让收集位置依赖插件自己的配置文件，配置改一次，导出内容就变一次（但身份不变，
  勾选状态不丢）。
- **恢复侧**：导入白名单在**目标机**重算（`plugin-data.ts:741-803`、`:857-884`），不读导出机的
  解析结果。如果目标机上 `env` / `resolve` 解析出的位置与包内 ref 不匹配，这些条目会被判
  `adapter.pluginDataPathNotAllowed` 并**不落盘**——这是有意的 fail-closed，不是 bug。
- **旧包**：v1 产出的包在 v2 实现下行为不变（ref 与区域解析都没有 v2 专属形态）。
- **`resolve` 依赖目标机插件配置**：目标机没装插件、或配置文件缺失 → 回 `default` / `path`，
  包内落在动态位置的条目可能被拒写。v2 落地时必须把这条写进导入报告文案（§9.4）。

### 9.3 版本号与分区载荷

沿用 v1：这是文件类分区，包内不新增 JSON 载荷；`SECTION_DATA_VERSION` 不因 v2 改变。
v2 是**声明语法**的版本，不是包格式的版本。落地时是否需要 MINOR/MAJOR 由 SemVer 判据另行裁定
（新增字段 = 兼容新增，但 `env` 语义变化属于行为变更，倾向 MINOR + CHANGELOG 明示）。

### 9.4 导入侧校验：`absolute` 根（方案 B 的安全底线）

方案 B 的风险全部集中在导入：包内 ref 是**导出机**的绝对路径，直接照着写会落到目标机同一路径，
那可能是别人的目录、另一个盘、甚至不存在的盘。三条硬规则，缺一条方案 B 就不成立：

1. **以目标机声明为准**：导入时以目标机本机声明（同一插件、同一区域）解析出的绝对路径作为唯一
   写回目标；包内 ref 里的绝对路径**只作比对**，绝不直接当写回目标。
2. **不一致 ⇒ `Error`，零写入**：两者规范化后不一致（不同盘符、不同根目录、大小写按下面口径不同）
   ⇒ 该区域**全部**计划项判 `Error`（`absolute-target-mismatch`），不静默写到别处，也不降级成
   默认路径。降级会把数据写进 home 内同名相对位置，用户以为恢复成功、实际多出一份影子数据。
3. **目标机未授权 ⇒ `Skip` + 告警**：目标机没有该声明（插件未装，或未写 `allowOutsideHome: true`）
   ⇒ 该区域全部计划项判 `Skip`，告警 `absolute-not-authorized`，理由写「目标机未授权该绝对路径」。
   绝不因为「包里写着绝对路径」就自动授权——授权只能来自目标机的声明。

**比对口径**（已裁定）：**只做三项归一**——分隔符统一为 `/`、去掉尾部斜杠、盘符字母转大写；
其余**严格逐字节比较**，不做大小写折叠，也不 `realpath`、不解析符号链接、不跟随 junction。

不一致 ⇒ 该区域全部计划项 `Error`（`absolute-target-mismatch`），报告同时给出**包内原值**与
**本机解析原值**两个字符串，让用户自己看出差在哪一个字符。

为什么推翻「按平台猜大小写」的直觉：NTFS 支持**按目录**开启大小写敏感
（`fsutil file setCaseSensitiveInfo`），所以「Windows 就是大小写不敏感」是错的，靠平台猜会真的
猜错；而一次能看见、能解释的拒绝，比静默写到大小写不同的另一个目录要好。

**报告可见性**：`Error` / `Skip` 都必须带区域路径与原因码；`Error` 按区域整块失败，不允许
「部分文件写成功」的部分成功态。`absolute-target-mismatch` / `absolute-not-authorized` 同样需要
新增字典键与导入报告行。

---

## 10. 与 v1 的差异清单

| # | 条目 | v1 行为（证据） | v2 行为 | 破坏性 | 存量包影响 |
|---|---|---|---|---|---|
| D1 | `exclude` 的 `**` | 每个 `*` 都不跨 `/`（`plugin-data-registry.ts:481-488`） | `**` 跨任意层，`X/**` 含 `X` 自身 | 否（新语法） | 旧包不含 `**` 的语义，读取行为不变 |
| D2 | `env` | 命中即整条跳过 + 告警（`plugin-data.ts:439-452`、`:530-534`） | 跟到变量位置收集 | **是** | 导出内容可能变多；旧包恢复不受影响 |
| D3 | `resolve` | 不存在 | 从 JSON 解析动态路径，三态回落 | 否（新字段） | 无 |
| D4 | `parent` | 不存在；父子重叠先命中者收录 + 告警（`plugin-data.ts:586-590`） | 子区域从父区域扣除，最深匹配独占，不告警 | 否（新字段） | 无 |
| D5 | 父 `exclude` 级联 | 不适用（无父子语义） | 对子区域硬生效 | 否 | 无 |
| D6 | `backup: 'take'` | **双重不成立**：`:820` 归一后只在 `:846` 写 `skip`，显式 `take` 丢失；即便保留，`areaSection`（`:257-260`）对 `cache` 仍返回 `null` | 显式 `take` 生效；`cache` + `take` 落 `pluginAssets`（§4.7） | **是**（行为修正） | 旧包无影响；旧声明里写了 `take` 的缓存区域会开始进包 |
| D7 | `role: 'cache'` 的洞 | 已实现（`:418-433`、`plugin-data.ts:535`、`:877`） | 保留，并明确按有效路径计算 | 否 | 无 |
| D8 | 无关区域重叠 | 收一次 + `pluginDataAreaOverlap` | 不变 | 否 | 无 |
| D9 | `dsh.dataDirsVersion` | 不存在（未知字段忽略） | 版本门：`>= 2` 才启用新语法 | 否 | 无 |
| D10 | `label` / `id` / `include` / `required` / `path` 归一 | 见 §4 | 不变 | 否 | 无 |
| D11 | 写侧白名单范围 | v1 文档第 172 行只写两类（内置 + 声明区域）；代码还有第三类**预留根** `plugin-data/<pkg>`（`plugin-data-registry.ts:676-696` 的 `reservedRootSources`，含 `assets`/`cache` 子区域与 `excludeRel: ['assets','cache']`） | 按代码口径写进契约：白名单 = 内置 + 声明区域 + 预留根 | 否（口径更正） | 这是「已安装但未声明」的插件备份能落地的唯一通道，文档漏写会让实现者删掉它。v1 文档已在 `c6f71c72` 补上第三类。 |
| D12 | 内置覆盖范围 | v1 文档第 149/152 行说只挡「同一个目录」，示例 `.dsh-wallpaper-engine/user-media` 仍生效；实际按 `isRelWithin` 覆盖**整棵子树**（`:555-568` 的 `builtinCoverage` + `:571-573` 的 `coveredBy`），该示例实测被挡 | 写明「同路径或子树」；示例换成不在任何内置区域子树下的路径 | 否（口径更正） | 存量声明若踩在子树里，本来就被挡，行为不变。v1 文档已在 `c6f71c72` 按子树口径改正，并把示例换成不在任何内置区域子树下的路径。 |
| D13 | `~` 前缀 | v1 文档第 94/213 行说 `~/.x` 被拒；当时 `normalizeHomeRel`（`:283-292`）**没有 `~` 检测**，`~/.my-plugin` 被收进 `<osHome>/~/.my-plugin`。代码已在 `802f7609` 补上（`:294` 拒整段 `~`），v1 文档已在 `c6f71c72` 同步为「含 `~` 段」的理由 | `path` 拒绝含 `~` 段（`invalid-path`）；`resolve` 结果允许 `~`，先展开再判（§4.1.1） | **是**（声明被拒） | 写了 `~` 的存量声明从「静默收错目录」变成「明确报 `invalid-path`」 |
| D14 | home 之外的解析结果 | 不存在；`env` 只判「是否等于默认位置」，超出 home 没有表示能力（`plugin-data.ts:439-452`） | 区域级 `allowOutsideHome` + 第三种根 `absolute` + `//` ref + 导入侧目标校验 + §5.6 范围约束（§4.12、§5.5、§5.6、§9.4） | **是**（新字段 / 新根） | 不写开关 ⇒ 行为不变；旧包没有 `//` ref |
| D15 | 区域身份形状 | `unitIdOf` 只返回 `'id:' + areaId`（`plugin-data.ts:659`），外层拼 `<section>:`（`file-collection.ts:601`），**全程不含包名**；`id` 唯一性只在单个数组内判（`plugin-data-registry.ts:807`）⇒ 跨插件同 `id` 必撞（勾一个等于勾两个） | `<section>:id:<包名>/<id>`；无 `id` 的区域、内置区域与预留根**不变** | **是**（身份形状变更） | 需配一次性迁移，见 §5.2；只影响写过 `id` 的区域 |

---

## 11. 验收用例表

> 目标：每条都能直接写成测试。建议新增 src/core/plugin-data-registry-v2.test.ts 与
> src/adapters/plugin-data-v2.test.ts（**尚不存在**）。目录树用 home 相对路径表示；
> 「收录」指进入 `pluginData` / `pluginAssets` 的最终 ref 集合（`@$/` 前缀表示 `dshHome`，
> `//` 前缀表示 `absolute`，其余为 `osHome` 相对路径；§5.4）。

### C1 `**` 跨层

- 声明：`[{ "path": ".p", "exclude": ["diag/**"] }]`
- 目录树：`.p/a.txt`、`.p/diag/x.txt`、`.p/diag/deep/y.txt`、`.p/diag2/z.txt`
- 期望收录：`.p/a.txt`、`.p/diag2/z.txt`
- 期望告警：无
- 断言点：`diag` 与 `diag/deep` 两层都不进包；`diag2` 不被误伤（段边界）。

### C2 目录自身被排除

- 声明：`[{ "path": ".p", "exclude": ["tmp/**"] }]`
- 目录树：`.p/tmp`（**普通文件**）、`.p/tmp2/a.txt`
- 期望收录：`.p/tmp2/a.txt`
- 断言点：`X/**` 命中 `X` 自身，不只是命中 `X/` 下的内容。

### C3 父子扣除

- 声明：
  `[{ "id": "root", "path": ".p" }, { "id": "media", "parent": "root", "path": ".p/media", "role": "assets" }]`
- 目录树：`.p/a.txt`、`.p/media/m1.bin`、`.p/media/sub/m2.bin`
- 期望收录：`pluginData = [".p/a.txt"]`；`pluginAssets = [".p/media/m1.bin", ".p/media/sub/m2.bin"]`
- 期望告警：无 `pluginDataAreaOverlap`
- 断言点：每个文件恰好出现一次；父区域不含 `media` 下的任何路径。

### C4 父 `exclude` 压子（不可重新纳入）

- 声明：
  `[{ "id": "root", "path": ".p", "exclude": ["media/secret"] }, { "id": "media", "parent": "root", "path": ".p/media", "role": "assets", "include": ["secret", "ok"] }]`
- 目录树：`.p/media/ok.bin`、`.p/media/secret/s.txt`
- 期望收录：`pluginAssets = [".p/media/ok.bin"]`
- 断言点：子区域的 `include` 不能把 `secret` 拉回来；`required: true` 时若最终为 0 才报
  `adapter.pluginDataRequiredMissing`。

### C5 优先级：env > resolve > 静态 path

- 声明：
  `[{ "path": ".p", "env": ["P_DIR"], "resolve": { "from": "config.json", "key": "dataDir", "default": ".p-resolved" } }]`
- 前置：`P_DIR=~/.p-env`；区域根 `config.json` 里 `dataDir = "<home>/.p-file"`
- 目录树：`.p-env/e.txt`、`.p-file/f.txt`、`.p/p.txt`、`.p-resolved/r.txt`
- 期望收录：`[".p-env/e.txt"]`
- 断言点：只走 env；`resolve` 与 `path` 都不参与。

### C6 resolve 成功（env 未设）

- 同 C5 声明，`P_DIR` 未设；`config.json` 的 `dataDir` 为绝对路径 `<home>/.p-file`
- 期望收录：`[".p-file/f.txt"]`
- 断言点：解析结果是非空绝对路径 ⇒ 直接采用。

### C7 resolve 非法 → 回 default + `resolve-invalid`

- 同 C5 声明；`config.json` 的 `dataDir` 为 `"./relative"`（或含 `\u0000`）
- 期望收录：`[".p-resolved/r.txt"]`
- 期望告警：`adapter.pluginDataResolveInvalid`（文档名 `resolve-invalid`）
- 断言点：非法值不被「修一下」；与「没配」同形，但留痕。

### C8 unknown-parent（两个子用例）

**C8a —— 没有上层区域可归属**：

- 声明：`[{ "id": "a", "path": ".p/a" }, { "path": ".p/x", "parent": "nope" }]`
- 目录树：`.p/a/1.txt`、`.p/x/2.txt`
- 期望收录：`[".p/a/1.txt"]`
- 期望告警：`adapter.pluginDataDeclarationDropped`（reason `unknown-parent`）
- 断言点：子声明被丢弃后**不产生隐式区域**；`.p/x/2.txt` 无人声明，故不收录。

**C8b —— 丢弃后回落到上层区域**：

- 声明：`[{ "id": "root", "path": ".p" }, { "path": ".p/x", "parent": "nope", "role": "assets" }]`
- 目录树：`.p/a.txt`、`.p/x/2.txt`
- 期望收录：`pluginData = [".p/a.txt", ".p/x/2.txt"]`；`pluginAssets = []`
- 期望告警：`adapter.pluginDataDeclarationDropped`（reason `unknown-parent`）
- 断言点：子声明消失 ⇒ 父区域恢复整棵收集（不留下一个洞），且 `role: assets` 不再生效。

### C9 `*.log` 任意层级（basename 兼容）

- 声明：`[{ "path": ".p", "exclude": ["*.log"] }]`
- 目录树：`.p/a.log`、`.p/sub/b.log`、`.p/keep.txt`
- 期望收录：`[".p/keep.txt"]`
- 断言点：v1 兼容口径不能被 `**` 的引入破坏。

### C10 兄弟区域重叠仍告警

- 声明：`[{ "path": ".p" }, { "path": ".p", "role": "assets" }]`（无 `parent`）
- 目录树：`.p/a.txt`
- 期望收录：`.p/a.txt` 恰好一次（先命中者）
- 期望告警：`adapter.pluginDataAreaOverlap`
- 断言点：只有父子关系免告警，兄弟冲突照旧。

### C11 cache 洞（无需父 `exclude`）

- 声明：`[{ "path": ".p" }, { "path": ".p/cache", "role": "cache" }]`
- 目录树：`.p/a.txt`、`.p/cache/c.bin`
- 期望收录：`[".p/a.txt"]`
- 断言点：`.p/cache` 整棵被挖掉；`pluginData` 里没有 cache 文件。

### C12 `backup: 'take'` 修复（`cache` 落 `pluginAssets`）

- 声明：`[{ "path": ".p/cache", "role": "cache", "backup": "take" }]`
- 目录树：`.p/cache/c.bin`
- 期望收录：`pluginAssets = [".p/cache/c.bin"]`；`pluginData = []`
- 断言点：显式 `take` 不再被 `:846` 丢掉；`areaBackup()` 返回 `'take'`；`areaSection()` 对
  `cache` + `take` 返回 `pluginAssets`（破 `:257-260` 的 `null`）；`pluginData` 不被污染。

### C13 `path` 含 `~` 被拒（v2 收紧）

- 声明：`[{ "path": "~/.my-plugin" }]`
- 目录树：`~/.my-plugin/a.txt`（即 `<osHome>/~/.my-plugin/a.txt`）
- 期望收录：`[]`
- 期望告警：`adapter.pluginDataDeclarationDropped`（reason `invalid-path`）
- 断言点：不再收进字面的 `<osHome>/~/.my-plugin`（v1 的 bug，§4.1.1）。

### C14 `resolve` 结果带 `~` 先展开

- 声明：`[{ "path": ".p", "resolve": { "from": "config.json", "key": "dataDir", "default": ".p" } }]`
- 前置：`.p/config.json` 里 `dataDir = "~/.p-file"`
- 目录树：`.p-file/f.txt`、`.p/p.txt`
- 期望收录：`[".p-file/f.txt"]`
- 断言点：`~` 展开在绝对性判定之前；不得把 `~` 当字面目录名。

### C15 `allowOutsideHome` 缺省 + 外置盘 ⇒ 不收录

- 声明：
  `[{ "path": ".we", "role": "assets", "resolve": { "from": "config.json", "key": "weAssetsDir", "default": ".we/user-media" } }]`
- 前置：`.we/config.json` 里 `weAssetsDir = "D:/we-assets"`
- 目录树：`D:/we-assets/a.bin`、`.we/user-media/b.bin`
- 期望收录：`pluginData = []`；`pluginAssets = []`
- 期望告警：`path-outside-home`
- 断言点：不收录外置盘；**也不回落 `default`**（`.we/user-media/b.bin` 同样不进包）。

### C16 `allowOutsideHome: true` + 外置盘 ⇒ 收录为 `absolute`

- 声明：C15 基础上加 `"id": "we-assets"` 与 `"allowOutsideHome": true`（启用开关必须写 `id`，§5.5）
- 期望收录：`pluginAssets = ["//D:/we-assets/a.bin"]`
- 期望单元：id `pluginAssets:id:<pkg>/we-assets`（身份锚在 `id` + 包名，不含绝对路径，§5.2），渲染层显示 `D:/we-assets` +「home 外」标记（§5.5）
- 断言点：ref 带 `//` 前缀；`pluginData` 仍为空；home 内默认目录不被收。

### C17 跨机导入：目标不一致 / 未授权

**C17a —— 目标机声明解析到另一个绝对路径**：

- 包：C16 的包（ref `//D:/we-assets/a.bin`）
- 目标机：同一插件声明解析到 `E:/we-assets`；或仅大小写不同（`D:/WE-ASSETS`）——按 §9.4 的
  「只归一三项」口径，后者同样是 `Error`
- 期望：该区域**全部**计划项 `Error`（`absolute-target-mismatch`），`written = 0`
- 断言点：不写 `E:/we-assets`，也不回落到 `path`；报告带区域路径、原因码、包内原值与本机解析原值。

**C17b —— 目标机没装插件 / 没写开关**：

- 包同上
- 目标机：无该声明，或声明不带 `allowOutsideHome`
- 期望：该区域全部计划项 `Skip`，告警 `absolute-not-authorized`，`written = 0`
- 断言点：包内的绝对路径不构成授权；不写入任何位置。

> 维护注记：本节开头的两个测试文件名**不加反引号**——文件尚未创建，加了会被
> `scripts/check-doc-paths.mjs` 判为失效引用（`missing`）。等测试落地后再补反引号。

### C18 跨插件同 `id`：不撞车 + 迁移三态

- 声明：包 A `[{ "id": "main", "path": ".a" }]`；包 B `[{ "id": "main", "path": ".b" }]`
- 期望单元：`pluginData:id:<pkgA>/main` 与 `pluginData:id:<pkgB>/main`（§5.2），勾选互不影响
- 期望告警：无（不同插件、不同数组，不构成 `duplicate-id`）
- 迁移三态：
  1. 只有包 A 声明 `id: "main"` ⇒ 旧键 `pluginData:id:main` 重写为 `pluginData:id:<pkgA>/main`；
  2. A、B 都声明 `id: "main"` ⇒ 旧键无法判定归属 ⇒ **丢弃该勾选** + 一条告警（「无法自动迁移，
     需用户重新勾选」）；
  3. 无 `id` 的区域 ⇒ 旧键形状不变，零迁移。
- 断言点：同一 `id` 在两根下产出两个不同 unit id；迁移三种情形各一条用例；内置区域与预留根的
  单元 id 一个字都不变。

### C19 `resolve` 目标的恶意 / 超大形态

- 声明：同 C6（`resolve.from: "config.json"`）
- 前置 a：`config.json` 是指向别处的符号链接（或 junction）⇒ 视为读不到，回 `default`，
  **不记** `resolve-invalid`（与「文件不存在」同形）
- 前置 b：`config.json` 是普通文件但 > 64 KiB ⇒ 回 `default` + `resolve-invalid`（detail 说明超限）
- 前置 c：`config.json` 是目录 / FIFO ⇒ 同 a
- 断言点：`lstat` 判形态先于读取；三种形态都不解析内容；一轮收集内读取计数为 1（用桩函数验证
  「只读一次」）。

### C20 越界绝对路径：黑名单与祖先

- 声明：C16 的 `absolute` 区域，`config.json` 的 `weAssetsDir` 依次取 `C:/Windows`、`/etc`、
  `/home/<其他用户>`、`C:/`（盘符根）、`/`、当前 home 本身
- 期望：每条都**丢整条区域**，告警 `absolute-forbidden`（§5.6），不收录任何文件
- 断言点：黑名单按归一化路径的**段前缀**判定（`C:/Windows2` 不被误伤）；祖先目录与「等于 home」
  同码；写了 `allowOutsideHome: true` 也不放行。

### C21 `normalizeHomeRel` 必须拒绝 `/` 开头（钉 `//` 不相交性）

- 输入：`"/x"`、`"//D:/x"`、`"//home/u/x"`、`"/"`
- 期望：全部返回 `null`
- 断言点：这条用例是 §5.5「`//` 与 `osHome` ref 结构上不相交」的**唯一前提**；它一旦失败，三类
  ref 会静默撞车，`//` 方案当场失效——所以它必须是源码级守卫，不是注释里的口头承诺。

---

## 12. 裁定沿革（无待裁定）

**Q1–Q13 已全部裁定，本节不再有待裁定项。** 每条一句，指向正文落点：

| # | 裁定 | 落点 |
|---|---|---|
| Q1 | `resolve.from` 相对区域根、禁 `..` 逃出；`key` 只单层键名 | §4.10 |
| Q2 | `parent` 只允许同一 `dataDirs` 数组内互引，父必须显式写 `id` | §4.11、§6.1 |
| Q3 | 子有效路径不在父之下 ⇒ `parent-not-ancestor`，丢整条子声明 | §4.11、§6.1、§5.1 |
| Q4 | 允许多级 `parent`，按拓扑序；成环 ⇒ 环内全部 `parent-cycle` | §4.11、§6.1 |
| Q5 | `cache` + `backup: 'take'` 落 `pluginAssets`（不是 `pluginData`） | §4.7、§8 |
| Q6 | **方案 B**：默认不收录 home 外路径；区域级 `allowOutsideHome: true` 解锁第三种根 `absolute`；导入侧校验目标路径（细则：`id` 必填与命名空间 §5.2、`parent` 同根 §4.11、比对口径 §9.4） | §4.12、§5.5、§9.4 |
| Q7 | 版本键 `dsh.dataDirsVersion`，缺省 1；v1 主机静默降级到静态 `path` | §2、§9.1 |
| Q8 | `resolve` 存在时 `path` 仍必填（身份锚 + 降级）；`default` 基准 = `path` 的父目录 | §4.1、§4.10 |
| Q9 | 父区域不能是 `cache`、不能是单文件，命中按 `unknown-parent` | §4.11、§6.3 |
| Q10 | `exclude` 只支持 `*` 与 `**`，不支持 `?` / `[...]` | §7.3 |
| Q11 | `include` / `exclude` 基准始终是有效路径 | §4.8、§6.3、§7.1 |
| Q12 | `resolve` 结果允许 `~`，先展开再判；v1 的 `path` 改为拒绝含 `~` 段（v1 有 bug、v2 修） | §4.1.1 |
| Q13 | 区域身份加包名：有 `id` ⇒ `<section>:id:<包名>/<id>`；无 `id` 区域、内置区域、预留根**不变**；配一次性迁移（单包声明 ⇒ 重写；多包同 `id` ⇒ 丢弃勾选 + 告警；无 `id` ⇒ 零迁移） | §5.2、§10 D15、§11 C18 |

Q12 的「v1 改代码」不在本文件范围内（本文件只定 v2 语义与 v1 的缺陷记录）。

**Q6 的三条延伸细则也已裁定并回填正文**（`id` 必填与命名空间、`parent` 同根、导入比对口径
见 §5.2 / §4.11 / §9.4）。

**Q13 已由用户拍板**（「可以需要这么改」，接受存量勾选失效并配迁移）。本节共 **十三条**裁定，
**无待裁定**。

---

## 13. 引用行号清单（供复核）

| # | 位置 | 本文引用的事实 |
|---|---|---|
| E1 | `src/core/plugin-data-registry.ts:21-23` | 四条不变量：不猜、cache 不收录、env 覆盖即跳过、段边界判定 |
| E2 | `src/core/plugin-data-registry.ts:36-39` | `PluginDataRole` / `PluginDataBackup` 类型 |
| E3 | `src/core/plugin-data-registry.ts:61-101` | `PluginDataArea` 字段集合（无 `resolve` / `parent`） |
| E4 | `src/core/plugin-data-registry.ts:238-243` | `sectionOfRole`：`cache` → `null` |
| E5 | `src/core/plugin-data-registry.ts:246-250` | `areaBackup`：显式优先，否则 cache→skip |
| E6 | `src/core/plugin-data-registry.ts:257-260` | `areaSection`：backup=skip 或 cache → 不进包 |
| E7 | `src/core/plugin-data-registry.ts:288-297` | `normalizeHomeRel` 拒绝清单：空串、`.`,`..` 段、`~` 段（`:294`，`802f7609` 补上）、尾斜杠、前导 `/`、盘符、NUL |
| E8 | `src/core/plugin-data-registry.ts:294-297` | `isRelWithin` 段边界 |
| E9 | `src/core/plugin-data-registry.ts:299-310` | `areaKey` 身份编码 |
| E10 | `src/core/plugin-data-registry.ts:312-346` | ref 编解码与 `@$` 保留前缀 |
| E11 | `src/core/plugin-data-registry.ts:367-379` | `dshHomePrefixInOsHome` |
| E12 | `src/core/plugin-data-registry.ts:389-403` | `dshHomeRelOfOsHomeRel` |
| E13 | `src/core/plugin-data-registry.ts:405-433` | `cacheHolesOf` |
| E14 | `src/core/plugin-data-registry.ts:441-453` | `isUnderCacheHole`（同 root、段边界） |
| E15 | `src/core/plugin-data-registry.ts:455-478` | `isExcludedRel`：区域相对、整棵、basename 兼容 |
| E16 | `src/core/plugin-data-registry.ts:481-488` | `globSegmentMatch`：`*` → `[^/]*`（`**` 不跨层） |
| E17 | `src/core/plugin-data-registry.ts:496-509` | `areaOfPath` 最长前缀优先的理由 |
| E18 | `src/core/plugin-data-registry.ts:555-573` | `builtinCoverage`（内置 cache 不产生覆盖）+ `coveredBy` 走 `isRelWithin`：覆盖含**整棵子树** |
| E19 | `src/core/plugin-data-registry.ts:590-629` | `resolveDeclaredOverlaps`：内置优先、逐区域 shadow |
| E20 | `src/core/plugin-data-registry.ts:733-747` | `normalizeAreaLabel`：≤40、无控制字符 |
| E21 | `src/core/plugin-data-registry.ts:749-761` | `normalizeAreaId` 正则与长度 |
| E22 | `src/core/plugin-data-registry.ts:764-770` | `isWithinAnyPrefix` 段边界 |
| E23 | `src/core/plugin-data-registry.ts:787-859` | `parseDeclaredAreas` 全流程 |
| E24 | `src/core/plugin-data-registry.ts:799-817` | `not-an-object` / `reserved-prefix` / `invalid-path` |
| E25 | `src/core/plugin-data-registry.ts:818-820` | `role` / `backup` 归一 |
| E26 | `src/core/plugin-data-registry.ts:821-830` | `invalid-id` / `duplicate-id` |
| E27 | `src/core/plugin-data-registry.ts:831-839` | `include` / `env` / `exclude` 逐项过滤 |
| E28 | `src/core/plugin-data-registry.ts:840-853` | 区域组装：恒 `osHome`；`:846` 只写 skip |
| E29 | `src/core/plugin-data-registry.ts:867-871` | `parseDeclaredDataDirs` 旧包装 |
| E30 | `src/adapters/plugin-data.ts:439-452` | `envOverrideOf`：首个非空、与默认不同才算覆盖 |
| E31 | `src/adapters/plugin-data.ts:488-601` | `listRelPaths` 收集主流程 |
| E32 | `src/adapters/plugin-data.ts:503-508` | `seen` + `pushUnique`（先命中者） |
| E33 | `src/adapters/plugin-data.ts:530-534` | env 命中即整条跳过 + 告警 |
| E34 | `src/adapters/plugin-data.ts:535`、`:571` | 收集侧 cache 洞 |
| E35 | `src/adapters/plugin-data.ts:565-579` | exclude / include / cache / 敏感文件逐条过滤 |
| E36 | `src/adapters/plugin-data.ts:580-584` | `required` 判据 |
| E37 | `src/adapters/plugin-data.ts:586-590` | `pluginDataAreaOverlap` 告警 |
| E38 | `src/adapters/plugin-data.ts:608-612` | 敏感文件判据（路径 + 文件名） |
| E39 | `src/adapters/plugin-data.ts:741-803` | 导入白名单 |
| E40 | `src/adapters/plugin-data.ts:768-779` | 白名单判定：区域 / exclude / include / cache / 敏感 |
| E41 | `src/adapters/plugin-data.ts:857-884` | apply 前二次白名单（纵深防御） |
| E42 | `src/adapters/plugin-data-declared.ts:75-95` | `scanDeclaredDataSources` 逐区域扫描 |
| E43 | `src/adapters/plugin-data-declared.ts:82-93` | 只读本 profile 已安装的 manifest |
| E44 | `src/adapters/messages.ts:36`、`:54-55` | env / overlap / required 告警键 |
| E45 | `src/adapters/messages.ts:57-61` | 五个 dropped reason 的文案键 |
| E46 | `src/adapters/messages.ts:68` | `adapter.pluginDataDeclaredShadowed` |
| E47 | `src/core/plugin-data-registry.test.ts:513` | 「backup 只认 skip」被测试钉死 |
| E48 | `docs/contracts/plugin-data-declaration.md:90`（原 `:88`） | v1 文档曾承诺「写 take 可带走缓存」（与代码不符），已在 `c6f71c72` 改正 |
| E49 | `docs/contracts/plugin-data-declaration.md:78`、`:223`（原 `:76`、`:220`） | v1 文档曾说 cache 不挖洞（与代码不符），已在 `c6f71c72` 改正 |
| E50 | `src/core/plugin-data-registry.ts:676-696` | `reservedRootSources`：写侧白名单第三类「预留根 `plugin-data/<pkg>`」，含 `assets`/`cache` 子区域与 `excludeRel: ['assets','cache']` |
| E51 | `docs/contracts/plugin-data-declaration.md:96`、`:215`（原 `:94`、`:213`） | v1 文档曾说 `~/.x` 被拒，但当时代码无 `~` 检测（见 D13）；代码已在 `802f7609` 补上，文档已在 `c6f71c72` 同步理由 |
| E52 | `src/core/plugin-data-registry.ts:41-49` | `PluginDataRoot` 两档：注释 `41-48`、类型 `:49`（v2 加 `absolute`） |
| E53 | `src/adapters/units.ts:72-77` | 单元 id = `sectionId + ':' + unit`，`label = unit`：绝对路径不进 key 后，外置盘显示名只能靠区域 `label` 或渲染侧标记（不改 units.ts） |
| E54 | `src/sync/partial-apply.ts:71` | `itemId.split(':')[0]` 取分区 id：确认「key 里出现 `:` 不会破解析」的退路；v2 最终不依赖它（§5.5 让绝对路径不进 keyspace） |
| E55 | `src/adapters/file-collection.ts:601` | 单元 id 外层拼 `${this.id}:`（分区前缀），`unitIdOf(rel)` 的返回值整体作为后半个 id |
| E56 | `src/adapters/plugin-data.ts:659` | `unitIdOf` 只返回 `'id:' + areaId`，**不含包名** ⇒ 跨插件同 `id` 必撞（D15 / Q13 的缺陷证据） |
| E57 | `src/core/plugin-data-registry.ts:807`、`:837`、`:841` | `usedIds` 只在**单个 `dataDirs` 数组内**判重（`invalid-id` / `duplicate-id`）⇒ `id` 的唯一性范围小于 unit id 的全局范围 |

---

## 14. 落地顺序建议（非契约，供排期）

1. **先修 v1 的既有偏差**（不动本文件）：`backup: 'take'`、`~` 检测、v1 文档第 76/220/88/94/213 行。
   理由：v2 的 D6 / D13 依赖「v1 口径先自洽」这个前提，前提不成立时 v2 无处落地。
2. **纯函数先行**：`**` 匹配、`resolve` 三态、`parent` 拓扑解析都可以先做成无 I/O 的纯函数 + 单测
   （§11 的 C1–C4、C7、C8）。
3. **再接收集 / 导入两条链**：收集侧（`plugin-data.ts:488-601`）与导入侧（`:741-803`、`:857-884`）
   必须共用同一份「有效路径 + 归属」计算结果，否则又会出现两套口径。
4. **区域身份加包名 + 一次性迁移**：范围只有 `unitIdOf` 的返回值（`plugin-data.ts:659`）与迁移读旧
   勾选的那一处，但它是 `absolute` 的前置——`absolute` 必须写 `id`，不先修命名空间就等于批量制造
   撞车（§5.2、§11 C18）。
5. **`absolute` 根（方案 B）**：先写 `normalizeAbsPath` 纯函数 + `//` ref 编解码 + 单测（C15–C17）、
   `normalizeHomeRel` 拒绝 `/` 开头的守卫（C21）、`resolve` 读取上限与 `lstat` 形态判定（C19）、
   黑名单与祖先判定（§5.6、C20），再接导入侧校验与 UI 的「首次授权显示实际路径」。跨机导入的
   `Error` / `Skip` 判据必须有单测，缺这条方案 B 等于没有安全底线。
6. **最后改 `env` 语义**：这是唯一的破坏性变更，放到最后，并在 CHANGELOG 明示
   「环境变量覆盖从『跳过』改为『跟随』」。
