# 夜间基线总表 —— 6 空间 57 屏 style-diff 实测盘面

- 生成：`node docs/plans/2026-12-08-ui-rebuild/audit/rollup-baseline.mjs`（2026-12-09T20:51:57.114Z）
- 数据来源：设计稿 `.tmp/design/<space>/*.html`；映射与夹具 `audit/style-map.json`（mtime 2026-12-09T20:46:19.085Z）；实测 `audit/out/*.json`（同一屏有多份重跑时**取 mtime 最新**，文件名逐屏列在「源文件」列）
- 环境页那 4 屏只有早期 `--md` 产物（无 json），数字从工具自己打的统计行取，**不带明细**，已在「源文件」列标 `仅 md`
- 验收门：`compare_design` 差异 < 10%（`audit/shot-spec.mjs` 的 `MAX_DIFF_PIXEL_RATIO = 0.1`）
- 口径：**节点** = 本屏映射表参与比对的选择器条数；**比对行** = 实际抓到并逐属性比过的行数（results 行数）
  **「改」** = `style-diff` 判定 `action=改` 的**实例级**条数；**折叠** = 去重到「一条声明」后的条数（施工按这个算）
  **接受** = 映射表里已标注「故意不改」而被排除的条数

## 一、空间小计

| 优先级 | 空间 | 屏 | 状态(夹具需求) | 已测 | 未测 | 节点 | 比对行 | 「改」 | 缺 | 多 | 折叠 | 过门(已记录) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 同步页 `sync-page` | 13 | 46 | 13 | 0 | 170 | 691 | **642** | 27 | 22 | 385 | 0/0 |
| 2 | 首页 `home-page` | 7 | 36 | 7 | 0 | 136 | 2394 | **2375** | 16 | 3 | 656 | 1/1 |
| 3 | 环境页 `environment-page` | 12 | 13 | 4 | 8 | 0 | 0 | **922** | 20 | 12 | 458 | 0/0 |
| 4 | 产物库 `library-page` | 6 | 20 | 6 | 0 | 96 | 607 | **589** | 7 | 11 | 314 | 2/2 |
| 5 | 三页 `three-pages` | 7 | 16 | 0 | 7 | 0 | 0 | **0** | 0 | 0 | 0 | 0/0 |
| 6 | 市场/聊天 `market-chat` | 12 | 66 | 0 | 12 | 0 | 0 | **0** | 0 | 0 | 0 | 0/0 |
| — | **合计** | **57** | **197** | **30** | **27** | **402** | **3692** | **4528** | **70** | **48** | **1813** | **3/3** |

## 二、逐屏明细

