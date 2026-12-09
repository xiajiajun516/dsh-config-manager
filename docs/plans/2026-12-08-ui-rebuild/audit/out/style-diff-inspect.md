# style-diff · library-page / inspect

- 设计稿：`.tmp/design/library-page/library-inspect.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\inspect.html`（视口 562×664）
- 映射表：`style-map.json` 68 条组件 / 本屏参与 18 条
- 稿声明状态：result:分区与差异 / encrypted:加密备份（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」240 行**（样式 218 / 尺寸 22），折叠成 **91 条待改声明** · 缺 2 · 多 8 · 文案 9 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 查看·分组卡 | 39 |
| 查看·组头 | 39 |
| 查看·组计数 | 39 |
| 查看·行前点 | 30 |
| 查看·明细行 | 20 |
| 查看·分区名 | 20 |
| 查看·组名 | 15 |
| 查看·行描述 | 15 |
| 弹窗底栏按钮 | 10 |
| 弹窗底栏 | 4 |
| 查看·文件名 | 4 |
| 弹窗 | 2 |
| 弹窗正文 | 2 |
| 弹窗头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 查看·明细行 | font-size | 12.5px | 14px | 5 | `.lb-item[0]` |
| 查看·明细行 | line-height | 18.75px | 21px | 5 | `.lb-item[0]` |
| 查看·分区名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | 5 | `.lb-item-ad[0]` |
| 查看·分区名 | font-size | 12.5px | 14px | 5 | `.lb-item-ad[0]` |
| 查看·分区名 | line-height | 18.75px | 21px | 5 | `.lb-item-ad[0]` |
| 查看·分区名 | color | rgb(42, 93, 158) | rgb(65, 118, 230) | 5 | `.lb-item-ad[0]` |
| 查看·行描述 | font-size | 12.5px | 14px | 5 | `.lb-item-desc[0]` |
| 查看·行描述 | line-height | 18.75px | 21px | 5 | `.lb-item-desc[0]` |
| 查看·行描述 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 5 | `.lb-item-desc[0]` |
| 查看·行前点 | font-size | 12.5px | 14px | 5 | `.lb-item-dot[0]` |
| 查看·行前点 | line-height | 18.75px | 21px | 5 | `.lb-item-dot[0]` |
| 查看·行前点 | background-color | rgb(91, 96, 104) | rgb(15, 17, 21) | 5 | `.lb-item-dot[0]` |
| 查看·行前点 | opacity | 1 | 0.55 | 5 | `.lb-item-dot[0]` |
| 查看·行前点 | width | 5px | 3px | 5 | `.lb-item-dot[0]` |
| 查看·行前点 | height | 5px | 3px | 5 | `.lb-item-dot[0]` |
| 查看·分组卡 | border-top-width | 1px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-right-width | 1px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-bottom-width | 1px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-left-width | 1px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-top-left-radius | 12px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-top-right-radius | 12px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-bottom-right-radius | 12px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | border-bottom-left-radius | 12px | 0px | 3 | `.lb-group[0]` |
| 查看·分组卡 | overflow | hidden | visible | 3 | `.lb-group[0]` |
| 查看·组计数 | font-size | 12.5px | 12px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | line-height | 18.75px | 18px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | padding-right | 5px | 6px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | padding-left | 5px | 6px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | border-top-left-radius | 4px | 5px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | border-top-right-radius | 4px | 5px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | border-bottom-right-radius | 4px | 5px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | border-bottom-left-radius | 4px | 5px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | white-space | normal | nowrap | 3 | `.lb-group-n[0]` |
| 查看·组计数 | width | 6.75px | 6.46875px | 3 | `.lb-group-n[0]` |
| 查看·组计数 | height | 18.75px | 18px | 3 | `.lb-group-n[0]` |
| 查看·组头 | font-size | 12.5px | 14px | 3 | `.lb-group-head[0]` |
| 查看·组头 | line-height | 18.75px | 21px | 3 | `.lb-group-head[0]` |
| 查看·组头 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 3 | `.lb-group-head[0]` |
| 查看·组头 | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 3 | `.lb-group-head[0]` |
| 查看·组头 | padding-top | 8px | 0px | 3 | `.lb-group-head[0]` |
| 查看·组头 | padding-right | 12px | 0px | 3 | `.lb-group-head[0]` |
| 查看·组头 | padding-bottom | 8px | 0px | 3 | `.lb-group-head[0]` |
| 查看·组头 | padding-left | 12px | 0px | 3 | `.lb-group-head[0]` |
| 查看·组头 | row-gap | 6px | 8px | 3 | `.lb-group-head[0]` |
| 查看·组头 | column-gap | 6px | 8px | 3 | `.lb-group-head[0]` |
| 查看·组头 | border-bottom-width | 1px | 0px | 3 | `.lb-group-head[0]` |
| 查看·组头 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 3 | `.lb-group-head[0]` |
| 查看·组头 | align-items | center | baseline | 3 | `.lb-group-head[0]` |
| 查看·组名 | font-size | 12.5px | 11px | 3 | `.lb-group-name[0]` |
| 查看·组名 | font-weight | 500 | 700 | 3 | `.lb-group-name[0]` |
| 查看·组名 | line-height | 18.75px | 21px | 3 | `.lb-group-name[0]` |
| 查看·组名 | letter-spacing | normal | 0.22px | 3 | `.lb-group-name[0]` |
| 查看·组名 | color | rgb(74, 79, 87) | rgb(129, 133, 140) | 3 | `.lb-group-name[0]` |
| 查看·明细行 | row-gap | 6px | normal | 2 | `.lb-item[0]` |
| 查看·明细行 | column-gap | 6px | normal | 2 | `.lb-item[0]` |
| 查看·明细行 | display | flex | block | 2 | `.lb-item[0]` |
| 查看·明细行 | align-items | baseline | normal | 2 | `.lb-item[0]` |
| 查看·明细行 | overflow | visible | auto | 2 | `.lb-item[0]` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗底栏 | align-items | normal | center | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | flex-wrap | nowrap | wrap | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | width | 486px | 488px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | height | 32px | 28px | 1 | `.sy-dialog-foot` |
| 弹窗底栏按钮 | font-size | 13px | 12px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | line-height | 13px | 15px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | padding-right | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | padding-left | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-top-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-top-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | width | 56px | 46px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | height | 32px | 28px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗头 | width | 478px | 480px | 1 | `.sy-dialog-head` |
| 弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | color(srgb 0.0588235 0.0666667 0.0823529 / 0.28) 0px 24px 64px 0px | 1 | `.lb-dlg` |
| 弹窗 | height | 587.75px | 593px | 1 | `.lb-dlg` |
| 查看·组计数 | color | rgb(91, 96, 104) | rgb(192, 19, 19) | 1 | `.lb-group-n[0]` |
| 查看·组计数 | background-color | rgb(235, 238, 242) | rgb(236, 19, 19 / 0.1) | 1 | `.lb-group-n[0]` |
| 查看·组计数 | color | rgb(91, 96, 104) | rgb(57, 103, 199) | 1 | `.lb-group-n[1]` |
| 查看·组计数 | background-color | rgb(235, 238, 242) | rgb(65, 118, 230 / 0.1) | 1 | `.lb-group-n[1]` |
| 查看·组计数 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `.lb-group-n[2]` |
| 查看·组计数 | background-color | rgb(235, 238, 242) | rgb(143, 84, 6 / 0.1) | 1 | `.lb-group-n[2]` |
| 查看·文件名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | 1 | `.lb-mono` |
| 查看·文件名 | font-size | 12.5px | 11px | 1 | `.lb-mono` |
| 查看·文件名 | line-height | 18.75px | 16.5px | 1 | `.lb-mono` |
| 查看·文件名 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.lb-mono` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 弹窗标题 | 查看与对比 | 查看 / 对比 | 1 | `.sy-dialog-title` |
| 查看·组名 | 冲突 | 包含的分区 | 1 | `.lb-group-name[0]` |
| 查看·组名 | 变更 | 与此备份的差异（只读预览） | 1 | `.lb-group-name[1]` |
| 查看·组名 | 路径映射 | 变更明细 | 1 | `.lb-group-name[2]` |
| 查看·分区名 | settings: | 设置: | 1 | `.lb-item-ad[0]` |
| 查看·分区名 | ui: | UI 偏好: | 1 | `.lb-item-ad[1]` |
| 查看·分区名 | prompts: | 提示词: | 1 | `.lb-item-ad[2]` |
| 查看·分区名 | skills: | 技能: | 1 | `.lb-item-ad[3]` |
| 查看·分区名 | mcp: | MCP 服务器: | 1 | `.lb-item-ad[4]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.lb-badge` | `[data-cm-dialog] [class*="inspectBadge"]` | 8 个 | 0 个 | 缺 |
| `.lb-stat` | `[data-cm-dialog] [class*="inspectBadge"]` | 6 个 | 0 个 | 缺 |
| `.lb-group` | `[data-cm-dialog] [class*="inspectSubGroup"]` | 3 | 4 | 多 |
| `.lb-group-head` | `[data-cm-dialog] [class*="groupHeader"]` | 3 | 4 | 多 |
| `.lb-group-name` | `[data-cm-dialog] [class*="groupLabel"]` | 3 | 7 | 多 |
| `.lb-group-n` | `[data-cm-dialog] [class*="groupHeader"] [class*="badge"]` | 3 | 4 | 多 |
| `.lb-item` | `[data-cm-dialog] [class*="inspectItem"]` | 5 | 299 | 多 |
| `.lb-item-dot` | `[data-cm-dialog] [class*="inspectDot"]` | 5 | 295 | 多 |
| `.lb-item-ad` | `[data-cm-dialog] [class*="inspectAdapter"]` | 5 | 295 | 多 |
| `.lb-item-desc` | `[data-cm-dialog] [class*="inspectDesc"]` | 5 | 295 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）
- inspect.badge: 实现侧 0 命中 [data-cm-dialog] [class*="inspectBadge"] —— 要么元素缺失，要么选择器要改
- inspect.stat: 实现侧 0 命中 [data-cm-dialog] [class*="inspectBadge"] —— 要么元素缺失，要么选择器要改