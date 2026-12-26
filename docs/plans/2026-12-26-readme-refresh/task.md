# 任务清单 — README 全面刷新与截图重采

- [x] T1 创建计划三件套并确认 `dsh` CLI 与构建产物可用
  - 步骤：基线检查 → 创建计划 → 验证 `dsh --version` 与构建产物
- [x] T2 创建独立临时 DSH home 与 profile，挂载当前插件并重采 8 张中英文截图至 `assets/`
  - 步骤：创建 `.tmp/readme-dsh-home` → 构建并挂载插件 → 启动 `dsh web` → 截取 4 页 × 2 语言 → 清理临时进程与目录
- [x] T3 按 `good-readme` 同步刷新 `README.md` 与 `README.zh-CN.md`（过时描述、去重精简、贡献者 `chenglu4343`）
  - 步骤：基线检查 → 修改 `README.md` 与 `README.zh-CN.md` → 复验链接与格式
- [x] T4 运行 `npm run readme:stars` 与 `npm run check:all` 验证全部门禁通过，更新 `walkthrough.md`
  - 步骤：运行脚本 → 核对 0 违规 → 完成验收
