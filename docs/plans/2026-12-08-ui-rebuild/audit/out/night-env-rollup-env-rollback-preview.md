# style-diff · environment-page / env-rollback-preview

- 设计稿：`.tmp/design/environment-page/env-rollback-preview.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-rollback-preview.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 36 条

**「改」65 行**（样式 62 / 尺寸 3），折叠成 **49 条待改声明** · 缺 3 · 多 4 · 文案 6 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 徽章 | 15 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 卡片标签 | 7 |
| 预览·标题（两个弹窗叠着，命中取首个） | 7 |
| 提示句 | 6 |
| 分段项·选中 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 卡片标签 | font-size | 12px | 11px | 2 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 2 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-label[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[1]` |
| 提示句 | font-size | 12px | 11px | 2 | `.ev-hint[0]` |
| 提示句 | line-height | 18px | 16.5px | 2 | `.ev-hint[0]` |
| 提示句 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-hint[0]` |
| 徽章 | font-weight | 600 | 400 | 2 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 2 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 2 | `.ev-badge[0]` |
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
| 预览·标题（两个弹窗叠着，命中取首个） | font-size | 15px | 14px | 1 | `.ev-title h1` |
| 预览·标题（两个弹窗叠着，命中取首个） | font-weight | 600 | 400 | 1 | `.ev-title h1` |
| 预览·标题（两个弹窗叠着，命中取首个） | line-height | 22.5px | 21px | 1 | `.ev-title h1` |
| 预览·标题（两个弹窗叠着，命中取首个） | letter-spacing | -0.15px | normal | 1 | `.ev-title h1` |
| 预览·标题（两个弹窗叠着，命中取首个） | padding-top | 0px | 12px | 1 | `.ev-title h1` |
| 预览·标题（两个弹窗叠着，命中取首个） | padding-right | 0px | 14px | 1 | `.ev-title h1` |
| 预览·标题（两个弹窗叠着，命中取首个） | padding-left | 0px | 14px | 1 | `.ev-title h1` |
| 徽章 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 1 | `.ev-badge[0]` |
| 徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(21, 122, 70 / 0.1) | 1 | `.ev-badge[0]` |
| 徽章 | width | 72px | 84px | 1 | `.ev-badge[0]` |
| 徽章 | color | rgb(42, 93, 158) | rgb(143, 84, 6) | 1 | `.ev-badge[1]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(143, 84, 6 / 0.1) | 1 | `.ev-badge[1]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 将被回退的文件 | 覆盖面体检 | 1 | `.ev-label[0]` |
| 卡片标签 | 差异：src/app.ts | 条目 | 1 | `.ev-label[1]` |
| 徽章 | 其它对话改过 | 救援模式未开启 | 1 | `.ev-badge[0]` |
| 徽章 | 合并结果 | 部分覆盖 | 1 | `.ev-badge[1]` |
| 提示句 | 「其它对话改过」的文件默认不勾选；勾上会连带撤销那条对话的改动。 | 停用依赖校验，仅在插件自身无法启动时使用 | 1 | `.ev-hint[0]` |
| 提示句 | 合并结果：撤销本对话的改动，保留其它对话的改动 | 受扫描预算限制，这次体检没跑完 | 1 | `.ev-hint[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.ev-label` | `[class*="groupLabel"]` | 4 | 2 | 缺 |
| `.p-table` | `[data-cm-dialog] [class*="reportScroll"]` | 1 个 | 0 个 | 缺 |
| `[role="radiogroup"] .p-radio` | `[data-cm-dialog] [class*="previewChoiceRow"]` | 6 个 | 0 个 | 缺 |
| `.ev-body` | `[class*="viewBody"]` | 1 | 2 | 多 |
| `.ev-badge` | `[class*="badge"]` | 2 | 18 | 多 |
| `.ev-hint` | `[class*="hint"], [class*="Hint"]` | 2 | 4 | 多 |
| `.ev-title h1` | `[data-cm-dialog] [class*="dialogHeader"]` | 1 | 4 | 多 |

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
- 映射表选择器在设计稿里 0 命中：inc.btnGhost .p-dialog-acts .ev-btn[data-variant="ghost"]（映射表要改）
- 映射表选择器在设计稿里 0 命中：inc.btnDanger .p-dialog-acts .ev-btn[data-variant="danger"]（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.ledger .p-ledger（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.sessions .p-sess（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.sessRow .p-sess-row（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.sessTitle .p-sess-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.sessSub .p-sess-sub（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.points .p-points（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.point .p-point（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.pointTop .p-point-top（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.pointTurn .p-point-top .ev-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.pointMeta .p-point-sub .ev-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：rb.pointActs .p-point .ev-btn（映射表要改）
- pv.table: 实现侧 0 命中 [data-cm-dialog] [class*="reportScroll"] —— 要么元素缺失，要么选择器要改
- pv.scope: 实现侧 0 命中 [data-cm-dialog] [class*="previewChoiceRow"] —— 要么元素缺失，要么选择器要改