# style-diff · three-pages / history

- 设计稿：`.tmp/design/three-pages/history.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\history.html`（视口 562×664）
- 映射表：`style-map.json` 342 条组件 / 本屏参与 22 条
- 稿声明状态：ready:有记录 / corrupted:有损坏条目 / empty:筛选无结果 / loading:首屏骨架（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」263 行**（样式 257 / 尺寸 6），折叠成 **74 条待改声明** · 缺 6 · 多 4 · 文案 21 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 历史·筛选下拉 | 51 |
| 历史·行 | 48 |
| 历史·结果列 | 45 |
| 历史·摘要列 | 37 |
| 历史·时间列 | 36 |
| 历史·分区列 | 20 |
| 历史·分组计数 | 12 |
| 历史·卡 | 9 |
| 历史·分组标题 | 4 |
| 历史·工具条 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 历史·摘要列 | font-size | 13px | 12px | 7 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·摘要列 | white-space | nowrap | normal | 7 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·摘要列 | text-overflow | ellipsis | clip | 7 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·摘要列 | overflow | hidden | visible | 7 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·结果列 | padding-right | 0px | 6px | 6 | `[data-slot="main"] .tp-lres[0]` |
| 历史·结果列 | padding-left | 0px | 6px | 6 | `[data-slot="main"] .tp-lres[0]` |
| 历史·结果列 | border-top-left-radius | 0px | 5px | 6 | `[data-slot="main"] .tp-lres[0]` |
| 历史·结果列 | border-top-right-radius | 0px | 5px | 6 | `[data-slot="main"] .tp-lres[0]` |
| 历史·结果列 | border-bottom-right-radius | 0px | 5px | 6 | `[data-slot="main"] .tp-lres[0]` |
| 历史·结果列 | border-bottom-left-radius | 0px | 5px | 6 | `[data-slot="main"] .tp-lres[0]` |
| 历史·行 | font-size | 14px | 12px | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·行 | line-height | 21px | 18px | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·行 | padding-top | 9px | 8px | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·行 | padding-right | 14px | 10px | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·行 | padding-bottom | 9px | 8px | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·行 | padding-left | 14px | 10px | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·行 | display | grid | flex | 6 | `[data-slot="main"] .tp-logrow[0]` |
| 历史·时间列 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | ui-monospace,sfmono-regular,menlo,consolas,monospace | 6 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·时间列 | font-size | 12px | 11px | 6 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·时间列 | line-height | 18px | 16.5px | 6 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·时间列 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 6 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·时间列 | padding-top | 0px | 1px | 6 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·时间列 | white-space | nowrap | normal | 6 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·分区列 | font-size | 12px | 11px | 5 | `[data-slot="main"] .tp-lsec[0]` |
| 历史·分区列 | line-height | 18px | 16.5px | 5 | `[data-slot="main"] .tp-lsec[0]` |
| 历史·分区列 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 5 | `[data-slot="main"] .tp-lsec[0]` |
| 历史·分区列 | white-space | nowrap | normal | 5 | `[data-slot="main"] .tp-lsec[0]` |
| 历史·摘要列 | line-height | 19.5px | 18px | 5 | `[data-slot="main"] .tp-lsum[2]` |
| 历史·结果列 | background-color | rgb(0, 0, 0 / 0) | rgb(21, 122, 70 / 0.1) | 4 | `[data-slot="main"] .tp-lres[1]` |
| 历史·筛选下拉 | font-size | 13px | 12.5px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | line-height | 13px | 21px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | padding-right | 7px | 8px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | padding-left | 7px | 8px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-top-width | 0px | 1px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-right-width | 0px | 1px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-bottom-width | 0px | 1px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-left-width | 0px | 1px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-top-color | rgb(91, 96, 104) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-right-color | rgb(91, 96, 104) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-bottom-color | rgb(91, 96, 104) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | border-left-color | rgb(91, 96, 104) | rgb(0, 0, 0 / 0.16) | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | white-space | nowrap | normal | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·筛选下拉 | height | 30px | 28px | 3 | `[data-slot="main"] .tp-filter[0]` |
| 历史·分组计数 | font-size | 12px | 11px | 3 | `[data-slot="main"] .tp-hcount[0]` |
| 历史·分组计数 | font-weight | 500 | 400 | 3 | `[data-slot="main"] .tp-hcount[0]` |
| 历史·分组计数 | line-height | 18px | 21px | 3 | `[data-slot="main"] .tp-hcount[0]` |
| 历史·分组计数 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 3 | `[data-slot="main"] .tp-hcount[0]` |
| 历史·行 | border-top-width | 1px | 0px | 3 | `[data-slot="main"] .tp-logrow[1]` |
| 历史·行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 3 | `[data-slot="main"] .tp-logrow[1]` |
| 历史·筛选下拉 | width | 55px | 118.141px | 2 | `[data-slot="main"] .tp-filter[0]` |
| 历史·摘要列 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | ui-monospace,sfmono-regular,menlo,consolas,monospace | 2 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·摘要列 | line-height | 19.5px | 21px | 2 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·卡 | padding-top | 0px | 10px | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | padding-right | 0px | 12px | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | padding-bottom | 0px | 10px | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | padding-left | 0px | 12px | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .tp-card` |
| 历史·卡 | overflow | hidden | visible | 1 | `[data-slot="main"] .tp-card` |
| 历史·筛选下拉 | width | 55px | 93.1406px | 1 | `[data-slot="main"] .tp-filter[1]` |
| 历史·分组标题 | font-size | 14px | 11px | 1 | `[data-slot="main"] .tp-head2` |
| 历史·分组标题 | font-weight | 400 | 500 | 1 | `[data-slot="main"] .tp-head2` |
| 历史·分组标题 | letter-spacing | normal | 0.44px | 1 | `[data-slot="main"] .tp-head2` |
| 历史·分组标题 | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .tp-head2` |
| 历史·结果列 | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 1 | `[data-slot="main"] .tp-lres[0]` |
| 历史·结果列 | color | rgb(143, 84, 6) | rgb(21, 122, 70) | 1 | `[data-slot="main"] .tp-lres[3]` |
| 历史·结果列 | color | rgb(173, 33, 25) | rgb(21, 122, 70) | 1 | `[data-slot="main"] .tp-lres[4]` |
| 历史·结果列 | color | rgb(21, 122, 70) | rgb(192, 19, 19) | 1 | `[data-slot="main"] .tp-lres[5]` |
| 历史·结果列 | background-color | rgb(0, 0, 0 / 0) | rgb(236, 19, 19 / 0.1) | 1 | `[data-slot="main"] .tp-lres[5]` |
| 历史·工具条 | flex-wrap | nowrap | wrap | 1 | `[data-slot="main"] .tp-toolbar` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 历史·时间列 | 今天 14:02 | 2026-12-07 20:18 | 1 | `[data-slot="main"] .tp-ltime[0]` |
| 历史·时间列 | 今天 09:15 | 2026-12-07 19:04 | 1 | `[data-slot="main"] .tp-ltime[1]` |
| 历史·时间列 | 昨天 21:10 | 2026-12-07 19:41 | 1 | `[data-slot="main"] .tp-ltime[2]` |
| 历史·时间列 | 今天 14:31 | 2026-12-07 20:55 | 1 | `[data-slot="main"] .tp-ltime[3]` |
| 历史·时间列 | 今天 13:31 | 2026-12-07 21:32 | 1 | `[data-slot="main"] .tp-ltime[4]` |
| 历史·时间列 | 2 天前 | 2026-12-07 18:27 | 1 | `[data-slot="main"] .tp-ltime[5]` |
| 历史·摘要列 | save-2026-12-05.zip | 2026-11-30-aaaa.json | 1 | `[data-slot="main"] .tp-lsum[0]` |
| 历史·摘要列 | save-2026-12-05b.zip | 2026-12-02-bbbb.json | 1 | `[data-slot="main"] .tp-lsum[1]` |
| 历史·摘要列 | save-2026-12-04.zip | save-2026-12-05.zip · 150 项 | 1 | `[data-slot="main"] .tp-lsum[2]` |
| 历史·摘要列 | 下行 2 个分区冲突待确认 | snap-2026-12-03-1a2b · 31 项 | 1 | `[data-slot="main"] .tp-lsum[3]` |
| 历史·摘要列 | 远端拒绝写入（403）· token 只读 | 上传 5 个分区到 Git | 1 | `[data-slot="main"] .tp-lsum[4]` |
| 历史·摘要列 | snap-2026-12-03-1a2b · 27 项 | backup · 13 个分区 | 1 | `[data-slot="main"] .tp-lsum[5]` |
| 历史·摘要列 | snap-2026-12-02-9f31 · 12 项 | dsh-config-manager-2026-12-07-2130.zip | 1 | `[data-slot="main"] .tp-lsum[6]` |
| 历史·分区列 | 会话 · 插件 | prompts, skills | 1 | `[data-slot="main"] .tp-lsec[0]` |
| 历史·分区列 | 会话 | settings, plugins | 1 | `[data-slot="main"] .tp-lsec[1]` |
| 历史·分区列 | 会话 · 插件 | settings, ui | 1 | `[data-slot="main"] .tp-lsec[2]` |
| 历史·分区列 | 内容 · 插件 | settings, providers | 1 | `[data-slot="main"] .tp-lsec[3]` |
| 历史·分区列 | 内容 | settings, plugins, prompts | 1 | `[data-slot="main"] .tp-lsec[4]` |
| 历史·分组计数 | 3 | 1 | 1 | `[data-slot="main"] .tp-hcount[0]` |
| 历史·分组计数 | 2 | 1 | 2 | `[data-slot="main"] .tp-hcount[1]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .tp-logrow` | `[class*="rowListItem"]:not([class*="rowListItemMain"])` | 7 | 6 | 缺 |
| `[data-slot="main"] .tp-ltime` | `[class*="historyTime"]` | 7 | 6 | 缺 |
| `[data-slot="main"] .tp-lsec` | `[class*="historySections"]` | 6 | 5 | 缺 |
| `[data-slot="main"] .tp-lres` | `[class*="historyRow"] [class*="badge"]` | 7 | 6 | 缺 |
| `[data-slot="main"] .tp-toolbar` | `[class*="actionRow"]` | 2 | 1 | 缺 |
| `[data-slot="main"] .tp-filter` | `[class*="selectTrigger"]` | 5 | 3 | 缺 |
| `[data-slot="main"] .tp-lsum` | `[class*="historySummary"]:not([class*="historySummaryText"])` | 7 | 8 | 多 |
| `[data-slot="main"] .tp-head2` | `[class*="historyGroupTitle"]` | 1 | 6 | 多 |
| `[data-slot="main"] .tp-hcount` | `[class*="historyGroupCount"]` | 3 | 6 | 多 |
| `[data-slot="main"] .tp-card` | `[class*="card"]` | 1 | 2 | 多 |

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