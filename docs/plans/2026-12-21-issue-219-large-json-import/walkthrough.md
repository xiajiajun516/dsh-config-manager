# Walkthrough — issue #219 大备份 JSON 上限与导出预览体积

> 状态：done

## 1 改动

- `src/utils/zip.ts`：`ZipArchive.readEntryJson(name, maxBytes?)` 增加可选 `maxBytes` 透传给 `parseJsonSafe`；不传仍走 `DEFAULT_MAX_JSON_BYTES`（64 MiB），市场等外部调用方零变化。
- `src/core/analyzer-integrity.ts`：导入 `MAX_OWN_PAYLOAD_JSON_BYTES`，新增导出常量 `BACKUP_SECTION_JSON_MAX_BYTES = MAX_OWN_PAYLOAD_JSON_BYTES` 与 `MergedExtractionInput.jsonMaxBytes?`（缺省 512 MiB，测试可注入小值）；两处 JSON 分区解析统一用 `jsonMaxBytes`：`captured` 路径 `parseJsonSafe(…, { maxBytes: jsonMaxBytes })`、回退路径 `archive.readEntryJson(jsonPath, jsonMaxBytes)`。`DEFAULT_MAX_JSON_BYTES` 与深度保护（64 层）未改。
- `src/core/consult-source.ts`：`SECTION_JSON_MAX_BYTES` 改为 `MAX_OWN_PAYLOAD_JSON_BYTES`（512 MiB）并导出；新增 `ConsultSourceReaderOptions.sectionJsonMaxBytes?` 注入；`readSections` 的 `session.text(jsonPath, …)` 读取上限与 `parseJsonSafe(…, { maxBytes: … })` 解析上限使用同一值。
- `src/adapters/plugins.ts`：新增导出 `estimateLocalTarballPayloadBytes(plugins, measured)`：对 `measured > 0` 的本地源插件估算 `ceil(bytes/3)*4` 个 base64 字符 + 单条元数据（packageName/version/`tarballNameFor` 归档路径）+ `,"localTarballs":[]` 属性与条目间逗号；`preview()` 的 `sizeBytes` 改为 compact JSON UTF-8 字节数 + 该估算。`measureLocalSources` 对 `file:` 先调 `statSize`（tarball 形态），`null/≤0` 时回退 `dirSizeBytes`（`file:` 指向目录的合法形态，与 `link:` 对称；tarball 已有体积时不无谓调 dirSize）；`items`/`listUnits` 与预览估算共用同一 measured 值（`file:` 目录单元体积从 0 变为目录上界，与 `link:` 口径一致）；仍零 spawn/零打包/零写盘；`export()` 路径/格式不变。
- 测试：`src/core/analyzer-integrity.test.ts`（新增 5 例）、`src/core/consult-source.test.ts`（新增 2 例）、`src/adapters/plugins.test.ts`（新增 4 例，含 `file:` 目录回退与度量不可用/抛错）。
- 文档：`docs/contracts/bundle-format-v1.md`（64 MiB 行标明外部缺省 + 新增备份包 JSON 分区 512 MiB 行与说明）、`docs/architecture/backup-restore.md`（导入/咨询上限与预览口径）、`CHANGELOG.md` `## [Unreleased]` › `### 🐛 修复 · Fixed` 追加一条中英双语说明（保留既有条目）。
- 未改：`src/core/analyzer.ts`、`src/utils/json.ts`、`src/market/**`、`src/core/backup-verify.ts`；`docs/audits/agent-context-inventory.generated.md` 未手动编辑；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红证据 | `node --test src/core/analyzer-integrity.test.ts src/core/consult-source.test.ts src/adapters/plugins.test.ts`（实现前） | `tests 54 / pass 50 / fail 4`：plugins 两条新用例红（`extra=0` vs base64 `38232`；存活本地插件未计入），consult 因新导出 `SECTION_JSON_MAX_BYTES` 尚不存在加载失败；analyzer 用例当时含一处测试自身 await 语法错误（已修正后随实现转绿，未单独复跑旧代码） |
| 返工先红证据 | `node --test src/adapters/plugins.test.ts`（file: 目录回退实现前） | `54 tests / 53 pass / 1 fail / exit 1`：新用例「file: 指向目录的本地插件回退 dirSizeBytes…」红（`items` 0 !== 12000，预览 sizeBytes 漏算） |
| 新用例（三文件） | `node --test src/core/analyzer-integrity.test.ts src/core/consult-source.test.ts src/adapters/plugins.test.ts` | **81 tests / 81 pass / 0 fail / exit 0** |
| 相关回归总集 | `node --test src/core/analyzer-integrity.test.ts src/core/consult-source.test.ts src/core/analyzer-cache.test.ts src/core/analyzer-ineffective.test.ts src/core/analyzer-mapping.test.ts src/core/analyzer-target-fence.test.ts src/core/import-gaps.test.ts src/core/import-sessions-visibility.test.ts src/core/migration-consult.test.ts src/core/backup-verify.test.ts src/core/export-coupling.test.ts src/adapters/plugins.test.ts src/utils/zip.test.ts src/sync/snapshot-json.test.ts tests/core/importer.test.ts tests/core/import-cancel.test.ts tests/host/export-item-selection.test.ts tests/host/export-preview-failed-sections.test.ts tests/host/import-write-wiring.test.ts tests/host/import-write-fence.test.ts tests/route/consult-consistency.test.ts tests/route/consult-read-failure.test.ts tests/route/consult-controlled-path.test.ts tests/security/import-security.test.ts src/routes/import-upload-limit.test.ts` | **253 tests / 253 pass / 0 fail / exit 0** |
| 类型检查 | `npm run typecheck` | **exit 0** |
| 文档守卫（单项） | `npm run docs:lint`；`node scripts/check-doc-paths.mjs`；`node scripts/check-doc-versions.mjs`；`node scripts/check-agents-budget.mjs`；`node scripts/check-prose-duplication.mjs`；`node scripts/check-plans.mjs`；`npm run check:layout` | markdownlint 256 文件 0 issues；doc-paths missing=0；versions 0 不一致；agents budget OK；prose OK；plans 49 目录 OK；layout exit 0（并行 #220 的 `src/sync/v2/engine` 登记已由对应队处理） |
| `npm run check:docs` | `npm run check:docs` | **exit 1（预期，未重生成 inventory）**：仅 `docs/audits/agent-context-inventory.generated.md 与磁盘不一致`；本任务按派工不手动编辑该文件，集成阶段统一重生成 |
| 全量门 | `npm run check:all` | **exit 1**：停在 `check:docs` 的上述 inventory 过期；此前的 `check:shape`、`check:architecture`、markdownlint/doc-paths/plans/skills/doc-versions/budget/prose 均通过（`typecheck` 单独 exit 0） |
| 未跑全量测试 | — | 按派工留集成阶段统一跑 `npm test` |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `BACKUP_SECTION_JSON_MAX_BYTES === MAX_OWN_PAYLOAD_JSON_BYTES === 512 MiB`，`DEFAULT_MAX_JSON_BYTES === 64 MiB`；注入小上限测试 captured 路径超限拒绝/上限内成功；`readEntryJson` maxBytes 透传与缺省行为测试；深度保护测试；源码守卫钉住两处解析均传 `jsonMaxBytes`；市场等外部路径未改 |
| AC2 | PASS | `SECTION_JSON_MAX_BYTES === MAX_OWN_PAYLOAD_JSON_BYTES`；consult-source 用注入小上限证明超限进 `missingSections`、上限内正常解析、默认路径成功；源码守卫钉住读取与解析都用同一 `sectionJsonMaxBytes` |
| AC3 | PASS | plugins 新用例覆盖三种本地源形态：`file:` tarball（stat）、`file:` 目录（stat→null 回退 dirSize）、`link:` 目录（dirSize）；断言 `preview.sizeBytes` 至少含三者 `base64` 估算之和、与真实导出 compact JSON 字节相对差 < 1%，且 `file:` tarball 不调用 dirSize；`file:` 目录的 `items` 体积与 `link:` 同口径为目录上界；`dirSizeBytes` 不可用/抛错时 sizeBytes 按 0、无告警、仍不调用 `localPack`；`includeItems` 过滤后只计存活本地插件（被过滤的 link 插件连度量都不做）；registry 不计（额外量上界）；`items` 与 `listUnits` 恒等；既有 MemFs 不可度量/抛错用例通过 |
| AC4 | PASS | `export()` 仍调用一次 `localPack` 且 `localTarballs` 仍随导出携带（既有两形态用例 2 条、新三形态用例 3 条）；相关 253 条回归全绿（25 文件）；未改导出格式/路由/客户端 |
| AC5 | PASS（inventory 待集成） | 文档与 CHANGELOG 已更新；计划三件套齐全、状态 done、`node scripts/check-plans.mjs` OK；typecheck exit 0；`check:docs`/`check:all` 唯一停点为派工明确不手动重生成的 `agent-context-inventory.generated.md` |

