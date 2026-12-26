/**
 * 同步域（src/sync/**）的追加消息目录（zh 源 / en 镜像），归 t6 作用域。
 *
 * 为什么不写进 \`src/core/messages.ts\`：该文件不在本作用域的 inScope 内，且既有 372 键有冻结指纹
 * （改既有键即红灯）。本模块经 \`registerMessageCatalog\` 注册一本**追加目录**：engineMsg / makeMsg 的查找
 * 顺序是「既有目录 → en 下回退既有 zh → 注册目录 → 键名」，因此本域新键**只在既有目录未命中时生效**，
 * 不可能遮蔽 core 的既有键（含 sync.git.* / sync.webdav.* 的既有键）。
 *
 * 纪律：
 *  - zh 值 = 改动前的既有中文文案**逐字原样**（只把字面量搬进目录，拼接顺序/空格/全角标点不变）；
 *  - en 为 \`Record<keyof typeof zh, string>\` —— 缺键/多键即编译错误；
 *  - 本域消费面是注入的 \`MsgFunc\`（ctx.msg / sync-engine 的 this.msg）与 \`engineMsg\`，两者都查注册目录；
 *  - **导入本模块即完成注册**：凡引用本域键的模块都要 import 本模块（或 import 它导出的 engineMsg）。
 *  - 例外（不得改动）：\`src/sync/s3/messages.ts\` 与 \`src/sync/gist/messages.ts\` 是通道**本地**目录，
 *    它们的键经 \`composeMsg(host, local)\` 解析（t79/t90 的既有护栏断言 core 直查必然回退键名 ⇒
 *    那两本目录**不得**注册进这里，否则既有回归护栏的前提被打破）。s3/gist 的新键一律落进各自本地目录。
 */
import { engineMsg as engineMsgOf, registerMessageCatalog } from '../core/engine-locale.ts';
import type { MsgFunc } from '../core/msg-types.ts';

