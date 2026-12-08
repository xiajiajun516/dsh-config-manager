# 验证口径

## 通用

```powershell
# 类型（全仓，必跑）
npm run typecheck

# 本批相关单测（精准，不跑全量）
node --test <本批测试文件>

# 动 client / 样式后必须构建（TEMP 走仓库内，见 AGENTS.md 通用节）
$env:TEMP = "$PWD\.tmp\buildtmp"; $env:TMP = $env:TEMP; npm run build

# 架构（无循环依赖）
npm run arch:check
```

**禁**：`npm test` 全量 —— 工作区尚有他人在飞改动，全量结果不可归因（现有 verify 同口径）。要跑全量必须写明「含他人改动，仅看本批相关项」。

### ⚠ 构建产物**不能**用 hash 判断「没变」

2026-12-09 实测（三页组发现，我复核）：同一份源码连跑 3 次 `npm run bundle`：

| 次 | `lib/client.js` SHA256 前 12 | 字节数 |
| --- | --- | --- |
| 1 | `6BAE01ADC82B` | 2 920 936 |
| 2 | `414E8E98C2F7` | 2 920 936 |
| 3 | `D5FAB7B194D3` | 2 920 936 |

**字节数完全一致，hash 每次都不同** —— 产物不是字节确定的。

所以「类型改动零运行时影响」这类结论**不能拿产物 hash 比**，要改用：

- `node --test src/client/bundle-selfcontained.test.ts` 的 require 白名单
- `lib/client.d.ts` 里的类型依赖命中数（如「`@deepseek-ai/dsh-session` 命中 0 次」）

`lib/` 已 gitignore（`.gitignore:5`），跑 build/bundle 不会污染提交。

## 阶段 1 · 审计

| 项 | 命令 / 动作 | 通过判据 |
| --- | --- | --- |
| 屏覆盖 | `Get-ChildItem .tmp\design -Filter *.html -Recurse \| Measure-Object` 对照 `screen-file-map.md` 行数 | 45 屏每屏都有归属，无「未映射」 |
| 重复组件 | 读 `component-inventory.md` | 每个重复家族都有「留哪套、删哪几套」结论 |
| 接线清单 | 读 `wiring-matrix.md` | 每屏 ≥1 行；每行有 API 端点或明确写「无端点」 |

## 阶段 2 · Design System

```powershell
npm run typecheck
node --test src/client/css-token-guard.test.ts
node --test src/client/css-scale-guard.test.ts
node --test src/client/css-motion-guard.test.ts
node --test src/client/css-layout-layer-guard.test.ts
node --test tests/file-size-ratchet.test.ts
node --test tests/i18n-hardcoded-guard.test.ts
npm run arch:check
```

**出口判据（全绿才进阶段 3）**

- [ ] 全部命令退出码 0
- [ ] layer-02 白名单条目数与「未重构页面数」相等（重构完一页必须减一条）
- [ ] `DESIGN.md` 的字重档 / 图标尺寸档 / 组件名册三节存在
- [ ] module.css 在 `CEILINGS` 里，上限 = 当前实测行数
- [ ] 新组件每个都有单测文件

## 阶段 3 · 单页验收（每页都要过）

### 视觉

- Mockup 屏与真实页面并排截图（同尺寸：564px 画布）
- 差异分级：**结构**（少/多/错位）→ FAIL；**token**（颜色/字号/圆角不符）→ FAIL；**密度**（间距差 1 档）→ 记账；**像素**（字体渲染差异）→ 忽略
- 页面层类不得出现非布局属性：`node --test src/client/css-layout-layer-guard.test.ts` 该页白名单已删 → 必须绿

### 接线（三件证据，缺一不算）

1. **读回来**：操作后重新 GET 同端点，贴出前后字段值
2. **落盘**：文件路径 + mtime + 关键字段 diff（或库表查询结果）
3. **失败路径**：造一次失败（断网 / 只读目录 / 超时），贴错误码与界面文案

### 四态

- 加载 / 空 / 错 / 危险确认 —— 每态至少一张截图或一条 DOM 断言
- 空态必须是「真的没数据」，不是「请求失败也当空」（`docs/evidence` 的既有判据：读不出 ≠ 不存在）

### 旧功能保留

- 对照 `gap-report.md` 该页的「真实有而 Mockup 无」清单，逐条给「保留位置 / 融入方式」
- 一条都不能只写「已保留」，要给能点到的入口（菜单项路径 / 按钮文案）

## 阶段 4 · 全面测试

### 视觉基准怎么用

```powershell
# 重建 Mockup 基准图（45 屏 / 131 张 / 610×688；PNG 不进 git，manifest.json 进 git）
node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs

# 只看清单不截
node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs --dry

# 只重截某几屏
node docs/plans/2026-12-08-ui-rebuild/audit/capture-baseline.mjs --only sync-main

# 视觉用例（*.spec.ts，不能用 .test.ts）
npx playwright test
```

**尺寸口径**：Mockup 槽位 `[data-slot="main"]` 实测 **610×688**，真机 **564×690**，差 46px 宽。
像素对比**必须先归一尺寸**，否则差异全被尺寸差吃掉。视口固定 1280×800（外壳画幅），
不要改成 564×720 —— 槽位尺寸不变，只会把外壳裁掉一截。

**Mockup 截图 ≠ 真机截图**：Playwright 截的是浏览器渲染；DSH 插件真机另有外壳、宿主字体、
滚动条、DPI。拿 Mockup 图当「真机验证」是造假。

| 面 | 方法 | 通过判据 |
| --- | --- | --- |
| 视觉一致性 | 45 屏 131 状态逐屏对照基准图 | 差异 < 3%（`maxDiffPixelRatio`）；无结构级差异 |
| 交互 | 每个可点元素走真实路径 | 无空操作、无假成功反馈 |
| API 集成 | `wiring-matrix.md` 逐行 | 每行 PASS 或 NOT VERIFIED 带原因 |
| 持久化 | 写操作后**重启插件**再读 | 值仍在（刷新页面不算） |
| 边界 | 空 / 超长 / 巨量 / 权限不足 / 断网 | 每类有明确降级而非崩溃或静默成功 |
| 回归 | 本批相关单测 + 构建 + 守卫 | 全绿；全量结果若受他人改动污染要注明 |

## 判定口径

- **PASS**：命令退出码 0 或证据本身即结论（读回来的值、落盘的 diff、截图）
- **FAIL**：真跑过且不符
- **NOT VERIFIED**：未跑 / 环境不具备 / 只在特定状态可复现 —— **必须写「为什么验不了 + 已验什么 + 用户怎么继续验」**

「接线完成」只认数据真的变了；点了没报错不算证据。
