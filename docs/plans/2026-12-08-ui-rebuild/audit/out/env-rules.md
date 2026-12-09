# 规则施工单 · environment-page

- 来源：`out` 下 4 份报告（cleanup / health / profiles / space）
- 折叠口径：长写归并（4 个角 → `border-radius`、4 条边 → `padding`/`margin`、`row-gap`+`column-gap` → `gap`）+ 跨屏合并 + 尺寸派生剔除
- **284 条待改声明 → 206 条规则**
- 其中可施工 **134 条规则**，覆盖 **189 条声明**

## 可施工 — 134 条规则 / 189 条声明 / 646 处命中

> 施工单本体：改这条规则，消掉对应的声明数。

| # | 组件 | 规则（稿 → 实现） | 声明 | 命中 | 屏 |
| --- | --- | --- | --- | --- | --- |
| 1 | 弹层动作行 | `padding: 0px` → `padding: 10px 16px 14px` | 4 | 4 | 1 |
| 2 | 弹层取消按钮 | `border-color: rgb(0, 0, 0 / 0)` → `border-color: rgb(0, 0, 0 / 0.12)` | 4 | 4 | 1 |
| 3 | 弹层取消按钮 | `border-radius: 12px` → `border-radius: 8px` | 4 | 4 | 1 |
| 4 | 清理确认弹层 | `padding: 14px 16px` → `padding: 0px` | 4 | 4 | 1 |
| 5 | 清理确认弹层 | `border-width: 1px` → `border-width: 0px` | 4 | 4 | 1 |
| 6 | 清理确认弹层 | `border-color: rgb(0, 0, 0 / 0.12)` → `border-color: rgb(15, 17, 21)` | 4 | 4 | 1 |
| 7 | 徽章 | `border-radius: 8px` → `border-radius: 5px 0px` | 4 | 76 | 3 |
| 8 | 行内按钮 | `border-radius: 12px` → `border-radius: 8px` | 4 | 24 | 1 |
| 9 | 行内更多（⋯） | `border-radius: 12px` → `border-radius: 8px` | 4 | 20 | 1 |
| 10 | 档案行 | `border-color: rgb(0, 0, 0 / 0.12)` → `border-color: rgb(0, 0, 0 / 0.04)` | 4 | 20 | 1 |
| 11 | 档案行 | `border-radius: 16px` → `border-radius: 12px` | 4 | 20 | 1 |
| 12 | 行内按钮 | `border-color: rgb(15, 17, 21)` → `border-color: rgb(0, 0, 0 / 0)` | 4 | 16 | 1 |
| 13 | 卡片 | `padding: 14px 16px` → `padding: 12px` | 4 | 12 | 1 |
| 14 | 卡片 | `border-color: rgb(0, 0, 0 / 0.12)` → `border-color: rgb(0, 0, 0 / 0.04)` | 4 | 12 | 1 |
| 15 | 卡片 | `border-radius: 16px` → `border-radius: 12px` | 4 | 12 | 1 |
| 16 | 弹层头行 | `padding: 0px` → `padding: 12px 14px` | 3 | 3 | 1 |
| 17 | 弹层正文·会删什么 | `padding: 6px` → `padding: 0px` | 2 | 2 | 1 |
| 18 | 弹层正文·会删什么 | `gap: 8px` → `gap: normal` | 2 | 2 | 1 |
| 19 | 行内按钮 | `padding: 10px` → `padding: 8px` | 2 | 10 | 1 |
| 20 | 徽章 | `padding: 6px` → `padding: 0px` | 2 | 8 | 1 |
| 21 | 档案顶栏 | `gap: 10px` → `gap: 8px` | 2 | 2 | 1 |
| 22 | 档案列表容器 | `gap: normal` → `gap: 10px` | 2 | 2 | 1 |
| 23 | 清理勾选行 | `gap: 12px` → `gap: 6px` | 2 | 2 | 1 |
| 24 | 覆盖计数 | `gap: 8px` → `gap: 4px normal` | 2 | 4 | 1 |
| 25 | 弹层动作行 | `font-size: 13px` → `font-size: 14px` | 1 | 1 | 1 |
| 26 | 弹层动作行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 27 | 弹层动作行 | `border-width: 0px` → `border-width: 1px` | 1 | 1 | 1 |
| 28 | 弹层动作行 | `border-color: rgb(15, 17, 21)` → `border-color: rgb(0, 0, 0 / 0.1)` | 1 | 1 | 1 |
| 29 | 弹层动作行 | `flex-wrap: nowrap` → `flex-wrap: wrap` | 1 | 1 | 1 |
| 30 | 弹层取消按钮 | `font-size: 12.5px` → `font-size: 12px` | 1 | 1 | 1 |
| 31 | 弹层取消按钮 | `line-height: 18.75px` → `line-height: 15px` | 1 | 1 | 1 |
| 32 | 弹层取消按钮 | `color: rgb(91, 96, 104)` → `color: rgb(15, 17, 21)` | 1 | 1 | 1 |
| 33 | 弹层头行 | `font-size: 13px` → `font-size: 14px` | 1 | 1 | 1 |
| 34 | 弹层头行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 35 | 弹层正文·会删什么 | `font-size: 13px` → `font-size: 12.5px` | 1 | 1 | 1 |
| 36 | 弹层正文·会删什么 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 37 | 弹层正文·会删什么 | `color: rgb(15, 17, 21)` → `color: rgb(97, 102, 107)` | 1 | 1 | 1 |
| 38 | 弹层正文·会删什么 | `border-width: 1px` → `border-width: 0px` | 1 | 1 | 1 |
| 39 | 弹层正文·会删什么 | `border-color: rgb(0, 0, 0 / 0.12)` → `border-color: rgb(97, 102, 107)` | 1 | 1 | 1 |
| 40 | 弹层正文·会删什么 | `display: flex` → `display: block` | 1 | 1 | 1 |
| 41 | 弹层正文·会删什么 | `align-items: center` → `align-items: normal` | 1 | 1 | 1 |
| 42 | 弹层正文·会删什么 | `white-space: normal` → `white-space: pre-line` | 1 | 1 | 1 |
| 43 | 清理确认弹层 | `font-size: 13px` → `font-size: 14px` | 1 | 1 | 1 |
| 44 | 清理确认弹层 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 45 | 清理确认弹层 | `box-shadow: none` → `box-shadow: rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.04) 0px 3px 8px 0px, rgba(0, 0, 0, 0.05) 0px 0px 20px 0px` | 1 | 1 | 1 |
| 46 | 清理确认弹层 | `display: block` → `display: flex` | 1 | 1 | 1 |
| 47 | 清理确认弹层 | `flex-direction: row` → `flex-direction: column` | 1 | 1 | 1 |
| 48 | 弹层标题 | `font-size: 12px` → `font-size: 13px` | 1 | 1 | 1 |
| 49 | 弹层标题 | `font-weight: 700` → `font-weight: 500` | 1 | 1 | 1 |
| 50 | 弹层标题 | `line-height: 18px` → `line-height: 21px` | 1 | 1 | 1 |
| 51 | 弹层标题 | `letter-spacing: 0.24px` → `letter-spacing: normal` | 1 | 1 | 1 |
| 52 | 弹层标题 | `color: rgb(91, 96, 104)` → `color: rgb(15, 17, 21)` | 1 | 1 | 1 |
| 53 | 卡片标签 | `font-size: 12px` → `font-size: 11px` | 1 | 10 | 3 |
| 54 | 卡片标签 | `line-height: 18px` → `line-height: 21px` | 1 | 10 | 3 |
| 55 | 卡片标签 | `color: rgb(91, 96, 104)` → `color: rgb(129, 133, 140)` | 1 | 10 | 3 |
| 56 | 卡片标签 | `white-space: normal` → `white-space: nowrap` | 1 | 4 | 2 |
| 57 | 徽章 | `font-weight: 600` → `font-weight: 400` | 1 | 19 | 3 |
| 58 | 徽章 | `line-height: 19.2px` → `line-height: 18px` | 1 | 6 | 2 |
| 59 | 徽章 | `color: rgb(143, 84, 6)` → `color: rgb(21, 122, 70)` | 1 | 17 | 3 |
| 60 | 徽章 | `background-color: rgb(143, 84, 6 / 0.1)` → `background-color: rgb(21, 122, 70 / 0.1)` | 1 | 17 | 3 |
| 61 | 档案行·徽章组 | `font-size: 12.5px` → `font-size: 12px` | 1 | 5 | 1 |
| 62 | 档案行·徽章组 | `line-height: 18.75px` → `line-height: 21px` | 1 | 5 | 1 |
| 63 | 档案行·徽章组 | `white-space: normal` → `white-space: nowrap` | 1 | 5 | 1 |
| 64 | 行内按钮 | `font-size: 12.5px` → `font-size: 11px` | 1 | 6 | 1 |
| 65 | 行内按钮 | `line-height: 18.75px` → `line-height: 13.75px` | 1 | 6 | 1 |
| 66 | 档案行·头 | `font-size: 12.5px` → `font-size: 12px` | 1 | 5 | 1 |
| 67 | 档案行·头 | `line-height: 18.75px` → `line-height: 21px` | 1 | 5 | 1 |
| 68 | 档案行·主按钮 | `font-size: 12.5px` → `font-size: 12px` | 1 | 5 | 1 |
| 69 | 档案行·主按钮 | `line-height: 18.75px` → `line-height: 21px` | 1 | 5 | 1 |
| 70 | 档案行·主按钮 | `white-space: normal` → `white-space: nowrap` | 1 | 5 | 1 |
| 71 | 档案行·主按钮 | `text-overflow: clip` → `text-overflow: ellipsis` | 1 | 5 | 1 |
| 72 | 档案行·主按钮 | `overflow: visible` → `overflow: hidden` | 1 | 5 | 1 |
| 73 | 档案行·元信息 | `font-size: 12px` → `font-size: 11px` | 1 | 5 | 1 |
| 74 | 档案行·元信息 | `line-height: 18px` → `line-height: 21px` | 1 | 5 | 1 |
| 75 | 档案行·元信息 | `color: rgb(91, 96, 104)` → `color: rgb(129, 133, 140)` | 1 | 5 | 1 |
| 76 | 档案行·档案名 | `font-family: sf mono,jetbrains mono,fira code,consolas,menlo,monospace` → `font-family: ui-monospace,sfmono-regular,menlo,consolas,monospace` | 1 | 5 | 1 |
| 77 | 档案行·档案名 | `font-size: 12.5px` → `font-size: 12px` | 1 | 5 | 1 |
| 78 | 档案行·档案名 | `font-weight: 500` → `font-weight: 400` | 1 | 5 | 1 |
| 79 | 档案行·档案名 | `line-height: 18.75px` → `line-height: 21px` | 1 | 5 | 1 |
| 80 | 档案行 | `font-size: 13px` → `font-size: 14px` | 1 | 5 | 1 |
| 81 | 档案行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 5 | 1 |
| 82 | 档案行·标题行 | `font-size: 12.5px` → `font-size: 12px` | 1 | 5 | 1 |
| 83 | 档案行·标题行 | `line-height: 18.75px` → `line-height: 21px` | 1 | 5 | 1 |
| 84 | 档案行·标题行 | `white-space: normal` → `white-space: nowrap` | 1 | 5 | 1 |
| 85 | 行内更多（⋯） | `color: rgb(91, 96, 104)` → `color: rgb(97, 102, 107)` | 1 | 5 | 1 |
| 86 | 行内按钮 | `background-color: rgb(255, 255, 255)` → `background-color: rgb(0, 0, 0 / 0)` | 1 | 4 | 1 |
| 87 | 行内按钮 | `font-weight: 600` → `font-weight: 500` | 1 | 2 | 1 |
| 88 | 行内按钮 | `color: rgb(15, 17, 21)` → `color: rgb(255, 255, 255)` | 1 | 2 | 1 |
| 89 | 档案顶栏 | `font-size: 13px` → `font-size: 14px` | 1 | 1 | 1 |
| 90 | 档案顶栏 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 91 | 档案顶栏 | `flex-wrap: wrap` → `flex-wrap: nowrap` | 1 | 1 | 1 |
| 92 | 行内按钮 | `opacity: 1` → `opacity: 0.4` | 1 | 2 | 1 |
| 93 | 档案列表容器 | `font-size: 13px` → `font-size: 14px` | 1 | 1 | 1 |
| 94 | 档案列表容器 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 95 | 行内更多（⋯） | `background-color: rgb(235, 238, 242)` → `background-color: rgb(0, 0, 0 / 0)` | 1 | 1 | 1 |
| 96 | 占用行·名称 | `font-size: 12.5px` → `font-size: 12px` | 1 | 6 | 1 |
| 97 | 占用行·名称 | `line-height: 18.75px` → `line-height: 21px` | 1 | 6 | 1 |
| 98 | 占用行 | `font-size: 13px` → `font-size: 14px` | 1 | 6 | 1 |
| 99 | 占用行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 6 | 1 |
| 100 | 占用行·大小 | `font-size: 12.5px` → `font-size: 12px` | 1 | 6 | 1 |
| 101 | 占用行·大小 | `line-height: 18.75px` → `line-height: 21px` | 1 | 6 | 1 |
| 102 | 占用行·策略 | `font-size: 12px` → `font-size: 11px` | 1 | 5 | 1 |
| 103 | 占用行·策略 | `line-height: 18px` → `line-height: 21px` | 1 | 5 | 1 |
| 104 | 占用行·策略 | `color: rgb(91, 96, 104)` → `color: rgb(129, 133, 140)` | 1 | 5 | 1 |
| 105 | 占用行 | `border-color: rgb(0, 0, 0 / 0.12)` → `border-color: rgb(0, 0, 0 / 0.04)` | 1 | 6 | 1 |
| 106 | 覆盖计数 | `line-height: 18.75px` → `line-height: 21px` | 1 | 3 | 1 |
| 107 | 覆盖计数 | `justify-content: space-between` → `justify-content: normal` | 1 | 3 | 1 |
| 108 | 覆盖计数·标签 | `font-size: 12px` → `font-size: 11px` | 1 | 3 | 1 |
| 109 | 覆盖计数·标签 | `line-height: 18px` → `line-height: 21px` | 1 | 3 | 1 |
| 110 | 覆盖计数·标签 | `color: rgb(91, 96, 104)` → `color: rgb(129, 133, 140)` | 1 | 3 | 1 |
| 111 | 覆盖计数·标签 | `white-space: nowrap` → `white-space: normal` | 1 | 3 | 1 |
| 112 | 覆盖计数·值 | `font-size: 12.5px` → `font-size: 11px` | 1 | 3 | 1 |
| 113 | 覆盖计数·值 | `line-height: 18.75px` → `line-height: 21px` | 1 | 3 | 1 |
| 114 | 卡片 | `font-size: 13px` → `font-size: 14px` | 1 | 3 | 1 |
| 115 | 卡片 | `line-height: 19.5px` → `line-height: 21px` | 1 | 3 | 1 |
| 116 | 覆盖计数 | `font-size: 12.5px` → `font-size: 14px` | 1 | 3 | 1 |
| 117 | 卡片头行 | `font-size: 13px` → `font-size: 14px` | 1 | 2 | 1 |
| 118 | 卡片头行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 2 | 1 |
| 119 | 卡片头行 | `align-items: center` → `align-items: baseline` | 1 | 2 | 1 |
| 120 | 清理勾选行 | `font-size: 13px` → `font-size: 14px` | 1 | 1 | 1 |
| 121 | 清理勾选行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 1 | 1 |
| 122 | 清理勾选行 | `align-items: center` → `align-items: normal` | 1 | 1 | 1 |
| 123 | 清理勾选行 | `flex-direction: row` → `flex-direction: column` | 1 | 1 | 1 |
| 124 | 清理勾选行 | `flex-wrap: wrap` → `flex-wrap: nowrap` | 1 | 1 | 1 |
| 125 | 清理勾选项 | `line-height: 18.75px` → `line-height: 21px` | 1 | 1 | 1 |
| 126 | 清理勾选项 | `flex-wrap: nowrap` → `flex-wrap: wrap` | 1 | 1 | 1 |
| 127 | 覆盖计数 | `flex-wrap: nowrap` → `flex-wrap: wrap` | 1 | 1 | 1 |
| 128 | 覆盖计数 | `color: rgb(15, 17, 21)` → `color: rgb(129, 133, 140)` | 1 | 1 | 1 |
| 129 | 覆盖计数 | `display: flex` → `display: block` | 1 | 1 | 1 |
| 130 | 覆盖计数 | `align-items: baseline` → `align-items: normal` | 1 | 1 | 1 |
| 131 | 占用行 | `border-width: 0px` → `border-width: 1px` | 1 | 1 | 1 |
| 132 | 占用行·大小 | `color: rgb(91, 96, 104)` → `color: rgb(15, 17, 21)` | 1 | 1 | 1 |
| 133 | 卡片头行 | `gap: 8px` → `gap: 4px` | 1 | 1 | 1 |
| 134 | 卡片头行 | `flex-wrap: nowrap` → `flex-wrap: wrap` | 1 | 1 | 1 |

