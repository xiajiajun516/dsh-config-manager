# style-diff · environment-page / env-incident-drawer

- 设计稿：`.tmp/design/environment-page/env-incident-drawer.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\env-incident-drawer.html`（视口 562×664）
- 映射表：`style-map.json` 309 条组件 / 本屏参与 29 条

**「改」185 行**（样式 179 / 尺寸 6），折叠成 **115 条待改声明** · 缺 2 · 多 10 · 文案 11 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 事故处置·事故行 | 54 |
| 徽章 | 29 |
| 卡片 | 16 |
| 卡片标签 | 13 |
| 次按钮 | 11 |
| 危险按钮 | 11 |
| 环境页根 | 10 |
| 分段项（待定-seg） | 10 |
| 提示句 | 6 |
| 卡片头行 | 5 |
| 事故处置·流程步骤 | 5 |
| 分段项·选中 | 4 |
| 分段导航行 | 3 |
| 分段导航 | 3 |
| 事故处置·事故 ID | 3 |
| 动作行 | 2 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 卡片标签 | font-size | 12px | 11px | 4 | `.ev-label[0]` |
| 卡片标签 | line-height | 18px | 21px | 4 | `.ev-label[0]` |
| 卡片标签 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 4 | `.ev-label[0]` |
| 徽章 | font-weight | 600 | 400 | 4 | `.ev-badge[0]` |
| 徽章 | border-top-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-top-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-right-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 徽章 | border-bottom-left-radius | 8px | 5px | 4 | `.ev-badge[0]` |
| 分段项（待定-seg） | line-height | 18.75px | 21px | 3 | `.ev-seg-item[0]` |
| 分段项（待定-seg） | white-space | normal | nowrap | 3 | `.ev-seg-item[0]` |
| 事故处置·事故行 | font-size | 12.5px | 14px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | line-height | 18.75px | 21px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | background-color | rgb(0, 0, 0 / 0) | rgb(255, 255, 255) | 3 | `.p-plan[0]` |
| 事故处置·事故行 | padding-top | 6px | 12px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | padding-right | 0px | 14px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | padding-bottom | 6px | 12px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | padding-left | 0px | 14px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-top-width | 0px | 1px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-right-width | 0px | 1px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-left-width | 0px | 1px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-top-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-right-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-left-color | rgb(15, 17, 21) | rgb(0, 0, 0 / 0.04) | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-top-left-radius | 0px | 12px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-top-right-radius | 0px | 12px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-bottom-right-radius | 0px | 12px | 3 | `.p-plan[0]` |
| 事故处置·事故行 | border-bottom-left-radius | 0px | 12px | 3 | `.p-plan[0]` |
| 徽章 | font-family | -apple-system,blinkmacsystemfont,segoe ui,pingfang sc,hiragino sans gb,microsoft yahei,helvetica neue,helvetica,arial,sans-serif | arial | 3 | `.ev-badge[0]` |
| 分段项（待定-seg） | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 2 | `.ev-seg-item[1]` |
| 提示句 | font-size | 12px | 11px | 2 | `.ev-hint[0]` |
| 提示句 | line-height | 18px | 16.5px | 2 | `.ev-hint[0]` |
| 提示句 | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 2 | `.ev-hint[0]` |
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
| 卡片 | font-size | 13px | 14px | 1 | `.ev-card` |
| 卡片 | line-height | 19.5px | 21px | 1 | `.ev-card` |
| 卡片 | padding-top | 14px | 12px | 1 | `.ev-card` |
| 卡片 | padding-right | 16px | 12px | 1 | `.ev-card` |
| 卡片 | padding-bottom | 14px | 12px | 1 | `.ev-card` |
| 卡片 | padding-left | 16px | 12px | 1 | `.ev-card` |
| 卡片 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.ev-card` |
| 卡片 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.ev-card` |
| 卡片 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.ev-card` |
| 卡片 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.ev-card` |
| 卡片 | border-top-left-radius | 16px | 12px | 1 | `.ev-card` |
| 卡片 | border-top-right-radius | 16px | 12px | 1 | `.ev-card` |
| 卡片 | border-bottom-right-radius | 16px | 12px | 1 | `.ev-card` |
| 卡片 | border-bottom-left-radius | 16px | 12px | 1 | `.ev-card` |
| 卡片 | width | 306px | 536px | 1 | `.ev-card` |
| 卡片 | height | 436.25px | 100px | 1 | `.ev-card` |
| 卡片头行 | font-size | 13px | 14px | 1 | `.ev-card-head` |
| 卡片头行 | line-height | 19.5px | 21px | 1 | `.ev-card-head` |
| 卡片头行 | row-gap | 8px | 4px | 1 | `.ev-card-head` |
| 卡片头行 | align-items | center | baseline | 1 | `.ev-card-head` |
| 卡片头行 | flex-wrap | nowrap | wrap | 1 | `.ev-card-head` |
| 卡片标签 | white-space | normal | nowrap | 1 | `.ev-label[3]` |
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
| 动作行 | font-size | 13px | 14px | 1 | `.p-dialog-acts` |
| 动作行 | line-height | 19.5px | 21px | 1 | `.p-dialog-acts` |
| 危险按钮 | font-size | 12.5px | 12px | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | line-height | 18.75px | 15px | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | color | rgb(173, 33, 25) | rgb(192, 19, 19) | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-top-color | rgb(173, 33, 25 / 0.45) | rgb(236, 19, 19 / 0.45) | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-right-color | rgb(173, 33, 25 / 0.45) | rgb(236, 19, 19 / 0.45) | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-bottom-color | rgb(173, 33, 25 / 0.45) | rgb(236, 19, 19 / 0.45) | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-left-color | rgb(173, 33, 25 / 0.45) | rgb(236, 19, 19 / 0.45) | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-top-left-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-top-right-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 危险按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |
| 次按钮 | font-size | 12.5px | 12px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | line-height | 18.75px | 15px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-top-left-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-top-right-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-bottom-right-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 次按钮 | border-bottom-left-radius | 12px | 8px | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 事故处置·事故 ID | font-weight | 400 | 500 | 1 | `.p-plan-id` |
| 事故处置·事故 ID | text-overflow | ellipsis | clip | 1 | `.p-plan-id` |
| 事故处置·事故 ID | overflow | hidden | visible | 1 | `.p-plan-id` |
| 事故处置·流程步骤 | font-size | 13px | 14px | 1 | `.p-steps` |
| 事故处置·流程步骤 | line-height | 19.5px | 21px | 1 | `.p-steps` |
| 事故处置·流程步骤 | padding-top | 0px | 2px | 1 | `.p-steps` |
| 事故处置·流程步骤 | padding-bottom | 0px | 2px | 1 | `.p-steps` |
| 事故处置·流程步骤 | overflow | visible | auto | 1 | `.p-steps` |
| 徽章 | color | rgb(42, 93, 158) | rgb(192, 19, 19) | 1 | `.ev-badge[2]` |
| 徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(236, 19, 19 / 0.1) | 1 | `.ev-badge[2]` |
| 徽章 | width | 48px | 72px | 1 | `.ev-badge[2]` |
| 徽章 | color | rgb(21, 122, 70) | rgb(57, 103, 199) | 1 | `.ev-badge[3]` |
| 徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `.ev-badge[3]` |
| 徽章 | width | 48px | 96px | 1 | `.ev-badge[3]` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 卡片标签 | 事故处置 | 残留配置锁 | 1 | `.ev-label[0]` |
| 卡片标签 | 残留配置锁 | 发生了什么 | 1 | `.ev-label[1]` |
| 卡片标签 | 安全模式 | 恢复快照 | 1 | `.ev-label[2]` |
| 卡片标签 | 救援回执 | 覆盖面体检 | 1 | `.ev-label[3]` |
| 徽章 | 建议回滚 | 续跑回滚 | 1 | `.ev-badge[1]` |
| 徽章 | 续跑回滚 | 需要人工处理 | 1 | `.ev-badge[2]` |
| 徽章 | 可信快照 | 存在可信恢复快照 | 1 | `.ev-badge[3]` |
| 提示句 | 恢复 / 回退是危险操作。确认执行？当前文件会先备份到安全位置。 | 上次异常退出留下的配置锁（持有进程已不存在）。重启 DSH 不会自动清除，必须在 | 1 | `.ev-hint[0]` |
| 提示句 | 备份可在「工作区 + 会话回滚」里找回。 | snap-2026-12-08 | 1 | `.ev-hint[1]` |
| 次按钮 | 取消 | 放弃恢复 | 1 | `.p-dialog-acts .ev-btn[data-variant="ghost"]` |
| 危险按钮 | 继续 | 回收残留锁 | 1 | `.p-dialog-acts .ev-btn[data-variant="danger"]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.p-plan-id` | `[class*="snapshotRowName"]` | 3 | 1 | 缺 |
| `.p-sub` | `[class*="collapse"]` | 1 个 | 0 个 | 缺 |
| `.ev-body` | `[class*="viewBody"]` | 1 | 2 | 多 |
| `.ev-card` | `[class*="card"]:not([class*="diskUsageCard"]):not([class*="activityCard"]):not([class*="coverageCard"])` | 1 | 7 | 多 |
| `.ev-label` | `[class*="groupLabel"]` | 4 | 5 | 多 |
| `.ev-badge` | `[class*="badge"]` | 4 | 9 | 多 |
| `.p-steps` | `[class*="stepper"]` | 1 | 20 | 多 |
| `.p-plan` | `[class*="snapshotRow"]:not([class*="snapshotRowHeader"]):not([class*="snapshotRowMain"]):not([class*="snapshotRowMeta"]):not([class*="snapshotRowName"]):not([class*="snapshotRowText"]):not([class*="snapshotRowFacts"])` | 3 | 4 | 多 |
| `.ev-hint` | `[class*="hint"], [class*="Hint"]` | 2 | 5 | 多 |
| `.p-dialog-acts` | `[class*="actionRow"]` | 1 | 7 | 多 |
| `.p-dialog-acts .ev-btn[data-variant="ghost"]` | `[class*="actionRow"] button[class*="ghostButton"]` | 1 | 4 | 多 |
| `.p-dialog-acts .ev-btn[data-variant="danger"]` | `[class*="dangerButton"]` | 1 | 4 | 多 |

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
- inc.sub: 实现侧 0 命中 [class*="collapse"] —— 要么元素缺失，要么选择器要改