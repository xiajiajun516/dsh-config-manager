# 面向智能体的文本盘点（生成物）

> 由 `node scripts/audit-agent-context.mjs` 生成，勿手改。token 为估算（CJK 1/字，其余 4 字符/token）。

## 汇总

| 类别 | 文件数 | 字节 | 估算 token |
|---|---:|---:|---:|
| 无条件注入（每会话必付） | 1 | 8303 | 2361 |
| 路由表「必读」列点名（一开工就要求读） | 12 | 91521 | 26722 |
| 技能（按需加载） | 8 | 41060 | 12084 |
| 根目录长文（按需打开） | 2 | 121225 | 34942 |
| 根指令里提到过（按需打开） | 19 | 760698 | 219975 |
| 无人点名（只有主动搜索才会打开） | 79 | 2648113 | 754475 |
| **合计** | 121 | — | 1050559 |

根指令 `AGENTS.md`：8303 B ≈ 2361 token（占无条件上下文 100%）。

## 逐文件

| 文件 | 类别 | 字节 | 估算 token | 行 | ## 节 | 列表项 |
|---|---|---:|---:|---:|---:|---:|
| `AGENTS.md` | 无条件注入（每会话必付） | 8303 | 2361 | 62 | 4 | 28 |
| `docs/architecture/core.md` | 路由表「必读」列点名（一开工就要求读） | 17705 | 5082 | 168 | 8 | 14 |
| `docs/contributing/doc-maintenance.md` | 路由表「必读」列点名（一开工就要求读） | 17615 | 5218 | 213 | 8 | 26 |
| `docs/architecture/agent-tools.md` | 路由表「必读」列点名（一开工就要求读） | 10228 | 2983 | 71 | 6 | 7 |
| `docs/agents/workflow.md` | 路由表「必读」列点名（一开工就要求读） | 8200 | 2429 | 86 | 8 | 22 |
| `docs/architecture/sessions-import-export-rules.md` | 路由表「必读」列点名（一开工就要求读） | 7121 | 2126 | 30 | 1 | 22 |
| `docs/agents/issue-tracker.md` | 路由表「必读」列点名（一开工就要求读） | 6269 | 1777 | 95 | 16 | 25 |
| `docs/architecture/sync-rules.md` | 路由表「必读」列点名（一开工就要求读） | 5632 | 1670 | 24 | 1 | 16 |
| `docs/architecture/profiles-and-packaging-rules.md` | 路由表「必读」列点名（一开工就要求读） | 4751 | 1357 | 34 | 3 | 20 |
| `docs/agents/triage-labels.md` | 路由表「必读」列点名（一开工就要求读） | 4429 | 1281 | 78 | 8 | 11 |
| `docs/architecture/client-ui-rules.md` | 路由表「必读」列点名（一开工就要求读） | 3720 | 1073 | 32 | 3 | 18 |
| `docs/architecture/recovery-rules.md` | 路由表「必读」列点名（一开工就要求读） | 3714 | 1101 | 22 | 1 | 13 |
| `docs/architecture/testing-rules.md` | 路由表「必读」列点名（一开工就要求读） | 2137 | 625 | 23 | 3 | 9 |
| `.dsh/skills/issue-intake-response/SKILL.md` | 技能（按需加载） | 11758 | 3461 | 199 | 8 | 4 |
| `.dsh/skills/changelog-writing/SKILL.md` | 技能（按需加载） | 7352 | 2157 | 122 | 6 | 19 |
| `.dsh/skills/pr-review/SKILL.md` | 技能（按需加载） | 5547 | 1674 | 118 | 11 | 29 |
| `.dsh/skills/plan-writing/SKILL.md` | 技能（按需加载） | 3923 | 1169 | 33 | 3 | 5 |
| `.dsh/skills/pr-submit/SKILL.md` | 技能（按需加载） | 3717 | 1061 | 34 | 3 | 7 |
| `.dsh/skills/technical-documentation/SKILL.md` | 技能（按需加载） | 3649 | 1067 | 47 | 7 | 0 |
| `.dsh/skills/repo-self-update/SKILL.md` | 技能（按需加载） | 2649 | 784 | 36 | 4 | 8 |
| `.dsh/skills/team-review/SKILL.md` | 技能（按需加载） | 2465 | 711 | 33 | 3 | 6 |
| `DESIGN.md` | 根目录长文（按需打开） | 68511 | 19970 | 688 | 10 | 75 |
| `DEVELOPERS.md` | 根目录长文（按需打开） | 52714 | 14972 | 419 | 12 | 76 |
| `docs/evidence/sync-channel.md` | 根指令里提到过（按需打开） | 164071 | 47328 | 1178 | 46 | 207 |
| `docs/evidence/recovery-console.md` | 根指令里提到过（按需打开） | 163429 | 47548 | 1053 | 42 | 190 |
| `docs/evidence/sessions-import-export.md` | 根指令里提到过（按需打开） | 73190 | 21146 | 331 | 30 | 104 |
| `docs/contracts/sync-channel-v1.md` | 根指令里提到过（按需打开） | 71329 | 20991 | 688 | 9 | 58 |
| `docs/known-issues/known-limits.md` | 根指令里提到过（按需打开） | 56812 | 16770 | 355 | 41 | 121 |
| `docs/architecture/sync.md` | 根指令里提到过（按需打开） | 45694 | 13019 | 262 | 20 | 105 |
| `docs/evidence/profiles-and-instances.md` | 根指令里提到过（按需打开） | 38765 | 11059 | 132 | 16 | 72 |
| `docs/architecture/recovery.md` | 根指令里提到过（按需打开） | 22736 | 6466 | 193 | 8 | 33 |
| `docs/architecture/backup-restore.md` | 根指令里提到过（按需打开） | 18926 | 5338 | 175 | 6 | 12 |
| `docs/evidence/security-and-credentials.md` | 根指令里提到过（按需打开） | 17054 | 4919 | 80 | 13 | 19 |
| `docs/contributing/versioning.md` | 根指令里提到过（按需打开） | 15559 | 4483 | 157 | 12 | 35 |
| `docs/architecture/client-ui.md` | 根指令里提到过（按需打开） | 13937 | 3888 | 162 | 9 | 60 |
| `docs/evidence/README.md` | 根指令里提到过（按需打开） | 13331 | 3908 | 48 | 1 | 0 |
| `docs/evidence/git-and-release.md` | 根指令里提到过（按需打开） | 11575 | 3286 | 64 | 9 | 22 |
| `docs/index.md` | 根指令里提到过（按需打开） | 9084 | 2556 | 108 | 6 | 0 |
| `docs/architecture/foreign-import.md` | 根指令里提到过（按需打开） | 8682 | 2493 | 116 | 10 | 7 |
| `docs/contributing/pr-workflow.md` | 根指令里提到过（按需打开） | 7351 | 2156 | 92 | 7 | 44 |
| `docs/architecture/architecture-guardrails.md` | 根指令里提到过（按需打开） | 6106 | 1765 | 91 | 8 | 2 |
| `docs/agents/domain.md` | 根指令里提到过（按需打开） | 3067 | 856 | 51 | 4 | 3 |
| `docs/archive/2026-11-01-technical-audit.md` | 无人点名（只有主动搜索才会打开） | 207755 | 59601 | 1724 | 20 | 45 |
| `docs/contracts/bundle-format-v1.md` | 无人点名（只有主动搜索才会打开） | 178412 | 50900 | 1420 | 13 | 34 |
| `docs/sync-v2/SYNC-V2-REPAIR-PLAN-ROUND2.md` | 无人点名（只有主动搜索才会打开） | 156522 | 44793 | 1067 | 10 | 204 |
| `docs/archive/2026-10-known-pitfalls.md` | 无人点名（只有主动搜索才会打开） | 123026 | 35579 | 637 | 11 | 80 |
| `docs/archive/2026-11-29-plugin-data-abc.md` | 无人点名（只有主动搜索才会打开） | 105203 | 29805 | 634 | 9 | 65 |
| `docs/known-issues/known-gaps.md` | 无人点名（只有主动搜索才会打开） | 84790 | 24840 | 431 | 6 | 5 |
| `docs/audits/architecture-invariants-audit.md` | 无人点名（只有主动搜索才会打开） | 81460 | 22961 | 635 | 12 | 31 |
| `docs/archive/2026-10-05-ui-redesign-v3.md` | 无人点名（只有主动搜索才会打开） | 78919 | 21506 | 817 | 15 | 24 |
| `docs/sync-v2/EXECUTION-TRACKER.md` | 无人点名（只有主动搜索才会打开） | 78177 | 22647 | 183 | 8 | 0 |
| `docs/archive/2026-10-08-i18n-en-hardcoding.md` | 无人点名（只有主动搜索才会打开） | 74079 | 20837 | 974 | 11 | 48 |
| `docs/archive/2026-11-28-sync-attachments.md` | 无人点名（只有主动搜索才会打开） | 73938 | 21220 | 427 | 12 | 56 |
| `docs/evidence/sync-v2-audit-engine.md` | 无人点名（只有主动搜索才会打开） | 68536 | 19319 | 523 | 11 | 76 |
| `docs/archive/2026-10-02-ui-rebuild-v2-skeleton.md` | 无人点名（只有主动搜索才会打开） | 60432 | 17253 | 754 | 14 | 51 |
| `docs/evidence/sync-v2-audit-ui.md` | 无人点名（只有主动搜索才会打开） | 59448 | 16727 | 479 | 12 | 37 |
| `docs/ui/primitives-and-shell.md` | 无人点名（只有主动搜索才会打开） | 52307 | 15343 | 480 | 4 | 38 |
| `docs/evidence/ui-consistency-audit.md` | 无人点名（只有主动搜索才会打开） | 48060 | 13505 | 445 | 9 | 20 |
| `docs/contracts/compat-matrix.md` | 无人点名（只有主动搜索才会打开） | 47727 | 13487 | 432 | 9 | 18 |
| `docs/archive/2026-10-04-foreign-import-v1.md` | 无人点名（只有主动搜索才会打开） | 47549 | 13419 | 437 | 8 | 23 |
| `docs/sync-v2/SYNC-V2-REPAIR-PLAN-ROUND1.md` | 无人点名（只有主动搜索才会打开） | 46587 | 13742 | 429 | 10 | 165 |
| `docs/archive/reference-raycast-design.md` | 无人点名（只有主动搜索才会打开） | 41449 | 10284 | 672 | 11 | 131 |
| `docs/evidence/environment-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 41234 | 11608 | 352 | 10 | 133 |
| `docs/ui/pages-and-wizards.md` | 无人点名（只有主动搜索才会打开） | 39760 | 11732 | 332 | 1 | 17 |
| `docs/audits/2026-12-15-plugin-data-dirs-review.md` | 无人点名（只有主动搜索才会打开） | 36085 | 10166 | 128 | 6 | 25 |
| `docs/evidence/library-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 35852 | 10133 | 414 | 10 | 20 |
| `docs/archive/2026-12-08-ui-consistency-fixlist.md` | 无人点名（只有主动搜索才会打开） | 33985 | 9376 | 598 | 9 | 19 |
| `docs/contracts/sync-v2-api-v1.md` | 无人点名（只有主动搜索才会打开） | 30052 | 8558 | 147 | 9 | 47 |
| `docs/known-issues/tech-debt.md` | 无人点名（只有主动搜索才会打开） | 28909 | 8306 | 74 | 4 | 3 |
| `docs/evidence/sync-v2-dataplane-audit.md` | 无人点名（只有主动搜索才会打开） | 28676 | 8073 | 203 | 9 | 5 |
| `docs/sync-v2/AGENT-REGISTRY.md` | 无人点名（只有主动搜索才会打开） | 26813 | 7512 | 71 | 4 | 10 |
| `docs/archive/reference-ibm-design.md` | 无人点名（只有主动搜索才会打开） | 26655 | 6634 | 553 | 11 | 98 |
| `docs/ui/rollback-and-chat.md` | 无人点名（只有主动搜索才会打开） | 26617 | 7728 | 154 | 3 | 16 |
| `docs/archive/2026-08-20-my-configs-design.md` | 无人点名（只有主动搜索才会打开） | 26607 | 7692 | 324 | 5 | 43 |
| `docs/evidence/ui-design-system.md` | 无人点名（只有主动搜索才会打开） | 26347 | 7644 | 188 | 6 | 19 |
| `docs/evidence/sync-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 25412 | 7256 | 260 | 12 | 28 |
| `docs/evidence/sync-v2-sources-review.md` | 无人点名（只有主动搜索才会打开） | 24187 | 6975 | 238 | 6 | 46 |
| `docs/evidence/home-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 22364 | 6466 | 239 | 10 | 5 |
| `docs/evidence/about-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 21397 | 5951 | 336 | 8 | 6 |
| `docs/archive/2026-12-03-plugin-data-declaration-v1.md` | 无人点名（只有主动搜索才会打开） | 20600 | 6094 | 231 | 7 | 28 |
| `docs/evidence/activity-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 20018 | 5650 | 282 | 8 | 9 |
| `docs/contracts/sync-v2-error-map.md` | 无人点名（只有主动搜索才会打开） | 19965 | 5732 | 270 | 14 | 11 |
| `docs/archive/2026-10-info-hint-migration.md` | 无人点名（只有主动搜索才会打开） | 19555 | 5559 | 184 | 6 | 4 |
| `docs/ui/content-picker.md` | 无人点名（只有主动搜索才会打开） | 18932 | 5605 | 164 | 1 | 2 |
| `docs/audits/agent-context-audit-2026-12-12.md` | 无人点名（只有主动搜索才会打开） | 18621 | 5375 | 206 | 9 | 10 |
| `docs/contracts/headless-consumption.md` | 无人点名（只有主动搜索才会打开） | 18024 | 5137 | 314 | 8 | 15 |
| `docs/evidence/history-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 17684 | 5000 | 261 | 8 | 11 |
| `docs/archive/2026-10-18-claude-code-migration-v1-1.md` | 无人点名（只有主动搜索才会打开） | 16737 | 4855 | 151 | 10 | 13 |
| `docs/contracts/market-index-v1.md` | 无人点名（只有主动搜索才会打开） | 16691 | 4857 | 252 | 10 | 26 |
| `docs/contracts/disk-delete-api-v1.md` | 无人点名（只有主动搜索才会打开） | 14551 | 4257 | 159 | 5 | 36 |
| `docs/evidence/dsh-go-native-plugin.md` | 无人点名（只有主动搜索才会打开） | 14520 | 4189 | 132 | 6 | 26 |
| `docs/architecture/cli-rescue-console.md` | 无人点名（只有主动搜索才会打开） | 13818 | 4008 | 162 | 9 | 19 |
| `docs/archive/2026-08-19-market-publish-design.md` | 无人点名（只有主动搜索才会打开） | 13791 | 4045 | 207 | 6 | 25 |
| `docs/evidence/sessions-repair-diagnostics.md` | 无人点名（只有主动搜索才会打开） | 13591 | 3945 | 41 | 9 | 9 |
| `docs/evidence/three-pages-cross-flow.md` | 无人点名（只有主动搜索才会打开） | 12474 | 3588 | 167 | 9 | 0 |
| `docs/archive/2026-08-21-market-star-filter-sort-design.md` | 无人点名（只有主动搜索才会打开） | 12381 | 3546 | 211 | 6 | 38 |
| `docs/sync-v2/SYNC-V2-EXECUTION-BASELINE.md` | 无人点名（只有主动搜索才会打开） | 12317 | 3540 | 109 | 7 | 22 |
| `docs/evidence/plugin-data-migration.md` | 无人点名（只有主动搜索才会打开） | 12159 | 3562 | 117 | 6 | 10 |
| `docs/archive/2026-08-19-about-tab-design.md` | 无人点名（只有主动搜索才会打开） | 11615 | 3265 | 194 | 9 | 41 |
| `docs/ui/sync-and-merge.md` | 无人点名（只有主动搜索才会打开） | 10912 | 3228 | 103 | 2 | 11 |
| `docs/evidence/plugin-data-sync.md` | 无人点名（只有主动搜索才会打开） | 8455 | 2407 | 119 | 9 | 9 |
| `docs/contracts/plugin-data-reserved-root.md` | 无人点名（只有主动搜索才会打开） | 8136 | 2420 | 80 | 7 | 21 |
| `docs/evidence/sync-workdir-diagnostics.md` | 无人点名（只有主动搜索才会打开） | 7887 | 2229 | 96 | 7 | 3 |
| `docs/contracts/custom-data.md` | 无人点名（只有主动搜索才会打开） | 7782 | 2287 | 49 | 5 | 29 |
| `docs/evidence/packaging-and-bundle.md` | 无人点名（只有主动搜索才会打开） | 7776 | 2231 | 41 | 6 | 15 |
| `docs/evidence/foreign-import.md` | 无人点名（只有主动搜索才会打开） | 7446 | 2113 | 83 | 7 | 10 |
| `docs/archive/2026-11-01-visual-pass.md` | 无人点名（只有主动搜索才会打开） | 7078 | 2075 | 78 | 5 | 10 |
| `docs/contributing/doc-quality.md` | 无人点名（只有主动搜索才会打开） | 6671 | 1966 | 93 | 5 | 12 |
| `docs/overview.md` | 无人点名（只有主动搜索才会打开） | 6410 | 1786 | 56 | 5 | 10 |
| `docs/archive/README.md` | 无人点名（只有主动搜索才会打开） | 5012 | 1443 | 79 | 4 | 0 |
| `docs/archive/2026-10-28-native-directory-picker.md` | 无人点名（只有主动搜索才会打开） | 4810 | 1390 | 47 | 5 | 15 |
| `docs/contracts/plugin-data-declaration.en.md` | 无人点名（只有主动搜索才会打开） | 4278 | 1067 | 37 | 2 | 0 |
| `docs/contracts/plugin-data-declaration.md` | 无人点名（只有主动搜索才会打开） | 4224 | 1208 | 37 | 2 | 0 |
| `docs/audits/ablation-preregistration.md` | 无人点名（只有主动搜索才会打开） | 4128 | 1234 | 56 | 7 | 6 |
| `docs/architecture/README.md` | 无人点名（只有主动搜索才会打开） | 3464 | 1011 | 35 | 2 | 6 |
| `docs/contracts/README.md` | 无人点名（只有主动搜索才会打开） | 3084 | 881 | 34 | 2 | 5 |
| `docs/out-of-scope/README.md` | 无人点名（只有主动搜索才会打开） | 1636 | 491 | 49 | 7 | 2 |
| `docs/ui/README.md` | 无人点名（只有主动搜索才会打开） | 1546 | 453 | 13 | 0 | 0 |
| `docs/agents/README.md` | 无人点名（只有主动搜索才会打开） | 1448 | 417 | 20 | 2 | 2 |
| `docs/contributing/README.md` | 无人点名（只有主动搜索才会打开） | 1446 | 417 | 19 | 2 | 2 |
| `docs/known-issues/README.md` | 无人点名（只有主动搜索才会打开） | 1112 | 334 | 21 | 2 | 5 |
