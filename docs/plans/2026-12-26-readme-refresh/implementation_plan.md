# README 全面刷新与截图重采（implementation plan）

**Goal:** 按 `good-readme` 规范同步更新 `README.md` 与 `README.zh-CN.md`，精简重复段落并修正过时描述、补充最新贡献者（`chenglu4343`），并在新建的独立 DSH home 与 profile 中重采 8 张中英文界面截图及更新 Star History。

**依据：** 用户确认的 3 项口径（双语同步、新建 DSH home/profile 截图、按 `good-readme` 精简篇幅）；适用 [AGENTS.md](../../../AGENTS.md)、[doc-maintenance.md](../../contributing/doc-maintenance.md) 与 [assets/README.md](../../../assets/README.md)。

## 0 已核实事实

- `package.json` 版本为 `0.18.0`，`engines.dsh` 为 `>=0.1.0-rc.6 <0.5.0-0`。
- `README.md`（796 行）与 `README.zh-CN.md`（785 行）中 `Maintenance & Diagnostics / Reclaim space` 描述已过时（0.18.0 已改为 `Environment › Space / Usage & deletion`）；Sync 2.0 命名空间统一、Conflict workbench 等新特性未完整反映；`Use Cases`、`Highlights`、`Features` 间存在重复。
- GitHub `gh pr list --state merged` 显示外部贡献者 `chenglu4343`（PR #243, #244）未列入 `Contributors`。
- `assets/screenshot-*-{en,zh}.png`（8 张）为 `2026-10-13`（`Plugin 0.1.72 · DSH 0.2.0-rc.2`）旧截图。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 临时 DSH home 建于 `.tmp/readme-dsh-home` 并在截图后清理 | 避免污染用户真实 `~/.dsh` 与仓库追踪文件 |
| 2 | 保留 `assets/screenshot-<槽位>-<语言>.png` 命名 | 与 `assets/screenshots.json` 及 `awesome-dsh-plugin` 约定一致 |
| 3 | 精简 `README.md` / `README.zh-CN.md` 重复段落但保留产品级核心章节与 CLI/安全/FAQ 细节 | 兼顾 `good-readme` 可读性与用户实用参考 |

## 2 改动面

- `README.md`、`README.zh-CN.md`：更新描述、精简重复段落、补齐 `chenglu4343` 贡献记录
- `assets/screenshot-{overview,backups,sync,profiles}-{en,zh}.png`：替换为基于当前构建的新截图
- `assets/star-history-dark.svg`、`assets/star-history-light.svg`：运行 `npm run readme:stars` 更新
- 文档面：同步更新 `README.md` 与 `README.zh-CN.md`（不新增其它活文档）

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 8 张中英文截图来自新建独立 DSH home/profile 且展示当前 `0.18.0` UI |
| AC2 | `README.md` 与 `README.zh-CN.md` 修正了 Space / Sync 2.0 等过时描述、补充了 `chenglu4343` 并精简了重复段落 |
| AC3 | `npm run readme:stars` 更新完成，且 `npm run check:all` 0 违规通过 |

## 4 边界 / 风险

- 本地 `dsh` CLI 为 `0.2.1-rc.3`，截图页脚将真实反映当前运行宿主版本；需确保不改动用户真实 `~/.dsh`。

## 5 非目标

- 不修改任何业务源码、测试或 `docs/contracts/`；不改变 `assets/screenshots.json` 中的文件名映射。
