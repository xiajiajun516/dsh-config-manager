# 任务分解（带 owner 与作用域）

> 作用域是**写权限**，不是阅读范围。任何任务越出作用域即停下提给 owner。
> 每条完成后在「证据」列填可复核的东西（命令 + 退出码 / 文件路径 + 行数 / 截图路径）。

## 阶段 1 · 全面审计

### 1.1 屏 ↔ 真实宿主映射（起点已给，审计员校验细化）

**切法：三跳**——① 屏文件 → `page-settings.json` / `build-pages.mjs` 生成源确认该屏身份；② 屏身份 → 真实 panel/task 面板；③ panel → 具体组件与类名。不按目录名猜，按 Mockup 里的标题/操作与真实 panel 的可见文案对账。

| Mockup 空间 | 屏 | 真实宿主（初判） |
| --- | --- | --- |
| sync-page 13 | sync-main / channel-config / channel-menu / autosync / settings / confirm / conflict / diff / restore / push-preview / banners / workdir / v2-tasks | `sync/SyncPanel.tsx`(1304) + `sync/sync-view.ts`(1406) |
| home-page 7 | home / export / import / import-detail / picker / schedule / foreign | `home/HomePanel.tsx`(608) + `export/ExportView.tsx` + `import/ImportWizardView.tsx`(727) |
| library-page 6 | library / inspect / pull / restore / delete / consult | `library/LibraryPanel.tsx`(305) + `library/LibraryActions.tsx`(662) |
| three-pages 7 | about / about-update / about-release-notes / history / activity / activity-cancel / home-recent-runs | `about/AboutPanel.tsx`(307) / `history/HistoryPanel.tsx`(431) / `common/RunsCenter.tsx`(391) |
| environment-page 12 | env-health / health-attention / profiles / profile-drawer / repair / repair-layout / repair-sessions / rollback / rollback-preview / space / cleanup / incident-drawer | `environment/EnvironmentPanel.tsx`(864) + `DiskUsageCard.tsx`(255) + `recovery/RollbackCard.tsx`(897) |

- [ ] `audit/screen-file-map.md`：45 行，每行「屏 / 真实宿主 / 承载组件 / 涉及的 module.css 类 / 差距摘要」 — **审计与验收**
- [ ] `audit/component-inventory.md`：现有 common 组件 + 重复实现（Badge/Banner/StatusDot 各几份） — **审计与验收**
- [ ] `audit/wiring-matrix.md`：逐屏可点元素 → 期望行为 → API 端点 → 证据状态 — **审计与验收**
- [ ] `audit/gap-report.md`：Mockup 有而真实无的功能 / 真实有而 Mockup 无的功能（保留清单） — **审计与验收**

### 1.2 现状盘点（已实测，供成员引用）

- [x] module.css：9239 行 / 1199 类 / 958 `var(--cm-*)` / 453 `var(--dsw-*)` / 硬编码色值 0（去注释） — 总队长
- [x] `audit/baseline.mjs`：可复核基线脚本（行情数走棘轮口径，Mockup 按规则级去重） — 总队长
- [x] Mockup 越界值去重后 **234 条**：L1 机械 125 / L2 token 替换 64 / L3 需判断 21 / **L4 字号设计层冲突 23** — 总队长
- [ ] `audit/snap-ledger.md`：逐条 snap 记账表（屏 / 选择器 / 原值 / snap 到 / 方向理由） — **审计与验收**

## 阶段 2 · Design System

### 2.1 文档先行（守卫要求，缺一必红）

- [ ] `DESIGN.md` 补**字重档**（现状 500/600 散写） — **设计系统官**
- [ ] `DESIGN.md` 补**图标尺寸档**（现状 `size={12|14|16}` 散在 TSX） — **设计系统官**
- [ ] `DESIGN.md` 新增「共享组件名册」一节：每组件一行（名称 / 用途 / props / 对应 §几） — **设计系统官**

### 2.2 CSS 分层落定

- [ ] **第一件事**：`tests/file-size-ratchet.test.ts` 登记 `config-manager.module.css`: **9239**（只许降）——**必须在动任何样式之前** — **设计系统官**
- [ ] module.css 按 §0 token / §1 原子 / §2 复合 / §3 布局 / §4 页面残留 打注释分节（**不改声明，只归位**） — **设计系统官**
- [ ] 新增 `src/client/css-layout-layer-guard.test.ts`：layer-01/02/03，白名单初始登记全部既有页面前缀类 — **设计系统官**

### 2.3 组件层

