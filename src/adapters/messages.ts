/**
 * adapters 域（src/adapters/**）的追加消息目录（zh 源 / en 镜像），归 t6 作用域。
 *
 * 为什么不在 \`src/core/messages.ts\` 追加：该文件不在本作用域的 inScope 内，且既有 372 键有冻结指纹。
 * 本模块经 \`registerMessageCatalog\` 注册**追加目录**：engineMsg / makeMsg 的查找顺序是
 * 「既有目录 → en 下回退既有 zh → 注册目录 → 键名」，所以本域新键只在既有目录未命中时生效，
 * 不可能遮蔽 core 的既有 adapter.* 键。
 *
 * 纪律：zh 值 = 改动前的既有中文文案**逐字原样**；en 为 \`Record<keyof typeof zh, string>\`（缺键即编译错）。
 * **导入本模块即完成注册**：本域消费面是注入的 ctx.msg（MsgFunc）与 engineMsg，两者都查注册目录。
 */
import { engineMsg as engineMsgOf, registerMessageCatalog } from '../core/engine-locale.ts';
import type { MsgFunc } from '../core/msg-types.ts';

export const zh = {
  // ---------- 链接 / 依赖目录报告（issue #37 / #76）----------
  'adapter.linkReason.link': '按分区策略不跟随的链接',
  'adapter.linkDirEntry': '{path}（{files}）',
  'adapter.linkSkipLine': '{reason} {count} 个: {paths}{more}',
  'adapter.listSeparator': '；',
  // ---------- pluginFiles / tarball ----------
  'adapter.pluginFilesCollectDirInvalid': 'pluginFiles collectDir 非法（须为相对 ~/.dsh 根的安全路径）: {dir}',
  'adapter.tarballRelPathInvalid': '非法 tarball 相对路径: {path}',
  'adapter.localTarballUnpackFailed': '本地插件 {name} 的 tarball 解包失败，回退原始 spec：{err}',
  // ---------- prompts 计划项明细 ----------
  'adapter.promptDiffDetail': '行 {line} current={current} imported={imported}',
  // ---------- 会话连带失败明细 ----------
  'adapter.sessionUncoupledNote': '{id}（{reason}）',
  // ---------- 工作区告警拼接 ----------
  'adapter.workspaceNotesParen': '（{notes}）',
  // ---------- localStorage 等 Host 无通道的 UI 状态说明 ----------
  'adapter.uiLocalStorageTaskBoard': '任务看板数据存于浏览器 localStorage，Host 侧无访问通道，需在目标机器重新配置',
  'adapter.uiLocalStoragePanel': '面板宽度/折叠状态存于浏览器 localStorage，Host 侧无访问通道，需在目标机器重新配置',
  'adapter.uiLocalStorageGeneric': '浏览器端 UI 状态无法经 Host API 迁移',
  // ---------- pluginData / pluginAssets（第三方插件数据迁移） ----------
  'adapter.pluginDataEnvOverridden': '{path} 的位置被环境变量 {env} 覆盖，本次已跳过（不猜它指向哪里）',
  'adapter.pluginDataPathNotAllowed': '路径不在第三方插件数据的允许范围内，已拒绝写入: {path}',
  'adapter.pluginDataSensitiveSkipped': '已剔除 {count} 个凭据文件（首个：{sample}）——第三方插件数据分区永不搬运凭据明文',
    'pluginAreaLabel.wallpaperSettings': '壁纸设置',
  'pluginAreaLabel.wallpaperUploads': '上传的壁纸与视频',
  'pluginAreaLabel.wallpaperCache': '缩略图缓存',
  'pluginAreaLabel.mnemonRuntime': '运行设置',
  'pluginAreaLabel.mnemonData': '记忆库',
  'pluginAreaLabel.mnemonDocuments': '文档库',
  'pluginAreaLabel.mnemonSkills': '技能台账',
  'pluginAreaLabel.anyBackground': '壁纸与字体',
  'pluginAreaLabel.opencode2dsh': '连接设置',
  'pluginAreaLabel.storagesSchedule': '调度表',
  'pluginAreaLabel.storagesPrompt': '提示词',
  'pluginAreaLabel.storagesProjectCards': '项目卡',
  'pluginAreaLabel.storagesProjCache': '会话工程缓存',
  'pluginAreaLabel.botWorkspace': '工作区',
  'pluginAreaLabel.botChatIndex': '会话索引',
'adapter.pluginDataAreaOverlap': '有 {count} 个文件同时落在多条声明区域内，只保留了一份（包内不允许重名条目）',
'adapter.pluginDataRequiredMissing': '声明为「必须有」的数据目录 {name} 这次一个文件都没收到（可能被移走或删除）',
    'adapter.pluginDataDeclarationDropped': '插件 {name} 的一条数据目录声明被忽略：{path}（{reason}）；同一声明的其它目录照常收集',
    'adapter.pluginDataPatternIgnored': '{name} 的声明里有一条 {field} 项不生效（{path} 里的 "{value}"）：它不是合法的相对路径，已被丢弃，这条规则等于没写',
    'adapter.pluginDataDropReason.notAnObject': '这一项不是对象',
    'adapter.pluginDataDropReason.reservedPrefix': 'path 不能以 @ 开头',
    'adapter.pluginDataDropReason.invalidPath': '路径形状不合法（绝对路径、.. 或反斜杠）',
    'adapter.pluginDataDropReason.invalidId': 'id 只能用小写字母、数字、点、下划线和短横线',
    'adapter.pluginDataDropReason.duplicateId': '同一个插件里有两条声明用了同一个 id',
'adapter.pluginDataDeclaredDrift': '插件 {name} 的数据目录声明变了：{detail}（{sample}）',
'adapter.pluginDataDriftAdded': '新增 {count}',
'adapter.pluginDataDriftRemoved': '消失 {count}',
'adapter.pluginDataDriftMoved': '改名 {count}',
  'adapter.pluginDataNoOsHome': '第三方插件的数据在系统主目录下，但当前宿主没有提供该目录的文件通道（旧版本宿主）：本次不读取也不导入 / third-party plugin data lives under the system home directory, but this host offers no file channel for it (older host): nothing is read or imported this time',
  // ---------- 数据来源种类：内置来源表 / 插件自述 / 保留区 / storages / extras 让位（A/B/C 计划 §2 D10）----------
  'adapter.pluginDataDeclaredShadowed': '插件 {name} 自述的数据目录 {path} 已被内置来源认领，按内置来源的优先级处理（不重复收录）',
  'adapter.pluginDataDeclaredAreaSkipped': '插件 {name} 自述的数据目录 {path} 落在不收录的区域（{reason}），本次跳过',
  'adapter.pluginDataReservedSkipped': '保留区 {path} 本次未收录：{reason}',
  'adapter.storagesRootOverridden': 'storages 根 {path} 被环境变量 {env} 覆盖，按覆盖后的位置读取',
  'adapter.storagesUncovered': 'storages 下有 {count} 个条目没有被任何内置来源认领（只列名字，不猜内容）：{sample}',
  'adapter.storagesUnreadable': 'storages 目录读不出（{code}）：本次按「未知」处理，不当成空目录',
  'adapter.storagesSkipped': 'storages 下有 {count} 个瞬时锁文件已按「跳过」处理（{sample}）：导入时不会被覆盖',
  'adapter.storagesListingTruncated': 'storages 顶层共 {count} 个条目，只展示前 {limit} 个名字（计数仍精确）',
  'adapter.extrasYielded': '{count} 个 home 顶层条目已被其它分区认领，extras 不再重复收录：{sample}',
  'adapter.extrasYieldedUnclaimed': '{path} 由 {section} 认领，extras 不重复收录',
  'adapter.extrasClaimedUnavailable': '{path} 已被 {section} 认领，但该分区本次没有导出：extras 不接管（认领即归属，不猜）',
  'adapter.pluginDataLinksFollowedDetail': '跟随 {count} 个链接（目标：{targets}）',
  'adapter.pluginDataListingUnavailable': '{path} 的目录清单读不出（{code}）：按「未知」处理，不当成空目录',
  'adapter.pluginDataTargetUnreadable': '目标机上的 {path} 读不出（{code}）：按「不可用」处理，不写成「不存在」',
  'adapter.pluginDataReservedUnknownPackage': '保留区记录里的包名 {name} 不在已安装插件清单里（不猜它的数据目录）',
  'adapter.pluginDataReservedTruncated': '保留区记录超过读取上限，本次只读到前 {count} 条',
  // ---------- pnpm 配置可移植净化（机器相关路径键） ----------
  'adapter.pwMachinePathStripped': '已剥离 {count} 条与本机路径绑定的 pnpm 设置（换机后会指向不存在的目录）：{keys}',
  'adapter.pwMachinePathKept': '保留本机原有的 {count} 条 pnpm 路径设置（不搬运来源机的路径）：{keys}',
  'adapter.pwLocalReadFailed': '读取本机 pnpm-workspace.yaml 失败：{reason}（未写入 —— 避免把本机自己的 pnpm 路径设置清掉）',
} as const;

