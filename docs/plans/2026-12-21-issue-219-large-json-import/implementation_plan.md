# issue #219：含本地插件的大备份导入上限与导出预览体积（implementation plan）

**Goal:** 修复 GitHub issue #219：备份包内自产的 JSON 分区（`SECTION_JSON_PATHS`）解析上限从默认 64 MiB 提到 512 MiB（复用 `MAX_OWN_PAYLOAD_JSON_BYTES`，覆盖导入与咨询两条路径），并让导出预览的 `plugins` 分区体积计入本地源插件 tarball 的 base64 JSON 载荷，使 `/export-preview` 的体积估算与真实导出一致；不改导出包格式、不放宽外部不可信输入上限。

**依据：** 规划队长派工（2026-12-21，Timeline tree=tree-acb5790468899e35 / tasks=issue-219）与用户确认的方案 A；适用规则 `AGENTS.md`、`docs/plans/README.md`、`docs/architecture/sessions-import-export-rules.md`、`docs/architecture/backup-restore.md`。

## 0 已核实事实

- `src/utils/json.ts:10`：`DEFAULT_MAX_JSON_BYTES = 64 * 1024 * 1024`；`:24` `MAX_OWN_PAYLOAD_JSON_BYTES = 512 * 1024 * 1024`（自产载荷上限，issue #59）。`parseJsonSafe(text, { maxBytes })` 默认用 64 MiB（判断 `text.length > maxBytes`），深度保护 `DEFAULT_MAX_JSON_DEPTH = 64`。
- 备份导入真正的 JSON 分区解析入口在 `src/core/analyzer-integrity.ts:457`（`captured` 字节路径：`parseJsonSafe(Buffer.from(bytes).toString('utf8'))`）与 `:462`（回退路径：`archive.readEntryJson(jsonPath)`）。`src/utils/zip.ts:1106` 的 `readEntryJson(name)` 调 `parseJsonSafe(this.readEntryText(name))`，无 `maxBytes` 入参，故两条路径都受默认 64 MiB 限制。含本地插件 `localTarballs[].base64` 的 `plugins` JSON 分区（`exporter.ts:525-530` 用 `stringifyJsonSafe(section.data, { space: 2 })` 写入 `SECTION_JSON_PATHS.plugins`）可远超 64 MiB。
- 咨询路径 `src/core/consult-source.ts:62` 的 `SECTION_JSON_MAX_BYTES = 64 * 1024 * 1024` 同时限制 `session.text(jsonPath, ...)` 读取（`:469`）与随后的 `parseJsonSafe(...)` 解析；即便只改读取上限，解析仍会按默认 64 MiB 拒绝。
- 外部/市场路径 `src/market/security.ts:153`、`src/market/prepare.ts:151/191` 也调用 `archive.readEntryJson`，属不可信输入，保持默认 64 MiB；`readEntryJson` 增加可选 `maxBytes` 且缺省仍 64 MiB 即可不影响它们。
- 导出预览 `src/adapters/plugins.ts:481-492` 的 `sizeBytes` 只等于 `new TextEncoder().encode(stringifyJsonSafe(data)).length`（预览 `data` 无 `localTarballs`），`/export-preview`（`src/index.ts:1867-1935`，禁改）直接累加各分区 `sizeBytes`；`measureLocalSources`（`:273-297`）量到的字节只进 `items`（`unitsOf`）未进载荷体积。导出时 `collect(pack=true)` 会调用注入的 `localPack`，把 `localPack` 返回的 tarball 字节 base64 写进 `localTarballs[].base64`（并重写插件 spec），故真实导出 JSON 远大于预览。
- `src/core/local-plugin-pack.ts` 已有纯函数 `tarballNameFor` / `safeTarballFileNameFor` / `resolveLocalPluginPath` 可复用；`measureLocalSources` 对 `file:` 调 `ctx.fs.statSize`、对 `link:` 调 `ctx.fs.dirSizeBytes`，宿主未实现/越界/异常按 0（预览不失败）；`file:` 指向目录时 `statSize` 返回 null（修复后回退 `dirSizeBytes`，见决策 4）。
- 测试基线：`src/core/analyzer-integrity.test.ts` 的 `run()` 已支持透传额外选项；`src/core/consult-source.test.ts` 有真实导出 ZIP 与手工 ZIP 夹具；`src/adapters/plugins.test.ts:532-693` 有 preview 不调用 `localPack`、MemFs 无度量按 0、`includeItems` 白名单等回归。`CHANGELOG.md` 的 `## [Unreleased]` 下已有统一页等并行条目（不改他人行）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 备份包 JSON 分区解析上限统一为 `MAX_OWN_PAYLOAD_JSON_BYTES`（512 MiB）：`analyzer-integrity.ts` 两处（captured + `readEntryJson` 回退）与 `consult-source.ts`（读取 + 解析）都显式传该上限；`DEFAULT_MAX_JSON_BYTES` 保持 64 MiB | 自产载荷与不可信输入分档（同 issue #59 的同步快照口径）；旧包可导；不改包格式 |
| 2 | `ZipArchive.readEntryJson(name, maxBytes?)` 增加可选参数，缺省仍走 `parseJsonSafe` 默认 64 MiB；`parseJsonSafe` 的深度保护不变 | 只对备份 JSON 分区显式放宽；市场等外部路径零变化 |
| 3 | `analyzer-integrity.ts` 新增可注入 `jsonMaxBytes?: number`（缺省 `BACKUP_SECTION_JSON_MAX_BYTES = MAX_OWN_PAYLOAD_JSON_BYTES`）；`consult-source.ts` 新增可注入 `sectionJsonMaxBytes?: number`（缺省 `SECTION_JSON_MAX_BYTES = MAX_OWN_PAYLOAD_JSON_BYTES`） | 允许用可控小夹具/注入上限证明「旧上限拒绝、新上限放行」，常规单测不分配 512 MiB 内存；行为与默认值均有断言 |
| 4 | 导出预览：`preview()` 在 compact JSON 字节数之上加 `estimateLocalTarballPayloadBytes(data.plugins, tarballBytes)`（仅 `measured > 0` 的本地插件；`ceil(bytes/3)*4` base64 字符 + 每条元数据 JSON 字节 + `localTarballs` 属性/逗号开销）；`measureLocalSources` 对 `file:` 先 `statSize`（tarball 形态），`null/≤0` 时回退 `dirSizeBytes`（`file:` 指向目录的合法形态，与 `link:` 对称），`items` 与 `listUnits` 使用同一 measured 值；仍零 spawn/零打包/零写入 | 让 `/export-preview` 的 `plugins.sizeBytes`（进而 `totalSizeBytes`）覆盖 `file:` tarball / `file:` 目录 / `link:` 目录三种本地源形态并与真实导出 JSON 同量级；不改变导出格式；度量不到按 0 不伪造 |
| 5 | 预览的估算按 `collect(..., pack=false)` 后的 `data.plugins` 计算，因此 `includeItems` 过滤后只计存活插件；registry/git 插件不测不计量 | 与导出时 `keptTarballs` 只跟存活插件一致 |
| 6 | 文档更新 `docs/contracts/bundle-format-v1.md`（区分外部 JSON 64 MiB / 备份包 JSON 分区 512 MiB）、`docs/architecture/backup-restore.md`（导入/咨询上限一句）与 `CHANGELOG.md` `## [Unreleased]` › `### 🐛 修复 · Fixed` 追加一条双语说明 | 用户可见语义变化与对外契约同轮同步；保留他人条目 |
| 7 | 不改 `src/sync/v2/**`、`src/sync/git/**`、`src/adapters/skills.ts`、`src/client/**`、`src/ui/**`、`src/routes/**`、`src/index.ts`；不手动编辑 `docs/audits/agent-context-inventory.generated.md` | 并行队改动与集成阶段约定 |

