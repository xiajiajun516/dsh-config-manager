# GitHub Sponsors 入口放置（第二阶段）（implementation plan）

**Goal:** 在 GitHub Sponsors 已开通的前提下，把 GitHub Sponsors 入口放到四个自然的位置——仓库原生 Sponsor 按钮、README 支持段、插件「关于」页支持卡、npm 包 `funding` 字段——并与已确认的微信赞赏码计划共享同一支持段 / 卡片。

**依据：**

- 用户 2026-12-31：GitHub Sponsors 账号已开通；微信赞赏码计划已确认（`docs/plans/2026-12-30-support-the-author/`）。
- GitHub Docs「Displaying a sponsor button in your repository」：`github: USERNAME` 或 `github: [USERNAME, ...]`；`custom` 最多 4 个完整 URL。
- 已核实：`https://github.com/sponsors/xiajiajun516` 返回 200，页面标题「Sponsor @xiajiajun516 on GitHub Sponsors」，有 Monthly / One-time 切换与 $2 / $5 / $10 / $25 / $50 档位；未登录时提示需登录才能赞助（预期）。
- 现状：`.github/FUNDING.yml` 不存在；`package.json` 无 `funding`；两份 README 无支持段；微信计划未实施（`git status` 仅新增其计划目录）。

## 0 已核实事实

- Sponsors 页在线且已有档位（见上）；仓库当前未配置任何 funding 链接（`.github/FUNDING.yml` 不存在、`package.json` 无 `funding`）。
- `.github/FUNDING.yml` 由微信计划 T2 新建（`custom: ["https://github.com/xiajiajun516/dsh-config-manager#support"]`）；本计划追加 `github: [xiajiajun516]`。
- `package.json` 为 npm 发布包（`name: dsh-config-manager`），`files` 为 `lib / src / locale / icon.svg / cordis.patch.yml / README*.md`；npm 支持 `funding` 字段（字符串 URL 或 `{ type, url }`，可数组）。
- 关于页相关链接卡与按钮原语：`src/client/about/AboutPanel.tsx:270-295`（`Button href={...}` 外链，ghost 风格）；链接常量集中在 `src/client/about/about-view.ts` 的 `ABOUT_META / ABOUT_LINKS`。
- 字典 `src/client/locales/about.ts`（zh / en）键指纹冻结，新键只能追加；接线守卫 `src/client/about/about-panel-wiring.test.ts` 读源码文本。
- README 顶部现有 6 个 shields.io badge；尾部结构见 README.md:214-252、README.zh-CN.md:214-252。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `.github/FUNDING.yml` 同时写 `github: [xiajiajun516]` 与 `custom: [README#support]` | 仓库顶部原生 Sponsor 按钮下拉同时覆盖 GitHub Sponsors（月度 / 一次性、登录与收款由 GitHub 处理）和微信赞赏码 |
| 2 | 两份 README 支持段：GitHub Sponsors 文字链接在前，微信赞赏码整卡图在后；**不加** README 顶部 Sponsor badge | 顶部已有 6 个 badge 且仓库自带原生 Sponsor 按钮；支持段一个链接足够，遵循克制表达 |
| 3 | 关于页支持卡：上方一个 `Button href`（ghost）「GitHub Sponsors」，下方微信赞赏码 220px + 文案；不新增 primary | 与微信计划同一张卡；本页唯一 primary 仍属更新卡 |
| 4 | 新增 `ABOUT_SUPPORT.githubSponsorsUrl = \`https://github.com/sponsors/${ABOUT_META.author}\``，放 `about-view.ts` 并单测 | 与现有元数据单一来源；组件不硬编码 URL |
| 5 | `package.json` 增 `funding: { "type": "github", "url": "https://github.com/sponsors/xiajiajun516" }` | npm 包页面 / 包元数据暴露赞助入口；成本一行 |
| 6 | CHANGELOG 与微信计划条目合并为一条（同一功能，同批落地） | 遵守 changelog「同一功能合并一条」 |
| 7 | 不改 Star 引导弹窗、不改 Sponsors 档位或权益设计 | 不重复露出；档位和权益在 GitHub Sponsors 后台维护 |

