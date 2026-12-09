# style-diff · environment-page / env-space

- 设计稿：`.tmp/design/environment-page/env-space.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-space.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 34 条

**「改」165 行**（样式 147 / 尺寸 18），折叠成 **71 条待改声明** · 缺 10 · 多 5 · 文案 19 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 徽章 | 42 |
| 占用行 | 31 |
| 占用行·策略 | 15 |
| 占用行·大小 | 13 |
| 占用行·名称 | 12 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 卡片标签 | 10 |
| 清理勾选行 | 7 |
| 分段项·选中 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 卡片头行 | 3 |
| 清理勾选项 | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 占用行·名称 | font-size | 12.5px | 12px | 6 | `.p-du-name[0]` |
| 占用行·名称 | line-height | 18.75px | 21px | 6 | `.p-du-name[0]` |
| 占用行 | font-size | 13px | 14px | 6 | `.p-du[0]` |
| 占用行 | line-height | 19.5px | 21px | 6 | `.p-du[0]` |
| 占用行 | width | 266px | 534px | 6 | `.p-du[0]` |
| 占用行 | height | 18.75px | 21px | 6 | `.p-du[0]` |
| 占用行·大小 | font-size | 12.5px | 12px | 6 | `.p-du-size[0]` |
| 占用行·大小 | line-height | 18.75px | 21px | 6 | `.p-du-size[0]` |
| 徽章 | font-weight | 600 | 400 | 6 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 6 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 6 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 6 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 6 | `.ev-badge[0]` |
| 占用行·策略 | font-size | 12px | 11px | 5 | `.p-du-policy[0]` |
| 占用行·策略 | line-height | 18px | 21px | 5 | `.p-du-policy[0]` |
| 占用行·策略 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 5 | `.p-du-policy[0]` |
| 占用行 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.p-du[0]` |
| 卡片标签 | font-size | 12px | 11px | 3 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 3 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `.ev-label[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[0]` |
| 徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 2 | `.ev-badge[3]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 2 | `.ev-badge[3]` |
| 清理勾选行 | font-size | 13px | 14px | 1 | `.p-cleanbar` |
| 清理勾选行 | line-height | 19.5px | 21px | 1 | `.p-cleanbar` |
| 清理勾选行 | row-gap | 12px | 6px | 1 | `.p-cleanbar` |
| 清理勾选行 | column-gap | 12px | 6px | 1 | `.p-cleanbar` |
| 清理勾选行 | align-items | center | normal | 1 | `.p-cleanbar` |
| 清理勾选行 | flex-direction | row | column | 1 | `.p-cleanbar` |
| 清理勾选行 | flex-wrap | wrap | nowrap | 1 | `.p-cleanbar` |
| 清理勾选项 | line-height | 18.75px | 21px | 1 | `.ev-check` |
| 清理勾选项 | flex-wrap | nowrap | wrap | 1 | `.ev-check` |
| 占用行 | border-bottom-width | 0px | 1px | 1 | `.p-du[5]` |
| 占用行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 1 | `.p-du[5]` |
| 占用行·大小 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.p-du-size[5]` |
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
| 卡片头行 | font-size | 13px | 14px | 1 | `.ev-card-head` |
| 卡片头行 | line-height | 19.5px | 21px | 1 | `.ev-card-head` |
| 卡片头行 | align-items | center | baseline | 1 | `.ev-card-head` |
| 卡片标签 | white-space | normal | nowrap | 1 | `.ev-label[0]` |
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[2]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[2]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[0]` |
| 徽章 | width | 88.625px | 91.5156px | 1 | `.ev-badge[0]` |
| 徽章 | width | 48px | 60px | 1 | `.ev-badge[3]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(21, 122, 70) | 1 | `.ev-badge[4]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[4]` |
| 徽章 | width | 38.2188px | 60px | 1 | `.ev-badge[4]` |
| 徽章 | width | 41.8906px | 60px | 1 | `.ev-badge[5]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 盘上有什么 | 磁盘占用 | 1 | `.ev-label[0]` |
| 卡片标签 | 哪些会被带走 | 释放空间 | 1 | `.ev-label[2]` |
| 徽章 | 部分覆盖 | 可随时重建 | 1 | `.ev-badge[3]` |
| 徽章 | 114 MB | 可随时重建 | 1 | `.ev-badge[4]` |
| 徽章 | 248 MB | 可随时重建 | 1 | `.ev-badge[5]` |
| 占用行·名称 | 市场工作副本 | 市场缓存 | 1 | `.p-du-name[3]` |
| 占用行·名称 | 临时暂存 | 市场工作副本 | 1 | `.p-du-name[4]` |
| 占用行·名称 | 敏感文件镜像 | 临时暂存 | 1 | `.p-du-name[5]` |
| 占用行·大小 | 682 MB | 682.0 MB | 1 | `.p-du-size[0]` |
| 占用行·大小 | 1.9 GB | 1.90 GiB | 1 | `.p-du-size[1]` |
| 占用行·大小 | 412 MB | 412.0 MB | 1 | `.p-du-size[2]` |
| 占用行·大小 | 264 MB | 0 B | 1 | `.p-du-size[3]` |
| 占用行·大小 | 96.4 MB | 264.0 MB | 1 | `.p-du-size[4]` |
| 占用行·大小 | 未统计 | 96.4 MB | 1 | `.p-du-size[5]` |
| 占用行·策略 | 用户数据 / 安全网 | 用户数据 / 安全网（不自动清理） | 2 | `.p-du-policy[0]` |
| 占用行·策略 | 读不到 | 用户数据 / 安全网（不自动清理） | 1 | `.p-du-policy[2]` |
| 占用行·策略 | 需自行清理 | 用户数据 / 安全网（不自动清理） | 2 | `.p-du-policy[3]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-card` | `[class*="card"]:not([class*="diskUsageCard"]):not([class*="activityCard"]):not([class*="coverageCard"])` | 3 个 | 0 个 | 缺 |
| `.ev-card-head` | `[class*="groupHeader"]` | 3 | 1 | 缺 |
| `.ev-label` | `[class*="groupLabel"]` | 6 | 3 | 缺 |
| `.p-bucket` | `[class*="coverageCount"]` | 3 个 | 0 个 | 缺 |
| `.p-count-l` | `[class*="coverageCountLabel"]` | 3 个 | 0 个 | 缺 |
| `.p-count-v` | `[class*="coverageCountValue"]` | 3 个 | 0 个 | 缺 |
| `.ev-check` | `[class*="cleanupOption"]` | 2 | 1 | 缺 |
| `.ev-btn[data-variant="danger"]` | `button[class*="cleanupAction"]` | 1 个 | 0 个 | 缺 |
| `.p-sub` | `[class*="legacyBlock"]` | 1 个 | 0 个 | 缺 |
| `.p-subline` | `[class*="duSubline"]` | 2 个 | 0 个 | 缺 |
| `.ev-badge` | `[class*="badge"]` | 6 | 9 | 多 |
| `.p-du` | `[class*="duRow"]:not([class*="duRowName"]):not([class*="duRowSize"]):not([class*="duRowPolicy"]):not([class*="duRowNote"])` | 6 | 14 | 多 |
| `.p-du-name` | `[class*="duRowName"]` | 6 | 14 | 多 |
| `.p-du-size` | `[class*="duRowSize"]` | 6 | 14 | 多 |
| `.p-du-policy` | `[class*="duRowPolicy"]` | 5 | 7 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- env.card: 实现侧 0 命中 [class*="card"]:not([class*="diskUsageCard"]):not([class*="activityCard"]):not([class*="coverageCard"]) —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：du.total .p-du + .p-du-name:first-of-type（映射表要改）
- cov.count: 实现侧 0 命中 [class*="coverageCount"] —— 要么元素缺失，要么选择器要改
- cov.label: 实现侧 0 命中 [class*="coverageCountLabel"] —— 要么元素缺失，要么选择器要改
- cov.value: 实现侧 0 命中 [class*="coverageCountValue"] —— 要么元素缺失，要么选择器要改
- clean.action: 实现侧 0 命中 button[class*="cleanupAction"] —— 要么元素缺失，要么选择器要改
- sub.block: 实现侧 0 命中 [class*="legacyBlock"] —— 要么元素缺失，要么选择器要改
- sub.line: 实现侧 0 命中 [class*="duSubline"] —— 要么元素缺失，要么选择器要改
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