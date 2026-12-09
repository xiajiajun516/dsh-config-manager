# style-diff · environment-page / env-repair-sessions

- 设计稿：`.tmp/design/environment-page/env-repair-sessions.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-repair-sessions.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 30 条

**「改」108 行**（样式 102 / 尺寸 6），折叠成 **83 条待改声明** · 缺 7 · 多 4 · 文案 8 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 徽章 | 32 |
| 体征条容器 | 19 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 卡片标签 | 7 |
| 体征计数·标签 | 7 |
| 分段项·选中 | 4 |
| 子页标题 | 4 |
| 体征计数·值 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 回滚卡·摘要行 | 3 |
| 子页头（修复/布局归位/会话体检/回滚点） | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 徽章 | font-weight | 600 | 400 | 4 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 卡片标签 | font-size | 12px | 11px | 2 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 2 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-label[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[1]` |
| 体征计数·值 | font-size | 12.5px | 14px | 2 | `.p-count-v[0]` |
| 体征计数·值 | line-height | 18.75px | 21px | 2 | `.p-count-v[0]` |
| 环境页根 | font-size | 13px | 14px | 1 | `.ev-body` |
| 环境页根 | line-height | 19.5px | 21px | 1 | `.ev-body` |
| 环境页根 | padding-right | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | padding-bottom | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | padding-left | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | row-gap | 12px | 10px | 1 | `.ev-body` |
| 环境页根 | column-gap | 12px | 10px | 1 | `.ev-body` |
| 环境页根 | overflow | auto | visible | 1 | `.ev-body` |
| 环境页根 | width | 542px | 562px | 1 | `.ev-body` |
| 环境页根 | height | 572px | 664px | 1 | `.ev-body` |
| 卡片标签 | white-space | normal | nowrap | 1 | `.ev-label[0]` |
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[0]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 回滚卡·摘要行 | font-weight | 400 | 600 | 1 | `.ev-card .ev-meta` |
| 回滚卡·摘要行 | line-height | 18px | 21px | 1 | `.ev-card .ev-meta` |
| 回滚卡·摘要行 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `.ev-card .ev-meta` |
| 徽章 | color | rgb(173, 33, 25) | rgb(21, 122, 70) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(173, 33, 25 / 0.08) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[0]` |
| 徽章 | width | 48px | 84px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(143, 84, 6) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(143, 84, 6 / 0.1) | 1 | `.ev-badge[1]` |
| 徽章 | width | 84px | 48px | 1 | `.ev-badge[1]` |
| 徽章 | color | rgb(91, 96, 104) | rgb(57, 103, 199) | 1 | `.ev-badge[2]` |
| 徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[2]` |
| 徽章 | padding-right | 2px | 6px | 1 | `.ev-badge[2]` |
| 徽章 | padding-left | 2px | 6px | 1 | `.ev-badge[2]` |
| 徽章 | width | 47.4375px | 48px | 1 | `.ev-badge[2]` |
| 徽章 | width | 72px | 144px | 1 | `.ev-badge[3]` |
| 子页头（修复/布局归位/会话体检/回滚点） | font-size | 13px | 14px | 1 | `.p-repairhead` |
| 子页头（修复/布局归位/会话体检/回滚点） | line-height | 19.5px | 21px | 1 | `.p-repairhead` |
| 子页标题 | font-size | 15px | 14px | 1 | `.p-repairhead h1` |
| 子页标题 | font-weight | 600 | 400 | 1 | `.p-repairhead h1` |
| 子页标题 | line-height | 22.5px | 21px | 1 | `.p-repairhead h1` |
| 子页标题 | letter-spacing | -0.15px | normal | 1 | `.p-repairhead h1` |
| 体征计数·标签 | font-size | 12px | 11px | 1 | `.p-count-l` |
| 体征计数·标签 | line-height | 18px | 21px | 1 | `.p-count-l` |
| 体征计数·标签 | color | rgb(91, 96, 104) | rgb(34, 197, 94) | 1 | `.p-count-l` |
| 体征计数·标签 | border-top-left-radius | 0px | 50% | 1 | `.p-count-l` |
| 体征计数·标签 | border-top-right-radius | 0px | 50% | 1 | `.p-count-l` |
| 体征计数·标签 | border-bottom-right-radius | 0px | 50% | 1 | `.p-count-l` |
| 体征计数·标签 | border-bottom-left-radius | 0px | 50% | 1 | `.p-count-l` |
| 体征条容器 | font-size | 13px | 14px | 1 | `.p-stats` |
| 体征条容器 | line-height | 19.5px | 21px | 1 | `.p-stats` |
| 体征条容器 | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 1 | `.p-stats` |
| 体征条容器 | padding-top | 8px | 0px | 1 | `.p-stats` |
| 体征条容器 | padding-right | 12px | 0px | 1 | `.p-stats` |
| 体征条容器 | padding-bottom | 8px | 0px | 1 | `.p-stats` |
| 体征条容器 | padding-left | 12px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-top-width | 1px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-right-width | 1px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-bottom-width | 1px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-left-width | 1px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.p-stats` |
| 体征条容器 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.p-stats` |
| 体征条容器 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.p-stats` |
| 体征条容器 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.p-stats` |
| 体征条容器 | border-top-left-radius | 8px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-top-right-radius | 8px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-bottom-right-radius | 8px | 0px | 1 | `.p-stats` |
| 体征条容器 | border-bottom-left-radius | 8px | 0px | 1 | `.p-stats` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 需要处理的会话 | 覆盖面体检 | 1 | `.ev-label[0]` |
| 卡片标签 | 怎么修 | 条目 | 1 | `.ev-label[1]` |
| 徽章 | 阻断启动 | 救援模式未开启 | 1 | `.ev-badge[0]` |
| 徽章 | 会话头读不出来 | 部分覆盖 | 1 | `.ev-badge[1]` |
| 徽章 | 还有 1 条 | 扫描只读 | 1 | `.ev-badge[2]` |
| 徽章 | 下次请求失败 | 磁盘已开启，本进程未生效 | 1 | `.ev-badge[3]` |
| 体征计数·值 | 128 | 救援模式 | 1 | `.p-count-v[0]` |
| 体征计数·值 | 3 | 会话体检 | 1 | `.p-count-v[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-label` | `[class*="groupLabel"]` | 3 | 2 | 缺 |
| `.ev-badge` | `[class*="badge"]` | 9 | 4 | 缺 |
| `.p-count` | `[class*="stat"]:not([class*="statRow"]):not([class*="status"])` | 5 个 | 0 个 | 缺 |
| `.p-count-l` | `[class*="statLabel"], [class*="stat"] span:first-child` | 5 | 1 | 缺 |
| `.p-count-v` | `[class*="stat"] strong` | 5 | 2 | 缺 |
| `.p-rows` | `[class*="snapshotList"]` | 1 个 | 0 个 | 缺 |
| `.p-rows .ev-row` | `[class*="snapshotRow"]:not([class*="snapshotRowHeader"]):not([class*="snapshotRowMain"]):not([class*="snapshotRowMeta"]):not([class*="snapshotRowName"]):not([class*="snapshotRowText"]):not([class*="snapshotRowFacts"])` | 3 个 | 0 个 | 缺 |
| `.ev-body` | `[class*="viewBody"]` | 1 | 2 | 多 |
| `.p-repairhead` | `[class*="sectionTitleRow"]` | 1 | 2 | 多 |
| `.p-repairhead h1` | `[class*="sectionTitle"]` | 1 | 6 | 多 |
| `.p-stats` | `[class*="statRow"]` | 1 | 2 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：inc.hint .ev-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：inc.btnGhost .p-dialog-acts .ev-btn[data-variant="ghost"]（映射表要改）
- sh.count: 实现侧 0 命中 [class*="stat"]:not([class*="statRow"]):not([class*="status"]) —— 要么元素缺失，要么选择器要改
- sh.rows: 实现侧 0 命中 [class*="snapshotList"] —— 要么元素缺失，要么选择器要改
- sh.row: 实现侧 0 命中 [class*="snapshotRow"]:not([class*="snapshotRowHeader"]):not([class*="snapshotRowMain"]):not([class*="snapshotRowMeta"]):not([class*="snapshotRowName"]):not([class*="snapshotRowText"]):not([class*="snapshotRowFacts"]) —— 要么元素缺失，要么选择器要改