## 4 决策 / 偏差（Ruling）

- Ruling: `analyzer-integrity.ts` 与 `consult-source.ts` 各加一个可注入上限选项（`jsonMaxBytes` / `sectionJsonMaxBytes`） — 用真实小夹具证明「超限拒绝 / 上限内成功」，避免常规单测分配 512 MiB 内存，同时默认值仍是 `MAX_OWN_PAYLOAD_JSON_BYTES` — 代价是内部接口多一个可选字段（缺省不改生产行为）。
- Ruling: 预览载荷估算对每条本地 tarball 用 `tarballNameFor(name, version)` 生成归档路径计入元数据长度 — 预览拿不到 `file:` 的真实源文件名且打包路径不影响量级；`file:` 源差异仅几十字节，实测与导出 JSON 相对差 < 1% — 代价是估算非逐字节精确。
- Ruling: 预览对 `link:` 源与 `file:` 指向目录的源沿用 `dirSizeBytes`（源码目录上界）再按 base64 估算，不引入 gzip/pack 估算或新 I/O — 遵守「预览零 spawn/零打包/零写入、不伪造体积」；结果可能高于真实导出（上界） — 已在 `estimateLocalTarballPayloadBytes` 注释写明口径。
- Ruling: 未改 `src/core/analyzer.ts` 与 `src/utils/json.ts` — 实际读取/解析点已全部落在 `analyzer-integrity.ts` 与 `consult-source.ts`，`parseJsonSafe` 已支持 `maxBytes`，保持最小改动。
- Ruling: 未重生成 `docs/audits/agent-context-inventory.generated.md` — 严格遵守本 issue 派工（集成阶段统一重生成）；因此 `check:docs`/`check:all` 当前停在 inventory 不一致，已如实记录归属。
- Ruling（返工）: `measureLocalSources` 对 `file:` 先 `statSize`，`null/≤0` 回退 `dirSizeBytes`；`items`/`listUnits` 与预览估算共用该 measured 值 — `file:` 指向目录是合法形态且导出会打包；与 `link:` 同口径展示目录上界，避免「预览估算计入但单元体积为 0」的口径分裂 — 代价是 `file:` 目录单元体积由旧 0 变为目录上界（比 gzip 后 tarball 大，属已知上界近似）。
- 口径说明（非阻断）: 导入侧 `parseJsonSafe` 的 `maxBytes` 沿用既有 `text.length`（UTF-16 码元）判据，不等同 UTF-8 字节严格上限；咨询侧 `session.text` 按解压字节计数，极端多字节场景可能先触发。已在 `docs/contracts/bundle-format-v1.md` 注明，行为未改。

## 5 未验证 / 遗留

- 未构造真实 >64 MiB JSON 包做端到端导入（避免常规单测分配超大内存；用常量断言 + 注入上限行为 + 源码守卫替代）；如需真机证据，集成阶段可用合成 `plugins/plugins.json` 大包或真实本地插件大包复验。
- `file:` 目录形态的目录上界可能高于 gzip 后真实 tarball（与 `link:` 同口径）；`dirSizeBytes` 本身有 `maxEntries: 20000` 上限，超大目录可能低估，均属既有只读度量口径。
- `docs/audits/agent-context-inventory.generated.md` 待集成阶段重生成；全量 `npm test` 留集成阶段。