- [ ] 合并重复：Badge 家族 → 1 套（variant props） — **设计系统官**
- [ ] 合并重复：Banner/提示条 → 1 套（tone props，`ErrorBanner` 为基底） — **设计系统官**
- [ ] 合并重复：StatusDot → 1 套 — **设计系统官**
- [ ] 新增原子（`common/controls/`）：`Switch` `Checkbox` `Radio` `SegmentedControl` `Tooltip` `SearchInput` — **设计系统官**
- [ ] 新增原子（`common/`）：`Table`（列头 / 密度档）`EmptyState` `StatTile` `KeyValueList` — **设计系统官**
- [ ] 新增复合（`common/layout/`）：`PageHeader` `Toolbar` `SectionCard` `TwoColumn` `RowList` `Drawer` `DiffView` — **设计系统官**
- [ ] 每个新组件带单测（`*.test.tsx` 或纯函数测），并进 `DESIGN.md` 名册 — **设计系统官**

## 阶段 3 · 逐页重构（按依赖顺序）

每页固定五步，缺一步不算完成：

1. 视觉对齐（Mockup → 组件树，用 §1/§2 组件）
2. 接线（真实 API，四态齐全）
3. 旧功能保留（`gap-report.md` 里该页的「真实有而 Mockup 无」逐条融入）
4. 布局类去美化（页面层只留布局，其余交 CSS 官）
5. 三段报告（Changed / Validation / PASS·FAIL·NOT VERIFIED）

### 3.1 试点：environment（6 文件 1392 行 / 12 屏）

- [ ] env-health / health-attention — **环境页重构**
- [ ] profiles / profile-drawer — **环境页重构**
- [ ] repair / repair-layout / repair-sessions — **环境页重构**
- [ ] rollback / rollback-preview — **环境页重构**（依赖 `recovery/RollbackCard.tsx` 897 行）
- [ ] space / cleanup — **环境页重构**
- [ ] incident-drawer — **环境页重构**
- [ ] 试点复盘：DS 缺什么组件、缺什么 token → 回填阶段 2 — **设计系统官 + 总队长**

### 3.2 home + import + export（7 屏）

- [ ] home（608 行 HomePanel） — **首页·导入导出·产物库**
- [ ] export（575 行 ExportView） — **首页·导入导出·产物库**
- [ ] import / import-detail / picker（727 + 599 + 899 行） — **首页·导入导出·产物库**
- [ ] foreign / schedule（ImportWizardView 分支 + BackupScheduleCard 438 行） — **首页·导入导出·产物库**

### 3.3 library（6 屏）

- [ ] library 主屏（305 + 662 行） — **首页·导入导出·产物库**
- [ ] inspect / pull / restore / delete / consult — **首页·导入导出·产物库**

### 3.4 three-pages（7 屏，全在 task 面板）

- [ ] about / about-update / about-release-notes — **三页组与面板**
- [ ] history — **三页组与面板**
- [ ] activity / activity-cancel（`RunsCenter` 391 行） — **三页组与面板**
- [ ] home-recent-runs — **三页组与面板**

### 3.5 sync（13 屏，最大）

- [ ] sync-main / v2-tasks（`SyncPanel` 1304 行） — **同步页重构**
- [ ] channel-config / channel-menu — **同步页重构**
- [ ] autosync / settings — **同步页重构**
- [ ] confirm / push-preview — **同步页重构**
- [ ] banners / workdir — **同步页重构**
- [ ] restore — **同步页重构**
- [ ] conflict / diff — **同步页重构**（**先出结论**：宿主无端点，见 §7.2）

### 3.6 面板收尾

- [ ] market / my-configs（4528 行） — **三页组与面板**
- [ ] chat / rollback-entry（5905 行） — **三页组与面板**
- [ ] recovery 面板（除 RollbackCard 已随环境页） — **环境页重构**

## 阶段 4 · 全面测试

- [ ] 视觉一致性：45 屏逐屏对照，差异分级（结构 / token / 密度 / 像素） — **审计与验收**
- [ ] 交互：每个可点元素至少走一次真实路径 — **审计与验收**
- [ ] API 集成：`audit/wiring-matrix.md` 逐行 PASS — **审计与验收**
- [ ] 持久化：写操作后重启插件再读一次（不是刷新页面） — **审计与验收**
- [ ] 边界：空数据 / 超长 / 极大数量 / 权限不足 / 断网 — **审计与验收**
- [ ] 回归：`npm test` 全量（他人改动导致不可归因时写明） — **审计与验收**
- [ ] 守卫全绿：`npm run typecheck` `arch:check` `check:all` + 4 条 css 守卫 + i18n + ratchet — **审计与验收**
- [ ] 最终报告：任务书 §九 十项 — **总队长**
