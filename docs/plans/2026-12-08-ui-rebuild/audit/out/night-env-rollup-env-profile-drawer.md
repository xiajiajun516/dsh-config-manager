# style-diff · environment-page / env-profile-drawer

- 设计稿：`.tmp/design/environment-page/env-profile-drawer.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-profile-drawer.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 28 条

**「改」178 行**（样式 172 / 尺寸 6），折叠成 **116 条待改声明** · 缺 4 · 多 4 · 文案 12 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 徽章 | 35 |
| 档案详情·原文块 | 28 |
| 档案详情·按钮 | 20 |
| 档案详情·键值行 | 15 |
| 档案详情·徽章 | 12 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 档案详情·键 | 9 |
| 档案详情·值 | 9 |
| 卡片标签 | 6 |
| 档案详情·小节标签 | 6 |
| 档案详情·头行 | 5 |
| 分段项·选中 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 档案详情·档案名 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 徽章 | font-weight | 600 | 400 | 4 | `.ev-badge[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 档案详情·键 | font-size | 12px | 11px | 3 | `.ev-kv-key[0]` |
| 档案详情·键 | line-height | 18px | 21px | 3 | `.ev-kv-key[0]` |
| 档案详情·键 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `.ev-kv-key[0]` |
| 档案详情·键值行 | font-size | 12.5px | 12px | 3 | `.ev-kv[0]` |
| 档案详情·键值行 | line-height | 18.75px | 21px | 3 | `.ev-kv[0]` |
| 档案详情·键值行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `.ev-kv[0]` |
| 档案详情·键值行 | padding-top | 7px | 4px | 3 | `.ev-kv[0]` |
| 档案详情·键值行 | padding-bottom | 7px | 4px | 3 | `.ev-kv[0]` |
| 档案详情·值 | font-size | 12.5px | 12px | 3 | `.ev-kv-val[0]` |
| 档案详情·值 | line-height | 18.75px | 21px | 3 | `.ev-kv-val[0]` |
| 档案详情·值 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `.ev-kv-val[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 3 | `.ev-badge[1]` |
| 徽章 | border-top-right-radius | 8px | 5px | 3 | `.ev-badge[1]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 3 | `.ev-badge[1]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 3 | `.ev-badge[1]` |
| 卡片标签 | font-size | 12px | 11px | 2 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 2 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-label[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[0]` |
| 档案详情·按钮 | border-top-left-radius | 12px | 8px | 2 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-top-right-radius | 12px | 8px | 2 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-bottom-right-radius | 12px | 8px | 2 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-bottom-left-radius | 12px | 8px | 2 | `.p-drawer .ev-btn[0]` |
| 档案详情·小节标签 | font-size | 12px | 11px | 2 | `.p-drawer .ev-label[0]` |
| 档案详情·小节标签 | line-height | 18px | 21px | 2 | `.p-drawer .ev-label[0]` |
| 档案详情·小节标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.p-drawer .ev-label[0]` |
| 档案详情·原文块 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | monospace | 2 | `.p-pre[0]` |
| 档案详情·原文块 | line-height | 18px | 21px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 2 | `.p-pre[0]` |
| 档案详情·原文块 | background-color | rgb(235, 238, 242) | rgb(0, 0, 0 / 0) | 2 | `.p-pre[0]` |
| 档案详情·原文块 | padding-top | 6px | 8px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | padding-right | 8px | 12px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | padding-bottom | 6px | 8px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | padding-left | 8px | 12px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | border-top-left-radius | 6px | 0px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | border-top-right-radius | 6px | 0px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | border-bottom-right-radius | 6px | 0px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | border-bottom-left-radius | 6px | 0px | 2 | `.p-pre[0]` |
| 档案详情·原文块 | white-space | pre | pre-wrap | 2 | `.p-pre[0]` |
| 档案详情·原文块 | overflow | auto | visible | 2 | `.p-pre[0]` |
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
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[1]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 档案详情·徽章 | font-size | 12px | 12.5px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | font-weight | 600 | 400 | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | line-height | 18px | 21px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | color | rgb(42, 93, 158) | rgb(97, 102, 107) | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(0, 0, 0 / 0) | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | padding-right | 6px | 0px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | padding-left | 6px | 0px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | border-top-left-radius | 8px | 0px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | border-top-right-radius | 8px | 0px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | border-bottom-right-radius | 8px | 0px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | border-bottom-left-radius | 8px | 0px | 1 | `.p-drawer .ev-badge` |
| 档案详情·徽章 | white-space | nowrap | normal | 1 | `.p-drawer .ev-badge` |
| 档案详情·按钮 | font-size | 12.5px | 11px | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | line-height | 18.75px | 13.75px | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | padding-right | 10px | 8px | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | padding-left | 10px | 8px | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | font-size | 12.5px | 12px | 1 | `.p-drawer .ev-btn[1]` |
| 档案详情·按钮 | line-height | 18.75px | 15px | 1 | `.p-drawer .ev-btn[1]` |
| 档案详情·按钮 | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 1 | `.p-drawer .ev-btn[1]` |
| 档案详情·头行 | font-size | 13px | 14px | 1 | `.p-drawer-head` |
| 档案详情·头行 | line-height | 19.5px | 21px | 1 | `.p-drawer-head` |
| 档案详情·头行 | padding-top | 0px | 12px | 1 | `.p-drawer-head` |
| 档案详情·头行 | padding-right | 0px | 14px | 1 | `.p-drawer-head` |
| 档案详情·头行 | padding-left | 0px | 14px | 1 | `.p-drawer-head` |
| 档案详情·档案名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | 1 | `.p-drawer-name` |
| 档案详情·档案名 | font-weight | 600 | 500 | 1 | `.p-drawer-name` |
| 档案详情·档案名 | line-height | 19.5px | 21px | 1 | `.p-drawer-name` |
| 徽章 | line-height | 18px | 21px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(21, 122, 70) | rgb(15, 17, 21) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(0, 0, 0 / 0) | 1 | `.ev-badge[0]` |
| 徽章 | padding-right | 6px | 0px | 1 | `.ev-badge[0]` |
| 徽章 | padding-left | 6px | 0px | 1 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 0px | 1 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 0px | 1 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 0px | 1 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 0px | 1 | `.ev-badge[0]` |
| 徽章 | width | 48px | 144.562px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(21, 122, 70) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[1]` |
| 徽章 | width | 24.8906px | 48px | 1 | `.ev-badge[1]` |
| 徽章 | color | rgb(173, 33, 25) | rgb(57, 103, 199) | 1 | `.ev-badge[2]` |
| 徽章 | background-color | rgb(173, 33, 25 / 0.08) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[2]` |
| 徽章 | width | 97.8438px | 28.4844px | 1 | `.ev-badge[2]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 1 | `.ev-badge[3]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[3]` |
| 徽章 | width | 24.8906px | 24.0781px | 1 | `.ev-badge[3]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | package.json | 运行状态 | 1 | `.ev-label[0]` |
| 卡片标签 | cordis.patch.yml | 新建档案 | 1 | `.ev-label[1]` |
| 徽章 | Web | 当前运行 | 1 | `.ev-badge[1]` |
| 徽章 | package.json 损坏 | :3277 | 1 | `.ev-badge[2]` |
| 档案详情·档案名 | web | 档案详情：web | 1 | `.p-drawer-name` |
| 档案详情·键 | bundle 层 | 目录 | 1 | `.ev-kv-key[0]` |
| 档案详情·键 | patch 条目 | 插件层（bundles） | 1 | `.ev-kv-key[1]` |
| 档案详情·键 | patch 生效 | 依赖 | 1 | `.ev-kv-key[2]` |
| 档案详情·小节标签 | package.json | 档案信息 | 1 | `.p-drawer .ev-label[0]` |
| 档案详情·小节标签 | cordis.patch.yml | package.json | 1 | `.p-drawer .ev-label[1]` |
| 档案详情·按钮 | 复制目录 | 复制命令 | 1 | `.p-drawer .ev-btn[0]` |
| 档案详情·按钮 | 复制档案 | 关闭 | 1 | `.p-drawer .ev-btn[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-kv` | `[data-cm-dialog] [class*="kvRow"]` | 5 | 3 | 缺 |
| `.ev-kv-key` | `[data-cm-dialog] [class*="kvKey"]` | 5 | 3 | 缺 |
| `.ev-kv-val` | `[data-cm-dialog] [class*="kvValue"]` | 5 | 3 | 缺 |
| `.p-drawer .ev-btn` | `[data-cm-dialog] button[class*="ghostButton"]` | 4 | 2 | 缺 |
| `.ev-label` | `[class*="groupLabel"]` | 2 | 6 | 多 |
| `.ev-badge` | `[class*="badge"]` | 4 | 19 | 多 |
| `.p-drawer .ev-label` | `[data-cm-dialog] [class*="groupLabel"]` | 2 | 3 | 多 |
| `.p-drawer .ev-badge` | `[data-cm-dialog] [class*="badge"]` | 1 | 6 | 多 |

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