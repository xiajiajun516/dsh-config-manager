/**
 * SyncPanel.tsx 的**分层/拆分结构守卫**（t42；v2 第 5 步由 SyncSettingsView.tsx 改名而来）。
 *
 * 为什么是源码级：本仓库 React 无组件测试框架（AGENTS.md：逻辑提炼到 src/ui/ 保证可测），
 * 「组件已退化成装配层 + 渲染段各成文件 + 纯逻辑只在 src/ui」这件事只能按**源码结构**钉住。
 * 断言只锚真实代码结构（import / 函数定义 / JSX 用法 / 逻辑片段 / 行数棘轮），不锚注释文本
 * —— 注释里出现同名字符串不会让守卫假绿；每条断言独立，单独回退会单独变红。
 *
 * 与 src/ui/sync-settings-view.test.ts 的分工：那边测**行为**（22 条），这边测**分层与拆分边界**。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { syncStatusNotices, workdirWaitActive } from './sync-api.ts'

/* ------------------------------- 结构守卫：SyncPanel.tsx 的分层边界（t42） */

/**
 * 为什么守卫放在这里而不是 src/client/sync/SyncSettingsView.test.tsx：
 * 本仓库 Node（v24）的内置 TS 支持**不加载 .tsx 扩展名**（实测 ERR_UNKNOWN_FILE_EXTENSION），
 * 且 npm test 的 glob 是 src/**\/*.test.ts —— .tsx 守卫文件既不被 glob 匹配、也无法被 node 加载。
 * 因此按可运行优先把它放在逻辑模块的测试文件里（与 src/client/common/plan-text-redaction.test.ts
 * 的源码守卫同源思路）：断言只锚**真实代码结构**（函数定义 / JSX 用法 / import / 逻辑片段），
 * 不锚注释文本，注释里出现同名字符串不会让守卫假绿。
 */
const VIEW_PATH = fileURLToPath(new URL('./SyncPanel.tsx', import.meta.url))
const LOGIC_PATH = fileURLToPath(new URL('../../ui/sync-settings-view.ts', import.meta.url))
/** 统一换行（守卫要按 `\n` 跨行匹配，避免 CRLF 让断言静默失真）。 */
const readSource = (file: string): string => fs.readFileSync(file, 'utf8').split('\r\n').join('\n')
const viewSource = [
  readSource(VIEW_PATH),
  readSource(fileURLToPath(new URL('./SyncDialogsHost.tsx', import.meta.url))),
  readSource(fileURLToPath(new URL('./use-sync-panel-controller.ts', import.meta.url))),
].join('\n')
const logicSource = readSource(LOGIC_PATH)
/**
 * 2026-12-09（`SyncPanel` 体量下沉）：装配层现在**不是单个文件**了。
 * `SyncPanel` 只装配页面级部件，通道卡与推送弹窗各自下沉成 `SyncChannelCard` / `SyncPushDialogs`。
 * 所以「装配层必须渲染某单元」「某处理器必须接上」这类断言要打在**并集**上 ——
 * 打在单文件上只会保证「它曾经在那一行」，而不是「它确实被装配」。
 */
const cardSource = readSource(fileURLToPath(new URL('./SyncChannelCard.tsx', import.meta.url)))
const dialogsSource = readSource(fileURLToPath(new URL('./SyncPushDialogs.tsx', import.meta.url)))
const assemblySource = viewSource + '\n' + cardSource + '\n' + dialogsSource

/**
 * 主组件（SyncSettingsView 函数体）的源码文本：从它的定义到文件里下一个顶层 `function `（子组件都在其后）。
 * 「某段渲染/逻辑已搬出主组件」这类断言必须只针对**主组件**，否则同文件的子组件会让断言失真。
 */

