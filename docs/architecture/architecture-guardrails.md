# 架构护栏（dependency-cruiser + knip）

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-29
>
> 本文是架构约束的**证据与机制**载体。硬判据只有一行在 `AGENTS.md`「架构与代码基线」节，指向本文。
> 规则与代码冲突时以代码为准，并当轮改本文件与那行判据。

## 1 为什么换工具

2026-08 的自研分层测试（本轮已删）用正则扫 import 语句判分层方向。它能挡住「A 直接 import B」，但看不见两件事：

- **组合环**（A → B → C → A）：每条边单看都合法，合起来才是腐化。
- **未用代码与未用依赖**：没有工具能回答「这个导出还有谁在用」。

2026-12 起改用两个现成工具，判据从「自研正则的输出」变成「工具退出码」：

| 能力 | 工具 | 入口 |
|---|---|---|
| 分层方向 + 循环依赖 | `dependency-cruiser@18` | `npm run arch:check` |
| 未用文件 / 导出 / 依赖 | `knip@6` | `npm run arch:unused` |

自研测试已删除。它守护的规则逐条落到 `config/dependency-cruiser.cjs`，另有循环检测是新增能力（见 §3 对照表）。

## 2 怎么跑

```bash
npm run arch:check    # 主图（src）+ 调用方边界图（tests/scripts），新增违规 exit 1
npm run arch:unused   # 未用文件/导出/依赖，warn 级存量不阻塞
npm run check:architecture   # 两者串起来
```

`arch:check` 先跑 `depcruise src --config config/dependency-cruiser.cjs`（分层 + 循环 + barrel 边界），再跑 `depcruise tests scripts --config config/dependency-cruiser-callers.cjs`（只检查 tests/scripts 的 barrel 边界）。历史循环依赖已清零，任意新增环或分层违规直接 exit 1。

## 3 规则表与来源

规则文件 `config/dependency-cruiser.cjs`（tests/scripts 的调用方边界在 `config/dependency-cruiser-callers.cjs`），每条规则的 `comment` 写明理由。判据来源是 `AGENTS.md`「架构与代码基线」节 + `docs/architecture/core.md`。

| 规则名 | 约束 | 对应旧测试规则 |
|---|---|---|
| `no-circular` | 全仓禁运行时循环依赖 | 无（新增） |
| `core-layer` | `src/core/` 只许 core 自身 + schema/utils/security/migrations + js-yaml | `core` allow 白名单 |
| `migrations-layer` | `src/migrations/` 只许自身 + schema/utils，**禁 core** | `migrations` allow 白名单 |
| `ui-no-framework-no-client` | `src/ui/` 禁 react/react-dom/`src/client/` | `ui` forbid |
| `client-no-node` | `src/client/` 禁 node 内置与 node 专属裸包 | `client` forbid + `NODE_ONLY_PACKAGES` |
| `impl-layers-no-ui-no-react` | adapters/sync/market/foreign 禁 react/client/ui | 四个 forbid 规则合并 |
| `dsh-package-placement` | `@deepseek-ai/*` 只许 `src/index.ts`、`src/client/`、`routes/route-support.ts`、`core/model-tools.ts` | `DSH_PACKAGE_ALLOWED` + `KNOWN_VIOLATIONS` |
| `outside-sync-uses-barrels` | `src/sync/` 之外的非浏览器 `src/` 模块必须经目录 `index.ts` 引用内部实现 | 无（barrel 收口新增） |
| `browser-no-sync-barrels` | `src/client/**`、`src/ui/**` 禁 import 任何 `src/sync/` barrel | 无（bundle 自包含护栏前移） |
| `browser-no-server-sync-modules` | 浏览器层值导入 `src/sync/` 仅允许 4 个白名单模块，其余只允许 `import type` | 无（bundle 自包含护栏前移） |

旧测试的例外表 `KNOWN_VIOLATIONS`（5 条）在新规则里已变成显式 `pathNot` 例外（`core/model-tools.ts`、`market/view.ts`），不再需要单独的例外清单：例外写在规则里，看得见「为谁开的口子」。

### 3.1 两个必须知道的实现细节

