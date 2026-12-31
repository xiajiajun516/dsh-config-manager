# Walkthrough — 支持作者入口：微信赞赏码（第一阶段）

> 状态：done

## 1 改动

- 素材：`assets/wechat-tip-card.png`（600×600 RGB，105,122 B）与 `src/client/about/assets/wechat-tip-qr.png`（420×420 256 色，44,787 B），均由用户原图（sha256 `5ad90e43…`）用 Pillow 12.3.0 派生（整卡 LANCZOS 缩到 600；裁码区 (289,149)–(746,606) 后缩到 420）。
- `README.md` / `README.zh-CN.md`：在「贡献者」前新增 `<a id="support"></a>` + 「☕ 支持作者 / Support the author」段（GitHub Sponsors 链接、微信整卡图 `width="400"`、自愿说明）。
- `.github/FUNDING.yml`：`github: [xiajiajun516]` + `custom: ["https://github.com/xiajiajun516/dsh-config-manager#support"]`（与 GitHub Sponsors 计划同批落盘，直接是合并后的最终形态）。
- 客户端：`tsdown.config.ts` 新增 `pngDataUrlPlugin`（`.png` → data URL）；`src/client/assets.d.ts`；`AboutPanel.tsx` 在相关链接卡后新增「支持作者」SectionCard（GitHub Sponsors 按钮 + 内嵌微信赞赏码 220×220）；`legacy-views.css` 新增 `.supportQr`；`src/client/locales/about.ts` zh / en 末尾追加 5 个 `about.support.*` 键（en 的 alt 用纯英文 `WeChat tip code`，满足 en 字典零 CJK 守卫）。
- 测试：`about-view.test.ts`（`ABOUT_SUPPORT` 派生）、`about-panel-wiring.test.ts`（支持卡接线断言）、新增 `support-qr.test.ts`（两张素材的 PNG 签名 / 尺寸 / 体积上限）。
- `CHANGELOG.md`：`[Unreleased] / 新增` 合入「支持作者」一条（覆盖 GitHub Sponsors 与微信赞赏码两个渠道）。
- 计划外生成物：`docs/audits/agent-context-inventory.generated.md` 按 `check:all` 提示重新生成（基线陈旧：`docs/evidence/pr-flow.md` 早已是 9,164 B 而基线仍记 7,598 B）；diff 仅该文件的 pr-flow 统计与合计行。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 定向测试（含新增守卫） | `node --test src/client/about/about-view.test.ts src/client/about/about-panel-wiring.test.ts src/client/about/support-qr.test.ts` | PASS：25/25；先写测试看到 2 个预期失败（缺 `ABOUT_SUPPORT` 导出、面板未接线）再实现转绿 |
| 类型检查 | `npm run typecheck`、`npm run typecheck:tests` | PASS：均 exit 0 |
| 构建 | `npm run build`（`TEMP`/`TMP` 指向 worktree 内 `.tmp/temp`） | PASS：exit 0（默认系统临时目录下 tsgo 生成 d.ts 报 `TS5033 ... Access is denied`，与本改动无关的环境问题；重定向临时目录后正常） |
| 单文件自包含 | `node --test src/client/bundle-selfcontained.test.ts` | PASS：1/1；`lib/client.js` 3,397,378 B，内嵌 `data:image/png;base64,` 1 处；base64 解码与 `wechat-tip-qr.png` SHA-256 一致（44,787 B） |
| 全量门禁 | `npm run check:all`（TEMP 重定向） | PASS：exit 0（shape / architecture / docs / css / layout / typecheck；日志 `.tmp/check-all3.log`） |
| 文案指纹 / 打包 | `node --test src/core/engine-locale.test.ts tests/packaging-contract.test.ts` | PASS：28/28 |
| CHANGELOG | `node scripts/check-changelog.mjs` | PASS：`check-changelog OK ([Unreleased] 3 entries)` |
| 真实渲染（组件级） | `node .tmp/qa-harness/shot.mjs`（Playwright + Chromium 1260；真实 `AboutPanel` + 真实 CSS + 打包 PNG） | PASS：zh / en 均渲染出「支持作者」卡；二维码原图 420×420、显示 220×220、`src` 为 data URL；GitHub Sponsors `href` / `target=_blank` / `rel=noreferrer` 正确；console / pageerror 为空；截图已纳入计划：`docs/plans/2026-12-30-support-the-author/after-about-zh.png` 与 `after-about-en.png`（隔离渲染，720×1200；全页原始图在 `.tmp/qa-harness/shots/`） |
| 全量测试 | `npm test`（默认 TEMP） | 最终复跑 PASS：8646 tests / 8642 pass / 4 skipped / 0 fail（exit 0；日志 `.tmp/test-all-final.log`）。中间态曾出现 3 类失败并已消解：`check-plans` 真实仓库用例在本 walkthrough 状态改 done 后通过（21/21）；`env-lock` 心跳用例在并行负载下 flaky（单独重跑 56/56 PASS）；TEMP 指向 worktree 时 3 个 foreign cwd 反解用例因路径含连字符假红（改回默认 TEMP 后 `src/foreign/{cursor,qoder}.test.ts` 25 tests 全部 PASS，1 skipped） |
| 计划守卫 / 文档 lint | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs`、markdownlint | PASS（收尾复跑） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS（本地可见性）；手机实扫 NOT VERIFIED | 两份 README 含锚点 / 支持段 / 图片引用；markdownlint 0 issues；素材与原图同源（目检与原图 sha256 已核）。真机扫码待用户在 GitHub 渲染页确认 |
| AC2 | 部分 PASS；推送后按钮 NOT VERIFIED | YAML 解析得 `github: [xiajiajun516]` 与 `custom: [...#support]`；本会话不推送，仓库页 Sponsor 下拉需用户推送后确认 |
| AC3 | PASS（组件真渲染）；DSH 外壳 NOT VERIFIED | 隔离 harness 中真实 `AboutPanel` 渲染截图（zh / en）；启动独立 DSH 实例被宿主策略拦截（Bots cannot read or modify DS Bot host state），设置页外壳、真实 locale 注入、插件装载待用户真机确认 |
| AC4 | PASS | 构建后 bundle 自包含测试通过；data URL 与资产字节一致；体积见 §2 |
| AC5 | PASS | `npm run check:all` exit 0（含 i18n 守卫、CSS 守卫、layout、typecheck） |
| AC6 | PASS | check-changelog OK；条目中英各一句，无文件名 / 测试名 / 内部细节 |
| AC7 | PASS | check-plans OK；check-doc-paths missing=0；计划文档 markdownlint 0 issues |

## 4 决策 / 偏差（Ruling）

- Ruling: GitHub Sponsors 计划确认后两计划同批实施，`FUNDING.yml` / README / 关于页卡直接写成合并后的最终形态 — 原因：两计划共享同一批文件，避免改两遍 — 错了的代价：本计划单独看 diff 会包含 Sponsors 链接（两份 task 文档已有交叉引用）。
- Ruling: 关于页真实渲染改用隔离浏览器 harness（真实 `AboutPanel` 组件 + 真实 CSS + 打包后的 PNG）而非 DSH 独立实例 — 原因：本会话执行 `dsh` / `dsh plugin` 被宿主状态策略拦截 → 错了的代价：DSH 外壳下的样式继承 / 真实 locale 注入 / 插件装载未被本会话验证，已在 AC3 与遗留项标注。
- Ruling: `npm run build` 时把 `TEMP` / `TMP` 指向 worktree `.tmp/temp` — 原因：默认系统临时目录下 tsgo 生成 d.ts 报 `TS5033 ... Access is denied`（环境问题，与改动无关）— 错了的代价：CI / 其他机器默认环境不受影响；本机需要同样重定向。
- Ruling: 重新生成 `docs/audits/agent-context-inventory.generated.md` — 原因：`check:all` 报与磁盘不一致，实际是 `docs/evidence/pr-flow.md` 的基线统计陈旧 — 错了的代价：该生成文件只更新 pr-flow 的字节 / token 统计与合计行。
- Ruling: 全量测试中 `tests/check-plans.test.ts` 的失败以「task 勾选在前、walkthrough 状态在后」的临时中间态消解（本文件已写 done）；`env-lock` 心跳用例单独重跑 PASS，判为并行负载下的 flaky，不归因本次改动。

## 5 未验证 / 遗留

- DSH 宿主外壳下的「关于」页真机渲染（真实设置 Tab / locale 注入 / 插件装载）：独立 DSH 实例启动被宿主状态策略拦截，未在本会话完成；用户可在 `support-the-author` worktree 构建后由真机加载复核。
- 手机微信实扫未验证（仅素材目检与同源校验）；必要时用户用微信扫 `.tmp/qa-harness/shots/about-zh-card.png` 或 README 渲染页确认。
- 推送后 GitHub 仓库 Sponsor 下拉未验证（需用户 push 并查看仓库页；如未出现，按 GitHub 文档检查 Settings → General → Sponsorships）。
- `.tmp/qa-harness/` 为本地 QA 临时道具（忽略目录，不入提交），可保留供复查。
