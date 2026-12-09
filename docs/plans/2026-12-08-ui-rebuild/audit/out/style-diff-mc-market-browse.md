# style-diff · market-chat / market-browse

- 设计稿：`.tmp/design/market-chat/market-browse.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\market-browse.html`（视口 562×664）
- 映射表：`style-map.json` 381 条组件 / 本屏参与 24 条
- 稿声明状态：default:有数据 / filtered:分区筛选生效 / loading:读取中骨架 / empty:市场为空 / loadfail:目录读取失败
- 稿的 data-state：`default`（门控块 5 个 / 可见 1 个；可用态：[default,empty,filtered,loadfail,loading]）

**「改」379 行**（样式 370 / 尺寸 9），折叠成 **86 条待改声明** · 缺 0 · 多 1 · 文案 8 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 市场·徽章 | 246 |
| 市场·分段切换 | 36 |
| 市场·筛选下拉 | 36 |
| 市场·搜索框 | 17 |
| 市场·条目头 | 15 |
| 卡容器 | 10 |
| 市场·列表卡 | 10 |
| 市场·条目行 | 4 |
| 市场·条目描述 | 4 |
| 市场·筛选结果计数 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 市场·徽章 | font-weight | 500 | 400 | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | line-height | 15px | 18px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | padding-right | 8px | 6px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | padding-left | 8px | 6px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-top-left-radius | 999px | 5px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-top-right-radius | 999px | 5px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-bottom-right-radius | 999px | 5px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-bottom-left-radius | 999px | 5px | 26 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 17 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 17 | `[data-slot="main"] .mc-badge[0]` |
| 市场·条目头 | font-size | 14px | 12.5px | 5 | `[data-slot="main"] .mc-item-head[0]` |
| 市场·条目头 | row-gap | 6px | 8px | 5 | `[data-slot="main"] .mc-item-head[0]` |
| 市场·条目头 | column-gap | 6px | 8px | 5 | `[data-slot="main"] .mc-item-head[0]` |
| 市场·条目行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 4 | `[data-slot="main"] .mc-item[1]` |
| 市场·条目描述 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 4 | `[data-slot="main"] .mc-item-desc[0]` |
| 市场·筛选下拉 | font-size | 13px | 12.5px | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | line-height | 13px | 21px | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | padding-right | 10px | 8px | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | padding-left | 10px | 8px | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·筛选下拉 | height | 30px | 28px | 4 | `[data-slot="main"] .sy-select[0]` |
| 市场·徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 2 | `[data-slot="main"] .mc-badge[7]` |
| 市场·徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 2 | `[data-slot="main"] .mc-badge[7]` |
| 市场·分段切换 | line-height | 12.5px | 21px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | padding-right | 14px | 10px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | padding-left | 14px | 10px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-right-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-left-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-left-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-right-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-right-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-left-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | white-space | normal | nowrap | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | width | 80px | 70px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | height | 30px | 24px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·筛选结果计数 | padding-bottom | 10px | 6px | 1 | `[data-slot="main"] .mc-filter-meta` |
| 市场·列表卡 | padding-bottom | 10px | 0px | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·列表卡 | overflow | hidden | visible | 1 | `[data-slot="main"] .mc-list-card` |
| 市场·搜索框 | color | rgb(15, 17, 21) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | padding-right | 0px | 8px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | padding-left | 0px | 8px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-top-width | 0px | 1px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-right-width | 0px | 1px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-left-width | 0px | 1px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-top-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.16) | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-right-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.16) | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.16) | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-left-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.16) | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-top-left-radius | 0px | 8px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-top-right-radius | 0px | 8px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-bottom-right-radius | 0px | 8px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | border-bottom-left-radius | 0px | 8px | 1 | `[data-slot="main"] .mc-search` |
| 市场·搜索框 | height | 30px | 28px | 1 | `[data-slot="main"] .mc-search` |
| 市场·分段切换 | color | rgb(255, 255, 255) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | background-color | rgb(15, 17, 21) | rgb(255, 255, 255) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | box-shadow | none | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 市场·分段切换 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 市场·分段切换 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 市场·分段切换 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 市场·分段切换 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 卡容器 | padding-bottom | 10px | 0px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-card` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 市场·徽章 | 共 42 个条目 | 共 5 个条目 | 1 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | 前端 | frontend | 1 | `[data-slot="main"] .mc-badge[3]` |
| 市场·徽章 | 个人配置 | 官方配置 | 2 | `[data-slot="main"] .mc-badge[7]` |
| 市场·徽章 | 终端 | terminal | 1 | `[data-slot="main"] .mc-badge[8]` |
| 市场·徽章 | 技能 | skills | 1 | `[data-slot="main"] .mc-badge[13]` |
| 市场·徽章 | MCP | mcp | 1 | `[data-slot="main"] .mc-badge[18]` |
| 市场·徽章 | 写作 | writing | 1 | `[data-slot="main"] .mc-badge[23]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .mc-item-desc` | `[class*="marketItemDesc"]` | 4 | 5 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）