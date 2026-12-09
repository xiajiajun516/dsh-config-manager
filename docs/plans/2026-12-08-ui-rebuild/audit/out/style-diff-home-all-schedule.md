# style-diff · home-page / schedule

- 设计稿：`.tmp/design/home-page/schedule.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\schedule.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 21 条
- 稿声明状态：sections:选择分区 / area:插件数据区域 / cron:自定义时刻（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」346 行**（样式 310 / 尺寸 36），折叠成 **86 条待改声明** · 缺 1 · 多 2 · 文案 16 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 分区行 | 164 |
| 分区名 | 51 |
| 分区勾选框 | 51 |
| 分区组标题 | 23 |
| 分区卡 | 18 |
| 分区列表 | 17 |
| 分区卡底栏 | 8 |
| 分区卡标题 | 6 |
| 分区卡头 | 5 |
| 灰色说明 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 分区勾选框 | color | rgb(91, 96, 104) | rgb(255, 255, 255) | 17 | `.sy-sec-id.hm-check[0]` |
| 分区勾选框 | width | 14px | 16px | 17 | `.sy-sec-id.hm-check[0]` |
| 分区勾选框 | height | 14px | 16px | 17 | `.sy-sec-id.hm-check[0]` |
| 分区名 | font-size | 13px | 12.5px | 17 | `.sy-sec-name[0]` |
| 分区名 | font-weight | 400 | 500 | 17 | `.sy-sec-name[0]` |
| 分区名 | line-height | 19.5px | 21px | 17 | `.sy-sec-name[0]` |
| 分区行 | font-size | 13px | 14px | 17 | `.sy-sec-row[0]` |
| 分区行 | line-height | 19.5px | 21px | 17 | `.sy-sec-row[0]` |
| 分区行 | padding-top | 0px | 4px | 17 | `.sy-sec-row[0]` |
| 分区行 | padding-right | 12px | 0px | 17 | `.sy-sec-row[0]` |
| 分区行 | padding-bottom | 0px | 4px | 17 | `.sy-sec-row[0]` |
| 分区行 | padding-left | 12px | 0px | 17 | `.sy-sec-row[0]` |
| 分区行 | row-gap | 10px | 4px | 17 | `.sy-sec-row[0]` |
| 分区行 | column-gap | 10px | 4px | 17 | `.sy-sec-row[0]` |
| 分区行 | border-top-width | 1px | 0px | 14 | `.sy-sec-row[1]` |
| 分区行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 14 | `.sy-sec-row[1]` |
| 分区组标题 | line-height | 19.5px | 21px | 3 | `.sy-sec-title[0]` |
| 分区组标题 | font-size | 13px | 14px | 2 | `.sy-sec-title[0]` |
| 分区组标题 | font-weight | 500 | 400 | 2 | `.sy-sec-title[0]` |
| 分区组标题 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 2 | `.sy-sec-title[0]` |
| 分区组标题 | padding-bottom | 0px | 4px | 2 | `.sy-sec-title[0]` |
| 分区组标题 | row-gap | normal | 6px | 2 | `.sy-sec-title[0]` |
| 分区组标题 | column-gap | normal | 6px | 2 | `.sy-sec-title[0]` |
| 分区组标题 | display | block | flex | 2 | `.sy-sec-title[0]` |
| 分区组标题 | align-items | normal | center | 2 | `.sy-sec-title[0]` |
| 分区卡 | padding-top | 0px | 12px | 1 | `.sy-dialog` |
| 分区卡 | padding-right | 0px | 12px | 1 | `.sy-dialog` |
| 分区卡 | padding-bottom | 0px | 12px | 1 | `.sy-dialog` |
| 分区卡 | padding-left | 0px | 12px | 1 | `.sy-dialog` |
| 分区卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-dialog` |
| 分区卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-dialog` |
| 分区卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-dialog` |
| 分区卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-dialog` |
| 分区卡 | border-top-left-radius | 16px | 12px | 1 | `.sy-dialog` |
| 分区卡 | border-top-right-radius | 16px | 12px | 1 | `.sy-dialog` |
| 分区卡 | border-bottom-right-radius | 16px | 12px | 1 | `.sy-dialog` |
| 分区卡 | border-bottom-left-radius | 16px | 12px | 1 | `.sy-dialog` |
| 分区卡 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | none | 1 | `.sy-dialog` |
| 分区卡 | display | flex | block | 1 | `.sy-dialog` |
| 分区卡 | flex-direction | column | row | 1 | `.sy-dialog` |
| 分区卡 | overflow | hidden | visible | 1 | `.sy-dialog` |
| 分区卡 | width | 520px | 536px | 1 | `.sy-dialog` |
| 分区卡 | height | 740px | 425.266px | 1 | `.sy-dialog` |
| 分区卡底栏 | padding-top | 12px | 0px | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | padding-right | 16px | 0px | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | padding-bottom | 12px | 0px | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | padding-left | 16px | 0px | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | border-top-width | 1px | 0px | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | align-items | normal | center | 1 | `.sy-dialog-foot` |
| 分区卡底栏 | flex-wrap | nowrap | wrap | 1 | `.sy-dialog-foot` |
| 分区组标题 | font-size | 13px | 11px | 1 | `.sy-sec-title[1]` |
| 分区组标题 | font-weight | 500 | 600 | 1 | `.sy-sec-title[1]` |
| 分区组标题 | letter-spacing | normal | 0.22px | 1 | `.sy-sec-title[1]` |
| 分区组标题 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `.sy-sec-title[1]` |
| 分区卡头 | padding-top | 14px | 0px | 1 | `.sy-dialog-head` |
| 分区卡头 | padding-right | 16px | 0px | 1 | `.sy-dialog-head` |
| 分区卡头 | padding-bottom | 10px | 0px | 1 | `.sy-dialog-head` |
| 分区卡头 | padding-left | 16px | 0px | 1 | `.sy-dialog-head` |
| 分区卡头 | align-items | center | baseline | 1 | `.sy-dialog-head` |
| 分区列表 | padding-top | 0px | 4px | 1 | `.sy-list` |
| 分区列表 | padding-right | 0px | 10px | 1 | `.sy-list` |
| 分区列表 | padding-bottom | 0px | 4px | 1 | `.sy-list` |
| 分区列表 | padding-left | 0px | 10px | 1 | `.sy-list` |
| 分区列表 | row-gap | normal | 2px | 1 | `.sy-list` |
| 分区列表 | column-gap | normal | 2px | 1 | `.sy-list` |
| 分区列表 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-list` |
| 分区列表 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-list` |
| 分区列表 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-list` |
| 分区列表 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.sy-list` |
| 分区列表 | border-top-left-radius | 16px | 12px | 1 | `.sy-list` |
| 分区列表 | border-top-right-radius | 16px | 12px | 1 | `.sy-list` |
| 分区列表 | border-bottom-right-radius | 16px | 12px | 1 | `.sy-list` |
| 分区列表 | border-bottom-left-radius | 16px | 12px | 1 | `.sy-list` |
| 分区列表 | display | block | flex | 1 | `.sy-list` |
| 分区列表 | flex-direction | row | column | 1 | `.sy-list` |
| 分区列表 | overflow | visible | auto | 1 | `.sy-list` |
| 分区卡标题 | font-size | 15px | 11px | 1 | `.sy-dialog-title` |
| 分区卡标题 | font-weight | 600 | 700 | 1 | `.sy-dialog-title` |
| 分区卡标题 | line-height | 22.5px | 21px | 1 | `.sy-dialog-title` |
| 分区卡标题 | letter-spacing | normal | 0.22px | 1 | `.sy-dialog-title` |
| 分区卡标题 | color | rgb(15, 17, 21) | rgb(129, 133, 140) | 1 | `.sy-dialog-title` |
| 分区卡标题 | white-space | normal | nowrap | 1 | `.sy-dialog-title` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 16.5px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 分区名 | UI 偏好 | Provider 与模型 | 1 | `.sy-sec-name[1]` |
| 分区名 | Provider 与模型 | 插件清单 | 1 | `.sy-sec-name[2]` |
| 分区名 | 插件清单 | 插件散落配置 | 1 | `.sy-sec-name[3]` |
| 分区名 | 提示词 | 插件数据 | 1 | `.sy-sec-name[5]` |
| 分区名 | 技能 | 插件资产 | 1 | `.sy-sec-name[6]` |
| 分区名 | Agent 预设 | 附加文件 | 1 | `.sy-sec-name[7]` |
| 分区名 | 全局指令 | MCP 服务器 | 1 | `.sy-sec-name[8]` |
| 分区名 | MCP 服务器 | 提示词 | 1 | `.sy-sec-name[9]` |
| 分区名 | 工作区 | 技能 | 1 | `.sy-sec-name[10]` |
| 分区名 | 插件散落配置 | Agent 预设 | 1 | `.sy-sec-name[11]` |
| 分区名 | 附加文件 | 全局指令 | 1 | `.sy-sec-name[12]` |
| 分区名 | 凭据状态 | 工作区 | 1 | `.sy-sec-name[13]` |
| 分区名 | 密钥 | UI 偏好 | 1 | `.sy-sec-name[14]` |
| 分区名 | 历史会话 | 凭据状态 | 1 | `.sy-sec-name[15]` |
| 分区名 | 会话附件 | 历史会话 | 1 | `.sy-sec-name[16]` |
| 灰色说明 | 已选 9 / 17 个分区 · 定时备份与导出共用同一份分区表 | 正在读取插件数据区域… | 1 | `[data-slot="main"] .sy-hint` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.sy-list` | `[class*="pickerList"]` | 3 | 1 | 缺 |
| `.sy-sec-title` | `[class*="pickerGroupTitle"]` | 3 | 16 | 多 |
| `[data-slot="main"] .sy-hint` | `[class*="hint"], [class*="Hint"]` | 1 | 2 | 多 |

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
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）