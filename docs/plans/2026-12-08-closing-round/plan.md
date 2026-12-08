# 收尾第一轮（2026-12-08）：5 条用户可感知缺陷

> 队长：收尾队长。成员：导出修复 / 档案删除修复 / 写盘互斥修复。
> 依据：`docs/evidence/{history,environment}-ui-wiring.md` 的 A 类与 §8 台账。

## Goal

修完 5 条用户能直接撞上的缺陷。每条必须带「基线红证 + 修复后绿 + 回滚命令」三件。

## 范围（按用户可感知严重度排序）

| 序 | 条目 | 用户可见后果 | 批 |
|---|---|---|---|
| 1 | history-A1 | 点「导出 JSON」→ 弹「已导出」→ 磁盘上零文件。全仓唯一「有反馈但结果是假的」 | 1 |
| 2 | history-A6 | 导出参数只带 kind/result，不带 recent/query：屏幕 50 条，导出全集 | 1 |
| 3 | env-P07 | 当前档案永远删不掉：删除被路由前置拒，而停止按钮按 `!record.current` 不渲染 | 2 |
| 4 | history-A2 | 历史面板零参数读全量，2360 条首屏 9.7 s（首页同端点传 `limit:100`） | 1 |
| 5 | env-I11 | 写盘互斥只同 key 生效：锁回收在写时 SAFE MODE 解除仍可点，可并发两写 | 3 |

附带（同批顺带，不单独排期）：history-A3（`total/scanned/limit` 零渲染，与 A2 同源）。

## 非目标（本轮明确不做）

- 三页 A 类剩余 19 条、环境页剩余 38 条 —— 内部质量，用户不撞
- 首页 A1 五个附注文案键 —— 文档明写「改之前需要一次裁决」，等用户拍
- 首页 C 4 处 `DESIGN.md` 漂移 —— 改的是设计权威文档
- 产物库 A3 `unreadable` 死枚举 —— 补徽章还是删枚举未定
- `check:all` 的 43 条 markdownlint —— 队长自己做，不占成员

## 风险

1. 工作区 57 条他人在飞改动。**任何批不得碰非本批文件**；发现同文件被占 → 停手报队长，不「顺便清理」。
2. `src/client/ConfigManagerSection.tsx` 仍在飞（`M`，`29685ad9` 提交后又被改）。三批全部禁碰。
3. `docs/evidence/README.md` 有 UI 一致性审计线在写（19:27 加索引行）。不碰。
4. `CHANGELOG.md` 三批共用 → **成员不写 CHANGELOG**，在报告里给建议条目文本，队长统一落。

## 回滚

- 每批一个独立 commit；回滚 = `git revert <sha>`
- 本轮总快照：`refs/agent-checkpoints/20261208-195742-E1-data-dirs-lint`
  （恢复：`node ~/.dsh/scripts/git-checkpoint.mjs restore <ref> --apply`）
- 禁 `git reset --hard` / `git checkout -- <文件>` / `git clean`

## 交付格式（每批必须三段）

1. **Changed**：文件 + 行数 + commit sha + 回滚命令
2. **Validation**：命令 + **真实退出码**（没跑过的不许写通过）
3. **PASS / FAIL / NOT VERIFIED**：逐条判定；NOT VERIFIED 写清为何验不了、已验什么
