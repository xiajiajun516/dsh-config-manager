# style-diff · market-chat / market-detail-dark

- 设计稿：`.tmp/design/market-chat/market-detail-dark.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\market-detail-dark.html`（视口 562×664）
- 映射表：`style-map.json` 391 条组件 / 本屏参与 28 条
- 稿声明状态：preview:分析结果 / select:选择内容 / conflict:解决冲突 / confirm:确认导入 / result:导入结果 / loading:下载并校验中 / invalid:校验未通过 / failed:下载失败
- 稿的 data-state：`preview`（门控块 8 个 / 可见 1 个；可用态：[confirm,conflict,failed,invalid,loading,preview,result,select]）

**「改」493 行**（样式 489 / 尺寸 4），折叠成 **182 条待改声明** · 缺 9 · 多 3 · 文案 13 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 复核·事实项 | 150 |
| 复核·事实值 | 56 |
| 复核·事实标签 | 55 |
| 复核·步骤序号 | 36 |
| 卡容器 | 34 |
| 复核·卡 | 34 |
| 复核·提示带 | 18 |
| 提示条 | 16 |
| 复核·次按钮 | 15 |
| 复核·步骤 | 12 |
| 复核·步骤名 | 12 |
| 复核·主按钮 | 12 |
| 复核·事实栅格 | 10 |
| 复核·步骤条 | 6 |
| 复核·页头块 | 6 |
| 页标题 | 5 |
| 复核·页标题 | 5 |
| 页副标题 | 3 |
| 复核·整页滚动区 | 3 |
| 复核·页副标题 | 3 |
| 复核·页脚动作行 | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 复核·事实项 | font-size | 12.5px | 14px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | line-height | 18.75px | 21px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | padding-top | 6px | 0px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | padding-right | 14px | 0px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | padding-bottom | 6px | 0px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | padding-left | 14px | 0px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | row-gap | 12px | 2px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | column-gap | 12px | 2px | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | align-items | center | normal | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | justify-content | space-between | normal | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实项 | flex-direction | row | column | 11 | `[data-slot="main"] .hm-comp-row[0]` |
| 复核·事实标签 | font-size | 12.5px | 11px | 11 | `[data-slot="main"] .hm-comp-name[0]` |
| 复核·事实标签 | font-weight | 500 | 400 | 11 | `[data-slot="main"] .hm-comp-name[0]` |
| 复核·事实标签 | line-height | 18.75px | 21px | 11 | `[data-slot="main"] .hm-comp-name[0]` |
| 复核·事实标签 | color | rgb(249, 250, 251) | rgb(129, 133, 140) | 11 | `[data-slot="main"] .hm-comp-name[0]` |
| 复核·事实标签 | white-space | normal | nowrap | 11 | `[data-slot="main"] .hm-comp-name[0]` |
| 复核·事实项 | border-top-width | 1px | 0px | 9 | `[data-slot="main"] .hm-comp-row[1]` |
| 复核·事实项 | border-top-color | rgb(255, 255, 255 / 0.16) | rgb(15, 17, 21) | 9 | `[data-slot="main"] .hm-comp-row[1]` |
| 复核·事实值 | font-weight | 400 | 600 | 8 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·事实值 | line-height | 18px | 21px | 8 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·事实值 | color | rgb(166, 172, 180) | rgb(15, 17, 21) | 8 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·事实值 | white-space | normal | nowrap | 8 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·事实值 | text-overflow | clip | ellipsis | 8 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·事实值 | overflow | visible | hidden | 8 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·事实值 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | 7 | `[data-slot="main"] .hm-comp-meta[0]` |
| 复核·步骤 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 4 | `[data-slot="main"] .hm-wire-step[0]` |
| 复核·步骤 | row-gap | 6px | 4px | 4 | `[data-slot="main"] .hm-wire-step[0]` |
| 复核·步骤 | column-gap | 6px | 4px | 4 | `[data-slot="main"] .hm-wire-step[0]` |
| 复核·步骤序号 | font-size | 12px | 11px | 4 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | font-weight | 600 | 700 | 4 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | line-height | 18px | 21px | 4 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤名 | font-size | 12.5px | 11px | 4 | `[data-slot="main"] .hm-wire-t[0]` |
| 复核·步骤名 | line-height | 18.75px | 21px | 4 | `[data-slot="main"] .hm-wire-t[0]` |
| 复核·步骤序号 | color | rgb(166, 172, 180) | rgb(129, 133, 140) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤序号 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤序号 | border-top-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.1) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤序号 | border-right-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.1) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤序号 | border-bottom-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.1) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤序号 | border-left-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.1) | 3 | `[data-slot="main"] .hm-wire-n[1]` |
| 复核·步骤名 | color | rgb(166, 172, 180) | rgb(129, 133, 140) | 3 | `[data-slot="main"] .hm-wire-t[1]` |
| 复核·卡 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | background-color | rgb(31, 31, 34) | rgb(255, 255, 255) | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | padding-top | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | padding-right | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | padding-bottom | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | padding-left | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-top-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-right-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-bottom-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-left-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-top-left-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-top-right-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-bottom-right-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | border-bottom-left-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | display | flex | block | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | flex-direction | column | row | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·卡 | overflow | hidden | visible | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·事实栅格 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 2 | `[data-slot="main"] .hm-rows[0]` |
| 复核·事实栅格 | row-gap | normal | 6px | 2 | `[data-slot="main"] .hm-rows[0]` |
| 复核·事实栅格 | column-gap | normal | 12px | 2 | `[data-slot="main"] .hm-rows[0]` |
| 复核·事实栅格 | display | block | grid | 2 | `[data-slot="main"] .hm-rows[0]` |
| 复核·事实栅格 | overflow | hidden | visible | 2 | `[data-slot="main"] .hm-rows[0]` |
| 卡容器 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | background-color | rgb(31, 31, 34) | rgb(255, 255, 255) | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | padding-top | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | padding-right | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | padding-bottom | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | padding-left | 0px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-top-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-right-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-bottom-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-left-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.04) | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-top-left-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-top-right-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-bottom-right-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-bottom-left-radius | 16px | 12px | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | display | flex | block | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | flex-direction | column | row | 2 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | overflow | hidden | visible | 2 | `[data-slot="main"] .sy-card[0]` |
| 复核·页脚动作行 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .hm-action-row` |
| 复核·页脚动作行 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .hm-action-row` |
| 复核·提示带 | font-size | 13px | 12.5px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | color | rgb(226, 165, 60) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | background-color | rgb(226, 165, 60 / 0.14) | rgb(245, 158, 11 / 0.12) | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | padding-top | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | padding-right | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | padding-bottom | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | padding-left | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | row-gap | 10px | 6px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-top-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-right-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-left-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-top-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-right-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-bottom-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | border-left-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 复核·提示带 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .sy-alert` |
| 复核·事实值 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 1 | `[data-slot="main"] .hm-comp-meta[1]` |
| 复核·次按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-top-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-right-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-bottom-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-left-color | rgb(255, 255, 255 / 0.16) | rgb(0, 0, 0 / 0.12) | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | width | 82px | 70px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·次按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .hm-action-row .sy-btn:not(.sy-btn-primary)` |
| 复核·页头块 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | row-gap | 12px | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | column-gap | 12px | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | display | flex | block | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | align-items | flow-start | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页头块 | justify-content | space-between | normal | 1 | `[data-slot="main"] .sy-head` |
| 复核·页副标题 | font-size | 13px | 11px | 1 | `[data-slot="main"] .sy-meta` |
| 复核·页副标题 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-meta` |
| 复核·页副标题 | color | rgb(166, 172, 180) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-meta` |
| 复核·主按钮 | font-size | 13px | 12px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | line-height | 13px | 15px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | color | rgb(15, 17, 21) | rgb(255, 255, 255) | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | background-color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | padding-right | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | padding-left | 14px | 10px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | border-top-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | border-top-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | border-bottom-right-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | border-bottom-left-radius | 12px | 8px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | width | 69px | 58px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·主按钮 | height | 32px | 28px | 1 | `[data-slot="main"] .hm-action-row .sy-btn-primary` |
| 复核·整页滚动区 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .mc-b` |
| 复核·整页滚动区 | padding-bottom | 2px | 0px | 1 | `[data-slot="main"] .mc-b` |
| 复核·整页滚动区 | overflow | hidden auto | visible | 1 | `[data-slot="main"] .mc-b` |
| 复核·步骤序号 | color | rgb(15, 17, 21) | rgb(255, 255, 255) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | background-color | rgb(249, 250, 251) | rgb(61, 110, 213) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-top-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-right-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤序号 | border-left-color | rgb(0, 0, 0 / 0) | rgb(65, 118, 230) | 1 | `[data-slot="main"] .hm-wire-n[0]` |
| 复核·步骤条 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | padding-top | 0px | 2px | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | padding-bottom | 0px | 2px | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | row-gap | 6px | normal | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | column-gap | 6px | normal | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤条 | overflow | visible | auto | 1 | `[data-slot="main"] .hm-wire-steps` |
| 复核·步骤名 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .hm-wire-t[0]` |
| 复核·页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |
| 复核·页标题 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-title` |
| 提示条 | font-size | 13px | 12.5px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | color | rgb(226, 165, 60) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | background-color | rgb(226, 165, 60 / 0.14) | rgb(245, 158, 11 / 0.12) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-top | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-right | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-bottom | 10px | 8px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | padding-left | 14px | 12px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-top-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-right-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-bottom-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-left-width | 0px | 1px | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-top-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-right-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-bottom-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 提示条 | border-left-color | rgb(226, 165, 60) | rgb(245, 158, 11 / 0.4) | 1 | `[data-slot="main"] .sy-alert` |
| 页副标题 | font-size | 13px | 11px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | line-height | 19.5px | 21px | 1 | `[data-slot="main"] .sy-meta` |
| 页副标题 | color | rgb(166, 172, 180) | rgb(129, 133, 140) | 1 | `[data-slot="main"] .sy-meta` |
| 页标题 | font-size | 18px | 13px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | font-weight | 600 | 700 | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | line-height | 27px | 19.5px | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | letter-spacing | -0.18px | normal | 1 | `[data-slot="main"] .sy-title` |
| 页标题 | color | rgb(249, 250, 251) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .sy-title` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 复核·步骤名 | 冲突 | 确认 | 1 | `[data-slot="main"] .hm-wire-t[2]` |
| 复核·步骤名 | 确认 | 结果 | 1 | `[data-slot="main"] .hm-wire-t[3]` |
| 复核·事实标签 | 体积 | 插件待安装 | 1 | `[data-slot="main"] .hm-comp-name[7]` |
| 复核·事实标签 | 插件待安装 | 路径需映射 | 1 | `[data-slot="main"] .hm-comp-name[8]` |
| 复核·事实标签 | 路径需映射 | 冲突 | 1 | `[data-slot="main"] .hm-comp-name[9]` |
| 复核·事实标签 | 冲突 | 密钥待补录 | 1 | `[data-slot="main"] .hm-comp-name[10]` |
| 复核·事实值 | github.com/devtools-lab/dsh-configs | https://github.com/xiajiajun516/dsh-mark | 1 | `[data-slot="main"] .hm-comp-meta[1]` |
| 复核·事实值 | 2026-12-09 00:41 | 2 | 1 | `[data-slot="main"] .hm-comp-meta[2]` |
| 复核·事实值 | devtools-lab · zsh 别名、fzf 与 starship 预设 | 2 | 1 | `[data-slot="main"] .hm-comp-meta[3]` |
| 复核·事实值 | v0.9.2 | 0 | 1 | `[data-slot="main"] .hm-comp-meta[4]` |
| 复核·事实值 | 24 个 | 0 | 1 | `[data-slot="main"] .hm-comp-meta[5]` |
| 复核·事实值 | 308 个 | 0 | 1 | `[data-slot="main"] .hm-comp-meta[6]` |
| 复核·事实值 | 46.7 MB | 0 | 1 | `[data-slot="main"] .hm-comp-meta[7]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .sy-head` | `[class*="headRow"], [class*="taskHead"]` | 1 个 | 0 个 | 缺 |
| `[data-slot="main"] .sy-alert` | `[class*="banner"]` | 2 | 1 | 缺 |
| `[data-slot="main"] .hm-wire-step` | `[class*="stepperStep"]` | 5 | 4 | 缺 |
| `[data-slot="main"] .hm-wire-n` | `[class*="stepperDot"]` | 5 | 4 | 缺 |
| `[data-slot="main"] .hm-wire-t` | `[class*="stepperLabel"]` | 5 | 4 | 缺 |
| `[data-slot="main"] .hm-comp-row` | `[class*="factCell"]` | 12 | 11 | 缺 |
| `[data-slot="main"] .hm-comp-name` | `[class*="factLabel"]` | 12 | 11 | 缺 |
| `[data-slot="main"] .hm-comp-meta` | `[class*="factValue"]` | 12 | 8 | 缺 |
| `[data-slot="main"] .sy-alert` | `[class*="banner"]` | 2 | 1 | 缺 |
| `[data-slot="main"] .sy-title` | `h3[class*="sectionTitle"], [class*="taskTitle"]` | 1 | 3 | 多 |
| `[data-slot="main"] .sy-head` | `[class*="sectionTitleBlock"]` | 1 | 3 | 多 |
| `[data-slot="main"] .sy-title` | `h3[class*="sectionTitle"]` | 1 | 3 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(249, 250, 251)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- sync-head: 实现侧 0 命中 [class*="headRow"], [class*="taskHead"] —— 要么元素缺失，要么选择器要改
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）