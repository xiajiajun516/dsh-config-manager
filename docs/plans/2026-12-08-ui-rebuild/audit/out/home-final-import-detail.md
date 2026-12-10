# style-diff · home-page / import-detail

- 设计稿：`.tmp/design/home-page/import-detail.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\import-detail.html`（视口 562×664）
- 映射表：`style-map.json` 408 条组件 / 本屏参与 22 条
- 稿声明状态：conflicts:解决冲突 / mapping:路径映射 / secrets:补录密钥
- 稿的 data-state：`conflicts`（门控块 3 个 / 可见 1 个；可用态：[conflicts,mapping,secrets]）

**「改」139 行**（样式 127 / 尺寸 12），折叠成 **79 条待改声明** · 缺 3 · 多 0 · 文案 5 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 选边按钮 | 46 |
| 冲突卡 | 16 |
| 冲突卡名 | 14 |
| 冲突卡说明行 | 14 |
| 冲突徽章 | 11 |
| 决策页主按钮 | 11 |
| 决策页次按钮 | 10 |
| 选边按钮组 | 8 |
| 页标题 | 4 |
| 冲突卡头 | 4 |
| 决策页页脚 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 选边按钮 | font-size | 12.5px | 12px | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | line-height | 12.5px | 21px | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | padding-top | 0px | 8px | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | padding-bottom | 0px | 8px | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | white-space | nowrap | normal | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | width | 72px | 229px | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | height | 28px | 21px | 4 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 冲突卡 | row-gap | 6px | normal | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | column-gap | 6px | normal | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(245, 158, 11 / 0.35) | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(245, 158, 11 / 0.35) | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(245, 158, 11 / 0.35) | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(245, 158, 11 / 0.35) | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | display | flex | block | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡 | flex-direction | column | row | 2 | `[data-slot="main"] .hm-conflict[0]` |
| 冲突卡头 | font-size | 14px | 12px | 2 | `[data-slot="main"] .hm-conflict-head[0]` |
| 冲突卡头 | justify-content | space-between | normal | 2 | `[data-slot="main"] .hm-conflict-head[0]` |
| 冲突卡说明行 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | font-weight | 400 | 600 | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | line-height | 18px | 21px | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | white-space | normal | nowrap | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | text-overflow | clip | ellipsis | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | overflow | visible | hidden | 2 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡名 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | font-size | 14px | 12.5px | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | font-weight | 500 | 600 | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | line-height | 21px | normal | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | white-space | normal | nowrap | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | text-overflow | clip | ellipsis | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | overflow | visible | hidden | 2 | `[data-slot="main"] .hm-comp-name[0]` |
| 选边按钮 | font-weight | 600 | 500 | 2 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | border-top-color | rgb(65, 118, 230) | rgb(0, 0, 0 / 0.1) | 2 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | border-right-color | rgb(65, 118, 230) | rgb(0, 0, 0 / 0.1) | 2 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | border-bottom-color | rgb(65, 118, 230) | rgb(0, 0, 0 / 0.1) | 2 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮 | border-left-color | rgb(65, 118, 230) | rgb(0, 0, 0 / 0.1) | 2 | `[data-slot="main"] .hm-choice .sy-btn[0]` |
| 选边按钮组 | row-gap | 6px | 8px | 2 | `[data-slot="main"] .hm-choice[0]` |
| 选边按钮组 | column-gap | 6px | 8px | 2 | `[data-slot="main"] .hm-choice[0]` |
| 选边按钮组 | display | flex | grid | 2 | `[data-slot="main"] .hm-choice[0]` |
| 选边按钮组 | flex-wrap | wrap | nowrap | 2 | `[data-slot="main"] .hm-choice[0]` |
| 冲突徽章 | font-weight | 400 | 600 | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | color | rgb(143, 84, 6) | rgb(236, 19, 19) | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(0, 0, 0 / 0) | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | padding-right | 6px | 0px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | padding-left | 6px | 0px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | border-top-left-radius | 5px | 0px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | border-top-right-radius | 5px | 0px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | border-bottom-right-radius | 5px | 0px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | border-bottom-left-radius | 5px | 0px | 1 | `[data-slot="main"] .sy-pd-badge` |
| 冲突徽章 | white-space | nowrap | normal | 1 | `[data-slot="main"] .sy-pd-badge` |
| 决策页页脚 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .hm-action-row` |
| 决策页次按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | width | 69px | 58px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页次按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 决策页主按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | opacity | 1 | 0.4 | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | width | 56px | 58px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 决策页主按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 冲突卡名 | 设置 | 提示词 | 1 | `[data-slot="main"] .hm-comp-name[0]` |
| 冲突卡名 | 提示词 | 包含可执行文件 | 1 | `[data-slot="main"] .hm-comp-name[1]` |
| 冲突卡说明行 | settings · 本机与备份都有改动（本机 newer） | 内容不同，两边都没改过基线 | 1 | `[data-slot="main"] .hm-comp-meta[0]` |
| 冲突卡说明行 | prompts/system.md · 内容不同，两边都没改过基线 | 本机与备份都有改动（本机 newer） | 1 | `[data-slot="main"] .hm-comp-meta[1]` |
| 决策页主按钮 | 继续 | 下一步 | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-head` | `[class*="headRow"], [class*="taskHead"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .sy-meta` | `[class*="sectionSubtitle"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .hm-choice .sy-btn` | `[class*="choiceCard"]` | 6 | 4 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- sync-head: 实现侧 0 命中 [class*="headRow"], [class*="taskHead"] —— 要么元素缺失，要么选择器要改
- sync-meta: 实现侧 0 命中 [class*="sectionSubtitle"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert-warn（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert-soft [data-slot="main"] .sy-alert:not(.sy-alert-warn)（映射表要改）