## 待定（等用户裁 seg / 子页） — 18 条规则 / 27 条声明 / 108 处命中

> 不进施工单，列出仅为让数字对得上。

| # | 组件 | 规则（稿 → 实现） | 声明 | 命中 | 屏 |
| --- | --- | --- | --- | --- | --- |
| 1 | 分段项（待定-seg） | `border-radius: 12px` → `border-radius: 8px` | 4 | 24 | 3 |
| 2 | 分段导航 | `border-radius: 16px` → `border-radius: 12px` | 4 | 12 | 3 |
| 3 | 分段项·选中 | `border-radius: 12px` → `border-radius: 8px` | 4 | 12 | 3 |
| 4 | 分段项（待定-seg） | `font-size: 12.5px` → `font-size: 12px` | 1 | 6 | 3 |
| 5 | 分段项（待定-seg） | `line-height: 18.75px` → `line-height: 21px` | 1 | 6 | 3 |
| 6 | 分段项（待定-seg） | `white-space: normal` → `white-space: nowrap` | 1 | 6 | 3 |
| 7 | 分段导航 | `font-size: 13px` → `font-size: 14px` | 1 | 3 | 3 |
| 8 | 分段导航 | `line-height: 19.5px` → `line-height: 21px` | 1 | 3 | 3 |
| 9 | 分段导航 | `background-color: rgb(235, 238, 242)` → `background-color: rgb(38, 49, 72 / 0.06)` | 1 | 3 | 3 |
| 10 | 分段项（待定-seg） | `font-weight: 600` → `font-weight: 500` | 1 | 2 | 2 |
| 11 | 分段项（待定-seg） | `color: rgb(15, 17, 21)` → `color: rgb(97, 102, 107)` | 1 | 6 | 3 |
| 12 | 分段项（待定-seg） | `background-color: rgb(255, 255, 255)` → `background-color: rgb(0, 0, 0 / 0)` | 1 | 5 | 3 |
| 13 | 分段项（待定-seg） | `box-shadow: rgba(0, 0, 0, 0.08) 0px 1px 2px 0px` → `box-shadow: none` | 1 | 5 | 3 |
| 14 | 分段项·选中 | `font-size: 12.5px` → `font-size: 12px` | 1 | 3 | 3 |
| 15 | 分段项·选中 | `font-weight: 600` → `font-weight: 500` | 1 | 3 | 3 |
| 16 | 分段项·选中 | `line-height: 18.75px` → `line-height: 21px` | 1 | 3 | 3 |
| 17 | 分段项·选中 | `box-shadow: rgba(0, 0, 0, 0.08) 0px 1px 2px 0px` → `box-shadow: rgba(0, 0, 0, 0.16) 0px 0px 0px 0.5px, rgba(0, 0, 0, 0.03) 0px 4px 16px 0px, rgba(0, 0, 0, 0.03) 0px 0px 24px 0px` | 1 | 3 | 3 |
| 18 | 分段项·选中 | `white-space: normal` → `white-space: nowrap` | 1 | 3 | 3 |