**为什么 `parser: 'swc'`**：dependency-cruiser 支持的 typescript 区间是 `<7.0 || >=7.1`，本仓库装的是 `7.0.2`（当时的 latest），用默认 tsc 解析器会直接报 `missing-typescript-transpiler`。swc 解析同一批 `.ts/.tsx`，模块图与规则不变。

**为什么规则里写 `dependencyTypesNot: ['core']` 而不是枚举 `node:*`**：swc 把 node 内置模块记成**裸名**（`path`、`fs/promises`），不记成 `node:path`。只用 `pathNot` 会把 326 条内置 import 全判成违规。`dependencyTypes` 仍正确标成 `core`，所以「允许 node 内置」的规则统一用它放行。

**为什么测试文件不进图**：`exclude` 里有 `\.test\.tsx?$`。测试与实现同目录且用 `node:test`，纳入后「client 不碰 node」立刻变成必然违规——规则守护的是发布产物里的模块，不是测试夹具。

**为什么 tests/scripts 另跑一份边界图**：主图仍排除测试文件；但 `tests/`、`scripts/` 也是 `src/sync/` 的调用方，必须经目录 `index.ts` 引用内部实现。`config/dependency-cruiser-callers.cjs` 只含 `outside-sync-uses-barrels` 一条规则，不把分层/客户端规则套到测试夹具上（声明文件 `*.d.ts`/`*.d.mts` 也排除，swc 不解析声明文件）。

## 4 循环依赖基线

存量循环依赖已全部清零，不再维护独立的 baseline 文件；任意新增循环依赖直接让 `arch:check` 失败。

## 5 加一条规则的流程

1. 先在 `docs/evidence/` 或本文补证据：这条约束挡住的是什么真实腐化，有没有量化。
2. 回 `AGENTS.md` 对应域补**一行**判据 + 指向本文的指针（不另起小节）。
3. 再改 `config/dependency-cruiser.cjs`（或调用方边界 `config/dependency-cruiser-callers.cjs`）或 `config/knip.json`，`comment` 写理由。
4. 跑 `npm run check:architecture`；存量违规进 baseline 并在 PR 里报数。
5. 若新规则会挡住既有代码，先修代码，不许为了过门把 `pathNot` 写成宽前缀。

## 6 knip 的口径

`config/knip.json` 只把 `files` / `dependencies` / `devDependencies` / `unlisted` / `binaries` / `unresolved` 定成 `error`；`exports` / `types` / `duplicates` 是 `warn`。

理由：未用导出是存量技术债（132 个导出 + 49 个导出类型），一刀切成 error 会让门禁从第一天就是红的，最后大家学会绕过门禁。处理方向是逐步删导出，不是关规则。

`entry` 里除了常规入口，必须列**运行时用 `spawn` 拉起的子进程入口**（`src/core/phase3-child-crash.ts` 等四个）。这些文件没有任何静态 `import` 指向它们，不列进 `entry` 就会被判成未用文件。

`entry` 还显式包含 `tests/**/*.ts` 与 `scripts/**/*.ts`（2026-12-29 起）：它们经 `src/sync/*/index.ts` 消费的符号要计入「已使用」，否则 barrel 收口会产生假 unused 告警；不要把这俩 entry 当作冗余删掉。

## 7 与 CI 的关系

`.github/actions/verify/action.yml` 的 LADDER 里跑 `check:architecture`。`tests/ci-workflow-contract.test.ts` 逐字钉住 LADDER 的顺序，改步骤必须同改那个测试的常量。

## 8 指令层自己的守卫（2026-12-12 追加）

代码之外还有一圈守卫，守的是「写给 agent 的文字」本身；审计与判定过程见 `docs/audits/agent-context-audit-2026-12-12.md`。

| 守卫 | 守什么 | 入口 |
|---|---|---|
| `scripts/repo-shape.mjs` | 根目录条目、运行时依赖白名单、测试零依赖（`node:test`） | `npm run check:shape` |
| `scripts/check-prose-duplication.mjs` | 禁止把已被机制钉住的结论写回指令文档；活架构文档 `file:line` 棘轮（`checkArchLineRefs`） | `npm run check:prose` |
| `scripts/audit-agent-context.mjs` | 盘点文本字节/token，生成结果须与磁盘一致 | `npm run audit:context` |

口径：**能写成机制的约束不写成文字**；文字只留机制抓不住的判断。这三条都进 `check:all`，红了就是「你正在加第二条真相」。
