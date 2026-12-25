# 任务清单 — 自定义数据页（多规则）UI 落地

- [x] T1 客户端 API 类型与错误体：`api.ts` 切到 `{ rules, diagnostics }` / `saveCustomDataRules({ rules })`；`ConfigManagerApiError.payload` 带出 400 的 diagnostics｜验证：`npm run typecheck` PASS
  - 阻塞：无
- [x] T2 页面重写：`CustomDataPage.tsx` 按 mockup 装配（规则卡 + 内联改名 + 列表 / JSON + 添加目录折叠行 + 候选加入 + 诊断卡 + Banner）；`ConfigManagerSection.tsx` 头部 trailing 接线｜验证：`npm run check:all` PASS
  - 阻塞：T1
- [x] T3 文案：`locales/common.ts` 补 zh/en 多规则文案，改 `customData.rules` / `customData.root`｜验证：`tests/i18n-hardcoded-guard.test.ts` PASS
  - 阻塞：T2
- [x] T4 验证：typecheck / check:all / 守卫测试 / build + bundle-selfcontained；记录在 walkthrough｜验证：命令 PASS
  - 阻塞：T2, T3
