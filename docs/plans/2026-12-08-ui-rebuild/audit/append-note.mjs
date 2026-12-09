#!/usr/bin/env node
/**
 * append-note.mjs —— 把本轮（12-09 夜间第二批）的裁决记录追加进 night-sync.md。
 * 为什么用脚本：PowerShell 管道会写坏中文（AGENTS.md 明令禁止），node 直接 appendFileSync 保 UTF-8。
 * 注意：正文里不要用反引号（会把模板字符串截断），代码名一律用引号包。
 * 幂等：已存在标记行就跳过。
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = join(import.meta.dirname, 'out/night-sync.md')
const MARK = '## 9 夜间第二批：裁决记录与「故意不做」'

const note = [
  '',
  '---',
  '',
  MARK + '（还原工兵，2026-12-09 夜间第二批）',
  '',
  '### 9.1 「故意不做」新增 1 条：复选框尺寸',
  '',
  '| 项 | 稿值 | 实现值 | 判定 |',
  '| --- | --- | --- | --- |',
  '| input[type="checkbox"] 宽高 | 14×14（sync-page 稿的简化值） | 16×16 | **不改** |',
  '',
  '依据在**稿自己的注释**里：.tmp/design/environment-page/env-ui.css:403 ——「产品真实 .section input[type=checkbox] 是 16×16，但设计台的可点性下限是 24×24」。',
  '即稿的 14 是画稿时的简化值，产品真实值 16 才是口径。这一条在 sync 侧计量为 **98 行「改」（1 屏）**，保留不消。',
  '',
  '### 9.2 两条映射 bug 的结论（不是实现差）',
  '',
  '1. .sy-sec-row → [class*="sectionOptionRow"]（130 行 / 1 屏）：**不是值错，是结构缺。**',
  '   稿 .sy-sec-row = display:flex / align-items:center / gap:10px / padding:0 12px / height:26px + 相邻行 border-top（一个行容器）；',
  '   实现 .sectionOptionRow = flex-direction:column / gap:4px / padding:0（label + 说明的竖排块）。',
  '   实测逐属性方向也对得上：design row ↔ impl column、design padding 12 ↔ impl 0、design border-top 1 ↔ impl 0。',
  '   → 实现里**没有这个行容器**，消它要新增 tsx 结构，不归样式批次。',
  '2. [class*="hint"]（54 行 / 5 屏）：**大小写敏感导致的 0 命中。**',
  '   实现类名是 addChannelHint（大写 H），而映射写 [class*="hint"] 恒不命中；同时稿侧 .sy-hint 在部分屏也 0 命中。',
  '   本轮未动映射（style-map.json 是共享文件，夜间多写者），登记为下批第一件事。',
  '',
  '### 9.3 compare_design 有「结构地板」——这几个百分数不能当样式差距读',
  '',
  'sync 的 13 屏里有相当一部分是**同一页的分区特写**（任务卡 / 工作副本卡 / 通道菜单 / 5 条告警条），而 harness 每一屏都渲染**整页**。',
  '于是「设计稿只有一张卡」对「实现整页」→ 差异率被结构吃掉，CSS 再准也压不下去。实测证据：',
  '',
  '| 屏 | 差异 | 主要差异块的形状 |',
  '| --- | --- | --- |',
  '| sync-v2-tasks | **9.5%** | 进 10% 门 |',
  '| sync-workdir | 10.8% | 稿单卡 ↔ 实现整页 |',
  '| sync-channel-menu | 13.5% | 同上 + 菜单层 |',
  '| sync-settings | 31.6% | 稿弹窗 496 宽 ↔ 实现近满宽（单块 496×664） |',
  '| sync-banners | 36.9% | 稿 5 条告警条 ↔ 实现一条都没渲染（夹具没喂 status） |',
  '| sync-main | 18.3% | 稿有「概览卡 + 推送进度条」，实现没有（结构缺） |',
  '',
  '→ 要把这几屏压进 10%，先得决定「每屏渲染整页还是只渲染该分区」（夹具作用域），或让 compare_design 按分区尺寸量。',
  '',
].join('\n')

if (!readFileSync(FILE, 'utf8').includes(MARK)) {
  appendFileSync(FILE, note, 'utf8')
  console.log('appended')
} else {
  console.log('already present, skipped')
}
