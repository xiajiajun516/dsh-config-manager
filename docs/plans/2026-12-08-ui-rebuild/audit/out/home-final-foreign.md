# style-diff · home-page / foreign

- 设计稿：`.tmp/design/home-page/foreign.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\foreign.html`（视口 562×664）
- 映射表：`style-map.json` 408 条组件 / 本屏参与 23 条
- 稿声明状态：sources:来源列表 / selected:已选来源 / loading:检测中 / empty:未检测到 / packing:打包中
- 稿的 data-state：`sources`（门控块 5 个 / 可见 1 个；可用态：[empty,loading,packing,selected,sources]）

**「改」395 行**（样式 373 / 尺寸 22），折叠成 **113 条待改声明** · 缺 2 · 多 0 · 文案 16 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 外部来源·来源行 | 201 |
| 外部来源·来源名 | 56 |
| 外部来源·命中路径 | 56 |
| 外部来源·动作按钮 | 23 |
| 外部来源·来源卡 | 18 |
| 卡容器 | 15 |
| 外部来源·标题块 | 5 |
| 外部来源·来源列表 | 5 |
| 外部来源·标题 | 4 |
| 外部来源·卡头 | 4 |
| 页标题 | 4 |
| 外部来源·来源计数 | 3 |
| 外部来源·动作行 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 外部来源·来源名 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 8 | `.sy-sec-name[0]` |
| 外部来源·来源名 | font-size | 13px | 12px | 8 | `.sy-sec-name[0]` |
| 外部来源·来源名 | font-weight | 400 | 600 | 8 | `.sy-sec-name[0]` |
| 外部来源·来源名 | line-height | 19.5px | normal | 8 | `.sy-sec-name[0]` |
| 外部来源·来源名 | white-space | normal | nowrap | 8 | `.sy-sec-name[0]` |
| 外部来源·来源名 | text-overflow | clip | ellipsis | 8 | `.sy-sec-name[0]` |
| 外部来源·来源名 | overflow | visible | hidden | 8 | `.sy-sec-name[0]` |
| 外部来源·命中路径 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 8 | `.hm-src-path[0]` |
| 外部来源·命中路径 | font-size | 12px | 11px | 8 | `.hm-src-path[0]` |
| 外部来源·命中路径 | line-height | 12px | 16.5px | 8 | `.hm-src-path[0]` |
| 外部来源·命中路径 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 8 | `.hm-src-path[0]` |
| 外部来源·命中路径 | white-space | nowrap | normal | 8 | `.hm-src-path[0]` |
| 外部来源·命中路径 | text-overflow | ellipsis | clip | 8 | `.hm-src-path[0]` |
| 外部来源·命中路径 | overflow | hidden | visible | 8 | `.hm-src-path[0]` |
| 外部来源·来源行 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | font-size | 13px | 13.3333px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | line-height | 19.5px | normal | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | color | rgb(15, 17, 21) | rgb(255, 255, 255) | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | padding-top | 0px | 8px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | padding-right | 12px | 10px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | padding-bottom | 0px | 8px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | padding-left | 12px | 10px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | row-gap | 10px | 8px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | column-gap | 10px | 8px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-right-width | 0px | 1px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-bottom-width | 0px | 1px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-left-width | 0px | 1px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-right-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-left-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-top-left-radius | 0px | 12px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-top-right-radius | 0px | 12px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-bottom-right-radius | 0px | 12px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-bottom-left-radius | 0px | 12px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | align-items | center | flow-start | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | width | 560px | 540px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | height | 32px | 56.5px | 8 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 7 | `.hm-src-row[1]` |
| 外部来源·动作按钮 | font-size | 13px | 12px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | line-height | 13px | 15px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | padding-right | 14px | 10px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | padding-left | 14px | 10px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | border-top-left-radius | 12px | 8px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | border-top-right-radius | 12px | 8px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | border-bottom-right-radius | 12px | 8px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | border-bottom-left-radius | 12px | 8px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | width | 82px | 70px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作按钮 | height | 32px | 28px | 2 | `.hm-action-row .sy-btn[0]` |
| 外部来源·动作行 | flex-wrap | nowrap | wrap | 1 | `.hm-action-row` |
| 外部来源·动作按钮 | color | rgb(91, 96, 104) | rgb(255, 255, 255) | 1 | `.hm-action-row .sy-btn[1]` |
| 外部来源·动作按钮 | background-color | rgb(235, 238, 242) | rgb(15, 17, 21) | 1 | `.hm-action-row .sy-btn[1]` |
| 外部来源·动作按钮 | opacity | 1 | 0.4 | 1 | `.hm-action-row .sy-btn[1]` |
| 外部来源·来源卡 | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 1 | `.hm-card` |
| 外部来源·来源卡 | row-gap | normal | 10px | 1 | `.hm-card` |
| 外部来源·来源卡 | column-gap | normal | 10px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-top-width | 1px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-right-width | 1px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-bottom-width | 1px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-left-width | 1px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.hm-card` |
| 外部来源·来源卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.hm-card` |
| 外部来源·来源卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.hm-card` |
| 外部来源·来源卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.hm-card` |
| 外部来源·来源卡 | border-top-left-radius | 16px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-top-right-radius | 16px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-bottom-right-radius | 16px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | border-bottom-left-radius | 16px | 0px | 1 | `.hm-card` |
| 外部来源·来源卡 | overflow | hidden | visible | 1 | `.hm-card` |
| 外部来源·来源卡 | width | 560px | 562px | 1 | `.hm-card` |
| 外部来源·来源卡 | height | 294.75px | 518px | 1 | `.hm-card` |
| 外部来源·卡头 | padding-top | 12px | 0px | 1 | `.hm-card-head` |
| 外部来源·卡头 | padding-right | 14px | 0px | 1 | `.hm-card-head` |
| 外部来源·卡头 | padding-bottom | 8px | 0px | 1 | `.hm-card-head` |
| 外部来源·卡头 | padding-left | 14px | 0px | 1 | `.hm-card-head` |
| 外部来源·来源计数 | font-size | 12px | 11px | 1 | `.hm-card-hint` |
| 外部来源·来源计数 | line-height | 18px | 16.5px | 1 | `.hm-card-hint` |
| 外部来源·来源计数 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.hm-card-hint` |
| 外部来源·标题块 | row-gap | 12px | normal | 1 | `.sy-head` |
| 外部来源·标题块 | column-gap | 12px | normal | 1 | `.sy-head` |
| 外部来源·标题块 | display | flex | block | 1 | `.sy-head` |
| 外部来源·标题块 | align-items | flow-start | normal | 1 | `.sy-head` |
| 外部来源·标题块 | justify-content | space-between | normal | 1 | `.sy-head` |
| 外部来源·来源行 | border-top-width | 0px | 1px | 1 | `.hm-src-row[0]` |
| 外部来源·来源行 | border-top-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-src-row[0]` |
| 外部来源·来源列表 | row-gap | normal | 6px | 1 | `.hm-rows` |
| 外部来源·来源列表 | column-gap | normal | 6px | 1 | `.hm-rows` |
| 外部来源·来源列表 | display | block | flex | 1 | `.hm-rows` |
| 外部来源·来源列表 | flex-direction | row | column | 1 | `.hm-rows` |
| 外部来源·来源列表 | overflow | hidden | visible | 1 | `.hm-rows` |
| 外部来源·标题 | font-size | 18px | 13px | 1 | `.sy-title` |
| 外部来源·标题 | font-weight | 600 | 700 | 1 | `.sy-title` |
| 外部来源·标题 | line-height | 27px | 19.5px | 1 | `.sy-title` |
| 外部来源·标题 | letter-spacing | -0.18px | normal | 1 | `.sy-title` |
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
| 卡容器 | display | flex | block | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | flex-direction | column | row | 1 | `[data-slot="main"] .sy-card` |
| 卡容器 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-card` |
| 页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 外部来源·来源计数 | 8 个 | 同 id 冲突不覆盖本机内容：跳过并逐条报告 | 1 | `.hm-card-hint` |
| 外部来源·来源名 | Cursor | Codex CLI | 1 | `.sy-sec-name[0]` |
| 外部来源·来源名 | Codex CLI | Continue | 1 | `.sy-sec-name[1]` |
| 外部来源·来源名 | GitHub Copilot CLI | Cursor | 1 | `.sy-sec-name[2]` |
| 外部来源·来源名 | Kimi CLI | GitHub Copilot CLI | 1 | `.sy-sec-name[4]` |
| 外部来源·来源名 | Trae | Kimi CLI | 1 | `.sy-sec-name[5]` |
| 外部来源·来源名 | Zed | Trae | 1 | `.sy-sec-name[6]` |
| 外部来源·来源名 | Continue | Zed | 1 | `.sy-sec-name[7]` |
| 外部来源·命中路径 | ~/.cursor/ | 命中路径：~/.codex/config.toml | 1 | `.hm-src-path[0]` |
| 外部来源·命中路径 | ~/.codex/config.toml | 命中路径：~/.continue/ | 1 | `.hm-src-path[1]` |
| 外部来源·命中路径 | ~/.config/github-copilot/ | 命中路径：~/.cursor/ | 1 | `.hm-src-path[2]` |
| 外部来源·命中路径 | ~/.gemini/ | 命中路径：~/.gemini/ | 1 | `.hm-src-path[3]` |
| 外部来源·命中路径 | ~/.kimi/ | 命中路径：~/.config/github-copilot/ | 1 | `.hm-src-path[4]` |
| 外部来源·命中路径 | ~/.trae/ | 命中路径：~/.kimi/ | 1 | `.hm-src-path[5]` |
| 外部来源·命中路径 | ~/.config/zed/ | 命中路径：~/.trae/ | 1 | `.hm-src-path[6]` |
| 外部来源·命中路径 | ~/.continue/ | 命中路径：~/.config/zed/ | 1 | `.hm-src-path[7]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-head` | `[class*="headRow"], [class*="taskHead"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .sy-meta` | `[class*="sectionSubtitle"]` | 1 个 | 0 个 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- sync-head: 实现侧 0 命中 [class*="headRow"], [class*="taskHead"] —— 要么元素缺失，要么选择器要改
- sync-meta: 实现侧 0 命中 [class*="sectionSubtitle"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert-warn（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert-soft [data-slot="main"] .sy-alert:not(.sy-alert-warn)（映射表要改）