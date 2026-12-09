# style-diff · library-page / library

- 设计稿：`.tmp/design/library-page/library.html`（视口 1280x800，槽位 610x688，内容区 562×664）
- 实现：`docs\plans\2026-12-08-ui-rebuild\audit\harness\library.html`（视口 562×664）
- 映射表：`style-map.json` 28 条组件 / 本屏参与 26 条
- 稿声明状态：default:有产物 / filtered:来源+搜索筛选 / nomatch:搜索无结果 / empty:全空 / loading:首屏骨架 / sourcefail:来源读取失败 / expanded:行展开 / menu:行内更多菜单（本工具目前只比**默认状态**；其余状态要有夹具页才能比）

**「改」66 行**（样式 66 / 尺寸 0），折叠成 **18 条待改声明** · 缺 1 · 多 1 · ✓ 未列

按组件聚合（先改行数最多的，44 屏同时受益）：

| 组件 | 改 |
| --- | --- |
| 行内主操作 | 45 |
| 徽章组 | 6 |
| 徽章（warn） | 4 |
| 排序键 | 4 |
| 底栏按钮 | 3 |
| 徽章（ok） | 2 |
| 底栏 | 1 |
| 底栏主按钮 | 1 |

## 待改声明（折叠后）

| 组件 | 属性 | 稿 | 实现 | 命中 | 示例选择器 |
| --- | --- | --- | --- | --- | --- |
| 行内主操作 | color | rgb(91, 96, 104) | rgb(15, 17, 21) | 9 | `.lb-btn[0]` |
| 行内主操作 | border-top-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 9 | `.lb-btn[0]` |
| 行内主操作 | border-right-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 9 | `.lb-btn[0]` |
| 行内主操作 | border-bottom-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 9 | `.lb-btn[0]` |
| 行内主操作 | border-left-color | rgb(0, 0, 0 / 0) | rgb(0, 0, 0 / 0.12) | 9 | `.lb-btn[0]` |
| 底栏按钮 | line-height | 13px | 16.25px | 3 | `.lb-foot .sy-btn:not(.sy-btn-primary)[0]` |
| 徽章组 | row-gap | 4px | 2px | 3 | `.lb-badges[0]` |
| 徽章组 | column-gap | 4px | 2px | 3 | `.lb-badges[0]` |
| 徽章（warn） | color | rgb(143, 84, 6) | rgb(148, 99, 15) | 2 | `.lb-badge-warn[0]` |
| 徽章（warn） | background-color | rgb(143, 84, 6 / 0.1) | rgb(245, 158, 11 / 0.12) | 2 | `.lb-badge-warn[0]` |
| 排序键 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.lb-sort` |
| 排序键 | border-right-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.lb-sort` |
| 排序键 | border-bottom-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.lb-sort` |
| 排序键 | border-left-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.lb-sort` |
| 底栏主按钮 | line-height | 13px | 16.25px | 1 | `.lb-foot .sy-btn-primary` |
| 底栏 | border-top-color | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 1 | `.lb-foot` |
| 徽章（ok） | color | rgb(21, 122, 70) | rgb(25, 116, 61) | 1 | `.lb-badge-ok` |
| 徽章（ok） | background-color | rgb(21, 122, 70 / 0.1) | rgb(34, 197, 94 / 0.1) | 1 | `.lb-badge-ok` |

## 缺 / 多（元素数不一致）

| 选择器 | 实现选择器 | 稿 | 实现 | 动作 |
| --- | --- | --- | --- | --- |
| `.lb-name:not(.lb-mono)` | `[class*="artifactName"]:not([class*="artifactNameMono"])` | 6 | 5 | 缺 |
| `.lb-name.lb-mono` | `[class*="artifactNameMono"]` | 3 | 4 | 多 |

## 刻意差异（不改，理由在映射表 accept 字段）

| 组件 | 属性 | 稿 | 实现 | 命中 | 为什么保留 |
| --- | --- | --- | --- | --- | --- |
| 列表滚动区 | padding-bottom | 0px | 4px | 1 | 实现末尾留 4px 呼吸，避免滚动条出现时末行被底栏 1px 线切断（2026-11-01 视觉 pass，用户实测过） |
| 列表滚动区 | height | 536px | 532px | 1 | 同上 4px 的下游结果 |
| 产物行（四源共用） | row-gap | 10px | 0px | 9 | 同一原因：单行时 row-gap 不可见，换行时详情区自带 margin |
| 产物行（四源共用） | flex-wrap | nowrap | wrap | 9 | 实现的行尾还有展开详情区（第三个子项），必须换到第二行；稿没有详情区 |
| 标题文本（文件名·等宽） | font-family | sf mono,jetbrains mono,fira code,consolas,menlo,monospace | ui-monospace,sfmono-regular,menlo,consolas,monospace | 3 | 两套等宽栈在 Windows/macOS 上都落到 Consolas / SF Mono，字形一致；改栈没有视觉收益 |

基线（继承源）：稿 .dsh-app -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)
　　　　　　　　　实现 #dsh-config-manager-root -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial, sans-serif / 14px / lh 21px / rgb(15, 17, 21)