test('t42: 纯逻辑在 ui 模块，且 ui 模块保持框架无关（不反向依赖 client / React）', () => {
  assert.match(viewSource, /from '\.\.\/\.\.\/ui\/sync-settings-view\.ts'/, '组件必须从 ui/sync-settings-view.ts 引入纯逻辑')
  assert.doesNotMatch(logicSource, /from 'react'/, 'ui 逻辑模块不得 import React')
  assert.doesNotMatch(logicSource, /from '\.\.\/client\//, 'ui 逻辑模块不得反向 import client')
})

test('t42: 已下沉的逻辑不得在组件里重新实现（每条独立 → 单独回退单独变红）', () => {
  assert.doesNotMatch(viewSource, /syncSections\.includes\('sessions'\)/, 'sessions 显式放行规则必须只在 ui 里')
  assert.doesNotMatch(viewSource, /encrypt: true, encryptPassword:/, '加密载荷组装必须只在 ui 里')
  assert.doesNotMatch(viewSource, /pollDelayMs \?\?/, 'GitHub 轮询延迟兜底必须只在 ui 里')
  assert.doesNotMatch(viewSource, /Math\.max\(state\.github\.interval/, '轮询兜底计算必须只在 ui 里')
  assert.doesNotMatch(viewSource, /toLocaleString\(/, '时间格式化必须只在 ui 里')
  assert.doesNotMatch(viewSource, /if \(savingRef\.current\)/, '保存防重入判断必须只在 ui 里')
  assert.doesNotMatch(viewSource, /pendingSave\.current =/, '待发改动队列必须走 ui 状态机')
  assert.doesNotMatch(viewSource, /mode: 'advanced',\n\s*sections:/, '分区选择请求体组装必须只在 ui 里')
})

test('t42: 组件按职责物理拆分成独立文件（各自导出 + 主文件只装配）', () => {
  const units: [string, string][] = [
    ['SyncChannelEntryCard', 'SyncChannelEntryCard.tsx'],
    ['ChannelConfigDialog', 'ChannelConfigDialog.tsx'],
    // 2026-11-14 用户要求：分区 / 加密与密钥导出 / 解密密码三块收进一个弹窗（两页签），
    // 三个旧文件（SyncSectionPickerDialog / SecurityOptionsCard / DecryptPasswordCard）合并为下面两个
    ['SyncSettingsDialog', 'SyncSettingsDialog.tsx'],
    // issue #79：工作副本卡（含确认弹窗 + 宿主调用 + 回执）自成文件，主文件只装配 —— 行数棘轮因此不必上调
    ['WorkDirCard', 'WorkDirCard.tsx'],
    // issue #91：推送预览卡（五条并列提示带：只读 / 首次基线 / 加密 / 含凭据 / 引擎告警）自成文件，
    // 主文件只装配 —— 同样以「抽出去」而不是「抬上限」满足棘轮
    ['PushPreviewCard', 'PushPreviewCard.tsx'],
    // 一键同步的加载反馈：在途活动条是纯展示（无状态无调用），同样以「抽出去」守住棘轮
    ['SyncActivityBar', 'SyncActivityBar.tsx'],
    // 2026-11-14：「添加通道」入口卡 + 选通道弹窗自成文件（同步页只留已配置的通道卡）
    ['AddChannelCard', 'AddChannelCard.tsx'],
  ]
  for (const [name, file] of units) {
    // 装配层（主文件 + 两个下沉件）：必须 import 并渲染该单元
    assert.match(assemblySource, new RegExp("from '\\./" + file.replace('.', '\\.') + "'"), name + ' 必须从独立文件导入')
    assert.match(assemblySource, new RegExp('<' + name + '[\\s/>]'), name + ' 必须被装配层渲染')
    // 单元文件：必须存在、导出该组件、且不反向 import 主文件（避免环）
    const unitSource = readSource(fileURLToPath(new URL('./' + file, import.meta.url)))
    assert.match(unitSource, new RegExp('export function ' + name + '\\('), name + ' 必须在自己的文件里导出')
    assert.doesNotMatch(unitSource, /from '\.\/SyncPanel\.tsx'/, name + ' 不得反向 import 主文件')
  }
  // 2026-11-14：安全段由**弹窗**装配（不是主文件），单独断言 —— 不把上面那条规则放宽成
  // 「任一层 import 即可」，否则「弹窗不再渲染安全段」这种回退不会变红。
  const dialogSource = readSource(fileURLToPath(new URL('./SyncSettingsDialog.tsx', import.meta.url)))
  assert.match(dialogSource, /from '\.\/SyncSecuritySection\.tsx'/, 'SyncSecuritySection 必须从独立文件导入')
  assert.match(dialogSource, /<SyncSecuritySection[\s/>]/, 'SyncSecuritySection 必须被弹窗渲染')
  const securitySource = readSource(fileURLToPath(new URL('./SyncSecuritySection.tsx', import.meta.url)))
  assert.match(securitySource, /export function SyncSecuritySection\(/, 'SyncSecuritySection 必须在自己的文件里导出')
  assert.doesNotMatch(securitySource, /from '\.\/SyncPanel\.tsx'/, 'SyncSecuritySection 不得反向 import 主文件')
  // 2026-11-14 用户要求：自动同步表单也从通道卡搬进弹窗 —— 与安全段同一条口径：
  // 弹窗必须装配它，否则「搬回去」这种回退不会变红。
  assert.match(dialogSource, /from '\.\/AutosyncCard\.tsx'/, 'AutosyncCard 必须从独立文件导入')
  assert.match(dialogSource, /<AutosyncCard[\s/>]/, 'AutosyncCard 必须被弹窗渲染')
  assert.doesNotMatch(viewSource, /<AutosyncCard[\s/>]/, '自动同步不得再渲染进通道卡（用户要求移到弹窗）')
  // 已迁出的渲染不再出现在主文件（整文件级断言：搬出后必然为真，回退即变红）
  assert.doesNotMatch(viewSource, /WEBDAV_PRESETS\.map/, 'WebDAV 预设渲染必须只在 ChannelConfigDialog.tsx 里')
  assert.doesNotMatch(viewSource, /syncSectionGroups\(/, '分组勾选渲染必须只在 SyncSettingsDialog.tsx 里')
  assert.doesNotMatch(viewSource, /settings\.encryptPasswordConfirm/, '加密密码输入必须只在 SyncSecuritySection.tsx 里')
  // 行数棘轮：主文件显著低于拆分前（1792 行 → 拆分后约 1300 行），回退合并会立刻变大
  const viewLines = viewSource.split('\n').length
  // v2 第 5 步把「当前通道」参数化并抽出 ChannelCard：行数仍须保持拆分后的量级。
  // 上限随「确实不得不落在装配层」的改动上调，且每次上调都要有理由（否则棘轮会被慢慢磨平）：
  // 1450 → 1480（issue #59/#60）：commit() 必须在 runStore.patch 之后把**在途密码**写回内存
  // （否则任何无关 patch 都会清空用户正在输入的 webdav 密码），加上列表回传的读失败提示接线。
  // 展示段本身已拆到 UnreadableSnapshotsBanner.tsx，所以主文件只多了装配与状态同步的几行。
  // 1480 → 1500（用户要求：同步通道配置必须能删掉）：断开流程自身已外置到
  // ChannelClearConfirmDialog.tsx（确认弹窗 + 宿主调用 + 回执），主文件只多了
  // 「待确认通道」一个状态、一次收尾（清表单/撤在途自动保存/重拉 status）与渲染接线。
  // 1500 → 1520（用户要求：点 GitHub 登录自动复制一次性授权代码 + 断开 git 通道必须同步复位
  // 「已登录」内存态）。两条都属于「弹窗/卡片之外的跨切片状态接线」，没有可下沉的纯逻辑：
  // 复制是浏览器副作用（实现在 common/clipboard.ts），登录态复位是 SyncPanel 自己的内存状态。
  // 1520 → 1580（t12：客户端接线云端点通道 s3 / gist）。增量逐项都是**装配**，没有可下沉的逻辑：
  //   · 通道状态由 { git, webdav } 字面量改为 Record<SyncChannel, …>（枚举派生、四通道构造）；
  //   · 云端点表单 12 个字段进出 state（校验 / 组装 / 就绪判定都已下沉 ui 层，这里是 state 通道）；
  //   · 多两张通道卡；对话框改为收单个 form 快照后，调用点反而少了几行；
  //   · /sync/status → 四通道回填 + 云端点非密字段回填。
  // 1580 → 1585（t3：英文界面零中文）。增量是**装配接线**：分区选择弹窗新增 uiT 注入
  //   （分区描述 / 分组说明改为字典键后，弹窗内需要 ui 字典翻译器才能解析；判定逻辑在 ui 层）。
  //   同一轮把 11 处 toast 的「全角冒号 + 详情」拼接改为 t('common.labelSeparator')，行数不变。
  // 1585 → 1595（cloud-sync 借鉴项 ②⑥ + 远程合并裁决入口）：新增的组件各自成文件
  //   （SyncProbeRow / MergePreviewEntry + 产物库那侧的 deviceLabel），
  //   主文件只多出 import、挂载点与一处「快照标签追加设备名」的拼接 —— 没有可再下沉的纯逻辑
  //   （测试连接/设备名的判定与渲染规则在 ui 层，见 probe-view.ts / remote-device-view.ts）。
  // 1595 → 1620（方案 A：同步页按钮瘦身）。增量逐项都是**装配**，且已按「先抽出去」外移：
  //   · 一键同步分派：决策与编排分别下沉 merge-view.decideSyncEntry / sync-entry.resolveSmartSync
  //     （两者都有 node 单测），主文件只留 switchChannel + 一次 resolveSmartSync + 三个分支；
  //   · 受控展开：合并视图改由 mergeSeed（preview + signal）驱动（MergePreviewEntry 增加
  //     openSignal / hideEntryButton / initialPreview），主文件只多一个 state 与一次挂载；
  //   · 按钮瘦身本身是**净减**（主行 3 → 2 个、拉取降级到快照行、测试连接下移到卡片底部）。
  //   剩下的全是 React 状态与 JSX 位置，没有可再下沉的纯逻辑，故按仓库惯例抬上限并记录理由。
  // 1620 → **1560**（三项 UI 收口：测试连接并入动作行、移除拉取差异预览、一键同步改弹窗）。
  //   这一轮是**净减**，因此按棘轮本意把上限**压回去**（而不是继续抬）：
  //   · 测试连接：结果走 toast，页面不再有它的一整块内联横幅（组件内 presentation='action' 只出按钮）；
  //   · 拉取差异预览：按钮、runPull、pullView、报告弹窗、pullReportView import 全部删除；
  //   · 一键同步：裁决视图从页面内联改为**弹窗**装配（Modal + 一次 MergePreviewView），
  //     页面侧只多一个 mergeSeed 状态、一个 mergeApplying 状态与一个弹窗块。
  // 1560 不变（加载动画 + 合并弹窗重设计）：新增的在途活动条抽成 SyncActivityBar.tsx，
  //   裁决弹窗壳/状态/请求抽成 MergeModal.tsx（主文件只留一次挂载），主文件因此仍然回落。
  //   （MergeModal/MergePreviewView 已于 2026-11-30 整体删除：从远端合并统一走 SyncConfirmView 向导。）
  // 1560 → 1600（真·自动同步：三项策略开关）。增量逐项都是**装配**，三个控件本身在 AutosyncCard.tsx：
  //   · updateAutosyncOptions：一次 api.autosyncUpdate + 两处 patchChannelOf（就地回填 autosync/interval/realtime）；
  //   · 卡片新增 onUpdateOptions 接线与 import 两个类型（realtime / 分档 / 冲突策略都是通道级状态）。
  //   没有可再下沉的纯逻辑：判定与文案都在 ui 层（sync-settings-view.ts）与字典里，这里只是 state 通道。
  // 1600 → 1610（修复推送连点误报 / 手动合并与推送等待后台自动同步）：
  //   · runPushPreview / runPush / runSyncSmart 各加一处 busy 重入守卫（控制器状态机入口，无法下沉到 ui 层）；
  //   · 删除提前的 startedInBackground toast，净增约 7 行。
  //   三处守卫都是装配层对在途状态的短路，没有可再下沉的纯逻辑，故按仓库惯例抬上限并记录理由。
  // 1610 → 1625（同步 2.0 收尾：恢复入口只读 v2 时间线、冲突工作台 / 撤销全量页子视图装配）：
  //   · loadRestoreVersions 是打开恢复入口前的 API 编排（控制器内，调用处无法下沉到 ui 层）；
  //   · SyncPanel 增加 subview 状态与 SyncSubviews 挂载，卡片增加两个进入子视图的回调入参；
  //   · 其余是把恢复弹窗数据源从 v1 快照列表切到 v2Snapshots 的接线，没有可再下沉的纯逻辑。
  assert.ok(viewLines <= 1625, '主文件行数必须保持在拆分后的量级（实际 ' + viewLines + ' 行）')
})

test('t42: 通道卡必须是渲染函数（内联组件 = 每次渲染新类型 → 子树重挂、Select 展开态清零）', () => {
  // 真机 bug：打开同步页「选择历史快照」下拉时 onOpen 会触发一次 loadSnapshots → 父组件重渲染；
  // 若通道卡是组件体内定义的组件，React 按类型不同整棵子树重挂，Select 的 open 状态当场归零 ——
  // 下拉刚展开就被关掉，根本选不中。渲染函数返回 JSX 直接调用即可保持元素标识稳定。
  assert.doesNotMatch(viewSource, /<ChannelCard[\s/>]/, '通道卡不得渲染成 JSX 组件（内联组件会让子树在每次渲染重挂）')
  assert.doesNotMatch(viewSource, /const ChannelCard = \(/, '不得在组件体内定义 ChannelCard 组件')
  assert.match(viewSource, /const renderChannelCard = \(channel: SyncChannel\): ReactNode =>/, '通道卡必须是返回 JSX 的渲染函数')
  assert.match(viewSource, /\{renderChannelCard\('git'\)\}/, 'git 通道卡必须经渲染函数调用')
  assert.match(viewSource, /\{renderChannelCard\('webdav'\)\}/, 'webdav 通道卡必须经渲染函数调用')
})

test('SYNC-DIAG-01：工作副本明细不得把状态文案当数据行（缺哪项说哪项、出口走 nextStep）', () => {
  // 用户实测「点明细只看到同一句状态文案」的回归守卫：path / origin 两行修前都回落到 workdir.unknown。
  // 现在缺字段用各自那句「缺」，读不出的原因用该支自己的键，重探按钮由 detail.nextStep 决定。
  const src = readSource(fileURLToPath(new URL('./WorkDirCard.tsx', import.meta.url)))
  assert.doesNotMatch(src, /facts\?\.path \?\? t\('workdir\.unknown'\)/, '路径行不得再用状态文案兜数据')
  assert.doesNotMatch(src, /facts === null \|\| facts\.origin === null \? t\('workdir\.unknown'\)/, 'origin 行同理')
  assert.match(src, /t\('workdir\.diag\.pathUnavailableReason'\)/, '缺路径要有自己那句')
  assert.match(src, /t\('workdir\.diag\.originUnavailableReason'\)/, '缺 origin 要有自己那句')
  assert.match(src, /t\(detail\.reasonKey\)/, '读不出的原因文案必须由该支的键决定（pending ≠ failed）')
  assert.match(src, /detail\.nextStep\.entry === 'retryProbe'/, '重探出口必须由 nextStep 驱动')
})

test('工作副本「重建」按钮必须在请求在途时转加载态（用户报告：点了没有任何反馈）', () => {
  // 真机用户报告：点「重新克隆工作副本」后整卡没有任何变化，只有结束时才跳出 toast —— reclone 要删目录 +
  // 重新 clone（可达数十秒），期间用户无从判断是否在执行。守卫钉住三条：在途态由本卡自持、两个出口都转
  // 加载态并互相禁用、失败也必须收掉加载态；任一条回退即变红。
  const src = readSource(fileURLToPath(new URL('./WorkDirCard.tsx', import.meta.url)))
  assert.match(src, /const \[pending, setPending\] = useState<'relink' \| 'adopt' \| 'reclone' \| null>\(null\)/, '在途态必须是本卡自持的 relink/reclone 判别式状态')
  assert.match(src, /loading=\{pending === 'reclone'\}/, '重新克隆按钮必须在自身请求在途时显示加载态')
  assert.match(src, /loading=\{pending === 'relink'\}/, '重指向按钮同理')
  assert.match(src, /disabled=\{busy \|\| pending !== null\}/, '在途时必须同时禁用两个出口（防重复点击）')
  const start = src.indexOf('const reset = async')
  const body = src.slice(start, start + 900)
  assert.match(body, /finally \{[\s\S]*setPending\(null\)/, '失败也必须收掉加载态（否则按钮会永远转圈）')
})

test('t42: 断开 git 通道必须同步复位内存登录态（令牌槽位被删 = 已登出，否则登录入口恒隐藏）', () => {
  // 真机用户报告：点「断开配置」删掉的是 SYNC_CREDENTIAL_REF —— 与 GitHub 登录**同一个槽位**，
  // 但 githubSignedIn 当时不复位，登录块恒隐藏，用户以为要重启 profile 才能重新登录。
  const start = viewSource.indexOf('const onChannelCleared')
  assert.ok(start > 0, 'onChannelCleared 必须存在')
  const body = viewSource.slice(start, start + 900)
  assert.match(body, /channel === 'git' \? \{ githubSignedIn: false, github: initialGithub \}/, '断开 git 必须复位 githubSignedIn + 清 github 流程态')
})

test('t42: 发起 GitHub 登录即自动复制一次性授权代码（用户要求）', () => {
  assert.match(viewSource, /copyTextToClipboard\(info\.userCode\)/, '一次性代码必须在登录发起后自动复制（走 common/clipboard.ts）')
})

test('t42: 未新增硬编码颜色（DESIGN.md：颜色/阴影走 --dsw-* token）', () => {
  assert.doesNotMatch(viewSource, /#[0-9a-fA-F]{3,8}\b/, '不得出现硬编码颜色值')
  assert.doesNotMatch(viewSource, /rgba?\(/, '不得出现硬编码 rgb/rgba 颜色')
})

/* ------------------------------- 用户感知：登录回执 / 列表自动加载 / 自动保存回执 */

test('GitHub 登录成功必须立刻给出 toast（用户报告：成功后界面没有任何提示，只能靠猜）', () => {
  // 成功分支原本只 patch 状态 + loadStatus：登录块在 githubSignedIn===true 时整块隐藏，
  // 「成功」这件事在界面上完全消失，用户看不出到底成了没有。文案必须复用 githubPollMessage
  // 的 success 分支（同一句话不在字典与 toast 里各写一遍）。
  const start = viewSource.indexOf("if (poll.status === 'success')")
  assert.ok(start > 0, 'success 分支必须存在')
  const branch = viewSource.slice(start, start + 400)
  assert.match(branch, /toast\.ok\(message\)/, '登录成功必须弹 toast（复用 githubPollMessage 的成功文案）')
})

test('仓库列表在登录成功那一刻自动加载，不必用户先点开下拉（2026-11-08 用户反馈）', () => {
  // 判定收在 ui 纯逻辑里（可单测），组件只负责调用 —— 组件里不得再出现「地址为空就 return」这类内联规则。
  const picker = readSource(fileURLToPath(new URL('./SyncRepositoryPicker.tsx', import.meta.url)))
  assert.match(picker, /shouldAutoLoadRepos\(\{ open, signedIn, loaded, loading, failed: loadError !== null, repoUrl \}\)/, '自动加载必须经 ui/sync-repository-picker.ts 的 shouldAutoLoadRepos 判定')
  assert.doesNotMatch(picker, /if \(repoUrl\.trim\(\) === ''\) return/, '旧的「地址为空就不加载」内联规则必须撤掉（登录成功也要能拉列表）')
  assert.match(picker, /signedIn: boolean \| null/, '选择器必须接收登录态')
  const dialog = readSource(fileURLToPath(new URL('./ChannelConfigDialog.tsx', import.meta.url)))
  assert.match(dialog, /signedIn=\{showGitHubAuth \? githubSignedIn : \(statusInfo\?\.credentialConfigured === true\)\}/, '弹窗必须把登录态传给仓库选择器（GitHub 走 githubSignedIn，非 GitHub 走 credentialConfigured）')
})

test('静默自动保存必须有可见回执（四通道共用：输入防抖保存此前成功后完全静默）', () => {
  // 主文件：保存成功（唯一路径 = 自动保存）→ 计数 +1；弹窗据此闪一次「已保存」徽章。
  assert.match(viewSource, /setSaveTick\(\(n\) => n \+ 1\)/, '自动保存成功后必须递增 saveTick（不进 SyncUiState 契约）')
  assert.match(viewSource, /<ChannelConfigDialog[\s\S]*?saveTick=\{saveTick\}/, 'saveTick 必须传给配置弹窗')
  const dialog = readSource(fileURLToPath(new URL('./ChannelConfigDialog.tsx', import.meta.url)))
  assert.match(dialog, /\{savedVisible && <span className=\{css\.savedTick\}>/, '弹窗必须渲染「已保存」回执')
  assert.match(dialog, /t\('config\.savedTick'\)/, '回执文案必须走字典（i18n 禁硬编码）')
  assert.match(dialog, /SAVED_TICK_MS = 2400/, '回执是瞬时提示（2.4s 后隐藏），不得常驻')
  // 2026-11-14 用户要求：表单本就自动保存，手动「立即保存」按钮与它的 ⓘ 是重复动作 ⇒ 已删
  assert.doesNotMatch(dialog, /t\('config\.save'\)/, '弹窗不得再有手动保存按钮')
  assert.doesNotMatch(dialog, /t\('config\.saveHint'\)/, '弹窗不得再有「改动会自动保存」的 ⓘ（凭据去向已写在各密钥字段旁）')
  assert.doesNotMatch(dialog, /onSave/, '手动保存回调整条链路必须移除')
})

test('F 项：开启加密时安全段与自动同步段都必须渲染人工接管提示（不得悄悄失效）', () => {
  const security = readSource(fileURLToPath(new URL('./SyncSecuritySection.tsx', import.meta.url)))
  const autosyncCard = readSource(fileURLToPath(new URL('./AutosyncCard.tsx', import.meta.url)))
  assert.match(security, /encryptAutosyncNoticeKey\(settings\.encrypt\)/, '安全段开启加密时必须渲染自动同步停用/改手动提示')
  assert.match(autosyncCard, /encryptAutosyncNoticeKey\(settings\.encrypt\)/, '自动同步段开启加密时必须同步提示')
})

test('K 项：仅手动同步分区（sessions/workspaces）勾选时在内容页与自动同步开关处明示排除范围', () => {
  const settingsDialog = readSource(fileURLToPath(new URL('./SyncSettingsDialog.tsx', import.meta.url)))
  assert.match(settingsDialog, /isManualOnlySyncSection\(s\.id\)/, '分区行必须标注「仅手动同步」徽章')
  assert.match(settingsDialog, /t\('mode\.sectionManualOnly'\)/)
  assert.match(settingsDialog, /manualSyncOnlySectionIds\(sections\)/)
  assert.match(settingsDialog, /t\('mode\.manualOnlyAutosyncWarn'/, '内容页与设置页开启自动同步时必须渲染排除警告')
})

test('审计 F-5/F-8/F-12：picker 只对 selectable 渲染勾选态、open=false 不挂 Portal、写盘期间 busy', () => {
  const picker = readSource(fileURLToPath(new URL('./AutoApplyPickerDialog.tsx', import.meta.url)))
  assert.match(picker, /const checked = state === 'selectable' && draft\.includes\(option\.id\)/,
    '置灰行（未在「同步内容」放行）不得显示成已勾选 —— 勾了也不会生效')
  assert.match(picker, /autoApplyStaleNote/, '仍留在白名单的置灰行必须明说「已选但本次不会生效」')
  assert.match(picker, /if \(!open\) return null/, 'open=false 必须不渲染（否则父级 effect 兜底前那一帧会漏出 Portal）')
  assert.match(picker, /onPendingChange\(true\)/, '写盘期间必须把进行态上报外壳 Modal，由外壳 busy（Esc/遮罩不再关闭）')
  assert.match(picker, /<Modal\.Body/, 'picker 只产出内容：Modal.Body')
  assert.match(picker, /<Modal\.Footer/, 'picker 只产出内容：Modal.Footer')
  assert.doesNotMatch(picker, /<Modal\s/, 'picker 不得自渲染 Modal：切视图时根元素从 Modal 换成别的会整棵重挂、重播遮罩与卡片入场动画（用户反馈「闪一下」）')
  const shell = readSource(fileURLToPath(new URL('./SyncSettingsDialog.tsx', import.meta.url)))
  assert.match(shell, /busy=\{autoApplyPending\}/, '外壳 Modal 必须按 picker 上报的进行态 busy')
  assert.match(shell, /onPendingChange=\{setAutoApplyPending\}/, '外壳必须把 setAutoApplyPending 传给 picker')
  // 插件数据改为分区树内联展开后，外层视图收敛回三个（分区目录 / 会话勾选 / 自动应用分区）。
  // 判据不变：每个视图各自一个外层 Modal，不得再多也不得嵌套。
  assert.equal(shell.match(/<Modal\s/g)?.length, 3,
    '三个视图（分区目录 / 会话勾选 / 自动应用分区）各自一个外层 Modal，不得再多也不得嵌套')
  assert.match(picker, /loading=\{pending\}/, '写盘期间「完成」必须 loading + disabled')
  assert.doesNotMatch(picker, /<Dialog\.Portal/, '不得另建 Portal（宿主 overlay 会把它遮成隐形弹窗）')
})

test('审计 F-6/F-11：未落地清单只给激活通道，展开态是函数式更新的纯展示状态', () => {
  const card = readSource(fileURLToPath(new URL('./SyncChannelEntryCard.tsx', import.meta.url)))
  // 2026-12-09：通道卡的装配搬到 `SyncChannelCard`，绑定语句随之变成对象属性 —— 判据不变。
  assert.match(assemblySource, /showUnlanded=\{channel === state\.channel\}/,
    '一份设备级 unlanded 状态只能给当前激活通道渲染（不得复制到四张卡）')
  assert.match(cardSource, /unlanded=\{\{ show: showUnlanded,/, '卡片必须按传入的 show 决定是否渲染')
  assert.match(card, /unlanded\?\.show === true/, '卡片必须按传入的 show 决定是否渲染')
  assert.match(card, /setUnlandedOpen\(\(v\) => !v\)/, '展开态切换必须函数式更新（不依赖闭包里的旧值）')
  assert.match(card, /const \[unlandedOpen, setUnlandedOpen\] = useState\(false\)/, '展开态是本组件的纯展示状态')
})

test('审计 AC-4：未落地重试走宿主自动同步端点，不复用手动合并确认（applyItems 恒整体回滚）', () => {
  const card = readSource(fileURLToPath(new URL('./SyncChannelEntryCard.tsx', import.meta.url)))
  assert.match(viewSource, /const retryUnlanded = async \(channel: SyncChannel\)/, '重试必须有独立处理器')
  assert.match(viewSource, /await api\.autosyncRun\(channel\)/, '重试必须打 /sync/autosync/run（真跑一轮自动同步）')
  // 2026-12-09：装配下沉到 `SyncChannelCard`，绑定语句变成对象属性（判据不变：卡片的 onRetryUnlanded 就是那个处理器）
  assert.match(assemblySource, /onRetryUnlanded: \(\) => \{ void retryUnlanded\(channel\) \},/, '卡片重试必须接这个处理器')
  assert.match(assemblySource, /busy=\{busyAny\}/, '调用期间复用壳层既有 busy（禁发第二套请求，也不用另造「请求中」标志）')
  assert.match(viewSource, /const missing = isAutosyncUnavailable\(err\)/, '503（宿主未装配调度器）必须单独判定，不按字符串猜')
  assert.match(viewSource, /t\(missing \? 'toast\.autosyncRunUnavailable' : 'toast\.autosyncRunFailed'\)/, '失败（含 503 autosync-unavailable）必须有可见回执，且各走各的字典文案')
  assert.match(viewSource, /failureDetailSuffix\(res\.error, t\('common\.labelSeparator'\)\)/, '失败明细经纯函数：裸原因码不渲染、原文先过 redact()')
  assert.match(viewSource, /await loadStatus\(\)/, '成功后按既有路径刷新状态，让 unlanded 行与徽章同步更新')
  assert.match(card, /unlandedOpen && onRetryUnlanded !== undefined/, '重试按钮只挂在未落地展开区')
  assert.match(card, /disabled=\{busy === true\}/, '请求在飞时按钮 disabled')
  assert.doesNotMatch(card, /unlandedOpen && onRunSync !== undefined/, '重试不得再回落 runSyncSmart 的手动路径')
  assert.match(assemblySource, /onRunSyncSmart: \(\) => \{ void runSyncSmart\(channel\) \}/, '「一键同步」主按钮仍走 runSyncSmart')
  assert.match(assemblySource, /onRunSync=\{handlers\.onRunSyncSmart\}/, '入口卡的一键同步必须绑到那个处理器')
})

test('审计 AC2-2/AC2-4/AC2-5：隐藏存量必须可见、重试自带进行态、跳过原因不再静默', () => {
  const picker = readSource(fileURLToPath(new URL('./AutoApplyPickerDialog.tsx', import.meta.url)))
  const card = readSource(fileURLToPath(new URL('./SyncChannelEntryCard.tsx', import.meta.url)))
  // AC2-2：旧宿主（无 riskTier）+ 白名单 ['plugins'] 时，候选行一行都渲染不出来 —— 存量必须另有一行只读披露
  assert.match(picker, /autoApplyHiddenPicked\(catalog, selectedSyncSections, autoApplySections\)/,
    '白名单里不在候选面的分区必须经纯函数算出来（不得在组件里再写一份过滤）')
  assert.match(picker, /t\('autosync\.autoApplyHiddenPicked'/, '必须有「这些分区当前不会自动应用」的只读披露行')
  assert.match(picker, /autosync\.autoApplyNoRiskTier/, '空态要分清「旧宿主没给风险等级」与「真的没有候选」')
  assert.match(picker, /onSave\(\[\.\.\.draft\]\)/, '保存时白名单原样回存 —— 剔除 hidden 项是宿主 normalizeAutoApplySections 的职责')
  // AC2-4：重试的进行态独立于「一键同步」
  assert.match(viewSource, /busy: 'sync' \| 'push' \| 'pull' \| 'rollback' \| 'retry' \| null/,
    "壳层 busy 必须有独立的 'retry' 档")
  assert.match(viewSource, /patch\(\{ busy: 'retry' \}\)/, '重试必须占用 retry 档（不再借 sync）')
  assert.match(assemblySource, /loading=\{busy === 'sync'\}/,
    '主按钮只在真·一键同步时 loading —— 重试时它只该 disabled')
  assert.match(assemblySource, /retrying: busy === 'retry'/, 'retry 进行态必须显式传给卡片')
  assert.match(card, /loading=\{unlanded\.retrying === true\}/, '重试按钮自己转圈')
  // AC2-5：skipped 不再是零回执
  assert.match(viewSource, /if \(res\.status === 'skipped'\) toast\.info\(/, 'skipped（running / disabled / 未配置）必须有可见回执')
  assert.match(viewSource, /skipReasonKey\(res\.skipReason\) \?\? 'history\.autosyncReasonUnknown'/,
    '跳过原因一律经 skipReasonKey 取字典键（未知码才回落「未知」）')
  // FC-1：宿主真回传的 running / disabled 必须有映射，否则上面那条「未知」兜底就成了常态
  const historyLogic = readSource(fileURLToPath(new URL('./history-model.ts', import.meta.url)))
  assert.match(historyLogic, /case 'disabled': return 'history\.autosyncReasonDisabled'/,
    'disabled（自动同步未开启）必须映射 —— 这是未落地重试最常见的落点')
  assert.match(historyLogic, /case 'running': return 'history\.autosyncReasonRunning'/,
    'running（上一轮还在跑）必须映射')
  // FC-3：全选不得重置草稿（否则悄悄删掉 hidden/disabled 的存量）
  assert.match(picker, /setDraft\(\(prev\) => \[\.\.\.new Set\(\[\.\.\.selectable, \.\.\.prev\]\)\]\)/,
    '全选 = 并集，不能把看不见的存量从白名单里顺手删掉')
  // FC-2：空态判据要覆盖「给了 riskTier 却没给 autoSyncEligible」的宿主
  assert.match(picker, /o\.riskTier === undefined \|\| o\.autoSyncEligible === undefined/,
    '缺风险数据 = riskTier 或 autoSyncEligible 任一缺失（只看 riskTier 会给出错误处方）')
})

test('审计 AC-1：未落地展开区先给「本轮原因」行，空原因不渲染，且文本经 redact()', () => {
  const card = readSource(fileURLToPath(new URL('./SyncChannelEntryCard.tsx', import.meta.url)))
  const logic = readSource(fileURLToPath(new URL('./sync-view.ts', import.meta.url)))
  assert.match(card, /const unlandedReason = unlanded\?\.show === true \? unlandedReasonText\(statusInfo, channel\) : null/,
    '原因只对激活通道取，且走纯函数（不在此处拼原始字符串）')
  assert.match(card, /\{unlandedReason !== null && \(/, '空原因不渲染这一行（不得渲染成「原因：无」）')
  assert.match(card, /t\('channel\.unlandedReason', \{ reason: unlandedReason \}\)/, '原因行取字典键，参数是本轮原因')
  assert.match(logic, /return message === undefined \|\| message === '' \? null : redact\(message\)/, '渲染前必须过 redact()')
  assert.ok(
    card.indexOf("channel.unlandedReason") < card.indexOf("channel.unlandedDetail"),
    '原因行必须在分区名那一行之前',
  )
})

/* ------------------------------- SYNC-UI-01：顶部「忙 / 作用域」两行 ------------------------------- */

/**
 * 用户真机反馈（SYNC-UI-02）后的口径：
 * - 常驻的「当前同步作用域」那行**整行删除**（状态噪音）；
 * - 横幅只在**另一个档案**占用工作副本时出现（同档案另一窗口 / 上一轮没结束属于正常等待）；
 * - 写动作按钮在任何一方占着锁时进入等待态（横幅安静，但按钮必须诚实）。
 * 判定在纯函数里，本文件直接调；再用源码守卫钉住渲染面。
 */
const LOCK_SELF = { pid: 7, profile: 'desktop', op: 'sync-push', startedAtMs: 1_766_000_000_000, waitedMs: 0 }
/** 另一个档案（profile 与当前 scope 不同）占着锁。 */
const LOCK_OTHER = { ...LOCK_SELF, pid: 9, profile: 'web' }

function statusOf(over: Partial<Record<'workdirLock' | 'scope', unknown>> = {}) {
  return {
    workdirLock: null,
    scope: { profile: 'desktop', syncDir: '/home/u/.dsh/sync', source: 'config' as const },
    ...over,
  } as Parameters<typeof syncStatusNotices>[0]
}

test('SYNC-UI-02：另一个档案占锁 → busy(holding) + busyHint；同档案 / 没锁 → 一条都不出现', () => {
  const busy = syncStatusNotices(statusOf({ workdirLock: LOCK_OTHER }))
  const busyRow = busy.find((notice) => notice.id === 'busy')
  assert.ok(busyRow !== undefined, '跨档案必须警示');
  assert.equal(busyRow.key, 'sync.busy.holding');
  assert.deepEqual(busyRow.params, { profile: 'web' }, '占用者就是锁里的 profile');
  assert.equal(busyRow.severity, 'warn', '忙是 warn 级提醒，不是 error');
  const hint = busy.find((notice) => notice.id === 'busyHint');
  assert.ok(hint !== undefined, '忙行后面必须紧跟「会自己恢复」那句');
  assert.equal(hint.key, 'sync.busy.hint');

  assert.deepEqual(syncStatusNotices(statusOf({ workdirLock: LOCK_SELF })), [],
    '占用者就是当前档案 ⇒ 正常等待，不出横幅');
  assert.deepEqual(syncStatusNotices(statusOf({ workdirLock: null })), [], '没锁 ⇒ 什么都不出');
});

test('SYNC-UI-02：waitedMs>0 且跨档案 → busy(waiting) 带 seconds', () => {
  const busyRow = syncStatusNotices(statusOf({ workdirLock: { ...LOCK_OTHER, waitedMs: 4200 } }))
    .find((notice) => notice.id === 'busy');
  assert.ok(busyRow !== undefined);
  assert.equal(busyRow.key, 'sync.busy.waiting');
  assert.deepEqual(busyRow.params, { profile: 'web', seconds: '4' });
});

test('SYNC-UI-02：任一方缺失 → 不产出忙横幅（无法证明是「另一个实例」）', () => {
  // 旧宿主不返回 scope：比不出「是不是自己」
  assert.deepEqual(syncStatusNotices(statusOf({ workdirLock: LOCK_OTHER, scope: null })), []);
  // 锁信息里档案名为空
  assert.deepEqual(syncStatusNotices(statusOf({ workdirLock: { ...LOCK_OTHER, profile: '  ' } })), []);
  // status 整体没到
  assert.deepEqual(syncStatusNotices(null), []);
  assert.deepEqual(syncStatusNotices(undefined), []);
});

test('SYNC-UI-02：scope 行已删除，source 兜底提示保留（反误报用例不放松）', () => {
  // 任何输入都不再有 scope notice
  for (const over of [{}, { workdirLock: LOCK_OTHER }, { scope: null }] as const) {
    assert.equal(syncStatusNotices(statusOf(over)).some((notice) => notice.id === ('scope' as never)), false);
  }
  const fallback = syncStatusNotices(statusOf({
    scope: { profile: 'web', syncDir: '/home/u/.dsh/sync', source: 'default' as const },
  }))
  assert.deepEqual(fallback.map((notice) => notice.id), ['scopeFallback']);
  assert.equal(fallback.find((notice) => notice.id === 'scopeFallback')?.severity, 'warn');

  const explicit = syncStatusNotices(statusOf({
    scope: { profile: 'web', syncDir: '/home/u/.dsh/sync', source: 'config' as const },
  }))
  assert.deepEqual(explicit.map((notice) => notice.id), [], '宿主确实给了档案名 ⇒ 不得弹「没提供」');
});

test('SYNC-UI-02：忙错误降级仍受档案约束 —— 有当前档案才说「同步中」，没有则静默（靠按钮等待态）', () => {
  const withScope = syncStatusNotices(statusOf({ workdirLock: null }), { workdirBusy: true });
  const busyRow = withScope.find((notice) => notice.id === 'busy');
  assert.ok(busyRow !== undefined, '当前档案已知 ⇒ 给一条中性的忙提示');
  assert.equal(busyRow.key, 'sync.busy.unknown', '错误包里没有锁信息 ⇒ 只说「同步中」');
  assert.deepEqual(busyRow.params, {}, '不得凭空造占用者');
  assert.ok(withScope.some((notice) => notice.id === 'busyHint'));

  assert.deepEqual(syncStatusNotices(statusOf({ workdirLock: null, scope: null }), { workdirBusy: true }), [],
    '比不出档案就别说话（按钮等待态兜底）');
});

test('SYNC-UI-02：写动作等待态判据 —— 任何一方占锁或错误降级都为真', () => {
  assert.equal(workdirWaitActive(statusOf({ workdirLock: LOCK_SELF })), true, '同档案另一窗口也要等（点下去会失败）');
  assert.equal(workdirWaitActive(statusOf({ workdirLock: LOCK_OTHER })), true);
  assert.equal(workdirWaitActive(statusOf({ workdirLock: null })), false);
  assert.equal(workdirWaitActive(statusOf({ workdirLock: null }), { workdirBusy: true }), true, '错误降级也算忙');
  assert.equal(workdirWaitActive(null), false);
});

test('SYNC-UI-02：渲染守卫 —— 无 scope 行、按钮等待态接上、忙块仍无重试按钮', () => {
  const panel = readSource(VIEW_PATH);
  assert.doesNotMatch(panel, /data-sync-notice="scope"/, '常驻作用域行必须整行删除');
  for (const id of ['busy', 'busyHint', 'scopeFallback'] as const) {
    assert.match(panel, new RegExp(`data-sync-notice="${id}"`), '缺少锚点: ' + id);
  }
  assert.match(panel, /syncStatusNotices\(state\.statusInfo, \{ workdirBusy: state\.workdirBusy \}\)/,
    '判定必须走纯函数，并把「忙错误降级」标记传进去');
  assert.match(panel, /workdirWaitActive\(state\.statusInfo, \{ workdirBusy: state\.workdirBusy \}\)/,
    '按钮等待态也必须走纯函数');
  assert.match(panel, /workdirBusy=\{workdirWaiting\}/, '等待态必须传给通道卡');
  // 忙块内不得出现重试/错误横幅：忙不是失败（用户点了也还是忙）
  const busyBlock = panel.slice(panel.indexOf('data-sync-notice="busy"'), panel.indexOf('data-sync-notice="scopeFallback"'));
  assert.doesNotMatch(busyBlock, /onRetry|ErrorBanner|<Button/, '忙块里不得有重试按钮或错误横幅');
  assert.ok(busyBlock.includes("t('sync.busy.hint')"), '忙行必须紧跟 hint 那句');

  // 通道卡：三个写动作都进入等待态（disabled + aria-busy + 等待文案），且动作行有稳定锚点
  const card = readSource(fileURLToPath(new URL('./SyncChannelCard.tsx', import.meta.url)));
  assert.match(card, /data-workdir-busy=\{waitForWorkdir \? 'true' : undefined\}/, '动作行缺等待态锚点');
  assert.match(card, /disabled=\{busyAny \|\| waitForWorkdir\}/, '「从远端合并」必须等');
  assert.match(card, /computeEncryptInvalid\(cs\) \|\| waitForWorkdir/, '「推送到远端」必须等');
  assert.match(card, /aria-busy=\{waitForWorkdir \|\| undefined\}/, '等待态要给 aria-busy');
  assert.ok(card.includes("t('sync.busy.buttonWaiting')"), '等待态要有自己的文案键');

  // 控制器：忙错误不落 loadError，且重探次数有上限（不排无限定时器）
  assert.match(viewSource, /if \(isWorkdirBusyError\(err\)\) \{\s*patch\(\{ loading: false, loadError: null, workdirBusy: true \}\)/,
    '忙错误必须降级成状态，不得写成 loadError');
  assert.match(viewSource, /if \(attempts < 3\)/, '后台重探必须有限次');
  assert.match(viewSource, /workdirBusy: false,/, '成功响应必须清掉忙标记');
});

test('工作副本占锁自愈与 Phase 1 默认 v2 守卫：首屏不拉 v1 快照、推送/合并默认走 v2、占锁定时轻探', () => {
  const controller = readSource(fileURLToPath(new URL('./use-sync-panel-controller.ts', import.meta.url)));
  assert.doesNotMatch(
    controller,
    /const shouldLoadSnapshots = info\.configured[\s\S]*loadSnapshots\(undefined, activeCh\)/,
    '首屏 loadStatus 不再默认拉取 v1 远端快照列表（改为按需加载）',
  );
  assert.match(
    controller,
    /const waitingForWorkdirLock = \(state\.statusInfo\?\.workdirLock \?\? null\) !== null \|\| state\.workdirBusy/,
    '200 回传 workdirLock 与错误降级 workdirBusy 都必须触发锁释放轮询',
  );
  assert.match(
    controller,
    /if \(\(next\.workdirLock \?\? null\) === null\) \{[\s\S]*void refreshWorkDirFacts\(\)/,
    '锁释放后必须停轮询并补全工作副本细节',
  );
  assert.match(
    controller,
    /cancelled = true[\s\S]*if \(timer !== null\) clearTimeout\(timer\)/,
    '轮询定时器必须在卸载或锁释放时清理',
  );
  assert.match(
    controller,
    /const diffRes = await api\.previewDiff\(ch\)[\s\S]*v2PushPreviewFromDiff/,
    '非 Gist 通道的推送预览必须默认走 Sync v2 差异投影',
  );
  assert.match(
    controller,
    /if \(ch !== 'gist'\) \{[\s\S]*runV2SyncAndClassify\(api, sections, \{ direction: 'push', channel: ch \}\)/,
    '非 Gist 通道的确认推送必须默认直走 Sync v2（不再前置跑 v1 api.push）',
  );
  assert.match(
    controller,
    /const needsV1Merge = selectedId !== '' \|\| channel === 'gist'/,
    '除显式选择历史 v1 快照或 Gist 通道外，合并必须默认走 Sync v2（含加密通道）',
  );
});

test('issue #226：v2 通道不显示「导出密钥」开关、预览不谎报含凭据；仅 Gist 保留导出密钥', () => {
  const dialog = readSource(fileURLToPath(new URL('./SyncSettingsDialog.tsx', import.meta.url)));
  const security = readSource(fileURLToPath(new URL('./SyncSecuritySection.tsx', import.meta.url)));
  const controller = readSource(fileURLToPath(new URL('./use-sync-panel-controller.ts', import.meta.url)));
  assert.match(dialog, /supportsIncludeSecrets=\{syncChannelCarriesSecrets\(channel\)\}/,
    '弹窗必须按通道能力传入是否支持导出密钥');
  assert.match(security, /supportsIncludeSecrets\s*&&\s*\(/,
    '安全段必须按能力条件渲染「导出密钥」行');
  const locales = readSource(fileURLToPath(new URL('./sync-locales.ts', import.meta.url)));
  assert.doesNotMatch(security, /syncNoCredentialsHint/,
    '不支持的通道只隐藏开关，不再插入说明文案（用户要求页面保持简洁）');
  assert.doesNotMatch(locales, /syncNoCredentialsHint/,
    '迁移提示文案已移除，不保留死键');
  assert.match(controller, /v2PushPreviewFromDiff\(diffRes\.answer\.data, chCurrent\.syncSections, \{\s*encrypted: chCurrent\.encrypt,?\s*\}\)/,
    'v2 推送预览不得再把 includeSecrets 配置当徽标来源');
});
