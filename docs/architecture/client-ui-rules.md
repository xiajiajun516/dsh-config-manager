# 客户端 / UI / 样式 / i18n：硬判据

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-27
>
> 由 `AGENTS.md` 迁出（2026-12-11），判据语义原样保留。
> 改规则 = 改这里；UI/样式唯一权威 → `DESIGN.md`；装配与模块清册 → `docs/architecture/client-ui.md`。

## 代码与状态

- **React 写法**：函数组件 + hooks，无 class/高阶组件（唯一例外 `ChatEntryErrorBoundary`）；props 显式 `XxxProps`；导出类型汇总在 `src/client/index.ts`。
- **命名与分号**：跟随所在文件及周边同类（组件/类型 PascalCase、函数/变量 camelCase、常量 UPPER_SNAKE、CSS 类 camelCase），勿混改。
- **状态归属**：高频可恢复流程（Export/Import）进 `run-store.ts`；低频面板进切片（进行中操作也算状态）；凭据只存内存。
- **类型化 API**：均走类型化 api 类（`ConfigManagerApi/SyncApi/MarketApi`），实现 `src/ui/types.ts` port 契约；组件禁止直接 fetch。
- **错误链与轮询**：`toActionableError()` → `ErrorBanner`（渲染前过 `redact()`）；进行中任务用 `runStore.watchRunning(kind, 500)`，定时器卸载清理 + 防重。

## i18n

- **i18n 禁硬编码**：文案进字典（`src/ui/` 用 `UiT`，React 壳用 `t()`，宿主用 `engineMsg`）；语言在取文案那一刻解析，不得装配期快照。
- **新增文案须进目录**：zh 逐字保留、en 补齐；既有键指纹冻结在 `src/core/engine-locale.test.ts`（只许追加）；字典对照与排查见 `DEVELOPERS.md`。
- **i18n 静态守卫**：`node --test tests/i18n-hardcoded-guard.test.ts`（退出码 0 = 零命中）；作用域自检用 `DCM_I18N_GUARD_SCOPE`；白名单新增只能走 captain。

## UI 与样式

- **`DESIGN.md` 是 UI/样式唯一权威**：动 Layout/CSS/颜色/字体/间距/图标/动效/响应式/文案前必读。
- **token 须定义在 `body`**：`--dsw-*` 定义在 body，var() 只在声明它的元素上替换 ⇒ 挂 `:root`/`.section` 覆盖不全（聊天节点/侧栏拿不到）。
- **颜色三层单向依赖**：组件只写 `--cm-*`，`--dsw-*` 只出现在 `--cm-*` 定义行；禁 hardcode；tint 用 `color-mix(in srgb, var(--cm-*) <pct>%, transparent)`（`css-token-guard.test.ts`）。
- **样式分片与入口清单**：样式按层/域写入 `src/client/styles/{base,pages,widgets,global}/*.css`（单分片 ≤1100 行），由 `src/client/config-manager.module.css` 显式 `@import` 汇入（入口禁直写规则、`css-structure-guard.test.ts` 拦截）；禁内联 `<style>` 与第三方 css；类名走 CSS Modules；scale 有源级守卫（`css-scale-guard.test.ts`），新档位先改 `DESIGN.md`。
- **不引第二套视觉体系**：图标只 `lucide-react`（`src/client/common/primitives/Icon.tsx`）；形变仅 `ExpandChevron`/`CopyStateIcon`（`morphicons`，`reducedMotion="user"`/`spring={MORPH_SPRING}`，不得扩大）。
- **原语复用**：`src/client/common/primitives/ui.tsx` + `ErrorBanner/ProgressBar/ReportView` 能解决就禁重建；按钮 primary/ghost/danger，危险操作才用 danger。
- **长列表/大报告限高内滚**（`*Scroll` 系列，新增先看 `DESIGN.md`），禁止撑长整页。
- **页落位**：`home`/`library`/`sync`/`environment` 四页，市场不是页面；加页/改 id 须同改 `parsePersistedState` 与 `run-store.test.ts` 迁移用例。
- **`DESIGN.md` 未覆盖时**：搜库 → 能扩展先扩展 → token + color-mix → 写回 `DESIGN.md` → 再用；非明确 redesign 均最小修改。
- **接管聊天用户消息后正文不得自绘**：须 `renderFactorySlot('conversation.chat.user.content', …)` 委托宿主，自绘气泡当 `options.fallback`；回滚点开关关闭时不得接管 user cell。
