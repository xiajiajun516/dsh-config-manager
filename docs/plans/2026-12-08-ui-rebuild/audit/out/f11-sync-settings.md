# style-diff · sync-page / sync-settings

- 设计稿：`.tmp/design/sync-page/sync-settings.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-settings.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 20 条
- 稿声明状态：p1:同步内容 / p2:加密 / p3:选择会话 / p4:插件数据 / p5:插件数据未选（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」298 行**（样式 270 / 尺寸 28），折叠成 **58 条待改声明** · 缺 0 · 多 1 · 文案 13 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 设置行 | 130 |
| 复选框 | 98 |
| 设置行标签 | 36 |
| 灰色说明 | 12 |
| 设置弹窗壳 | 10 |
| 弹窗标题 | 6 |
| 弹窗正文 | 6 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 复选框 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 14 | `[data-slot="main"] .sy-check[0]` |
| 复选框 | font-size | 13px | 13.3333px | 14 | `[data-slot="main"] .sy-check[0]` |
| 复选框 | line-height | 19.5px | normal | 14 | `[data-slot="main"] .sy-check[0]` |
| 复选框 | overflow | hidden | visible | 14 | `[data-slot="main"] .sy-check[0]` |
| 复选框 | width | 14px | 16px | 12 | `[data-slot="main"] .sy-check[0]` |
| 复选框 | height | 14px | 16px | 12 | `[data-slot="main"] .sy-check[0]` |
| 设置行 | font-size | 13px | 12.5px | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | line-height | 19.5px | 21px | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | padding-right | 12px | 0px | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | padding-left | 12px | 0px | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | row-gap | 10px | 4px | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | column-gap | 10px | 4px | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | align-items | center | normal | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行 | flex-direction | row | column | 12 | `[data-slot="main"] .sy-sec-row[0]` |
| 设置行标签 | font-size | 13px | 12.5px | 12 | `[data-slot="main"] .sy-sec-name[0]` |
| 设置行标签 | font-weight | 400 | 500 | 12 | `[data-slot="main"] .sy-sec-name[0]` |
| 设置行标签 | line-height | 19.5px | 21px | 12 | `[data-slot="main"] .sy-sec-name[0]` |
| 设置行 | border-top-width | 1px | 0px | 11 | `[data-slot="main"] .sy-sec-row[1]` |
| 设置行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 11 | `[data-slot="main"] .sy-sec-row[1]` |
| 复选框 | color | rgb(65, 118, 230) | rgb(255, 255, 255) | 10 | `[data-slot="main"] .sy-check[0]` |
| 复选框 | color | rgb(91, 96, 104) | rgb(255, 255, 255) | 4 | `[data-slot="main"] .sy-check[9]` |
| 复选框 | width | 14px | 13px | 2 | `[data-slot="main"] .sy-check[12]` |
| 复选框 | height | 14px | 13px | 2 | `[data-slot="main"] .sy-check[12]` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-hint` |
| 设置弹窗壳 | border-top-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-right-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-bottom-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-left-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 设置弹窗壳 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | padding-top | 0px | 8px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | display | grid | block | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗标题 | font-size | 15px | 14px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | font-weight | 600 | 400 | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | line-height | 22.5px | 21px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | padding-top | 0px | 12px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | padding-right | 0px | 14px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | padding-left | 0px | 14px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-hint` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 灰色说明 | 已选 9 / 12 个分区 | WebDAV 服务器 / 对象存储（S3 兼容） / GitHub Gist | 1 | `[data-slot="main"] .sy-hint` |
| 设置行标签 | 界面 | Provider 与模型 | 1 | `[data-slot="main"] .sy-sec-name[1]` |
| 设置行标签 | 模型提供方 | 插件清单 | 1 | `[data-slot="main"] .sy-sec-name[2]` |
| 设置行标签 | 插件 | 附加文件 | 1 | `[data-slot="main"] .sy-sec-name[3]` |
| 设置行标签 | 提示词 | 插件数据 | 1 | `[data-slot="main"] .sy-sec-name[4]` |
| 设置行标签 | 技能 | MCP 服务器 | 1 | `[data-slot="main"] .sy-sec-name[5]` |
| 设置行标签 | Agent 预设 | 提示词 | 1 | `[data-slot="main"] .sy-sec-name[6]` |
| 设置行标签 | Agent 指令 | 技能 | 1 | `[data-slot="main"] .sy-sec-name[7]` |
| 设置行标签 | 本机自身 | 工作区 | 1 | `[data-slot="main"] .sy-sec-name[8]` |
| 设置行标签 | MCP 服务 | UI 偏好 | 1 | `[data-slot="main"] .sy-sec-name[9]` |
| 设置行标签 | 工作区 | 历史会话 | 1 | `[data-slot="main"] .sy-sec-name[10]` |
| 设置行标签 | 会话 | 会话附件 | 1 | `[data-slot="main"] .sy-sec-name[11]` |
| 灰色说明 | 已选 9 / 12 个分区 | WebDAV 服务器 / 对象存储（S3 兼容） / GitHub Gist | 1 | `[data-slot="main"] .sy-hint` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-dialog-title` | `[class*="dialogHeader"]` | 1 | 2 | 多 |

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
- 映射表选择器在设计稿里 0 命中：sync-set-group-title [data-slot="main"] .sy-pd-gname（映射表要改）