# 面向智能体的文本盘点（生成物）

> 由 `node scripts/audit-agent-context.mjs` 生成，勿手改。token 为估算（CJK 1/字，其余 4 字符/token）。

## 汇总

| 类别 | 文件数 | 字节 | 估算 token |
|---|---:|---:|---:|
| 无条件注入（每会话必付） | 1 | 2419 | 684 |
| 技能（按需加载） | 8 | 37253 | 10933 |
| 根目录长文（按需打开） | 2 | 68002 | 19189 |
| 根指令里提到过（按需打开） | 1 | 8674 | 2469 |
| 无人点名（只有主动搜索才会打开） | 73 | 1861210 | 536379 |
| **合计** | 85 | — | 569654 |

根指令 `AGENTS.md`：2419 B ≈ 684 token（占无条件上下文 100%）。

## 逐文件

| 文件 | 类别 | 字节 | 估算 token | 行 | ## 节 | 列表项 |
|---|---|---:|---:|---:|---:|---:|
| `AGENTS.md` | 无条件注入（每会话必付） | 2419 | 684 | 29 | 3 | 18 |
| `.dsh/skills/issue-intake-response/SKILL.md` | 技能（按需加载） | 10383 | 3035 | 183 | 7 | 4 |
| `.dsh/skills/changelog-writing/SKILL.md` | 技能（按需加载） | 5800 | 1692 | 99 | 5 | 19 |
| `.dsh/skills/plan-writing/SKILL.md` | 技能（按需加载） | 4502 | 1351 | 33 | 3 | 5 |
| `.dsh/skills/pr-review/SKILL.md` | 技能（按需加载） | 4000 | 1206 | 80 | 10 | 19 |
| `.dsh/skills/pr-submit/SKILL.md` | 技能（按需加载） | 3805 | 1087 | 34 | 3 | 7 |
| `.dsh/skills/technical-documentation/SKILL.md` | 技能（按需加载） | 3649 | 1067 | 47 | 7 | 0 |
| `.dsh/skills/repo-self-update/SKILL.md` | 技能（按需加载） | 2649 | 784 | 36 | 4 | 8 |
| `.dsh/skills/team-review/SKILL.md` | 技能（按需加载） | 2465 | 711 | 33 | 3 | 6 |
| `DEVELOPERS.md` | 根目录长文（按需打开） | 53763 | 15275 | 425 | 12 | 77 |
| `DESIGN.md` | 根目录长文（按需打开） | 14239 | 3914 | 234 | 8 | 19 |
| `docs/index.md` | 根指令里提到过（按需打开） | 8674 | 2469 | 103 | 6 | 0 |
| `docs/contracts/bundle-format-v1.md` | 无人点名（只有主动搜索才会打开） | 178550 | 50944 | 1422 | 13 | 34 |
| `docs/evidence/recovery-console.md` | 无人点名（只有主动搜索才会打开） | 163550 | 47587 | 1055 | 42 | 190 |
| `docs/evidence/sync-channel.md` | 无人点名（只有主动搜索才会打开） | 163397 | 47154 | 1180 | 46 | 207 |
| `docs/known-issues/known-gaps.md` | 无人点名（只有主动搜索才会打开） | 84908 | 24877 | 433 | 6 | 5 |
| `docs/audits/architecture-invariants-audit.md` | 无人点名（只有主动搜索才会打开） | 81460 | 22961 | 635 | 12 | 31 |
| `docs/evidence/sessions-import-export.md` | 无人点名（只有主动搜索才会打开） | 73311 | 21185 | 333 | 30 | 104 |
| `docs/contracts/sync-channel-v1.md` | 无人点名（只有主动搜索才会打开） | 71457 | 21031 | 690 | 9 | 58 |
| `docs/evidence/sync-v2-audit-engine.md` | 无人点名（只有主动搜索才会打开） | 68657 | 19358 | 525 | 11 | 76 |
| `docs/evidence/sync-v2-audit-ui.md` | 无人点名（只有主动搜索才会打开） | 59569 | 16765 | 481 | 12 | 37 |
| `docs/known-issues/known-limits.md` | 无人点名（只有主动搜索才会打开） | 56385 | 16653 | 357 | 41 | 121 |
| `docs/ui/primitives-and-shell.md` | 无人点名（只有主动搜索才会打开） | 52429 | 15379 | 482 | 4 | 38 |
| `docs/contracts/compat-matrix.md` | 无人点名（只有主动搜索才会打开） | 47849 | 13523 | 434 | 9 | 18 |
| `docs/architecture/sync.md` | 无人点名（只有主动搜索才会打开） | 45793 | 13080 | 264 | 20 | 105 |
| `docs/ui/pages-and-wizards.md` | 无人点名（只有主动搜索才会打开） | 39882 | 11768 | 334 | 1 | 17 |
| `docs/evidence/profiles-and-instances.md` | 无人点名（只有主动搜索才会打开） | 38886 | 11098 | 134 | 16 | 72 |
| `docs/audits/2026-12-15-plugin-data-dirs-review.md` | 无人点名（只有主动搜索才会打开） | 36085 | 10166 | 128 | 6 | 25 |
| `docs/contracts/sync-v2-api-v1.md` | 无人点名（只有主动搜索才会打开） | 30155 | 8590 | 149 | 9 | 47 |
| `docs/known-issues/tech-debt.md` | 无人点名（只有主动搜索才会打开） | 29047 | 8354 | 76 | 4 | 3 |
| `docs/ui/rollback-and-chat.md` | 无人点名（只有主动搜索才会打开） | 26739 | 7764 | 156 | 3 | 16 |
| `docs/architecture/recovery.md` | 无人点名（只有主动搜索才会打开） | 22843 | 6500 | 195 | 8 | 33 |
| `docs/evidence/activity-ui-wiring.md` | 无人点名（只有主动搜索才会打开） | 20139 | 5689 | 284 | 8 | 9 |
| `docs/contracts/sync-v2-error-map.md` | 无人点名（只有主动搜索才会打开） | 20089 | 5769 | 272 | 14 | 11 |
| `docs/ui/content-picker.md` | 无人点名（只有主动搜索才会打开） | 19054 | 5641 | 166 | 1 | 2 |
| `docs/architecture/core.md` | 无人点名（只有主动搜索才会打开） | 19040 | 5452 | 177 | 8 | 15 |
| `docs/architecture/backup-restore.md` | 无人点名（只有主动搜索才会打开） | 19033 | 5371 | 177 | 6 | 12 |
| `docs/audits/agent-context-audit-2026-12-12.md` | 无人点名（只有主动搜索才会打开） | 18621 | 5375 | 206 | 9 | 10 |
| `docs/contracts/headless-consumption.md` | 无人点名（只有主动搜索才会打开） | 18269 | 5206 | 316 | 8 | 15 |
| `docs/contributing/doc-maintenance.md` | 无人点名（只有主动搜索才会打开） | 17704 | 5247 | 216 | 8 | 27 |
| `docs/ui/ia-and-copy.md` | 无人点名（只有主动搜索才会打开） | 17196 | 5011 | 163 | 4 | 50 |
| `docs/evidence/security-and-credentials.md` | 无人点名（只有主动搜索才会打开） | 17175 | 4958 | 82 | 13 | 19 |
| `docs/contracts/market-index-v1.md` | 无人点名（只有主动搜索才会打开） | 16816 | 4895 | 254 | 10 | 26 |
| `docs/contributing/versioning.md` | 无人点名（只有主动搜索才会打开） | 15681 | 4521 | 159 | 12 | 35 |
| `docs/contracts/disk-delete-api-v1.md` | 无人点名（只有主动搜索才会打开） | 14675 | 4294 | 161 | 5 | 36 |
| `docs/evidence/dsh-go-native-plugin.md` | 无人点名（只有主动搜索才会打开） | 14641 | 4227 | 134 | 6 | 26 |
| `docs/architecture/client-ui.md` | 无人点名（只有主动搜索才会打开） | 14045 | 3922 | 164 | 9 | 60 |
| `docs/architecture/cli-rescue-console.md` | 无人点名（只有主动搜索才会打开） | 13925 | 4041 | 164 | 9 | 19 |
| `docs/evidence/sessions-repair-diagnostics.md` | 无人点名（只有主动搜索才会打开） | 13712 | 3983 | 43 | 9 | 9 |
| `docs/evidence/three-pages-cross-flow.md` | 无人点名（只有主动搜索才会打开） | 12595 | 3627 | 169 | 9 | 0 |
| `docs/evidence/git-and-release.md` | 无人点名（只有主动搜索才会打开） | 12032 | 3416 | 66 | 9 | 22 |
| `docs/ui/sync-and-merge.md` | 无人点名（只有主动搜索才会打开） | 11064 | 3276 | 104 | 2 | 11 |
| `docs/architecture/agent-tools.md` | 无人点名（只有主动搜索才会打开） | 9994 | 2925 | 73 | 6 | 7 |
| `docs/architecture/foreign-import.md` | 无人点名（只有主动搜索才会打开） | 8720 | 2509 | 118 | 10 | 7 |
| `docs/contracts/plugin-data-reserved-root.md` | 无人点名（只有主动搜索才会打开） | 8261 | 2458 | 82 | 7 | 21 |
| `docs/contracts/custom-data.md` | 无人点名（只有主动搜索才会打开） | 7906 | 2324 | 51 | 5 | 29 |
| `docs/contributing/pr-workflow.md` | 无人点名（只有主动搜索才会打开） | 7784 | 2282 | 95 | 7 | 45 |
| `docs/architecture/architecture-guardrails.md` | 无人点名（只有主动搜索才会打开） | 7735 | 2237 | 100 | 8 | 2 |
| `docs/evidence/pr-flow.md` | 无人点名（只有主动搜索才会打开） | 7617 | 2170 | 77 | 5 | 14 |
| `docs/evidence/foreign-import.md` | 无人点名（只有主动搜索才会打开） | 7566 | 2151 | 85 | 7 | 10 |
| `docs/architecture/sync-rules.md` | 无人点名（只有主动搜索才会打开） | 7320 | 2154 | 37 | 2 | 20 |
| `docs/architecture/sessions-import-export-rules.md` | 无人点名（只有主动搜索才会打开） | 7229 | 2160 | 32 | 1 | 22 |
| `docs/agents/workflow.md` | 无人点名（只有主动搜索才会打开） | 7166 | 2118 | 84 | 8 | 20 |
| `docs/contributing/doc-quality.md` | 无人点名（只有主动搜索才会打开） | 6786 | 2001 | 95 | 5 | 12 |
| `docs/overview.md` | 无人点名（只有主动搜索才会打开） | 6402 | 1785 | 56 | 5 | 10 |
| `docs/agents/issue-tracker.md` | 无人点名（只有主动搜索才会打开） | 6385 | 1811 | 97 | 16 | 25 |
| `docs/contracts/plugin-data-declaration.en.md` | 无人点名（只有主动搜索才会打开） | 4904 | 1229 | 41 | 2 | 0 |
| `docs/architecture/profiles-and-packaging-rules.md` | 无人点名（只有主动搜索才会打开） | 4859 | 1391 | 36 | 3 | 20 |
| `docs/contracts/plugin-data-declaration.md` | 无人点名（只有主动搜索才会打开） | 4832 | 1381 | 41 | 2 | 0 |
| `docs/agents/triage-labels.md` | 无人点名（只有主动搜索才会打开） | 4545 | 1316 | 80 | 8 | 11 |
| `docs/audits/ablation-preregistration.md` | 无人点名（只有主动搜索才会打开） | 4128 | 1234 | 56 | 7 | 6 |
| `docs/contributing/external-review.md` | 无人点名（只有主动搜索才会打开） | 4053 | 1173 | 37 | 4 | 5 |
| `docs/architecture/client-ui-rules.md` | 无人点名（只有主动搜索才会打开） | 3828 | 1107 | 34 | 3 | 18 |
| `docs/architecture/recovery-rules.md` | 无人点名（只有主动搜索才会打开） | 3822 | 1135 | 24 | 1 | 13 |
| `docs/architecture/README.md` | 无人点名（只有主动搜索才会打开） | 3626 | 1061 | 36 | 2 | 6 |
| `docs/agents/domain.md` | 无人点名（只有主动搜索才会打开） | 3183 | 891 | 53 | 4 | 3 |
| `docs/contracts/README.md` | 无人点名（只有主动搜索才会打开） | 3084 | 881 | 34 | 2 | 5 |
| `docs/evidence/README.md` | 无人点名（只有主动搜索才会打开） | 2448 | 716 | 29 | 1 | 0 |
| `docs/architecture/testing-rules.md` | 无人点名（只有主动搜索才会打开） | 2245 | 659 | 25 | 3 | 9 |
| `docs/ui/README.md` | 无人点名（只有主动搜索才会打开） | 1824 | 535 | 14 | 0 | 0 |
| `docs/out-of-scope/README.md` | 无人点名（只有主动搜索才会打开） | 1636 | 491 | 49 | 7 | 2 |
| `docs/contributing/README.md` | 无人点名（只有主动搜索才会打开） | 1634 | 474 | 20 | 2 | 2 |
| `docs/agents/README.md` | 无人点名（只有主动搜索才会打开） | 1448 | 417 | 20 | 2 | 2 |
| `docs/known-issues/README.md` | 无人点名（只有主动搜索才会打开） | 1112 | 334 | 21 | 2 | 5 |
| `docs/_template/doc.md` | 无人点名（只有主动搜索才会打开） | 670 | 211 | 21 | 4 | 4 |
