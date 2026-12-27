# 任务清单 — 清理 `knip` 未用导出与冗余再导出

- [x] T1 清理本轮拆解入口（`src/host/index.ts`、`src/client/run-store/index.ts`、`src/client/run-store.ts`）的冗余再导出
- [x] T2 核验并清理 `src/profiles/index.ts`、`src/adapters/index.ts`、`src/sync/v2/engine/assemble.ts` 中无人经由该入口导入的冗余再导出
- [x] T3 逐一核验 67 项零外部引用导出（排除源码守卫与 `src/sync/*.ts` v1 禁区），移除死代码与多余导出及级联未用 import
- [x] T4 运行 `npm run arch:unused`、`npm run check:all`、`npm run typecheck:tests`、`npm run bundle`、`bundle-selfcontained.test.ts` 与受影响单测，更新 `walkthrough.md`
