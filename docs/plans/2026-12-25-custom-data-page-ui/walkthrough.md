# Walkthrough — 自定义数据页（多规则）UI 落地

> 状态：done

## 1 改动

- `src/client/api.ts`：`CustomDataRulesResponse` 切到 `{ ok, rules, diagnostics }`；新增 `CustomDataRule`、`CustomDataDiagnostics`；`saveCustomDataRules` 入参改为 `{ rules }`。
- `src/client/common/infra/http.ts`：`ConfigManagerApiError` 增加 `payload`（非 2xx 响应体 JSON），`readJson` 抛出时带上响应体；保存失败时页面据此读回 `diagnostics`。
- `src/client/custom-data/CustomDataPage.tsx`：按 mockup 重写。每条规则一张 `Card`（内联改名、`N 个区域` Chip、列表 / JSON、添加目录折叠行、删除）；区域行单行紧凑、被跳过的区域带「已跳过」Badge；`未声明目录` 卡带「加入至」目标规则 Select 与扫描；`诊断` 卡按 `ruleErrors` / `dropped` / `warnings` 单行列出并带规则名；保存失败按 400 响应诊断显示顶部 Banner（重叠 / 规则无效 / 其他）。只使用现有组件与 `config-manager.module.css`，没有新增组件或样式类。
- `src/client/ConfigManagerSection.tsx`：新增 `customDataActions` 状态；custom-data 任务把页面回传的「未保存 / 保存」作为 `TaskShell` 的 `trailing`；其余任务不受影响。
- `src/client/locales/common.ts`：新增多规则页 zh/en 文案（新建规则、规则名称、区域计数、删除规则 / 移除区域、列表 / JSON、未保存、加入至、诊断计数与说明、保存失败文案等）；`customData.rules` 改为「规则 / Rules」，`customData.root` 改为「所在位置 / Location」。
- 计划三件套：`docs/plans/2026-12-25-custom-data-page-ui/`。

## 2 验证

- `npm run typecheck` → PASS。
- `npm run check:all` → PASS（首次被 `css-token-guard` 的 textarea 字面量 padding 与 i18n 硬编码中文拦下：改为 `var(--cm-sp-2) var(--cm-sp-4)`、`common.labelSeparator`、新增 `customData.fileCount` 后通过）。
- `node --test tests/i18n-hardcoded-guard.test.ts src/client/common/infra/http.test.ts src/client/css-token-guard.test.ts tests/route/custom-data-routes.test.ts` → 58/58 PASS。
- `npm run build` + `node --test src/client/bundle-selfcontained.test.ts` → 构建通过，1/1 PASS。
- mockup 画布：5 屏通过 `_check.mjs`（12px 以下文字 0 处、无元素越出任务面板）、`_smoke.mjs`（新增 / 改名 / JSON / 保存 / 重叠与重名 400 / 诊断屏修复后保存等全过）。
- 真实组件验收：`.tmp/design/custom-data-page/_real-entry.tsx` 把**真实 `CustomDataPage`** 挂进设计台外壳（mock api）→ `_real-smoke.mjs` 通过：加载规则、保存禁用；浏览→加入后头部出现「未保存」、保存可用；扫描出 2 个候选；保存后回到已保存、保存禁用；无页面错误；截图与设计稿默认屏一致（`_real.png`）。

## 3 遗留 / 注意

- 设计台验收要求正文 ≥ 12px，画布 `preview-tokens.css` 把 meta 档 token 提到 12px（只影响设计稿）；产品侧 `--cm-fs-meta` 仍是宿主提供的 11px（DESIGN.md 允许），本次没有改产品字号，真实页面 meta 行会比设计稿小 1px。
- 真机逐屏走查（实际 DSH 宿主加载本工作树构建产物）未做；页面按 mockup 同组件、同 CSS 装配，已通过类型、守卫、构建与 mockup 冒烟。
- 旧 `custom-data.json` 单列表格式不兼容（后端阶段已定），本轮无迁移逻辑。

## 4 按真机反馈的修正（2026-12-25）

- 浏览起始目录：`POST /path-browse` 接受 `root`（`dshHome` → 宿主 DSH 根目录，`osHome` → 用户主目录，由宿主解析，客户端不拿绝对路径）；`api.pickNativePath(startPath?, title?, root?)` 透传；自定义数据页按所选根 + 标题「选择目录」弹窗。
- 规则卡头部对齐：`.segGroup` 自带 10px 下外边距，放进工具行会让分段控件上偏 5px；用 `segAligned` 包裹抵消。`添加目录` 与添加行的 `浏览…` / `加入` 改用默认 28px 按钮高度，与 28px 输入框 / 下拉触发器齐平；头部行允许换行避免窄屏溢出。
- 列表与 JSON 切换不再跳动：`添加目录` 在两个视图都保留，位置不变；JSON 视图点击时先按 JSON 草稿校验，通过后切回列表并展开添加行；JSON 语法错时保持 JSON 视图并提示「规则必须是 JSON 数组」。
- 校验：`node --test src/core/native-path-picker.test.ts` 11/11（新增 `pickStartForRoot` 用例）；`npm run typecheck`、`npm run build`、`bundle-selfcontained` 1/1；mockup `_check.mjs` / `_smoke.mjs` 全过；真实组件 harness（列表与 JSON 下按钮位置一致、JSON 下点添加目录回到列表、非法 JSON 提示）通过。

## 5 改为自动保存（2026-12-25）

- 去掉 `TaskShell` 头部的「未保存 / 保存」：`CustomDataPage` 不再接收 `onActionsChange`，`ConfigManagerSection` 去掉 `customDataActions` 状态和 custom-data 的 `trailing`。
- 自动保存：改动（改名、增删规则 / 区域、候选加入、JSON 文本）后 600ms 防抖 PUT；请求期间有新改动则在本次完成后继续防抖保存（`revRef` 判断）；成功后只更新 `diagnostics` 与保存态，不回写草稿（避免打断输入）；失败（JSON 语法错 / 400）在页顶 `Banner` 提示且不自动重试，等下一次改动再触发；页面卸载时把尚未发出的改动立即 flush。
- mockup 画布同步：去掉头部保存动作，加 600ms 防抖自动保存；「未保存」屏改为「添加目录」屏（`custom-data-add.html`）。
- 校验：`npm run check:all` 通过；`npm run build` + `bundle-selfcontained` 1/1；真实组件 harness 冒烟：无保存按钮；添加目录 / 新建规则 / 改名 / JSON 修正 / 删除规则后 1.1s 内自动保存；JSON 语法错时不发保存、出 Banner，修正后自动保存并清 Banner；列表与 JSON 下按钮位置一致；mockup `_check.mjs` 5 屏无溢出、`_smoke.mjs` 全过（含重叠 / 重名 400 后不重试、移除后自动保存恢复）。