export const en: Record<keyof typeof zh, string> = {
  'adapter.linkReason.link': 'links not followed by section policy',
  'adapter.linkDirEntry': '{path} ({files})',
  'adapter.linkSkipLine': '{reason} {count} item(s): {paths}{more}',
  'adapter.listSeparator': '; ',
  'adapter.pluginFilesCollectDirInvalid': 'pluginFiles collectDir is invalid (must be a safe path relative to the ~/.dsh root): {dir}',
  'adapter.tarballRelPathInvalid': 'Invalid relative tarball path: {path}',
  'adapter.localTarballUnpackFailed': 'Failed to unpack the tarball of local plugin {name}; falling back to the original spec: {err}',
  'adapter.promptDiffDetail': 'line {line} current={current} imported={imported}',
  'adapter.sessionUncoupledNote': '{id} ({reason})',
  'adapter.workspaceNotesParen': ' ({notes})',
  'adapter.uiLocalStorageTaskBoard': 'Task-board data lives in the browser localStorage and the host has no access path; reconfigure it on the target machine',
  'adapter.uiLocalStoragePanel': 'Panel width/collapsed state lives in the browser localStorage and the host has no access path; reconfigure it on the target machine',
  'adapter.uiLocalStorageGeneric': 'Browser-side UI state cannot be migrated through the host API',
  'adapter.pluginDataEnvOverridden': "the location of {path} is overridden by the {env} environment variable; skipped this time (the new location is never guessed)",
  'adapter.pluginDataPathNotAllowed': 'the path is outside the range allowed for third-party plugin data and was refused: {path}',
  'adapter.pluginDataSensitiveSkipped': 'dropped {count} credential file(s) (first: {sample}) — third-party plugin data never carries credential plaintext',
    'pluginAreaLabel.wallpaperSettings': 'Wallpaper settings',
  'pluginAreaLabel.wallpaperUploads': 'Uploaded wallpapers and videos',
  'pluginAreaLabel.wallpaperCache': 'Thumbnail cache',
  'pluginAreaLabel.mnemonRuntime': 'Runtime settings',
  'pluginAreaLabel.mnemonData': 'Memory store',
  'pluginAreaLabel.mnemonDocuments': 'Documents',
  'pluginAreaLabel.mnemonSkills': 'Skill ledger',
  'pluginAreaLabel.anyBackground': 'Wallpapers and fonts',
  'pluginAreaLabel.opencode2dsh': 'Connection settings',
  'pluginAreaLabel.storagesSchedule': 'Schedule',
  'pluginAreaLabel.storagesPrompt': 'Prompts',
  'pluginAreaLabel.storagesProjectCards': 'Project cards',
  'pluginAreaLabel.storagesProjCache': 'Session project cache',
  'pluginAreaLabel.botWorkspace': 'Workspace',
  'pluginAreaLabel.botChatIndex': 'Chat index',
'adapter.pluginDataAreaOverlap': '{count} file(s) matched more than one declared area and were kept once (a bundle must not contain duplicate entries)',
'adapter.pluginDataRequiredMissing': 'the data directory {name} declared as required yielded no files this time (it may have been moved or deleted)',
    'adapter.pluginDataDeclarationDropped': 'one data-directory declaration of plugin {name} was ignored: {path} ({reason}); the rest of its declarations are still collected',
    'adapter.pluginDataPatternIgnored': 'one {field} entry in the declaration of {name} has no effect ("{value}" in {path}): it is not a valid relative path, so it was dropped and the rule is not applied',
    'adapter.pluginDataDropReason.notAnObject': 'this entry is not an object',
    'adapter.pluginDataDropReason.reservedPrefix': 'path must not start with @',
    'adapter.pluginDataDropReason.invalidPath': 'the path is not a plain relative path (absolute, .. or backslashes)',
    'adapter.pluginDataDropReason.invalidId': 'id may only use lowercase letters, digits, dot, underscore and dash',
    'adapter.pluginDataDropReason.duplicateId': 'two declarations of the same plugin use the same id',
'adapter.pluginDataDeclaredDrift': 'the data directory declaration of plugin {name} changed: {detail} ({sample})',
'adapter.pluginDataDriftAdded': '{count} added',
'adapter.pluginDataDriftRemoved': '{count} gone',
'adapter.pluginDataDriftMoved': '{count} renamed',
  'adapter.pluginDataNoOsHome': 'third-party plugin data lives under the system home directory, but this host offers no file channel for it (older host): nothing is read or imported this time',
  'adapter.pluginDataDeclaredShadowed': 'the data directory {path} declared by plugin {name} is already claimed by a built-in source; the built-in source wins and nothing is collected twice',
  'adapter.pluginDataDeclaredAreaSkipped': 'the data directory {path} declared by plugin {name} falls in an area that is never collected ({reason}); skipped this time',
  'adapter.pluginDataReservedSkipped': 'reserved area {path} was not collected this time: {reason}',
  'adapter.storagesRootOverridden': 'the storages root {path} is overridden by the {env} environment variable; reading from the overridden location',
  'adapter.storagesUncovered': '{count} entries under storages are not claimed by any built-in source (names only, contents are never guessed): {sample}',
  'adapter.storagesUnreadable': 'the storages directory cannot be read ({code}): treated as unknown this time, never as an empty directory',
  'adapter.storagesSkipped': '{count} transient lock file(s) under storages are skipped ({sample}); imports never overwrite them',
  'adapter.storagesListingTruncated': 'storages has {count} top-level entries; only the first {limit} names are listed (counts stay exact)',
  'adapter.extrasYielded': '{count} top-level home entries are claimed by other sections; extras does not collect them again: {sample}',
  'adapter.extrasYieldedUnclaimed': '{path} is claimed by {section}; extras does not collect it again',
  'adapter.extrasClaimedUnavailable': '{path} is claimed by {section}, but that section was not exported this time: extras does not take it over (a claim is ownership; nothing is guessed)',
  'adapter.pluginDataLinksFollowedDetail': 'followed {count} link(s) (targets: {targets})',
  'adapter.pluginDataListingUnavailable': 'the directory listing of {path} cannot be read ({code}): treated as unknown, never as an empty directory',
  'adapter.pluginDataTargetUnreadable': '{path} on the target machine cannot be read ({code}): treated as unavailable, never as absent',
  'adapter.pluginDataReservedUnknownPackage': 'the package name {name} in the reserved-area record is not in the installed-plugin list (its data directory is never guessed)',
  'adapter.pluginDataReservedTruncated': 'the reserved-area record exceeds the read limit; only the first {count} entries were read this time',
  'adapter.pwMachinePathStripped': 'Stripped {count} pnpm setting(s) bound to machine-specific paths (they would point to non-existent directories on another machine): {keys}',
  'adapter.pwMachinePathKept': "Kept this machine's own {count} pnpm path setting(s) (the source machine's paths are never carried over): {keys}",
  'adapter.pwLocalReadFailed': "Failed to read the local pnpm-workspace.yaml: {reason} (nothing was written, so this machine's own pnpm path settings are not dropped)",
};

registerMessageCatalog({ id: 'adapters-domain', zh, en });

/** 本域活翻译器（与 core 的 engineMsg 同一实现；导入本模块即完成目录注册）。 */
export const engineMsg: MsgFunc = engineMsgOf;
