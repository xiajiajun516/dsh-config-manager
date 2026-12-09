# style-diff · environment-page / env-rollback

- 设计稿：`.tmp/design/environment-page/env-rollback.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-rollback.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 38 条

**「改」302 行**（样式 296 / 尺寸 6），折叠成 **148 条待改声明** · 缺 2 · 多 10 · 文案 8 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 回滚台账·会话行 | 60 |
| 回滚台账·点行 | 42 |
| 回滚台账·点动作 | 41 |
| 徽章 | 30 |
| 回滚台账·会话副行 | 28 |
| 回滚台账·会话名 | 15 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 回滚台账·回合 | 9 |
| 回滚台账·点副行 | 9 |
| 回滚卡·开关 | 8 |
| 卡片标签 | 7 |
| 回滚台账·点行头 | 6 |
| 分段项·选中 | 4 |
| 子页标题 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 回滚台账·双栏 | 3 |
| 回滚台账·会话栏 | 3 |
| 回滚卡·摘要行 | 3 |
| 子页头（修复/布局归位/会话体检/回滚点） | 2 |
| 回滚卡·开关行 | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 回滚台账·会话行 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | font-size | 13px | 13.3333px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | line-height | 19.5px | normal | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | padding-top | 5px | 6px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | padding-bottom | 5px | 6px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-top-left-radius | 6px | 8px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-top-right-radius | 6px | 8px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-bottom-right-radius | 6px | 8px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-bottom-left-radius | 6px | 8px | 4 | `.p-sess-row[0]` |
| 回滚台账·会话副行 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话副行 | font-size | 12px | 11px | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话副行 | line-height | 18px | 16.5px | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话副行 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话副行 | white-space | nowrap | normal | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话副行 | text-overflow | ellipsis | clip | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话副行 | overflow | hidden | visible | 4 | `.p-sess-sub[0]` |
| 回滚台账·会话名 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 4 | `.p-sess-title[0]` |
| 回滚台账·会话名 | font-size | 12.5px | 12px | 4 | `.p-sess-title[0]` |
| 回滚台账·会话名 | line-height | 18.75px | normal | 4 | `.p-sess-title[0]` |
| 徽章 | font-weight | 600 | 400 | 4 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 回滚台账·点行 | font-size | 13px | 12.5px | 3 | `.p-point[0]` |
| 回滚台账·点行 | line-height | 19.5px | 21px | 3 | `.p-point[0]` |
| 回滚台账·点行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `.p-point[0]` |
| 回滚台账·点行 | padding-top | 4px | 8px | 3 | `.p-point[0]` |
| 回滚台账·点行 | padding-bottom | 4px | 8px | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-left-width | 1px | 2px | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-top-left-radius | 8px | 12px | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-top-right-radius | 8px | 12px | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-bottom-right-radius | 8px | 12px | 3 | `.p-point[0]` |
| 回滚台账·点行 | border-bottom-left-radius | 8px | 12px | 3 | `.p-point[0]` |
| 回滚台账·点动作 | border-top-left-radius | 12px | 8px | 3 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-top-right-radius | 12px | 8px | 3 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-bottom-right-radius | 12px | 8px | 3 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-bottom-left-radius | 12px | 8px | 3 | `.p-point .ev-btn[0]` |
| 回滚台账·点副行 | font-size | 12px | 11px | 3 | `.p-point-sub .ev-meta[0]` |
| 回滚台账·点副行 | line-height | 18px | 16.5px | 3 | `.p-point-sub .ev-meta[0]` |
| 回滚台账·点副行 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `.p-point-sub .ev-meta[0]` |
| 回滚台账·点行头 | line-height | 18.75px | 21px | 3 | `.p-point-top[0]` |
| 回滚台账·点行头 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `.p-point-top[0]` |
| 回滚台账·回合 | font-weight | 400 | 600 | 3 | `.p-point-top .ev-meta[0]` |
| 回滚台账·回合 | line-height | 18px | 21px | 3 | `.p-point-top .ev-meta[0]` |
| 回滚台账·回合 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 3 | `.p-point-top .ev-meta[0]` |
| 回滚台账·会话行 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `.p-sess-row[1]` |
| 回滚台账·会话行 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 3 | `.p-sess-row[1]` |
| 回滚台账·会话行 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.04) | 3 | `.p-sess-row[1]` |
| 回滚台账·会话行 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.04) | 3 | `.p-sess-row[1]` |
| 回滚台账·会话行 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.04) | 3 | `.p-sess-row[1]` |
| 回滚台账·会话行 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.04) | 3 | `.p-sess-row[1]` |
| 回滚台账·会话名 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 | `.p-sess-title[1]` |
| 卡片标签 | font-size | 12px | 11px | 2 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 2 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-label[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[1]` |
| 回滚台账·点行 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(34, 197, 94) | 2 | `.p-point[0]` |
| 回滚台账·点动作 | font-size | 12.5px | 11px | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | line-height | 18.75px | 13.75px | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | padding-right | 10px | 8px | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | padding-left | 10px | 8px | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 2 | `.p-point .ev-btn[0]` |
| 回滚台账·点动作 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 2 | `.p-point .ev-btn[0]` |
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
| 卡片标签 | white-space | normal | nowrap | 1 | `.ev-label[0]` |
| 分段导航 | font-size | 13px | 14px | 1 | `.ev-seg` |
| 分段导航 | line-height | 19.5px | 21px | 1 | `.ev-seg` |
| 分段导航 | background-color | rgb(235, 238, 242) | rgb(38, 49, 72 / 0.06) | 1 | `.ev-seg` |
| 分段项（待定-seg） | font-weight | 600 | 500 | 1 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[0]` |
| 分段项·选中 | font-weight | 600 | 500 | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | line-height | 18.75px | 21px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | box-shadow | rgba(0, 0, 0, 0.08) 0px 1px 2px 0px | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `.ev-seg-item[data-active]` |
| 分段项·选中 | white-space | normal | nowrap | 1 | `.ev-seg-item[data-active]` |
| 分段导航行 | font-size | 13px | 14px | 1 | `.p-views` |
| 分段导航行 | line-height | 19.5px | 21px | 1 | `.p-views` |
| 分段导航行 | flex-wrap | nowrap | wrap | 1 | `.p-views` |
| 回滚台账·双栏 | font-size | 13px | 12.5px | 1 | `.p-ledger` |
| 回滚台账·双栏 | line-height | 19.5px | 21px | 1 | `.p-ledger` |
| 回滚台账·双栏 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.p-ledger` |
| 回滚台账·点行 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(65, 118, 230) | 1 | `.p-point[1]` |
| 回滚台账·点动作 | font-size | 12.5px | 13px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | font-weight | 500 | 400 | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | line-height | 18.75px | 16.25px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | color | rgb(91, 96, 104) | rgb(192, 19, 19) | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | padding-right | 10px | 0px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | padding-left | 10px | 0px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | border-top-width | 1px | 0px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | border-right-width | 1px | 0px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | border-bottom-width | 1px | 0px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | border-left-width | 1px | 0px | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·点动作 | white-space | nowrap | normal | 1 | `.p-point .ev-btn[1]` |
| 回滚台账·会话栏 | font-size | 13px | 12.5px | 1 | `.p-sess` |
| 回滚台账·会话栏 | line-height | 19.5px | 21px | 1 | `.p-sess` |
| 回滚台账·会话栏 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `.p-sess` |
| 回滚台账·会话行 | background-color | rgb(235, 238, 242) | rgb(255, 255, 255) | 1 | `.p-sess-row[0]` |
| 回滚台账·会话行 | padding-left | 7px | 8px | 1 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-left-width | 2px | 1px | 1 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(65, 118, 230) | 1 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(65, 118, 230) | 1 | `.p-sess-row[0]` |
| 回滚台账·会话行 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(65, 118, 230) | 1 | `.p-sess-row[0]` |
| 回滚卡·摘要行 | font-weight | 400 | 600 | 1 | `.ev-card .ev-meta` |
| 回滚卡·摘要行 | line-height | 18px | 21px | 1 | `.ev-card .ev-meta` |
| 回滚卡·摘要行 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `.ev-card .ev-meta` |
| 回滚卡·开关 | font-size | 12.5px | 14px | 1 | `.p-switch` |
| 回滚卡·开关 | line-height | 18.75px | 21px | 1 | `.p-switch` |
| 回滚卡·开关 | background-color | rgb(65, 118, 230) | rgb(15, 17, 21) | 1 | `.p-switch` |
| 回滚卡·开关 | border-top-width | 0px | 1px | 1 | `.p-switch` |
| 回滚卡·开关 | border-right-width | 0px | 1px | 1 | `.p-switch` |
| 回滚卡·开关 | border-bottom-width | 0px | 1px | 1 | `.p-switch` |
| 回滚卡·开关 | border-left-width | 0px | 1px | 1 | `.p-switch` |
| 回滚卡·开关 | overflow | visible | hidden | 1 | `.p-switch` |
| 回滚卡·开关行 | font-size | 12.5px | 14px | 1 | `.p-switchrow` |
| 回滚卡·开关行 | line-height | 18.75px | 21px | 1 | `.p-switchrow` |
| 徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[0]` |
| 徽章 | width | 144px | 84px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(143, 84, 6) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(143, 84, 6 / 0.1) | 1 | `.ev-badge[1]` |
| 徽章 | width | 80.1875px | 48px | 1 | `.ev-badge[1]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 1 | `.ev-badge[2]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[2]` |
| 徽章 | width | 36px | 48px | 1 | `.ev-badge[2]` |
| 徽章 | width | 48px | 144px | 1 | `.ev-badge[3]` |
| 子页头（修复/布局归位/会话体检/回滚点） | font-size | 13px | 14px | 1 | `.p-repairhead` |
| 子页头（修复/布局归位/会话体检/回滚点） | line-height | 19.5px | 21px | 1 | `.p-repairhead` |
| 子页标题 | font-size | 15px | 14px | 1 | `.p-repairhead h1` |
| 子页标题 | font-weight | 600 | 400 | 1 | `.p-repairhead h1` |
| 子页标题 | line-height | 22.5px | 21px | 1 | `.p-repairhead h1` |
| 子页标题 | letter-spacing | -0.15px | normal | 1 | `.p-repairhead h1` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 回合自动留点 | 覆盖面体检 | 1 | `.ev-label[0]` |
| 卡片标签 | 有回滚点的对话 | 条目 | 1 | `.ev-label[1]` |
| 徽章 | 磁盘已开启，本进程未生效 | 救援模式未开启 | 1 | `.ev-badge[0]` |
| 徽章 | 共 24 个回滚点 | 部分覆盖 | 1 | `.ev-badge[1]` |
| 徽章 | 救援点 | 扫描只读 | 1 | `.ev-badge[2]` |
| 徽章 | 两态不全 | 磁盘已开启，本进程未生效 | 1 | `.ev-badge[3]` |
| 回滚台账·点动作 | 预览 | 预览回退 | 2 | `.p-point .ev-btn[0]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.p-points` | `[data-cm-dialog] [class*="rollbackPoints"]:not([class*="PointsScroll"])` | 1 个 | 0 个 | 缺 |
| `.ev-card .ev-meta` | `[class*="rollbackSummary"]` | 7 | 1 | 缺 |
| `.ev-body` | `[class*="viewBody"]` | 1 | 2 | 多 |
| `.ev-badge` | `[class*="badge"]` | 4 | 18 | 多 |
| `.p-repairhead` | `[class*="sectionTitleRow"]` | 1 | 2 | 多 |
| `.p-repairhead h1` | `[class*="sectionTitle"]` | 1 | 6 | 多 |
| `.p-ledger` | `[data-cm-dialog] [class*="rollbackLedger"]` | 1 | 2 | 多 |
| `.p-point` | `[data-cm-dialog] [class*="rollbackPoint"]:not([class*="Points"]):not([class*="PointTop"]):not([class*="PointMeta"]):not([class*="PointActions"]):not([class*="PointTurn"])` | 3 | 12 | 多 |
| `.p-point-top` | `[data-cm-dialog] [class*="rollbackPointTop"]` | 3 | 12 | 多 |
| `.p-point-top .ev-meta` | `[data-cm-dialog] [class*="rollbackPointTurn"]` | 3 | 12 | 多 |
| `.p-point-sub .ev-meta` | `[data-cm-dialog] [class*="rollbackPointMeta"]` | 3 | 12 | 多 |
| `.p-point .ev-btn` | `[data-cm-dialog] [class*="rollbackPointActions"] button` | 3 | 24 | 多 |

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
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：inc.hint .ev-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：inc.btnGhost .p-dialog-acts .ev-btn[data-variant="ghost"]（映射表要改）
- 映射表选择器在设计稿里 0 命中：sh.stats .p-stats（映射表要改）
- rb.points: 实现侧 0 命中 [data-cm-dialog] [class*="rollbackPoints"]:not([class*="PointsScroll"]) —— 要么元素缺失，要么选择器要改