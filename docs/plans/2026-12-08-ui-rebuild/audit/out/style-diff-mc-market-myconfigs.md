# style-diff · market-chat / market-myconfigs

- 设计稿：`.tmp/design/market-chat/market-myconfigs.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\market-myconfigs.html`（视口 562×664）
- 映射表：`style-map.json` 381 条组件 / 本屏参与 24 条
- 稿声明状态：list:有数据 / menu:行内更多菜单 / loading:登录状态检查中 / logged-out:未登录 / device:等待设备授权 / empty:已登录但空 / listfail:列表拉取失败
- 稿的 data-state：`list`（门控块 7 个 / 可见 1 个；可用态：[device,empty,list,listfail,loading,logged-out,menu]）

**「改」330 行**（样式 326 / 尺寸 4），折叠成 **78 条待改声明** · 缺 1 · 多 0 · 文案 22 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 市场·徽章 | 228 |
| 市场·分段切换 | 36 |
| 卡容器 | 26 |
| 我的配置·登录卡 | 9 |
| 我的配置·上传卡 | 9 |
| 我的配置·列表卡 | 8 |
| 我的配置·登录行 | 6 |
| 我的配置·条目标题 | 4 |
| 我的配置·条目行 | 3 |
| 我的配置·列表头 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 市场·徽章 | font-weight | 500 | 400 | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | line-height | 15px | 18px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | padding-right | 8px | 6px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | padding-left | 8px | 6px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-top-left-radius | 999px | 5px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-top-right-radius | 999px | 5px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-bottom-right-radius | 999px | 5px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | border-bottom-left-radius | 999px | 5px | 23 | `[data-slot="main"] .mc-badge[0]` |
| 市场·徽章 | color | rgb(42, 93, 158) | rgb(57, 103, 199) | 18 | `[data-slot="main"] .mc-badge[3]` |
| 市场·徽章 | background-color | rgb(42, 93, 158 / 0.08) | rgb(65, 118, 230 / 0.1) | 18 | `[data-slot="main"] .mc-badge[3]` |
| 我的配置·条目标题 | line-height | 18.75px | 21px | 4 | `[data-slot="main"] .mc-myitem-title[0]` |
| 我的配置·登录行 | row-gap | 6px | 4px | 3 | `[data-slot="main"] .mc-login-row[0]` |
| 我的配置·登录行 | column-gap | 6px | 4px | 3 | `[data-slot="main"] .mc-login-row[0]` |
| 我的配置·条目行 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `[data-slot="main"] .mc-myitem[1]` |
| 卡容器 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-top-left-radius | 16px | 12px | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-top-right-radius | 16px | 12px | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-bottom-right-radius | 16px | 12px | 3 | `[data-slot="main"] .sy-card[0]` |
| 卡容器 | border-bottom-left-radius | 16px | 12px | 3 | `[data-slot="main"] .sy-card[0]` |
| 市场·徽章 | color | rgb(21, 122, 70) | rgb(57, 103, 199) | 2 | `[data-slot="main"] .mc-badge[2]` |
| 市场·徽章 | background-color | rgb(21, 122, 70 / 0.1) | rgb(65, 118, 230 / 0.1) | 2 | `[data-slot="main"] .mc-badge[2]` |
| 市场·分段切换 | line-height | 12.5px | 21px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | padding-right | 14px | 10px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | padding-left | 14px | 10px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-right-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-left-width | 1px | 0px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-left-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-right-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-right-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-left-radius | 999px | 12px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | white-space | normal | nowrap | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | width | 80px | 70px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | height | 30px | 24px | 2 | `[data-slot="main"] .mc-seg-item[0]` |
| 卡容器 | overflow | hidden | visible | 2 | `[data-slot="main"] .sy-card[0]` |
| 市场·徽章 | color | rgb(91, 96, 104) | rgb(21, 122, 70) | 1 | `[data-slot="main"] .mc-badge[1]` |
| 市场·徽章 | background-color | rgb(235, 238, 242) | rgb(21, 122, 70 / 0.1) | 1 | `[data-slot="main"] .mc-badge[1]` |
| 市场·徽章 | color | rgb(143, 84, 6) | rgb(57, 103, 199) | 1 | `[data-slot="main"] .mc-badge[11]` |
| 市场·徽章 | background-color | rgb(143, 84, 6 / 0.1) | rgb(65, 118, 230 / 0.1) | 1 | `[data-slot="main"] .mc-badge[11]` |
| 我的配置·登录卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·登录卡 | overflow | hidden | visible | 1 | `[data-slot="main"] .mc-login-card` |
| 我的配置·列表卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表卡 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-mylist-card` |
| 我的配置·列表头 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-mylist-head` |
| 市场·分段切换 | color | rgb(91, 96, 104) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(97, 102, 107) | 1 | `[data-slot="main"] .mc-seg-item[0]` |
| 市场·分段切换 | color | rgb(255, 255, 255) | rgb(15, 17, 21) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 市场·分段切换 | background-color | rgb(15, 17, 21) | rgb(255, 255, 255) | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 市场·分段切换 | box-shadow | none | rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px | 1 | `[data-slot="main"] .mc-seg-item[1]` |
| 我的配置·上传卡 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-top-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-top-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-bottom-right-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | border-bottom-left-radius | 16px | 12px | 1 | `[data-slot="main"] .mc-upload-card` |
| 我的配置·上传卡 | overflow | hidden | visible | 1 | `[data-slot="main"] .mc-upload-card` |

