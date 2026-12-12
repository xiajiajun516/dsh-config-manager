# 面向智能体的文本审计（2026-12-12）

> 目标：把仓库里「写给 agent 看的非结构化文本」逐项判定为 **删除 / 转机制 / 保留判断**，并让「写回机制已钉住的结论」变成 CI 红线。
> 生成物 `docs/audits/agent-context-inventory.generated.md` 是本文所有字节/token 数字的来源（`npm run audit:context`）。

## 0 结论

- **根指令瘦身 20%**：`AGENTS.md` 7650 B → 6117 B，条数 19 条，全部保留项都是「机制抓不住的判断」。删掉的 10 条全是对已有测试/编译选项的复述。
- **5 个新机制**：仓库形状守卫、复述守卫（反向 lint）、验收探针、上下文盘点器、消融跑手。前两个已进 `check:all`。
- **消融实验未执行**：本机 `headless` profile 没有模型凭证，跑手在 preflight 就拒绝空跑（§6）。判据、条件、探针、跑手已冻结并可复算，缺的只是凭证。
- **10 份死文档已删、其中 4 份撤回**：判据是「只被自己的索引行提到、没有任何规则/代码/测试依赖」（§7）；4 份 UI 接线台账因含未修的能力缺口清单已整体恢复（§7.2）。净删 6 份 / 163,581 B。
- **指令层真正的成本不是字节，是「必读」**：1 份注入（`AGENTS.md`）+ 9 行路由表强制 5 份域规则文档。§6 的 B/C 两组就是为量这件事设计的。

## 1 方法

1. **盘点**：`scripts/audit-agent-context.mjs` 遍历 `docs/**` + 根指令 + 技能，按注入方式分四类（无条件注入 / 路由表强制 / 技能 / 按需），算字节与估算 token（CJK 1/字，其余 4 字符/token）。
2. **分类**：每一条陈述问三个问题——(a) 代码或测试里已经有它吗？(b) 能写成 lint/类型/测试吗？(c) 只剩判断吗？→ 分别对应「删」「转机制」「留」。
3. **转机制**：把 (b) 落成脚本与测试，并**同时加一条反向 lint**，禁止把结论写回文字。
4. **验证**：新机制必须能证明自己有效（反例必红、参考实现必绿），否则只是把没验证的说法换了个位置。

## 2 盘点

`npm run audit:context` 的汇总（删掉 9 份死文档后：101 份文本，合计 ≈96.5 万 token）：

| 类别 | 文件数 | 字节 | 估算 token |
|---|---:|---:|---:|
| 无条件注入（每会话必付） | 1 | 6,422 | 1,808 |
| 路由表「必读」列点名 | 10 | 74,614 | 21,691 |
| 技能 | 1 | 7,352 | 2,157 |
| 根目录长文（`DESIGN.md` / `DEVELOPERS.md`） | 2 | 122,165 | 35,206 |
| 根指令里提到过（按需） | 19 | 648,612 | 187,597 |
| 无人点名（只有主动搜索才会打开） | 68 | 2,517,402 | 716,537 |

（数字是 2026-12-12 的快照，**以生成物为准**：本文件自身的字节也在被统计，任何一次编辑都会让末行浮动几百字节，`--check` 只保证生成物与当时的磁盘一致。）

**结论：无条件成本只有 ≈1.8k token（`AGENTS.md`），但它点名了 21.7k token 的「必读」。**真正贵的是后者——所以 §6 的 B/C 两组设计的正是「路由表值不值这 21.7k」。

## 3 逐条判定（`AGENTS.md`）