| 空间 | 屏 | 状态 | 夹具 | 节点 | 比对行 | 「改」 | 缺 | 多 | 折叠 | 门(compare_design) | 源文件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 同步页 | `sync-autosync` | 3 | ⚠️ 映射无 impl | 12 | 11 | **9** | 1 | 1 | 9 | — | style-diff-sync-autosync.json @20:22 |
| 同步页 | `sync-banners` | 1 | ✅ | 12 | 14 | **13** | 1 | 0 | 13 | — | g11-sync-banners.json @20:30 |
| 同步页 | `sync-channel-config` | 6 | ✅ | 18 | 13 | **6** | 7 | 0 | 6 | — | g11-sync-channel-config.json @20:30 |
| 同步页 | `sync-channel-menu` | 1 | ✅ | 12 | 56 | **52** | 0 | 4 | 46 | — | g11-sync-channel-menu.json @20:30 |
| 同步页 | `sync-confirm` | 3 | ✅ | 12 | 32 | **27** | 4 | 1 | 11 | — | g11-sync-confirm.json @20:30 |
| 同步页 | `sync-conflict` | 3 | ✅ | 12 | 46 | **41** | 4 | 1 | 16 | — | g11-sync-conflict.json @20:30 |
| 同步页 | `sync-diff` | 1 | ✅ | 12 | 90 | **88** | 1 | 1 | 34 | — | g11-sync-diff.json @20:30 |
| 同步页 | `sync-main` | 8 | ✅ | 12 | 102 | **97** | 1 | 4 | 66 | — | g11-sync-main.json @20:30 |
| 同步页 | `sync-push-preview` | 1 | ⚠️ 映射无 impl | 12 | 2 | **0** | 2 | 0 | 0 | — | style-diff-sync-push-preview.json @20:22 |
| 同步页 | `sync-restore` | 5 | ✅ | 12 | 75 | **70** | 1 | 4 | 63 | — | g11-sync-restore.json @20:30 |
| 同步页 | `sync-settings` | 5 | ✅ | 20 | 157 | **152** | 5 | 0 | 40 | — | g11-sync-settings.json @20:30 |
| 同步页 | `sync-v2-tasks` | 6 | ✅ | 12 | 37 | **35** | 0 | 2 | 35 | — | g11-sync-v2-tasks.json @20:30 |
| 同步页 | `sync-workdir` | 3 | ✅ | 12 | 56 | **52** | 0 | 4 | 46 | — | g11-sync-workdir.json @20:30 |
| 首页 | `export` | 7 | ✅ | 29 | 440 | **436** | 4 | 0 | 110 | — | style-diff-batch2-export.json @20:10 |
| 首页 | `foreign` | 5 | ✅ | 23 | 397 | **395** | 2 | 0 | 113 | — | style-diff-batch2-foreign.json @20:10 |
| 首页 | `home` | 9 | ✅ | 20 | 531 | **531** | 0 | 0 | 118 | 2.4% | style-diff-home.json @19:29 |
| 首页 | `import-detail` | 3 | ✅ | 22 | 142 | **139** | 3 | 0 | 79 | — | style-diff-import-detail.json @20:46 |
| 首页 | `import` | 6 | ✅ | 19 | 92 | **90** | 2 | 0 | 43 | — | style-diff-batch2-import.json @20:10 |
| 首页 | `picker` | 3 | ✅ | 14 | 447 | **441** | 4 | 2 | 110 | — | style-diff-picker.json @19:31 |
| 首页 | `schedule` | 3 | ✅ | 9 | 345 | **343** | 1 | 1 | 83 | — | style-diff-schedule.json @19:29 |
| 环境页 | `env-cleanup` | 2 | ✅ | — | — | **65** | 3 | 0 | 65 | — | env-all-env-cleanup.md（仅 md） @19:46 |
| 环境页 | `env-health-attention` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-health` | 1 | ✅ | — | — | **102** | 6 | 3 | 79 | — | env-all-env-health.md（仅 md） @19:46 |
| 环境页 | `env-incident-drawer` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-profile-drawer` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-profiles` | 1 | ✅ | — | — | **471** | 4 | 2 | 183 | — | env-all-env-profiles.md（仅 md） @19:46 |
| 环境页 | `env-repair-layout` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-repair-sessions` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-repair` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-rollback-preview` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-rollback` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 环境页 | `env-space` | 1 | ✅ | — | — | **284** | 7 | 7 | 131 | — | env-all-env-space.md（仅 md） @19:46 |
| 产物库 | `library-consult` | 2 | ✅ | 17 | 149 | **148** | 0 | 1 | 95 | — | style-diff-consult.json @19:21 |
| 产物库 | `library-delete` | 2 | ✅ | 10 | 44 | **44** | 0 | 0 | 44 | 7.7% | style-diff-delete.json @19:22 |
| 产物库 | `library-inspect` | 2 | ✅ | 18 | 250 | **240** | 2 | 8 | 91 | — | style-diff-inspect.json @19:21 |
| 产物库 | `library-pull` | 3 | ✅ | 12 | 60 | **59** | 0 | 1 | 59 | — | style-diff-pull.json @19:22 |
| 产物库 | `library-restore` | 3 | ✅ | 13 | 104 | **98** | 5 | 1 | 25 | — | style-diff-restore.json @19:26 |
| 产物库 | `library` | 8 | ✅ | 26 | 0 | **0** | 0 | 0 | 0 | 0.7% | style-diff-library.json @19:20 |
| 三页 | `about-release-notes` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 三页 | `about-update` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 三页 | `about` | 4 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 三页 | `activity-cancel` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 三页 | `activity` | 4 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 三页 | `history` | 4 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 三页 | `home-recent-runs` | 1 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `chat-entry` | 6 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `chat-rollback-diff` | 4 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `chat-rollback-preview-dark` | 5 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `chat-rollback-preview` | 5 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-browse-dark` | 5 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-browse` | 5 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-detail-dark` | 8 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-detail` | 8 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-dialogs` | 4 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-install` | 3 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-myconfigs` | 7 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |
| 市场/聊天 | `market-upload` | 6 | ❌ 无映射 | — | — | — | — | — | — | — | （无实测） |

## 三、收益聚合 A（跨空间）：属性 × 偏离方向