## 2 改动面

- `.github/FUNDING.yml`：新增 `github: [xiajiajun516]`，与 `custom` 并存。
- `README.md`、`README.zh-CN.md`：支持段在微信码之前加 GitHub Sponsors 链接 `https://github.com/sponsors/xiajiajun516`。
- `src/client/about/about-view.ts`：新增 `ABOUT_SUPPORT`（`githubSponsorsUrl` 由 `ABOUT_META.author` 派生）。
- `src/client/about/about-view.test.ts`：断言 sponsors URL 派生正确。
- `src/client/about/AboutPanel.tsx`：支持卡内加 `<Button href={ABOUT_SUPPORT.githubSponsorsUrl}>{t('about.support.githubSponsors')}</Button>`（位置在微信码之前）。
- `src/client/locales/about.ts`：zh / en 末尾追加 `about.support.githubSponsors`（按钮文案）。
- `src/client/about/about-panel-wiring.test.ts`：追加断言（按钮 href 来自 `ABOUT_SUPPORT.githubSponsorsUrl`、文案键存在）。
- `package.json`：新增 `funding`。
- `CHANGELOG.md`：与微信条目合并为一条。
- 文档面：`README.md`、`README.zh-CN.md`、`CHANGELOG.md`、`docs/plans/2026-12-31-github-sponsors-entry/implementation_plan.md`、`docs/plans/2026-12-31-github-sponsors-entry/task.md`、`docs/plans/2026-12-31-github-sponsors-entry/walkthrough.md`、`docs/plans/2026-12-30-support-the-author/implementation_plan.md`、`docs/plans/2026-12-30-support-the-author/walkthrough.md`（加注 Sponsors 计划已就位）；其余活文档无需同步。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `.github/FUNDING.yml` 可被 YAML 解析：`github` 含 `xiajiajun516`、`custom` 仍指向 `#support`；推送后在仓库页 Sponsor 按钮下拉可见 GitHub Sponsors 与自定义链接（推送后由用户确认，确认前 NOT VERIFIED） |
| AC2 | 两份 README 支持段含 `https://github.com/sponsors/xiajiajun516` 链接且位于微信二维码之前；仍无新增顶部 badge |
| AC3 | 关于页真实渲染：支持卡内出现「GitHub Sponsors」按钮（`href` 正确、新窗口打开）与微信赞赏码；中英文案到位；有真实截图 |
| AC4 | `package.json` 的 `funding` 为合法对象（`type: "github"`、`url` 正确）；`npm pkg get funding` 输出一致；`npm run check:all` 零违规 |
| AC5 | CHANGELOG `[Unreleased]` 新增条目合并覆盖两个渠道，体例合规 |
| AC6 | 本计划三件套通过 `node scripts/check-plans.mjs` / `node scripts/check-doc-paths.mjs` / markdownlint |

## 4 边界 / 风险

- GitHub 站点侧仍需登录，币种 / 税务 / 收款设置由 GitHub Sponsors 处理；本项目只负责入口，不复制档位。
- Sponsor 按钮的展示取决于默认分支上的 `FUNDING.yml`；推送后若未出现，需用户在仓库 Settings → General → Sponsorships 确认（本会话不推送）。
- `github:` 与 `custom:` 的排序由 GitHub 决定，不影响可用性。
- 如果 `package.json` 新字段触发 `check:shape` / knip 等守卫失败：先按报错修正；无效则回退该字段，保留 FUNDING.yml + README + 关于页入口。
- 与微信计划同批实施；最终 `FUNDING.yml` / README / 关于页卡以两个计划合并后的内容为准。

## 5 非目标

- 不接 Ko-fi；不做 Sponsors 档位 / 权益 / 感谢名单；不改 Star 引导弹窗。
- 不加 README 顶部 Sponsor badge（若后续需要，可单独加一行）。
- 不推送、不发布新版本。
