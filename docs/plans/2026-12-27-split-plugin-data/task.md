# 任务清单 — 拆解 `plugin-data-registry.ts` 与 `plugin-data.ts` 并纳入体量棘轮

- [x] T1 基线验证：运行 `plugin-data` 相关单测、conformance 与 e2e 测试确认基线全绿
- [x] T2 拆解 `src/core/plugin-data-registry.ts` 至 `src/core/plugin-data/{types,builtin-sources,paths,identity,convergence,declared-parser,index}.ts` 并在主文件保留再导出
- [x] T3 拆解 `src/adapters/plugin-data.ts` 至 `src/adapters/plugin-data/{types,bundle-review,facade-helpers,resolve-reader,declared-scan,sqlite-wal,import-restore,index}.ts`
- [x] T4 将两文件纳入 `tests/file-size-ratchet.test.ts` 的 `DEMOTED`（1400 行），运行 `npm run check:all`、`npm run typecheck:tests` 及全量相关测试，更新 `walkthrough.md` 与 `docs/architecture/core.md`
