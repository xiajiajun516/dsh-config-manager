# 支持作者入口：微信赞赏码（第一阶段）（implementation plan）

**Goal:** 为 dsh-config-manager 上线「支持作者」入口：README 双语展示微信赞赏码，GitHub 仓库赞助按钮指向该段，「关于」Tab 新增内嵌赞赏码的支持卡；Ko-fi 与 GitHub Sponsors 等账号开通后再追加。

**依据：**

- 用户 2026-12-30 决策：微信使用**赞赏码**；GitHub Sponsors 账号随后开通（Ko-fi 尚未开通，本轮不挂链接）。原图为 1037×1037 的微信赞赏码卡片（sha256 与处理方式记录在 walkthrough）。
- 计划与实施规范：`docs/plans/README.md`、`.dsh/skills/plan-writing/SKILL.md`；代码 / UI / 测试判据：`AGENTS.md`、`docs/architecture/client-ui-rules.md`、`docs/architecture/testing-rules.md`。
- GitHub FUNDING 规则：GitHub Docs「Displaying a sponsor button in your repository」（`custom` 最多 4 个完整 https URL；Ko-fi 用 `ko_fi: USERNAME`；Sponsors 用 `github: USERNAME`）。

## 0 已核实事实

- 仓库当前无任何捐赠 / 赞助入口：`README.md`、`README.zh-CN.md` 无相关段落，`.github/` 下无 `FUNDING.yml`（目录列举 + `Select-String` 零命中）。
- README 结构（两语一致）：`## 💬 反馈` → `## ⭐ 星标历史` → 产品原则 → `## 🙏 贡献者`（README.md:214-252、README.zh-CN.md:214-252）。
- 关于页：`src/client/about/AboutPanel.tsx:270-295` 为「相关链接」卡（Star 按钮 + 仓库 / 文档 / 反馈 / 更新内容 + 作者行）；组件注释明确本页唯一 primary 属更新卡（AboutPanel.tsx:273-275）。纯函数模型与接线守卫在 `src/client/about/about-view.ts`、`about-panel-wiring.test.ts`（后者读源码文本断言）。
- 客户端构建：`tsdown.config.ts` 把 `src/client/index.ts` 打成单文件 `lib/client.js`（当前 3,334,330 B），现有插件仅 `cssModulesPlugin()`；`src/client/bundle-selfcontained.test.ts` 要求 bundle 只 require 运行时白名单；`tsconfig.json` 的 include 含 `src/**/*.d.ts`。
- 文案：`src/client/locales/about.ts` 维护 zh / en 双字典，`en: Record<keyof typeof zh, string>` 编译期对齐；`src/core/engine-locale.test.ts` 冻结既有键（只许追加）。
- 素材：原图 1037×1037、208,281 B、RGBA（alpha 恒 255，可去 alpha）；内容为微信赞赏码卡片（自定义感谢语 + 二维码 + 金色页脚）；码本体暗像素包围盒约 (319,179)–(716,576)。本机 Pillow 12.3.0 可用（`load_workspace_dependencies`）。
- 试算（Pillow，LANCZOS，optimize）：整卡缩到 600×600 的 RGB PNG ≈ 105,122 B（256 色 ≈ 40,809 B）；裁码（457×457）缩到 420×420 的 RGB ≈ 117,430 B（256 色 ≈ 44,787 B）。
- 视觉验收：`@playwright/test ^1.65.2` 已在 devDependencies；仓库既有真机渲染截图做法见 `.qa/tools/` 与 UI 计划 walkthrough。
- 当前分支 `main`、工作树干净。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 本轮只接**微信赞赏码**；Ko-fi / GitHub Sponsors 不挂占位链接 | 两者账号尚未开通；避免死链 |
| 2 | 支持段放两份 README 的「贡献者」之前，并用显式 `<a id="support"></a>` | 显式锚点不受标题 emoji / 中文 slug 影响；`FUNDING.yml` 可稳定指向 `#support` |
| 3 | README 用整卡图 `assets/wechat-tip-card.png`（600×600 RGB，≤120 KB）；关于页用裁出的方形码 `src/client/about/assets/wechat-tip-qr.png`（420×420 调色板 PNG，≤60 KB） | README 保留作者自定义感谢语；关于页 220px 展示时码占满更易扫；两图由同一原图确定性派生 |
| 4 | 关于页图片经 tsdown 小插件把 `.png` 内联为 data URL，不新增服务端路由、不写 base64 常量 | 客户端必须单文件自包含；离线可用、不依赖 GitHub 在中国大陆的可达性；源图单一 |
| 5 | 关于页新增独立 `SectionCard`「支持作者」，放在「相关链接」卡之后、CLI 卡之前；不新增 primary 按钮 | 紧邻作者行；遵守本页唯一 primary 属更新卡的纪律；复用 `SectionCard` / `hint` 原语 |
| 6 | `.github/FUNDING.yml` 仅写 `custom: ["https://github.com/xiajiajun516/dsh-config-manager#support"]` | GitHub 唯一现成落点；后续 Ko-fi / Sponsors 各加一行 |
| 7 | 不新增 `SUPPORT.md`；支持段只在 README 维护一处 | 避免第二处文案漂移 |
| 8 | CHANGELOG `[Unreleased]` → `新增` 追加一条（中英各一句） | 用户可见的功能变化按仓库约定入账 |

