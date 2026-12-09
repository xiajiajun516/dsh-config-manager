# style-diff · sync-page / sync-autosync

- 设计稿：`.tmp/design/sync-page/sync-autosync.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\sync-autosync.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 24 条
- 稿声明状态：on:已开启 / off:已暂停 / pick:选择分区（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」199 行**（样式 186 / 尺寸 13），折叠成 **102 条待改声明** · 缺 0 · 多 5 · 文案 16 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 设置行 | 60 |
| 行内次按钮 | 36 |
| 下拉触发器 | 24 |
| 灰色说明 | 12 |
| 同步设置弹窗 | 12 |
| 设置行标签 | 12 |
| 状态徽章 | 9 |
| 总开关 | 9 |
| 运行状态徽章 | 9 |
| 弹窗正文 | 6 |
| 弹窗头行 | 4 |
| 弹窗标题 | 3 |
| 下拉文字 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 设置行 | font-size | 13px | 12.5px | 8 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行 | line-height | 19.5px | 21px | 8 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 8 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行 | row-gap | 10px | 8px | 8 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行 | column-gap | 10px | 8px | 8 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行 | justify-content | normal | space-between | 8 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行标签 | line-height | 18.75px | 15.625px | 6 | `[data-slot="main"] .sy-form-label[0]` |
| 设置行标签 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 6 | `[data-slot="main"] .sy-form-label[0]` |
| 设置行 | border-bottom-width | 0px | 1px | 6 | `[data-slot="main"] .sy-auto-row[0]` |
| 设置行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 6 | `[data-slot="main"] .sy-auto-row[0]` |
| 行内次按钮 | font-size | 13px | 12px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | line-height | 13px | 15px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | padding-right | 14px | 10px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | padding-left | 14px | 10px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | border-top-left-radius | 12px | 8px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | border-top-right-radius | 12px | 8px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | border-bottom-right-radius | 12px | 8px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | border-bottom-left-radius | 12px | 8px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | height | 32px | 28px | 3 | `[data-slot="main"] .sy-btn[0]` |
| 下拉触发器 | line-height | 12.5px | 21px | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉触发器 | padding-right | 10px | 8px | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉触发器 | padding-left | 10px | 8px | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉触发器 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉触发器 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉触发器 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉触发器 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .sy-select[0]` |
| 下拉文字 | line-height | 12.5px | 21px | 3 | `[data-slot="main"] .sy-select-label[0]` |
| 下拉触发器 | width | 200px | 240px | 2 | `[data-slot="main"] .sy-select[1]` |
| 运行状态徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | padding-right | 0px | 6px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | padding-left | 0px | 6px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | border-top-left-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | border-top-right-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | border-bottom-right-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | border-bottom-left-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 运行状态徽章 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-ch-badge` |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | padding-top | 0px | 8px | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `[data-slot="main"] .sy-dialog-body` |
| 弹窗正文 | display | grid | block | 1 | `[data-slot="main"] .sy-dialog-body` |
| 行内次按钮 | width | 56px | 70px | 1 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | width | 56px | 82px | 1 | `[data-slot="main"] .sy-btn[1]` |
| 行内次按钮 | color | rgb(255, 255, 255) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-btn[2]` |
| 行内次按钮 | background-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0) | 1 | `[data-slot="main"] .sy-btn[2]` |
| 行内次按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .sy-btn[2]` |
| 行内次按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .sy-btn[2]` |
| 行内次按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .sy-btn[2]` |
| 行内次按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .sy-btn[2]` |
| 行内次按钮 | width | 56px | 46px | 1 | `[data-slot="main"] .sy-btn[2]` |
| 同步设置弹窗 | border-top-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-right-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-bottom-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-left-width | 1px | 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | overflow | hidden | visible | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | width | 520px | 514px | 1 | `[data-slot="main"] .sy-dialog` |
| 同步设置弹窗 | height | 518.5px | 561.234px | 1 | `[data-slot="main"] .sy-dialog` |
| 弹窗头行 | padding-top | 14px | 12px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗头行 | padding-right | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗头行 | padding-bottom | 10px | 0px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 弹窗头行 | padding-left | 16px | 14px | 1 | `[data-slot="main"] .sy-dialog-head` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-hint` |
| 下拉触发器 | width | 200px | 468px | 1 | `[data-slot="main"] .sy-select[0]` |
| 总开关 | font-size | 14px | 12.5px | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | background-color | rgb(65, 118, 230) | rgb(0, 0, 0 / 0) | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | border-top-left-radius | 999px | 0px | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | border-top-right-radius | 999px | 0px | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | border-bottom-right-radius | 999px | 0px | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | border-bottom-left-radius | 999px | 0px | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | width | 34px | 52px | 1 | `[data-slot="main"] .sy-switch` |
| 总开关 | height | 20px | 19px | 1 | `[data-slot="main"] .sy-switch` |
| 弹窗标题 | font-size | 15px | 13px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | font-weight | 600 | 500 | 1 | `[data-slot="main"] .sy-dialog-title` |
| 弹窗标题 | line-height | 22.5px | 21px | 1 | `[data-slot="main"] .sy-dialog-title` |
| 状态徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | padding-right | 0px | 6px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | padding-left | 0px | 6px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-top-left-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-top-right-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-bottom-right-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | border-bottom-left-radius | 0px | 5px | 1 | `[data-slot="main"] .sy-ch-badge` |
| 状态徽章 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-ch-badge` |
| 灰色说明 | font-size | 12px | 11px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | line-height | 18px | 21px | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | white-space | normal | nowrap | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | text-overflow | clip | ellipsis | 1 | `[data-slot="main"] .sy-hint` |
| 灰色说明 | overflow | visible | hidden | 1 | `[data-slot="main"] .sy-hint` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 状态徽章 | 运行中 | 12 个待推 | 1 | `[data-slot="main"] .sy-ch-badge` |
| 灰色说明 | Git 私有仓库 | WebDAV 服务器 / 对象存储（S3 兼容） / GitHub Gist | 1 | `[data-slot="main"] .sy-hint` |
| 设置行标签 | 间隔 | 本地改动即时同步 | 1 | `[data-slot="main"] .sy-form-label[0]` |
| 设置行标签 | 方向 | 失败时整体回滚 | 1 | `[data-slot="main"] .sy-form-label[1]` |
| 设置行标签 | 冲突策略 | 兜底轮询间隔 | 1 | `[data-slot="main"] .sy-form-label[2]` |
| 设置行标签 | 自动应用 | 双侧都改时 | 1 | `[data-slot="main"] .sy-form-label[3]` |
| 设置行标签 | 上次运行 | 自动应用分区 | 1 | `[data-slot="main"] .sy-form-label[4]` |
| 设置行标签 | 下次运行 | 加密备份 | 1 | `[data-slot="main"] .sy-form-label[5]` |
| 下拉文字 | 每 15 分钟 | 最新快照 | 1 | `[data-slot="main"] .sy-select-label[0]` |
| 下拉文字 | 推送本机改动 | 30 分钟 | 1 | `[data-slot="main"] .sy-select-label[1]` |
| 下拉文字 | 停下来问我 | 保留冲突待我确认 | 1 | `[data-slot="main"] .sy-select-label[2]` |
| 运行状态徽章 | 运行中 | 12 个待推 | 1 | `[data-slot="main"] .sy-ch-badge` |
| 灰色说明 | Git 私有仓库 | WebDAV 服务器 / 对象存储（S3 兼容） / GitHub Gist | 1 | `[data-slot="main"] .sy-hint` |
| 行内次按钮 | 选择 | 先看差异 | 1 | `[data-slot="main"] .sy-btn[0]` |
| 行内次按钮 | 取消 | 回到某一版 | 1 | `[data-slot="main"] .sy-btn[1]` |
| 行内次按钮 | 保存 | 设置 | 1 | `[data-slot="main"] .sy-btn[2]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-ch-badge` | `[class*="badge"]` | 1 | 7 | 多 |
| `[data-slot="main"] .sy-form-label` | `[class*="settingsRowLabel"]` | 6 | 8 | 多 |
| `[data-slot="main"] .sy-switch` | `[class*="switchRoot"]` | 1 | 5 | 多 |
| `[data-slot="main"] .sy-ch-badge` | `[class*="badge"]` | 1 | 7 | 多 |
| `[data-slot="main"] .sy-btn` | `[class*="ghostButton"]` | 3 | 6 | 多 |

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
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）