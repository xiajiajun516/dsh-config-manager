# 裁决页面部分技能文件无法裁决（v0.17.0）

**Goal:** 找出并修复同步 2.0 未裁决冲突工作台里「部分技能文件反复提示状态已变化、无法裁决」的问题；让旧版本留下的服务侧虚拟技能冲突记录不再卡死工作台。

**依据：** 用户截图（v0.17.0）：6 项待处理，3 个 `skills/<name>/SKILL.md` 被选中后批量裁决结果 `已提交 0 项，3 项未处理`，失败原因为 `状态已变化，需要重新确认`。v0.17.0 尚不包含 main 上 Unreleased 的 issue #220（v2 技能物理收窄）。

## 根因

1. v0.17.0 的 sync v2 `skills` 扫描仍把「仅由技能服务提供、不在 `$DSH_HOME/skills`」的虚拟技能当成本机对象，冲突记录里的 `local.hash` 记录的是虚拟技能文本 hash。
2. 冲突状态机的 `resolve` 在写门前用 `LocalObjectIndex.query(path)` 复核本机事实；该索引只读磁盘物理文件，虚拟技能得到 `not-found`（hash 为 null），与记录的非空 `local.hash` 不相等，于是抛 `conflict-plan-changed`（UI 显示「状态已变化，需要重新确认」）。
3. 旧记录不会被刷新或清除：UI 每次都重新 `list` 出同一条 open 记录、重新带上旧 `planId`，点击只会再次失败，形成死循环。main 上 #220 已让新扫描忽略虚拟技能，但只在新一轮同步物化旧远端技能时清 open 记录；工作台本身的 `list/resolve` 仍可用旧记录卡住。

## 修复

- `SkillsAdapter.listIgnoredVirtualPaths(ctx)`：只读列举当前技能服务中不在磁盘的旧虚拟技能对象路径（供清理用）。
- `SyncV2AssembleOptions.listIgnoredVirtualSkillPaths` + `createSyncV2ConflictResolver` 依赖：由 `src/index.ts` 注入当前忽略集合。
- 冲突状态机 `list()`：清理 `state:'open'` 且路径在忽略集合中的旧虚拟技能记录（不再显示）；`resolve()` / `resolveMany()` 遇到旧页面传入的这类记录时同样清除并返回 `not-found`，避免永久 `plan-changed`。
- 技能服务读不出/回调抛错时返回空集合，绝不误清任何记录。
- 不改变真实物理技能冲突、非 skills 冲突、`resolved-pending` 记录与三方合并语义。

## 验证

- 新增状态机回归：旧虚拟技能 open 记录 `list` 自动清理、旧页面 `resolve` 清除并返 not-found、真实冲突保留、服务不可用时不误清。
- 相关测试 + `npm run typecheck` + `npm run check:all`；构建。
- 说明：v0.17.0 不包含 #220；该修复随下一个版本发布后才对 v0.17.0 用户生效。

## 文档面

- 文档面：`CHANGELOG.md`、`docs/plans/2026-12-25-conflict-resolve-virtual-skill-conflicts/walkthrough.md`；计划三件套在本目录。
