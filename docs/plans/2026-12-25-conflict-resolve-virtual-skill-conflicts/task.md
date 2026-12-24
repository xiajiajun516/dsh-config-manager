# 任务清单 — 裁决页面虚拟技能冲突卡死

- [x] T1 根因定位：核对 v0.17.0 不含 #220、sync v2 skills 扫描含服务侧虚拟技能、resolver 的 LocalObjectIndex 只读物理文件 → 旧 open 记录永久 plan-changed。
- [x] T2 修复：`SkillsAdapter.listIgnoredVirtualPaths`、`listIgnoredVirtualSkillPaths` 注入、resolver `list/resolve/resolveMany` 清理旧虚拟技能 open 记录；补状态机回归测试。
- [x] T3 验证与收尾：相关测试、typecheck、check:all、build；更新 CHANGELOG/walkthrough；提交。
