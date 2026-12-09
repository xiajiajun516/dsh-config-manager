# style-diff · three-pages / about-update

- 设计稿：`.tmp/design/three-pages/about-update.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\about-update.html`（视口 562×664）
- 映射表：`style-map.json` 342 条组件 / 本屏参与 18 条
- 稿声明状态：available:有新版本（弹窗打开）（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」160 行**（样式 156 / 尺寸 4），折叠成 **50 条待改声明** · 缺 6 · 多 0 · 文案 9 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 关于·徽章 | 64 |
| 关于·卡 | 45 |
| 关于·次按钮 | 25 |
| 关于·卡标题 | 12 |
| 关于·区块标题 | 8 |
| 关于·说明行 | 6 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 关于·徽章 | line-height | 17px | 18px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | padding-top | 1px | 0px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | padding-right | 7px | 6px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | padding-bottom | 1px | 0px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | padding-left | 7px | 6px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | border-top-left-radius | 8px | 5px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | border-top-right-radius | 8px | 5px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | border-bottom-right-radius | 8px | 5px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·徽章 | border-bottom-left-radius | 8px | 5px | 6 | `[data-slot="main"] .tp-badge[0]` |
| 关于·卡 | padding-top | 0px | 12px | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | padding-right | 0px | 12px | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | padding-bottom | 0px | 12px | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | padding-left | 0px | 12px | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·卡 | overflow | hidden | visible | 5 | `[data-slot="main"] .tp-card[0]` |
| 关于·徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 4 | `[data-slot="main"] .tp-badge[1]` |
| 关于·徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 4 | `[data-slot="main"] .tp-badge[1]` |
| 关于·区块标题 | font-weight | 600 | 700 | 4 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·区块标题 | white-space | nowrap | normal | 4 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·次按钮 | line-height | 12px | 15px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | padding-right | 9px | 10px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | padding-left | 9px | 10px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | border-top-left-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | border-top-right-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | border-bottom-right-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | border-bottom-left-radius | 12px | 8px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | height | 24px | 28px | 2 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·卡标题 | font-size | 13px | 11px | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·卡标题 | font-weight | 600 | 700 | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·卡标题 | line-height | 19.5px | 21px | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·卡标题 | letter-spacing | normal | 0.22px | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·卡标题 | color | rgb(15, 17, 21) | rgb(129, 133, 140) | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·卡标题 | white-space | nowrap | normal | 2 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·说明行 | font-size | 12.5px | 11px | 2 | `[data-slot="main"] .tp-cdesc[0]` |
| 关于·说明行 | line-height | 18.75px | 16.5px | 2 | `[data-slot="main"] .tp-cdesc[0]` |
| 关于·说明行 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `[data-slot="main"] .tp-cdesc[0]` |
| 关于·徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 1 | `[data-slot="main"] .tp-badge[5]` |
| 关于·徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 1 | `[data-slot="main"] .tp-badge[5]` |
| 关于·次按钮 | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 1 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | width | 111px | 70px | 1 | `[data-slot="main"] .tp-btn-sm[0]` |
| 关于·次按钮 | color | rgb(255, 255, 255) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·次按钮 | background-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0) | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·次按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·次按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·次按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·次按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·次按钮 | width | 68px | 70px | 1 | `[data-slot="main"] .tp-btn-sm[1]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 关于·徽章 | v0.14.0 | 版本 0.14.0 | 1 | `[data-slot="main"] .tp-badge[1]` |
| 关于·徽章 | 当前 v0.14.0 | 当前版本 0.14.0 | 1 | `[data-slot="main"] .tp-badge[4]` |
| 关于·徽章 | 有新版本 0.14.1 | 已是最新版本 | 1 | `[data-slot="main"] .tp-badge[5]` |
| 关于·卡标题 | 插件版本 | 插件清单来源 | 1 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·卡标题 | 相关链接 | 作者 | 1 | `[data-slot="main"] .tp-ctitle[1]` |
| 关于·说明行 | 装完需要重启 DSH 才生效，不会自动重启。 | 上次检查：9:30:00 PM · 刚刚查询 | 1 | `[data-slot="main"] .tp-cdesc[0]` |
| 关于·次按钮 | 立即更新 | 更新内容 | 1 | `[data-slot="main"] .tp-btn-sm[1]` |
| 关于·区块标题 | 插件版本 | 插件更新 | 1 | `[data-slot="main"] .tp-ctitle[0]` |
| 关于·区块标题 | 命令行救援工具 | CLI 救援工具 | 1 | `[data-slot="main"] .tp-ctitle[2]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .tp-card` | `[class*="card"]` | 6 | 5 | 缺 |
| `[data-slot="main"] .tp-badge` | `[class*="statRow"] [class*="badge"]` | 8 | 6 | 缺 |
| `[data-slot="main"] .tp-ctitle` | `[class*="groupLabel"]` | 5 | 2 | 缺 |
| `[data-slot="main"] .tp-cdesc` | `[class*="hint"]` | 6 | 2 | 缺 |
| `[data-slot="main"] .tp-btn-sm` | `button[class*="ghostButton"]` | 13 | 2 | 缺 |
| `[data-slot="main"] .tp-ctitle` | `h3[class*="sectionTitle"]` | 5 | 4 | 缺 |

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