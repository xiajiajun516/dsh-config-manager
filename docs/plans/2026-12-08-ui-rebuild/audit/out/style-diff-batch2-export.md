# style-diff · home-page / export

- 设计稿：`.tmp/design/home-page/export.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\export.html`（视口 562×664）
- 映射表：`style-map.json` 209 条组件 / 本屏参与 29 条
- 稿声明状态：default:默认 / warn:设备相关告警 / encrypt:加密+密码校验 / empty:未勾选任何内容 / running:执行中 / done:完成 / confirm:整目录确认（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」436 行**（样式 426 / 尺寸 10），折叠成 **110 条待改声明** · 缺 4 · 多 0 · 文案 33 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 导出·分区行 | 148 |
| 导出·分区名 | 88 |
| 导出·分区条目数 | 55 |
| 导出·分区体积 | 55 |
| 导出·输入框 | 20 |
| 导出·构成卡 | 15 |
| 卡容器 | 13 |
| 导出·开始导出 | 10 |
| 导出·选择内容 | 10 |
| 导出·构成卡头 | 5 |
| 导出·字段 | 4 |
| 导出·构成卡标题 | 4 |
| 导出·构成卡合计 | 3 |
| 导出·安全选项行 | 2 |
| 导出·命名两列 | 2 |
| 导出·工具条 | 1 |
| 导出·分区清单 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 导出·分区条目数 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | 11 | `.hm-comp-meta[0]` |
| 导出·分区条目数 | font-size | 12px | 11px | 11 | `.hm-comp-meta[0]` |
| 导出·分区条目数 | line-height | 18px | 21px | 11 | `.hm-comp-meta[0]` |
| 导出·分区条目数 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 11 | `.hm-comp-meta[0]` |
| 导出·分区条目数 | white-space | normal | nowrap | 11 | `.hm-comp-meta[0]` |
| 导出·分区体积 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 11 | `.hm-comp-meta[0]` |
| 导出·分区体积 | font-size | 12px | 11px | 11 | `.hm-comp-meta[0]` |
| 导出·分区体积 | line-height | 18px | 21px | 11 | `.hm-comp-meta[0]` |
| 导出·分区体积 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 11 | `.hm-comp-meta[0]` |
| 导出·分区体积 | white-space | normal | nowrap | 11 | `.hm-comp-meta[0]` |
| 导出·分区名 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | ui-monospace,sfmono-regular,menlo,consolas,monospace | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | font-size | 12.5px | 11px | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | font-weight | 500 | 400 | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | line-height | 18.75px | 21px | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | white-space | normal | nowrap | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | text-overflow | clip | ellipsis | 11 | `.hm-comp-name[0]` |
| 导出·分区名 | overflow | visible | hidden | 11 | `.hm-comp-name[0]` |
| 导出·分区行 | font-size | 12.5px | 12px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | line-height | 18.75px | 21px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | padding-top | 6px | 4px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | padding-right | 14px | 0px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | padding-bottom | 6px | 4px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | padding-left | 14px | 0px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | row-gap | 12px | 10px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | column-gap | 12px | 10px | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | display | flex | grid | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | justify-content | space-between | normal | 11 | `.hm-comp-row[0]` |
| 导出·分区行 | border-top-width | 1px | 0px | 10 | `.hm-comp-row[1]` |
| 导出·分区行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 10 | `.hm-comp-row[1]` |
| 导出·分区行 | border-bottom-width | 0px | 1px | 9 | `.hm-comp-row[0]` |
| 导出·分区行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 9 | `.hm-comp-row[0]` |
| 导出·字段 | display | grid | flex | 2 | `.sy-form-row[0]` |
| 导出·字段 | flex-direction | row | column | 2 | `.sy-form-row[0]` |
| 导出·输入框 | font-size | 13px | 12.5px | 2 | `.sy-input[0]` |
| 导出·输入框 | line-height | 19.5px | 21px | 2 | `.sy-input[0]` |
| 导出·输入框 | padding-right | 10px | 8px | 2 | `.sy-input[0]` |
| 导出·输入框 | padding-left | 10px | 8px | 2 | `.sy-input[0]` |
| 导出·输入框 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `.sy-input[0]` |
| 导出·输入框 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `.sy-input[0]` |
| 导出·输入框 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `.sy-input[0]` |
| 导出·输入框 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `.sy-input[0]` |
| 导出·输入框 | width | 275px | 562px | 2 | `.sy-input[0]` |
| 导出·输入框 | height | 30px | 28px | 2 | `.sy-input[0]` |
| 导出·构成卡 | padding-top | 0px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | padding-right | 0px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | padding-bottom | 0px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | padding-left | 0px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 导出·构成卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 导出·构成卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 导出·构成卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.hm-card` |
| 导出·构成卡 | border-top-left-radius | 16px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | border-top-right-radius | 16px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | border-bottom-right-radius | 16px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | border-bottom-left-radius | 16px | 12px | 1 | `.hm-card` |
| 导出·构成卡 | overflow | hidden | visible | 1 | `.hm-card` |
| 导出·构成卡 | width | 560px | 536px | 1 | `.hm-card` |
| 导出·构成卡 | height | 418.75px | 419px | 1 | `.hm-card` |
| 导出·构成卡头 | padding-top | 12px | 0px | 1 | `.hm-card-head` |
| 导出·构成卡头 | padding-right | 14px | 0px | 1 | `.hm-card-head` |
| 导出·构成卡头 | padding-bottom | 8px | 0px | 1 | `.hm-card-head` |
| 导出·构成卡头 | padding-left | 14px | 0px | 1 | `.hm-card-head` |
| 导出·构成卡头 | align-items | center | baseline | 1 | `.hm-card-head` |
| 导出·构成卡合计 | font-size | 12px | 11px | 1 | `.hm-card-hint` |
| 导出·构成卡合计 | line-height | 18px | 16.5px | 1 | `.hm-card-hint` |
| 导出·构成卡合计 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.hm-card-hint` |
| 导出·构成卡标题 | font-size | 12.5px | 11px | 1 | `.hm-card-title` |
| 导出·构成卡标题 | line-height | 18.75px | 21px | 1 | `.hm-card-title` |
| 导出·构成卡标题 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.hm-card-title` |
| 导出·构成卡标题 | white-space | normal | nowrap | 1 | `.hm-card-title` |
| 导出·安全选项行 | row-gap | 20px | 16px | 1 | `.hm-options` |
| 导出·安全选项行 | column-gap | 20px | 16px | 1 | `.hm-options` |
| 导出·分区清单 | overflow | hidden | auto | 1 | `.hm-rows` |
| 导出·选择内容 | font-size | 13px | 12px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | line-height | 13px | 15px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | padding-right | 14px | 10px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | padding-left | 14px | 10px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | border-top-left-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | border-top-right-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | border-bottom-right-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | border-bottom-left-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | width | 134px | 135px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·选择内容 | height | 32px | 28px | 1 | `.hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 导出·开始导出 | font-size | 13px | 12px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | line-height | 13px | 15px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | padding-right | 14px | 10px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | padding-left | 14px | 10px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | border-top-left-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | border-top-right-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | border-bottom-right-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | border-bottom-left-radius | 12px | 8px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | width | 82px | 70px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·开始导出 | height | 32px | 28px | 1 | `.hm-action-row .sy-btn-primary` |
| 导出·工具条 | flex-wrap | nowrap | wrap | 1 | `.hm-action-row` |
| 导出·命名两列 | row-gap | 12px | 0px | 1 | `.hm-two-col` |
| 导出·命名两列 | column-gap | 12px | 10px | 1 | `.hm-two-col` |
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

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 导出·构成卡合计 | 12 个分区 · 1 482 个条目 · 约 12.4 MB | 将导出 11 个分区 · 11 个条目 · 约 24.5 MB | 1 | `.hm-card-hint` |
| 导出·分区名 | UI 偏好 | Provider 与模型 | 1 | `.hm-comp-name[1]` |
| 导出·分区名 | Provider 与模型 | 插件清单 | 1 | `.hm-comp-name[2]` |
| 导出·分区名 | 插件清单 | 配置管理器设置 | 1 | `.hm-comp-name[3]` |
| 导出·分区名 | 配置管理器设置 | MCP 服务器 | 1 | `.hm-comp-name[4]` |
| 导出·分区名 | MCP 服务器 | 提示词 | 1 | `.hm-comp-name[5]` |
| 导出·分区名 | 提示词 | 技能 | 1 | `.hm-comp-name[6]` |
| 导出·分区名 | 技能 | Agent 预设 | 1 | `.hm-comp-name[7]` |
| 导出·分区名 | Agent 预设 | 全局指令 | 1 | `.hm-comp-name[8]` |
| 导出·分区名 | 全局指令 | 工作区 | 1 | `.hm-comp-name[9]` |
| 导出·分区名 | 工作区 | UI 偏好 | 1 | `.hm-comp-name[10]` |
| 导出·分区条目数 | settings · 318 个文件 · 2.1 MB | 318 项 | 1 | `.hm-comp-meta[0]` |
| 导出·分区条目数 | ui · 12 个文件 · 8 KB | 6 项 | 1 | `.hm-comp-meta[1]` |
| 导出·分区条目数 | providers · 6 个文件 · 14 KB | 96 项 | 1 | `.hm-comp-meta[2]` |
| 导出·分区条目数 | plugins · 96 个文件 · 18.4 MB | 5 项 | 1 | `.hm-comp-meta[3]` |
| 导出·分区条目数 | self · 5 个文件 · 11 KB | 6 项 | 1 | `.hm-comp-meta[4]` |
| 导出·分区条目数 | mcp · 6 条 · 9 KB | 74 项 | 1 | `.hm-comp-meta[5]` |
| 导出·分区条目数 | prompts · 74 个文件 · 320 KB | 128 项 | 1 | `.hm-comp-meta[6]` |
| 导出·分区条目数 | skills · 128 个文件 · 3.6 MB | 9 项 | 1 | `.hm-comp-meta[7]` |
| 导出·分区条目数 | agentPresets · 9 个文件 · 22 KB | 3 项 | 1 | `.hm-comp-meta[8]` |
| 导出·分区条目数 | agentInstructions · 3 个文件 · 6 KB | 3 项 | 1 | `.hm-comp-meta[9]` |
| 导出·分区条目数 | workspaces · 3 个 · 24 KB | 12 项 | 1 | `.hm-comp-meta[10]` |
| 导出·分区体积 | settings · 318 个文件 · 2.1 MB | 2.1 MB | 1 | `.hm-comp-meta[0]` |
| 导出·分区体积 | ui · 12 个文件 · 8 KB | 14.0 KB | 1 | `.hm-comp-meta[1]` |
| 导出·分区体积 | providers · 6 个文件 · 14 KB | 18.4 MB | 1 | `.hm-comp-meta[2]` |
| 导出·分区体积 | plugins · 96 个文件 · 18.4 MB | 11.0 KB | 1 | `.hm-comp-meta[3]` |
| 导出·分区体积 | self · 5 个文件 · 11 KB | 9.0 KB | 1 | `.hm-comp-meta[4]` |
| 导出·分区体积 | mcp · 6 条 · 9 KB | 320.0 KB | 1 | `.hm-comp-meta[5]` |
| 导出·分区体积 | prompts · 74 个文件 · 320 KB | 3.6 MB | 1 | `.hm-comp-meta[6]` |
| 导出·分区体积 | skills · 128 个文件 · 3.6 MB | 22.0 KB | 1 | `.hm-comp-meta[7]` |
| 导出·分区体积 | agentPresets · 9 个文件 · 22 KB | 6.0 KB | 1 | `.hm-comp-meta[8]` |
| 导出·分区体积 | agentInstructions · 3 个文件 · 6 KB | 24.0 KB | 1 | `.hm-comp-meta[9]` |
| 导出·分区体积 | workspaces · 3 个 · 24 KB | 8.0 KB | 1 | `.hm-comp-meta[10]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.hm-comp-row` | `[class*="sectionRow"]` | 12 | 11 | 缺 |
| `.hm-comp-name` | `[class*="sectionName"]` | 12 | 11 | 缺 |
| `.hm-comp-meta` | `[class*="sectionCount"]` | 12 | 11 | 缺 |
| `.hm-comp-meta` | `[class*="sectionSize"]` | 12 | 11 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：hp.xHead .sy-head（映射表要改）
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