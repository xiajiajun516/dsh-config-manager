# Walkthrough — 裁决页面虚拟技能冲突卡死

> 状态：done

## 1 根因

用户插件版本 v0.17.0 **尚未包含** main 上 Unreleased 的 issue #220（sync v2 skills 物理收窄）。v0.17.0 的 v2 扫描仍会把仅存在于技能服务、不在 `$DSH_HOME/skills` 的虚拟技能当作本机对象，冲突记录中的 `local.hash` 是虚拟技能文本 hash；但 resolve 写门内用 `LocalObjectIndex.query()` 复核时只读物理文件，得到 `not-found`（null），与记录 hash 不等，于是恒抛 `conflict-plan-changed`（UI：状态已变化，需要重新确认）。

旧记录不会被刷新：工作台每次都列出同一条 open 记录和旧 planId，点击裁决只会再次失败；main 上 #220 也只在下一轮同步把旧远端虚拟技能物化为实体文件时清 open 记录，工作台的 `list/resolve` 仍会卡住旧记录。

## 2 修复

- `src/adapters/skills.ts`：新增 `listIgnoredVirtualPaths(ctx)`，只做列举（不读内容），返回当前仅由技能服务提供、不在磁盘的旧虚拟技能对象路径。
- `src/sync/v2/state/conflict-resolution.ts`：
  - 新增 `listIgnoredVirtualSkillPaths` 依赖；
  - `list()` 清理 `open` 且在忽略集合中的旧虚拟技能冲突记录，不再显示；
  - `resolve()` / `resolveMany()` 遇到旧页面传入的这类记录时同样清除并返回 `not-found`（不再恒卡 `plan-changed`）；
  - 技能服务读不出/回调抛错时返回空集合，不误清任何记录。
- `src/sync/v2/engine/assemble.ts` + `src/index.ts`：把当前忽略虚拟技能路径提供者注入冲突 resolver。
- 新增状态机回归测试：旧虚拟技能 open 记录自动清理、旧页面 resolve 返回 not-found 并清除、真实技能冲突保留、服务不可用时不误清。

## 3 验证

- `npm run typecheck`：PASS。
- `node --test src/sync/v2/state/conflict-resolution.test.ts src/sync/v2/state/conflict-resolution-batch.test.ts src/sync/v2/engine/issue-220-skills-virtual.test.ts src/adapters/skills.test.ts`：28/28 PASS。
- `npm run check:all`：PASS（0 违规）。
- `npm run build`：PASS。
- 全量 `npm test`：tests 9622 / pass 9617 / fail 1 / skipped 4；唯一失败是已知 Windows EBUSY 清理抖动 `src/sync/v2/providers/git-committed-tree.test.ts` S-08（临时目录 `sync/v2/work` rmdir EBUSY），单独复跑该文件 13/13 PASS。

## 4 未验证 / 注意

- 未在另一台 v0.17.0 实机上升级验证；该修复与 Unreleased 的 #220 一起随下一个版本生效后，打开裁决页应自动清理这 3 条虚拟技能旧冲突，再同步一轮把远端技能物化为 `$DSH_HOME/skills` 实体文件。
- 前提是截图中的 3 个 `SKILL.md` 是服务侧虚拟技能（不在 `$DSH_HOME/skills` 磁盘上）；若目标机磁盘上确实存在这些文件，则失败原因是本地文件在冲突检测后被改动，需要刷新一轮同步更新冲突记录，本修复不会把真实变化当成旧虚拟技能清理。
