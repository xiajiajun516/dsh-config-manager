# 文档质量门（四道自动判据）

> 定位：文档维护、版本与协作规范 ｜ 真源：scripts/ 与 .github/ ｜ 最后核对：2026-12-27
>
> 本文是「文档质量」的**判据与豁免理由**载体。结构规范见 `docs/contributing/doc-maintenance.md`，索引见 `docs/index.md`。
> 硬判据在 `AGENTS.md`「通用（任何改动）」节一行，指向本文。

## 1 四道门

文档不是靠人读一遍来保证的。四条自动判据，全部靠退出码，不靠肉眼：

| 门 | 命令 | 判据 | 挡住什么 |
|---|---|---|---|
| 体例 | `npm run docs:lint` | `markdownlint-cli2` exit 0 | 围栏缺语言、表格列数错、标题跳级、坏锚点 |
| 外链 | `npm run docs:links` | 每个外链 2xx/3xx | 官方文档改版后的死链 |
| 本地引用 | `node scripts/check-doc-paths.mjs` | `missing=0` 且 `partition-unlisted=0` | 路径:行号 引用指向不存在的文件/行；文档游离在索引外 |
| 版本声明 | `node scripts/check-doc-versions.mjs` | `不一致=0` | `docs/contracts/compat-matrix.md` 的版本声明与 `package.json` 漂移 |

外链门不进 CI 默认步骤（网络抖动会让 PR 变红），由 `npm run check:docs` 在本地或发版前跑；体例与本地引用进 CI。

## 2 各门的范围与豁免

### 2.1 markdownlint-cli2

配置 `config/markdownlint-cli2.jsonc`。glob 是 `docs/**/*.md` + 根 `*.md`，忽略：

| 忽略项 | 理由 |
|---|---|
| `docs/archive/**` | 只读存档，重排会淹没真正的改动 |
| `AGENTS.md` | 有 28 KiB 硬预算与单行 400 B 上限，排版工具加空行会顶破预算（实测加 11 处空行 → 28675 B > 28672 B） |
| `CHANGELOG.md` | 历史记录，与 `check-doc-paths` 的既有豁免口径一致 |

关掉的规则都写明理由，不是图省事：

- `MD013` 行长度：中文长行与宽表格按下限折行会切碎句子，可读性反而下降。
- `MD033` 内联 HTML：README 的徽章、对齐图必须用 HTML。
- `MD036` 粗体当小标题：本仓库 `docs/evidence/` 大量用「**现象**：…」的条目体例。
- `MD041` 首行标题：部分文档以「> 本文是…」引导块开头。
- `MD060` 表格竖线空格：与现有表格风格一致，改了是纯噪音。
- `MD024` 改 `siblings_only`：不同小节允许同名子标题。

**围栏语言（MD040）的坑**：真正的原因通常不是「忘了写语言」，而是**收尾围栏也带了语言**（块尾写成 ` ```text `）。这会让 markdown 认为围栏从未关闭，后续所有围栏错位，渲染时把正文文字露出来。判断方法与批量修复脚本的模型见 §4。

### 2.2 markdown-link-check

`markdown-link-check` 逐个 URL 发 HEAD/GET。只看外链；本地相对链接由 `check-doc-paths.mjs` 负责（它有仓库内解析能力，比 link-check 准）。

已知需要豁免的形态：需要登录的私有仓库链接、会 403 拒绝爬虫的站点。豁免写在调用参数里并注明站点，不整体跳过。

### 2.3 check-doc-paths

`scripts/check-doc-paths.mjs` 是双职责：

1. 文档里的「路径:行号」引用必须指到真实文件，且行号存在。
2. 每份文档必须挂在 `docs/index.md` 的两跳索引里（`PARTITIONS` 八个分区）。

**踩过的坑**：在说明文字里写一个**不存在的**路径时，不要用反引号包起来——脚本会把它当引用判失效。要举例就写「（不存在）」或干脆改写句子。

**反例（2026-12-08）**：引「文件:行号」却不带符号名，代码一动守卫就红一次，而**精确是假的**——行号只在写下的那一刻准。`docs/plans/2026-12-05-data-dirs-v3-migration/data-dirs-v3-migration-plan.md` 曾用 messages.ts:60/167（故意不加反引号，否则本文件自己就成了新的漂移源）指 `adapter.pluginDataOwnerConvergeable` 键；`messages.ts` 被人改动后行号漂走，`check-doc-paths` 报 `missing=1`，与改动者无关却要他背。正解：写 `messages.ts` 的 `adapter.pluginDataOwnerConvergeable` 键——符号名不漂。

### 2.4 check-doc-versions

`docs/contracts/compat-matrix.md` 顶部有一行版本声明，必须与 `package.json.version` 一致。`npm version` 不会自动改它，所以有这道门。

## 3 改文档时的自检顺序

```bash
npm run docs:lint          # 体例
node scripts/check-doc-paths.mjs    # 引用与索引
node scripts/check-doc-versions.mjs # 版本声明
npm run docs:links         # 外链（发版前跑）
```

四条全绿才算改完。删文档、挪文档、改文件名之后**必须**跑前三条：`check-doc-paths` 是唯一能发现「有人还在引用已删除文件」的机制。

**改 `AGENTS.md` 之前先 grep `tests/`**：带数字的声明（「N 条」「N 个」）是**测试的对账锚点**，不是散文，不能当填充词删。`tests/route/route-parity.test.ts` 的 W1 parity 要求 `AGENTS.md` 同时保留「窗口守卫钉住的 N 条」「其余 N 条（合计 N 条）」三条计数声明，删任一条即 fail——它防的正是「删掉计数声明就假绿」（2026-12-08 有人把「（合计 93 条）」当冗余删了，正好撞上）。同审 `docs/overview.md`：它在同一份 `claimsFiles` 里。

## 4 围栏修复的正确模型

不要用「每个 ` ``` ` 都是起始」的匹配——那是错的，会把收尾围栏当起始，随后全错位（实测这样扫会在 17 个文件里报出 60+ 处假 MD040，实际只有 39 处）。

正确模型是**交替**：一个文件里所有围栏行按出现顺序排列，奇数个是起始（可带语言），偶数个是收尾（**不得**带语言）。据此：

- 起始缺语言 → 按块内容补（目录树/表格片段 → `text`；`{[` 开头且含 `"k":` → `json`；`$`/`>`/命令名开头 → `bash`；`GET /` → `http`；`<tag` → `html`；关键字开头 → `ts`；其余 → `text`）。
- 收尾带了语言 → 一律去掉。这才是 MD040 假报的根源。
- 交替后剩单数 → 该文件有未闭合围栏，交人工，不要自动修。

修完之后必须重跑 `docs:lint` 归零，并抽查 2–3 个改过的块确认正文没被吞进代码块。

## 5 为什么没有引入的工具

- **Prettier**：中文文档重排会强制对齐表格、按 printWidth 折行，diff 覆盖全文，评审看不到真正的改动；且与 `AGENTS.md` 的字节预算直接冲突。已装过又移除。
- **Vale**：需要中文风格包与词表维护，本仓库的中文写作约束（术语、口径）已经写在 `GLOSSARY.md` 与各证据文档里，再加一层 prose linter 会让「该信哪一份」变模糊。
- **cspell**：中文文档的 token 噪声极高，误报会淹掉真问题。英文标识符的拼写由 TypeScript 编译器兜着。
