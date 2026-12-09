# style-diff · library-page / pull

- 设计稿：`.tmp/design/library-page/library-pull.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\pull.html`（视口 562×664）
- 映射表：`style-map.json` 68 条组件 / 本屏参与 12 条
- 稿声明状态：pull:拉取即导入 / download:下载 / failed:失败（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」78 行**（样式 67 / 尺寸 11），折叠成 **78 条待改声明** · 缺 0 · 多 1 · 文案 2 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 拉取·转圈 | 17 |
| 弹窗 | 12 |
| 弹窗底栏按钮 | 12 |
| 拉取·进度轨 | 8 |
| 拉取·文件名 | 7 |
| 拉取·进度条 | 7 |
| 弹窗底栏 | 6 |
| 弹窗正文 | 4 |
| 拉取·状态行 | 4 |
| 弹窗头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `.sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗底栏 | padding-top | 12px | 10px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | padding-bottom | 12px | 14px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | align-items | normal | center | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | flex-wrap | nowrap | wrap | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | width | 426px | 482px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | height | 32px | 28px | 1 | `.sy-dialog-foot` |
| 弹窗底栏按钮 | font-size | 13px | 12px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | line-height | 13px | 15px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | opacity | 1 | 0.4 | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | padding-right | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | padding-left | 14px | 10px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-top-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-top-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | width | 56px | 46px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗底栏按钮 | height | 32px | 28px | 1 | `.sy-dialog-foot .sy-btn:not(.sy-btn-primary):not(.sy-btn-danger)` |
| 弹窗头 | width | 418px | 474px | 1 | `.sy-dialog-head` |
| 弹窗 | border-top-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-right-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-bottom-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-left-width | 1px | 0px | 1 | `.lb-dlg` |
| 弹窗 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-dlg` |
| 弹窗 | box-shadow | rgba(0, 0, 0, 0.28) 0px 24px 64px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px | 1 | `.lb-dlg` |
| 弹窗 | overflow | hidden | visible | 1 | `.lb-dlg` |
| 弹窗 | width | 460px | 514px | 1 | `.lb-dlg` |
| 弹窗 | height | 219.25px | 168px | 1 | `.lb-dlg` |
| 拉取·进度条 | font-size | 14px | 12.5px | 1 | `.lb-track > i` |
| 拉取·进度条 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.lb-track > i` |
| 拉取·进度条 | border-top-left-radius | 2px | 999px | 1 | `.lb-track > i` |
| 拉取·进度条 | border-top-right-radius | 2px | 999px | 1 | `.lb-track > i` |
| 拉取·进度条 | border-bottom-right-radius | 2px | 999px | 1 | `.lb-track > i` |
| 拉取·进度条 | border-bottom-left-radius | 2px | 999px | 1 | `.lb-track > i` |
| 拉取·进度条 | width | 142.109px | 161.156px | 1 | `.lb-track > i` |
| 拉取·文件名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 1 | `.lb-pull-file` |
| 拉取·文件名 | font-size | 12.5px | 11px | 1 | `.lb-pull-file` |
| 拉取·文件名 | line-height | 18.75px | 21px | 1 | `.lb-pull-file` |
| 拉取·文件名 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.lb-pull-file` |
| 拉取·文件名 | white-space | normal | nowrap | 1 | `.lb-pull-file` |
| 拉取·文件名 | text-overflow | clip | ellipsis | 1 | `.lb-pull-file` |
| 拉取·文件名 | overflow | visible | hidden | 1 | `.lb-pull-file` |
| 拉取·状态行 | font-size | 13px | 12.5px | 1 | `.lb-pull` |
| 拉取·状态行 | line-height | 19.5px | 21px | 1 | `.lb-pull` |
| 拉取·状态行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.lb-pull` |
| 拉取·状态行 | justify-content | normal | space-between | 1 | `.lb-pull` |
| 拉取·转圈 | font-size | 13px | 12px | 1 | `.lb-spin` |
| 拉取·转圈 | font-weight | 400 | 500 | 1 | `.lb-spin` |
| 拉取·转圈 | line-height | 19.5px | 21px | 1 | `.lb-spin` |
| 拉取·转圈 | border-top-width | 2px | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-right-width | 2px | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-bottom-width | 2px | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-left-width | 2px | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-top-color | rgb(65, 118, 230) | rgb(15, 17, 21) | 1 | `.lb-spin` |
| 拉取·转圈 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-spin` |
| 拉取·转圈 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-spin` |
| 拉取·转圈 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.lb-spin` |
| 拉取·转圈 | border-top-left-radius | 50% | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-top-right-radius | 50% | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-bottom-right-radius | 50% | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | border-bottom-left-radius | 50% | 0px | 1 | `.lb-spin` |
| 拉取·转圈 | width | 14px | 112.766px | 1 | `.lb-spin` |
| 拉取·转圈 | height | 14px | 21px | 1 | `.lb-spin` |
| 拉取·进度轨 | font-size | 14px | 12.5px | 1 | `.lb-track` |
| 拉取·进度轨 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.lb-track` |
| 拉取·进度轨 | background-color | rgb(235, 238, 242) | rgb(0, 0, 0 / 0.031) | 1 | `.lb-track` |
| 拉取·进度轨 | border-top-left-radius | 2px | 999px | 1 | `.lb-track` |
| 拉取·进度轨 | border-top-right-radius | 2px | 999px | 1 | `.lb-track` |
| 拉取·进度轨 | border-bottom-right-radius | 2px | 999px | 1 | `.lb-track` |
| 拉取·进度轨 | border-bottom-left-radius | 2px | 999px | 1 | `.lb-track` |
| 拉取·进度轨 | width | 418px | 474px | 1 | `.lb-track` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 弹窗标题 | 拉取快照 | 拉取远端快照 | 1 | `.sy-dialog-title` |
| 拉取·文件名 | dsh-config-remote-20261206-234108.zip | dsh-config-remote-20261206-234100.zip | 1 | `.lb-pull-file` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.lb-spin` | `[data-cm-dialog] [class*="spinner"]` | 1 | 5 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）