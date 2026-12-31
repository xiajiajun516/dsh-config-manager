/**
 * 关于页接线守卫（about-A2 / A3+A4 / A6）。
 *
 * 为什么需要源码守卫：三条都在 React 装配层 —— 「待重启版本只存组件 state」「命令只有文本
 * 没有复制按钮」「检查更新不显示时间与缓存来源」。纯函数模型（about-view.ts）已经正确，
 * 类型检查也只能证明字段存在；只有真实渲染才看得见，故按仓库既有做法钉源码结构。
 *
 * 反向断言：
 *  - 去掉 localStorage 持久化 → 关面板再开，又弹「立即更新」（第二次安装注定失败）；
 *  - 去掉 CopyButton → 60 字符命令与 4 条 CLI 命令只能手选；
 *  - 不显示 checkedAt/cached → 用户无法判断「已是最新」是刚查的还是 9 分钟前的缓存。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PANEL_PATH = 'src/client/about/AboutPanel.tsx'
const panel = readFileSync(PANEL_PATH, 'utf8')
const LOCALES_PATH = 'src/client/locales/about.ts'
const locales = readFileSync(LOCALES_PATH, 'utf8')

test('A2：待重启版本必须跨挂载保留（localStorage + try/catch，照本仓既有机制）', () => {
  assert.ok(
    panel.includes('dsh-cm-about.appliedVersion'),
    '必须有稳定的持久化键（与 market/disclaimer、sync-view 同一套 localStorage 前缀风格）',
  )
  assert.match(panel, /readAppliedVersion\(/, '挂载时必须读回（否则关面板即丢）')
  assert.match(panel, /writeAppliedVersion\(/, '安装成功后必须写回')
  assert.match(
    panel,
    /useState<string \| null>\(\(\) => readAppliedVersion\(/,
    '初始 state 必须由持久化值派生（不是恒 null）',
  )
  // 存储不可用（隐私模式/禁用）不得打断更新流程：读写都要 try/catch
  assert.match(panel, /storage\.getItem\(APPLIED_VERSION_KEY\)[\s\S]{0,120}\} catch \{/, '读必须包 try/catch')
  assert.match(panel, /storage\.setItem\(APPLIED_VERSION_KEY/, '写必须包 try/catch 且用同一键')
})

test('A3：安装命令必须可一键复制', () => {
  assert.match(
    panel,
    /<CopyButton\s+text=\{ABOUT_CLI\.installCommand\}/,
    '安装命令（约 60 字符）必须给 CopyButton，不能只贴 <pre>',
  )
  assert.ok(locales.includes("'about.cli.copyInstall'"), '文案必须进字典（zh 逐字 / en 补齐）')
})

test('A4：四条 CLI 命令逐条可复制（复制的是命令本身，不是整行描述）', () => {
  assert.match(panel, /<CopyButton\s+text=\{c\.command\}/, '列表内每条命令都要 CopyButton')
  assert.ok(locales.includes("'about.cli.copyCommand'"), '文案必须进字典')
})

test('A6：检查更新必须报出上次检查时间与是否来自缓存', () => {
  assert.match(panel, /checkedAt/, '必须用结果里的 checkedAt（缓存命中时是首查时间）')
  assert.match(panel, /\.cached/, '必须用结果里的 cached 说明来源')
  assert.ok(locales.includes("'about.update.checkedAt'"), '时间文案必须进字典')
  assert.ok(locales.includes("'about.update.sourceFresh'"), '「刚刚查询」文案必须进字典')
  assert.ok(locales.includes("'about.update.sourceCached'"), '「来自缓存」文案必须进字典')
})

test('Discord 交流群：关于页保留外链按钮', () => {
  assert.match(panel, /<Button\s+href=\{ABOUT_DISCORD\.inviteUrl\}>\{t\('about\.discord'\)\}<\/Button>/, '相关链接卡必须保留 Discord 外链按钮')
  assert.ok(locales.includes("'about.discord'"), '群组按钮文案必须进字典')
})

test('支持作者：关于页支持卡提供 GitHub Sponsors 按钮与内嵌微信赞赏码', () => {
  assert.match(
    panel,
    /import\s+wechatTipQr\s+from\s+'\.\/assets\/wechat-tip-qr\.png'/,
    '微信赞赏码必须作为打包资源引入（离线可用，不依赖外链）',
  )
  assert.match(panel, /ABOUT_SUPPORT\.githubSponsorsUrl/, 'GitHub Sponsors 按钮必须用 about-view 的派生常量')
  assert.match(panel, /t\('about\.support\.githubSponsors'\)/, 'GitHub Sponsors 文案必须走字典')
  assert.match(panel, /<img[^>]*src=\{wechatTipQr\}/s, '必须渲染内嵌微信赞赏码 <img>')
  assert.match(panel, /alt=\{t\('about\.support\.wechatAlt'\)\}/, '图片 alt 必须走字典（无障碍 + i18n）')
  for (const key of [
    'about.support.title',
    'about.support.hint',
    'about.support.githubSponsors',
    'about.support.wechatAlt',
    'about.support.wechatScan',
  ]) {
    assert.ok(locales.includes(`'${key}'`), `支持作者文案键必须进字典：${key}`)
  }
})