## 公共骨架（改 1 处全空间受益） — 8 条规则 / 11 条声明 / 33 处命中

> 不进施工单，列出仅为让数字对得上。

| # | 组件 | 规则（稿 → 实现） | 声明 | 命中 | 屏 |
| --- | --- | --- | --- | --- | --- |
| 1 | 环境页根 | `padding: 10px` → `padding: 0px` | 3 | 9 | 3 |
| 2 | 环境页根 | `gap: 12px` → `gap: 10px` | 2 | 6 | 3 |
| 3 | 环境页根 | `font-size: 13px` → `font-size: 14px` | 1 | 3 | 3 |
| 4 | 环境页根 | `line-height: 19.5px` → `line-height: 21px` | 1 | 3 | 3 |
| 5 | 环境页根 | `overflow: auto` → `overflow: visible` | 1 | 3 | 3 |
| 6 | 分段导航行 | `font-size: 13px` → `font-size: 14px` | 1 | 3 | 3 |
| 7 | 分段导航行 | `line-height: 19.5px` → `line-height: 21px` | 1 | 3 | 3 |
| 8 | 分段导航行 | `flex-wrap: nowrap` → `flex-wrap: wrap` | 1 | 3 | 3 |

## 映射占位（两边语义不同，数字不可直接当待改） — 21 条规则 / 32 条声明 / 46 处命中

