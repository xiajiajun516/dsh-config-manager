# style-diff · home-page / picker

- 设计稿：`.tmp/design/home-page/picker.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\picker.html`（视口 562×664）
- 映射表：`style-map.json` 408 条组件 / 本屏参与 26 条
- 稿声明状态：tree:树状 / search:搜索命中 / none:全不选
- 稿的 data-state：`tree`（门控块 3 个 / 可见 1 个；可用态：[none,search,tree]）

**「改」441 行**（样式 429 / 尺寸 12），折叠成 **110 条待改声明** · 缺 4 · 多 2 · 文案 28 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 树行 | 120 |
| 树分组标题 | 79 |
| 树行名 | 60 |
| 树分组名 | 54 |
| 树行计数·体积 | 52 |
| 选择器全选/全不选 | 20 |
| 选择器树 | 20 |
| 弹窗卡片 | 12 |
| 选择器搜索框 | 10 |
| 选择器页脚合计 | 6 |
| 选择器工具条 | 3 |
| 选择器已选计数 | 3 |
| 弹窗遮罩 | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 树行计数·体积 | font-size | 12px | 11px | 13 | `.hm-tmeta[0]` |
| 树行计数·体积 | line-height | 18px | 21px | 13 | `.hm-tmeta[0]` |
| 树行计数·体积 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 13 | `.hm-tmeta[0]` |
| 树行计数·体积 | white-space | normal | nowrap | 13 | `.hm-tmeta[0]` |
| 树行 | line-height | 18.75px | 21px | 13 | `.hm-trow[0]` |
| 树行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 13 | `.hm-trow[0]` |
| 树行 | padding-top | 0px | 4px | 13 | `.hm-trow[0]` |
| 树行 | padding-right | 12px | 0px | 13 | `.hm-trow[0]` |
| 树行 | padding-bottom | 0px | 4px | 13 | `.hm-trow[0]` |
| 树行 | row-gap | 8px | 4px | 13 | `.hm-trow[0]` |
| 树行 | column-gap | 8px | 4px | 13 | `.hm-trow[0]` |
| 树行名 | font-weight | 400 | 500 | 12 | `.hm-tname[0]` |
| 树行名 | line-height | 18.75px | 21px | 12 | `.hm-tname[0]` |
| 树行名 | white-space | nowrap | normal | 12 | `.hm-tname[0]` |
| 树行名 | text-overflow | ellipsis | clip | 12 | `.hm-tname[0]` |
| 树行名 | overflow | hidden | visible | 12 | `.hm-tname[0]` |
| 树分组标题 | line-height | 18px | 21px | 8 | `.hm-tgroup[0]` |
| 树分组标题 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 8 | `.hm-tgroup[0]` |
| 树分组标题 | padding-right | 12px | 0px | 8 | `.hm-tgroup[0]` |
| 树分组标题 | padding-left | 12px | 0px | 8 | `.hm-tgroup[0]` |
| 树分组名 | font-size | 12px | 11px | 8 | `.hm-tgroup[0]` |
| 树分组名 | line-height | 18px | 21px | 8 | `.hm-tgroup[0]` |
| 树分组名 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 8 | `.hm-tgroup[0]` |
| 树分组名 | padding-right | 12px | 0px | 8 | `.hm-tgroup[0]` |
| 树分组名 | padding-left | 12px | 0px | 8 | `.hm-tgroup[0]` |
| 树行 | border-top-width | 1px | 0px | 8 | `.hm-trow[3]` |
| 树行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 8 | `.hm-trow[3]` |
| 树分组名 | border-top-width | 1px | 0px | 7 | `.hm-tgroup[1]` |
| 树分组名 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 7 | `.hm-tgroup[1]` |
| 树行 | padding-left | 12px | 0px | 7 | `.hm-trow[0]` |
| 树行 | padding-left | 34px | 0px | 6 | `.hm-trow[3]` |
| 树分组标题 | font-size | 12px | 12.5px | 4 | `.hm-tgroup[0]` |
| 树分组标题 | font-weight | 600 | 400 | 4 | `.hm-tgroup[0]` |
| 树分组标题 | letter-spacing | 0.24px | normal | 4 | `.hm-tgroup[0]` |
| 树分组标题 | padding-bottom | 0px | 4px | 4 | `.hm-tgroup[0]` |
| 树分组标题 | row-gap | normal | 6px | 4 | `.hm-tgroup[0]` |
| 树分组标题 | column-gap | normal | 6px | 4 | `.hm-tgroup[0]` |
| 树分组标题 | font-size | 12px | 11px | 4 | `.hm-tgroup[1]` |
| 树分组标题 | border-top-width | 1px | 0px | 4 | `.hm-tgroup[1]` |
| 树分组标题 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 4 | `.hm-tgroup[1]` |
| 树分组标题 | display | flex | block | 4 | `.hm-tgroup[1]` |
| 树分组标题 | align-items | center | normal | 4 | `.hm-tgroup[1]` |
| 树分组标题 | padding-top | 0px | 8px | 3 | `.hm-tgroup[2]` |
| 选择器全选/全不选 | font-size | 13px | 11px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | line-height | 13px | 13.75px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | padding-right | 14px | 8px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | padding-left | 14px | 8px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | border-top-left-radius | 12px | 8px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | border-top-right-radius | 12px | 8px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | border-bottom-right-radius | 12px | 8px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | border-bottom-left-radius | 12px | 8px | 2 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | height | 32px | 24px | 2 | `.hm-tools .sy-btn[0]` |
| 弹窗卡片 | border-top-width | 1px | 0px | 1 | `.sy-dialog` |
| 弹窗卡片 | border-right-width | 1px | 0px | 1 | `.sy-dialog` |
| 弹窗卡片 | border-bottom-width | 1px | 0px | 1 | `.sy-dialog` |
| 弹窗卡片 | border-left-width | 1px | 0px | 1 | `.sy-dialog` |
| 弹窗卡片 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.sy-dialog` |
| 弹窗卡片 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.sy-dialog` |
| 弹窗卡片 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.sy-dialog` |
| 弹窗卡片 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.sy-dialog` |
| 弹窗卡片 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `.sy-dialog` |
| 弹窗卡片 | overflow | hidden | visible | 1 | `.sy-dialog` |
| 弹窗卡片 | width | 520px | 514px | 1 | `.sy-dialog` |
| 弹窗卡片 | height | 740px | 520px | 1 | `.sy-dialog` |
| 弹窗遮罩 | width | 1280px | 562px | 1 | `.sy-veil` |
| 弹窗遮罩 | height | 800px | 664px | 1 | `.sy-veil` |
| 选择器页脚合计 | font-size | 12px | 11px | 1 | `.hm-foot-sum` |
| 选择器页脚合计 | line-height | 18px | 21px | 1 | `.hm-foot-sum` |
| 选择器页脚合计 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `.hm-foot-sum` |
| 选择器页脚合计 | padding-top | 0px | 6px | 1 | `.hm-foot-sum` |
| 选择器页脚合计 | border-top-width | 0px | 1px | 1 | `.hm-foot-sum` |
| 选择器页脚合计 | border-top-color | rgb(91, 96, 104) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-foot-sum` |
| 选择器工具条 | font-size | 14px | 12.5px | 1 | `.hm-tools` |
| 选择器工具条 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.hm-tools` |
| 选择器工具条 | flex-wrap | wrap | nowrap | 1 | `.hm-tools` |
| 选择器全选/全不选 | width | 56px | 40px | 1 | `.hm-tools .sy-btn[0]` |
| 选择器全选/全不选 | width | 69px | 51px | 1 | `.hm-tools .sy-btn[1]` |
| 选择器已选计数 | font-size | 12px | 11px | 1 | `.hm-count` |
| 选择器已选计数 | line-height | 18px | 21px | 1 | `.hm-count` |
| 选择器已选计数 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.hm-count` |
| 选择器搜索框 | font-size | 13px | 12.5px | 1 | `.hm-search` |
| 选择器搜索框 | line-height | 19.5px | 21px | 1 | `.hm-search` |
| 选择器搜索框 | padding-right | 10px | 8px | 1 | `.hm-search` |
| 选择器搜索框 | padding-left | 10px | 8px | 1 | `.hm-search` |
| 选择器搜索框 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 1 | `.hm-search` |
| 选择器搜索框 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 1 | `.hm-search` |
| 选择器搜索框 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 1 | `.hm-search` |
| 选择器搜索框 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 1 | `.hm-search` |
| 选择器搜索框 | width | 486px | 302.109px | 1 | `.hm-search` |
| 选择器搜索框 | height | 30px | 28px | 1 | `.hm-search` |
| 选择器树 | font-size | 14px | 12.5px | 1 | `.hm-tree` |
| 选择器树 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.hm-tree` |
| 选择器树 | padding-top | 0px | 4px | 1 | `.hm-tree` |
| 选择器树 | padding-right | 0px | 10px | 1 | `.hm-tree` |
| 选择器树 | padding-bottom | 0px | 4px | 1 | `.hm-tree` |
| 选择器树 | padding-left | 0px | 10px | 1 | `.hm-tree` |
| 选择器树 | row-gap | normal | 2px | 1 | `.hm-tree` |
| 选择器树 | column-gap | normal | 2px | 1 | `.hm-tree` |
| 选择器树 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-tree` |
| 选择器树 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-tree` |
| 选择器树 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-tree` |
| 选择器树 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-tree` |
| 选择器树 | border-top-left-radius | 16px | 12px | 1 | `.hm-tree` |
| 选择器树 | border-top-right-radius | 16px | 12px | 1 | `.hm-tree` |
| 选择器树 | border-bottom-right-radius | 16px | 12px | 1 | `.hm-tree` |
| 选择器树 | border-bottom-left-radius | 16px | 12px | 1 | `.hm-tree` |
| 选择器树 | display | block | flex | 1 | `.hm-tree` |
| 选择器树 | flex-direction | row | column | 1 | `.hm-tree` |
| 选择器树 | width | 484px | 460px | 1 | `.hm-tree` |
| 选择器树 | height | 535px | 320px | 1 | `.hm-tree` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 选择器已选计数 | 已选 308/314 | 已选 267/270 | 1 | `.hm-count` |
| 树分组标题 | AI | 通用 | 1 | `.hm-tgroup[1]` |
| 树分组标题 | MCP / 工具 | AI | 1 | `.hm-tgroup[3]` |
| 树分组标题 | 工作区 | 插件与扩展 | 1 | `.hm-tgroup[5]` |
| 树分组标题 | 可选数据 | MCP / 工具 | 1 | `.hm-tgroup[7]` |
| 树行名 | @changfenhuang/dsh-genui | MCP 服务器 | 1 | `.hm-tname[3]` |
| 树行名 | @deepseek-ai/dsh-experimental-cua-driver | 提示词 | 1 | `.hm-tname[4]` |
| 树行名 | @linx666/dsh-client-ui-skill-explorer | 技能 | 1 | `.hm-tname[5]` |
| 树行名 | @t-ai1/archy-dsh | Agent 预设 | 1 | `.hm-tname[6]` |
| 树行名 | ds-bot | 全局指令 | 1 | `.hm-tname[7]` |
| 树行名 | dsh-better-sidebar | 工作区 | 1 | `.hm-tname[8]` |
| 树行名 | MCP 服务器 | UI 偏好 | 1 | `.hm-tname[9]` |
| 树行名 | 提示词 | 凭据状态 | 1 | `.hm-tname[10]` |
| 树行名 | 技能 | 密钥 | 1 | `.hm-tname[11]` |
| 树行计数·体积 | 已选 30/30 · 13.5 KB | 已选 30/30 | 1 | `.hm-tmeta[0]` |
| 树行计数·体积 | 已选 2/2 · 3.2 KB | 已选 2/2 | 1 | `.hm-tmeta[1]` |
| 树行计数·体积 | 已选 23/23 · 2.2 MB | 已选 6/6 | 1 | `.hm-tmeta[2]` |
| 树行计数·体积 | 已选 1/1 | 已选 6/6 | 2 | `.hm-tmeta[3]` |
| 树行计数·体积 | 已选 1/1 | 已选 74/74 | 1 | `.hm-tmeta[5]` |
| 树行计数·体积 | 已选 1/1 | 已选 118/118 | 1 | `.hm-tmeta[6]` |
| 树行计数·体积 | 已选 1/1 | 已选 9/9 | 1 | `.hm-tmeta[7]` |
| 树行计数·体积 | 已选 1/1 | 已选 3/3 | 1 | `.hm-tmeta[8]` |
| 树行计数·体积 | 已选 6/6 · 9 KB | 已选 3/3 | 1 | `.hm-tmeta[9]` |
| 树行计数·体积 | 已选 74/74 · 320 KB | 已选 12/12 | 1 | `.hm-tmeta[10]` |
| 树行计数·体积 | 已选 118/118 · 3.4 MB | 已选 4/4 | 1 | `.hm-tmeta[11]` |
| 树行计数·体积 | 已选 9/9 · 22 KB | 已选 0/1 | 1 | `.hm-tmeta[12]` |
| 选择器页脚合计 | 将导出 11 个分区 · 308 个条目 · 约 46.7 MB | 将导出 11 个分区 · 267 个条目 · 约 6.0 MB | 1 | `.hm-foot-sum` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.hm-trow` | `[class*="pickerTreeRow"]` | 20 | 13 | 缺 |
| `.hm-tname` | `[class*="categoryName"]` | 20 | 12 | 缺 |
| `.hm-tmeta` | `[class*="pickerTreeRow"] [class*="pickerCount"]` | 20 | 13 | 缺 |
| `.hm-tchild` | `[class*="pickerUnit"]:not([class*="pickerUnitName"]):not([class*="pickerUnitDetail"])` | 6 个 | 0 个 | 缺 |
| `.hm-tools` | `[class*="pickerToolbar"]` | 1 | 2 | 多 |
| `.hm-tgroup` | `[class*="pickerGroupTitle"]` | 8 | 16 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- hp.tchild: 实现侧 0 命中 [class*="pickerUnit"]:not([class*="pickerUnitName"]):not([class*="pickerUnitDetail"]) —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert-warn（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert-soft [data-slot="main"] .sy-alert:not(.sy-alert-warn)（映射表要改）