# style-diff · sync-page / sync-workdir

- 设计稿：`.tmp/design/sync-page/sync-workdir.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-workdir.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 12 条
- 稿声明状态：healed:已自动修复 / blocked:待处理 / commits:未推提交详情（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」52 行**（样式 52 / 尺寸 0），折叠成 **46 条待改声明** · 缺 0 · 多 4 · 文案 3 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 卡容器 | 13 |
| 等宽路径 | 12 |
| 状态徽章 | 9 |
| 页面栅格 | 5 |
| 页头行 | 5 |
| 卡标题 | 5 |
| 页副标题 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 等宽路径 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 2 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | font-size | 12.5px | 12px | 2 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | font-weight | 400 | 600 | 2 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | line-height | 18.75px | 21px | 2 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | text-overflow | ellipsis | clip | 2 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | overflow | hidden | visible | 2 | `[data-slot="main"] .sy-file[0]` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | padding-right | 0px | 6px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | padding-left | 0px | 6px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-top-left-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-top-right-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-bottom-right-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-bottom-left-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-ch-badge` |
| 卡容器 | padding-top | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | padding-right | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | padding-bottom | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | padding-left | 0px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-card` |
| 卡标题 | font-size | 15px | 11px | 1 | `[data-slot="main"] .sy-card-title` |
| 卡标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-card-title` |
| 卡标题 | line-height | 22.5px | 21px | 1 | `[data-slot="main"] .sy-card-title` |
| 卡标题 | letter-spacing | normal | 0.22px | 1 | `[data-slot="main"] .sy-card-title` |
| 卡标题 | color | rgb(15, 17, 21) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-card-title` |
| 页头行 | row-gap | 12px | 8px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | column-gap | 12px | 8px | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | align-items | flow-start | center | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | justify-content | space-between | normal | 1 | `[data-slot="main"] .sy-head` |
| 页头行 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-head` |
| 页副标题 | font-size | 13px | 11px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-meta` |
| 页面栅格 | padding-top | 10px | 0px | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | row-gap | 12px | 10px | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | column-gap | 12px | 10px | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | display | grid | flex | 1 | `[data-slot="main"] .sy` |
| 页面栅格 | flex-direction | row | column | 1 | `[data-slot="main"] .sy` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡标题 | 12 个文件等待推送 | Git 私有仓库 | 1 | `[data-slot="main"] .sy-card-title` |
| 等宽路径 | config/cordis.patch.yml | https://github.com/you/dsh-config.git | 1 | `[data-slot="main"] .sy-file[0]` |
| 等宽路径 | sessions/2026-12-03-1532.jsonl | D:\DSH\sync\dsh-config | 1 | `[data-slot="main"] .sy-file[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-card` | `[class*="card"]` | 1 | 5 | 多 |
| `[data-slot="main"] .sy-card-title` | `[class*="cardTitleRow"] [class*="groupLabel"]` | 1 | 2 | 多 |
| `[data-slot="main"] .sy-ch-badge` | `[class*="badge"]` | 1 | 6 | 多 |
| `[data-slot="main"] .sy-file` | `[class*="mono"]` | 2 | 3 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）