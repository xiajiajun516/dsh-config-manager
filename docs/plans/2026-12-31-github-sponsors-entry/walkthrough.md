# Walkthrough — GitHub Sponsors 入口放置（第二阶段）

> 状态：done

## 1 改动

- `.github/FUNDING.yml`：`github: [xiajiajun516]` + `custom: ["https://github.com/xiajiajun516/dsh-config-manager#support"]`（与微信计划共用）。
- `package.json`：新增 `funding: { "type": "github", "url": "https://github.com/sponsors/xiajiajun516" }`。
- `README.md` / `README.zh-CN.md`：支持段的 GitHub Sponsors 链接位于微信赞赏码之前（两份同序，无新增顶部 badge）。
- `src/client/about/about-view.ts`：新增 `ABOUT_SUPPORT`（`githubSponsorsUrl` 由 `ABOUT_META.author` 派生）；`about-view.test.ts` 断言。
- `src/client/about/AboutPanel.tsx`：支持卡内新增 GitHub Sponsors ghost 外链按钮（在二维码之上）；`about-panel-wiring.test.ts` 加接线断言。
- `src/client/locales/about.ts`：zh / en 追加 `about.support.githubSponsors`（两语同为 `GitHub Sponsors`）。
- `CHANGELOG.md`：与微信计划合并为一条（`[Unreleased] / 新增`）。
- `docs/plans/2026-12-30-support-the-author/`：非目标与 walkthrough 加注 Sponsors 计划指向（同批实施）。
- 同批附带的生成物：`docs/audits/agent-context-inventory.generated.md` 重新生成（见微信计划 walkthrough）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| Sponsors 页在线核验 | `web_fetch https://github.com/sponsors/xiajiajun516` + 页面抓取 | PASS：HTTP 200，标题「Sponsor @xiajiajun516 on GitHub Sponsors」，Monthly / One-time 与 $2 / $5 / $10 / $25 / $50 档位可见 |
| FUNDING.yml 解析 | `node --input-type=module -e "...yaml.load(...)"` | PASS：`{"github":["xiajiajun516"],"custom":["https://github.com/xiajiajun516/dsh-config-manager#support"]}` |
| npm funding | `npm pkg get funding` | PASS：`{ "type": "github", "url": "https://github.com/sponsors/xiajiajun516" }` |
| README 链接顺序 | `Select-String` + markdownlint | PASS：GitHub Sponsors 行（246）在微信码（249）之前；lint 0 issues |
| about 定向测试 | `node --test src/client/about/about-view.test.ts src/client/about/about-panel-wiring.test.ts src/client/about/support-qr.test.ts` | PASS：25/25（含 `ABOUT_SUPPORT.githubSponsorsUrl` 单测与接线断言） |
| 真实渲染（组件级） | `node .tmp/qa-harness/shot.mjs`（zh / en） | PASS：支持卡内 GitHub Sponsors 链接 `href=https://github.com/sponsors/xiajiajun516`、`target=_blank`、`rel=noreferrer`、文案正确；截图 `docs/plans/2026-12-30-support-the-author/after-about-en.png` |
| 构建 / 自包含 / 全量门禁 | 同微信计划：`npm run build`（TEMP 重定向）、`bundle-selfcontained`、`npm run check:all` | PASS：build exit 0；bundle 1/1；check:all exit 0 |
| 全量测试 | `npm test`（默认 TEMP） | 最终复跑 PASS：8646 tests / 8642 pass / 4 skipped / 0 fail（exit 0；过程说明见第一阶段 walkthrough 同一行） |
| 计划守卫 / 文档 lint | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs`、markdownlint | PASS（收尾复跑） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | 部分 PASS；推送后仓库页按钮 NOT VERIFIED | YAML 解析通过，`github` 与 `custom` 均存在；本会话不推送，Sponsor 下拉出现需用户推送后确认 |
| AC2 | PASS | 两份 README 支持段链接在微信码之前；未加顶部 badge |
| AC3 | PASS（组件真渲染）；DSH 外壳 NOT VERIFIED | harness 截图与 DOM 断言（`about-en-card.png` / `about-zh-card.png`）；DSH 独立实例被宿主状态策略拦截，见微信计划遗留项 |
| AC4 | PASS | `npm pkg get funding` 正确；`npm run check:all` exit 0 |
| AC5 | PASS | `check-changelog OK ([Unreleased] 3 entries)`，条目合并覆盖两个渠道 |
| AC6 | PASS | 收尾复跑 check-plans / check-doc-paths / markdownlint 均通过 |

## 4 决策 / 偏差（Ruling）

- Ruling: 与微信计划同批实施并共用 `FUNDING.yml` / README 支持段 / 关于页支持卡 — 原因：同批落地避免同一批文件改两遍 — 错了的代价：两计划 task 互相引用，单独 cherry-pick 任一计划需带上另一计划的对应行。
- Ruling: 关于页按钮文案在 zh / en 字典中同为 `GitHub Sponsors` — 原因：品牌名不需翻译 — 错了的代价：无。

## 5 未验证 / 遗留

- 推送后仓库 Sponsor 按钮下拉出现 GitHub Sponsors 与自定义链接：需用户 push 后确认（如未出现，按 GitHub 文档检查 Settings → General → Sponsorships）。
- 关于页 DSH 宿主外壳真实渲染未验证（同微信计划）。
- 全量测试最终复跑 0 fail；过程中的中间态 / flaky 说明见第一阶段 walkthrough 的同一行，与本计划无关。