## 文案差（元素与样式都在，只是文字不同 —— 改文案/数据口径，不是改 CSS）

| 组件 | 稿 | 实现 | 命中 | 选择器 |
| --- | --- | --- | --- | --- |
| 市场·徽章 | 收录目标（固定）：xiajiajun516/dsh-config-manager | 配置仓库：xiajiajun516/dsh-market | 1 | `[data-slot="main"] .mc-badge[1]` |
| 市场·徽章 | 配置仓库：xiajiajun516/dsh-configs | 共 4 条 · 0 已收录 · 0 待审核 · 4 未收录 | 1 | `[data-slot="main"] .mc-badge[2]` |
| 市场·徽章 | 共 4 条 · 2 已收录 · 1 待审核 · 1 未收录 | 1.4.0 | 1 | `[data-slot="main"] .mc-badge[3]` |
| 市场·徽章 | 1.4.0 | 未收录 | 1 | `[data-slot="main"] .mc-badge[4]` |
| 市场·徽章 | 已收录 | xiajiajun516 | 1 | `[data-slot="main"] .mc-badge[5]` |
| 市场·徽章 | ⭐ 128 | 2026-11-28 | 1 | `[data-slot="main"] .mc-badge[6]` |
| 市场·徽章 | xiajiajun516 | frontend | 1 | `[data-slot="main"] .mc-badge[7]` |
| 市场·徽章 | 2 天前 | 2.1.0 | 1 | `[data-slot="main"] .mc-badge[8]` |
| 市场·徽章 | 前端 | 未收录 | 1 | `[data-slot="main"] .mc-badge[9]` |
| 市场·徽章 | 0.9.2 | xiajiajun516 | 1 | `[data-slot="main"] .mc-badge[10]` |
| 市场·徽章 | PR 待审核 | 2026-11-20 | 1 | `[data-slot="main"] .mc-badge[11]` |
| 市场·徽章 | ⭐ 46 | skills | 1 | `[data-slot="main"] .mc-badge[12]` |
| 市场·徽章 | devtools-lab | 1.0.0 | 1 | `[data-slot="main"] .mc-badge[13]` |
| 市场·徽章 | 5 小时前 | 未收录 | 1 | `[data-slot="main"] .mc-badge[14]` |
| 市场·徽章 | 终端 | xiajiajun516 | 1 | `[data-slot="main"] .mc-badge[15]` |
| 市场·徽章 | 2.1.0 | 2026-11-02 | 1 | `[data-slot="main"] .mc-badge[16]` |
| 市场·徽章 | 未收录 | writing | 1 | `[data-slot="main"] .mc-badge[17]` |
| 市场·徽章 | ⭐ 96 | 0.3.1 | 1 | `[data-slot="main"] .mc-badge[18]` |
| 市场·徽章 | xiajiajun516 | 未收录 | 1 | `[data-slot="main"] .mc-badge[19]` |
| 市场·徽章 | 3 天前 | xiajiajun516 | 1 | `[data-slot="main"] .mc-badge[20]` |
| 市场·徽章 | 技能 | 2026-10-30 | 1 | `[data-slot="main"] .mc-badge[21]` |
| 市场·徽章 | 1.0.0 | mcp | 1 | `[data-slot="main"] .mc-badge[22]` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `[data-slot="main"] .mc-badge` | `[class*="viewBody"] [class*="badge"]` | 27 | 23 | 缺 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)

## 映射表待修
- 映射表选择器在设计稿里 0 命中：sync-page [data-slot="main"] .sy（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-head [data-slot="main"] .sy-head（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-title [data-slot="main"] .sy-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-meta [data-slot="main"] .sy-meta（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-alert [data-slot="main"] .sy-alert（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-title [data-slot="main"] .sy-card-title（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-card-desc [data-slot="main"] .sy-card-desc（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-badge [data-slot="main"] .sy-ch-badge（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-hint [data-slot="main"] .sy-hint（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-file [data-slot="main"] .sy-file（映射表要改）
- 映射表选择器在设计稿里 0 命中：sync-stat-row [data-slot="main"] .sy-stat-row（映射表要改）