> 排序按**声明数（decls）**——这才是「要改几条 CSS」。`design>impl` = 稿的值比实现大。列影响 ≥2 屏或声明 ≥5 条的类。

| # | 属性 | 方向 | 声明数 | 涉及屏 | 涉及组件 | 实例条数 | 样例（组件 / 稿 → 实现 / 实例数） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `color` | enum | **71** | 24 | 60 | 309 | 分区勾选框 rgb(91, 96, 104) → rgb(255, 255, 255)（17）；树行 rgb(15, 17, 21) → rgb(97, 102, 107)（13）；树行计数·体积 rgb(91, 96, 104) → rgb(129, 133, 140)（13） |
| 2 | `font-size` | design>impl | **70** | 21 | 70 | 314 | 分区名 13px → 12.5px（17）；树行计数·体积 12px → 11px（13）；活动行 12.5px → 12px（12） |
| 3 | `line-height` | design<impl | **59** | 21 | 59 | 277 | 分区行 19.5px → 21px（17）；分区名 19.5px → 21px（17）；等宽路径 18.75px → 21px（13） |
| 4 | `padding-left` | design>impl | **33** | 12 | 32 | 121 | 分区行 12px → 0px（17）；活动行 14px → 10px（12）；导出·分区行 14px → 0px（11） |
| 5 | `border-top-color` | enum | **32** | 17 | 30 | 101 | 分区行 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（14）；活动行 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（11）；导出·分区行 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（10） |
| 6 | `padding-right` | design>impl | **32** | 12 | 32 | 118 | 分区行 12px → 0px（17）；树行 12px → 0px（13）；活动行 14px → 10px（12） |
| 7 | `border-bottom-color` | enum | **28** | 18 | 27 | 74 | 活动行 rgb(15, 17, 21) → rgb(0, 0, 0 / 0.1)（11）；导出·分区行 rgb(15, 17, 21) → rgb(0, 0, 0 / 0.1)（9）；外部来源·来源行 rgb(15, 17, 21) → rgb(0, 0, 0 / 0.04)（8） |
| 8 | `width` | design<impl | **26** | 11 | 15 | 60 | 分区勾选框 14px → 16px（17）；复选框 14px → 16px（12）；选边按钮 72px → 229px（4） |
| 9 | `height` | design>impl | **25** | 12 | 24 | 49 | 查看·行前点 5px → 3px（5）；弹窗底栏 32px → 28px（4）；弹窗底栏按钮 32px → 28px（4） |
| 10 | `overflow` | enum | **24** | 16 | 24 | 97 | 复选框 hidden → visible（14）；等宽路径 hidden → visible（13）；树行名 hidden → visible（12） |
| 11 | `background-color` | enum | **23** | 16 | 15 | 65 | 状态徽章 rgb(0, 0, 0 / 0) → rgb(143, 84, 6 / 0.1)（10）；状态徽章 rgb(0, 0, 0 / 0) → rgb(21, 122, 70 / 0.1)（10）；外部来源·来源行 rgb(0, 0, 0 / 0) → rgb(255, 255, 255)（8） |
| 12 | `width` | design>impl | **23** | 10 | 20 | 41 | 外部来源·来源行 560px → 540px（8）；查看·行前点 5px → 3px（5）；弹窗底栏按钮 56px → 46px（4） |
| 13 | `border-left-color` | enum | **22** | 17 | 21 | 44 | 外部来源·来源行 rgb(15, 17, 21) → rgb(0, 0, 0 / 0.04)（8）；卡容器 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（7）；状态段 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（4） |
| 14 | `border-top-left-radius` | design>impl | **22** | 16 | 21 | 38 | 卡容器 16px → 12px（7）；弹窗底栏按钮 12px → 8px（4）；工具条次按钮 12px → 8px（3） |
| 15 | `border-top-right-radius` | design>impl | **22** | 16 | 21 | 38 | 卡容器 16px → 12px（7）；弹窗底栏按钮 12px → 8px（4）；工具条次按钮 12px → 8px（3） |
| 16 | `border-bottom-right-radius` | design>impl | **22** | 16 | 21 | 38 | 卡容器 16px → 12px（7）；弹窗底栏按钮 12px → 8px（4）；工具条次按钮 12px → 8px（3） |
| 17 | `border-bottom-left-radius` | design>impl | **22** | 16 | 21 | 38 | 卡容器 16px → 12px（7）；弹窗底栏按钮 12px → 8px（4）；工具条次按钮 12px → 8px（3） |
| 18 | `border-right-color` | enum | **21** | 17 | 20 | 40 | 外部来源·来源行 rgb(15, 17, 21) → rgb(0, 0, 0 / 0.04)（8）；卡容器 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（7）；查看·分组卡 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（3） |
| 19 | `line-height` | design>impl | **21** | 14 | 21 | 109 | 活动行 18.75px → 18px（12）；活动时间 18px → 16.5px（12）；活动动作 18.75px → 16.5px（12） |
| 20 | `white-space` | enum | **20** | 18 | 20 | 121 | 状态徽章 normal → nowrap（13）；树行计数·体积 normal → nowrap（13）；活动结果列 nowrap → normal（12） |
| 21 | `display` | enum | **19** | 18 | 18 | 45 | 导出·分区行 flex → grid（11）；页面栅格 grid → flex（8）；树分组标题 flex → block（4） |
| 22 | `font-family` | enum | **19** | 15 | 19 | 140 | 复选框 -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif → arial（14）；等宽路径 sf mono,jetbrains mono,fira code,consolas,menlo,monospace → ui-monospace,sfmono-regular,menlo,consolas,monospace（13）；活动时间 -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif → ui-monospace,sfmono-regular,menlo,consolas,monospace（12） |
| 23 | `font-weight` | design<impl | **18** | 14 | 18 | 79 | 分区名 400 → 500（17）；树行名 400 → 500（12）；等宽路径 400 → 600（11） |
| 24 | `padding-top` | design<impl | **18** | 14 | 18 | 78 | 分区行 0px → 4px（17）；树行 0px → 4px（13）；活动行 7px → 10px（12） |
| 25 | `row-gap` | enum | **17** | 14 | 17 | 39 | 活动结果列 4px → normal（12）；弹窗正文 12px → normal（5）；树分组标题 normal → 6px（4） |
| 26 | `column-gap` | enum | **17** | 14 | 17 | 39 | 活动结果列 4px → normal（12）；弹窗正文 12px → normal（5）；树分组标题 normal → 6px（4） |
| 27 | `padding-bottom` | design<impl | **17** | 13 | 17 | 82 | 分区行 0px → 4px（17）；树行 0px → 4px（13）；活动行 7px → 10px（12） |
| 28 | `padding-top` | design>impl | **15** | 16 | 15 | 40 | 导出·分区行 6px → 4px（11）；页面栅格 10px → 0px（8）；分组头 8px → 0px（5） |
| 29 | `border-top-width` | design>impl | **15** | 11 | 15 | 69 | 分区行 1px → 0px（14）；活动行 1px → 0px（11）；导出·分区行 1px → 0px（10） |
| 30 | `height` | design<impl | **14** | 10 | 12 | 48 | 分区勾选框 14px → 16px（17）；复选框 14px → 16px（12）；外部来源·来源行 32px → 56.5px（8） |
| 31 | `align-items` | enum | **13** | 16 | 13 | 37 | 外部来源·来源行 center → flow-start（8）；页头行 flow-start → center（7）；弹窗底栏 normal → center（4） |
| 32 | `font-size` | design<impl | **13** | 8 | 13 | 75 | 分区行 13px → 14px（17）；复选框 13px → 13.3333px（14）；外部来源·来源行 13px → 13.3333px（8） |
| 33 | `padding-bottom` | design>impl | **13** | 8 | 13 | 29 | 导出·分区行 6px → 4px（11）；分组头 8px → 0px（5）；查看·组头 8px → 0px（3） |
| 34 | `row-gap` | design>impl | **12** | 16 | 12 | 77 | 分区行 10px → 4px（17）；树行 8px → 4px（13）；导出·分区行 12px → 10px（11） |
| 35 | `column-gap` | design>impl | **11** | 15 | 11 | 76 | 分区行 10px → 4px（17）；树行 8px → 4px（13）；导出·分区行 12px → 10px（11） |
| 36 | `flex-wrap` | enum | **10** | 17 | 10 | 20 | 页头行 nowrap → wrap（7）；弹窗底栏 nowrap → wrap（4）；选边按钮组 wrap → nowrap（2） |
| 37 | `padding-right` | design<impl | **9** | 15 | 9 | 40 | 状态徽章 0px → 6px（21）；卡容器 0px → 12px（7）；状态段 7px → 8px（4） |
| 38 | `padding-left` | design<impl | **9** | 15 | 9 | 40 | 状态徽章 0px → 6px（21）；卡容器 0px → 12px（7）；状态段 7px → 8px（4） |
| 39 | `flex-direction` | enum | **9** | 14 | 9 | 18 | 页面栅格 row → column（8）；导出·字段 row → column（2）；冲突卡 column → row（2） |
| 40 | `letter-spacing` | enum | **9** | 11 | 9 | 22 | 卡标题 normal → 0.22px（4）；树分组标题 0.24px → normal（4）；分组名 normal → 0.22px（4） |
| 41 | `text-overflow` | enum | **8** | 10 | 8 | 57 | 等宽路径 ellipsis → clip（13）；树行名 ellipsis → clip（12）；导出·分区名 clip → ellipsis（11） |
| 42 | `row-gap` | design<impl | **8** | 6 | 8 | 19 | 分组头 6px → 8px（5）；状态段 5px → 6px（4）；查看·组头 6px → 8px（3） |
| 43 | `column-gap` | design<impl | **8** | 6 | 8 | 19 | 分组头 6px → 8px（5）；状态段 5px → 6px（4）；查看·组头 6px → 8px（3） |
| 44 | `justify-content` | enum | **7** | 13 | 7 | 26 | 导出·分区行 space-between → normal（11）；页头行 space-between → normal（7）；设置行 normal → space-between（3） |
| 45 | `border-bottom-width` | design>impl | **7** | 7 | 7 | 12 | 查看·分组卡 1px → 0px（3）；查看·组头 1px → 0px（3）；卡容器 1px → 0px（2） |
| 46 | `border-right-width` | design>impl | **6** | 7 | 6 | 9 | 查看·分组卡 1px → 0px（3）；卡容器 1px → 0px（2）；设置弹窗壳 1px → 0px（1） |
| 47 | `border-left-width` | design>impl | **6** | 7 | 6 | 9 | 查看·分组卡 1px → 0px（3）；卡容器 1px → 0px（2）；设置弹窗壳 1px → 0px（1） |
| 48 | `border-bottom-width` | design<impl | **6** | 5 | 6 | 34 | 活动行 0px → 1px（11）；导出·分区行 0px → 1px（9）；外部来源·来源行 0px → 1px（8） |
| 49 | `border-top-left-radius` | design<impl | **5** | 12 | 5 | 34 | 状态徽章 0px → 5px（21）；外部来源·来源行 0px → 12px（8）；查看·组计数 4px → 5px（3） |
| 50 | `border-top-right-radius` | design<impl | **5** | 12 | 5 | 34 | 状态徽章 0px → 5px（21）；外部来源·来源行 0px → 12px（8）；查看·组计数 4px → 5px（3） |
| 51 | `border-bottom-right-radius` | design<impl | **5** | 12 | 5 | 34 | 状态徽章 0px → 5px（21）；外部来源·来源行 0px → 12px（8）；查看·组计数 4px → 5px（3） |
| 52 | `border-bottom-left-radius` | design<impl | **5** | 12 | 5 | 34 | 状态徽章 0px → 5px（21）；外部来源·来源行 0px → 12px（8）；查看·组计数 4px → 5px（3） |
| 53 | `font-weight` | design>impl | **5** | 6 | 5 | 27 | 导出·分区名 500 → 400（11）；状态徽章 500 → 400（8）；树分组标题 600 → 400（4） |
| 54 | `box-shadow` | enum | **4** | 8 | 4 | 8 | 弹窗 rgba(0, 0, 0, 0.28) 0px 24px 64px 0px → color(srgb 0.0588235 0.0666667 0.0823529 / 0.28) 0px 24px 64px 0px（5）；设置弹窗壳 rgba(0, 0, 0, 0.28) 0px 24px 64px 0px → rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px（1）；弹窗卡片 rgba(0, 0, 0, 0.28) 0px 24px 64px 0px → rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px（1） |
| 55 | `opacity` | design>impl | **4** | 4 | 4 | 8 | 查看·行前点 1 → 0.55（5）；外部来源·动作按钮 1 → 0.4（1）；决策页主按钮 1 → 0.4（1） |
| 56 | `line-height` | enum | **4** | 3 | 4 | 32 | 复选框 19.5px → normal（14）；外部来源·来源行 19.5px → normal（8）；外部来源·来源名 19.5px → normal（8） |
| 57 | `border-top-width` | design<impl | **3** | 3 | 3 | 3 | 外部来源·来源行 0px → 1px（1）；咨询·建议横幅 0px → 1px（1）；选择器页脚合计 0px → 1px（1） |
| 58 | `border-right-width` | design<impl | **2** | 2 | 2 | 9 | 外部来源·来源行 0px → 1px（8）；咨询·建议横幅 0px → 1px（1） |
| 59 | `border-left-width` | design<impl | **2** | 2 | 2 | 9 | 外部来源·来源行 0px → 1px（8）；咨询·建议横幅 0px → 1px（1） |

