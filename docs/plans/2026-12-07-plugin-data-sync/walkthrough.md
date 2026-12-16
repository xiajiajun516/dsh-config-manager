# 验收

每条都要真实命令 + 真实退出码，未跑过的写 NOT VERIFIED。

## 已验（切片 1）

- `npm run typecheck` → exit 0（2026-12-07 21:0x，抽端口后）
- `node --test tests/conformance/data-dirs-mvp.test.ts` → 29 tests / 29 pass / fail 0 / exit 0
  （扫描器语义未变：GUI 侧 29 条 conformance 全绿）

## 已验（切片 2 离线侧，2026-12-07 HEAD `c93ba609`）

- `node --test src/core/plugin-data-offline.test.ts tests/cli/flags-plugin-data.test.ts`
  → `tests 6 / pass 6 / fail 0 / skipped 0`，**exit 0**（归档名带 root 段、白名单收窄、键形解析期拒绝都在内）
- `node scripts/check-agents-budget.mjs` → `AGENTS.md 28624 B / 硬上限 28672 B；指针 22 条；OK`，**exit 0**
- `node scripts/check-doc-versions.mjs` → `current=0.14.0 声明句=3 不一致=0`，**exit 0**

## T8 文档（2026-12-07）

- `npx markdownlint-cli2 --no-globs <本任务 7 份 md> --config .markdownlint-cli2.jsonc`
  → `Summary: 0 issues in 0 files`，**exit 0**
- `node scripts/check-doc-paths.mjs` → `[doc-paths] missing=15`，**exit 1**；
  15 条**全部**落在 `docs/plans/2026-12-05-data-dirs-v3-migration/data-dirs-v3-migration-plan.md`（别人在飞的文件），
  本任务文件命中 **0** 条；索引两跳 `unlisted=0 partition-unlisted=0`。

## 切片 2 起要过的门（未跑的交由接入方，别在这写通过）

1. `npm run typecheck` → exit 0
2. `node --test src/core/backup-*.test.ts tests/core/*backup*.test.ts` → 0 fail（离线收集）
3. `node --test tests/conformance/data-dirs-mvp.test.ts` → 0 fail（扫描器共用后语义不变）
4. `node --test src/cli/*.test.ts` → 0 fail（参数解析与报告）
5. `npm test` → 0 fail（全量，约 4–5 分钟）
6. `node scripts/check-agents-budget.mjs` → OK，且 `AGENTS.md` ≤ 28672 B
7. 真机：`dcm backup --sections pluginData` 在一个装了声明插件的数据目录上跑一遍，
   解包核对 `plugin-data/…` 条目与 `manifest.sections.pluginData=true` —— **未跑，NOT VERIFIED**。
   先看清单可跑 `dcm backup --sections pluginData --profile web --dry-run`（零锁零写）。