export const zh = {
  // ---------- 快照 / 祖先 ----------
  'sync.ancestorSnapshotIdRequired': 'loadAncestor: snapshotId 不能为空',
  'sync.snapshotSectionsNotObject': '快照 sections 必须是对象',
  'sync.snapshotJsonInvalid': '快照 JSON 形状非法（缺少 id/createdAt/manifest/sections）',
  'sync.snapshotStillEncrypted': '快照仍为加密载荷，无法转 ZIP（需先解密）',
  'sync.encryptPasswordRequired': '加密密码不能为空',
  'sync.decryptPasswordRequired': '解密密码不能为空',
  'sync.encryptedContentInvalid': '加密快照内容损坏：解密后不是有效的分区对象',
  // ---------- 散文件布局 ----------
  'sync.layoutEncryptedDirUnsupported': '加密快照不写散文件目录（本地不落盘；请直接使用密文传输）',
  'sync.layoutCredentialsNeedEncryptedLayout': '凭据载荷只能随加密快照的密文单文件布局传输（散文件目录不落任何凭据）',
  'sync.layoutSectionUnsupported': '分区 {section} 不在散文件布局支持范围（SECTION_JSON_PATHS / SECTION_FILE_PREFIXES）',
  'sync.layoutFileRelPathInvalid': '非法文件相对路径: {path}（分区 {section}）',
  'sync.layoutManifestMissing': '快照目录缺少 {file}: {dir}',
  'sync.layoutManifestNotObject': 'manifest.json 损坏：必须是对象',
  'sync.layoutManifestMissingFields': 'manifest.json 损坏：缺少 id/createdAt/manifest/sectionHashes',
  'sync.layoutManifestSectionUnsupported': 'manifest 声明了布局不支持的分区 {section}',
  'sync.layoutJsonSectionMissing': '快照缺少 JSON 分区文件 {path}（{section}）',
  'sync.layoutBlobRefsInvalid': '外置引用文件形状非法: {file}',
  'sync.layoutBlobRefsNoSink': '快照的 {section} 分区是内容寻址外置形态，但当前通道未提供 blob 仓',
  'sync.layoutFileSectionDirMissing': '快照缺少文件分区目录 {prefix}（{section}）',
  'sync.layoutFileSectionHashMismatch': '快照声明文件分区 {prefix}（{section}）有内容，但读成空分区或读回内容与声明的 sectionHashes 不符（疑似远端目录或外置引用被删）',
  'sync.layoutAttachmentHashMismatch': '{section} 分区读回时逐文件 contentHash 校验不符（{path}：声明 {hash}，实得 {actual}，{size} 字节）：外置 blob 与快照里的引用不一致，拒绝把错误字节写进同步载荷',
  'sync.layoutAttachmentHashMismatchInline': '{section} 分区的内联载荷里，文件 {path} 的字节与其路径内声明的 sha256 不符（声明 {hash}，实得 {actual}，{size} 字节）：内联快照的路径哈希就是该对象的身份，字节被改写即视为损坏，拒绝读进同步载荷',
  'sync.layoutSymlinkUnsupported': '快照文件分区 {prefix} 里含有符号链接 {path}：链接可能指向快照之外的文件，拒绝把它读进同步载荷',
  'sync.layoutSymlinkUnsupportedRoot': '快照根目录 {prefix} 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取',
  // ---------- 内容寻址 blob 仓 ----------
  'sync.blobMissing': '内容的 blob 缺失（{hash}，{path}）：远端仓不完整，拒绝降级为空分区',
  'sync.blobCorrupt': '内容的 blob 校验不符（{path}：期望 {hash}，实得 {actual}，{size} 字节）：远端仓已损坏，拒绝写回错误内容',
  'sync.blobContentHashMismatch': '分区内文件 {path} 声明 contentHash 为 {hash}，但字节实际哈希是 {actual}：contentHash 就是 blob 的键，写着错键会在读回时必然自证失败，拒绝写入',
  'sync.blobRefPathUnsafe': '外置引用里的文件相对路径不安全（{path}，blob {hash}）：快照与 blob 仓一律视为不可信输入，绝对路径、反斜杠或含 .. 的路径会把取回的字节写到快照目录之外，拒绝读取',
  'sync.webdav.blobHashInvalid': '内容哈希形状非法，拒绝写入 blob 仓: {hash}',
  // ---------- 按档案分作用域（sync-scope） ----------
  'sync.scopeDirCreateFailed': '无法创建档案同步目录 {dir}：{reason}',
  'sync.scopeAdoptFailed': '继承 {file} 失败：{reason}',
  'sync.scopeAdopted': '档案 {profile} 已从历史同步根继承：{files}',
  'sync.scopeBootFailed': '档案作用域继承失败：{reason}',  // ---------- 审查队列 ----------
  'sync.reviewQueueNotObject': 'sync-review-queue.json 损坏：必须是对象',
  'sync.reviewQueueItemsNotArray': 'sync-review-queue.json 损坏：items 必须是数组',
  'sync.reviewQueueItemNotObject': 'sync-review-queue.json 损坏：每个 item 必须是对象',
  'sync.reviewQueueItemFieldsMissing': 'sync-review-queue.json 损坏：item 必须含字符串 id/sectionId/kind/description',
  'sync.reviewQueueItemNotFound': 'resolveItem: 未找到 itemId {id}',
  // ---------- 同步历史 ----------
  'sync.historyJsonParseFailed': '{file} 损坏：JSON 解析失败',
  'sync.historyNotObject': '{file} 损坏：必须是对象',
  'sync.historySchemaVersionMismatch': '{file} 损坏：schemaVersion 必须是 {version}',
  'sync.historyEntriesNotArray': '{file} 损坏：autosyncEntries 必须是数组',
  'sync.historyEntryNotObject': '{file} 损坏：每个 entry 必须是对象',
  'sync.historyEntryFieldsMissing': '{file} 损坏：entry 必须含字符串 direction/status/createdAt',
  // ---------- GitHub 设备码登录 ----------
  'sync.githubEmptyResponse': '{context}: GitHub 返回空响应（HTTP {status}）',
  'sync.githubInvalidJson': '{context}: GitHub 返回了无法解析的响应（HTTP {status}），请稍后重试',
  'sync.githubClientIdRequired': 'client_id 必须是非空字符串',
  'sync.githubDeviceCodeRequestFailed': '请求 GitHub 设备码失败：{err}',
  'sync.githubDeviceCodeDenied': 'GitHub 拒绝了设备码请求：{detail}',
  'sync.githubDeviceCodeFieldsMissing': 'GitHub 设备码响应缺少必要字段（device_code/user_code/verification_uri）',
  'sync.githubTokenExchangeFailed': '交换 GitHub token 失败：{err}',
  'sync.githubContextDeviceCode': '请求设备码',
  'sync.githubContextTokenExchange': '交换 token',
  // ---------- 回滚 / 应用 ----------
  'sync.rollbackProofFailed': '回滚失败（未能证明已恢复）：{err}',
  'sync.rollbackManualHintParen': '（{hint}）',
  'sync.rollbackIncomplete': '回滚未完成：{item} —— {reason}{hint}',
  'sync.applyMergePlanNoImporter': 'applyMergePlan: SyncEngine 缺少 importer（需在 options 中注入）',
  'sync.applyItemsNoImporter': 'applyItems: SyncEngine 缺少 importer（需在 options 中注入）',
  'sync.preApplySnapshotFailed': '应用前快照失败：{err}',
  // ---------- 自动同步 ----------
  'sync.autosyncApplyMergeFailed': 'applyMergePlan 执行失败',
  'sync.autosyncPushFailed': 'push 失败',
  'sync.autosyncConsecutiveFailureNotified': '连续失败 {count} 次，已通知',
  // ---------- 备份产物 / 调度 ----------
  'sync.backupExportsDirUnreadable': '导出目录读不出来（{code}）：{dir}',
  'sync.backupFileNameInvalid': '非法备份文件名: {name}',
  'sync.backupTriggerManual': '手动备份',
  'sync.backupTriggerScheduled': '定时备份',
  'sync.backupHistoryDone': '{trigger}完成：{zip}',
  'sync.backupHistorySkipped': '{trigger}跳过：{reason}',
  'sync.backupHistoryFailed': '{trigger}失败',
  // ---------- 推送前只读预览（issue #91） ----------
  'sync.pushPreviewUnpackedLocalSources': '本地源插件（link:/file:）需打包才能精确比对变更，分区 {sections} 本次按「有变化」展示',
  // ---------- cloud-sync 借鉴项 ①②③：条件写 / 探针 / 首连自建目录 ----------
  'sync.probeUnsupported': '当前同步通道不支持连通性自检',
  'sync.webdav.concurrentWrite': '远端索引已被其它设备更新（HTTP 412）：本次写入已中止，请重新同步后再试',
  'sync.webdav.probeOk': '连接正常（远端 {count} 份快照）',
  'sync.webdav.probeUnreachable': 'WebDAV 目录不可访问（HTTP {status}）：{url}',
  'sync.webdav.collectionCreated': '已自动创建远端目录：{path}',
  'sync.webdav.collectionCreateFailed': '创建远端目录失败（HTTP {status}）：{path}',
  // ---------- cloud-sync 借鉴项 ⑥：设备身份 ----------
  'sync.deviceNameFallback': '未命名设备',
  // ---------- git 通道连通性探针（cloud-sync 借鉴项 ②，补齐四通道） ----------
  'sync.git.probeOk': '连接正常（远端可达、凭据可用）',
  'sync.git.probeReadOnlyHint': '只验证了「能读」：推送还需要写权限（细粒度 PAT 的 Contents: Read and write；SSH 部署密钥需勾 Allow write access）。',
  'sync.git.cloneAuthFailed': '读不到这个仓库（HTTP 401/403）：当前凭据对它没有读权限。细粒度 PAT 只勾 Administration 不够，必须勾 Contents: Read and write；classic PAT 需要 repo 域。',
  // ---------- gist 通道的附件能力边界（计划 2026-11-28 §4 D3：不裁剪，写前直接拒绝） ----------
  'sync.gistAttachmentsUnsupported': '这个 gist 通道装不下附件分区（attachments）：gist 里每份快照就是一个 JSON 文件，解析上限 512 MiB，二进制还按 base64 再放大 33%。含附件的推送在这里直接拒绝 —— 不裁剪、不写半份快照；要同步带附件的快照请改用 git / webdav / s3 通道。',
  // ---------- 附件载荷自洽（ADV-1：引用面索引按 mtime+size 采信，看不见等长改写） ----------
  'sync.attachmentsRefExpanded': '附件引用面按会话实际字节复核：补带 {count} 个被引用对象（引用索引此前按 mtime+size 采信了旧日志）',
  'sync.attachmentsRefMissing': '{count} 个被引用对象不在本机，本次未能随包带出（推送照常继续）',
  'sync.attachmentsRefUnreadable': '{count} 份会话日志读不出引用面，未做载荷自洽复核（这几条会话引用的附件可能没跟上）',
  'sync.attachmentsRefExcluded': '{count} 个被引用对象因体积/闸门原因本次未随包带出（不是不在本机；调大单分区上限或清理大对象后可重试）',
  // ---------- 导出失败 vs 远端已有（ADV-12：失败≠分区没了，上传会抹掉对端那份） ----------
  'sync.pushExportFailedDropped': '这些分区本轮读不出/导不出（{sections}），而远端当前快照或本机基线里带着它们：再上传一份不含它们的快照等于删掉对端的备份，因此本轮拒绝推送（零远端写入、基线未变）。修好权限/磁盘后重试即可。',
  // ---------- 沿用远端副本（ADV-15/ADV-16 收口，计划 2026-11-28 §11：能沿用就不整轮拒绝） ----------
  'sync.pushPreservedRemoteSections': '这些分区本轮没能推上去（{sections}）：远端最新快照里那份原样保留，本轮没有被抹掉；本机基线也没动（修好后下一轮仍会照常推它们）。',
  'sync.pushDroppedRemoteSections': '本轮载荷不含远端最新快照里的 {count} 个分区（{sections}）：上传后远端最新快照将不再包含它们（旧快照仍在历史里，需要时可以从历史拉回）。',
  'sync.pushPreserveRemedy': '这里沿不了远端副本：① 修好读权限/磁盘后重试；② 若远端最新快照是加密的（分区清单不可见、取不到明文），关闭加密后重试。',
  'sync.pushPreserveFailed': '这些分区本轮要沿用远端副本（{sections}），但取不到它的明文（远端快照读不出，或载荷是密文）：再上传一份不含它的快照等于删掉对端那份备份，因此本轮拒绝推送（零远端写入、基线未变）。① 修好读权限后重试；② 关闭加密后重试。',
  // ---------- 结构性防线（ADV-18/ADV-20 复验收口：外来 sessions 副本 / force 覆盖看不见的远端） ----------
  'sync.pushForeignSessionsLedgerSkipped': '本轮快照里的会话副本不是本机导出（隔离推送沿用了远端更新的会话）：会话台账本轮不推进（不写会话单元、不产生删除墓碑），否则下一轮会把对端独有的对话判成本机删除、上行墓碑后别的设备会真的删掉它们。快照照常上传，远端那份内容不受影响；sessions 恢复正常导出（或合并到位）后，下一轮会自动补齐台账。',
  'sync.pushForceOverEncryptedRemote': 'force 强制覆盖：远端最新快照是加密的（分区清单不可见），本轮看不到它带着哪些分区 —— 强制覆盖会把其中那些分区的内容一并从最新快照丢弃（旧快照仍在历史里，需要时可以从历史拉回）。',
  // ---------- 文件类分区凭据处理（#165：同步侧与导出侧同一套判定；只报路径与原因码，绝不带值） ----------
  'sync.fileSectionSecretRedacted': '同步载荷 {section} 里的 {path} 命中疑似凭据，已脱敏后再上行（原值不写进远端）。',
  'sync.fileSectionSecretExcluded': '同步载荷 {section} 里的 {path} 命中疑似凭据，已排除、不上行（原因码：{reason}）。',
  // ---------- Sync v2 写回：信息项（Warning）不写目标，但要看得见 ----------
  'sync.jsonWarningSkipped': '同步写入 {section} 分区时跳过一条告警项（{id}）：{description}（告警项不写目标，同批次的其余项照常写入）。',
} as const;