## 三b、收益聚合 A′（同步页专表：642 条「改」的收敛路径）

| # | 属性 | 方向 | 声明数 | 涉及屏 | 涉及组件 | 实例条数 | 样例（组件 / 稿 → 实现 / 实例数） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `color` | enum | **12** | 12 | 8 | 53 | 状态徽章 rgb(91, 96, 104) → rgb(143, 84, 6)（10）；复选框 rgb(65, 118, 230) → rgb(255, 255, 255)（10） |
| 2 | `font-size` | design>impl | **7** | 9 | 7 | 30 | 等宽路径 12.5px → 12px（11）；页副标题 13px → 11px（7） |
| 3 | `display` | enum | **4** | 10 | 4 | 12 | 页面栅格 grid → flex（8）；卡容器 block → flex（2） |
| 4 | `line-height` | design<impl | **4** | 9 | 4 | 24 | 等宽路径 18.75px → 21px（13）；页副标题 19.5px → 21px（7） |
| 5 | `background-color` | enum | **4** | 9 | 2 | 23 | 状态徽章 rgb(0, 0, 0 / 0) → rgb(143, 84, 6 / 0.1)（10）；状态徽章 rgb(0, 0, 0 / 0) → rgb(21, 122, 70 / 0.1)（10） |
| 6 | `overflow` | enum | **4** | 7 | 4 | 35 | 复选框 hidden → visible（14）；等宽路径 hidden → visible（13） |
| 7 | `border-top-color` | enum | **4** | 6 | 3 | 10 | 卡容器 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（5）；卡容器 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（2） |
| 8 | `border-bottom-color` | enum | **4** | 6 | 3 | 10 | 卡容器 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（5）；卡容器 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（2） |
| 9 | `row-gap` | design>impl | **3** | 9 | 3 | 18 | 页面栅格 12px → 10px（8）；页头行 12px → 8px（7） |
| 10 | `column-gap` | design>impl | **3** | 9 | 3 | 18 | 页面栅格 12px → 10px（8）；页头行 12px → 8px（7） |
| 11 | `font-weight` | design<impl | **3** | 6 | 3 | 16 | 等宽路径 400 → 600（11）；卡标题 600 → 700（4） |
| 12 | `border-right-color` | enum | **3** | 6 | 2 | 8 | 卡容器 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（5）；卡容器 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（2） |
| 13 | `border-left-color` | enum | **3** | 6 | 2 | 8 | 卡容器 rgb(0, 0, 0 / 0.12) → rgb(0, 0, 0 / 0.04)（5）；卡容器 rgb(0, 0, 0 / 0.12) → rgb(15, 17, 21)（2） |
| 14 | `border-top-width` | design>impl | **3** | 3 | 3 | 5 | 卡容器 1px → 0px（2）；设置行 1px → 0px（2） |
| 15 | `padding-right` | design<impl | **2** | 9 | 2 | 26 | 状态徽章 0px → 6px（21）；卡容器 0px → 12px（5） |
| 16 | `padding-left` | design<impl | **2** | 9 | 2 | 26 | 状态徽章 0px → 6px（21）；卡容器 0px → 12px（5） |
| 17 | `flex-direction` | enum | **2** | 9 | 2 | 9 | 页面栅格 row → column（8）；表单行 row → column（1） |
| 18 | `white-space` | enum | **2** | 8 | 2 | 15 | 状态徽章 normal → nowrap（13）；等宽路径 nowrap → normal（2） |
| 19 | `justify-content` | enum | **2** | 8 | 2 | 10 | 页头行 space-between → normal（7）；设置行 normal → space-between（3） |
| 20 | `align-items` | enum | **2** | 7 | 2 | 9 | 页头行 flow-start → center（7）；卡容器 normal → baseline（2） |

