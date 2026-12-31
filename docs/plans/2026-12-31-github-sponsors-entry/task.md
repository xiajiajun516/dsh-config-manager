# 任务清单 — GitHub Sponsors 入口放置（第二阶段）

- [x] T1 配置入口：`.github/FUNDING.yml` 增加 `github: [xiajiajun516]`（保留微信计划的 `custom`）；`package.json` 增加 `funding: { "type": "github", "url": "https://github.com/sponsors/xiajiajun516" }`；验证 YAML / JSON 解析与 `npm pkg get funding`。
  - 接口：Consumes 微信计划 T2 的 `FUNDING.yml`（custom）与 `package.json`；Produces `github` 赞助字段与 npm `funding`
  - 阻塞：微信计划 T2
  - 步骤：基线检查 → 修改 → 复验（YAML 解析、`npm pkg get funding`、`check:shape`）
- [x] T2 README 与 CHANGELOG：两份 README 支持段在微信码之前加 GitHub Sponsors 链接；CHANGELOG `[Unreleased]` 条目合并为两个渠道一条；验证 markdownlint 与 `check:docs`。
  - 接口：Consumes 微信计划 T2 的支持段；Produces 含 GitHub Sponsors 的支持段与合并后的 CHANGELOG 条目
  - 阻塞：微信计划 T2
  - 步骤：基线检查 → 修改 → 复验
- [x] T3 关于页按钮：`about-view.ts` 新增 `ABOUT_SUPPORT.githubSponsorsUrl`（由 `ABOUT_META.author` 派生）与单测；`AboutPanel.tsx` 支持卡内加 `Button href` 按钮；`about.ts` 追加 `about.support.githubSponsors`（zh / en）；`about-panel-wiring.test.ts` 追加断言；验证 typecheck / build / bundle-selfcontained / about 测试。
  - 接口：Consumes 微信计划 T3 的支持卡与 `about-view.ts`；Produces `ABOUT_SUPPORT` 与 GitHub Sponsors 按钮
  - 阻塞：微信计划 T3
  - 步骤：写失败测试（单测 + 接线断言）→ 跑失败 → 最小实现 → 跑通过 → typecheck / build / bundle-selfcontained
- [x] T4 验收与收尾（与微信计划 T4 同一轮）：真实渲染关于页中英文截图（断言 GitHub Sponsors 按钮 href / target / 文案），跑 `npm run check:all`，回填本计划 `walkthrough.md` 的 AC 判定，并注明推送后需用户确认仓库 Sponsor 按钮。
  - 接口：Consumes T1、T2、T3；Produces `walkthrough.md` 验收结论与截图证据
  - 阻塞：T1, T2, T3
  - 步骤：基线检查 → 渲染截图 → 全量门禁 → 回填 walkthrough