## 2 改动面

- `src/utils/zip.ts`：`readEntryJson(name, maxBytes?)` 可选参数透传 `parseJsonSafe({ maxBytes })`（缺省不变）。
- `src/core/analyzer-integrity.ts`：导入 `MAX_OWN_PAYLOAD_JSON_BYTES`；新增导出常量 `BACKUP_SECTION_JSON_MAX_BYTES` 与 `MergedExtractionInput.jsonMaxBytes?`；两处 JSON 分区解析传 `jsonMaxBytes`（captured 路径 `parseJsonSafe`、回退路径 `archive.readEntryJson(jsonPath, jsonMaxBytes)`）。
- `src/core/consult-source.ts`：`SECTION_JSON_MAX_BYTES` 改为 `MAX_OWN_PAYLOAD_JSON_BYTES` 并导出；`ConsultSourceReaderOptions.sectionJsonMaxBytes?` 注入；`readSections` 读取与 `parseJsonSafe` 都用该上限。
- `src/adapters/plugins.ts`：新增并导出 `estimateLocalTarballPayloadBytes`；`preview()` 的 `sizeBytes` 计入本地源 tarball base64 JSON 估算；`measureLocalSources` 对 `file:` 在 `statSize` 为 `null/≤0` 时回退 `dirSizeBytes`（`file:` 目录与 `link:` 同口径），`items`/`listUnits` 共用同一 measured 值；更新注释。
- 测试：`src/core/analyzer-integrity.test.ts`、`src/core/consult-source.test.ts`、`src/adapters/plugins.test.ts`（TDD 先红后绿；可能补 `src/utils/zip.test.ts` / `parseJsonSafe` 常量/深度断言）。
- 文档面：`docs/contracts/bundle-format-v1.md`、`docs/architecture/backup-restore.md`、`CHANGELOG.md`、`docs/plans/2026-12-21-issue-219-large-json-import/` 三件套。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 备份包 JSON 分区解析上限 = `MAX_OWN_PAYLOAD_JSON_BYTES`（512 MiB）：`analyzer-integrity` 两处（captured / `readEntryJson` 回退）与 `consult-source` 读取+解析同口径；`DEFAULT_MAX_JSON_BYTES` 仍 64 MiB 且市场等外部路径零变化；深度保护仍生效；>512 MiB 被清楚拒绝（常量+注入上限行为断言，不分配 512 MiB） |
| AC2 | `consult-source` 对同一份超旧上限/低注入上限的分区 JSON 不再误入 `missingSections`（上限内正常解析；超上限仍按 readSections 既有语义降级/拒绝） |
| AC3 | 导出预览 `plugins.preview().sizeBytes` 计入本地源 tarball 的 base64 JSON 估算（`file:` tarball 按 `statSize` 实测、`file:` 目录与 `link:` 目录按 `dirSizeBytes` 上界，`ceil(bytes/3)*4` + 元数据余量），`/export-preview`（只读引用）`totalSizeBytes` 随之增大；`items`/`listUnits` 仍为 measured 源值且二者恒等（`file:` 目录按目录上界，与 `link:` 对称；`file:` tarball 与 `link:` 既有语义不变）；`preview` 零 spawn/零写入（`localPack` 不被调用）；`includeItems` 过滤后只计存活插件；registry 插件不计；度量不可用/抛错仍按 0 不失败 |
| AC4 | 导出格式/导出路径不变（`localTarballs` 仍只在真实导出时写入，旧包可导）；既有 analyzer/import/consult/plugins/zip/json 相关测试不回归 |
| AC5 | 文档与 CHANGELOG 同轮更新（保留他人条目与既有段落）；计划三件套齐全且 `node scripts/check-plans.mjs` 对本计划通过；`npm run typecheck` 通过；`npm run check:docs`/`check:all` 被并行改动阻断时如实记录归属 |