## 三c、同步页第一批批量活（声明级，按「一改带动几屏×几条」排序）

> 这是给施工用的最短路径：一条 CSS 声明一条活，`实现选择器` 直接可在 `config-manager.module.css` 里 grep。

| # | 组件 | 实现选择器（去掉 [n]） | 属性 | 稿值 | 当前值 | 影响屏 | 一次消掉 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 状态徽章 `sync-badge` | `[class*="badge"]` | `padding-right` | 0px | 6px | **9** | 21 条 |
| 2 | 状态徽章 `sync-badge` | `[class*="badge"]` | `padding-left` | 0px | 6px | **9** | 21 条 |
| 3 | 状态徽章 `sync-badge` | `[class*="badge"]` | `border-top-left-radius` | 0px | 5px | **9** | 21 条 |
| 4 | 状态徽章 `sync-badge` | `[class*="badge"]` | `border-top-right-radius` | 0px | 5px | **9** | 21 条 |
| 5 | 状态徽章 `sync-badge` | `[class*="badge"]` | `border-bottom-right-radius` | 0px | 5px | **9** | 21 条 |
| 6 | 状态徽章 `sync-badge` | `[class*="badge"]` | `border-bottom-left-radius` | 0px | 5px | **9** | 21 条 |
| 7 | 状态徽章 `sync-badge` | `[class*="badge"]` | `white-space` | normal | nowrap | **7** | 13 条 |
| 8 | 状态徽章 `sync-badge` | `[class*="badge"]` | `color` | rgb(91, 96, 104) | rgb(143, 84, 6) | **9** | 10 条 |
| 9 | 状态徽章 `sync-badge` | `[class*="badge"]` | `background-color` | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | **9** | 10 条 |
| 10 | 等宽路径 `sync-file` | `[class*="mono"]` | `line-height` | 18.75px | 21px | **5** | 13 条 |
| 11 | 等宽路径 `sync-file` | `[class*="mono"]` | `overflow` | hidden | visible | **5** | 13 条 |
| 12 | 等宽路径 `sync-file` | `[class*="mono"]` | `font-family` | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | **5** | 13 条 |
| 13 | 等宽路径 `sync-file` | `[class*="mono"]` | `text-overflow` | ellipsis | clip | **5** | 13 条 |
| 14 | 页面栅格 `sync-page` | `[class*="viewBody"]` | `display` | grid | flex | **8** | 8 条 |
| 15 | 页面栅格 `sync-page` | `[class*="viewBody"]` | `row-gap` | 12px | 10px | **8** | 8 条 |
| 16 | 页面栅格 `sync-page` | `[class*="viewBody"]` | `column-gap` | 12px | 10px | **8** | 8 条 |
| 17 | 页面栅格 `sync-page` | `[class*="viewBody"]` | `flex-direction` | row | column | **8** | 8 条 |
| 18 | 页面栅格 `sync-page` | `[class*="viewBody"]` | `padding-top` | 10px | 0px | **8** | 8 条 |
| 19 | 等宽路径 `sync-file` | `[class*="mono"]` | `font-size` | 12.5px | 12px | **5** | 11 条 |
| 20 | 等宽路径 `sync-file` | `[class*="mono"]` | `font-weight` | 400 | 600 | **5** | 11 条 |

