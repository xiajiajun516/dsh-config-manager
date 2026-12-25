# 任务清单（dsh-data-dirs 拆分 · Gate 2）

- [x] T1：创建 Issue #239 与分支 `chore/dsh-data-dirs-split` 并建立本计划三件套
  - 验证：`node scripts/check-branch-name.mjs chore/dsh-data-dirs-split`、`node scripts/check-plans.mjs`
- [x] T2：为 `parseDeclaredAreas` 增加 `allowDirectAbsolutePath` 开关（默认 `false`），仅 `src/core/custom-data-rules.ts` 开启，并修 `scripts/check-plugin-data-declaration.mjs` 过时头注释与无效路径上的 `unused-without-env-or-resolve` 误报
  - 接口：Consumes `parseDeclaredAreas` 现有签名；Produces 可选 `allowDirectAbsolutePath?: boolean`
  - 步骤：修改 `src/core/plugin-data-registry.ts` / `src/core/custom-data-rules.ts` / `scripts/check-plugin-data-declaration.mjs` → 由 T4 测试验证
- [x] T3：从 `dsh-data-dirs@v1.0.0-rc.1` vendor 双 Schema 与 `conformance/` JSON 向量，生成 `docs/contracts/dsh-data-dirs.upstream.json`（LF 字节 `sha256`）
  - 验证：13 个 vendored 文件全部与上游 `v1.0.0-rc.1`（`6d5a722e`）一致
- [x] T4：新增 `tests/conformance/dsh-data-dirs-upstream.test.ts`（哈希锁、双 Schema 字段集锁、三层向量与 3 个已发布插件回归、U1=A 边界断言）
  - 验证：`node --test tests/conformance/dsh-data-dirs-upstream.test.ts` → 6/6 pass
- [x] T5：改写 `docs/contracts/plugin-data-declaration(.en).md` 为极简跳转页 + DCM 消费者说明，更新相关契约/README/DEVELOPERS/CHANGELOG，重新生成 `agent-context-inventory.generated.md`，并跑全量验证与创建 PR
  - 验证：`npm run typecheck`、`npm run typecheck:tests`、`npm run check:all`、`npm test`（仅无关测试并行负载超时，单独重跑 6/6 通过）
