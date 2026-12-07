# 任务拆分

- [x] T1 扫描器去门面依赖：`DeclaredReadPort` + `scanDeclaredDataSourcesVia` / `readProfileDependenciesVia`，
      旧导出保持签名（`src/adapters/plugin-data-declared.ts`）。
- [x] T2 定语义（用户 2026-12-07 选定：归档带 root 段；照 adapter 跳过被 env 覆盖的区域）：归档路径是否带 root 段、环境变量覆盖判定（plan §6）——**需要裁定后才能写**。
- [x] T3 `backup-plan.ts`：`SectionCollectSpec` 加动态目录来源；`pluginData` 移入 `OPT_IN_BACKUP_SECTIONS`、
      移出 `OFFLINE_EXCLUDED_SECTIONS`；逐区域递归走 `listRecursiveFollowingLinks`，敏感名/保留命名空间沿用现有判据。
- [x] T4 CLI：`--sections pluginData`、`--profile`（backup 自此接受）、`--include-items pluginData:<relPath>`（裸 relPath 自动补前缀；非 pluginData 键形解析期拒绝）：`--sections pluginData` 与 `--include-items pluginData:<relPath>`；缺省收全部声明区域；
      坏声明按 `adapter.pluginDataDropReason.*` 如实报，不静默。
- [x] T5 测试（`src/core/plugin-data-offline.test.ts` 3 例）：离线收集（fixture home + 伪造 profile/package.json + dataDirs）、白名单收窄、坏声明告警、
      `validateBackupSections` 接受 `pluginData`。
- [ ] T6 同步侧：`syncOptIn` 改手工可选档、`pluginDataInclude` 进选择模型、载荷按区域整块哈希。
- [x] T7 `AGENTS.md` 同字节替换规则文案（≤199 B），并跑 `node scripts/check-agents-budget.mjs`。
- [x] T8 契约与限制文档：`docs/contracts/sync-channel-v1.md` §8 + `docs/known-issues/known-limits.md` §28
      + `docs/evidence/plugin-data-sync.md`（root 段口径、三条跳过边界、GUI/CLI 收录面差异、64 MiB 上限、同步侧「规划中」）。