## 四、收益聚合 B：组件（改一个组件带动几屏）

| # | 组件 id | 标签 | 涉及屏 | 涉及属性 | 实例条数 | 空间 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `sync-badge` | 状态徽章 | **9** | 10 | 189 | sync-page |
| 2 | `sync-page` | 页面栅格 | **8** | 5 | 40 | sync-page |
| 3 | `sync-card` | 卡容器 | **7** | 23 | 129 | sync-page, home-page |
| 4 | `sync-head` | 页头行 | **7** | 5 | 35 | sync-page |
| 5 | `sync-meta` | 页副标题 | **7** | 3 | 21 | sync-page |
| 6 | `sync-file` | 等宽路径 | **5** | 8 | 78 | sync-page |
| 7 | `dlg.root` | 弹窗 | **5** | 2 | 10 | library-page |
| 8 | `dlg.body` | 弹窗正文 | **5** | 2 | 10 | library-page |
| 9 | `dlg.head` | 弹窗头 | **5** | 1 | 5 | library-page |
| 10 | `dlg.footBtn` | 弹窗底栏按钮 | **4** | 12 | 42 | library-page |
| 11 | `sync-card-title` | 卡标题 | **4** | 5 | 20 | sync-page |
| 12 | `dlg.foot` | 弹窗底栏 | **4** | 4 | 16 | library-page |
| 13 | `sync-title` | 页标题 | **3** | 4 | 12 | home-page |
| 14 | `hp.fRow` | 外部来源·来源行 | **1** | 26 | 201 | home-page |
| 15 | `hp.secRow` | 分区行 | **1** | 10 | 164 | home-page |
| 16 | `hp.xRow` | 导出·分区行 | **1** | 14 | 148 | home-page |
| 17 | `hp.trow` | 树行 | **1** | 10 | 120 | home-page |
| 18 | `hp.row` | 活动行 | **1** | 10 | 116 | home-page |
| 19 | `sync-set-check` | 复选框 | **1** | 7 | 98 | sync-page |
| 20 | `hp.xName` | 导出·分区名 | **1** | 8 | 88 | home-page |