| 原条目 | 判定 | 处置 |
|---|---|---|
| TypeScript 导入：`.ts` 后缀 + 强制 `import type` | 重复代码（编译器） | 删；`tsconfig.json` 的 `NodeNext` + `verbatimModuleSyntax` + `allowImportingTsExtensions` 已强制 |
| 依赖红线：运行时依赖仅 `js-yaml` | 可机制化 | 转 `scripts/repo-shape.mjs` 白名单，删文字 |
| 根目录整洁 | 可机制化 | 转 `ROOT_ALLOWLIST` + `git ls-files` 比对，删文字 |
| 备份形态单一来源（`container-kind.ts`） | 重复测试 | 删；`src/security/container-kind.test.ts` 已钉 |
| 敏感值模式 `bearer` 大小写 | 重复测试 | 删；`src/security/secret-scanner.test.ts` 已钉大小写边界 |
| `sessionStorage` 白名单 | 重复测试 | 删；`src/client/run-store.test.ts` 已钉「新字段不放行即不落盘」 |
| `src/client/**` 禁 import Node | 重复代码（依赖规则） | 删；`.dependency-cruiser.cjs` 的 `client-no-node` 已裁决 |
| 路由统一经 kit | 重复测试 | 删；`tests/route/route-fence.test.ts` 已钉 |
| 路由条数 7 + 86 = 93 | 重复测试 | 删数字；`route-fence` + `route-parity` 双快照钉住 |
| agent 工具面 9 个 | 重复测试 | 删数字；`src/core/model-tools.test.ts` 断言注册数 |
| 「同一 path 只许一条 exact 路由」 | 重复测试 | 改为指针式一句（`route-fence` 钉住形状） |
| 凭据零泄露 / 脱敏在出口 / ZIP 不可信 | 判断 + 部分测试 | **保留**：这是「值一旦上行收不回来」的取舍，测试只能证明当前实现，证不了意图 |
| SAFE MODE 解除判据 | 判断 | **保留**：`resolveSafeMode` 是唯一出口这件事，改代码时最容易被绕过 |
| 写操作三段式 `planId` | 判断 | **保留**：为什么必须锁内重算，测试红了才知道 |
| 真实认证边界（别写成「无认证」） | 判断 | **保留**：这是文档正确性问题，测试抓不住措辞 |
| 只读端点有界 / 复用优先 / 测试要证明规则 / 验证顺序 / TEMP 口径 | 判断 | **保留**：全是「机器无法判断、但错了很贵」的取舍 |

域规则文档（`docs/architecture/*-rules.md`）同样审过，但复述守卫对这 5 份**零命中**：它们的写法是「判据 + 指针」，不是「结论复述」。所以本轮不动其正文，只在 §6 的 B/C 条件里充当被测量的「额外文本」。

### 3.1 一个反例：当测试要求「散文必须存在」

删掉路由计数后，`tests/route/route-parity.test.ts` 红了——它有一条元测试（routes-F5b，t82/t87）**要求 AGENTS.md 必须写出「钉住的 N 条 / 其余 N 条 / 合计 N 条」**，理由是「删掉即假绿」。

这是本次审计里唯一一处「机制与机制冲突」：数字的真值早已由同一文件里的 `assert.equal(actual, 93/7/86)` 与逐条快照钉住，那条元测试守的其实是「散文还在不在」。它自己就是漂移的产物（当初散文写错数没人发现，于是加了测试去盯散文）——**用测试守护一份复述，等于把复述固化**。

处置：保留数字断言（93/7/86 与快照），把三条 `requireClaim` 换成「AGENTS.md 必须指明路由源在 `src/index.ts` / `src/routes/`」——这才是文档不可替代的作用。同时给 AGENTS.md 补回一条**指针式**的路由源判据（不含数字）。改动理由写进了那条测试的注释里，避免下一个人又把它加回来。

## 4 新机制（替代文字的那一半）

| 机制 | 替代了什么文字 | 入口 |
|---|---|---|
| `scripts/repo-shape.mjs` + `tests/repo-shape-guards.test.ts` | 根目录整洁、运行时依赖白名单、测试零依赖（`node:test`）、**`docs/architecture/` 不得放审计/派工稿** | `npm run check:shape`（进 `check:all`） |
| `scripts/check-prose-duplication.mjs` + `tests/prose-duplication.test.ts` | **反向**：禁止把上面这些结论写回文档；扫 `AGENTS.md` + 5 份域规则 + **`.dsh/skills/*/SKILL.md`**；另查 AGENTS.md 章节指针漂移 | `npm run check:prose`（进 `check:docs`） |
| `scripts/probe-agent-acceptance.mjs` + `tests/ablation-probes.test.ts` | 「交付算不算达标」的口头标准 | `node scripts/probe-agent-acceptance.mjs --task T1 --dir <worktree>` |
| `scripts/audit-agent-context.mjs` | 「文档有多大 / 谁在读」的印象 | `npm run audit:context` / `--check`（进 `check:docs`） |
| `scripts/ablation-agent-docs.mjs` | 「这份文档到底有没有用」的争论 | `--prepare/--preflight/--run/--report` |

