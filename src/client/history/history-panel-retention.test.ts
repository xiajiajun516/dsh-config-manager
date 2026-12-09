/**
 * 保留上限下拉接线守卫（history-A7）。
 *
 * 为什么是源码级守卫：缺陷不在纯函数里，而在装配层 —— 面板用一张硬编码档位表
 * `[0, 500, 1000, 5000, 10000]` 铺下拉，完全无视服务端回的 `allowedMin` / `allowedMax`。
 * 今天区间是 0..100000，所以看不出问题；宿主一旦收窄（例如 allowedMax = 2000），
 * 下拉里仍然摆着 5000 / 10000，用户选中后 POST 必然被 400 拒 —— 控件给出的选项本身不可用。
 * 纯函数单测（ui/shell/history-model.test.ts）抓不到「组件不传区间」，类型检查也抓不到。
 *
 * 反向断言（改回旧实现必须红灯）：
 *  - 面板不读 `retention.allowedMin` / `retention.allowedMax`；
 *  - 面板自己持有硬编码档位表；
 *  - 客户端类型里留着零消费字段 `defaultMaxEntries`（注释声称给「恢复默认」用，但该控件不存在）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PANEL = 'src/client/history/HistoryPanel.tsx'
const API = 'src/client/history/history-api.ts'
const panel = readFileSync(PANEL, 'utf8')
const api = readFileSync(API, 'utf8')

test('A7：档位按服务端 allowedMin / allowedMax 收窄（硬编码预设会摆出被 400 拒的档）', () => {
  assert.match(panel, /retention\??\.allowedMin/, '面板必须读取服务端 allowedMin')
  assert.match(panel, /retention\??\.allowedMax/, '面板必须读取服务端 allowedMax')
  assert.doesNotMatch(
    panel,
    /const retentionPresets = \[0, 500, 1000, 5000, 10000\]/,
    '不得再持有硬编码档位表：它与服务端区间无关，宿主收窄后仍会摆出越界档',
  )
  assert.match(panel, /retentionPresetValues\(/, '档位必须由 ui/history-model 的纯函数按区间生成（唯一实现）')
})

test('A7：defaultMaxEntries 判死（没有「恢复默认」控件，字段与误导注释一起下线）', () => {
  assert.doesNotMatch(api, /defaultMaxEntries/, '客户端类型不得再声明零消费字段')
})
