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
| 字段数 | 9 | 9 + `resolve` + `parent`，并修订 `exclude` / `env` |
| 兼容承诺 | 已有字段含义不变 | 见 §9、§10 |

阅读标签：

- **【现状】**：v1 代码此刻的真实行为，附 `文件:行号`。
- **【v2】**：目标行为，未实现。
- **【待裁定】**：需要维护者拍板的点，只剩 §12 的 **Q6** 一条（`env` / `resolve` 落到 `osHome`
  之外收不收），已标注**阻塞 v2 落地**；其余 11 条已裁定并写回正文。

**证据纪律**：本文件引用的行号只对应下述两份文件（另加一个扫描模块与一个告警字典）：

- `src/core/plugin-data-registry.ts` —— 区域类型、解析、路径归一、cache 洞、重叠消解
- `src/adapters/plugin-data.ts` —— 收集、导入白名单、环境变量判定
- `src/adapters/plugin-data-declared.ts` —— 已安装插件声明的扫描入口
- `src/adapters/messages.ts` —— 告警码与文案

行号随代码演进会漂移；复核时以函数名为锚（本文每条证据都带函数名），行号只作定位起点。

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
| 多根 / 任意绝对路径 | 根只有 `osHome` 与 `dshHome` 两档；声明恒为 `osHome`（`plugin-data-registry.ts:840-853`） | 不引入第三种根；动态路径若落在 `osHome` 之外，默认不收录（§12 Q6） |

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

