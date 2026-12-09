# style-diff · library-page / consult

- 设计稿：`.tmp/design/library-page/library-consult.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\consult.html`（视口 562×664）
- 映射表：`style-map.json` 68 条组件 / 本屏参与 17 条
- 稿声明状态：report:咨询报告 / loading:取参数与评分中（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」276 行**（样式 243 / 尺寸 33），折叠成 **121 条待改声明** · 缺 0 · 多 1 · 文案 13 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 咨询·统计徽章 | 113 |
| 咨询·维度分 | 36 |
| 咨询·维度卡 | 28 |
| 咨询·建议横幅 | 18 |
| 咨询·维度问题 | 16 |
| 弹窗 | 12 |
| 弹窗底栏按钮 | 10 |
| 咨询·统计行 | 8 |
| 咨询·维度容器 | 8 |
| 咨询·维度名 | 8 |
| 弹窗底栏 | 6 |
| 弹窗正文 | 4 |
| 咨询·文件名 | 4 |
| 咨询·触发项 | 4 |
| 弹窗头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 咨询·统计徽章 | line-height | 17px | 18px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | padding-top | 1px | 0px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | padding-right | 7px | 6px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | padding-bottom | 1px | 0px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | padding-left | 7px | 6px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | border-top-left-radius | 6px | 5px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | border-top-right-radius | 6px | 5px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | border-bottom-right-radius | 6px | 5px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | border-bottom-left-radius | 6px | 5px | 9 | `.lb-stat[0]` |
| 咨询·统计徽章 | height | 17px | 18px | 9 | `.lb-stat[0]` |
| 咨询·维度卡 | font-size | 14px | 12px | 4 | `.lb-dim[0]` |
| 咨询·维度卡 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 4 | `.lb-dim[0]` |
| 咨询·维度卡 | padding-bottom | 0px | 6px | 4 | `.lb-dim[0]` |
| 咨询·维度问题 | font-size | 12.5px | 12px | 4 | `.lb-dim-issue[0]` |
| 咨询·维度问题 | line-height | 18.75px | 21px | 4 | `.lb-dim-issue[0]` |
| 咨询·维度问题 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 4 | `.lb-dim-issue[0]` |
| 咨询·维度问题 | padding-left | 2px | 0px | 4 | `.lb-dim-issue[0]` |
| 咨询·维度名 | font-size | 12.5px | 12px | 4 | `.lb-dim-name[0]` |
| 咨询·维度名 | line-height | 18.75px | 21px | 4 | `.lb-dim-name[0]` |
| 咨询·维度分 | font-size | 12.5px | 12px | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | line-height | 18.75px | 18px | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | border-top-left-radius | 4px | 5px | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | border-top-right-radius | 4px | 5px | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | border-bottom-right-radius | 4px | 5px | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | border-bottom-left-radius | 4px | 5px | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | white-space | normal | nowrap | 4 | `.lb-dim-score[0]` |
| 咨询·维度分 | height | 18.75px | 18px | 4 | `.lb-dim-score[0]` |
| 咨询·维度卡 | border-bottom-width | 0px | 1px | 3 | `.lb-dim[0]` |
| 咨询·维度卡 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 3 | `.lb-dim[0]` |
| 咨询·维度卡 | padding-top | 8px | 6px | 3 | `.lb-dim[1]` |
| 咨询·维度卡 | border-top-width | 1px | 0px | 3 | `.lb-dim[1]` |
| 咨询·维度卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 3 | `.lb-dim[1]` |
| 咨询·维度分 | width | 13.4844px | 12.9375px | 3 | `.lb-dim-score[0]` |
| 咨询·统计徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 3 | `.lb-stat[4]` |
| 咨询·统计徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 3 | `.lb-stat[4]` |
| 咨询·触发项 | line-height | 19.375px | 21px | 2 | `.lb-reason[0]` |
| 咨询·触发项 | color | rgb(143, 84, 6) | rgb(97, 102, 107) | 2 | `.lb-reason[0]` |
| 咨询·统计徽章 | color | rgb(143, 84, 6) | rgb(57, 103, 199) | 2 | `.lb-stat[0]` |
| 咨询·统计徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 2 | `.lb-stat[0]` |
| 咨询·统计行 | font-size | 14px | 12.5px | 2 | `.lb-stats[0]` |
| 咨询·统计行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 2 | `.lb-stats[0]` |
| 咨询·统计行 | row-gap | 6px | 8px | 2 | `.lb-stats[0]` |
| 咨询·统计行 | column-gap | 6px | 8px | 2 | `.lb-stats[0]` |
| 咨询·建议横幅 | font-size | 13px | 12.5px | 1 | `.sy-alert` |
| 咨询·建议横幅 | line-height | 19.5px | 21px | 1 | `.sy-alert` |
| 咨询·建议横幅 | color | rgb(143, 84, 6) | rgb(97, 102, 107) | 1 | `.sy-alert` |
| 咨询·建议横幅 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `.sy-alert` |
| 咨询·建议横幅 | padding-top | 10px | 8px | 1 | `.sy-alert` |
| 咨询·建议横幅 | padding-right | 14px | 12px | 1 | `.sy-alert` |
| 咨询·建议横幅 | padding-bottom | 10px | 8px | 1 | `.sy-alert` |
| 咨询·建议横幅 | padding-left | 14px | 12px | 1 | `.sy-alert` |
| 咨询·建议横幅 | row-gap | 10px | 6px | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-top-width | 0px | 1px | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-right-width | 0px | 1px | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-bottom-width | 0px | 1px | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-left-width | 0px | 1px | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-top-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-right-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-bottom-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `.sy-alert` |
| 咨询·建议横幅 | border-left-color | rgb(143, 84, 6) | rgb(65, 118, 230 / 0.3) | 1 | `.sy-alert` |
| 咨询·建议横幅 | flex-wrap | nowrap | wrap | 1 | `.sy-alert` |
| 咨询·维度卡 | padding-top | 0px | 6px | 1 | `.lb-dim[0]` |
| 咨询·维度容器 | font-size | 14px | 12.5px | 1 | `.lb-dims` |
| 咨询·维度容器 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.lb-dims` |
| 咨询·维度容器 | padding-top | 1px | 0px | 1 | `.lb-dims` |
| 咨询·维度容器 | padding-right | 2px | 0px | 1 | `.lb-dims` |
| 咨询·维度容器 | padding-bottom | 2px | 0px | 1 | `.lb-dims` |
| 咨询·维度容器 | row-gap | 10px | normal | 1 | `.lb-dims` |
| 咨询·维度容器 | column-gap | 10px | normal | 1 | `.lb-dims` |
| 咨询·维度容器 | display | grid | block | 1 | `.lb-dims` |
| 咨询·维度分 | width | 20.2188px | 19.4062px | 1 | `.lb-dim-score[3]` |
| 咨询·文件名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | 1 | `.lb-mono` |
| 咨询·文件名 | font-size | 12.5px | 11px | 1 | `.lb-mono` |
| 咨询·文件名 | line-height | 18.75px | 16.5px | 1 | `.lb-mono` |
| 咨询·文件名 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.lb-mono` |
| 咨询·统计徽章 | width | 64.2344px | 103.156px | 1 | `.lb-stat[0]` |
| 咨询·统计徽章 | color | rgb(21, 122, 70) | rgb(143, 84, 6) | 1 | `.lb-stat[1]` |
| 咨询·统计徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(143, 84, 6 / 0.1) | 1 | `.lb-stat[1]` |
| 咨询·统计徽章 | width | 84px | 168.203px | 1 | `.lb-stat[1]` |
| 咨询·统计徽章 | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 1 | `.lb-stat[2]` |
| 咨询·统计徽章 | background-color | rgb(235, 238, 242) | rgb(143, 84, 6 / 0.1) | 1 | `.lb-stat[2]` |
| 咨询·统计徽章 | width | 48px | 88.9219px | 1 | `.lb-stat[2]` |
| 咨询·统计徽章 | width | 45.7656px | 78.6406px | 1 | `.lb-stat[3]` |
| 咨询·统计徽章 | width | 66.8906px | 14.6875px | 1 | `.lb-stat[4]` |
| 咨询·统计徽章 | width | 52.2344px | 83.625px | 1 | `.lb-stat[5]` |
| 咨询·统计徽章 | width | 68.4531px | 69.5px | 1 | `.lb-stat[6]` |
| 咨询·统计徽章 | width | 45.7656px | 84.4688px | 1 | `.lb-stat[7]` |
| 咨询·统计徽章 | width | 45.7656px | 64.0625px | 1 | `.lb-stat[8]` |
| 弹窗正文 | font-size | 14px | 12.5px | 1 | `.sy-dialog-body` |
| 弹窗正文 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.sy-dialog-body` |
| 弹窗正文 | row-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗正文 | column-gap | 12px | normal | 1 | `.sy-dialog-body` |
| 弹窗底栏 | padding-top | 12px | 10px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | padding-bottom | 12px | 14px | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | align-items | normal | center | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | flex-wrap | nowrap | wrap | 1 | `.sy-dialog-foot` |
| 弹窗底栏 | width | 486px | 482px | 1 | `.sy-dialog-foot` |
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
| 弹窗头 | width | 478px | 474px | 1 | `.sy-dialog-head` |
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
| 弹窗 | width | 520px | 514px | 1 | `.lb-dlg` |
| 弹窗 | height | 515.5px | 593px | 1 | `.lb-dlg` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 咨询·统计徽章 | 健康评分 89 | consult.healthScore | 1 | `.lb-stat[0]` |
| 咨询·统计徽章 | 建议：可以导入 | consult.recommendation.review | 1 | `.lb-stat[1]` |
| 咨询·统计徽章 | 无硬阻断 | consult.attention | 1 | `.lb-stat[2]` |
| 咨询·统计徽章 | 需处理 2 | consult.dryRun | 1 | `.lb-stat[3]` |
| 咨询·统计徽章 | dry-run 结论 | ×2 | 1 | `.lb-stat[4]` |
| 咨询·统计徽章 | 12 个分区 | consult.sections | 1 | `.lb-stat[5]` |
| 咨询·统计徽章 | 1 482 个条目 | consult.items | 1 | `.lb-stat[6]` |
| 咨询·统计徽章 | 1 处冲突 | consult.conflicts | 1 | `.lb-stat[7]` |
| 咨询·统计徽章 | 2 项风险 | consult.risks | 1 | `.lb-stat[8]` |
| 咨询·维度名 | 配置完整性 | consult.dim.integrity | 1 | `.lb-dim-name[0]` |
| 咨询·维度名 | 插件兼容 | consult.dim.compatibility | 1 | `.lb-dim-name[1]` |
| 咨询·维度名 | 凭据齐全 | consult.dim.sensitive | 1 | `.lb-dim-name[2]` |
| 咨询·维度名 | 路径映射 | consult.dim.migratability | 1 | `.lb-dim-name[3]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.lb-stat` | `[data-cm-dialog] [class*="badge"]` | 9 | 13 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：dlg.footPrimary .sy-dialog-foot .sy-btn-primary（映射表要改）