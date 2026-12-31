# 任务清单 — 支持作者入口：微信赞赏码（第一阶段）

- [x] T1 生成两张素材并验证：`assets/wechat-tip-card.png`（600×600 RGB）与 `src/client/about/assets/wechat-tip-qr.png`（420×420 裁码调色板）；验证 PNG 签名 / 尺寸 / 体积（≤120 KB / ≤60 KB）并与原图目检对照。
  - 接口：Consumes 用户提供的赞赏码原图（1037×1037）；Produces 两个资产文件与处理命令记录
  - 阻塞：无
  - 步骤：基线检查（原图 sha256 5ad90e43…、尺寸）→ Pillow 处理 → 复验尺寸 / 体积 / 目检
- [x] T2 README 双语、`FUNDING.yml` 与 `CHANGELOG.md`：按计划 §2 落盘；验证 markdownlint、YAML 解析、`#support` 锚点与图片引用一致、CHANGELOG 条目符合体例。
  - 接口：Consumes T1 的 `assets/wechat-tip-card.png`；Produces `#support` 锚点与 `custom` 链接
  - 阻塞：T1
  - 步骤：基线检查 → 修改 → 复验
- [x] T3 关于页支持卡：`tsdown.config.ts` 的 png 内联插件、`src/client/assets.d.ts`、`AboutPanel.tsx` 卡片、`legacy-views.css` 样式、`about.ts` 文案、`support-qr.test.ts` 资产守卫、`about-panel-wiring.test.ts` 接线断言；验证 `npm run typecheck`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、about 相关测试。
  - 接口：Consumes T1 的 `src/client/about/assets/wechat-tip-qr.png` 与现有 `SectionCard` / `t` / `css` 原语；Produces 支持卡与守卫测试
  - 阻塞：T1
  - 步骤：写失败测试（资产守卫 + 接线断言）→ 跑失败 → 最小实现 → 跑通过 → typecheck / build / bundle-selfcontained
- [x] T4 真实渲染验收与收尾：在真实 DSH Web 的「关于」页渲染截图（中文 + 英文），跑 `npm run check:all`，回填 `walkthrough.md` 的改动 / 证据 / AC 判定 / 偏差 / 遗留，并把状态改为 done。
  - 接口：Consumes T2、T3；Produces `walkthrough.md` 验收结论与截图证据路径
  - 阻塞：T2, T3
  - 步骤：基线检查 → 渲染截图 → 全量门禁 → 回填 walkthrough