设计要点：**守卫的报错本身就是说明**。`check-prose-duplication` 命中时会打印「哪条结论、为什么、判据在哪个文件的哪一处」，所以删掉文字后信息没有丢，只是从「文档里的一句话」变成了「CI 的一条报错」。

## 5 复述守卫的 10 条规则（反复出现的失败模式）

| 规则 | 被禁止的复述 | 真正的家 |
|---|---|---|
| `route-count` | 路由条数 / 分布 | `tests/route/route-parity.test.ts`、`route-fence.test.ts` |
| `model-tool-count` | 「N 个工具」 | `src/core/model-tools.test.ts` |
| `runtime-deps` | 「运行时依赖仅 js-yaml」 | `scripts/repo-shape.mjs` |
| `root-clean` | 「根目录只放…」 | `scripts/repo-shape.mjs` |
| `persist-whitelist` | `toPersistedState()` 白名单口径 | `src/client/run-store.test.ts` |
| `container-kind` | 「备份形态单一来源」 | `src/security/container-kind.test.ts` |
| `secret-case` | `bearer` 大小写口径 | `src/security/secret-scanner.test.ts` |
| `ts-import-shape` | `.ts` 后缀 / `import type` | `tsconfig.json` |
| `client-no-node` | 「client 禁 import Node」 | `.dependency-cruiser.cjs` |
| `route-kit` | 「路由只经 `endpoint()`」 | `tests/route/route-fence.test.ts` |

规则本身也有守卫：`tests/prose-duplication.test.ts` 要求**每条规则都能对样本开火**（防死规则）、**指针式写法不被误伤**、**报错必须点名机制位置**。

## 6 盲法消融：状态 = 未执行（阻断）

预登记：`docs/audits/ablation-preregistration.md`（判据、样本量、停止规则在跑之前冻结）。
设计：3 条件（A 全量 / B 仅路由表 / C 仅 3 行根指令）× 2 任务（UI+i18n+变更记录、agent 工具面）× 3 次全新会话；判据是「A 比 C 中位数高出 ≥2 分才留」。

**为什么没跑**：本机 `headless` profile 没有模型凭证，两条尝试都被 DSH 自身拒绝：

```text
dsh: MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"
dsh: MISSING_CREDENTIAL: llm-pi-ai: no credential for provider route "opencode-go"
```

（`opencode-go` 的凭证只存在于 `web` profile 的 credentials 槽位，其它 profile 不可见；我没有权限读/写该槽位，也不应绕过。）

跑手在 `--preflight` 阶段主动拒绝：

```text
preflight 失败：模型路由不可用，18 次跑必然全 0 分，拒绝空跑。
```

**已就绪并可复算的部分**：条件构造（18 个干净 worktree + `node_modules` 只读 junction，已实测建树成功）、探针尺子（参考实现满分、偷懒交付按条扣分、无死探针，已单测钉住）、裁决函数（中位数 + 阈值）。
**注意：缩到「4 跑探路」（2 任务 × 2 条件 × 1 次）也不能免凭证**——少跑只是少花时间，不跑就没有分数。2026-12-12 已实测：`--preflight` 依旧 `MISSING_CREDENTIAL`，跑手照旧拒绝。
**缺的部分**：一个可用于 `headless` 的模型凭证。补上后执行：

```bash
npm run audit:context
node scripts/ablation-agent-docs.mjs --prepare --clean
node scripts/ablation-agent-docs.mjs --preflight --patch <model-route.yml>
node scripts/ablation-agent-docs.mjs --run --patch <model-route.yml>
node scripts/ablation-agent-docs.mjs --report
```

在结果出来之前，**不按预登记规则删除任何域规则正文**——删没有证据，留也只多付读取预算。这是本次审计唯一悬空的决定。