> 不进施工单，列出仅为让数字对得上。

| # | 组件 | 规则（稿 → 实现） | 声明 | 命中 | 屏 |
| --- | --- | --- | --- | --- | --- |
| 1 | 状态带 | `border-color: rgb(21, 122, 70 / 0.35)` → `border-color: rgb(0, 0, 0 / 0.04)` | 4 | 4 | 1 |
| 2 | 状态带 | `border-radius: 8px` → `border-radius: 12px` | 4 | 4 | 1 |
| 3 | 状态带 | `gap: 8px` → `gap: 6px` | 2 | 2 | 1 |
| 4 | 运行状态行 | `padding: 8px` → `padding: 4px` | 2 | 4 | 1 |
| 5 | 运行状态行 | `gap: 8px` → `gap: 10px` | 2 | 4 | 1 |
| 6 | 运行状态行 | `border-width: 0px` → `border-width: 1px` | 2 | 2 | 1 |
| 7 | 运行状态行 | `border-color: rgb(15, 17, 21)` → `border-color: rgb(0, 0, 0 / 0.1)` | 2 | 2 | 1 |
| 8 | 状态带 | `font-size: 12.5px` → `font-size: 11px` | 1 | 1 | 1 |
| 9 | 状态带 | `line-height: 18.75px` → `line-height: 21px` | 1 | 1 | 1 |
| 10 | 状态带 | `color: rgb(21, 122, 70)` → `color: rgb(129, 133, 140)` | 1 | 1 | 1 |
| 11 | 状态带 | `background-color: rgb(21, 122, 70 / 0.1)` → `background-color: rgb(255, 255, 255)` | 1 | 1 | 1 |
| 12 | 运行行·端口与来源 | `line-height: 18px` → `line-height: 21px` | 1 | 2 | 1 |
| 13 | 运行行·端口与来源 | `color: rgb(91, 96, 104)` → `color: rgb(15, 17, 21)` | 1 | 2 | 1 |
| 14 | 运行行·档案名 | `font-family: sf mono,jetbrains mono,fira code,consolas,menlo,monospace` → `font-family: ui-monospace,sfmono-regular,menlo,consolas,monospace` | 1 | 2 | 1 |
| 15 | 运行行·档案名 | `font-size: 12.5px` → `font-size: 11px` | 1 | 2 | 1 |
| 16 | 运行行·档案名 | `font-weight: 500` → `font-weight: 400` | 1 | 2 | 1 |
| 17 | 运行行·档案名 | `line-height: 18.75px` → `line-height: 21px` | 1 | 2 | 1 |
| 18 | 运行行·档案名 | `color: rgb(15, 17, 21)` → `color: rgb(129, 133, 140)` | 1 | 2 | 1 |
| 19 | 运行状态行 | `font-size: 12.5px` → `font-size: 12px` | 1 | 2 | 1 |
| 20 | 运行状态行 | `line-height: 18.75px` → `line-height: 21px` | 1 | 2 | 1 |
| 21 | 运行状态行 | `align-items: center` → `align-items: baseline` | 1 | 2 | 1 |