## 五、完全无法测的 27 屏（无映射 ⇒ 无夹具 ⇒ style-diff 跑不起来）

- **无映射** 27 屏：environment-page/env-health-attention、environment-page/env-incident-drawer、environment-page/env-profile-drawer、environment-page/env-repair-layout、environment-page/env-repair-sessions、environment-page/env-repair、environment-page/env-rollback-preview、environment-page/env-rollback、three-pages/about-release-notes、three-pages/about-update、three-pages/about、three-pages/activity-cancel、three-pages/activity、three-pages/history、three-pages/home-recent-runs、market-chat/chat-entry、market-chat/chat-rollback-diff、market-chat/chat-rollback-preview-dark、market-chat/chat-rollback-preview、market-chat/market-browse-dark、market-chat/market-browse、market-chat/market-detail-dark、market-chat/market-detail、market-chat/market-dialogs、market-chat/market-install、market-chat/market-myconfigs、market-chat/market-upload
- **有映射但 impl=null** 0 屏：—

## 七、自动结论（全部由上面实测数字生成，不含估算）

1. 57 屏里**只有 30 屏能测**（53%），27 屏连映射都没有。
2. 能测的 30 屏合计 **4528 条「改」**，折叠到声明级 **1813 条**。
3. 声明级最集中的三类：`color`（71 声明 / 24 屏）、`font-size`（70 声明 / 21 屏）、`line-height`（59 声明 / 21 屏）。
4. 组件级最高杠杆：`sync-badge`（9 屏 / 189 条）、`sync-page`（8 屏 / 40 条）、`sync-card`（7 屏 / 129 条）。
5. **只有 3 屏有真实 `compare_design` 数字**（home-page/home 2.4%、library-page/library-delete 7.7%、library-page/library 0.7%）；其余屏的「门」列只能是 `—`，拿「改」条数换算百分比属伪造。

