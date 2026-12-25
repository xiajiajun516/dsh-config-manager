# 自定义数据页（多规则）UI 落地 · implementation plan

**Goal:** 按已确认的多规则 mockup（`.tmp/design/custom-data-page/`，5 屏：默认 / 空态 / 未保存 / JSON / 诊断）落地真实页面：重写 `CustomDataPage.tsx`、把 `api.ts` 的 customData 类型与保存请求切到 `{ rules, diagnostics }`、补 zh/en 文案，并把「未保存 / 保存」放进 TaskShell 头部；沿用现有组件与样式类，不新建组件或样式。

**依据：** 用户 2026-12-25 确认 mockup（「先按照这个设计稿落地页面，不要求 100% 一样，大体结构一样就行，使用现有的组件」，限时 20 分钟）。范围只含页面与客户端接线；后端已在前一阶段完成（commit `6e5c33d0`）。

- 文档面：`docs/contracts/custom-data.md`、`CHANGELOG.md`（后端阶段写的「自定义数据分区与多规则」主条目已覆盖本功能，本轮不新增；合同无需改动，UI 只消费现有 `{ rules, diagnostics }`）

## 1 已核实事实

- `GET/PUT /custom-data` 已是 `{ ok, rules: [{ id, name, dataDirsVersion?, dataDirs }], diagnostics }`；PUT 只接 `{ rules }`，规则级错误 / 跨规则重叠 400 零写入并带回 `diagnostics`（`src/routes/custom-data.ts`、`docs/contracts/custom-data.md`）。
- 旧 `CustomDataPage.tsx` 与 `api.ts` 的 `CustomDataRulesResponse` / `saveCustomDataRules` 仍是单规则扁平形状，页面当前不可用。
- 现有组件足够拼出设计稿（上一轮 mockup 没有新增组件或样式类）；产品侧有 `css-token-guard`（禁止内联字面量间距 px）与 i18n 硬编码守卫。
- `ConfigManagerApiError` 只带 message/status/code，400 响应体的 `diagnostics` 取不到；需要把原始响应体带出来。
- `TaskShell` 已有 `trailing` 槽，但 `ConfigManagerSection` 渲染任务壳时没有传；页面持有草稿状态，需要把头部动作回传给外层壳。

## 2 改动面

- `src/client/api.ts`：`CustomDataRule` / `CustomDataDiagnostics` / `CustomDataRulesResponse`（`rules` + `diagnostics`）；`saveCustomDataRules({ rules })`。
- `src/client/common/infra/http.ts`：`ConfigManagerApiError` 增加 `payload`（非 2xx 响应体 JSON），供保存失败时读回 `diagnostics`。
- `src/client/custom-data/CustomDataPage.tsx`：按 mockup 重写——规则卡片（内联改名、列表 / JSON、添加目录折叠行、删除）、未声明目录（加入至目标规则）、诊断卡、保存失败 Banner；GET/PUT/POST/`pickNativePath` 走现有 API。
- `src/client/ConfigManagerSection.tsx`：为 custom-data 任务保留 `trailing` 状态并传给 `TaskShell`；页面通过 `onActionsChange` 挂「未保存 / 保存」。
- `src/client/locales/common.ts`：新增多规则页 zh/en 文案；`customData.rules` 改为「规则 / Rules」、`customData.root` 改为「所在位置 / Location」。

## 3 验收

- `npm run typecheck`、`npm run check:all` 通过（含 css / i18n 守卫）。
- `node --test tests/i18n-hardcoded-guard.test.ts src/client/common/infra/http.test.ts src/client/css-token-guard.test.ts` 通过；`node --test tests/route/custom-data-routes.test.ts` 仍 4/4。
- `npm run build` 后 `node --test src/client/bundle-selfcontained.test.ts` 通过。
- 设计台 mockup 5 屏已过本地 `_check.mjs` / `_smoke.mjs`。

## 4 不做

- 不改后端契约与路由；不新建组件或样式类；不改导出 / 导入 / 同步选择器（上一阶段已完成按规则分组）；不新增规则 CRUD 端点（整份 PUT）。