## 尺寸派生（布局结果，不单独改） — 25 条规则 / 25 条声明 / 89 处命中

> 不进施工单，列出仅为让数字对得上。

| # | 组件 | 规则（稿 → 实现） | 声明 | 命中 | 屏 |
| --- | --- | --- | --- | --- | --- |
| 1 | 弹层动作行 | `width: 430px` → `width: 482px` | 1 | 1 | 1 |
| 2 | 弹层动作行 | `height: 24px` → `height: 28px` | 1 | 1 | 1 |
| 3 | 弹层取消按钮 | `width: 47px` → `width: 46px` | 1 | 1 | 1 |
| 4 | 弹层取消按钮 | `height: 24px` → `height: 28px` | 1 | 1 | 1 |
| 5 | 清理确认弹层 | `width: 430px` → `width: 514px` | 1 | 1 | 1 |
| 6 | 清理确认弹层 | `height: 231.25px` → `height: 165px` | 1 | 1 | 1 |
| 7 | 状态带 | `width: 516px` → `width: 536px` | 1 | 1 | 1 |
| 8 | 状态带 | `height: 18.75px` → `height: 21px` | 1 | 1 | 1 |
| 9 | 环境页根 | `width: 542px` → `width: 562px` | 1 | 3 | 3 |
| 10 | 环境页根 | `height: 572px` → `height: 664px` | 1 | 3 | 3 |
| 11 | 分段导航 | `width: 139px` → `width: 126px` | 1 | 3 | 3 |
| 12 | 分段项（待定-seg） | `width: 45px` → `width: 44px` | 1 | 6 | 3 |
| 13 | 分段项·选中 | `width: 45px` → `width: 80px` | 1 | 3 | 3 |
| 14 | 徽章 | `width: 48px` → `width: 84px` | 1 | 17 | 3 |
| 15 | 档案行·头 | `width: 512px` → `width: 532px` | 1 | 5 | 1 |
| 16 | 档案行·头 | `height: 38.75px` → `height: 44px` | 1 | 5 | 1 |
| 17 | 档案行 | `width: 512px` → `width: 532px` | 1 | 5 | 1 |
| 18 | 档案行 | `height: 38.75px` → `height: 44px` | 1 | 5 | 1 |
| 19 | 行内按钮 | `width: 47px` → `width: 40px` | 1 | 6 | 1 |
| 20 | 档案顶栏 | `width: 542px` → `width: 562px` | 1 | 1 | 1 |
| 21 | 行内按钮 | `height: 24px` → `height: 28px` | 1 | 1 | 1 |
| 22 | 占用行 | `width: 266px` → `width: 534px` | 1 | 6 | 1 |
| 23 | 占用行 | `height: 18.75px` → `height: 21px` | 1 | 6 | 1 |
| 24 | 卡片 | `width: 266px` → `width: 536px` | 1 | 3 | 1 |
| 25 | 卡片 | `height: 353px` → `height: 62.5px` | 1 | 3 | 1 |