## 4 边界 / 风险

- 预览对 `link:` 源与 `file:` 指向目录的源使用 `dirSizeBytes`（未 gzip 的源码目录上界，真机约 pack 产物 3.4 倍），经 base64 后估算仍可能高于真实导出；这是既有度量口径的已知上界，保持零 spawn/零打包取舍并在注释/契约口径说明。`file:` 指向 tarball 时优先 `statSize`；`file:` 指向目录时 `statSize` 返回 null → 回退 `dirSizeBytes`，不可用/抛错仍按 0 不伪造体积。
- 不提高 `DEFAULT_MAX_JSON_BYTES`，避免放宽市场/审计等不可信输入；`parseJsonSafe` 的 `maxBytes` 判据保持 `text.length`（字符串长度）语义不变。
- 导入/咨询仍受 2 GiB 包上限、ZIP 安全上限、内存预算与深度保护约束；512 MiB JSON 解析本身需要足够内存，超限时报既有 `JSON 体积超过上限 ...` 错误。
- 保留 `src/core/analyzer.ts` 不改（导入/咨询真正读取点已在 `analyzer-integrity.ts` 与 `consult-source.ts`）；若验证中发现其它允许范围内的备份 JSON 读取点，再按同口径补。
- 不运行全量 `npm test`（集成阶段统一跑）；`docs/audits/agent-context-inventory.generated.md` 不手动编辑。

## 5 非目标

- 不修改导出包格式/manifest/schema、不改同步 v2 或 sync 通道上限、不改市场/外部来源的 64 MiB 默认上限。
- 不改界面文案/组件、路由或 `src/index.ts`；不做本地插件打包性能优化。
- 不合并/提交/推送，不处理并行 issue #220/统一页改动。
