---
name: pr-submit
description: 在 dsh-config-manager 里用户明确要求提交、创建或更新 PR 时使用。
---

# 提交 PR（pr-submit）

规则与正文写法见 `docs/contributing/pr-workflow.md`，正文骨架以 `.github/PULL_REQUEST_TEMPLATE.md` 为准；本 skill 只给操作步骤。用户明确要求提 PR 即授权 push 当前分支并创建或更新 PR；不包含 merge。

## 何时使用

- 用户说「提 PR」「提交 PR」「开个 PR」「更新 PR 描述」。
- 当前分支已完成实现与验证，需要推送到远端并创建 PR。
- 不用于：审查别人 PR、发版或发布。

## 步骤

1. **确认目标与授权**：运行 `gh repo view --json nameWithOwner,defaultBranchRef`，确认仓库是 `xiajiajun516/dsh-config-manager`、base 是默认分支；不符就停下确认。确认用户这句话授权 push 与创建或更新 PR（不授权 merge）。
2. **检查分支与工作区**：`git branch --show-current` 不得等于 base；在 base 上停下问用户分支名（命名规则见 `docs/contributing/pr-workflow.md` §2），不自动新建。`git status --porcelain` 应为空；有未提交改动时只暂存并提交属于本次 PR 的文件（`git add <路径>` → `git commit -m "type(scope): 摘要"`），无关改动不暂存、不 `git add -A`，并在汇报里说明。`git fetch origin <base>` 后运行 `git log --oneline origin/<base>..HEAD` 与 `git diff --stat origin/<base>...HEAD`，确认有提交且范围就是本次 PR；无提交则停下。
3. **核对门禁**：有本任务计划时确认 `walkthrough.md` 状态 `done`、AC 无 FAIL（NOT VERIFIED 有原因）；确认本轮 `npm run check:all` exit 0（本轮已跑且之后无改动可复用输出，否则跑一次）；用户可见改动已写进 `CHANGELOG.md`；issue 修复用 `Refs #N`。未达标就停下报告；只有用户明确要草稿时才加 `--draft` 并写清未验证项。
4. **写 PR 正文**：把 `.github/PULL_REQUEST_TEMPLATE.md` 复制到 `.tmp/pr-body.md`（已被 git 忽略），按 `docs/contributing/pr-workflow.md` §3 填 Summary / Evidence / Spec / Plan / Merge Danger。Evidence 用本轮真实 Before / After（命令、退出码、失败数或截图）；不留下占位符。PR 标题用 `type(scope): 摘要` 或 `type: 摘要`。
5. **检测已有 PR**：`gh pr list --head <branch> --state open --json number,url --jq '.[0]'`；已有则走第 7 步更新，不重复创建。
6. **推送**：`git push -u origin <branch>`；禁止 `--force` 或 `--force-with-lease`，推送失败停下报告。
7. **创建或更新**：新建运行 `gh pr create --base <base> --head <branch> --title "<标题>" --body-file .tmp/pr-body.md`（用户明确要草稿才加 `--draft`）；已有 PR 运行 `gh pr edit <n> --title "<标题>" --body-file .tmp/pr-body.md`。多行正文只用 `--body-file`。
8. **回读校验**：`gh pr view <n> --json number,url,title,body,baseRefName,headRefName,isDraft,state` 核对四段正文与标题；`gh pr diff <n> --name-only` 核对文件范围；`gh pr checks <n>` 查看 checks（**macOS 不是 required gate，不等待**；只等 ubuntu / windows 等必需 checks；需要等就用 `--watch`，预计超过 1 分钟按 `AGENTS.md` 放后台）。结果如实记 FAIL / pending，不写成 PASS。
9. **汇报**：PR URL、base ← head、标题、正文四段是否齐全、checks 状态、未验证项；不 merge、不关闭 issue、不 force push。

## 输出格式

- PR：`<url>`（新建或更新 #N），`<head>` → `<base>`，标题
- 正文：Summary / Evidence / Spec / Plan / Merge Danger 四段齐全；Summary 视图类型
- 验证：本轮 `npm run check:all` 的结果（exit code）；checks 状态（PASS / FAIL / pending）
- 未验证 / 遗留：无或逐条列出
