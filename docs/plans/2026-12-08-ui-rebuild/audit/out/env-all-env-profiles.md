# style-diff · environment-page / env-profiles

- 设计稿：`.tmp/design/environment-page/env-profiles.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-profiles.html`（视口 562×664）
- 映射表：`style-map.json` 162 条组件 / 本屏参与 23 条

**「改」471 行**（样式 427 / 尺寸 44），折叠成 **183 条待改声明** · 缺 4 · 多 2 · 文案 19 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 徽章 | 97 |
| 行内按钮 | 79 |
| 档案行 | 60 |
| 行内更多（⋯） | 26 |
| 档案行·主按钮 | 25 |
| 分段项（待定-seg） | 23 |
| 档案行·头 | 20 |
| 档案行·档案名 | 20 |
| 运行状态行 | 18 |
| 档案行·标题行 | 15 |
| 档案行·元信息 | 15 |
| 档案行·徽章组 | 15 |
| 环境页根 | 10 |
| 分段项·选中 | 10 |
| 运行行·档案名 | 10 |
| 分段导航 | 8 |
| 档案顶栏 | 6 |
| 运行行·端口与来源 | 4 |
| 档案列表容器 | 4 |
| 分段导航行 | 3 |
| 卡片标签 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 徽章 | font-weight | 600 | 400 | 11 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 7 | `.ev-badge[1]` |
| 徽章 | border-top-right-radius | 8px | 5px | 7 | `.ev-badge[1]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 7 | `.ev-badge[1]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 7 | `.ev-badge[1]` |
| 行内按钮 | border-top-left-radius | 12px | 8px | 6 | `.ev-btn[0]` |
| 行内按钮 | border-top-right-radius | 12px | 8px | 6 | `.ev-btn[0]` |
| 行内按钮 | border-bottom-right-radius | 12px | 8px | 6 | `.ev-btn[0]` |
| 行内按钮 | border-bottom-left-radius | 12px | 8px | 6 | `.ev-btn[0]` |
| 档案行·徽章组 | font-size | 12.5px | 12px | 5 | `.ev-badges[0]` |
| 档案行·徽章组 | line-height | 18.75px | 21px | 5 | `.ev-badges[0]` |
| 档案行·徽章组 | white-space | normal | nowrap | 5 | `.ev-badges[0]` |
| 行内按钮 | font-size | 12.5px | 11px | 5 | `.ev-btn[0]` |
| 行内按钮 | line-height | 18.75px | 13.75px | 5 | `.ev-btn[0]` |
| 行内按钮 | padding-right | 10px | 8px | 5 | `.ev-btn[0]` |
| 行内按钮 | padding-left | 10px | 8px | 5 | `.ev-btn[0]` |
| 档案行·头 | font-size | 12.5px | 12px | 5 | `.ev-row-head[0]` |
| 档案行·头 | line-height | 18.75px | 21px | 5 | `.ev-row-head[0]` |
| 档案行·头 | width | 512px | 532px | 5 | `.ev-row-head[0]` |
| 档案行·头 | height | 38.75px | 44px | 5 | `.ev-row-head[0]` |
| 档案行·主按钮 | font-size | 12.5px | 12px | 5 | `.ev-row-main[0]` |
| 档案行·主按钮 | line-height | 18.75px | 21px | 5 | `.ev-row-main[0]` |
| 档案行·主按钮 | white-space | normal | nowrap | 5 | `.ev-row-main[0]` |
| 档案行·主按钮 | text-overflow | clip | ellipsis | 5 | `.ev-row-main[0]` |
| 档案行·主按钮 | overflow | visible | hidden | 5 | `.ev-row-main[0]` |
| 档案行·元信息 | font-size | 12px | 11px | 5 | `.ev-row-meta[0]` |
| 档案行·元信息 | line-height | 18px | 21px | 5 | `.ev-row-meta[0]` |
| 档案行·元信息 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 5 | `.ev-row-meta[0]` |
| 行内更多（⋯） | border-top-left-radius | 12px | 8px | 5 | `.p-morebtn[0]` |
| 行内更多（⋯） | border-top-right-radius | 12px | 8px | 5 | `.p-morebtn[0]` |
| 行内更多（⋯） | border-bottom-right-radius | 12px | 8px | 5 | `.p-morebtn[0]` |
| 行内更多（⋯） | border-bottom-left-radius | 12px | 8px | 5 | `.p-morebtn[0]` |
| 档案行·档案名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 5 | `.ev-mono.ev-row-name[0]` |
| 档案行·档案名 | font-size | 12.5px | 12px | 5 | `.ev-mono.ev-row-name[0]` |
| 档案行·档案名 | font-weight | 500 | 400 | 5 | `.ev-mono.ev-row-name[0]` |
| 档案行·档案名 | line-height | 18.75px | 21px | 5 | `.ev-mono.ev-row-name[0]` |
| 档案行 | font-size | 13px | 14px | 5 | `.ev-row.p-row[0]` |
| 档案行 | line-height | 19.5px | 21px | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-top-left-radius | 16px | 12px | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-top-right-radius | 16px | 12px | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-bottom-right-radius | 16px | 12px | 5 | `.ev-row.p-row[0]` |
| 档案行 | border-bottom-left-radius | 16px | 12px | 5 | `.ev-row.p-row[0]` |
| 档案行 | width | 512px | 532px | 5 | `.ev-row.p-row[0]` |
| 档案行 | height | 38.75px | 44px | 5 | `.ev-row.p-row[0]` |
| 档案行·标题行 | font-size | 12.5px | 12px | 5 | `.ev-row-title[0]` |
| 档案行·标题行 | line-height | 18.75px | 21px | 5 | `.ev-row-title[0]` |
| 档案行·标题行 | white-space | normal | nowrap | 5 | `.ev-row-title[0]` |
| 徽章 | line-height | 18px | 21px | 4 | `.ev-badge[0]` |
| 徽章 | padding-right | 6px | 0px | 4 | `.ev-badge[0]` |
| 徽章 | padding-left | 6px | 0px | 4 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 0px | 4 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 0px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 0px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 0px | 4 | `.ev-badge[0]` |
| 行内更多（⋯） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 4 | `.p-morebtn[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(15, 17, 21) | 3 | `.ev-badge[4]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(0, 0, 0 / 0) | 3 | `.ev-badge[4]` |
| 行内按钮 | width | 47px | 40px | 3 | `.ev-btn[0]` |
| 运行行·端口与来源 | line-height | 18px | 21px | 2 | `.p-run-meta[0]` |
| 运行行·端口与来源 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 2 | `.p-run-meta[0]` |
| 运行行·档案名 | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 2 | `.p-run-name[0]` |
| 运行行·档案名 | font-size | 12.5px | 11px | 2 | `.p-run-name[0]` |
| 运行行·档案名 | font-weight | 500 | 400 | 2 | `.p-run-name[0]` |
| 运行行·档案名 | line-height | 18.75px | 21px | 2 | `.p-run-name[0]` |
| 运行行·档案名 | color | rgb(15, 17, 21) | rgb(129, 133, 140) | 2 | `.p-run-name[0]` |
| 运行状态行 | font-size | 12.5px | 12px | 2 | `.p-runrow[0]` |
| 运行状态行 | line-height | 18.75px | 21px | 2 | `.p-runrow[0]` |
| 运行状态行 | padding-top | 8px | 4px | 2 | `.p-runrow[0]` |
| 运行状态行 | padding-bottom | 8px | 4px | 2 | `.p-runrow[0]` |
| 运行状态行 | row-gap | 8px | 10px | 2 | `.p-runrow[0]` |
| 运行状态行 | column-gap | 8px | 10px | 2 | `.p-runrow[0]` |
| 运行状态行 | align-items | center | baseline | 2 | `.p-runrow[0]` |
| 分段项（待定-seg） | font-size | 12.5px | 12px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-top-left-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-top-right-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-bottom-right-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | border-bottom-left-radius | 12px | 8px | 2 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 2 | `.ev-seg-item[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 2 | `.ev-badge[3]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 2 | `.ev-badge[3]` |
| 行内按钮 | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[0]` |
| 行内按钮 | font-weight | 600 | 500 | 2 | `.ev-btn[1]` |
| 行内按钮 | border-top-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[1]` |
| 行内按钮 | border-right-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[1]` |
| 行内按钮 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[1]` |
| 行内按钮 | border-left-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[1]` |
| 行内按钮 | width | 45px | 40px | 2 | `.ev-btn[2]` |
| 行内按钮 | color | rgb(15, 17, 21) | rgb(255, 255, 255) | 2 | `.ev-btn[3]` |
| 行内按钮 | background-color | rgb(255, 255, 255) | rgb(15, 17, 21) | 2 | `.ev-btn[3]` |
| 行内按钮 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[3]` |
| 行内按钮 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[3]` |
| 行内按钮 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[3]` |
| 行内按钮 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0) | 2 | `.ev-btn[3]` |
| 运行状态行 | border-bottom-width | 0px | 1px | 1 | `.p-runrow[0]` |
| 运行状态行 | border-bottom-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.1) | 1 | `.p-runrow[0]` |
| 运行状态行 | border-top-width | 1px | 0px | 1 | `.p-runrow[1]` |
| 运行状态行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 1 | `.p-runrow[1]` |
| 档案顶栏 | font-size | 13px | 14px | 1 | `.p-topbar` |
| 档案顶栏 | line-height | 19.5px | 21px | 1 | `.p-topbar` |
| 档案顶栏 | row-gap | 10px | 8px | 1 | `.p-topbar` |
| 档案顶栏 | column-gap | 10px | 8px | 1 | `.p-topbar` |
| 档案顶栏 | flex-wrap | wrap | nowrap | 1 | `.p-topbar` |
| 档案顶栏 | width | 542px | 562px | 1 | `.p-topbar` |
| 环境页根 | font-size | 13px | 14px | 1 | `.ev-body` |
| 环境页根 | line-height | 19.5px | 21px | 1 | `.ev-body` |
| 环境页根 | padding-right | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | padding-bottom | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | padding-left | 10px | 0px | 1 | `.ev-body` |
| 环境页根 | row-gap | 12px | 10px | 1 | `.ev-body` |
| 环境页根 | column-gap | 12px | 10px | 1 | `.ev-body` |
| 环境页根 | overflow | auto | visible | 1 | `.ev-body` |
| 环境页根 | width | 542px | 562px | 1 | `.ev-body` |
| 环境页根 | height | 572px | 664px | 1 | `.ev-body` |
| 卡片标签 | font-size | 12px | 11px | 1 | `.ev-label` |
| 卡片标签 | line-height | 18px | 21px | 1 | `.ev-label` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 1 | `.ev-label` |
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段导航 | border-top-left-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | border-top-right-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | border-bottom-right-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | border-bottom-left-radius | 16px | 12px | 1 | `.ev-seg` |
| 分段导航 | width | 139px | 126px | 1 | `.ev-seg` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | box-shadow | none | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | width | 45px | 44px | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | background-color | rgb(255, 255, 255) | rgb(0, 0, 0 / 0) | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | none | 1 | `.ev-seg-item[1]` |
| 分段项（待定-seg） | width | 45px | 80px | 1 | `.ev-seg-item[1]` |
| 分段项·选中 | font-size | 12.5px | 12px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-top-left-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-top-right-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-bottom-right-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | border-bottom-left-radius | 12px | 8px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | width | 45px | 44px | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 徽章 | color | rgb(21, 122, 70) | rgb(15, 17, 21) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(0, 0, 0 / 0) | 1 | `.ev-badge[0]` |
| 徽章 | width | 48px | 144.562px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(21, 122, 70) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[1]` |
| 徽章 | width | 60px | 48px | 1 | `.ev-badge[1]` |
| 徽章 | color | rgb(21, 122, 70) | rgb(57, 103, 199) | 1 | `.ev-badge[2]` |
| 徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[2]` |
| 徽章 | width | 48px | 28.4844px | 1 | `.ev-badge[2]` |
| 徽章 | width | 29.0938px | 24.0781px | 1 | `.ev-badge[3]` |
| 徽章 | width | 24.8906px | 36.0781px | 1 | `.ev-badge[4]` |
| 徽章 | width | 24.8906px | 24.0781px | 1 | `.ev-badge[5]` |
| 徽章 | width | 36px | 159.828px | 1 | `.ev-badge[6]` |
| 徽章 | color | rgb(173, 33, 25) | rgb(57, 103, 199) | 1 | `.ev-badge[7]` |
| 徽章 | background-color | rgb(173, 33, 25 / 0.08) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[7]` |
| 徽章 | width | 97.8438px | 36px | 1 | `.ev-badge[7]` |
| 徽章 | color | rgb(143, 84, 6) | rgb(192, 19, 19) | 1 | `.ev-badge[8]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(236, 19, 19 / 0.1) | 1 | `.ev-badge[8]` |
| 徽章 | width | 108px | 95.8281px | 1 | `.ev-badge[8]` |
| 徽章 | width | 24.8906px | 84px | 1 | `.ev-badge[9]` |
| 行内按钮 | font-size | 12.5px | 12px | 1 | `.ev-btn[1]` |
| 行内按钮 | line-height | 18.75px | 15px | 1 | `.ev-btn[1]` |
| 行内按钮 | opacity | 1 | 0.4 | 1 | `.ev-btn[1]` |
| 行内按钮 | width | 92px | 70px | 1 | `.ev-btn[1]` |
| 行内按钮 | height | 24px | 28px | 1 | `.ev-btn[1]` |
| 行内按钮 | opacity | 0.45 | 1 | 1 | `.ev-btn[5]` |
| 档案列表容器 | font-size | 13px | 14px | 1 | `.ev-list` |
| 档案列表容器 | line-height | 19.5px | 21px | 1 | `.ev-list` |
| 档案列表容器 | row-gap | normal | 10px | 1 | `.ev-list` |
| 档案列表容器 | column-gap | normal | 10px | 1 | `.ev-list` |
| 行内更多（⋯） | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.p-morebtn[4]` |
| 行内更多（⋯） | background-color | rgb(235, 238, 242) | rgb(0, 0, 0 / 0) | 1 | `.p-morebtn[4]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 分段项（待定-seg） | 健康 | 档案 | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | 档案 | 维护与诊断 | 1 | `.ev-seg-item[1]` |
| 卡片标签 | 全部档案 | 运行状态 | 1 | `.ev-label` |
| 运行行·端口与来源 | :3277 | 端口 3277 · 当前实例 · 启动于 2026-12-08 09:12 | 1 | `.p-run-meta[0]` |
| 运行行·端口与来源 | 启动于 2026-12-08 09:12 | 端口 3278 · 本插件启动 · 启动于 2026-12-08 09:15 | 1 | `.p-run-meta[1]` |
| 档案行·档案名 | research | rescue-copy | 1 | `.ev-mono.ev-row-name[3]` |
| 档案行·档案名 | rescue-copy | research | 1 | `.ev-mono.ev-row-name[4]` |
| 档案行·元信息 | DSH 1.2.3 · 会话格式 v2 · 4 个层 · patch 6 条 · | DSH 1.2.3 · 4 个层 · patch 6 条 · 依赖 14 | 1 | `.ev-row-meta[0]` |
| 档案行·元信息 | DSH 1.2.3 · 会话格式 v2 · 5 个层 · patch 9 条 · | DSH 1.2.3 · 5 个层 · patch 9 条 · 依赖 21 | 1 | `.ev-row-meta[1]` |
| 档案行·元信息 | DSH 1.3.0 · 会话格式 v3 · 1 个层 · patch 1 条 · | DSH 1.3.0 · 1 个层 · patch 1 条 · 依赖 4 | 1 | `.ev-row-meta[2]` |
| 档案行·元信息 | DSH 1.2.3 · 会话格式 v2 · 2 个层 · patch 3 条 · | 从「lab」复制 · 开始于 2026-12-07 23:41 · 目录 D:\ | 1 | `.ev-row-meta[3]` |
| 档案行·元信息 | 从「lab」复制 · 开始于 2026-12-07 23:41 · 只能删除 | DSH 1.2.3 · 2 个层 · patch 3 条 · 依赖 8 | 1 | `.ev-row-meta[4]` |
| 徽章 | 本插件启动 | 当前运行 | 1 | `.ev-badge[1]` |
| 徽章 | 当前运行 | :3277 | 1 | `.ev-badge[2]` |
| 徽章 | :3277 | Web | 1 | `.ev-badge[3]` |
| 徽章 | package.json 损坏 | 自定义 | 1 | `.ev-badge[7]` |
| 徽章 | 对话在此实例不可见 | package.json 损坏 | 1 | `.ev-badge[8]` |
| 行内按钮 | 刷新 | 停止 | 1 | `.ev-btn[0]` |
| 行内按钮 | 停止 | 启动 | 1 | `.ev-btn[4]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-seg-item` | `[class*="segItem"]` | 3 | 2 | 缺 |
| `.p-run-meta` | `[class*="kvValue"]` | 4 | 2 | 缺 |
| `.ev-btn` | `button[class*="ghostButton"], button[class*="primaryButton"]` | 8 | 6 | 缺 |
| `.ev-row-acts` | `[class*="profileRowActs"]` | 5 个 | 0 个 | 缺 |
| `.ev-label` | `[class*="groupLabel"]` | 1 | 3 | 多 |
| `.ev-badge` | `[class*="badge"]` | 11 | 13 | 多 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：env.card .ev-card（映射表要改）
- row.acts: 实现侧 0 命中 [class*="profileRowActs"] —— 要么元素缺失，要么选择器要改