## 八、读这张表要守的六条（结论口径，不随数据变）

1. **「改」条数不是还原度。** `home` 有 531 条「改」却是历史 2.4% 像素差 —— 逐属性比对会把「内容/结构不同导致选到不同元素」也算成差异（实例级）。它只能看**同一屏的收敛趋势**，不能换算成百分比。
2. **同步页 642 条「改」一个像素门都没有。** 该空间从未跑过 `compare_design`，所以「离 10% 还有多远」目前无数据，只有条数。
3. **不可测的 27 屏是当前真正的瓶颈。** `three-pages` 7 屏、`market-chat` 12 屏在 `style-map.json` 里连条目都没有，环境页 8 屏也没有 —— 这些屏谁去写 CSS 都没有反馈信号。
4. **夜里数字在被并发改写。** 本轮首跑 4393 条，8 分钟后 4528 条（`style-diff-import-detail.json` 21:46 由 4 条变 135 条）。逐屏「源文件 @HH:MM」是归属依据，引用时把时间一起报。
5. **环境页 4 屏只有 md 没有 json**，明细缺失，无法进声明级聚合；要让它们进施工表，得重跑一次带 `--json`。
6. **施工按声明走、不按屏走。** 表三c 的 20 条覆盖了同步页绝大多数实例；先扫这些跨屏声明类（徽章内距/圆角、卡容器圆角/内距、等宽字体、勾选框尺寸），再回头处理单屏独有项。

## 九、本轮工具链基线（人工记录，不是脚本重跑）


| 项 | 结果 | 命令 | 时刻 |
| --- | --- | --- | --- |
| HEAD | `8d40febc` | `git rev-parse HEAD` | 21:43 |
| typecheck | **EXIT 0** | `npm run typecheck`（`tsc --noEmit`，无输出） | 21:43 |
| build | **EXIT 0** | `npm run build`（`lib/client.d.ts` 531.24 kB / 2055 ms；仅有 radix `use client` 指令告警，非错误） | 21:43 |

> 这两个 0 是 CSS 拆分 Step B 切 import 之前的基线：切完若出现非 0，就是切坏的。