export const en: Record<keyof typeof zh, string> = {
  'sync.ancestorSnapshotIdRequired': 'loadAncestor: snapshotId must not be empty',
  'sync.snapshotSectionsNotObject': 'Snapshot sections must be an object',
  'sync.snapshotJsonInvalid': 'Malformed snapshot JSON (missing id/createdAt/manifest/sections)',
  'sync.snapshotStillEncrypted': 'The snapshot is still an encrypted payload and cannot be converted to ZIP (decrypt it first)',
  'sync.encryptPasswordRequired': 'The encryption password must not be empty',
  'sync.decryptPasswordRequired': 'The decryption password must not be empty',
  'sync.encryptedContentInvalid': 'The encrypted snapshot is corrupt: after decryption it is not a valid sections object',
  'sync.layoutEncryptedDirUnsupported': 'Encrypted snapshots are not written as a loose-file directory (nothing is stored locally; transfer the ciphertext instead)',
  'sync.layoutCredentialsNeedEncryptedLayout': 'Credential payloads can only travel inside the single ciphertext file of an encrypted snapshot (the loose-file layout stores no credentials)',
  'sync.layoutSectionUnsupported': 'Section {section} is outside the loose-file layout support range (SECTION_JSON_PATHS / SECTION_FILE_PREFIXES)',
  'sync.layoutFileRelPathInvalid': 'Invalid relative file path: {path} (section {section})',
  'sync.layoutManifestMissing': 'Snapshot directory is missing {file}: {dir}',
  'sync.layoutManifestNotObject': 'manifest.json is corrupt: must be an object',
  'sync.layoutManifestMissingFields': 'manifest.json is corrupt: missing id/createdAt/manifest/sectionHashes',
  'sync.layoutManifestSectionUnsupported': 'The manifest declares section {section}, which the layout does not support',
  'sync.layoutJsonSectionMissing': 'Snapshot is missing the JSON section file {path} ({section})',
  'sync.layoutBlobRefsInvalid': 'Malformed external reference file: {file}',
  'sync.layoutBlobRefsNoSink': 'Section {section} of the snapshot uses content-addressed external form, but the current channel provides no blob store',
  'sync.layoutFileSectionDirMissing': 'Snapshot is missing the file section directory {prefix} ({section})',
  'sync.layoutFileSectionHashMismatch': 'The snapshot declares content for the file section {prefix} ({section}), but it read back as an empty section or its content does not match the declared sectionHashes (the remote directory or the external reference was probably deleted)',
  'sync.layoutAttachmentHashMismatch': 'Section {section} failed its per-file contentHash check when read back ({path}: declared {hash}, got {actual}, {size} bytes): the external blob does not match the reference recorded in the snapshot, refusing to write the wrong bytes into the sync payload',
  'sync.layoutAttachmentHashMismatchInline': 'Inlined payload of section {section}: file {path} has bytes that do not match the sha256 declared in its own path (declared {hash}, got {actual}, {size} bytes): for an inlined snapshot that path hash is the object identity, so rewritten bytes mean corruption — refusing to read it into the sync payload',
  'sync.layoutSymlinkUnsupported': 'The snapshot file section {prefix} contains a symbolic link {path}: it may point at files outside the snapshot, so it is refused from being read into the sync payload',
  'sync.layoutSymlinkUnsupportedRoot': 'The snapshot root directory {prefix} is a link (symlink/junction): it may point to another snapshot, so reading is refused',
  'sync.blobMissing': 'The blob for {path} is missing ({hash}): the remote store is incomplete, refusing to degrade to an empty section',
  'sync.blobCorrupt': 'The blob for {path} failed its hash check (expected {hash}, got {actual}, {size} bytes): the remote store is corrupted, refusing to write back wrong content',
  'sync.blobContentHashMismatch': 'File {path} declares contentHash {hash}, but its bytes actually hash to {actual}: the contentHash is the blob key, so writing it as declared would fail the read-back self-check — refusing to write',
  'sync.blobRefPathUnsafe': 'Foreign blob reference carries an unsafe relative path ({path}, blob {hash}): snapshots and blob stores are untrusted input, so an absolute path, backslash or .. segment would write the fetched bytes outside the snapshot directory — refusing to read',
  'sync.webdav.blobHashInvalid': 'Malformed content hash; refusing to write to the blob store: {hash}',
  'sync.scopeDirCreateFailed': 'Cannot create the profile sync directory {dir}: {reason}',
  'sync.scopeAdoptFailed': 'Failed to adopt {file}: {reason}',
  'sync.scopeAdopted': 'Profile {profile} adopted settings from the shared sync root: {files}',
  'sync.scopeBootFailed': 'Failed to adopt the shared sync settings for this profile: {reason}',  'sync.reviewQueueNotObject': 'sync-review-queue.json is corrupt: must be an object',
  'sync.reviewQueueItemsNotArray': 'sync-review-queue.json is corrupt: items must be an array',
  'sync.reviewQueueItemNotObject': 'sync-review-queue.json is corrupt: every item must be an object',
  'sync.reviewQueueItemFieldsMissing': 'sync-review-queue.json is corrupt: an item must contain the strings id/sectionId/kind/description',
  'sync.reviewQueueItemNotFound': 'resolveItem: no item found for itemId {id}',
  'sync.historyJsonParseFailed': '{file} is corrupt: JSON parsing failed',
  'sync.historyNotObject': '{file} is corrupt: must be an object',
  'sync.historySchemaVersionMismatch': '{file} is corrupt: schemaVersion must be {version}',
  'sync.historyEntriesNotArray': '{file} is corrupt: autosyncEntries must be an array',
  'sync.historyEntryNotObject': '{file} is corrupt: every entry must be an object',
  'sync.historyEntryFieldsMissing': '{file} is corrupt: an entry must contain the strings direction/status/createdAt',
  'sync.githubEmptyResponse': '{context}: GitHub returned an empty response (HTTP {status})',
  'sync.githubInvalidJson': '{context}: GitHub returned an unparsable response (HTTP {status}), please retry later',
  'sync.githubClientIdRequired': 'client_id must be a non-empty string',
  'sync.githubDeviceCodeRequestFailed': 'Failed to request the GitHub device code: {err}',
  'sync.githubDeviceCodeDenied': 'GitHub rejected the device code request: {detail}',
  'sync.githubDeviceCodeFieldsMissing': 'The GitHub device code response is missing required fields (device_code/user_code/verification_uri)',
  'sync.githubTokenExchangeFailed': 'Failed to exchange the GitHub token: {err}',
  'sync.githubContextDeviceCode': 'device code request',
  'sync.githubContextTokenExchange': 'token exchange',
  'sync.rollbackProofFailed': 'Rollback failed (could not prove anything was restored): {err}',
  'sync.rollbackManualHintParen': ' ({hint})',
  'sync.rollbackIncomplete': 'Rollback incomplete: {item} — {reason}{hint}',
  'sync.applyMergePlanNoImporter': 'applyMergePlan: SyncEngine is missing the importer (must be injected via options)',
  'sync.applyItemsNoImporter': 'applyItems: SyncEngine is missing the importer (must be injected via options)',
  'sync.preApplySnapshotFailed': 'Pre-apply snapshot failed: {err}',
  'sync.autosyncApplyMergeFailed': 'applyMergePlan failed',
  'sync.autosyncPushFailed': 'push failed',
  'sync.autosyncConsecutiveFailureNotified': 'Failed {count} times in a row; notification sent',
  'sync.backupExportsDirUnreadable': 'Cannot read the export directory ({code}): {dir}',
  'sync.backupFileNameInvalid': 'Invalid backup file name: {name}',
  'sync.backupTriggerManual': 'Manual backup',
  'sync.backupTriggerScheduled': 'Scheduled backup',
  'sync.backupHistoryDone': '{trigger} finished: {zip}',
  'sync.backupHistorySkipped': '{trigger} skipped: {reason}',
  'sync.backupHistoryFailed': '{trigger} failed',
  'sync.pushPreviewUnpackedLocalSources': 'Local-source plugins (link:/file:) must be packed to compare changes exactly; section(s) {sections} are shown as changed',
  'sync.probeUnsupported': 'This sync channel does not support a connectivity self-check',
  'sync.webdav.concurrentWrite': 'The remote index was updated by another device (HTTP 412): this write was aborted, please sync again',
  'sync.webdav.probeOk': 'Connection OK ({count} remote snapshots)',
  'sync.webdav.probeUnreachable': 'The WebDAV directory is unreachable (HTTP {status}): {url}',
  'sync.webdav.collectionCreated': 'Created the remote directory automatically: {path}',
  'sync.webdav.collectionCreateFailed': 'Failed to create the remote directory (HTTP {status}): {path}',
  'sync.deviceNameFallback': 'Unnamed device',
  'sync.git.probeOk': 'Connection OK (remote reachable, credentials accepted)',
  'sync.git.probeReadOnlyHint': 'Only read access was verified: pushing also needs write access (Contents: Read and write for a fine-grained PAT; Allow write access for an SSH deploy key).',
  'sync.git.cloneAuthFailed': 'Cannot read this repository (HTTP 401/403): the current credential has no read access to it. A fine-grained PAT needs Contents: Read and write — Administration alone is not enough; a classic PAT needs the repo scope.',
  'sync.gistAttachmentsUnsupported': 'This gist channel cannot carry the attachments section: each gist snapshot is a single JSON document with a 512 MiB parse limit, and binary payloads are base64-encoded (another 33%). A push containing attachments is rejected here instead of being trimmed or half-written; use the git / webdav / s3 channel to sync snapshots with attachments.',
  'sync.attachmentsRefExpanded': 'Attachment references were re-checked against the actual session bytes: {count} referenced object(s) added to the payload (the reference index had trusted an unchanged mtime+size)',
  'sync.attachmentsRefMissing': '{count} referenced object(s) are not on this machine and were left out of the payload (the push continues)',
  'sync.attachmentsRefUnreadable': 'Could not read the reference set of {count} session log(s), so the payload self-check was skipped for them (attachments referenced there may be missing)',
  'sync.attachmentsRefExcluded': '{count} referenced object(s) were left out of this payload by the size gate (they ARE on this machine; raise the per-section limit or clean up big objects and retry)',
  'sync.pushExportFailedDropped': 'These sections could not be read/exported in this round ({sections}), while the latest remote snapshot or the local baseline carries them: uploading a snapshot without them would delete the other side\u2019s backup, so this push is rejected (no remote write, baseline unchanged). Encrypted snapshots hide their section list from the remote side, which is why the local baseline counts too. Fix the permissions/disk and retry.',
  'sync.pushPreservedRemoteSections': 'These sections could not be pushed in this round ({sections}): the copy in the latest remote snapshot is kept byte-identical and is not erased by this round, and the local baseline is untouched (they are still pushed normally once the problem is fixed).',
  'sync.pushDroppedRemoteSections': 'This payload no longer carries {count} section(s) that the latest remote snapshot has ({sections}): the new latest remote snapshot will not include them anymore (the old snapshots stay in the history and can still be pulled).',
  'sync.pushPreserveRemedy': 'The remote copy cannot be reused here: (1) fix the read permission/disk and retry; (2) if the latest remote snapshot is encrypted (its section list is invisible and the plaintext is unavailable), disable encryption and retry.',
  'sync.pushPreserveFailed': 'These sections were meant to reuse the remote copy in this round ({sections}), but its plaintext is unavailable (the remote snapshot cannot be read, or the payload is encrypted): uploading a snapshot without them would delete the other side\u2019s backup, so this push is rejected (no remote write, baseline unchanged). (1) fix the read permission and retry; (2) disable encryption and retry.',
  'sync.pushForeignSessionsLedgerSkipped': 'The session copy in this snapshot is not this machine\u2019s export (the conflict-isolated push reused the newer remote sessions): the session ledger is not advanced in this round (no session units recorded, no deletion tombstones), otherwise the next round would treat the other side\u2019s conversations as deleted locally and push tombstones, which really deletes them on other devices. The snapshot itself is uploaded as usual and the remote copy is unaffected; once sessions export normally again (or the merge lands), the next round fills the ledger in.',
  'sync.pushForceOverEncryptedRemote': 'force overwrite: the latest remote snapshot is encrypted (its section list is invisible), so this round cannot see which sections it carries \u2014 forcing will also drop the contents of those sections from the latest snapshot (the old snapshots stay in the history and can still be pulled).',
  'sync.fileSectionSecretRedacted': '{path} in the {section} payload matched a suspected credential and was redacted before upload (the original value is never written to the remote side).',
  'sync.fileSectionSecretExcluded': '{path} in the {section} payload matched a suspected credential and was excluded from the upload (reason code: {reason}).',
  'sync.jsonWarningSkipped': 'Skipped a warning item while writing the {section} section ({id}): {description} (warning items never write a target; the other items in the batch were written as planned).'
};

registerMessageCatalog({ id: 'sync-domain', zh, en });

/** 本域活翻译器（与 core 的 engineMsg 同一实现；导入本模块即完成目录注册）。 */
export const engineMsg: MsgFunc = engineMsgOf;