## 2 改动面

- `assets/wechat-tip-card.png`（新增）：原图 → 600×600 RGB PNG（optimize）。
- `src/client/about/assets/wechat-tip-qr.png`（新增）：原图裁码区（约 (289,149)–(746,606)）→ 420×420 调色板 PNG。
- `README.md`、`README.zh-CN.md`：在「贡献者」前新增「☕ 支持作者 / Support the author」段（`#support` 锚点、自愿说明、整卡图 `width="400"`、微信扫一扫提示）。
- `.github/FUNDING.yml`（新增）：`custom` 指向 `#support`。
- `CHANGELOG.md`：`[Unreleased]` 新增 `### 🆕 新增 · Added` 与一条中英条目。
- `tsdown.config.ts`：新增 `.png` → data URL 的 rolldown 插件并注册。
- `src/client/assets.d.ts`（新增）：`declare module '*.png'`（默认导出 data URL 字符串）。
- `src/client/about/AboutPanel.tsx`：在相关链接卡后新增支持作者 `SectionCard`（`<img>` 220×220 + `t()` 文案）。
- `src/client/styles/pages/legacy-views.css`：`.supportQr` 样式（`.aboutLinkRow` 附近；宽高属布局尺寸，不受 scale 守卫限制，间距用既有档位）。
- `src/client/locales/about.ts`：zh / en 末尾追加 `about.support.title`、`about.support.hint`、`about.support.wechatAlt`、`about.support.wechatScan`。
- `src/client/about/support-qr.test.ts`（新增）：两张资产的存在性、PNG 签名、像素尺寸、体积上限的 node:test 守卫。
- `src/client/about/about-panel-wiring.test.ts`：追加接线断言（引用资产、`<img>` 渲染、`t('about.support.*')`、字典键存在）。
- 文档面：`README.md`、`README.zh-CN.md`、`CHANGELOG.md`、`docs/plans/2026-12-30-support-the-author/implementation_plan.md`、`docs/plans/2026-12-30-support-the-author/task.md`、`docs/plans/2026-12-30-support-the-author/walkthrough.md`；其余活文档无需同步。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 两份 README 都含 `#support` 锚点、「支持作者 / Support the author」段与有效的 `assets/wechat-tip-card.png` 引用；本地文件检查 + markdown 引用检查通过 |
| AC2 | `.github/FUNDING.yml` 可被 YAML 解析，`custom[0]` 是完整 https URL 且锚点 `#support` 与 README 一致；推送后仓库页出现 Sponsor 入口（推送与页面确认待用户执行，确认前标 NOT VERIFIED） |
| AC3 | 「关于」Tab 在真实渲染中出现「支持作者」卡，内嵌二维码显示正常、alt 走字典、无控制台报错；证据为真实页面截图（Playwright / CDP），不是只查代码 |
| AC4 | 客户端单文件仍自包含：`npm run build` 后 `node --test src/client/bundle-selfcontained.test.ts` 通过；`lib/client.js` 含 data URL，体积增量记录在 walkthrough |
| AC5 | `npm run check:all` 零违规；about 相关测试、i18n 守卫、css 守卫全部通过 |
| AC6 | CHANGELOG `[Unreleased]` 条目为「一句中文 + 一句英文」，无文件名 / 测试名 / 内部细节；`npm run check:docs` 通过 |
| AC7 | 计划三件套通过 `node scripts/check-plans.mjs` 与 `node scripts/check-doc-paths.mjs` |

## 4 边界 / 风险

- **扫码有效性**：微信赞赏码为专有圆形码，无法用通用解码器机检；以图片同源性（目检 + 原 / 处理后对照）保证，真机扫码由用户验收。
- **体积 / 清晰度权衡**：若整卡 >120 KB 或码图 >60 KB，优先保清晰度并在 walkthrough 记录实际体积；若处理后的码在 220px 下不可扫，回退到更大展示尺寸或原图。
- **构建插件风险**：若 `arch:check` / knip / 依赖巡航因 `.png` 导入报错，回退为「生成式 TS 数据 URL 常量（脚本 + 一致性测试）」，不破坏单文件约束。
- **真实渲染依赖**：关于页截图需要在能加载新版插件的 DSH Web 上完成（重建 + 重启 / 重载）；若本会话无法完成，标 NOT VERIFIED 并写明原因，不假装通过。
- **FUNDING 生效**：GitHub Sponsor 按钮需默认分支存在 `FUNDING.yml`（必要时在 Settings → General → Sponsorships 确认）；本会话不推送、不请求额外权限。
- **收款合规**：入口只做展示，不构成对微信收款 / 风控 / 税务的建议或保证；用户已知悉赞赏码的规则边界。

## 5 非目标

- 不接 Ko-fi。GitHub Sponsors 账号已于 2026-12-31 开通，其放置方案另见 `docs/plans/2026-12-31-github-sponsors-entry/implementation_plan.md`；本计划只交付微信赞赏码部分。
- 不接微信支付商户号 / 个人经营收款码，不做支付 SDK、金额档位、订单或对账。
- 不改 Star 引导弹窗、现有链接卡按钮、更新检查逻辑。
- 不做捐赠名单、回执或致谢页。
- 不执行 git push、不发布新版本（提交按用户指示）。