```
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
5. 有效路径必须能编码成包内 ref（见 §5.4）。落在 `osHome` 之外时默认**不收录**并告警
   （§12 Q6），不发明第三种根。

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

**`default` 的基准**：相对该区域 `path` 的**父目录**解析（已裁定）。`path: ".my-plugin/user-media"`
时基准是 `.my-plugin`，`default: "user-media"` 等价于 `.my-plugin/user-media`；`path` 为顶层时基准
是系统主目录。

**读取规则**（v2 目标，落地时必须写死；均为已裁定）：

- `from` 相对**区域根**（即有效 `path` 所在目录）解析；不允许 `..` 逃出区域根；
- 只读一个 JSON 文件，只取**单层键名** `key`；不支持 `a.b.c` 点路径（留 v3）；
- 解析结果允许 `~` 前缀：先展开成绝对路径，再判「非空且绝对」与归一化（§4.1.1）；
- 读不到文件 / JSON 解析失败 / 键不存在 → 回 `default`（不告警：文件可能还没生成）；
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

- 有 `id`：单元 id = `<section>:<id>`；
- 无 `id`：单元 id = `<section>:<root 编码 + path>`（`plugin-data-registry.ts:299-310`）。

【v2】身份**永远锚在声明上**（`id` 或静态 `path`），不锚在动态解析结果上。否则插件改一次
`config.json`，用户的勾选状态就全部漂移。这条是 v2 使用 `resolve` 的前提。

### 5.3 有效路径优先级

【v2】对每个区域，按下列顺序求「有效路径」：

```
1. env        第一个非空环境变量（展开 ~）           —— 命中即用
2. resolve    从 JSON 解析出的绝对路径                —— 非空且绝对才用
3. resolve.default                                  —— resolve 存在但步骤 2 不成立
4. path                                             —— 仅当 resolve 不存在
```

- 三个都写时只有 `env` 生效（裁定 2）。
- `resolve` 存在时 `path` 仍必填，但只作身份锚与 v1 降级路径，不参与收集位置（已裁定，§4.10）。
- 有效路径必须落在 `osHome` 内才能编码成包内 ref；否则默认不收录 + 告警（§12 Q6）。

### 5.4 包内 ref 编码（不变）

- `osHome` 相对路径：直接写 `rel`；
- `dshHome` 相对路径：写 `@$/rel`；
- 编解码必须互逆，非法形状返回 `null`，绝不剥前缀猜根（`plugin-data-registry.ts:312-346`）。

动态路径的后果：`resolve` / `env` 指向 `osHome` 之外时，**没有合法的 ref 形态**。v2 不允许
「发明第三种根」，因此这类区域默认不收录（§12 Q6）。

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
`role: 'cache'` 的子区域。这与 v1 文档第 76、220 行的说法相反（那两行说「只写 cache 不挖洞，
父区域照样会收」），是实现先行于文档的一处偏差。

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
  包内落在动态位置的条目可能被拒写。v2 落地时必须把这条写进导入报告文案（§12 Q6 附带）。

### 9.3 版本号与分区载荷

沿用 v1：这是文件类分区，包内不新增 JSON 载荷；`SECTION_DATA_VERSION` 不因 v2 改变。
v2 是**声明语法**的版本，不是包格式的版本。落地时是否需要 MINOR/MAJOR 由 SemVer 判据另行裁定
（新增字段 = 兼容新增，但 `env` 语义变化属于行为变更，倾向 MINOR + CHANGELOG 明示）。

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
| D11 | 写侧白名单范围 | v1 文档第 172 行只写两类（内置 + 声明区域）；代码还有第三类**预留根** `plugin-data/<pkg>`（`plugin-data-registry.ts:676-696` 的 `reservedRootSources`，含 `assets`/`cache` 子区域与 `excludeRel: ['assets','cache']`） | 按代码口径写进契约：白名单 = 内置 + 声明区域 + 预留根 | 否（口径更正） | 这是「已安装但未声明」的插件备份能落地的唯一通道，文档漏写会让实现者删掉它 |
| D12 | 内置覆盖范围 | v1 文档第 149/152 行说只挡「同一个目录」，示例 `.dsh-wallpaper-engine/user-media` 仍生效；实际按 `isRelWithin` 覆盖**整棵子树**（`:555-568` 的 `builtinCoverage` + `:571-573` 的 `coveredBy`），该示例实测被挡 | 写明「同路径或子树」；示例换成不在任何内置区域子树下的路径 | 否（口径更正） | 存量声明若踩在子树里，本来就被挡，行为不变 |
| D13 | `~` 前缀 | v1 文档第 94/213 行说 `~/.x` 被拒；实际 `normalizeHomeRel`（`:283-292`）**没有 `~` 检测**，`~/.my-plugin` 被收进 `<osHome>/~/.my-plugin` | `path` 拒绝含 `~` 段（`invalid-path`）；`resolve` 结果允许 `~`，先展开再判（§4.1.1） | **是**（声明被拒） | 写了 `~` 的存量声明从「静默收错目录」变成「明确报 `invalid-path`」 |

---

## 11. 验收用例表

> 目标：每条都能直接写成测试。建议新增 `src/core/plugin-data-registry-v2.test.ts` 与
> `src/adapters/plugin-data-v2.test.ts`（**尚不存在**）。目录树用 home 相对路径表示；
> 「收录」指进入 `pluginData` / `pluginAssets` 的最终 ref 集合（`@$/` 前缀表示 `dshHome`）。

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

---

## 12. 待裁定（只剩一条）

Q1–Q5、Q7–Q12 已裁定，裁定结果已写回正文：§4.1.1（`~`）、§4.7（`cache` + `take` 落
`pluginAssets`）、§4.10（`from` 基准 / 单层 `key`）、§4.11（多级、环、`parent-not-ancestor`、
父不能是 `cache` / 单文件）、§6（扣除口径）、§7.3（只 `*` 与 `**`）、§9.1（版本门与降级后果）。
下表只留 Q6。

### Q6 `env` / `resolve` 解析到 `osHome` 之外（D 盘、外置盘）收不收

**状态：待用户裁定，阻塞 v2 落地。** 选定前实现不得自行选择；`env` 与 `resolve` 共用同一裁定
（两者都是「把有效路径推到 home 之外」的同一条通道）。

| 方案 | 行为 | 代价 |
|---|---|---|
| **A（当前默认）** | 不收录 + 告警 `path-outside-home`，不引入第三种根 | 实现最省；issue 的核心诉求只解决一半 |
| **B（建议）** | 默认仍不收录；声明可写 `"allowOutsideHome": true` 显式开启。开启后单元挂 `absolute` 根、路径按绝对路径处理；导入侧必须校验目标路径与声明一致（防止包内旧机器路径写回） | 需要新增第三种根 `absolute` + ref 编码 + 导入侧校验；风险窗口 = 包从 A 机搬到 B 机时绝对路径不存在 |

**方案 B 与 issue 诉求的关系**：wallpaper-engine 的 `weAssetsDir` / `uploadDir` 本来就可以指到
外置盘。方案 A 之下这两个目录永远不收录，issue 只能解决「配置与素材都在 home 内」的那一半；
方案 B 用显式开关把风险交回声明作者，同时保留默认安全。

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
| E7 | `src/core/plugin-data-registry.ts:283-292` | `normalizeHomeRel` 拒绝清单（**无 `~` 检测**，见 D13 / C13） |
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
| E48 | `docs/contracts/plugin-data-declaration.md:88` | v1 文档承诺「写 take 可带走缓存」（与代码不符） |
| E49 | `docs/contracts/plugin-data-declaration.md:76`、`:220` | v1 文档说 cache 不挖洞（与代码不符） |
| E50 | `src/core/plugin-data-registry.ts:676-696` | `reservedRootSources`：写侧白名单第三类「预留根 `plugin-data/<pkg>`」，含 `assets`/`cache` 子区域与 `excludeRel: ['assets','cache']` |
| E51 | `docs/contracts/plugin-data-declaration.md:94`、`:213` | v1 文档说 `~/.x` 被拒（与代码不符，见 D13） |

---

## 14. 落地顺序建议（非契约，供排期）

1. **先修 v1 的既有偏差**（不动本文件）：`backup: 'take'`、`~` 检测、v1 文档第 76/220/88/94/213 行。
   理由：v2 的 D6 / D13 依赖「v1 口径先自洽」这个前提，前提不成立时 v2 无处落地。
2. **纯函数先行**：`**` 匹配、`resolve` 三态、`parent` 拓扑解析都可以先做成无 I/O 的纯函数 + 单测
   （§11 的 C1–C4、C7、C8）。
3. **再接收集 / 导入两条链**：收集侧（`plugin-data.ts:488-601`）与导入侧（`:741-803`、`:857-884`）
   必须共用同一份「有效路径 + 归属」计算结果，否则又会出现两套口径。
4. **最后改 `env` 语义**：这是唯一的破坏性变更，放到最后，并在 CHANGELOG 明示
   「环境变量覆盖从『跳过』改为『跟随』」。
