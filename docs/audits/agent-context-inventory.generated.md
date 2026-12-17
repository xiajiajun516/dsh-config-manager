# 面向智能体的文本盘点（生成物）

> 由 `node scripts/audit-agent-context.mjs` 生成，勿手改。token 为估算（CJK 1/字，其余 4 字符/token）。

## 汇总

| 类别 | 文件数 | 字节 | 估算 token |
|---|---:|---:|---:|
| 无条件注入（每会话必付） | 1 | 7056 | 2005 |
| 路由表「必读」列点名（一开工就要求读） | 10 | 74998 | 21807 |
| 技能（按需加载） | 1 | 7352 | 2157 |
| 根目录长文（按需打开） | 2 | 122775 | 35385 |
| 根指令里提到过（按需打开） | 19 | 698565 | 202166 |
| 无人点名（只有主动搜索才会打开） | 82 | 2999183 | 854545 |
| **合计** | 115 | — | 1118065 |

根指令 `AGENTS.md`：7056 B ≈ 2005 token（占无条件上下文 100%）。

## 逐文件

| 文件 | 类别 | 字节 | 估算 token | 行 | ## 节 | 列表项 |
|---|---|---:|---:|---:|---:|---:|
| `AGENTS.md` | 无条件注入（每会话必付） | 7056 | 2005 | 56 | 4 | 24 |
| `docs/architecture/core.md` | 路由表「必读」列点名（一开工就要求读） | 17346 | 4976 | 168 | 8 | 14 |
| `docs/contributing/doc-maintenance.md` | 路由表「必读」列点名（一开工就要求读） | 15590 | 4624 | 188 | 8 | 24 |
| `docs/architecture/agent-tools.md` | 路由表「必读」列点名（一开工就要求读） | 10228 | 2983 | 71 | 6 | 7 |
| `docs/agents/issue-tracker.md` | 路由表「必读」列点名（一开工就要求读） | 7553 | 2131 | 125 | 23 | 32 |
| `docs/architecture/sessions-import-export-rules.md` | 路由表「必读」列点名（一开工就要求读） | 5931 | 1754 | 30 | 1 | 22 |
| `docs/architecture/profiles-and-packaging-rules.md` | 路由表「必读」列点名（一开工就要求读） | 4621 | 1319 | 34 | 3 | 20 |
| `docs/architecture/sync-rules.md` | 路由表「必读」列点名（一开工就要求读） | 3901 | 1144 | 22 | 1 | 14 |
| `docs/architecture/client-ui-rules.md` | 路由表「必读」列点名（一开工就要求读） | 3765 | 1084 | 32 | 3 | 18 |
| `docs/architecture/recovery-rules.md` | 路由表「必读」列点名（一开工就要求读） | 3628 | 1076 | 22 | 1 | 13 |
| `docs/agents/triage-labels.md` | 路由表「必读」列点名（一开工就要求读） | 2435 | 716 | 47 | 7 | 2 |
| `.dsh/skills/changelog-writing/SKILL.md` | 技能（按需加载） | 7352 | 2157 | 122 | 6 | 19 |
| `DESIGN.md` | 根目录长文（按需打开） | 68037 | 19824 | 688 | 10 | 75 |
| `DEVELOPERS.md` | 根目录长文（按需打开） | 54738 | 15561 | 438 | 12 | 77 |
| `docs/evidence/recovery-console.md` | 根指令里提到过（按需打开） | 160381 | 46689 | 1041 | 41 | 187 |
| `docs/evidence/sync-channel.md` | 根指令里提到过（按需打开） | 137245 | 39754 | 1082 | 33 | 156 |
| `docs/evidence/sessions-import-export.md` | 根指令里提到过（按需打开） | 70233 | 20314 | 318 | 29 | 98 |
| `docs/contracts/sync-channel-v1.md` | 根指令里提到过（按需打开） | 67161 | 19775 | 664 | 8 | 46 |
| `docs/known-issues/known-limits.md` | 根指令里提到过（按需打开） | 52139 | 15366 | 330 | 38 | 107 |
| `docs/evidence/profiles-and-instances.md` | 根指令里提到过（按需打开） | 38765 | 11059 | 132 | 16 | 72 |
| `docs/architecture/sync.md` | 根指令里提到过（按需打开） | 28670 | 8188 | 192 | 13 | 63 |
| `docs/architecture/recovery.md` | 根指令里提到过（按需打开） | 22367 | 6359 | 192 | 8 | 32 |
| `docs/architecture/backup-restore.md` | 根指令里提到过（按需打开） | 17933 | 5052 | 172 | 6 | 12 |
| `docs/evidence/security-and-credentials.md` | 根指令里提到过（按需打开） | 17054 | 4919 | 80 | 13 | 19 |
| `docs/contributing/versioning.md` | 根指令里提到过（按需打开） | 15559 | 4483 | 157 | 12 | 35 |
| `docs/architecture/client-ui.md` | 根指令里提到过（按需打开） | 13937 | 3888 | 162 | 9 | 60 |
| `docs/evidence/README.md` | 根指令里提到过（按需打开） | 13746 | 4032 | 49 | 1 | 0 |
| `docs/evidence/git-and-release.md` | 根指令里提到过（按需打开） | 11575 | 3286 | 64 | 9 | 22 |
| `docs/architecture/foreign-import.md` | 根指令里提到过（按需打开） | 8682 | 2493 | 116 | 10 | 7 |
| `docs/index.md` | 根指令里提到过（按需打开） | 8555 | 2400 | 103 | 6 | 0 |
| `docs/architecture/architecture-guardrails.md` | 根指令里提到过（按需打开） | 6106 | 1765 | 91 | 8 | 2 |
| `docs/architecture/client-dependencies.md` | 根指令里提到过（按需打开） | 5390 | 1488 | 95 | 4 | 0 |
| `docs/agents/domain.md` | 根指令里提到过（按需打开） | 3067 | 856 | 51 | 4 | 3 |
| `docs/archive/2026-11-01-technical-audit.md` | 无人点名（只有主动搜索才会打开） | 207755 | 59601 | 1724 | 20 | 45 |
| `docs/contracts/bundle-format-v1.md` | 无人点名（只有主动搜索才会打开） | 175868 | 50152 | 1413 | 13 | 34 |
| `docs/sync-v2/SYNC-V2-REPAIR-PLAN-ROUND2.md` | 无人点名（只有主动搜索才会打开） | 156522 | 44793 | 1067 | 10 | 204 |
| `docs/architecture/data-dirs-v3-migration-plan.md` | 无人点名（只有主动搜索才会打开） | 139763 | 40268 | 1554 | 13 | 207 |
| `docs/archive/2026-10-known-pitfalls.md` | 无人点名（只有主动搜索才会打开） | 123026 | 35579 | 637 | 11 | 80 |
| `docs/archive/2026-11-29-plugin-data-abc.md` | 无人点名（只有主动搜索才会打开） | 105203 | 29805 | 634 | 9 | 65 |
| `docs/known-issues/known-gaps.md` | 无人点名（只有主动搜索才会打开） | 84790 | 24840 | 431 | 6 | 5 |
| `docs/audits/architecture-invariants-audit.md` | 无人点名（只有主动搜索才会打开） | 81460 | 22961 | 635 | 12 | 31 |
| `docs/archive/2026-10-05-ui-redesign-v3.md` | 无人点名（只有主动搜索才会打开） | 78919 | 21506 | 817 | 15 | 24 |
| `docs/sync-v2/EXECUTION-TRACKER.md` | 无人点名（只有主动搜索才会打开） | 74704 | 21628 | 181 | 8 | 0 |
| `docs/archive/2026-10-08-i18n-en-hardcoding.md` | 无人点名（只有主动搜索才会打开） | 74079 | 20837 | 974 | 11 | 48 |
| `docs/archive/2026-11-28-sync-attachments.md` | 无人点名（只有主动搜索才会打开） | 73938 | 21220 | 427 | 12 | 56 |
| `docs/evidence/sync-v2-audit-engine.md` | 无人点名（只有主动搜索才会打开） | 68125 | 19198 | 521 | 11 | 76 |
| `docs/architecture/p0-remediation-ledger.md` | 无人点名（只有主动搜索才会打开） | 64469 | 18462 | 616 | 15 | 29 |
| `docs/archive/2026-10-02-ui-rebuild-v2-skeleton.md` | 无人点名（只有主动搜索才会打开） | 60432 | 17253 | 754 | 14 | 51 |
| `docs/evidence/sync-v2-audit-ui.md` | 无人点名（只有主动搜索才会打开） | 59406 | 16716 | 479 | 12 | 37 |
| `docs/architecture/p0-remediation-plan.md` | 无人点名（只有主动搜索才会打开） | 59261 | 17074 | 571 | 14 | 8 |
| `docs/contracts/plugin-data-declaration.md` | 无人点名（只有主动搜索才会打开） | 55871 | 16676 | 602 | 8 | 52 |
| `docs/contracts/plugin-data-declaration.en.md` | 无人点名（只有主动搜索才会打开） | 52054 | 12979 | 594 | 8 | 50 |
| `docs/ui/primitives-and-shell.md` | 无人点名（只有主动搜索才会打开） | 50056 | 14674 | 459 | 4 | 38 |
| `docs/evidence/ui-consistency-audit.md` | 无人点名（只有主动搜索才会打开） | 48060 | 13505 | 445 | 9 | 20 |
| `docs/archive/2026-10-04-foreign-import-v1.md` | 无人点名（只有主动搜索才会打开） | 47549 | 13419 | 437 | 8 | 23 |
| `docs/sync-v2/SYNC-V2-REPAIR-PLAN-ROUND1.md` | 无人点名（只有主动搜索才会打开） | 46587 | 13742 | 429 | 10 | 165 |
| `docs/contracts/compat-matrix.md` | 无人点名（只有主动搜索才会打开） | 45059 | 12750 | 421 | 9 | 11 |
| `docs/architecture/p0-remediation-plan-review.md` | 无人点名（只有主动搜索才会打开） | 43057 | 12561 | 459 | 15 | 0 |
| `docs/archive/reference-raycast-design.md` | 无人点名（只有主动搜索才会打开） | 41449 | 10284 | 672 | 11 | 131 |
| `docs/evidence/environment-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 41028 | 11547 | 350 | 10 | 133 |
| `docs/ui/pages-and-wizards.md` | 无人点名（只有主动搜索才会打开） | 39760 | 11732 | 332 | 1 | 17 |
| `docs/evidence/library-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 35852 | 10133 | 414 | 10 | 20 |
| `docs/archive/2026-12-08-ui-consistency-fixlist.md` | 无人点名（只有主动搜索才会打开） | 33985 | 9376 | 598 | 9 | 19 |
| `docs/evidence/coverage-audit.md` | 无人点名（只有主动搜索才会打开） | 29818 | 8587 | 359 | 10 | 4 |
| `docs/known-issues/tech-debt.md` | 无人点名（只有主动搜索才会打开） | 28909 | 8306 | 74 | 4 | 3 |
| `docs/evidence/sync-v2-dataplane-audit.md` | 无人点名（只有主动搜索才会打开） | 28676 | 8073 | 203 | 9 | 5 |
| `docs/sync-v2/AGENT-REGISTRY.md` | 无人点名（只有主动搜索才会打开） | 26813 | 7512 | 71 | 4 | 10 |
| `docs/archive/reference-ibm-design.md` | 无人点名（只有主动搜索才会打开） | 26655 | 6634 | 553 | 11 | 98 |
| `docs/ui/rollback-and-chat.md` | 无人点名（只有主动搜索才会打开） | 26617 | 7728 | 154 | 3 | 16 |
| `docs/archive/2026-08-20-my-configs-design.md` | 无人点名（只有主动搜索才会打开） | 26607 | 7692 | 324 | 5 | 43 |
| `docs/evidence/ui-design-system.md` | 无人点名（只有主动搜索才会打开） | 26347 | 7644 | 188 | 6 | 19 |
| `docs/evidence/sync-v2-sources-review.md` | 无人点名（只有主动搜索才会打开） | 24166 | 6970 | 238 | 6 | 46 |
| `docs/evidence/home-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 22364 | 6466 | 239 | 10 | 5 |
| `docs/evidence/about-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 21397 | 5951 | 336 | 8 | 6 |
| `docs/archive/2026-12-03-plugin-data-declaration-v1.md` | 无人点名（只有主动搜索才会打开） | 20600 | 6094 | 231 | 7 | 28 |
| `docs/evidence/activity-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 20018 | 5650 | 282 | 8 | 9 |
| `docs/archive/2026-10-info-hint-migration.md` | 无人点名（只有主动搜索才会打开） | 19555 | 5559 | 184 | 6 | 4 |
| `docs/contracts/sync-v2-error-map.md` | 无人点名（只有主动搜索才会打开） | 19312 | 5538 | 260 | 13 | 11 |
| `docs/ui/content-picker.md` | 无人点名（只有主动搜索才会打开） | 18932 | 5605 | 164 | 1 | 2 |
| `docs/audits/agent-context-audit-2026-12-12.md` | 无人点名（只有主动搜索才会打开） | 18621 | 5375 | 206 | 9 | 10 |
| `docs/contracts/headless-consumption.md` | 无人点名（只有主动搜索才会打开） | 18024 | 5137 | 314 | 8 | 15 |
| `docs/evidence/history-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 17684 | 5000 | 261 | 8 | 11 |
| `docs/archive/2026-10-18-claude-code-migration-v1-1.md` | 无人点名（只有主动搜索才会打开） | 16737 | 4855 | 151 | 10 | 13 |
| `docs/contracts/market-index-v1.md` | 无人点名（只有主动搜索才会打开） | 16662 | 4850 | 252 | 10 | 26 |
| `docs/evidence/sync-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 15143 | 4238 | 205 | 7 | 0 |
| `docs/contracts/sync-v2-api-v1.md` | 无人点名（只有主动搜索才会打开） | 14521 | 4149 | 126 | 8 | 34 |
| `docs/evidence/dsh-go-native-plugin.md` | 无人点名（只有主动搜索才会打开） | 14520 | 4189 | 132 | 6 | 26 |
| `docs/architecture/cli-rescue-console.md` | 无人点名（只有主动搜索才会打开） | 13818 | 4008 | 162 | 9 | 19 |
| `docs/archive/2026-08-19-market-publish-design.md` | 无人点名（只有主动搜索才会打开） | 13791 | 4045 | 207 | 6 | 25 |
| `docs/evidence/sessions-repair-diagnostics.md` | 无人点名（只有主动搜索才会打开） | 13591 | 3945 | 41 | 9 | 9 |
| `docs/architecture/p0-remediation-phase1b-dispatch.md` | 无人点名（只有主动搜索才会打开） | 12968 | 3758 | 167 | 7 | 8 |
| `docs/evidence/three-pages-cross-flow.md` | 无人点名（只有主动搜索才会打开） | 12474 | 3588 | 167 | 9 | 0 |
| `docs/archive/2026-08-21-market-star-filter-sort-design.md` | 无人点名（只有主动搜索才会打开） | 12381 | 3546 | 211 | 6 | 38 |
| `docs/sync-v2/SYNC-V2-EXECUTION-BASELINE.md` | 无人点名（只有主动搜索才会打开） | 12317 | 3540 | 109 | 7 | 22 |
| `docs/archive/2026-08-19-about-tab-design.md` | 无人点名（只有主动搜索才会打开） | 11615 | 3265 | 194 | 9 | 41 |
| `docs/evidence/plugin-data-migration.md` | 无人点名（只有主动搜索才会打开） | 11298 | 3327 | 116 | 6 | 10 |
| `docs/ui/sync-and-merge.md` | 无人点名（只有主动搜索才会打开） | 10912 | 3228 | 103 | 2 | 11 |
| `docs/evidence/plugin-data-sync.md` | 无人点名（只有主动搜索才会打开） | 8451 | 2406 | 119 | 9 | 9 |
| `docs/contracts/plugin-data-reserved-root.md` | 无人点名（只有主动搜索才会打开） | 7887 | 2352 | 80 | 7 | 21 |
| `docs/evidence/sync-workdir-diagnostics.md` | 无人点名（只有主动搜索才会打开） | 7887 | 2229 | 96 | 7 | 3 |
| `docs/evidence/packaging-and-bundle.md` | 无人点名（只有主动搜索才会打开） | 7776 | 2231 | 41 | 6 | 15 |
| `docs/evidence/foreign-import.md` | 无人点名（只有主动搜索才会打开） | 7446 | 2113 | 83 | 7 | 10 |
| `docs/archive/2026-11-01-visual-pass.md` | 无人点名（只有主动搜索才会打开） | 7078 | 2075 | 78 | 5 | 10 |
| `docs/contributing/doc-quality.md` | 无人点名（只有主动搜索才会打开） | 6644 | 1960 | 93 | 5 | 12 |
| `docs/overview.md` | 无人点名（只有主动搜索才会打开） | 6410 | 1786 | 56 | 5 | 10 |
| `docs/archive/README.md` | 无人点名（只有主动搜索才会打开） | 5012 | 1443 | 79 | 4 | 0 |
| `docs/archive/2026-10-28-native-directory-picker.md` | 无人点名（只有主动搜索才会打开） | 4810 | 1390 | 47 | 5 | 15 |
| `docs/architecture/README.md` | 无人点名（只有主动搜索才会打开） | 4795 | 1391 | 41 | 2 | 5 |
| `docs/audits/ablation-preregistration.md` | 无人点名（只有主动搜索才会打开） | 4128 | 1234 | 56 | 7 | 6 |
| `docs/contracts/README.md` | 无人点名（只有主动搜索才会打开） | 2222 | 644 | 29 | 2 | 5 |
| `docs/out-of-scope/README.md` | 无人点名（只有主动搜索才会打开） | 1640 | 492 | 49 | 7 | 2 |
| `docs/ui/README.md` | 无人点名（只有主动搜索才会打开） | 1546 | 453 | 13 | 0 | 0 |
| `docs/agents/README.md` | 无人点名（只有主动搜索才会打开） | 1222 | 350 | 19 | 2 | 2 |
| `docs/contributing/README.md` | 无人点名（只有主动搜索才会打开） | 1167 | 339 | 18 | 2 | 2 |
| `docs/known-issues/README.md` | 无人点名（只有主动搜索才会打开） | 1112 | 334 | 21 | 2 | 5 |
