# 验收

每条都要真实命令 + 真实退出码，未跑过的写 NOT VERIFIED。

## 已验（切片 1）

- `npm run typecheck` → exit 0（2026-12-07 21:0x，抽端口后）
- `node --test tests/conformance/data-dirs-mvp.test.ts` → 29 tests / 29 pass / fail 0 / exit 0
  （扫描器语义未变：GUI 侧 29 条 conformance 全绿）

## 切片 2 起要过的门

1. `npm run typecheck` → exit 0
2. `node --test src/core/backup-*.test.ts tests/core/*backup*.test.ts` → 0 fail（离线收集）
3. `node --test tests/conformance/data-dirs-mvp.test.ts` → 0 fail（扫描器共用后语义不变）
4. `node --test src/cli/*.test.ts` → 0 fail（参数解析与报告）
5. `npm test` → 0 fail（全量，约 4–5 分钟）
6. `node scripts/check-agents-budget.mjs` → OK，且 `AGENTS.md` ≤ 28672 B
7. 真机：`dcm backup --sections pluginData` 在一个装了声明插件的数据目录上跑一遍，
   解包核对 `plugin-data/…` 条目与 `manifest.sections.pluginData=true` —— 未跑写 NOT VERIFIED。