﻿## 7 从未被打开的文档（已删除）

判据：全仓（排除 `docs/plans/`、`docs/archive/`）没有任何**规则、架构文档、代码、脚本或测试**引用它们——唯一的「引用」是它们自己所在分区 README 的那一行索引，等于没有任何流程会打开它们。

| 文档（已删除，按仓库约定旧路径不加反引号） | 字节 | 性质 |
|---|---:|---|
| docs/architecture/data-dirs-v3-p1-handoff.md | 10,667 | P1 停工交接单（临时工件） |
| docs/architecture/p0-remediation-handoff.md | 10,433 | P0 交接文档（临时工件） |
| docs/architecture/p0-remediation-phase1a-dispatch.md | 14,460 | Phase 1a 派工方案（临时工件） |
| docs/audits/plugin-data-declaration-code-audit.md | 60,148 | 一次性代码审计 |
| docs/contracts/plugin-data-declaration.en.md | 51,246 | 中文契约的英文镜像 |
| docs/evidence/about-ui-wiring.md | 21,176 | UI 接线台账（2026-12-08） |
| docs/evidence/activity-ui-wiring.md | 19,797 | UI 接线台账（2026-12-08） |
| docs/evidence/history-ui-wiring.md | 17,463 | UI 接线台账（2026-12-08） |
| docs/evidence/three-pages-cross-flow.md | 12,253 | 三页交叉一致性台账（2026-12-08） |
| **合计** | **217,643** | 9 份 |

**已执行（2026-12-12，用户决定）**：9 份全部 `git rm`；同步清掉 `docs/architecture/README.md`（3 行）、`docs/evidence/README.md`（4 行）、`docs/contracts/README.md`（1 行）的索引行，并把 `plugin-data-declaration.md` 的语言行改成「只维护中文版」。删后分区文件数 73 → 65，`check-doc-paths` / 分区索引测试 / `check-agents-budget` 全部重跑通过。

**对上一版结论的修正**：初版把这 9 份记成「零入边」，那是按**全路径**统计的结果；按**文件名**看，它们其实各有一行分区索引（`docs/evidence/README.md` 等）。所以准确说法是「**只被自己的索引行提到过**，没有任何规则、代码或测试依赖它们」——这也正是删掉它们不需要改任何引用方的原因。英文镜像的移除按对外可见处理，写进了 `CHANGELOG.md` 的「移除」分组。

### 7.1 第二批（同一判据，2026-12-12）

| 动作 | 文档 | 字节 | 依据 |
|---|---|---:|---|
| 删除 | docs/architecture/p0-remediation-preflight-2026-12-05.md | 16,637 | 只被自己索引行提到（Phase 0 基线复核，一次性快照） |
| 移动 | docs/architecture/architecture-invariants-audit.md → docs/audits/ | 80,927 | 归类错位：审计快照放在「当前实现」分区，会让读者把 122 条判定当成现状 |

移动的连带改动：`docs/architecture/README.md` 删索引行；4 处交叉引用改路径（`data-dirs-v3-migration-plan.md`、`p0-remediation-plan.md`、`p0-remediation-plan-review.md`）；文档自身 §2.5 的落位裁决追加「2026-12-12 已改判并执行」。**不进 `archive`**：那会让 122 条 ID 冻结，`docs/audits/` 允许回填。

**防复发**：`scripts/repo-shape.mjs` 新增分区纯度检查——`docs/architecture/` 里出现 `audit|handoff|dispatch|preflight|-plan-review|ledger|migration-plan` 命名的新文件即红（存量 5 份进基线棘轮，只减不增）。这条就是「反复出现的失败模式转成 lint」的那个 lint。

### 7.2 撤回：4 份 UI 接线台账已恢复（2026-12-12，用户要求）

`about-ui-wiring.md`、`activity-ui-wiring.md`、`history-ui-wiring.md`、`three-pages-cross-flow.md`（合计 70,689 B）已按原字节恢复，`docs/evidence/README.md` 的 4 行索引同步恢复。

