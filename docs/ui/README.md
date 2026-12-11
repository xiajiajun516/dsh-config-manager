# docs/ui/ — UI 组件与页面级设计细则

> 全局视觉设计系统（定位、IA、颜色 token、字号/间距/圆角 scale、组件名册、布局纪律、文案底线与 Anti-patterns）仍在仓库根 `DESIGN.md`。
> 本分区按模块拆出各复杂组件与页面级交互规格，供按需查阅；修改某模块 UI 时读 `DESIGN.md` + 对应专题即可。

| 文档 | 收录内容 | 适用场景 |
|---|---|---|
| `primitives-and-shell.md` | `common/primitives/ui.tsx` 原语、第三方图标/形变原语、通用数据展示（表格/KV/报告/Stepper/进度条）、Shell 与 Overlays（TaskPanel / MoreMenu / CommandPalette / 运行中心） | 改动共享原语、弹层、导航壳或数据展示块 |
| `content-picker.md` | `ContentPicker` 条目级内容选择器、工作区分组、插件树、惰性勾选队列与逐层缩进 | 改动导出/导入/市场的内容选择器 |
| `sync-and-merge.md` | 远程合并弹窗（`SyncMergeTask`）、在途活动条、一键同步差异确认弹窗（`SyncConfirmView`） | 改动同步页与冲突裁决界面 |
| `rollback-and-chat.md` | 回滚点台账、聊天内用户消息接管（`conversation.chat.node`）、回退预览与右侧栏差异视图、会话体检弹窗 | 改动回滚点、聊天入口或会话体检弹窗 |
| `pages-and-wizards.md` | Overview、产物库、环境、恢复计划预览、冲突解决、路径映射、导出/导入向导、市场审阅、档案与离线救急台（`dcm web`） | 改动具体页面、向导或离线救急台 |
