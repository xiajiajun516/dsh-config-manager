# `dsh.dataDirs` Protocol (Moved to Standalone Repository)

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27
>
> **Language**: [中文](./plugin-data-declaration.md) | **English**
>
> **Applicable plugin version**: `dsh-config-manager@0.21.0` (supports wire protocol versions `dsh.dataDirsVersion = 1`, `2`, and `3`)
>
> **This page is a permanent redirect and reference consumer note.** The canonical source of truth for the public `dsh.dataDirs` protocol now lives in:
>
> - **Canonical Specification (English, normative)**: https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/SPECIFICATION.md
> - **Official Translation (Chinese)**: https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/SPECIFICATION.zh-CN.md
> - **JSON Schemas**: [`dsh-object.schema.json`](./dsh-object.schema.json) / [`plugin-data-declaration.schema.json`](./plugin-data-declaration.schema.json) (read-only vendored copies; do not edit locally)
> - **Standalone Offline CLI (zero-dependency)**: `npx dsh-data-dirs validate [path/to/package.json]` (supports `--strict`, `--json`, `--dsh-only`; covers Schema + static semantics)
> - **Compatibility & Security**: [Compatibility Policy](https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/docs/compatibility.md) / [Security Model](https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/docs/security.md)
> - **Language-Independent Conformance Suite**: https://github.com/xiajiajun516/dsh-data-dirs/tree/v1.2.0/conformance
> - **Compatible Plugins Registry**: https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/ecosystem/compatible-plugins.md

## Role: Reference Consumer Implementation #1

`dsh-config-manager` is a consumer and reference implementation of `dsh.dataDirs`; it does not unilaterally define or override upstream protocol semantics. Only **DCM-specific implementation details** are tracked here:

| Aspect | `dsh-config-manager` Behavior |
|---|---|
| Pinned upstream lock | [`dsh-data-dirs.upstream.json`](./dsh-data-dirs.upstream.json) (`v1.2.0`, `supportedProtocolVersions: [1, 2, 3]`) |
| Protocol v3 capabilities | `resolve.fromSetting` reads strictly within the plugin's own settings namespace: a DSH settings namespace is a profile plugin entry id (not guaranteed to equal the npm package name). Candidates are entry ids whose `name` in the effective patch chain (bundle → profile → home) belongs to this package, falling back to the package name when no mapping is found; conflicting values across multiple entries report `resolve.ambiguous-namespace` and fall back to the declared `path`; `consistency: "sqlite-wal"` captures online SQLite snapshots via built-in `node:sqlite` and skips `-wal`/`-shm` sidecars |
| Section routing | `config` → `pluginData`; `assets` and `cache + backup: "take"` → `pluginAssets`; user rules → `customData` |
| Bundle encoding | `osHome` relative; `dshHome` encoded as `@$/<rel>` (unit key `@$<rel>`); `absolute` encoded as `//<abs>`; metadata in `manifest.areas[]` (see [`bundle-format-v1.md`](./bundle-format-v1.md)) |
| Default inclusion | Excluded from automatic/scheduled backups by default; users opt in via the backup/export picker |
| Scale & display caps | Max `300` installed packages scanned; `100` areas per package / `500` global; `20` human-readable hints expanded per declaration (truncations always emit structured diagnostics) |
| Built-ins & drift ledger | Collectible built-in sources (`dsh-storages`, `ds-bot`, etc.) shadow declared paths (`overlap.shadowed`); uninstalled residue remains visible via the local drift ledger |
| Restore & rollback bounds | Reuses pre-import snapshots (`createSnapshot`), staging, and `rollbackOnError`, enforcing local allowlists, `target-conflict`, and `realpath` fences (no cross-FS atomic transaction guarantee) |
| **Private extension (non-public)** | Only local `customData` rules (`$DSH_HOME/dsh-config-manager/custom-data.json`) pass `{ allowDirectAbsolutePath: true }` to `parseDeclaredAreas` to permit direct absolute `path` in v2 top-level rules (see [`custom-data.md`](./custom-data.md)). Plugin `package.json` declarations strictly reject direct absolute paths |
| Legacy runtime tolerance (U4) | Offline Schema, `check-plugin-data-declaration.mjs`, and `dcm doctor` report errors on unknown keys and malformed optional fields; runtime retains legacy v1/v2 warn-and-keep behavior (hardening tracked separately) |

## Anti-Drift & Manual Sync Workflow

1. This repository vendors **machine artifacts only** (dual JSON Schemas and `tests/conformance/dsh-data-dirs-conformance/` JSON vectors), never Markdown specifications.
2. [`tests/conformance/dsh-data-dirs-upstream.test.ts`](../../tests/conformance/dsh-data-dirs-upstream.test.ts) verifies SHA256 hashes against `dsh-data-dirs.upstream.json`, key-set alignment with `KNOWN_DECLARED_AREA_KEYS`, all three conformance layers, and regression parity for released plugins.
3. **Update flow (manual Sync PR only)**: new upstream tag → replace vendored files → update `dsh-data-dirs.upstream.json` and links → run `dsh-data-dirs-upstream.test.ts`, `npm run typecheck`, `npm test`, and `npm run check:all` → review and merge.
