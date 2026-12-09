# style-diff · sync-page / sync-channel-config

- 设计稿：`.tmp/design/sync-page/sync-channel-config.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-channel-config.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 18 条
- 稿声明状态：git:Git 已登录 / git-pick:仓库下拉 / git-new:新建仓库 / webdav:WebDAV / s3:对象存储 / gist:Gist（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」88 行**（样式 84 / 尺寸 4），折叠成 **56 条待改声明** · 缺 1 · 多 4 · 文案 5 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 输入框 | 20 |
| 提示条 | 16 |
| 表单标签 | 16 |
| 表单行 | 14 |
| 通道配置弹窗壳 | 10 |
| 弹窗标题 | 6 |
| 字段说明 | 6 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 表单标签 | font-size | 12.5px | 11px | 4 | `[data-slot="main"] .sy-form-label[0]` |
| 表单标签 | font-weight | 400 | 600 | 4 | `[data-slot="main"] .sy-form-label[0]` |
| 表单标签 | line-height | 18.75px | 21px | 4 | `[data-slot="main"] .sy-form-label[0]` |
| 表单标签 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 4 | `[data-slot="main"] .sy-form-label[0]` |
| 表单行 | display | grid | flex | 4 | `[data-slot="main"] .sy-form-row[0]` |
| 表单行 | flex-direction | row | column | 4 | `[data-slot="main"] .sy-form-row[0]` |
| 表单行 | font-size | 14px | 12.5px | 3 | `[data-slot="main"] .sy-form-row[1]` |
| 表单行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `[data-slot="main"] .sy-form-row[1]` |
| 输入框 | font-size | 13px | 12.5px | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | line-height | 13px | 21px | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | padding-right | 10px | 8px | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | padding-left | 10px | 8px | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | width | 486px | 482px | 2 | `[data-slot="main"] .sy-input[0]` |
| 输入框 | height | 30px | 28px | 2 | `[data-slot="main"] .sy-input[0]` |
| 提示条 | font-size | 13px | 12.5px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | color | rgb(42, 93, 158) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | background-color | rgb(42, 93, 158 / 0.08) | rgb(245, 158, 11 / 0.12) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-top | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-right | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-bottom | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-left | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-top-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-right-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-left-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-top-color | rgb(42, 93, 158) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-right-color | rgb(42, 93, 158) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-bottom-color | rgb(42, 93, 158) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-left-color | rgb(42, 93, 158) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 通道配置弹窗壳 | border-top-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-right-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-bottom-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-left-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 通道配置弹窗壳 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-dialog` |
| 字段说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-form-hint` |
| 字段说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-form-hint` |
| 字段说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-form-hint` |
| 字段说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-form-hint` |
| 字段说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-form-hint` |
| 字段说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-form-hint` |
| 弹窗标题 | font-size | 15px | 14px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | font-weight | 600 | 400 | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | line-height | 22.5px | 21px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | padding-top | 0px | 12px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | padding-right | 0px | 14px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | padding-left | 0px | 14px | 1 | `[data-slot="main"] .sy-dialog-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 表单标签 | GitHub 登录 | 选择历史快照 | 1 | `[data-slot="main"] .sy-form-label[0]` |
| 表单标签 | 仓库 | 从我的仓库中选择 | 1 | `[data-slot="main"] .sy-form-label[1]` |
| 表单标签 | 仓库地址 * | 仓库地址 | 1 | `[data-slot="main"] .sy-form-label[2]` |
| 表单标签 | 访问令牌（可选） | 仓库内子目录 | 1 | `[data-slot="main"] .sy-form-label[3]` |
| 字段说明 | 私有仓库 · 最近推送 2 小时前 | WebDAV 服务器 / 对象存储（S3 兼容） / GitHub Gist | 1 | `[data-slot="main"] .sy-form-hint` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-form-hint` | `[class*="hint"], [class*="Hint"]` | 2 | 1 | 缺 |
| `[data-slot="main"] .sy-dialog-title` | `[class*="dialogHeader"]` | 1 | 2 | 多 |
| `[data-slot="main"] .sy-form-row` | `[class*="field"]:not([class*="fieldLabel"])` | 4 | 5 | 多 |
| `[data-slot="main"] .sy-form-label` | `[class*="fieldLabel"]` | 4 | 5 | 多 |
| `[data-slot="main"] .sy-input` | `[class*="input"]` | 2 | 3 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card [data-slot="main"] .sy-card（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）