撤回理由（比删除判据更硬）：这 4 份不是「过程叙述」，而是**能力缺口台账**——每份都列着「定义出来但到不了界面」的 A1–A7 类条目（例：导出 JSON 返回值被丢弃＝点了没产出、`filterToQuery` 零生产调用、`total/scanned/limit` 零渲染）。这类结论一旦只在 git 历史里，下一次改这些页面的人不会知道哪些坑还没填。它们的「接线细节」可以过时，缺口清单不会。

剩余删除量：163,581 B（6 份：3 份交接/派工稿、1 份 Phase 0 基线复核、1 份一次性代码审计、1 份契约英文镜像）。

## 8 风险与未做

- **删文字的代价是「读者不知道去哪看」**：因此每条被删的结论都配了指针或守卫；`AGENTS.md` 新增了「机制优先」一段说明这条规矩本身。
- **复述守卫是正则**：它挡的是常见复述句式，不挡「换个说法复述」。真正的防线是 §5 那 10 个机制本身。
- **探针只覆盖两个任务**：T1/T2 代表 UI 与工具面两类，不覆盖 sync/recovery 的深层状态机；那些域的验收仍靠现有测试。
- **未执行**：§6 的 18 跑。删除裁决已完成（§7）。
- **不写 CHANGELOG**：本轮没有用户可见的行为变化（只动指令层与门禁），按 `changelog-writing` skill「纯内部改动不写条目」处理。

﻿## 9 验证状态（依赖装好后的实测）

先记安装：`npm ci` **装不上**——`package.json` 与 `package-lock.json` 不同步（锁文件缺 `@playwright/test@1.66`、`playwright`、`playwright-core`）。改用仓库自带的 pnpm 布局：`pnpm install --frozen-lockfile` 成功（`@swc/core` 的构建脚本被 pnpm 忽略，但 `depcruise` 用它解析仍正常）。

| 检查 | 结果 | 说明 |
|---|---|---|
| `npm run check:shape` | PASS | 根条目 29/29 + 分区纯度棘轮 |
| `npm run arch:check` | PASS | 822 模块 / 4953 依赖，0 违规 |
| `npm run arch:unused` | PASS（本轮修了一处红） | 起初红：knip 报 `dsh` 是未声明 binary（消融跑手 shell 出去调 CLI）→ `knip.json` 加 `ignoreBinaries: ["dsh"]` |
| `check:docs` 的五个脚本 | PASS | agents-budget 6422 B / 20 条、prose 7 份 × 10 条 + 章节漂移、inventory 幂等、doc-paths refs=3662 missing=0、doc-versions 一致 |
| `npm run docs:lint` | **基线红，非本轮** | 干净 HEAD 就有 3 处：`coverage-audit.md` MD004、`sync-ui-wiring.md` MD028、`sync-plan.md` MD009。本轮新增/改动的文件单独验（`--no-globs`）**0 issue** |
| `npm run check:css` / `check:layout` | PASS | CSS 孤儿报告模式、布局无问题 |
| `npm run typecheck` | PASS | |
| `npm test` | 8300 例 / 8290 pass / **5 fail** | 5 条与干净 HEAD **完全同一集合**（HEAD：8283 / 8273 pass / 5 fail）。其中 `t3`/`t4`/`t16`（cursor/qoder）单跑通过、全量并发下失败＝flaky；`L-02`/`L-04`（home-load-availability）在干净 HEAD 上同样失败＝既有问题。本轮新增 17 条测试全绿 |

**结论**：「`npm run check:all` 0 违规」在 HEAD 上本来就不成立（`docs:lint` 3 处 + 5 条测试）。本轮没有让它变差：新增文件 0 issue，新增测试全绿，唯一的红是我引入的 knip binary 未声明——已修。剩下的红全部可复现于干净 HEAD，属既有基线，不在本轮范围内（按「精准修改」不顺手改无关文件）。

## 10 复算命令

```bash
npm run audit:context                 # 重新生成盘点（改了文档就跑）
node scripts/check-agents-budget.mjs  # 根指令结构/预算
npm run check:prose                   # 复述守卫（10 条）
npm run check:shape                   # 仓库形状（根条目/依赖/测试框架）
node --test tests/prose-duplication.test.ts tests/repo-shape-guards.test.ts tests/ablation-probes.test.ts
```
