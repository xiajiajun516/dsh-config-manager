# 同步通道（分区放行与会话管理） — 经验与证据存档

> 本文件是**经验/证据**：真机事故、量化数据、复现与复核脚本；**规则本体在 `AGENTS.md`**（对应小节读取）。
> 条目结构：每个 `###` 是原 `AGENTS.md` 的一条完整条目（逐字搬迁，未改写）。域 → 规则 的对应表见 `docs/evidence/README.md`。

## 同步分区目录含显式可选项（issue #78 起是「逐分区放行」而不是布尔）

- **同步分区目录含显式可选项（issue #78 起是「逐分区放行」而不是布尔）**：`syncSectionCatalog` = portable + `OPT_IN_SYNC_SECTIONS`（**注册表派生** = `SectionMeta.syncOptIn !== 'off'`，当前 `mcp` / `workspaces` / `sessions`）。可选分区**永不默认进入同步通道**，放行只看引擎构造期的 `optInSections: readonly SectionId[]`（`pullSectionIds()` 决定远端快照里哪些分区进临时 ZIP；`pushTargets()` 决定哪些能上榜）——**绝不用布尔**：布尔会退化成「勾了 mcp 连带放行 sessions」（`sync-engine.test.ts` 有推/拉两条回归）。宿主按驱动方决定传什么：**手动** push/pull / 一键同步传「持久化选择 ∩ OPT_IN_SYNC_SECTIONS」，**自动同步**与 model-tools 只传 `'auto'` 档（`AUTO_SYNC_OPT_IN_SECTIONS`，当前 = mcp）—— sessions（`'manual'`）绝不悄悄上行/下行。`opts.sessions = { limit }` 只是 sessions 的**导出参数**（带哪几个对话），不再兼任开关。

## workspaces 为什么是「手动可选分区」而不是固定可选/自动（issue #127）

- **现象**：A 机推送时勾了「工作区」，B 机一键同步后会话写进去了，但工作区列表里一条都看不到、目标目录也没建。
- **机制**：DSH 把会话显示在工作区里靠「首帧 cwd 的 realpath == `workspace.path` 且会话 id 在该记录的 `sessionIds` 里」（`src/adapters/sessions.ts` 的可见性判据）；而这条挂接只在导入计划的 workspaces 分区**有执行项**时才发生 —— `analyzer` 对零计划项的 adapter 直接跳过 `finalizeImport`（`src/core/analyzer.ts:1099-1124`），`workspaces.finalizeImport` 又是唯一登记会话的地方（`src/adapters/workspaces.ts:246-265`）。改造前 workspaces 是 `syncOptIn='off'`（platformSpecific）→ 同步弹窗里压根没有勾选项、同步引擎三处闸门（`syncSectionCatalog` / 保存选择校验 / `pullSectionIds`+`pushTargets`）都不放行 ⇒ 「勾了会话」本身就是一句做不到的承诺（弹窗里那条 `mode.sessionsWorkspaceWarn` 文案正是为此写的，但它建议勾的东西不存在）。
- **结论**：workspaces 改 `syncOptIn='manual'`。仍然**不进自动同步**（路径与本机绑定，自动落盘会跨机瞎建目录），但手动一键同步/预览差异时必须能整分区勾选；档位口径与 mcp/sessions 一致，靠 `optInSections` 逐分区放行。
- **三条配套（缺一条就还是「会话不显示」）**：
  ① **apply 阶段伴随**：`SyncEngine.applyMergePlan` 只应用 sessions 时，把「本机现值 ∪ 远端（或本次 merged）记录」按记录级合并成一份 workspaces 载荷塞进临时 ZIP，并把 `workspaces` 计入 `appliedIds`（否则基线不记它，下一轮又当成新变化）。缺这一步 = 用户只确认「会话」那一行时，`finalizeImport` 永不触发。
  ② **合并必须取并集**：workspaces 的 `sessionIds` 两侧各自增长，通用 JSON 合并对数组一律判冲突（`src/sync/merge.ts` 文件头「数组绝不按索引合并」），且裁决任一侧都会丢掉另一侧的会话归属 → `src/sync/workspace-merge.ts` 按记录 id 做三方合并（sessionIds 并集、其它字段单侧取值/双侧冲突），并且**在 ancestor 闸门之前**调用（首轮两方同步也要能并集）。
  ③ **跨机路径**：`analyzeImport` 对绝对路径恒产出一条 `PathMapping` 计划项、`applyItem` 对可安全创建的路径调 `ensureDir` 建目录（issue #45 既有实现，本票不改）。
- **回归**：`src/sync/workspace-merge.test.ts`（并集/去重/单侧改/双侧冲突/删除语义/畸形形状）+ `sync-engine.test.ts` 的 issue #127 三例（未放行跳过可见、放行后 push 带上、拉取并集、apply 伴随落地）。

## 同步通道的「会话管理」五条语义（m-sync-management，2026-09 落地）

> 对外格式见 `docs/contracts/sync-channel-v1.md`。

- **同步通道的「会话管理」五条语义（m-sync-management，2026-09 落地；对外格式见 `docs/contracts/sync-channel-v1.md`）**：
  ① **远端保留接 GFS**：`SyncEngineOptions.retentionPolicy`（宿主注入 `readBackupSchedule().retention`）驱动 `pruneRemoteSnapshots`，与本地备份产物/本地快照共用同一份 `RetentionPolicy`。缺省 `DEFAULT_RETENTION_POLICY`（keepLast=10）走 core 的 `selectPruneCandidates` 快速路径 → 与旧硬编码 `MAX_REMOTE_SNAPSHOTS` **逐字等价**；**刚 push 的快照恒保留**（三层全关时也不删它）。此前「会话寿命 = 最近 10 次 push」由此消除。
  ② **跨机重定基贯通同步链路**：push 把 `ctx.homeDir` 写进 `snapshot.manifest.sourceHome`，`snapshotToZip` 透传进临时 ZIP → Importer 的 `rebaseMapping` 生成「源机 home → 本机 home」；`merge()` 额外**备忘**远端 sourceHome（`lastMergedRemoteSourceHome`）供 `applyMergePlan` 写入临时 ZIP 的 manifest（否则一键同步/自动同步路径永远不重定基）。`SyncPullOptions.pathMappings` 与路由 `extractPathMappings` 承载**用户映射**，排在自动规则之后。**缺 sourceHome 的旧快照不猜**（行为与改造前一致）。
  ③ **逐会话点名**：`sync-selection.json` 的 `sessionsInclude`（非空时**优先于** `sessionsLimit`；空 = 回到「最新 N 个」）。引擎用 `sessionExportOptions` 保证「显式勾选 > 数量上限」——adapter 里 `restrictUnits` 先于 `includeItems` 执行，两者叠加是**交集**（会退化成「最新 N 个里我勾中的那几个」），所以 include 非空时**不施加数量限制**。UI 复用导出侧的 `ContentPicker`（`SyncSectionPickerDialog` 内切换视图，**不嵌套第二个 Modal**），清单来自 `/export-preview`（`SyncApi.exportPreview`），勾选模型在 `ui/sync-settings-view.ts`（`initialSessionPicks`/`sessionPickerSelection`/`pickedSessionIds`）——组件里不得再实现「sessions 显式放行」判定（t42 守卫会红；判定走 `needsSessionInventory`）。
  ④ **内容寻址 blob 仓**（`src/sync/blob-store.ts`）：`sessions` 在**通道侧**外置为 `blobs/<sha256>` + 引用形态（散文件 `<section>.blobs.json` / WebDAV 载荷 `blobRefs`），**只有 transport 传了 BlobSink 才启用**（引擎/导出/导入看到的仍是普通 FilesSection）。命中已有哈希 = 零传输。**读回缺 blob 必须硬失败**（绝不降级为空分区）；**加密快照永不外置**；`sectionHashes` 一律按明文分区算（拉取侧不解仓也能比较变更）。GC：保护窗 10 分钟 + 「任一引用文件读不出来就放弃本轮」。这两条线**不做协议协商**（旧版读新版会把 sessions 当缺失分区）→ 登记为 `known-gaps.md` **G-19**。
  ⑤ **会话删除墓碑**（`src/sync/session-tombstones.ts`）：push 时「`sync-state.sessionUnits`（上次实际带走）− `adapter.listAllUnitIds(ctx)`（本机现存全量）」= 本次新删，累积成 `manifest.deletedSessions` 随每份快照传播（上限 5000；本机又出现实体则**撤销**墓碑）。**三情形一律不动既有记录**：本次没推 sessions / 适配器不支持全量枚举 / 本机枚举为空或失败（把「读不到」当「全删」会一次性标错几百条）。pull/preview/merge 按墓碑把命中的会话单元从**将要导入的载荷**里剔除（整目录，`relativePath` 前两段），**不删除本机数据**（删除是不可回滚的用户动作）→ 登记为 **G-20**。剔除必须可见（`sync.sessionsTombstoned` / `sync.sessionDeletionsRecorded`，绝不静默）。

## 同步写路径：索引条件写 + 机器专属路径不进快照（2026-10，借鉴 dsh-cloud-sync）

- **索引写入必须是条件写（If-Match / If-None-Match）**：WebDAV 的本文档描述的三条通道里，
  `index.json` / `<prefix>/index.json` / gist 索引都是**读改写**形态（先 GET 索引、合并、再 PUT）。
  改造前只有「索引读不出来就不写回」的护栏（不许把可读索引覆盖成空集合），**两台设备同时 push 时仍有一个丢失更新窗口**：
  后写者用自己读到的旧条目集合覆盖索引，先写者的快照条目从列表里消失 —— 数据文件还在，但它会被后续的
  「无引用 blob 回收」当孤儿。落点：webdav / s3 的 `readIndexDetailed` 现在回传 `etag`，写回时带
  `If-Match`（索引本不存在则 `If-None-Match: *`）；412（S3 兼容端点还可能是 409）一律归类为
  `conflict` 并**中止本次写入**，让用户重跑。服务端不给 ETag / 不实现条件写时退化为无条件写（行为与改造前一致），
  **绝不因为拿不到 ETag 把同步判成失败**。
  - **gist 通道完全不做条件写**（issue #110，2026-10 实测，推翻本条的早期假设）：早期实现以为「弱 ETag 不能用、
    强 ETag 可以用」，于是 `conditionalPatchHeaders()` 在拿到强 ETag 时注入 `If-Match`。实测（临时 secret gist，
    `gh auth token` + curl）：
    - `PATCH /gists/{id}` 带 `If-Match: "<strong etag>"` → **400**，
      `{"message":"Bad Request","errors":["Conditional request headers are not allowed in unsafe requests unless supported by the endpoint"]}`；
    - 同一 PATCH 去掉 `If-Match` → **200**；随后 `DELETE`（无条件头）→ **204**。

    ⇒ 该端点**不接受任何条件请求头**，与强弱无关；用户侧表现是首次推送就 400、配置完全写不上去。
    现在 gist 的 `upload` / `delete` 恒不带条件头，代价是**失去写前并发保护**（个人配置同步到自己的 secret gist
    这一场景可接受）；412 分支与 `sync.gist.concurrentWrite` 文案一并移除。回归测试：
    `src/sync/gist/gist-conditional-write.test.ts`（强/弱 ETag 与删除路径都断言「零条件头」）。
  - 范围说明：blob 索引（`blobs-index.json`）**刻意不做条件写** —— 它漏记一条只占空间（该 blob 永不被 GC 删），
    多记一条只是对不存在的 blob 发一次幂等 DELETE，不存在「覆盖别人的快照列表」这类不可恢复后果。

- **首连自动建远端目录（WebDAV 逐级 MKCOL）**：按 WebDAV 规范，MKCOL 的父目录不存在时返回 **409 Conflict**
  —— 这正是「用户填了一个还没建的目录 → 首次同步必失败」的根因。现在：直接 MKCOL 目标集合失败于 409 时，
  沿 baseUrl 路径**逐级 MKCOL** 再重试一次；405/301/302/303/409 都按「已存在」处理，
  只有 401/403/5xx 这类**不是「目录缺失」**的失败才抛出。返回值只记录**本次真建出来**的层级（探针据此如实回报，
  不谎报「已创建」）。

- **机器专属路径不进快照**：profile 的 `pnpm-workspace.yaml` 里可能有 `storeDir` / `globalDir` /
  `cacheDir` / `stateDir` / `configDir`（含 kebab 拼写）这类**机器专属**位置，跟着快照跑到别的机器上会指到
  不存在的地方。现在导出侧按行剥离（缩进块里的同名键不碰；CRLF 逐字保留），写回侧保留目标机自己原有的设置，
  剥离/保留都走既有告警与计划项 detail 通道（用户可见、可取消），不静默改写。
  `.npmrc` **不纳入同步面**（纳入会改 bundle/sync 载荷形态，且本插件从不写它）：来源机的 `.npmrc`
  既不进快照也不被改写。

- **验证状态**：以上三条的**单测**覆盖见 `src/sync/webdav|s3|gist` 与 `src/sync/sync-state` 的用例；
  **未对真实 WebDAV / S3 / Gist 端点做端到端验证**（本批无真实凭据）—— 条件写在服务端不支持时是退化为无条件写，
  因此「真实服务端是否回 ETag / 是否按 412 拒绝」仍属未验证项。

## S3 兼容系签名：OSS4 授权头必须照官方 SDK 逐字序列化（issue #109，2026-10）

- **用户侧表现**：阿里云 OSS（`provider: 'oss'`，签名方言 `oss4`）配置填完、点同步即失败，报
  `GET https://<bucket>.oss-cn-hangzhou.aliyuncs.com/<prefix>/index.json 失败 (HTTP 400): InvalidArgument - Authorization header value is empty.`，
  响应 XML 里回显的授权头与我们拼出的串逐字一致（含空格与空的 `AdditionalHeaders=`）。
- **根因**：`src/sync/s3/sigv4.ts` 的授权头装配曾套用 AWS 风格：
  `OSS4-HMAC-SHA256 Credential=<ak>/<scope>, AdditionalHeaders=, Signature=<sig>` —— **逗号后带空格**、**空头清单也照写**。
  阿里云官方 SDK（Go `oss/signer/v4.go`、PHP `src/Signer/SignerV4.php`，2026-10 读码确证）的格式是：
  - 逗号后**不带空格**；
  - `AdditionalHeaders` **非空时才写**（`,AdditionalHeaders=<头名;头名>`），为空时**整段省略**。
- **实证（不需要真凭据）**：对真实端点 `https://oss-cn-hangzhou.aliyuncs.com/` 发两个只差授权头格式的假 AK 请求：
  - 我们那串（空格 + 空 `AdditionalHeaders`）→ `400 InvalidArgument / Authorization header value is empty.`（EC `0002-00000209`）；
  - 官方格式（紧凑逗号、省略空 `AdditionalHeaders`）→ `403 InvalidAccessKeyId` —— **已进入鉴权**，说明格式被接受。
  ⇒ 400 与「签名算错」无关，纯粹是授权头**解析**失败（错误码文档把该 EC 归到 Authorization 格式错误）。
- **修法**：`signRequest()` 按方言分两套序列化 —— AWS 保持 `, SignedHeaders=…, Signature=…`（带空格），
  OSS4 走紧凑格式且空清单省略。**规范化请求不变**（与 SDK 逐行对齐：OSS4 的 CanonicalHeaders 只含
  `content-type`/`content-md5`/`x-oss-*`；规范化请求在头块之后多一行 AdditionalHeaders、载荷取 `UNSIGNED-PAYLOAD`；
  派生密钥 `aliyun_v4`→date→region→oss→`aliyun_v4_request`）。
- **回归测试**：`src/sync/s3/sigv4.test.ts`（OSS4 授权头正则 + 断言不含 `', '`、不含空的 `AdditionalHeaders=`）、
  `src/sync/s3/s3-transport.test.ts`（通道层同一断言）。
- **未做**：本机无阿里云 AK/SK，端到端仍待报告者复测。

## OSS4 规范请求：规范 URI 恒含 bucket、空值查询参数写裸键（issue #109 第二轮，2026-10）

- **现象**：v0.1.80 只改了授权头格式后，报告者在 v0.1.81 复测仍是失败，但错误从 `InvalidArgument / Authorization header value is empty.` 变成
  `SignatureDoesNotMatch`（`The request signature we calculated does not match the signature you provided.`），**且只在未勾选 path-style 时复现**。
- **根因一（决定性）**：阿里云 OSS4 的规范 URI 是 `/<bucket>/<object>`，**与 URL 寻址风格无关**（官方 Go SDK `conn.go` 的 `getResourceV4()` 恒拼 `"/"+bucket`）。
  虚拟主机风格（`https://<bucket>.oss-cn-hangzhou.aliyuncs.com/<prefix>/index.json`）下 `url.pathname` 只有 `/<prefix>/index.json`，
  缺 bucket ⇒ 规范请求哈希不同 ⇒ 签名不匹配。勾 path-style 时 path 里恰好带 bucket，所以能对上 —— 这就是「只有一种配置能连」的原因。
- **根因二（次要）**：空值查询参数官方只写**裸键**（`acl`，见 `getSubResource()`），我们写成 `acl=`；键值先 `QueryEscape` 再按键排序。
- **实证**：把官方 Go 测试的**金标向量**搬成单测（`oss/conn_test.go` 的 `TestAuthV4Header` / `TestAuthV4HeaderWithAdditionalHeaders`，AK=ak/SK=sk/region=cn-hangzhou），
  两条期望签名 `e21d18da…4afe` / `4a4183c1…212f` **逐字符相同**；向量里还覆盖 `+`/`|` 前缀参数、空值参数与 `AdditionalHeaders=abc;zabc` 形态。
- **修法**：`sigv4.ts` 的 `SigV4Dialect` 增 `emptyQueryValue: 'equals' | 'bare'`，`SigV4RequestInput` 增可选 `canonicalPath`；
  `s3-providers.ts` 新增 `canonicalObjectPath(target, key)`（= endpoint 基路径 + `/<bucket>` + 转义后的 key，两种寻址风格同源），
  `s3-transport.ts` 只在 `dialect.id === 'oss4'` 时传入。AWS 系不传（其规范 URI 就是请求路径）。
- **判据（别退回）**：**OSSSigV4 的规范 URI 带 bucket 这件事与寻址风格无关**，别用 `url.pathname` 直接当规范路径；空值参数写法随方言走，不能一套通吃。
- **自证方式（不必等报告者复测）**：签名正确性有两道独立证据 ——
  ① **金标向量**（上述两条官方 Go 测试的期望签名逐字相同）证明「我们的算法 = 官方算法」；
  ② **服务端视角验签**（`src/sync/s3/oss4-verify.ts`，照官方 `conn.go`/`auth.go` **独立重写**的服务端：只吃收到的 method/url/头/body，
  自己判寻址风格、自己重建规范请求、验不过就按 OSS 真实错误回 403 + 回显 StringToSign/CanonicalRequest）证明「发出去的每个请求都能被重建出来并验过」。
  `src/sync/s3/s3-transport.oss4-server.test.ts` 把 `S3Transport` 的真实出站请求（**不勾 path-style**，即现场失败的那条）逐个喂给它，
  覆盖探桶 → PUT 索引/快照（含条件写头）→ 列表 → 下载逐值比对 → 删除 → 再列表，共 14 个请求零验签失败。
  ③ **真桶联调脚本** `scripts/oss-live-check.mjs`（`npm run oss:check`）：默认**本地模式**用同一验签器起 `node:http` 服务端、走真实网络栈与真实出站实现
  （能抓到注入 mock 看不到的头大小写/Host/追加头差异），不需密钥、不碰任何桶；`--live` 才连真桶（读操作默认、写操作要 `--write`），
  密钥只从 `OSS_ACCESS_KEY_ID`/`OSS_ACCESS_KEY_SECRET` 环境变量读，不落盘不打印。真桶那次才是阿里云服务端盖章，其余两者保证「算法与报文形状」。
- **教训**：客户端单测只能覆盖「我算得对」，覆盖不到「服务端会怎么理解我发的东西」。凡是签名/协议类问题，**把服务端校验独立实现一遍**（不共用客户端中间量）
  才是能自证的最小闭环；能起本地服务就走真实网络栈，不要只喂内存对象。

## 加密快照也落密文祖先副本（issue #107，2026-10）

- **用户侧表现**：开启「加密快照」后每轮合并都退化成两方比较，界面 `previewMerge().hasAncestor === false`，
  合法改动被判冲突、被迫反复人工裁决（每轮都要点一遍）。
- **根因**：push 成功后 `recordBaseline` 曾以 `writeAncestor: !encrypted` 跳过祖先副本写盘，`state.ancestorId`
  因此被清空；而祖先目录 `src/sync/ancestor.ts` 只认明文布局（`writeSnapshotToDir`/`readSnapshotFromDir` 散文件），
  根本没有存密文副本的形态。
- **修法（方案 A：加密祖先副本）**：
  - `writeEncryptedAncestor()` 写的目录里只有 `manifest.json`（`manifest.encrypted === true`、`sectionHashes` 空）
    与单文件 `sections.encrypted.json`（密文载荷）；`readAncestorSnapshot()` 按 `manifest.encrypted` 分流，
    密文先过 `isEncryptedSections` 校验；`loadAncestor`/`tryLoadAncestor` 共用这一入口。
  - push 成功后 `recordBaseline(..., { ancestorPassword: opts.password })`；`recordBaseline` 的 `sections` 参数
    收窄为**明文**（基线 hash 恒按明文算），只在写盘时加密。
  - merge：祖先为密文时用**本次请求的密码**解密；密码缺失/不匹配/载荷损坏一律回落 `undefined`
    （沿用 P0-7「祖先读不出就两方合并」契约，**绝不抛错打断合并**）。
  - `applyMergePlan` / `applyMergeResolutions` 透传 `ancestorPassword`（仅当本次远端快照加密且拿到了密码）。
- **第二条落地路径同样只落密文（issue #107 补漏，2026-10-22 独立复核发现）**：`applyItems`（pull / 一键同步落地）
  原先把 `recordBaseline` 的 `writeAncestor` 留在缺省值 ⇒ 加密快照走这条路时祖先副本仍是**明文散文件**。
  现在 `preview()` 先把「远端快照本身是否加密」记成 `SyncPreviewResult.encrypted`，同步会话只存这个**布尔**
  （绝不存密码）；`/sync/apply-items` 按「请求体 > 已存凭据」取密码（客户端此时手里没有密码：一键同步前已落库、
  请求后立刻清空内存），有密码传 `ancestorPassword`（写密文副本），没密码传 `suppressAncestor: true`
  （`writeAncestor: false`，`ancestorId` 置 ''），**宁可不留基线也绝不落明文**。
- **回归测试（补漏那条）**：`src/sync/sync-engine.test.ts`「issue #107 补漏: applyItems 带 ancestorPassword → 祖先副本落密文；
  suppressAncestor → 不落副本」，以及源码守卫「issue #107 源码守卫：/sync/apply-items 的祖先副本按会话加密标记决定
  「密文 / 不落」」（防止路由接线被改回去）。
- **不做**：`src/sync/layout.ts` 里「加密快照不写散文件目录」的结构性拒绝保持不变（git 通道依赖它）；
  自动同步路径本就不涉及加密快照，不需要额外密码来源。
- **回归测试**：`src/sync/sync-engine.test.ts`「P0-7 + issue #107: 加密快照 push 落密文祖先副本 →
  无密码时降级两方合并、带密码恢复三方合并」（断言祖先目录只有两个文件、载荷不含明文、带密码时判 `useRemote`）。
- **未验证**：没有真实远端两机端到端跑过（本机单测覆盖 push → `previewMerge()` 全链）。

## 自动同步「真·自动」：两条即时通道 + 策略默认值（2026-10）

**规则（硬）**：

1. **监听范围只能覆盖「可同步分区的落盘路径」，绝不含自写路径**：`sync-state.json` / `sync-history.json` /
   `sync-autosync.json` / `backup-schedule.json` 与 `sessions/` 一律不监听 —— 前者会让每轮同步写回自己的状态、
   立刻再触发下一轮（自激）；后者是 GB 级日志且会话恒为 `manual` 档，监听它既无意义又会拖垮宿主。
   监听清单唯一来源 = `src/sync/watch-scope.ts` 的 `buildWatchTargets()`（由 `SECTION_JSON_PATHS` /
   `SECTION_FILE_PREFIXES` 与注册表分区口径派生），不要在调度器里另写一份路径数组。
2. **同步自家写入期间必须挂起监听**：`runOnce` 内部 `watcher.suspend()`、`finally` 里 `resume()`；
   文件目标是「原子写 temp+rename」，句柄不失但会产生事件 ⇒ 不挂起就会自激。
   `resume()` 后另有 2 s 静默窗口（`DEFAULT_WATCH_QUIET_MS`），覆盖宿主侧异步收尾写入。
   **静默窗口只「推迟」不「丢弃」**：窗口内到达的事件照样进 `pending` 并排一枚「窗口剩余 + 去抖」的补跑定时器；
   `flush()` 另有兜底（定时器提前到期 / `clearTimer` 未生效 → 继续推迟，不在窗口内回调）。
   真机实测过反例：旧实现直接 `return` 丢弃，用户刚保存的配置要等一整轮兜底 `interval` 才上行。
   自家回声不靠「丢弃」挡，而由引擎的分区 hash 比对判成「无变化」（多跑一轮零传输）。
3. **触发不丢**：正在跑 → 记 `pendingTrigger`，本轮收尾后立刻补跑；距上轮开始不足 `minTriggerGapMs`（缺省 3 s）
   → 每通道**至多一枚**延迟定时器（连续保存合并成一轮），绝不丢弃。
4. **定时器降级为兜底**：`interval` 仍是兜底节奏（5m…24h），远端探测另有 `remoteCheckMs`（缺省 60 s，
   夹取 15 s–1 h，只在 `realtime` 开启时排期）；两条即时通道都关掉时行为与改造前一致。
5. **风险分级与冲突策略是「按通道」配置**：`autoApplyTier` 缺省 `medium`（`plugins`/`mcp` 也自动落盘，
   `high` 恒不自动）；`conflictPolicy` 缺省 `local`（保留本机并 `push({force:true})`）。
   `'remote'` 档**刻意不存在** —— 它等价于让远端整体覆盖本机，会绕过风险分级。

**证据 / 实测**：

- `src/sync/watch-scope.test.ts`（6 项）：14 个目标逐条存在、`profiles/<p>` 的 `patches/` 递归、`file` 目标只监听父目录非递归；
  负例断言**绝不**监听 `''` / `sessions` / `profiles` 根 / 四个 `sync-*.json`。
- `src/sync/sync-watcher.test.ts`（8 项）：去抖只排一枚定时器、`*.tmp-*` 与 `node_modules`/`.git` 噪声被过滤、
  `suspend` 丢弃在途并屏蔽事件、`resume` 后 2 s 内不回调但**必须排补跑定时器**（窗口结束即补跑，绝不丢用户改动）、
  `stop` 后旧句柄回声不排期、挂载失败只降级（`attachmentCount = n-1`）不抛错。
- `src/sync/autosync-scheduler.test.ts` 四个 realtime 用例：本地改动即触发一轮（期间 `suspend`/`resume` 各 +1）；
  gap 内二次改动只保留一枚定时器、到点后**合并成一轮**；`realtime:false` 不挂监听且只排 interval；
  `remoteCheckMs` 到点触发后立刻重排。
- **真机 `fs.watch` 实测**（临时 home，7/14 目标挂载、其余路径不存在按设计降级）：改 `settings.yaml` → flush `['settings.yaml']`；
  改 `skills/demo/SKILL.md` → flush `['skills/demo','skills/demo/SKILL.md']`；`node_modules` 与 `*.tmp-*` 零触发；
  `suspend` 期间零触发；**静默窗口内的写入不丢**（窗口内无回调，窗口结束立即补跑一次）。
- **未做真机端到端验证**：未在真实 git/webdav 远端上跑「保存 → 立即推送」的完整链路（本轮无远端凭据）；
  「监听 → 触发一轮」之外的下行/上行结论仍来自单测与夹具（假 transport / 假 watchFactory）。

## 并发驱动同一个同步工作副本 → `git pull` 自己 fatal → durable SAFE MODE

**规则判据（已回写 `AGENTS.md`）**：同一个 `sync/work` 上的 git 操作必须串行；拉取只能用
「显式 refspec `fetch` + `merge --ff-only origin/<branch>`」，**禁止回到 `git pull --ff-only`**。

**真机形态（2026-10-23，issue #112 现场）**：环境 → 维护与诊断 一直停在「已进入安全模式」，
incident 行 = `autosync-push / 需要人工处理`，而 `transactions/active/*.json` 的 `error` 是**空串**
（面板因此只显示「需要人工处理」，没有任何原因）；`sync/sync-autosync.json` 的
`lastRunMessage` = `git pull 失败: fatal: Cannot fast-forward to multiple branches.`。
同一 `~/.dsh/dsh-config-manager/running/` 下同时有 desktop(24252) 与 web(2320) 两个实例，
`sync/work/.git/FETCH_HEAD` 里有**两行 SHA 完全相同**的 for-merge 记录（手工 `git pull --ff-only` 成功、
只剩一行）。

**根因（已复现，非推断）**：拉取走的是 `git pull --ff-only` = 「fetch 写 `FETCH_HEAD` + 读 `FETCH_HEAD` 合并」两步。
并发时 `FETCH_HEAD` 被写成多行 for-merge；`git pull` 的 ff-only 前置检查看到多个 for-merge head，
直接 `die("Cannot fast-forward to multiple branches.")`（exit 128）。
复现实验（`.tmp/ffrepro`，本地 bare 远端 + 5 个进程同时 `git pull --ff-only`）：
5/5 全部 exit 128 且同一条 fatal，`FETCH_HEAD` 留下 5 行相同 SHA；顺序 pull（1/2/3 次）恒为 1 行
⇒ 是并发写坏，不是累积。同一实验里 `git fetch -q origin +refs/heads/main:refs/remotes/origin/main`，`git merge --ff-only -q origin/main` 在 5 并发下 **5/5 成功**、无 fatal（不读 `FETCH_HEAD` 就绕开污染面）。

**是谁在并发**（代码事实）：

- 自动同步整轮持 `withMutationLock`，但 `POST /sync/snapshots-list`（以及 `/sync/pull`、
  `/sync/download`、`/sync/sync`、`/sync/merge-preview`）**不带任何锁**，各自 `makeSyncEngine()`
  后直接 `transport.list()`/`download()` → `pullFromRemote()`；GUI 打开或刷新同步页就会触发。
- 多开 DSH 实例共用同一 `sync/work`：跨进程的 `GLOBAL` 锁只覆盖自动同步，覆盖不到上面的只读路由。
- 并发 `add/commit` 还会撞 `index.lock` —— 同一类「莫名其妙的失败」，同样会落进 SAFE MODE。

**为什么一次 git 报错会被放大成「锁死全部配置写入」**：`engine.push()` 在 Phase C 里被
`runExternalIntent({operationType:'autosync-push'})` 包住；`src/core/phase3-host.ts` 的 catch 分支
**无条件** `writeSafeMode(true)` 并把 journal 推到 `NEEDS_ATTENTION`；
`resolveSafeModeMarker` 对 active 里任何非终态/NEEDS_ATTENTION **fail-closed** ⇒ durable SAFE MODE，
用户所有会改配置的操作被阻断，只能人工处理。

**修复（本次）**：

1. `src/utils/workdir-lock.ts`（原在 `src/sync/git/`，market 也要用 ⇒ 移入 `src/utils/`，锁名 `dshcm-workdir-<hash>.lock`）：工作副本级互斥锁 = `os.tmpdir()` 下按目录绝对路径哈希命名的
   `open('wx')` 文件锁（不写进工作副本：clone 前也能先锁住、不脏 `git status`）+ 进程内 Promise 链
   - 陈旧锁按 mtime 回收（缺省 15 min；等待上限缺省 5 min）。
2. `GitTransport` 加 `private withWorkdir()`（`workdirLockDepth` 可重入），包住
   `list/upload/download/delete/inspectWorkDir/rebuildWorkDir` 六个工作副本入口；
   `ensureRepo/pullFromRemote/adoptRemoteHistory` 假定已持锁（避免嵌套死锁）。
3. `pullFromRemote` 改为显式 `fetch origin +refs/heads/<b>:refs/remotes/origin/<b>` +
   `merge --ff-only origin/<b>`；detached HEAD、远端无同名分支（`couldn't find remote ref`）静默跳过，
   SSH 主机密钥 / 历史分叉 / 网络分类逻辑逐条沿用。
4. `runExternalIntent` 的 NEEDS_ATTENTION 分支补写 `journal.error`（过 `redactJournalText`）——
   面板的 `reason` 是 `j.error || j.recovery.reason`，此前恒为空。
5. `market` 通道同口径：`src/market/reader.ts` 的 `ensureRepo` 与 `src/market/git-file-writer.ts` 的
   `writeFiles` 各自整段包进 `withWorkdirLock`（writer 内层 `ensureRepo` **由调用方持锁、不再取锁**，
   否则同进程自锁），拉取同样换成显式 `fetch` + `merge --ff-only`；这套参数抽成唯一实现
   `src/utils/git-fast-forward.ts`（`fastForwardFetchArgs`/`fastForwardMergeArgs`/
   `isMissingRemoteRefError`/`parseCurrentBranch`），sync 与 market 共用。

**证据 / 实测**：

- `src/utils/workdir-lock.test.ts`（6 项）：同目录并发串行（maxActive=1）、不同目录并行、等锁超时抛
  `WorkdirLockError` 且**不删别人的锁**、陈旧锁回收、fn 抛错后锁必释放、`path.resolve` 归一后共用一把锁。
- `src/sync/git/git-transport.test.ts` 新增 3 项：命令序列里**不再出现 `pull`**（显式 fetch + merge）、
  远端无同名分支静默跳过且不 merge、两个 transport 实例共享同一 workDir 时 git 调用 `maxActive=1`。
- 全量 `npm test`：5136 项（pass 5134 / skipped 2）、fail 0；`npm run typecheck` 0 错。

**market 通道同样受影响（本次一并修）**：`src/market/reader.ts` / `src/market/git-file-writer.ts` 驱动
自己的市场工作副本，原先也是 `git pull --ff-only`；它不经过 intent journal，失败不会升级成 SAFE MODE，
但会直接表现为「市场打不开 / 上传失败」。现在两条路径共用**同一把**工作副本锁与**同一套** fetch/merge 参数：

- `src/utils/git-fast-forward.test.ts`（5 项）：fetch/merge 参数逐字、带斜杠分支名、两种 missing-ref 措辞、
  detached HEAD 解析为空串。
- `src/market/market.test.ts` 新增「reader：并发读取同一个工作副本 → git 调用不重叠」（3 个并发 `readIndex`，
  `maxActive=1`）；`src/market/git-file-writer.test.ts` 新增「并发写入同一个工作副本 → git 调用不重叠」并把旧
  「已存在工作副本 → pull --ff-only」用例改成「显式 fetch + merge、断言全程不出现 `pull`、不读 `FETCH_HEAD`」。

## 自动同步「每分钟都推一次」：运行态混进分区 hash（issue #127，2026-10-25 真机）

**规则判据（已回写 `AGENTS.md` §6）**：`hasLocalChanges` 比的是 `hashSection(export())` ⇒ 子类在比对里
剔除的易变字段必须**同时**从导出载荷剔除；身份字节只有 `file-collection.ts` 的 `comparableContent()` 一处。

**现场**：同步页「最近活动」每 ~60s 一条「自动同步 push (git) 成功」，用户什么都没改；
`~/.dsh/dsh-config-manager/sync/sync-history.json` 共 200 条，2026-10-25 当天 43 条（41 条 success/push，
每条不同 `pushedSnapshotId`），间隔 56–76s；工作副本 `sync/work` 的 `git log` 640 条
（325「sync: add snapshot」+315「sync: delete snapshot」）。

**60s 本身是设计行为**：`src/sync/autosync-scheduler.ts` 的 `scheduleRemoteTimers()` 按 `remoteCheckMs`
（缺省 60000）触发 `trigger(channel, "remote-poll")` —— 那是**远端探测**节奏，不是推送节奏；
`runOnceInternal()` 只有在 `detectRemoteNew || detectLocalChange` 时才进 Phase A/C。真问题在 `detectLocalChange`。

**根因（快照 diff 实证，非推断）**：`SyncEngine.hasLocalChanges()` → `defaultDetectLocalChange()` 对每个
portable 分区 `export()` 后与 `sync-state.sections` 基线比 `hashSection()`；文件类分区的 `hashSection`
（`src/sync/sync-state.ts:128`）按 `relativePath + 分隔符 + sha256(f.data)` 聚合 ⇒ **导出载荷的原始字节**
直接进哈希。而 `self` 分区白名单里的 `sync/sync-autosync.json`、`sync/backup-schedule.json` 由调度器
在每轮收尾 `writeFinalConfig()` 改写 `lastRunAt/lastRunStatus/lastRunMessage/lastRunHistoryId/consecutiveFailures`；
`SelfAdapter.comparableContent()` 只把这批字段从**导入比对**里剔掉（issue #73），载荷没动 ⇒
self 分区 hash 每轮都变 ⇒ 永远 dirty ⇒ 每次远端轮询都真推一个只差 `lastRunAt` 的快照。

证据：相邻两个快照目录（`sync/work/snapshots/sync-*`）共 33 个文件，逐文件 sha256 只有 2 个不同 ——
`manifest.json` 与 `self/sync/sync-autosync.json`（后者只差一个 `lastRunAt`）；manifest 的 `sectionHashes`
每轮只有 `self` 一项变化。`watch-scope.ts` 只在文件监听侧排除了自写回声路径，救不到哈希侧。

**修复**：`FileCollectionAdapter.collect()` 在内容模式下把 `comparableContent(relPath, bytes)` 的结果（「身份字节」）
同时用于 `entry.data` 与 `contentHash`（缺省实现返回同一引用 ⇒ 其余分区字节/哈希逐字节不变）。
效果：运行态只留在本机文件里，不进导出载荷、不进基线；`lastRunAt` 也不再有跨机倒灌路径。

**验证**：`src/adapters/self.test.ts` 新增回归（同一份 `sync-autosync.json` 只推进运行态 → 两次 `export()`
的 `hashSection` 相等；载荷不含 `lastRunAt`/`consecutiveFailures`；改 `repoUrl` → hash 必变）。
`node --test "src/adapters/*.test.ts" "src/sync/*.test.ts"` 720 项全绿；`npm run typecheck` 零错。

**未做**：远端仓库里已积累的 ~325 个「只差 lastRunAt」的历史快照没有自动清理（留给用户决定）；
本次修复需要重建 `lib/` 并重启 DSH 才在真机生效。

## 只读端点也会无界挂起：`/sync/status` 300 秒不回 ⇒ 首页永久骨架（2026-10 真机）

**规则判据（已回写 `AGENTS.md` §1）**：只读端点同样必须「有界返回」—— 碰不可控依赖（DSH credentials
服务、子进程/工作副本自检、外部 HTTP）的取值体一律套总预算并给明确错误码；客户端首屏**不得**让单一慢
请求垄断骨架。判据 = 「这个 await 最长能挂多久」这个问题必须有答案，答案不能是「不知道」。

**现场**：profile=`desktop` 打开插件首页，状态条四段与「最近活动」全是骨架、「加载中…」十余分钟不动
（用户报「首页一直在加载」）。实测 `GET /api/dsh-config-manager/sync/status` **300 秒零响应字节**
（`curl -m 300` → `code=000`，耗时 300.004 s）；同机其余只读端点全在毫秒级：status 0.024 s /
snapshots 0.007 s / backup-files 0.004 s / backup-schedule 0.002 s / history 0.39 s / disk-usage 0.8 s。

**已排除的假设**：git 与锁 —— 探测期间无 `git.exe` 子进程，`/tmp` 无 `sync/work` 的 workdir 锁
（lockKey `8c5748b567c9570910e1729df1b3b5cf`，只有 `dsh-git-test-*` 陈旧锁）；网络 —— 同机
`git ls-remote origin` 在 `sync/work` 下 **2.07 s** 返回 `12d6d5b1…refs/heads/main`。

**症状为何是「整页」而不是「一段」**：旧 `HomePanel.loadFast` 用
`Promise.allSettled([listBackupFiles, snapshots, backupSchedule, syncApi.status(), historyApi.list])`，
全部 settle 才 `setLoading(false)`；而 `syncApi.status()` 走 `SYNC_OPTS`（`timeoutMs =
LONG_REQUEST_TIMEOUT_MS = 5 min`）⇒ 一个点挂住 = 整页骨架 5 分钟，且失败被吞成 `null`
（`overviewHealth` 对 null 不降级 ⇒ 界面上看不出任何异常）。

**修复两半**（缺一不可）：

1. 服务端：`src/routes/sync.ts` 把 handler 取值体抽成 `collectSyncStatus()`，用
   `withTimeout(collectSyncStatus(), SYNC_STATUS_BUDGET_MS = 10_000, msg('host.syncStatusTimeout'))` 包住；
   预算耗尽 → **503**，其余异常仍 500。这是**对任何挂起形态都成立**的围栏 —— 挂在哪一层无法在宿主
   进程内取证（没有 JS 栈可抓），所以修复不能依赖定位到具体那个 await。
2. 客户端：同步状态移出首屏关键路径，独立 30 秒档（`HOME_SYNC_TIMEOUT_MS`）加载，自带
   `loading | ready | failed` 三态；失败时该指标段显示「读取超时」（`overview.meta.syncUnavailable`），
   不留空冒充「未配置」（诚实性硬约束：用户看到「未配置」会去重配一个本来配好的通道）。骨架按段判定
   （`segLoading(seg.key)`），其余四段只看首屏快请求。

**验证**：`npx tsc --noEmit` 零错；`npm test` 5145 pass（唯一红是 locales 体量棘轮 +2，已按
`tests/file-size-ratchet.test.ts` 的规则上调并登记 tech-debt #22）；`npm run build` ✔；
`node --test src/client/bundle-selfcontained.test.ts` ✔；新守卫 `tests/home-load-availability.test.ts`
（L-01 不得退回 `Promise.allSettled` / 不得退回无参 `status()`；L-02 三态与「读取超时」文案；L-03 服务端
预算与 503 判定）钉住两半，防「顺手把 sync 加回首屏」。

**未做/未知**：究竟是哪个 await 永不返回，宿主进程内没有取到栈证据（最可疑是 DSH credentials 服务：
`sync.ts` 里 5 处 `credentials.describe`，且 `cloudChannelViews`/`selectionViewByChannel`/
`syncCredentialsByChannelView` 内部各再调一次）；本次修复不依赖定位到它。真机是否因此恢复健康，
需要重建 `lib/` 并重启 DSH 后由用户确认。

## 死进程残留的工作副本锁把 `/sync/status` 拖成 10 s 超时（2026-10-27 真机，第三轮）

**规则判据（已回写 `AGENTS.md` §1）**：只读端点的「有界返回」必须**覆盖锁等待**。工作副本锁的等待上限
（缺省 300 s）是给写操作定的，只读自检不能继承；同时锁的回收不能只看 mtime —— holder 被强杀后
`finally` 不会执行，只按 mtime 判陈旧要白等满 15 分钟。

**现场**：用户报「远程同步加载太慢」。实测 `GET /api/dsh-config-manager/sync/status` 每次 **10055–10106 ms**
后 503（body = `host.syncStatusTimeout` 文案），`?detail=0` 同样 10 s；同机 `/sync/history` 7 ms（62 KB）、
`/market/status` 24 ms。

**逐层排除（每层都有独立实测）**：

- **接口预算本身**：`collectSyncStatus` 已被 `withTimeout(…, 10_000)` 包住，超时确实是「预算耗尽」而不是别的错。
- **凭据服务**：同脚本直接跑 `readFullSyncConfig` 2.8/1.4 ms、`loadSyncState` 1.3/0.6 ms、`readUiPrefs` 0.5 ms、
  `readAllSyncSelections` 0.6 ms、`readAllAutosyncConfigs` 0.5 ms、`listCloudConfiguredProviders` 0.1–0.2 ms。
- **工作副本自检**：同一脚本 `inspectWorkDir({detail:false})` 与 `{detail:true}` 都 HANG（>20 s 未返回）——
  唯一挂点，且与 detail 无关 ⇒ 不是 git 命令慢，而是取锁慢。
- **锁现场**：`%TEMP%` 下的 `dshcm-workdir-c1827469....lock` 记 `pid:28888`，`Get-CimInstance` 查无该进程；
  锁创建 22:25:15Z，新宿主进程 23:25:19 启动 ⇒ 旧实例重启前 4 秒拿锁后被杀、`finally` 未执行。
  另有 8 个历史锁残留（age 14621 s ~ 296752 s，最长 3.4 天）。

**根因链**：死锁 → `inspectWorkDir` → `withWorkdir` → `withWorkdirLock`（缺省等待 300 s，且只按 mtime 回收）⇒
`collectSyncStatus` 最后一步永不完结 ⇒ 10 s 预算耗尽 ⇒ 503。**正常同步持锁时同样命中**（autosync 每 1–2 分钟
一次 push），所以这不是「偶发」。清掉死锁后端点立刻恢复：首次 735 ms（冷缓存 7 条 git 命令）、之后 50 ms。

**修复三处**（缺一处就还会复发）：

1. `src/utils/workdir-lock.ts` 的 `workdirLockHolderAlive(pid)`：`process.kill(pid, 0)`，`ESRCH` = 确定已死 ⇒
   立即回收；`EPERM` = 存活；其余（含读不出 holder）= 判不了 ⇒ 退回 mtime 规则（钉死「绝不盲抢」）。
2. 等待变成**硬上界**：等锁与进程内链上排队共用同一个 `timeoutMs`（对链头 `Promise.race` + 入口过期检查），
   被放弃的调用轮到时直接抛、**不执行 fn** —— 否则界面早已超时，底层还会偷偷去驱动工作副本。
3. 只读自检单独用 1.5 s 上限（`INSPECT_WORKDIR_LOCK_TIMEOUT_MS`），写路径仍用 300 s（该等）；拿不到锁 →
   `sync.git.workdirBusy`（`kind:'conflict'`、`retryable`），经宿主既有 `{ error }` 通道回到界面。
   另加一次性清扫 `pruneDeadWorkdirLocksOnce()`：只删「pid 确定已死」或「pid 被复用 + 声明的工作目录已不存在
   - 已过 staleMs」的残留锁（本机实测一条测试残留锁的 pid 9704 已被 `NoiseCancelingEngine.exe` 复用）。

**验证**：`node --test src/utils/workdir-lock.test.ts` 10 pass（新增：死 pid 立即回收 / 链上排队计入超时且不执行 fn /
一次性清扫只清死锁）；`node --test src/sync/git/git-transport.test.ts` 53 pass（新增：活锁持有时 1793 ms 返回
`workdirBusy`、零 git spawn）；`npm run typecheck` 零错；现场清死锁后 `GET /sync/status` 200（735 ms → 50 ms）。

**未做/未知**：改动在 `src/`，运行中的 DSH 加载的是已安装的 `lib/` —— 需重建并重装插件后，「重启踩在同步中」
这条路径才真正受保护；单测与端点实测只覆盖代码本身，未覆盖「装到桌面实例后重启」的现场。

## `/sync/status` 的 730 ms 从哪来：7 次 `git.exe` 进程启动（2026-10-27 实测）

**规则判据（已回写 `AGENTS.md` §1）**：只读端点也别在 GET 里 spawn 外部进程；**同一事实被反复索取**
（首页 / 切页 / 轮询）要「按需 detail + 短 TTL 缓存」，别让每次请求都重新付一遍进程创建的钱。

**现象**：修完上一节的「无界挂起」之后，同机实测 `GET /sync/status` 仍要 **0.73–0.77 s**，比同级只读端点
慢两个数量级：`/status` 5 ms、`/sync/autosync` 1–2 ms、`/sync/history` 8 ms（它们都不 spawn 外部进程）。

**归因（逐条实测，cwd = `~/.dsh/dsh-config-manager/sync/work`）**：

| 命令（detail 自检） | 耗时 | 输出 |
|---|---|---|
| `git remote get-url origin` | 89 ms | 地址 |
| `git remote get-url --push origin` | 77 ms | 地址 |
| `git rev-list --count HEAD --not --remotes` | 84 ms | 2 B |
| `git status --porcelain` | 99 ms | **0 B**（工作副本干净） |
| `git rev-parse --abbrev-ref HEAD` | 80 ms | main |
| `git ls-tree --name-only origin/main:snapshots` | 79 ms | 462 B |
| `git ls-tree --name-only origin/main:snapshots-encrypted` | 78 ms | exit 128（目录不存在） |
| **合计** | **585 ms** | |

本地直调 `new GitTransport(...).inspectWorkDir({ detail: true })` = **693–732 ms**（构造 0 ms），与 HTTP 端点
730–774 ms 只差 30–40 ms（HTTP 层）⇒ **耗时 100% 落在自检里**，与仓库大小、输出内容、命令成败都无关 ——
Windows 上每次进程创建固定 ~77–99 ms。

**已排除**：`readFullSyncConfig` 0.18–1.17 ms、`loadSyncState` 0.04–0.33 ms、`readAllSyncSelections`
0.05–0.22 ms、`listCloudConfiguredProviders` 0.04–0.15 ms、读 `.credentials.yaml` 0.12–0.58 ms；
凭据 `describe` 是**纯内存**（`dsh-credentials-local` 只查 `Map.get` + 启动环境表 `Map.get`）。

**修法（两条，一起上）**：

1. **按需 detail**：`GET /sync/status?detail=0` 跳过 ahead / dirty / remoteSnapshots 那 5 条命令（7 → 2 条）。
   只有同步页的 `WorkDirCard` 渲染这三项；首页与产物库只要「工作副本是否跟随配置地址」。缺省仍是完整自检
   （老调用方零改动），宿主 `inspectWorkDir({ detail: opts.detail !== false })` 保证漏传参数不会悄悄丢字段。
2. **10 s TTL 缓存**（`src/sync/git/git-transport.ts` 的 `inspectFactsCache`）：**模块级**，因为
   `makeGitTransport()` 每次请求都新建实例（实例字段等于没缓存）。只把 `detail: true` 的结果当「完整事实」
   —— 完整条目能满足任何请求，默认条目不能满足 detail 请求；写回时 detail 总是覆盖，默认结果只在还没有完整
   条目时写入。**失效靠 `withWorkdir` 的 `readonly` 标记**：除自检外每条路径收尾都删 key（push 改 ahead、
   fetch 改远端引用、重建删目录、失败也可能已留下 commit）—— 宁可多清，也不让「写后读」看到旧事实。

**收益**：detail 关闭时只 spawn 2 条命令（约 170 ms）；缓存命中时 **0 条命令**。首页 / 产物库 / 切页 / 轮询
全走缓存或缺省路径，只有同步页主动要完整事实。

**验收**：`tests/route/sync-status-budget.test.ts` 的「detail=0 → 工作副本自检降级；缺省仍是完整自检」
（断言宿主收到的入参）、`src/sync/git/git-transport.test.ts` 的三条缓存用例（命中不再 spawn / 默认结果不满足
detail 请求且不同 repoUrl 不共用 / TTL 过期后重跑）、`tests/home-load-availability.test.ts` 的 **L-04**
「workDir detail 开关贯通四层」共同钉住。

**未做**：合并命令（7 → 4 条，例如一次 `git status --porcelain=v2 --branch` 拿 ahead/branch/dirty）—— 收益
有限且要重写解析，本次未采纳。

## 远端仓库远大于同步内容 → git 通道卡死（issue #122，2026-11 落地）

**规则判据（已回写 `AGENTS.md`）**：git 通道只 materialize 同步目录（partial clone + sparse-checkout，老 git 回落全量）；
稳态靠 `ls-remote` 单次往返短路（**refs 相同 且 HEAD 已合并**才整段跳过）；网络子命令恒带低速上限；命令超时 kill **整棵进程树**且有界收尾。

**现场（报告者实测，2026-10-31）**：远端仓库 ~1.8 GB，同步内容 ~6 MB。「检查远端变更」跑
`git fetch origin +refs/heads/main:refs/remotes/origin/main` 必须拉完整对象图；UI 永久停在「正在检查远端变更…」；
工作副本累积 `tmp_pack_*` **7.3 GB**；每约 120 s 新起一个 fetch（= `DEFAULT_SYNC_TIMEOUT_MS` + 3 次重试），
旧进程仍在跑 ⇒ 最终 **5 份并发下载同一个 pack**（`--pack_header=2,4633`）。

**根因链（四条叠加，缺一条都不会卡死）**：

1. `git clone` 无 `--filter` / 无 sparse ⇒ 首次就把整库落地；`fetch` 同理（`src/utils/git-fast-forward.ts` 只拼 refspec）。
2. 超时实现是 `execFile` 的 `timeout`，**只对 git.exe 发 SIGTERM**。真正在下包的是它的子进程
   （`git-remote-https` / `git index-pack`）：父进程死了、孙进程继续写 `tmp_pack_*`。
3. `execFile` 的 promise 以 **stdio 管道关闭**为准；孙进程握着管道 ⇒ 连超时错误都不返回 ⇒ 上层无限等待。
4. 重试不是 single-flight：工作副本锁（`src/utils/workdir-lock.ts`）已跨进程串行，但孤儿进程不持锁 ——
   下一轮重试照起新进程 ⇒ 并发下载数 = 重试轮数。

**修复（`src/sync/git/git-transport.ts`）**：

- `cloneIntoWorkDir()`：`clone --filter=blob:none --no-checkout` → `sparse-checkout set --cone snapshots snapshots-encrypted blobs` → `checkout <branch>`。
  sparse 面 = `SYNC_ROOT_DIRS`（`[...ADOPT_ROOT_ALLOW]`，**与「远端顶层只许这三个目录」同一份来源**，不许另写一份）。
  `UNSUPPORTED_GIT_OPTION_RE` 命中 = 老 git（partial clone 需 ≥2.19、cone 需 ≥2.25）⇒ `clearDirContents` 后回落全量 clone，
  行为与修复前逐字一致；sparse 失败同样回落 `checkout` 全量落地，绝不留空工作树。
- `fetchOptionFlags()`：**只有 `remote.origin.promisor=true` 才加 `--filter=blob:none`**（对普通全量副本加过滤会让后续 checkout 拿到缺失 blob），恒带 `--no-tags`。
- `pullFromRemote`：先 `ls-remote --heads origin refs/heads/<b>`（~1 KB）与 `rev-parse refs/remotes/origin/<b>`；
  **两者相等且 `HEAD` 也等于它** ⇒ 直接返回（零 fetch、零 merge）；只相等但 HEAD 落后 ⇒ **跳过 fetch、仍本地 merge**
  （否则漏掉「上次 fetch 成功、merge 没跑完」的副本）。
- `defaultGitExec`（原 `defaultExec`，导出供测试；`createDefaultGitExec(deps?)` 工厂，`GitExecFn` 签名与调用方不变）：
  `spawn` + POSIX `detached` 独立进程组（超时/溢出 `process.kill(-pid,'SIGKILL')`，异常回落 `child.kill('SIGKILL')`，不启外部 helper）；
  Windows 并行启动两个有界 helper —— `taskkill /pid <pid> /T /F`（上限 1500ms）与 PowerShell 内联 C# Toolhelp32 枚举
  `th32ParentProcessID` 子孙链并 `Process.Kill()` 兜底（上限 1800ms，只插数字 pid），任一 exit 0 即成功并取消另一个；
  两者都失败/超时/无法启动则 `child.kill('SIGKILL')` 兜底；正常命令不启 helper。
  杀树序列进行中 child `close` 只记退出码，等序列结束或宽限到点再 settle；`EXEC_KILL_GRACE_MS=2_500` 宽限强制收尾
  （**绝不把「管道没关」变成上层无限等待**），`settle` 清理定时器/helper/管道并 `unref`，超时且 close code 0 归约成非零；
  累计输出超 16 MiB 即 kill。
  超时文案仍是 `git command timed out after <ms>ms: …` —— `classifyNetworkErrorText` 靠它判 timeout（瞬时、可重试）。
- `runGit`：网络子命令（clone/fetch/push/ls-remote/pull）前置 `-c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30`
  ——git 默认低速门限极宽松，限速/黑洞链路能安静耗满 120 s；30 s 内平均 <1 KB/s 即明确失败。

**为什么不那么做（各方案被否的具体理由，别再试）**：

- **bare 仓库 + `ls-tree`/`show` 直读**：sparse 之后工作区只有 ~6 MB，收益 <1%，却要重写约 400 行 fs 读写。
- **raw.githubusercontent / GitHub REST 读文件**：第二套认证、非 GitHub 托管不通用，且**写路径仍然要 git**。
- **`--filter=tree:0`**：`list` 要遍历每个 tree ⇒ 往返放大，兼容面更窄。
- **`--depth 1`**：破坏 `merge --ff-only` / adopt / ahead-behind 三项语义（报告者也明确不要）。
- **强制「专用同步仓库」**：不改用户仓库布局，只在 adopt 侧保留 `ADOPT_ROOT_ALLOW` 的只读提示。
- **存量副本静默改造成 partial**：已有全量工作副本不动（`isPartialClone()` 只读判定），它靠短路 + `--no-tags` 受益；
  要瘦身走「重建工作副本」这条显式路径。

**验收**：`src/sync/git/git-transport.test.ts` 8 条（稳态零 fetch/零 merge、refs 最新但 HEAD 落后仍 merge、
有变化时 fetch 带 `--no-tags` 不带 filter、partial 副本保持 `--filter=blob:none`、网络子命令带低速上限而本地不带、
首次 clone 走 partial+sparse 且 sparse 面逐字、老 git 回落全量、**真实进程树 kill**：孙进程 1.5 s 后写标记文件、
超时 200 ms 收尾后标记文件必须不存在）。`src/sync/git/git-probe.test.ts` 的「探针只发一条 ls-remote」按前置 `-c` 剥离后仍逐字断言。

## 自动同步「只看 portable」⇒ 勾了 mcp 也永不单独上行（2026-11-06 实测）

**现象**：用户在同步设置里勾了「MCP 连接器」（mcp 分区）后，只改连接器列表（`storages/mcp_connector.json`）时自动同步一轮判 `upToDate`，一个快照都不上传；必须顺带改一个 portable 分区才被「捎带」上去。

**根因（判定集合 ≠ 载荷集合）**：`hasLocalChanges()` 只遍历 `portableAdapters()`，而 `push()` 的载荷是 `pushTargets()` = portable + `optInAdapters()`（`src/sync/sync-engine.ts:642-664`），`recordBaseline()`（:1795-1851）也只记已推分区 —— 基线里有 mcp 的 hash，判定却从不看它。自动同步只放行 `'auto'` 档（`src/index.ts:2801` 的 `onlyAuto=true`；`src/sync/sync-selection.ts:86`），而 mcp 正是唯一 `syncOptIn='auto'` 的分区（`src/schema/section-registry.ts:244-259`）⇒ 该档位的改动检测整体失效，Phase C 不 push（`src/sync/autosync-scheduler.ts:800-819`）。

**第二处根因（判定字节不可复现）**：mcp 导出载荷带 `exportedAt: new Date().toISOString()`，就算把它纳入比较，每轮都会判「有改动」并真推一次空快照。修法：`src/core/mcp-connector-store.ts` 新增 `connectorBlockStamp(records)`（取 `max(updatedAt, createdAt)`，无时间戳退回 epoch），`exportConnectorBlock(records, exportedAt = connectorBlockStamp(records))`；该字段无读取方（导入只认 `connections`/`oauthConnections`），签名与形状不变。

**复现（先失败后通过，三处）**：

- `src/sync/sync-engine.test.ts` 的 `hasLocalChanges 必须覆盖「已勾选的 mcp」…`：`optInSections:['mcp']` → `push` → `hasLocalChanges()===false`（连判两次防易变字段）→ 只改 connector `args` → 期望 `true`；修复前在该断言处 `false !== true` 失败。
- `src/adapters/mcp.test.ts` 的载荷稳定性用例：同一 ctx 两次 `export` 间隔 25 ms，`deepEqual` 必须相等；修复前 `exportedAt` 相差 40 ms 失败。
- 端到端 `src/sync/autosync-scheduler.test.ts`：真实 `SyncEngine` + 真实调度器 + 内存 transport，`runOnce('git')` 基线 1 次 upload → 只改连接器 → 第二轮必须第 2 次 upload 且快照含新 `args`；把循环临时改回 `portableAdapters()` 时 FAIL（`actual: 1, expected: 2`），改回 `pushTargets(undefined, [])` 后 PASS。第三轮 `skipReason==='upToDate'` 且 upload 仍为 2（不空推）。

**「即时」实测（真实 fs.watch，临时 home）**：一次保存 → 一次 flush，延迟 ≈1500 ms（首事件 307 ms、flush 1823 ms，两次写入合并成一个 `changed` 数组）。参数：去抖 1500 ms 固定窗口（`src/sync/sync-watcher.ts:44`；`scheduleFlush` :214-220 窗口自首事件起算、后续事件不延长 ⇒ 跨窗口的连续改动会分成两次触发）；自写静默 2000 ms（:46）；触发最小间隔 3000 ms（`src/sync/autosync-scheduler.ts:311`，不足则合并）；远端轮询缺省 60 s（`src/sync/autosync-config.ts:41`）；失败无专门退避（靠 interval / 下一次 poll / 下一次 local-change），连续 3 次才 warn（:1028-1034）；历史保留 200 条（`src/sync/sync-history.ts:23`）；运行中按通道串行补跑（:521-528）。

**不变量**：判定集合 == 载荷集合；被比较字节 == 载荷字节（`src/adapters/file-collection.ts:242-258` 的 `identity` 即导出 `data`；`src/sync/sync-state.ts:128-137` 的 hash 口径）。

**C8 已修（2026-11-06，用户选定「只带非 MCP 行」）**：原先 plugins 分区无条件带走 `cordis.patch.yml` 的**全部** patch 行（含 mcp 适配器写的 `dsh-mcp-client` 行与其 `cwd`），未勾选 mcp 时这些行仍随 plugins 上远端。现在 `src/adapters/mcp.ts` 导出 `stripMcpEntries(raw)`（判定与 `extractMcpServers` 同口径：`config.serverName` 为非空字符串），`src/adapters/plugins.ts` 导出时逐行剔除；`insert` 块只剔 MCP 条目、其余保留，整行只剩 MCP 时丢弃。勾了 mcp 时这些行仍由 mcp 分区完整带走（剔除的是重复来源，不是数据）。
验收：`src/adapters/plugins.test.ts` 的 `C8: 未勾选 MCP 时 plugins 载荷不带 MCP patch 行…`（关掉剔除时 FAIL：`MCP 行不得进 plugins 载荷: skill-badge,mixed,mcp-citra`；开启后 PASS，并断言 mcp 分区仍导出 `citra`/`mixed`）。
副作用（预期，一次性）：升级后首轮同步会把 plugins 判为有改动（载荷少了 MCP 行）→ 真推一次；旧快照里的 MCP 行仍可正常导入（导入侧未改）。

## 启动窗口里「用户勾选」曾是空的 ⇒ 首轮同步按全量 portable 跑（C6，2026-11-06 已修）

现象：`apply()` 是同步的，而 `selectionCache` 曾是 fire-and-forget 异步种入（`void readAllSyncSelections(syncDir).then(...)`）。
消费者（`makeSyncEngine`、手动 push 路由、model tool、调度器首轮）都**同步**读缓存 ⇒ 同一 tick 读到 `undefined`，
引擎兜底 `defaultSyncSelection()`（`mode='default'`）⇒ `effectiveSections` 返回 `undefined` = **全部 portable**，
用户 advanced 勾的收窄在那一轮被吞（首轮 `startup:true` 不 push，所以表现是「多拉/多合并」，不是多推）。

复现（`.tmp/probe-c6-race.ts`，真实 `sync-selection.json` = advanced + `['settings']`）：

```json
[旧写法·同一 tick] cache.git = undefined ⇒ sections = undefined（全部 portable，用户收窄失效）
[新写法·同一 tick] cache.git = loaded   ⇒ sections = ["settings"]
[异步那一轮迟到]   sections = ["settings"] | 与同步版一致 = true
```

修法：`src/sync/sync-selection.ts` 新增 `readAllSyncSelectionsSync(dir)`（与 `readAllSyncSelections` 共用同一份
`parseSelectionFile`，不是第二套解析口径），`src/index.ts` 在 `apply()` 同步种入全部通道后再构造任何引擎。
守卫：`src/sync/sync-selection.test.ts` 两条 —— 同步/异步在 v2 / v1 / 损坏 / 缺失 四种来源上逐字段一致；
源码守卫断言 `apply()` 用的是同步读取且**不得**再出现 `void readAllSyncSelections(syncDir).then(`（把旧写法改回去即 FAIL：
`AssertionError: apply() 必须同步读取分区选择`）。
第三条守卫钉住另一半：`src/routes/*.ts` 只能在 `endpoint(...)` 的处理函数内构造同步引擎 —— 装配期构造会把勾选冻结在「建路由那一刻」，
之后保存选择也不生效（同一种病，换个时点）。红证：把 `const earlyEngine = makeSyncEngine({} as never)` 塞进 `syncRoutes` 直接体 →
FAIL `同步引擎必须在 endpoint 处理函数内构造: sync.ts:106`；当前 10 处调用点全在处理函数内，PASS。

## 即时同步不覆盖历史会话：不支持（2026-11-06 决策，勿反复讨论）

**结论**：不支持。sessions 分区保持「只出现在手动一键同步的载荷里」。

**现状依据**：`sessions.syncOptIn='manual'`、`portability='deviceSpecific'`、`defaultIncluded=false`（`src/schema/section-registry.ts:365-377`）；自动同步只放行 `'auto'` 档（`src/index.ts:2801` + `src/sync/sync-selection.ts:86`，`src/sync/sync-selection.test.ts:240-243` 断言 `['mcp']` 且不含 sessions）；监听面 `buildWatchTargets` 不含 `sessions/`（`src/sync/watch-scope.ts:15-27`，`src/sync/watch-scope.test.ts:70-75` 钉住）。⇒ 默认关闭时它的改动**已被完全排除**：既不进载荷（push 需显式 `sections` 含 sessions 且带 `sessions` 参数，`src/routes/sync.ts:459-485`），也不参与改动判定（`hasLocalChanges` 的集合里没有它）。

**支持后的代价（否的理由）**：sessions 是 files 分区 ⇒ 原字节直出、**零脱敏**（`src/sync/sync-engine.ts:901-903`），唯一保护是用户可选的加密快照；会话是 zstd jsonl、单会话可达数十 MB 且逐回合追加，接进 realtime 等于「每轮对话都触发一次上传」，1500 ms 去抖挡不住；`sessions/` 不监听还有自激理由（同步写工作副本 → 触发 → 再同步，`watch-scope.ts:16-19`）；真要支持得另做增量（按会话文件 mtime + 尾部追加）、独立节流、脱敏白名单（会话首帧 `cwd` 属设备相关）、墓碑与回滚点/SAFE MODE 的交互，等于新开一条通道。

**用户实际看到什么**：勾了「历史会话」后，会话只在手动「立即同步」里上行；聊完天不会自动上传，定时轮次也不会（`onlyAuto=true`）。替代路径：按回合自动留点的回滚点（`src/core/rollback-point.ts`，只在本机）+ 手动一键同步。

## 第二种「每分钟都在推」：真实链路是 60 s 远端探测，噪音在活动历史（2026-11-08 真机）

现象：首页「最近活动」每分钟一条「自动同步 both（git）· 成功」，用户据此判断同步在不停推送。

**真实链路（实测，profile 级 `sync-profiles/desktop/`）**：

- `sync-history.json` 每 60 s 一条 `{"direction":"both","status":"success","skipReason":"upToDate"}`，与 realtime 通道的 `remoteCheckMs` 缺省 60000 对齐（`src/sync/autosync-config.ts:132`、`src/routes/route-support.ts:468/497`）—— 这是**探测**，`upToDate` 时零读写。
- 同期 git 工作副本 `work/` 的 log 只有 4 次真实 `add snapshot`（每次 8 s 后跟一条 `delete snapshot` 保留淘汰），时间点都对应真实内容变化（档案创建/删除、启用 mcp 分区）。
- 噪音只发生在**统一迁移历史**：`src/index.ts` 的 `appendHistoryFn` 把每一轮（含空检查轮）都 `history.append({kind:'autosync'})` 写进 `migration-history/`。实测该目录 1009 条里 autosync 934 条，其中 688 条正是 `upToDate` 空轮；1000 条保留额度（`src/core/migration-history.ts` 的 `DEFAULT_MIGRATION_RETENTION`）被空轮吃满，备份（22 条）与档案操作（39 条）被最旧淘汰，而 `/history` 是目录全量扫描 ⇒ 首页首屏随空轮线性变慢。

**修法**（`src/core/migration-history.ts`）：`isAutosyncIdleRound(status==='success' && skipReason==='upToDate')` 为真即不写统一历史；`autosyncUnifiedHistoryInput(entry, msg)` 一次组装载荷（方向走字典键 `host.autosyncDirection*`，不再铺裸枚举；`failed` 带 `error`；`partial` → `pending`）。`sync-history.json` 仍逐轮记录，同步页「上次运行 / 跳过原因」不受影响。

**守卫**：`src/core/migration-history.test.ts` 三条（空轮 → `null`；`unchanged`/`conflict`/`failed`/无 `skipReason` 的 success 都要写；未知方向原样回显不猜）+ `src/core/engine-locale.test.ts` 的 t2 清单钉住四个方向键的 zh 逐字与 en 无 CJK。红证：把 `isAutosyncIdleRound` 改成恒 `false` → 空轮用例 FAIL。

**未做（需用户决定）**：历史目录里 934 条旧 autosync 条目属破坏性清理，未自动删除，等 `retention` 自然淘汰。

## 60 s 远端轮询的真实 CPU 代价：每轮重算全量导出（2026-11-09 实测）

现场：realtime 开着时 `remoteCheckMs` 缺省 60 s（`src/sync/autosync-config.ts`），每轮 `detectPhase` 会**同时**做「远端有没有新快照」与「本地有没有改动」，后者 = 全分区导出比基线（`SyncEngine.hasLocalChanges`）。
其中 plugins 分区要为每个本机源（`link:` / `file:`）插件跑一次 `npm pack`：真机 12 个本地源插件 ≈ 12 s（`src/adapters/plugins.ts` 注释），单个 210 MB 插件单轮 44.7 s（`src/sync/autosync-scheduler.ts` 的 Phase 1 注释，正是 2026-11-07「锁被占」事故的起因）。

判定：轮询只需要回答「远端有没有新快照」。本地改动本来就有两条权威来源 —— realtime 文件监听（`local-change` 触发）与 30 分钟兜底 `interval` —— 每分钟再全量导出一次是纯浪费。

改法：`runOnceInternal` 把触发原因带进 `detectPhase(..., { localCheck: false })`，`reason === 'remote-poll'` 时跳过 `detectLocalChange`，`localDirty` 恒 false；远端也没变就立刻 `upToDate`。**口径不变**：需要比对时比的仍是载荷字节，没有任何近似或 mtime 猜测。锁内 Phase 2 的重跑检测**曾经**不带该开关（有活干时照常全量重判）—— 这条口径在 2026-11-14 被真机事故推翻，见本文《撞冲突后每 60 s 重跑一次全量打包》一节；现在锁内重跑与预检传同一个 `localCheck`。

守卫：`src/sync/autosync-scheduler.test.ts` 三条 —— ① `remote-poll` 且远端无新 → `detectLocalChange` 调用次数 0 且结果为 `upToDate`；② `local-change` 触发仍必须比对一次（防止把优化扩成「永不检查本地」）；③ 真有改动时不打 `idle` 标记。

同轮配套：空转轮在运行中心不再留卡片 —— `RunRegistry` 收尾写入 `result.idle`，`/runs?scope=recent` 用 `isIdleAutosyncRun` 过滤（`src/core/run-registry.ts`、`src/routes/import.ts`），与迁移历史的 `isAutosyncIdleRound` 同一判据。

## 省掉剩下的那部分 CPU：远端探测降到 5 分钟 + 打包结果按内容缓存（2026-11-09 用户拍板）

**① 远端探测缺省 60 s → 5 min**（`DEFAULT_AUTOSYNC_REMOTE_CHECK_MS`，`src/sync/autosync-config.ts:41`）。理由是分工：本地改动由 realtime 文件监听即时上行，兜底由 `interval`（30 min）负责，「远端有没有新快照」不需要 1 分钟一问。已写死的旧值不迁移（用户显式选过的优先），本机当前配置经 `POST /sync/autosync` 落到 300000。

**② npm pack 结果按内容缓存**（`src/core/local-plugin-host.ts`）：解析后的源路径 → `{ fingerprint, entry, bytes, usedAt }`，命中即复用上次 tarball 字节、跳过 `npm pack`。

- 指纹用 **deepSourceFingerprint**（递归 `rel\0size\0mtime`，跳过 `node_modules`/`.git`，遇到链接或超 20000 条返回 `null` 即不缓存）。**不能用负缓存那个「目录 mtime + package.json」的粗指纹**：在 `lib/` 改一行不改目录 mtime，positive cache 会把旧 tarball 当当前内容写进备份。成本实测 8810 文件 3.6 s、51502 文件 14.9 s，仍比 44.7 s 的打包便宜一个量级。
- 上限：总字节 128 MiB + 64 条，按「最久未用」淘汰；单条超过上限不入缓存；`packedCacheMaxBytes: 0` 关闭。
- 结果合并保持入参顺序（`orderPacked`），`rewritten` 两侧合并；超限负缓存逻辑不变。

**守卫**（`src/core/local-plugin-host.test.ts`）：源没变 → 第二轮 `calls()` 仍为 1 且字节逐字相同；改 `lib/index.js` 的 mtime → 重新打包；`packedCacheMaxBytes: 0` → 两轮都真打。

## 跟随远端删除插件（issue #132）：删除语义的判定、执行通道与 undo（2026-11-10 实现完成，前半段为 triage 期核实）

**现状（逐条对照源码，非推测）**：

- 导入计划只产三种插件项：未装 → `Install`、同版本 → `Skip`、版本不同 → `Conflict`（`src/adapters/plugins.ts:808-867`）；`applyItem` 只有安装/升级分支，没有卸载入口（`src/adapters/plugins.ts:995-1073`）。计划项种类的定义域是 `src/core/types.ts:652`（`'Create' | 'Update' | 'Skip' | 'Conflict' | 'Install' | …`），新增一个种类要连带改 `src/core/import-planning.ts:345`、`src/core/analyzer.ts:672/803`、`src/ui/backup-inspect.ts:44/69` 与字典键。
- `plugins` 数组走通用 JSON 合并，数组两侧各自改即整分区冲突：`GRANULAR_MERGES` 只有 `workspaces`（`src/sync/merge.ts:299-301`）。workspaces 的先例说明「记录级三方合并」被明确允许在 ancestor 闸门**之前**执行（同文件 ③' 段）。
- 本机卸载能力只有两条，都不是同步路径：① `runDshPlugin(profileDir, profile, ['remove', name])` + 失败分类（`src/core/restore.ts:429-442`，`desktop-profile-reserved` 分类见 `src/core/plugin-cli.ts:704/799`）；② 快照恢复的 `pluginRemove`，判据是「导入前基线没有、当前有 → 卸载」（`src/core/restore.ts:675-706`），**没有**「基线有、当前没有 → 重装」的反向分支。宿主 facade 只有 `ctx.target.plugins.install(name, target, signal)`（`src/adapters/plugins.ts:1029`），没有 `remove`。
- 三方删除的原料齐备：共同祖先 = `sync-state.ancestorId` → `tryLoadAncestor`（`src/sync/ancestor.ts:41-52`；加密通道的祖先是密文单载荷，issue #107），引擎在 `src/sync/sync-engine.ts:1494-1498` 读取；读不到一律回落两方合并，天然满足「没有共同祖先就不删」。
- 应用路径唯一：手动合并与自动同步最终都走「合成临时 ZIP → `analyzeImport` → `createImportPlan` → `executeImportPlan`」（`src/sync/sync-engine.ts:1229/1956/2089`），所以在 adapter 层加计划项种类会同时覆盖两条路径。**但 `analyzeImport` 也被普通「从文件导入」复用**：删除候选必须由调用方作为入参注入（例如 `removalCandidates` 名单），adapter 自己绝不推基线，否则「导入一份旧快照」会开始删本机插件。
- 自动化闸门已经存在，不需要第二个开关：风险分级 = 注册表 `riskTier`（`src/sync/risk.ts:1-25`）+ `autoApplyTier`（缺省 `medium` 会把 plugins 自动落盘，`src/sync/autosync-config.ts:58-61`）；`high` 恒不自动应用。要让「删除永不自动」，把带删除项的合并结果判到阈值之上即可，与既有「high 永不自动」同一机制。
- 产品裁决已有先例且口径很硬：G-20 明确「对端删除不代本机删除」= 有意不修，理由是不可回滚；并把将来要做的前置条件写成三条 —— 适配器删除能力 + 逐项确认 UI（**不得并入自动应用**）+ 与导入前快照的可回滚语义对齐（`docs/known-issues/known-gaps.md:108-115`）。会话不可回滚，故仍不破例；插件可回滚（`beforePlugins` 基线 + 重装通道），第三条对插件可满足 —— 这是插件能破例、会话不能的依据。

**结论**：需求成立、技术可行、范围可控（adapter + merge + 一个计划项种类 + 开关持久化 + 回滚重装 + 字典/UI），不涉及新的同步协议。

**维护者裁决（2026-11-10，回应 triage 三问）**：

1. **做**（不登记为不修）。
2. **范围**：开关开启时**手动合并与自动同步都可以删插件** —— 开关本身即用户显式授权，不再另设「自动同步恒不删」。但这不改变「删除不得静默」：每次删除必须逐项写 undo 记录，自动同步的拉取/合并报告必须列明「已删除：`X@1.2.3`」，开关关闭时一律不删（降级 `Skip` 并写明原因）。
3. **`desktop` 保留档案**：卸载被 CLI 拒（`desktop-profile-reserved`）时按**逐项 warning、不阻断其余项**处理。

这条裁决构成对 G-20 第②条前置（「逐项确认 UI，不得并入自动应用」）的**受控破例**：依据是插件可回滚（`beforePlugins` 基线 + 重装通道）而会话字节不可回滚；破例只覆盖 `plugins` 分区，`sessions` 仍受 G-20 全约束（已回填 `docs/known-issues/known-gaps.md` 的 G-20 行）。

**已交付（2026-11-10，issue #132 实现完成）** —— 判据、执行、undo 三段拆开：

- **判据（纯函数，唯一事实源）**：`src/sync/plugin-removals.ts` 的 `planPluginRemovals()`。顺序：无祖先 → 空计划；远端仍有 → `still-in-remote`；`name === selfName` → `self`；任一侧 `isBundlesOnlyEntry` → `bundles-only`；本机未装 → `not-installed`；开关关 → `switch-off`（**不是删，也不是静默**，执行侧发逐项 warning）；`local.version !== ancestor.version` → `version-changed` 冲突；其余才进 `removals`。
- **合并粒度**：同文件 `mergePluginsSection()` 注册进 `GRANULAR_MERGES['plugins']`（`src/sync/merge.ts:300`），按包名三方合并 —— 本机新装 Y 保留、远端删且本机未改跟随删、本机改版又遇远端删 → `modify-delete` 冲突。走分区钩子而不是通用 JSON 合并的原因：数组两侧各改在通用口径下必然整分区冲突，「本机装 Y + 远端删 X」会被误判。
- **执行（唯一通道）**：`SyncEngine.applyMergePlan` 调 `applyPluginRemovalStep()`（`src/sync/plugin-removal-apply.ts`；调用点 `src/sync/sync-engine.ts:1968`）在 `applyMergePlan` 内、`exportAppliedSections()` **之前**执行（否则基线记的还是刚删掉的包，每轮重复提删除）。卸载经新增的 `PluginsFacade.uninstall()`（`src/core/types.ts`，实现 = `runDshPlugin ['remove', name]` + `uninstallErrorFor()` 分类）。自动同步 Phase B 直接调 `applyMergePlan`，故开关开启时手动与自动共享同一份判据，scheduler 内**没有**第二条卸载路径（源码守卫）。
- **undo**：成功卸载后把 `{name, version, target}` 写入当轮兜底快照的 `snapshot.pluginRemovals`（`SnapshotStore.recordPluginRemovals()`，`src/core/backup.ts:971`；**有意不进 `computeMetadataHash`**，否则要重写 manifest/blob 校验）。恢复侧新增对称分支 `pluginInstall`（`src/core/restore.ts:740-762` 计划、`1077-1090` 执行，`defaultPluginInstaller` = `dsh plugin add name@version`）；**只认记录过的名字**，不按 `beforePlugins` 差集反推（手动卸载/换包也会让基线名字消失，按差集重装等于替用户改主意）。
- **开关**：`SyncSelection.deletePlugins`（`src/sync/sync-selection.ts:70`）缺省 `false`，落在落盘白名单里（`:261`，漏写会静默丢字段）；`makeSyncEngine` 注入 `SyncEngineOptions.deletePlugins` 与 `selfPluginName`（`src/index.ts:2774`、`:2776`）；`/sync/selection` 只认 `body.deletePlugins === true`（`src/routes/sync.ts:1225`）；UI 开关落在同步分区选择弹窗的 plugins 行（只在勾了 plugins 分区时才出现）。

**语义修正（issue #145，2026-11-15）**：上一条里的「开关关 → `switch-off`」只约束**删除**，不约束**合并** —— `mergePluginsSection` 恒参与（按名/按 patch 行/按包名/按路径逐条三方），开关关着时只是「跟随删除」降级成「保留本机条目并记 switch-off」。原实现把 `hooks.deletePlugins !== true` 当成合并钩子的总闸（并且额外用 `sameShell` 比整个外壳），于是默认配置下「本机新装 Y + 远端删 X」会被通用 JSON 合并判成整分区冲突；报告者 issue #145 里那条「导出侧脱敏让 `sameShell` 恒假」是同一处的第二个触发器（本机导出 patch 行带 `redactedPaths`、密钥叶子被剥成空串，远端/祖先明文且无该字段 ⇒ `JSON.stringify` 恒不等）。现在身份比较先把三侧 `redactedPaths` 并集路径的叶子抹平（`src/sync/patch-line-identity.ts`，只用于比较，输出仍取原对象、`redactedPaths` 原样保留，`src/core/patch-secret-guard.ts` 的写回保护照旧生效）。

**守卫（一条一个测试，已全部落地）**：A 卸载 → B 删除 / B 新装不删 / B 改版不删且报冲突 / 开关关不删且逐项 warning / 开关开 → 手动与自动都删且落 undo + 报告列明 / `bundlesOnly` 与本插件自身不删 / 祖先缺失不删 / 删除失败逐项 warning 不阻断 / `desktop` 档案被拒记 warning 不阻断 / 回滚能重装被删插件 —— 覆盖在 `src/sync/plugin-removals.test.ts`（判据 16 例）、`src/sync/sync-engine.test.ts`（引擎行为 6 例 + 单通道源码守卫）、`src/core/restore-plugin-install.test.ts`（undo 三例）、`src/sync/sync-selection.test.ts`（开关持久化）。

**复审修正（2026-11-15，同一轮实现内，报告者 review 后）**：

- **合并必须收敛**：`pnpmWorkspace` 的 `null` 是合法值（adapter 没有 patch 组时就导出 `null`），三方合并后按原始形态写回（`wsCarried = 'pnpmWorkspace' in l || 'pnpmWorkspace' in r`，只有「两侧都没这个键」才删键）。原实现三侧 `null` 一律删键 ⇒ 合并结果与两侧散列都不等 ⇒ 每轮 `decision:'merge'`、永不收敛。
- **本机启停不被远端版本覆盖**：`plugins` 的按键合并带 `compose`（`{ ...remote, enabled: local.enabled }`）—— 「本机没改过这一条」才走采纳远端的分支，版本/来源听远端，启停这种本机 UI 态恒留本机。
- **开关只管插件清单**：`patch` / `localTarballs` / `patchFiles` 的 `followDelete` 恒 `false`；`deletePlugins` 的语义是「远端删了插件」，不是「远端删了 MCP 配置」。
- **畸形形状退回通用路径**：`KeyedMergeResult.malformed`（同键重复 / 空键 / 非对象条目）任一命中 → `mergePluginsSection` 返回 `undefined`，绝不「留一条丢一条」。
- **可维护性**：patch 冲突路径带行号 `patch.<file>#<lineId>`（同文件两行可分辨）；合并基底改 `{ ...r, ...l }`（远端独有的将来字段不被本机形状吞掉）；`keepLocal` 命中只在本机与远端确实不同时计合并点；删掉无人读取的 `keptAgainstDelete`（信息已由 `planPluginRemovals` 的 `switch-off` 项承担）。
- **身份计算不逐条重算**：`mergeKeyedList` 增 `identityContextOf(peers)`（每键算一次，patch 用它把三侧 `redactedPaths` 并集解析成路径段）＋ 按键内条目 memo；`src/sync/patch-line-identity.ts` 的路径解析带 512 条封顶缓存（路径串来自载荷 ⇒ 满即整体清空，不随行数增长）。同一临时基准脚本（用完即删，未入库，500 行三侧、每侧一次身份）：改动前 2.61 ms/轮 → 1.32 ms/轮（带上下文）、1.54 ms/轮（走完整 `mergeKeyedList`）。缓存只改「算几次」不改「算出什么」：`src/sync/patch-line-identity.test.ts` 钉住带/不带上下文与冷/热缓存结果逐字相等、入参 `raw` 不被改写、非法路径仍放过。
- 守卫：`node --test src/sync/merge-keyed.test.ts src/sync/plugin-removals.test.ts src/sync/patch-line-identity.test.ts` → 53 pass / 0 fail；`node --test src/sync/*.test.ts tests/sync-merge/*.test.ts` → 694 pass（2026-11-15 复审时数）。

## 脱敏剥空的 patch 行值会静默覆盖本机明文（issue #136，2026-11-13 修复）

**事故机理（复现脚本在主检出 `.tmp/repro-136.ts`，未提交）**：

1. 导出：`src/core/exporter.ts` 对结构化分区走 `scanAndRedact`，命中值被替换成 `REDACTED_PLACEHOLDER = ''`（`src/security/secret-scanner.ts:34`，**键与位置保留**）。patch 行的 `raw` 里 `promptApiKey: 'sk-…'` 因此变成 `promptApiKey: ''`——**与用户主动清空在字节上完全同形**。
2. 分析：`analyzeImport` 对 patch 行做整行比对（`src/adapters/plugins.ts`），本机非空 vs 备份空 → `Conflict`。
3. 落地：用户在差异确认里点「全部使用备份配置」= 逐项 `useImported`；`applyItem` 把整行 `raw` 写回目标层（`applyPatchChanges(...)`），`ok: true`、**零 warning** ⇒ 本机密钥被空串静默覆盖。
4. 合并通道更糟：`applyMergePlan` 曾用 `createImportPlan(zipPath, { strategy: 'replace', resolutions: {} })`——全局 replace 把叶级 `Conflict` 直接翻成 `Update` 落盘，未裁决项既没被拦下、也没出现在报告里。

**修复（A 写回守卫 / B 落地层 / C 载荷）**：

- **C 载荷可区分剥空与真空**：`PatchLine` 新增可选 `redactedPaths`（`src/schema/types.ts`）；导出侧 `sanitizeSectionData()`（`src/core/section-sanitize.ts:28`）在 `scanAndRedact` 之后调用 adapter 的可选 `annotateRedactions(sanitized, hits)`（`src/core/types.ts` 的 `ConfigAdapter.annotateRedactions`），plugins 实现（`src/adapters/plugins.ts:402`）把 `patch[i].<relPath>` 形式的命中归到第 i 行，写成行内相对路径（如 `raw.config.apiKey`，排序去重，**只给路径不给值**）。exporter 与 sync-engine 的 5 处脱敏全部改走同一函数（`src/core/exporter.ts:354`、`src/sync/sync-engine.ts:892/1046/1396/1513/1750`），保证 `hasLocalChanges` 与载荷同字节。**旧载荷缺该字段 = 位置未知 → 保守分支**。
- **A 写回层守卫**：`applyPatchSecretGuard()`（`src/core/patch-secret-guard.ts:133`）的判定——声明路径上「导入为空/缺失 + 本机同叶子非空」且**未经该行显式确认** ⇒ 换回本机值并计入 `kept`（报告文案含 patch 行 id 与字段路径、不含值，`src/adapters/plugins.ts:1159` 的 `adapter.patchSecretsKept`）；远端同叶子**真实非空** ⇒ 不保护，照常写入；`item.conflict?.resolution === 'useImported'` **且** `item.conflict.decidedBy === 'item'`（**计划项级**的显式确认；白名单判定，来源缺省=未确认）⇒ 放行清空并出 `adapter.patchSecretsCleared`；`Create`（本机无该行）⇒ 不拦。**本机现值读不出来 ⇒ 这一行拒绝写**（`readEffectivePatchLines` 把层读失败收进 `failures` 而不抛错，旧实现只看抛错，于是「有层读不出来」被当成「本机没有这一行」放行=零告警绕过守卫；现在 `failures` 非空即返回 `adapter.patchLocalReadFailed`（非致命 warning，零写入）。未声明 `redactedPaths` 时保守扫描「导入 `''` + 本机非空串」的叶子，同样保护。
- **B 落地层不再一律 replace**：`applyMergePlan`（`src/sync/sync-engine.ts:1934`）改为两趟计划——第一趟 `strategy: 'merge'` + 空 `resolutions` 探测计划项；只对「adapter ∈ 本轮 `autoApply` 分区（`MergeSectionResult.conflicts` 恒空，故分区裁决已覆盖叶级）」的 `Conflict` 补 `useImported` 再规划一次；仍无裁决的项原样留 `Conflict`（`planItemWritesTarget()`，`src/core/backup.ts:65` 据此不写、状态 `skipped`），并进 `ApplyReport.review`（`ReviewQueueItem`，只给 id/分区，不带值）与 `sync.mergeHeldConflicts` 告警。
- **自动同步不报「成功且零告警」**：`src/sync/autosync-scheduler.ts:743-744` 把 `applyReport.warnings` 与 `review` 里的分区收进 `downlinkWarnings`/`heldLeafSections`；四条终态分支（推送被冲突挡下、推送成功、纯下行 skipped、纯下行 success）都合并 held 分区进 `conflictedSections`，`degraded` 时 status 降为 `partial`、skipReason 归 `conflict`，并把 `warnings`/`heldSections` 透传到 `AutosyncRunResult` 与历史条目。

**回归确认（远端真实非空新值照常写入）**：`src/core/patch-secret-guard.test.ts` 的「声明路径 + 导入真实新值 → 不保护」与 `src/adapters/plugins.test.ts` 的守卫用例（`sk-REMOTE-REAL-136` 落盘且无 warning）同向钉住；`src/sync/sync-engine.test.ts` 既有「全部裁决 → 本机被写」「issue #127 会话连带工作区」两例在 B 改两趟计划后恢复通过（这正是「一刀 merge + 空 resolutions」会打坏的语义）。

**验收补丁：分区级裁决不得被当成「逐行确认」（2026-11-13 追加）**

B 的第二趟把「该分区已裁决」注入成 `useImported`，而 A 的守卫最初只看 `resolution === 'useImported'` ⇒ **分区级裁决被误当成人对这一行的确认**，同一条 #136 路径在合并落地（尤其自动同步的 autoApply，零 UI）上仍然抹密钥。实证（`appliedIds=['plugins']` + `applyItemResolution` 复算 + 守卫）：`confirmed=true` → `kept=[]`、`cleared=['raw.config.channels[0].promptApiKey']`、写入值 `''`。

修法定形：`ConflictDecision` 新增可选 `decidedBy?: 'item' | 'section'`（`src/core/types.ts`）——`src/core/conflict-decisions.ts` 里来自 `decisions.resolutions` 的 `useImported` 标 `'item'`；`src/sync/merge-apply-plan.ts` 第二趟注入的那些项在计划返回前标 `'section'`。守卫 `confirmed = resolution === 'useImported' && decidedBy === 'item'`（`src/adapters/plugins.ts`；**白名单**，缺省来源按未确认处理 —— 忘标注只会少清空、不会误清空；`src/routes/sync.ts` 的一键同步逐项决策显式标 `'item'`，因为那是人对该行的确认）。分区级裁决仍然**整行写下去**（远端 patch 改动照常落地），只是被剥空叶子保留本机值 + `adapter.patchSecretsKept` 告警 —— 既不抹密钥，也不会因为「不写」而每轮重复冲突。

**0.9.0 收尾前的三条收紧（先红后绿，已复验）**：①守卫改成白名单 `decidedBy === 'item'` —— 来源缺省按未确认处理（`src/adapters/plugins.test.ts`「来源缺省（未标注 decidedBy）按未确认处理」在 `!== 'section'` 下红于 `actual: '' / expected: 'sk-LOCAL-UNLABELED-136'`；`src/routes/sync.ts` 的一键同步逐项决策显式标 `'item'`，否则新白名单会误伤人对该行的确认）；②本机 patch 层读不出来 ⇒ 该行拒绝写、零写入（同文件「本机 patch 层读不出来 → 该行拒绝写」，旧实现红于 `applied.ok === true`）；③自动同步只把「叶级冲突被扣下」记成 `conflict`，纯下行告警另给 `warning`（`src/sync/autosync-scheduler.test.ts`「只有下行告警、没有叶级冲突 → partial(warning)」，旧实现红于 `actual: 'conflict' / expected: 'warning'`；客户端 `history-model.skipReasonKey('warning')` → `history.autosyncReasonWarning`，钉在 `src/client/sync/history-model.test.ts`）。

回归用例（先红后绿）：`src/adapters/plugins.test.ts`「分区级裁决（decidedBy: section）不算逐行确认 —— 剥空叶子保留本机、其余改动照常落地」在只加类型、未改守卫时失败于 `AssertionError: 分区级裁决不得清空被剥空叶子`，改守卫后通过；同文件「显式逐行确认（decidedBy: item）才允许真的写空」钉住反方向；`src/sync/sync-engine.test.ts`「分区级裁决注入的 useImported 必须标 decidedBy:section」钉住计划返回前的标注与两趟调用（`plans === 2`）。

**实测命令与关键输出**：

```text
node --test src/core/patch-secret-guard.test.ts      -> # pass 9   # fail 0
node --test src/adapters/plugins.test.ts             -> # pass 38  # fail 0
node --test tests/core/exporter.test.ts              -> # pass 15  # fail 0
node --test src/sync/sync-engine.test.ts             -> # pass 102 # fail 0
node --test src/sync/autosync-scheduler.test.ts      -> # pass 55  # fail 0
node --test src/client/sync/history-model.test.ts    -> # pass 20  # fail 0
npm test                                             -> ℹ tests 5611 ℹ pass 5609 ℹ fail 0 ℹ skipped 2
TEMP=.tmp/buildtmp TMP=.tmp/buildtmp npm run build    -> ✔ Build complete
node --test "tests/conformance/*.test.ts"             -> # pass 18  # fail 0
```

**守卫（一条一个测试，已全部落地）**：导出把字段名命中与值形状命中的路径都记进该行 `redactedPaths` 且干净行不带字段（`tests/core/exporter.test.ts` E-10）/ 命中归行忽略行外路径、不就地改原对象（`src/adapters/plugins.test.ts`）/ 守卫三分支（剥空保留本机 + warning 含行 id 与字段路径且不含值 / 真实新值照写 / 显式确认才清空）/ 旧载荷保守回落 / `Create` 不拦 / `validate` 拒绝非数组与空串元素、但**放行空数组**（＝无剥空位置，按缺省保守分支） / 叶级 Conflict 不被 replace 兜底且进 `review`+`warnings`（`src/sync/sync-engine.test.ts`）/ 自动同步叶级冲突 skip+warning+终态 `partial`（`src/sync/autosync-scheduler.test.ts`）。

## 待裁决无人可点 + 每 60 s 一撞：轮询被漏传的 `localCheck` 与从不落盘的冲突（2026-11-14 真机实测）

现场：用户看到备份与迁移页「最近活动」12 行全是橙色的「待裁决」，一分钟一条；页面上**没有任何入口**能处理它们，自动同步也一直不收敛。

- `sync-history.json` 200 条上限里 196 条是 `status:'partial' · skipReason:'conflict' · forced:true`，间隔精确 60 s（15:26:02Z → 18:37:15Z），error 原文每轮相同：「远端最新快照 `sync-f22bd1d4…` 与本地基线 `sync-442edd6e…` 不一致：本次推送未执行」。
- `sync-state.json` **没有 `pendingMerge` 字段** —— 自动同步撞冲突时 Phase B 被跳过（`src/sync/autosync-scheduler.ts` 的 reviewSections 分支），而 `pendingMerge` 只由 `applyMergeResolutions` 写：**冲突这件事从来没落过盘**，界面自然没有可挂入口的持久对象。徽章只是渲染态（`overviewActivity()` 把 `partial` 映射成 badge `pending`，条目本身没有 action 字段）。
- 每 60 s 一轮的原因：`remoteNew` 恒 true（远端 `sync-f22bd1d4` 永远比基线新，基线按设计不推进）+ `localDirty` 恒 true（本地 plugins 相对基线真的变了，远端 `plugins.json` 已 2.69 MB / 29 个插件 + localTarballs），于是每轮走完整合并 + 推送，被 `resolvePushBase()` 以「远端已推进」挡下 ⇒ 记一条 `partial/conflict`，永不收敛。
- **真缺陷（P0）**：预检对轮询关掉本地导出（`localCheck: opts.reason !== 'remote-poll'`），但取锁后锁内重跑 `detectPhase` **漏传该开关** ⇒ 每 60 s 仍重算 10 个分区的导出，其中 plugins 为每个 `file:` 插件重跑 `npm pack` 再 base64 进 `localTarballs`（单个 210 MB 插件 44.7 s，一轮几十秒）。这就是「机器一直很忙」的实测来源。

修法（三件，缺一件就会换个姿势坏）：

1. **P0**：锁内重跑与预检传同一个 `localCheck`（`src/sync/autosync-scheduler.ts` 的 `releaseLock === null ? preflight : await this.detectPhase(..., { localCheck: opts.reason !== 'remote-poll' })`）。守卫：`autosync-scheduler.test.ts` 的「P0 回归：reason=remote-poll + 取到锁 → 锁内重跑也不得再跑本地全量导出」(`localCalls === 0`) 与反向控制（其它触发原因预检与锁内各一次 = 2）。
2. **P1**：同一种冲突连着出现**只留一条**历史。签名 = 通道 + status + direction + skipReason + 排序后的 conflictedSections/appliedSections + error（`src/sync/autosync-repeat.ts` 的 `repeatHistorySignature()`）；`success`/`failed` 与带 `pushedSnapshotId`/`pulledSnapshotId` 的轮次**恒返回 null**（真推进必须逐条留痕，空轮逐条记录是 2026-11-09 就定下的可见性）。去重时仍刷新 `lastRunAt/lastRunStatus/lastRunSkipCount` 与 `lastRunHistoryId`（保留上一条真实 id）。守卫：连续三轮同一冲突 → `getEntries().length === 1`，换一句 error → 2；成功/失败轮照旧逐条。
3. **P2**：冲突也落盘。`SyncEngine.recordPendingMerge()`（实现下沉到 `src/sync/pending-merge.ts`，只做纯状态写入：不构造 `SyncApplyPlan`、不碰本机配置、不动祖先副本）取 `lastMergedRemoteSnapshotId`，远端 id 未知或分区为空 → 不写（没有远端 id 的待裁决会每轮重置 `since`，界面永远说不清挂了多久）；推送成功侧 `recordBaseline` 带 `pendingMerge: null` 收口。`/sync/status` 只回 `{ sections, since }`，**绝不回 `remoteSnapshotId`**；首页「待裁决」行整行是 `<button>`，点击经 `src/client/sync/merge-request.ts` 的一次性信号跳到同步页并拉起 `runSyncSmart()`（信号不进 run-store：否则要进持久化白名单、旧存档迁移与刷新重放都会出问题）。
4. **口径**：只做 P1 不做 P2 = 安静地卡住（历史不再刷，但用户依然无处可点）；只做 P2 不做 P1 = 入口有了，历史仍被同一句话占满。

## 未裁决冲突的分区被自动推送一路压小（issue #146，2026-11-15 真机 + 本地复现）

现场：git 通道 + autosync（interval 60m / realtime true / remoteCheckMs 300000 / conflictPolicy `ask`），两台机
deviceId 不同；34 条快照历史里 `plugins/plugins.json` 被反复压小（30 → 28 → 26），且没有任何一步报错。

- 成因是两处叠加：下行侧 #145 已修的门控只保证「冲突分区不写本地」；**推送侧不认待裁决** ——
  `pushTargets()` 只按 `sections` 挑分区，于是冲突分区每轮照旧导出本机版本上行，把远端那份覆盖成更小的一份。
- 判据：「仍在等裁决」的唯一事实源是 `pendingMerge.sections`（不是本轮 merge 结果，也不是基线 hash）。
  推送目标 = 全量 −（调用方点名 ∪ 磁盘 `pendingMerge.sections`），实现只有一处：
  `src/sync/push-skip.ts` 的 `resolveHeldSections()`；`force` 不扣（强推就是明确覆盖），`skipSections` **不传**才不扣
  （手动推送照旧）—— 传空数组也照样按磁盘待裁决扣：自动同步本轮没判出新冲突时同样要传，否则别的分区一有改动
  就把上一轮的待裁决推上去（这条是 2026-11-15 代码审查发现并补的）。
- 全扣下必须零副作用：`{ ok:true, snapshotId:'', sections:[], skipped:'all-conflicted' }` —— 不 upload、不建目录、
  不改基线、不动 `pendingMerge`；且必须放在 `resolvePushBase()` **之后**：远端已推进时仍要如实报 `conflict:true`，
  不能被「全扣下」吞成「成功」。
- 部分扣下：基线只记已推分区；`pendingMerge.sections` 只剔除已推分区，`since` 原样保留（同一批待裁决保留首次时间）。
- `pendingMerge.sections` 写入取**并集**（同一远端快照上）：每轮上报的只是「本轮查出来的那部分」冲突，替换语义会
  让上一轮的分区凭空消失，下一轮该分区若判无冲突就整分区上行 —— 正是本轮事故的成因链（2026-11-15 审查补充）。
  剔除只发生在「真推上去了」（`pendingMergeAfterPush` 按已推分区剔 / 全裁决完时置 `null`）。
- 调度器顺序：`heldUp`（本轮分区级冲突 ∪ 叶级扣下）必须在 `push()` **之前**落盘 —— 引擎推送成功时只在
  **已有记录**上保留 `since`，推送后再写会按 `lastMergedRemoteSnapshotId` 重算、抹掉首次时间；`pendingRecorded`
  守卫同时避免冲突分支再写一次。
- `conflictPolicy='local'` 的 force 判据必须包含磁盘存量（issue #146 F9，2026-11-15 审查发现）：只按本轮
  `conflicted.length` 判定时，存量待裁决 + 本轮远端无变化 ⇒ `conflicted=0` ⇒ 不 force，同时 `heldUp=[]` 让引擎从磁盘
  扣下 ⇒ 既不推也不报错，永远「成功空转」，用户切了「本机优先」却对存量无效。判据改为「本轮冲突 + 磁盘
  `pendingMerge.sections` 条数」，只在策略为 local 时读一次盘（读失败按 0，退回只扣不推）；首轮 / 远端有新快照
  仍降级 ask。消解存量时台账落 `conflict-kept-local` + `partial` + 点名分区，用户能看出「本机覆盖了谁」。
  守卫：`src/sync/autosync-scheduler.test.ts`（纯判定三条 + 端到端一条：只剩存量也 force、跳过码与告警齐全）。
- 读盘失败不得抹掉待裁决：`pendingMergeAfterPush()` 读不到返回 `undefined`（`recordBaseline` 只在 `null` 时删字段）；
  返回 `null` 等于静默丢弃待裁决记录。
- 界面/工具面：`skipped:'all-conflicted'` 一律渲染成「未推送任何分区」，绝不显示成「已推送」（`sync-view.ts` 的
  headline 不插值 `sections`——该分支恒为空数组）。
- 守卫：`src/sync/push-skip.test.ts`（缺省不扣 / 部分扣下 / 全扣下零副作用 / 未点名仍扣 / force 不扣 /
  预览同口径 / 读失败只扣点名且保留待裁决）。

## 上一轮未落地的分区不再上行 + 恢复时安装开关（#152 / #154 / #155，2026-11-25 实测 + 变异验证）

现场（issue #155）：恢复只装上一部分插件时，未生效项是**刻意非致命**的 `warning`，分区仍被整块记成 applied。没有任何地方
记住「这一块没真的落地」⇒ 下一轮推送照旧把本机不完整状态推回远端：真机 `plugins` 21 个只装上 18 个，远端被压成 18，
随后来回横跳。判定「哪些项没生效」的唯一来源是 `ImportIneffectiveItem.sectionId`（真分区 id）；`adapter` 是展示串
（插件项取到 `'plugin'`，不是 `'plugins'`），`sectionId: 'plugin'` 全仓零命中。

**三条探针结论**（Round 2/3，`audit-s3` 与 `audit-s3-r2` 记录）

1. **整轮只因未落地被扣下，机器码必须是 `all-unlanded`**。修复前探针 `PROBE-P9` 把这种局面落进 `all-conflicted`，
   界面于是说「仍待冲突裁决」—— 用户会去找一个并不存在的冲突。现在 `skipped` 按**唯一来源**分档：
   `heldConflicted.length === 0 && heldUnlanded.length > 0 ⇒ 'all-unlanded'`，其余（真冲突、混合、纯点名）仍
   `'all-conflicted'`（客户端只有两档文案）。用例 `unlanded-all: 整轮只因 unlanded 被扣下 ⇒ skipped:all-unlanded（不是 all-conflicted）`、
   `all-unlanded-despite-named`；自动同步侧另落 `skipReason`，`all-unlanded` 与 `unlanded`（部分扣下）分开记。
2. **纯未落地 + 另一分区确有改动 ⇒ 整轮 `ok:false`/`conflict:true`，零远端写入**。修复前探针
   `PROBE-P10 {"ok":true,"remoteCount":2,"pluginsEqualsRemote":true}`：零待裁决冲突时也建出隔离快照并**上传**，
   远端快照数变成 2、且远端 `plugins` 与上传后的本机状态一致。当时 `unlandedDroppedByUpload()` 在上传前比对「远端该分区 hash ≠ 本机基线」⇒ 整轮拒绝：
   `{ ok:false, snapshotId:'', sections:[], conflict:true, message }`，不 upload、不改基线；审计复核 `remoteWrites:0`。
   **#158（2026-11-30）改口径**：同一条守卫现在回 `ok:true` + `snapshotId:''` + `skipped:'unlanded-dropped'`、不置 `conflict`
   （理由见下面第 4 条：`ok:false` 会把「按设计扣下」显示成「推送失败」/记成通道故障）。零上传与不动基线不变。
   用例 `unlanded-only-not-isolated-strict`、`unlanded-dropped-preview-parity`。
3. **预览与实推同一口径、同一句 message**。修复前守卫只在 `push` 里，`previewPush()` 仍报「将推送 N 个」（`AUD-S3R2-2`，
   违反 #146 的不变量）。现在两条路径共用 `push-skip.ts` 的判定，预览与实推同排程、同 `message`；`unlanded-dropped-preview-parity`
   在变异下（只加 push 不加预览）变红。
4. **未落地守卫需要两个出口与自己的状态位**（issue #158，2026-11-30 实测）。修复前 `if (unlandedGuard.message !== undefined) return { …, conflict:true }`
   是**无条件**的：`force:true` 推不动、隔离轮（载荷已把远端那份带回来）也被再拦一次，而状态位借的是 `conflict`
   ⇒ 界面上报「待冲突裁决」、自动同步记 `failed` 并累加连续失败。现在：`skipped:'unlanded-dropped'`（`conflict` 不置位），
   出口判据只有 `unlandedGuardExempt({ force, carriedOver })` 一处，`carriedOver` 由 `remoteCarryOverSnapshotId()`
   在 push 与 previewPush **共用**（`#146` 的「预览说拦、实推放行」）。三条用例：`unlanded-guard-own-status`、
   `unlanded-guard-force-exempt`（并断言 `sync.pushForceDroppedUnlanded` 与 `sync.pushForceOverEncryptedRemote` 两条告警都在）、
   `unlanded-guard-skip-when-isolating`、`unlanded-guard-force-preserves-plain`；调度器侧 `unlanded-dropped-skip-reason` 钉住
   「skipped/partial + 同码 skipReason + 连续失败不涨 + 不发通知」。
   **状态位为什么是 `ok:true`**：`snapshotId:''` + `sections:[]` 与 `all-unlanded` 完全同形（仓库口径：一个分区都没上行 = 成功但跳过）。
   落成 `ok:false` 时实测副作用是：手动推送回执只显示「推送失败」（`SyncPanel` 的 `!ok` 分支），自动同步落 `failed` 并累加连续失败、
   按门槛发通知 —— 三处都把「重新合并即可」说成「同步坏了」。
4.1 **出口判据不能用 `heldConflicted.length > 0`**（同上实测）：前置检测通过的那一轮**不走隔离**，按冲突数放行等于把守卫悄悄关掉。
   只有「真的把远端那份带进来了」（前缀失败 + `pendingMerge` 命中 + 有远端新副本）才算出口。
4.2 **加密通道维持拒绝，不降级成告警**（票面方案被否）：`remoteCarriesButUnreadable` 靠 `manifest.sectionIds` 在密文状态下
   仍判得出「远端清单里有、明文取不到」，降级会让「最新副本被抹掉」只剩一行字；用户的显式覆盖走 `force`，损失由两条告警披露。
4.3 **出口判据的第二来源是隔离轮本身**（`conflictsIntoIsolatingRound`，与 `remoteCarryOverSnapshotId` 一起并成 `carryOverFromRemoteId`）：
   前置闸门报冲突 + `pendingMerge` 指向最新快照时，`buildConflictIsolatedSnapshot` 会把远端缺的分区整份填回，未落地分区也在其中。
   预览不跑前置闸门 ⇒ 只复刻「远端与基线分叉」这一个来源。残留差异只在「硬扣下 + 隔离轮」：明文下能沿用的分区不会硬扣
   （G-35 走 preserve），硬扣只剩被 `PRESERVE_EXCLUDED` 排除的 `sessions`，而加密通道又进不了隔离轮 ⇒ 现实里不可达，
   故不为预览增加一次前置闸门调用（每次打开面板都会多读一次状态）；`unlanded-guard-skip-when-isolating` 钉的是
   「明文沿用 + 预览/实推同口径」，不是豁免分支本身。
4.4 夹具坑：**`mcp` 是 `platformSpecific`**，拿它当「本轮真推的分区」会让 targets 归零、整轮走 `all-conflicted` 早退
   （`分区 mcp 非可移植类型（或不存在），已跳过，不参与同步`）；隔离轮用例改用 portable 的 `agentInstructions`（`$DSH_HOME/AGENTS.md`）。

**`heldConflicted` 与 `heldUnlanded` 必须分源**（`AUD-S3-1` / `AUD-S3R2-1`）

`HeldSections{held, conflicted, unlanded, unlandedOnly}`、`PushTargets{targets, held, heldConflicted, heldUnlanded}`，
其中 `held = 点名 ∪ conflicted ∪ unlanded` 只用于**减集**，`heldUnlanded = held ∩ unlanded`。三个消费方
（`canIsolate` / `carryOverFromRemoteId` / `buildConflictIsolatedSnapshot({ held })`）只吃 `heldConflicted`，因为
「远端有别人改过、等我裁决」与「本机上次没装完」是两件事：把并集直接喂进去，等于允许用一张隔离快照把未落地的
本机状态**上传**（就是 `PROBE-P10` 那条）。这条边界有覆盖陷阱：`AUD-S3R2-1` 实测把三判据退回 `held` 后
`unlanded-only-not-isolated` 仍然全绿 —— 真正挡枪的是上传前守卫，那条用例对判据零覆盖。因此补了
`unlanded-only-not-isolated-strict: 守卫静默的局面里，唯一能拦住上传的是「隔离只认冲突类」这条判据`，
它在变异下的红点是「`ok` 应为 `false`」，即未修时真会上传。

**恢复时安装开关（`installPlugins`，缺省开）**

- 缺省方向：`sync-engine.ts` 的 `this.installPlugins = opts.installPlugins !== false`（缺字段 ⇒ 开），客户端
  `selection?.installPlugins ?? true`；旧 `sync-selection.json` 不会因为缺字段被读成 `false`。
- 关掉只摘 npm 通道：`plugin-removals.ts` 的 `gatePluginInstalls()` 把插件分区的 `Install`/`Update` 改判 `Skip`
  —— 用例 `install-switch-skips-npm` 断言 `install` 调用次数 **0**（探针原文见计划 §9），`install-switch-skips-npm-apply-items`
  覆盖 apply-items 路径。
- 仍然真写的东西：`patch:<lineId>`（`install-switch-keeps-patch-line`）、`plugins:pnpm-workspace`（`install-switch-keeps-pnpm-workspace`）；
  bundlesOnly 项照样 `declareHostBundle` 写 `dsh.profile.bundles`，且**不**计入 `skipped`（`install-switch-declares-bundles-only`）。
- `skipped` 的口径是「本轮未写入项的全集」（含 no-op，计划 D-7）。**两条应用路径的返回形状目前不同，别再当成同形**：
  `applyMergePlan`（`/sync/apply-merge`）回 `SkippedApplyItem[]` —— `itemId`/`adapter`/`sectionId` 三字段，
  `sectionId` 必须是真分区 `'plugins'` 而非展示串 `'plugin'`（`install-switch-report-skipped` 钉住）；
  `applyItems`（`/sync/apply-items`）目前仍回 `string[]`（历史形状，元素直接是 itemId；宿主侧统一成对象数组留作后续 ——
  `sync-engine.ts` 正卡在体量棘轮上限、零余量，所以本轮不在宿主侧动形状）。客户端不赌形状：
  `src/client/sync/apply-skipped.ts` 的 `normalizeApplySkipped()` 一处归一两形（缺 `sectionId` 不补默认值）。
  **归因只认 `plugin:` 前缀**：`Skip` 还来自凭据同值（`credential-plan.ts:37`）、保留本机
  （`conflict-decisions.ts:21`）、会话裁决（`session-verdict-plan.ts:48`）等非插件来源，所以结果区显示两个数 ——
  `n` = 未写入全集、`m` = 其中 id 带 `plugin:` 前缀的 npm 插件项（判据与宿主 `PLUGIN_NPM_ITEM_PREFIX` 同源，
  不数 `sectionId`：旧形没有该字段）；`m > 0` 才说「其中 M 个插件未安装」，`m === 0` 只说「N 项未写入」，
  `n === 0` 整行不渲染（`apply-skipped-visible-count` / `apply-skipped-no-section-default` /
  `apply-skipped-copy` 钉住，含「`m === 0` 渲染串不得含『插件』」的反向断言；`ADV-3`）。
- 同一份形状里另有两条判据仍然成立：「跳过与 `ineffective` 互斥」以及「没装东西就不产生 `needsRestart`」。
  开关打开时安装成功即 `needsRestart` 为真，开关关 + 零安装不得报重启 —— 判据单一来源 `planItemsNeedRestart()`
  （`analyzer.ts`），`install-switch-skips-npm-apply-items` 在变异下真红
  （`AUD-R4-1`：改前 gate 只改 items、种子仍按未 gate 的 Install 计数，假重启信号）。

**变异验证记录**（照实记，未跑的组合不写）

| 把哪条判据改回旧样 | 变红的用例 | 红点含义 |
|---|---|---|
| 三判据退回 `held`（隔离/继承吃并集） | `unlanded-only-not-isolated-strict` | `ok` 应为 `false` —— 未修时真会把未落地状态上传 |
| 守卫只加在 `push`、不加在 `previewPush` | `unlanded-dropped-preview-parity` | 未修时预览仍报「将推送 N 个」 |
| gate 只改 items、`needsRestart` 仍取未 gate 的 Install 计数 | `install-switch-skips-npm-apply-items` | 开关关 + 零安装仍发假重启信号 |

对照：`unlanded-only-not-isolated` 在上述第一条变异下**不再**变红（它挡的是另一层），所以它不能单独作为该判据的守卫。

## 分区选择请求的输入契约：两个插件开关只接受 boolean（ADV-4，2026-11-26）

现场（`.tmp/adv1/install-switch-probe.mjs` 直连 `POST /sync/selection`）：`installPlugins` 传
`"false"` / `null` / `0` / `{}` / `"yes"` / `[]` 六种非 boolean **全部 200 且落盘成 `true`**，响应体还**不含**这两个字段
—— 调用方既没被告知输入非法，也无法自证落盘结果。同一路由是整体覆盖写，直连 API 只传 `{installPlugins:false}`
会把 `deletePlugins`/`sections`/`sessionsLimit`/`encrypt` 一起重置。缺省方向是「开」，于是任何类型错都被读成「开」：
这是「静默变开」，不是「静默变关」。

**路由层（`src/routes/sync.ts`）**：两个开关只接受 JSON boolean；其余任何类型在**任何凭据写入与写盘之前**回 400，
`{ error, code }` 带机器码。缺字段仍按各自缺省 —— 方向相反，所以解析**各写一份**助手，不共用。

| 请求体 `installPlugins` | 状态码 | 落盘 | 响应回显 |
|---|---|---|---|
| 缺字段（旧客户端不传） | 200 | `true`（开，= 改造前行为） | `true` |
| `true` | 200 | `true` | `true` |
| `false` | 200 | `false` | `false` |
| `"false"` / `"yes"` / `null` / `0` / `{}` / `[]` 及其它任何类型 | 400 `invalid-install-plugins` | **不写** | — |

| 请求体 `deletePlugins` | 状态码 | 落盘 | 响应回显 |
|---|---|---|---|
| 缺字段（旧客户端不传） | 200 | `false`（关，破坏性开关不默认开） | `false` |
| `true` | 200 | `true` | `true` |
| `false` | 200 | `false` | `false` |
| `"false"` / `"yes"` / `null` / `0` / `{}` / `[]` 及其它任何类型 | 400 `invalid-delete-plugins` | **不写** | — |

响应体同时回显 `installPlugins` 与 `deletePlugins`（与落盘同值），调用方不必再发一次 GET 自证。守卫：
`src/routes/sync.test.ts` 的 `selection-install-plugins-type-guard`（六种非法值 + 三个合法/缺省方向 + 400 后盘面未变）
与 `selection-response-echo-switches`（响应两字段与落盘一致）。变异：把 400 分支去掉（非 boolean 按旧逻辑落盘）⇒
`selection-install-plugins-type-guard` 变红。

**文件层（`sync-selection.json`，`parseChannelSelection`）**：遇到非 boolean **静默按未设置处理**（落缺省），
不按开/关猜 —— 文件可能是手工编辑或跨版本写入，猜方向等于替用户做决定；严格类型判定只在路由层。这条容错
**不产生告警**：仓内没有现成的文件层 warning 通道，为它新造一条属于扩范围，所以成因只记录在本节（`"yes"` / `1`
这类坏值读出来就是缺省值，界面看不出差别；怀疑时对 `sync-selection.json` 本身和路由层 400 反查）。

**整体覆盖语义（既有契约，未改）**：`POST /sync/selection` 是**整体覆盖写** —— 请求体缺哪个字段，落盘就用该字段的
缺省值（`mode` 缺省 default、`sections` 缺省空、`sessionsLimit` 归一化缺省、`encrypt`/`includeSecrets` 缺省关、
两个插件开关按上表方向）。真实 UI 恒发全量（`buildSelectionRequest` 拼全字段），所以界面走不到这条；直连 API 只传
单个字段会重置其余开关。本次只补文档，不改写语义。

## 推送沿用远端副本：为什么 `sessions` 必须排除（ADV-15 / ADV-16，2026-11-29）

**现场**：`push()` 上传的快照只装本轮**导出成功**的分区。某分区这轮读不出（EACCES、磁盘满、体积闸门）或被扣下
（未裁决冲突 / 未落地 / 显式 skip）时，上传一份不含它的快照就等于删掉远端那份备份。既有两道守卫
（`sync.pushSkipUnlandedDropped` / `sync.pushExportFailedDropped`）对此一律**整轮拒绝**：安全，但一处读权限坏掉就让
自动同步永久卡死（计划 §11.1 的成因叙述；本轮**没有**在真机上复现这条链路，见文末限制）。

本轮把这条缺口改成三档：**能沿用就沿用**（远端带着明文副本 ⇒ 填回快照，G-35）→ **沿不了才拒**（密文 / 明文取不到 ⇒
保持整轮拒绝 + 两条出路）→ **显式窄化照旧不沿用，但必须报数**（G-36）。契约条款见
`docs/contracts/sync-channel-v1.md` §7.3.1、§7.4、§7.5、§7.7。

### 判据一：远端那份「看得见」与「取得到明文」是不是同一件事

| 远端快照形态 | `manifest.sectionIds` | `meta.sections` | 结果 |
|---|---|---|---|
| 明文快照，带着该分区 | 含 | 含（有 hash 与内容） | ✅ 沿用远端原样副本 |
| 明文快照，没有该分区 | 不含 | 不含 | 放行：没有可丢的东西（首推不拦） |
| 密文快照 | **含**（推送侧对密文也写清单） | 空对象 | ❌ 沿不了 ⇒ 整轮拒绝 `sync.pushPreserveFailed` |

所以明文判据**只认 `meta.sections` 的键**（由 `computeSnapshotMeta` 在明文载荷上算出），**刻意不看 `manifest.sectionIds`**。
拿清单当判据会认为「远端有明文副本」，然后下载到密文 —— 这正是 ADV-12 的第二条回归用例
（`src/sync/sync-attachments-preserve.test.ts` 的 `ADV-16：导不出 + 远端清单不可见 ⇒ 仍然整轮拒绝（不靠 manifest.sectionIds 猜明文）`）。

「看不见」不等于「没有」：清单写着而明文取不到的分区，被上传抹掉的风险与「远端有明文副本」完全一样，只是补不回来 ⇒ 退回
整轮拒绝。仅当**本机基线也带着该分区**时才算进来（基线是「这台机器曾经推过或拉过它」的证据；全新机器的首次同步不该被拦）。

### 判据二：哪些缺席原因才允许沿用

| 分区这轮为什么不在载荷里 | 进沿用候选 | 理由 |
|---|---|---|
| 未落地 `heldUnlanded`（含正在应用） | ✅ | 缺席是**事故**，补回远端副本正是目的 |
| 导不出 `failed` | ✅ | 同上 |
| 显式 `skipSections` | ❌（只进窄化报数的 `blocked`） | 缺席是用户**有意**的 |
| `pendingMerge.sections` 待裁决 | ❌ | 塞回远端副本会违反 §7.3「未裁决分区绝不上行」 |
| `sessions` | ❌ **恒排除** | 见下节：台账会把对端单元误判成本机删除 |

**`sessions` 为什么是安全不变量**：会话簿记把 `sessionUnits` 写成「本机这轮实际读出的单元集」
（`computeSessionBookkeeping` → `planSessionBookkeeping`），`nextSessionTombstones(previousUnits, localUnits)` 随后按
「上次推过、本机这次没有」判**本机删除**。一旦把对端的 sessions 副本当成本轮推送载荷记进台账，下一轮就会把对端独有的单元判成
本机删除 ⇒ 墓碑上行 ⇒ 别的设备删掉那些对话。宁可让 `sessions` 继续走整轮拒绝（修权限即可），也不碰这条台账；实现上用
`PRESERVE_EXCLUDED = new Set(['sessions'])` 而不是逐处 `!== 'sessions'`，避免这条判据被顺手改掉。

### 沿用 ≠ 合并：基线不动、`pushedSections` 不含

| 事实 | 实现处的唯一判据 |
|---|---|
| 快照里带着该分区 | `snapshotSectionIds = Object.keys(snapshotPlainSections)`（含沿用的） |
| 本机基线**不**推进该分区 hash | `recordBaseline(id, pushedLocalSections, …)` 的入参是「本机真推」那批 |
| 报告 `sections` 不含它 | `pushedSections = Object.keys(pushedLocalSections)` |
| 下一轮仍会被当「本机有改动」 | 基线 hash 未变 ⇒ `hasLocalChanges` 仍为真 ⇒ 修好后照常真推 |
| 沿用的副本可能仍是远端那一版（≠ 本机基线） | 文档与报告都必须这么讲，不得声称「已同步」 |

填充纪律：只写快照里还没有的键（本机这一轮导出的分区永远优先）；填不上、且该分区在软集（`guarded`）里 ⇒ 整轮拒绝，
绝不把「少了一块」的快照落进远端历史。成本：只有真有待填分区才下载，**至多 1 次**，上一轮 merge 的同一份
（`cached.id === latestMeta.id`）直接复用。

### 实测数字（2026-11-29，本机，Windows）

| 命令 | 结果 |
|---|---|
| `node --test src/sync/*.test.ts` | **953** tests / 953 pass / 0 fail / 0 skipped（24.4 s，exit 0） |
| `node --test src/client/sync/*.test.ts` | **294** / 294 pass / 0 fail（4.6 s，exit 0） |
| `npm test` | **6920** / 6916 pass / **4 skipped** / 0 fail（267.8 s，exit 0） |

新增用例（全部在上述数字内）：

| 文件 | 条数 | 钉住什么 |
|---|---|---|
| `src/sync/sync-attachments-preserve.test.ts` | 7 | held + 明文 ⇒ 沿用且基线不动；held + 加密 ⇒ 整轮拒绝 + 两条出路；EACCES + 明文 ⇒ 沿用；EACCES + 清单不可见 ⇒ 仍拒；`opts.sections` 窄化 ⇒ `droppedRemoteSections` + 报数文案；远端没有该分区 ⇒ 不沿用不告警（首推不被阻断）；一次推送**至多 1 次** download |
| `src/sync/sync-push-preview-preserve.test.ts` | 3 | 预览行 `preserved:true` / `changed:false` / `sizeBytes:0` 与 push 报告同一份事实；窄化报数与 push 报告**逐字一致**；清单不可见时预览同样整轮拒绝（不留「预览能过、push 被拒」的错位） |
| `src/client/sync/sync-push-preserve-view.test.ts` | 8 | 沿用行不报体积、不算本轮改动、走独立徽章键且优先于 `changed`；窄化提示念显示名并说清「历史快照仍在」；缺省回落裸 id；空字段提示恒空；三个早退分支都带空 hint；zh/en 字典齐备；组件只渲染字段、不写文案 |

**变异（预期，本轮未实跑）**：把 `preservableFromRemote()` 的判据从 `meta.sections[sid] !== undefined` 换成
`manifest.sectionIds.includes(sid)` ⇒ 「清单不可见 ⇒ 仍拒（不靠 manifest.sectionIds 猜明文）」应变红（会认为密文远端可取明文，
随后下载到密文）；把 `pushedSections = Object.keys(pushedLocalSections)` 换成快照键 ⇒ 首条用例的
`report.sections.includes('attachments') === false` 应变红（沿用被当成真推）。只删 `manifest.encrypted === true` 那行**不会**让用例变红
（密文快照的 `meta.sections` 本就为空，`meta.sections[sid] !== undefined` 已经拦住）—— 这也是「判据只认明文 hash 表」的好处。

### 限制与缺口（诚实登记）

1. **无真机**：没有真实 WebDAV / S3 / git 远端，也没有在真机上制造「读权限坏掉」的完整链路；上述用例跑的是
   temp home + fake transport（注入 `listRecursive` 抛 EACCES）。真机上「修好权限后下一轮照常推过去」的时序**未验证**。
2. **界面未真机验证**：客户端只有纯函数与渲染契约测试（行状态键、体积口径、文案归属），没在真实界面点开推送预览核对视觉。
3. **`sessions` 排除缺独立用例**：目前只有 `PRESERVE_EXCLUDED` 与 `src/sync/preserve-remote.ts` 的文件头纪律，没有一条
   断言 `preservableFromRemote('sessions', meta) === false` 的用例。建议补一条纯函数用例（本轮任务只改文档，未加测试）。
4. **4 skipped 未逐条核对**：全量套件里那 4 条是既有环境条件跳过（外部来源目录缺失 / 能力探测一类），与本节改动无关，
   但本节没有逐条点名。

## 同步页两个「说不出话」的现场：423 被说成「无效的 JSON 响应」、工作副本读不出却只剩标签（2026-12-12 真机）

**规则判据（按本次结论回写口径）**：客户端的「非 2xx」处理**不许**把宿主的
`{error, code}` 结构化拒绝降级成「无效的 JSON 响应」——那等于把「谁占着锁」这一句可操作信息丢掉；
详情弹窗**不许**把状态标签当事实数据（读不出时 path / origin 两行填同一句「读不出工作副本状态」）。

**现场一（423）**：用户首次进同步页点「从远端合并到本机」，toast 只有
「v2 未执行：HTTP 423：无效的 JSON 响应」。宿主把这次拒绝正常写成 `423 {error, code:'mutation-locked'}`
（`src/routes/kit.ts` 的 `writeMutationError`），客户端 `syncV2Answer` 只认 `available` 布尔，
于是这条**有原因、有机器码**的应答被降级成 `error.httpInvalidJson`。

**根因（不是客户端互撞）**：

- 一次点击只发一条 `POST /sync/v2/run`（`sync-entry.ts` 的 `runV2SyncAndClassify`）；
  同屏的 `/sync/status`、`/sync/v2/diff` 都是不过写入门（`probeOrFail` / `runDataPlane`）的只读请求，
  不会先占 GLOBAL 锁 ⇒ 「同一动作两条请求争同一把锁」不成立。
- 锁被**别项写操作**占着，日志逐条点名：`mutation lock blocked: op=sync-v2-run reason=locked detail=owner op=autosync pid=1876 (heartbeat fresh)`（2026-12-06）、
  `op=sync-push … owner op=autosync`（2026-12-06）、`op=ui-prefs … owner op=autosync`（多次）。
- 当场采样（23:22–23:23）：`~/.dsh/dsh-config-manager/locks/environment.lock` 记
  `op:"sync-push"`、`pid:7676`（就是当时的 DSH web 宿主），heartbeat `seq` 从 43 一路刷到 68
  （持有者确实活着，不是残留锁），持有约 73 s 后才释放；同一时刻 `Get-Process git` 为空
  —— 那段时间它没有在跑 git，而是卡在别的 await 上。
- 因此写入门是**非阻塞**的（`runWithMutationLock` 拿不到即抛），任何一次「另一项写操作正在跑」
  的窗口里点合并都会立刻 423；用户侧唯一能避免这件事的办法是知道**为什么被挡、等谁结束**。

**现场二（工作副本读不出）**：`GET /sync/status` 的 `workDir` 在自检失败时是 `{ error }`
（没有 `facts`），而 `WorkDirCard` 只判 `workDir === undefined`，于是弹窗落进事实网格，
路径与 origin 两行都渲染成 `workdir.unknown`。自检本身就是有界排队
（`INSPECT_WORKDIR_LOCK_TIMEOUT_MS = 1500`，拿不到工作副本锁 → `sync.git.workdirBusy`），
所以「读不出」有一条真实原因可显示，修前却一个字都没显示。

**修复**：

1. `src/client/sync/sync-api.ts`：`syncV2Answer` 改成结构化优先 —— 非 2xx 且体是 `{error, code}`
   时按码给原因（原因逐字取宿主文案，再过 `redact`），并附「环境」页出口指引；
   HTML 兜底页 / 空体 / 2xx 里的陌生 JSON 仍判 `error.httpInvalidJson`（真·反代页不是业务拒绝）。
   `previewDiff` 同口径：结构化拒绝归 `request-failed`，不再冒充 `shape-mismatch`。
2. `src/ui/sync-settings-view.ts` 新增 `workdirDetail`：`facts` / `unreadable(原因)` / `null` 三支；
   `src/client/sync/WorkDirCard.tsx` 读不出时只渲染原因 + 出口（含「重试探测」按钮），不再伪造两行。
3. 文案：`error.mutationLockedHint` / `error.transactionRecoveryHint`（`src/ui/i18n.ts`）、
   `workdir.reason` / `workdir.unreadableHint` / `workdir.retryProbe`（`src/client/sync/sync-locales.ts`）。

**验证**：`npm run typecheck` 0；`node --test src/client/sync/sync-api.test.ts` 45 pass
（新增 S-42…S-47：423 锁拒绝说原因、事务未收敛指事故恢复、HTML 兜底页仍 httpInvalidJson、空体仍 httpInvalidJson、
2xx 陌生 JSON 不冒充业务拒绝、diff 423 归 request-failed）；`src/ui/sync-settings-view.test.ts` 44 pass
（新增 `workdirDetail` 一支）；`src/client/sync/*.test.ts` 365 pass；`npm run build` 0；
`src/client/bundle-selfcontained.test.ts` 1 pass。

**未做 / 已知缺口**：

1. 宿主 `writeMutationError` 仍把 423 家族压成单一 `mutation-locked`
   （`docs/audits/architecture-invariants-audit.md` 的 INV-ERROR-002）：客户端只能给「锁 / 安全模式 / 残留锁」
   共用的指引。逐值区分要改 `routes/kit.ts`，与在飞改动同文件，本轮不动。
2. 长持有者的身份只有日志（`op=… pid=…` 进 `host.log.warn`），界面拿不到「谁占着锁」，只能引导用户稍后重试。
3. 全量 `npm test` 有一条**与本次无关**的既有失败：`src/client/common/primitives/section-title-action.test.ts`
   的 P-05（恢复页 SectionTitle action 槽）——工作区里 `src/client/recovery/RecoveryPanel.tsx` 是他人未提交改动
   （HEAD 该文件含 3 处 `SectionTitle`，工作区版本 0 处），本轮不碰。

## v2 R1 收口：四条「不报错但做错事」的缺陷与证据（2026-12）

v2 引擎 R1 的 13 项里，下面四条的共同特征是**没有异常、没有告警，但结果错**。每条都记「怎么发现的 / 判据 / 正面证据」，供后人复现。

### BUG-01 文件分区扫描恒为 0 文件

- **现场**：文件类分区（`pluginData` / `pluginAssets` / `customData` / `attachments` 等）在 v2 扫描结果里 `objects` 为空，而远端明明有对象。因为「本机 0 个对象」在 diff 里表现为「本机没改」，链路继续往下走。
- **根因**：对象提取没读 `section.data.files`，改读之前那个字段在这些分区上恒为空（`src/adapters/file-collection.ts:678`、`:740`）。
- **判据**：扫描出的对象数必须等于 `data.files` 条数；对 10 个文件分区逐一比对。
- **证据**：`src/adapters/file-collection.test.ts` 的文件分区用例；`aaca15e3`。

### BUG-05 基线事后重扫本机

- **现场**：一轮同步只处理了部分对象，基线却把**全部本机对象**记成「已同步」。
- **根因**：基线推进走「执行完再扫一遍本机，用扫描结果当新基线」，而不是「按本轮逐对象落地记录推进」。重扫把未参与本轮的对象也写进基线，等于替对端宣称它们已经同步过；下一轮 diff 就不会再提它们。
- **判据**：`baselineAdvance` 只吃 `landedObjects`；未落地的对象不得出现在新基线里。
- **证据**：`e33ed86f`；`src/sync/v2/engine/runtime.test.ts` 的落地记录用例、`tests/integration/sync-v2-golden-path.test.ts`。

### BUG-09 崩溃残留的 `running` 任务让分区永久空转

- **现场**：进程崩在任务执行中，重启后该分区**永远不再同步**，而队列看起来「正常空闲」（`claimed: 0, idle`），没有任何错误。
- **根因**：`recover()` 只在单测里被调用过。生产里残留的 `running` 任务没人回收：`enqueue()` 撞同 `idempotencyKey` 的 `running` 会合并并保持 `running`，`claim()` 只认 `queued` ⇒ 死循环式空转。
- **修法**：首次读盘结束自动回收一次（`src/sync/v2/state/task-queue.ts:33-36`、`:402`），并把回收放进宿主跨进程锁：`withRecoveryLock` / `attachRecoveryLock`（`:220-239`、`:334`），生产装配见 `e14bc8ad`。同时修掉 journal 尾行缺换行导致整份账本判损坏的问题。
- **判据**：僵尸 `running` 必须变回可调度；已持锁时直通不重抢；尾行完整但缺换行不得判损坏。
- **证据**：`src/sync/v2/state/task-queue.test.ts`（含 `9928de42` 补的两条分支）；`d75b348a`、`e14bc8ad`。

### BUG-17 落盘根错位与 symlink / 保留路径围栏缺口

- **现场**：`pluginData` / `pluginAssets` 的对象被写进 `$DSH_HOME` 而不是系统 home（恢复时同理），且目标路径上的 symlink / junction 可以被穿过去，保留内部路径也没被挡。
- **根因**：落盘根只按一个 `fs` 取，没有「按分区选根」这一步；`symlink: 'reject'` 只挡目标自身那一段，祖先目录被换成链接时照样穿。
- **修法**：根由分区决定（`osHome` 分区 → 系统 home，其余 → `$DSH_HOME`），取最长前缀避免 home 嵌在 osHome 里判错（`src/sync/v2/engine/executor.ts:1052-1054`）；门面缺 `homeFs` 时**显式抛错**而不是退回 `ctx.fs`（`:1071`）；目标自身与祖先的 symlink/junction 一律拒绝，保留内部路径拒绝（`:871`、`:1072`、`:1182-1190`）；恢复侧同源（`src/sync/v2/engine/host-restore.ts:53-54`、`:102`）。
- **判据**：同一相对路径在两个分区必须落到两个不同的根；symlink 目标与祖先链接都必须被拒；保留路径必须被拒。
- **证据**：`src/sync/v2/engine/executor.test.ts`、`host-restore.test.ts`；`68dcfed1`。

## SYNC-FAST 同步数据面的往返次数与并发（2026-12-14）

- **病灶**：一次 push/pull 的墙钟 ≈ 对象数 × 每对象网络往返，而这两项都取最坏值。执行器逐对象串行，`runner.runPending` 逐任务串行；每个新建对象先 GET 一次「确认远端没有它」再写（2 次往返），每个覆盖对象先取版本、再把全文读回来算 hash、再取一次版本复核，最后才写（4 次往返，原子版本读通道 2 次）。200 个对象、50 ms 往返的链路 = 10–20 s，其中没有一个字节需要等上一个字节。
- **修法**：① 对象级并发（共享游标 N worker，缺省 8，`DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY` 可调 1–32）；② `ExpectedCurrent` 新增 `absent-listed` 与 `version-pinned` 两个形状，把「列举已经证明的事」直接当断言交给服务端（`If-None-Match: *` / `If-Match: <列举给的版本>`），新建与覆盖都压到 1 次往返；③ 落库回调串行化，代价只在本机 I/O，不动字节搬运。
- **不放松的断言**：条件写仍由服务端执行 —— 被别人抢先创建/改写一律 412/409 → conflict。`absent-listed` 只在通道声明 `conditional-write` 时生效；无条件写通道照旧「写前核对 + 写后复核」。`version-pinned` 只在「列举同时给了内容身份与版本令牌」时生效，否则退回 hash 断言（读回校验一次不少）。
- **实测**（`node scripts/bench/sync-v2-roundtrips.ts --objects=200 --rtt=50 --concurrency=8`，纯内存假 provider + 人造时延 + 真做条件写断言；**不是**真机 WAN 测量）：

  | 场景 | 改造前往返/对象 | 现在往返/对象 | 串行墙钟 | 并发 8 墙钟 |
  | --- | --- | --- | --- | --- |
  | push 首次（全新建） | 2 | 1（`write` 200 次、`read` 0 次） | 12.6 s | 1.6 s |
  | push 增量（远端未变） | 4（原子版本读通道 2） | 1（`write` 200 次、`read` 0 次） | 12.6 s | 1.6 s |
  | pull 首次 | 1 | 1（`read` 200 次） | 12.6 s | 1.6 s |
  | push 增量（列举不带版本 ⇒ 复刻旧路径） | 2 | 2（`readWithVersion` 200 次 + `write` 200 次） | 25.1 s | 3.2 s |

  第 4 行是同一份代码在「列举不给版本」时的表现，用来证明「版本钉死」这一条真的省掉了一次往返；它的往返数与改造前的覆盖路径一致。
- **口径变化（已知、且有意的）**：并发下失败点之后「已在飞」的对象会照常落地，并照实进基线（每条都是条件写通过的收敛结果，不是谎报）；取消时在飞的那一批跑完才判定 `provider-aborted`，不留后台仍在写的 worker；进度行的顺序变为完成顺序（`concurrency=1` 时与路径顺序一致）。
- **证据**：`src/sync/v2/engine/executor.test.ts`（`SYNC-FAST-10`…`15`：并发上限、缺省串行、更新一次往返、失败按最小序号、回调串行、夹取规则）、`src/sync/v2/providers/write-guard.test.ts`（`SYNC-FAST-01`…`04`：零预读、只对条件写通道生效、版本钉死、版本过期仍 conflict）、`src/sync/v2/engine/runtime.test.ts` 的 BUG-10 取消用例（判据改为「取消不吞账本」）。

## SYNC-FAST-21 「进度 100% 却卡住几分钟」的现场与修复（2026-12-14）

- **现场（用户真机，git 通道，skills 分区）**：进度条停在 `2074/2074 100%`，文案「正在应用配置（插件安装可能需要…）」，同时宿主 node 进程工作集 1.7 GB、CPU 稳定吃掉约 5 个核、`sync/v2/tasks.journal.jsonl` 冲到 41 MB 还在涨。
- **证据链（读盘时间线，不靠猜）**：
  - 该任务的 journal 事件里 `progress` 共 1573 条：**前 21 条**把 `done` 从 1 推到 2074（约 6 秒），**之后 1552 条全是 `2074/2074`**，时间跨度 02:02:00 → 02:10:22（8 分 22 秒），随后才是 `complete`（seq 6825）。
  - 任务在 `tasks.json` 快照里最终是 `succeeded` —— 所以不是死锁，而是「100% 之后还要算 8 分钟」，期间队列每 400 ms 把同一份进度再写一次（`reportProgress` 每次都带完整 task 快照与 100 行日志）。
- **根因**：`runtime.computeNextBaseline` 为了拿「本分区摘要」调用 `local.scan(sectionId)` —— 把整个分区**重新读一遍并逐文件算 sha256**。对象搬运（并发后 6 秒）与这一步之间没有任何进度可言，于是界面表现为卡在 100%。分区越大、盘越慢（或杀软实时扫描），这段越长。
- **修法**：执行器本轮扫描时本就已经算出 `manifest.sections[sectionId]`（摘要），把它缓存进本机源（`LocalSectionSource.cachedSectionDigest` / `resetSectionDigests`），收尾直接取用；每轮开始清空缓存，因此不会拿到上一轮的旧摘要。没有缓存的实现（测试夹具、第三方源）退回原来的重扫，行为不变。
- **为什么不用「从落地记录重建摘要」**：试过，且被既有用例当场否掉（`runtime.test.ts` 的 PROBE-03 / BUG-15 三条「下一轮」语义用例变红）——落地记录的集合在有 `skipped` / 删除 / 首次配对时与「重扫得到的对象集」不完全等价。复用「那次扫描的产物本体」既零重扫，又让口径不可能走偏。
- **验证**：`src/sync/v2/engine/*.test.ts` + `tests/integration/sync-v2-golden-path.test.ts` 共 275 条全绿；全量 `npm test` 见当轮记录。`runtime.ts` 里 `local.scan(` 的收尾调用已为 0 处（`grep local\.scan\( src/sync/v2/engine/runtime.ts` 无命中）。
- **顺带记下、本轮未修**：同一时段还出现「上一轮完成后 44 秒又重跑同一分区，报 `write-failed`、紧接着另一个分区报『另一个任务正在运行』」。那是写门/重试时序问题（与 100% 卡住无关），需要单独一轮排查。

## 同步概览首屏：缓存优先 + fresh 重验（2026-12-15）

- **现场（真机，git 通道，11 个勾选分区 / 约 2,100 对象）**：`POST /api/dsh-config-manager/sync/v2/diff` 实测 **2,949–5,566 ms**（多次采样，空载 2.95–3.69 s），因此每次进入同步页概览带都要显示数秒骨架。
- **慢在哪**：每次首屏都重新做完整计算 —— 本机扫描（逐文件读字节 + sha256）、通道 `observe`（git 工作副本 `fetch` + 全量 `listDetailed` 遍历）与基线读；这三项即使各自并发，也仍要数百毫秒到数秒。概览只是给四格计数，却走的是与「先看差异」完全相同的重路径。
- **修法**：`<syncDir>/v2/diff-overview-cache.json` 持久化上一次成功差异条目（只存 `{path, class}`，不含正文 / hash / 凭据）；请求体新增 `preferCache: true`。命中且「通道配置 + 分区选择」指纹一致时立即返回并带 `cacheAgeMs`；前端 `previewDiffCached()` 先画出四格（按 `stale` 渲染：页头不落「已是最新 / 待推」，卡片不出徽章，刷新图标保持旋转），紧接着发一次 fresh `previewDiff()` 重验并原位替换。fresh 结果（包括普通「先看差异」弹窗的）写回缓存；配置 / 选择变化使指纹失效。首次无缓存时行为不变（仍走完整计算并把结果留下来）。
- **实测（同一台机，模块级只读缓存）**：2,074 条目缓存读取均值 **1.59 ms**（100 次采样）；相对空载接口 2,949–3,686 ms 为 **>800 倍**（不含 HTTP / 进程间开销，面板实际首帧为毫秒级）。缓存读取与指纹校验测试见 `src/sync/v2/state/diff-cache.test.ts`，路由缓存命中 / 指纹失效见 `src/routes/sync-v2.test.ts`，stale 不冒充最新见 `src/ui/sync-overview.test.ts`（O-05b）与 `src/client/sync/sync-page-top-wiring.test.ts`（P-14）。

## SYNC-SLOW：v1 推送 / 拉取为什么比 v2 快得多（2026-12-15）

- **现场证据（本机 `sync/v2/tasks.json` 与 46 MB `tasks.journal.jsonl`）**：11 个分区的一轮 v2 同步墙钟约 **53–63 s**（18:40:26→18:41:29、18:41:32→18:42:29）；`settings` 这类只有 1 个对象的分区从 claim 到下一分区 claim 仍要 **2–4 s**。`tasks.journal.jsonl` 8,002 行 / 46.1 MB；单独回放读盘 550 ms + JSON 解析 156 ms（≈706 ms，且随文件增长而涨）。
- **首要根因（任务队列的每写一次全量回放）**：`PersistentTaskQueue.serialWrite` 在注入跨进程写锁后，**每一次写**（enqueue / claim / complete / 每 400 ms 的 progress）都 `tasks.clear()` 再 `readJournal()` 从头回放整份账本。旧实现还把 `journalLinesSinceSnapshot` 在每次回放前清零，导致 `> TASK_JOURNAL_COMPACT_LINES` 的压缩条件永远不成立 —— 账本从 41 MB 一路涨到 46 MB，每次写的成本也随文件线性上升，形成 O(N²)。v1 的推送 / 拉取不经过这套任务队列（直接 export / upload / download 快照），所以用户实测同机 v1 明显更快；v2 的分钟级 wall time 与这里的队列开销对得上。
- **次要放大项（结构差异，未被本次消除）**：v2 把每个分区拆成一条任务串行消费，每个任务 `buildRequest` 都重新 `observe()`（`listDetailed` 遍历整个工作副本 + 读 manifest）；对象级写入在非 git 通道是 N 次请求，而 v1 是一次快照上传（sessions / attachments 才走 blob 外置）。这些是 v2 细粒度语义的固有成本，但远小于上面每次 0.7 s 的队列回放。
- **修法**：队列记住 snapshot / journal 的 `size + mtime + ctime`；写锁路径只在盘面真的变了时才重读（另一进程写入仍被看见，BUG-27 不回归），否则直接使用内存态。`journalLines` 在载入时按实际行数起算、追加时递增、压缩时清零 —— 跨进程写锁路径的压缩恢复生效。`tasks.json` 的写入 / 快照语义、journal 作为回放真源的地位都不变。
- **实测（合成 59.3 MB / 8,000 行账本 + 写锁路径）**：载入（回放一次）183 ms；随后 50 次 `reportProgress` 合计 **14 ms（0.3 ms/次）**；旧实现同一形状每次写都回放整份账本（约数百毫秒/次）。测试锚点：`src/sync/v2/state/task-queue.test.ts` 的 `SYNC-PERF-01`（1,100 次进度写入后账本仍被压缩）与 `SYNC-PERF-02`（另一实例写入的任务不被旧内存态覆盖），以及 `state-lock.test.ts` 的跨进程锁用例。

## 活动页（运行中心）显示自动同步运行中进度与有意义终态（2026-12-17）

- **现场（用户截图 + 宿主任务数据）**：同步进行中时活动页只有「环境锁 · 使用中」与其他 run，没有同步卡片；底部状态栏仍显示「1 个任务运行中 同步」。`/runs?scope=recent` 走 `isBackgroundAutosyncRun`，连 running 的后台 autosync 轮也被过滤；v2 自动轮未把 `onProgress` 的对象进度写进已登记的 autosync run（`updateCurrentOperation` 只认 `operationRunStorage` ALS）。
- **修法**：`isHiddenAutosyncRun(state)` —— 非 autosync 不隐藏；`running` 不隐藏；终态的用户发起触发词（`manual` / `enable-toggle` / `unlanded-retry`）保留；其余仅 `result.worked === true` 保留。`runV2AutosyncRound` 按 outcome 写 `worked`（真实 success 无 skipReason / partial / failed 为 true，upToDate / skipped 为 false），并在调用 `runV2Round` 外层用 `withOperationRunContext(runId)` 把宿主 `onProgress` 的 section / item / itemTotal / detail / log 写入本轮 autosync run。`/runs` 两条 scope 共用同一判据；旧的 `isIdleAutosyncRun` / `isLocalChangeAutosyncRun` / `isBackgroundAutosyncRun` 移除。
- **验证**：`node --test src/core/run-registry-runs.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts tests/host/run-cancel-api.test.ts src/sync/autosync-scheduler.test.ts` 121 pass；全量与构建见 `docs/plans/2026-12-17-activity-sync-visibility/walkthrough.md`。临时 DSH Web 实例（当前 lib）：活动面板打开时 `.shellMain` 为 `visibility: hidden`，无底页透出。
- **边界**：v1 Gist 回退路径终态没有 `worked` 字段，后台终态沿用旧隐藏口径（运行中仍显示）；非本轮目标。活动页卡片渲染继续复用 `runStateProgress` 与 `runs-view`，未新增客户端过滤。

## 活动页同步卡片真实结果口径：日志截断误计数与失败态（2026-12-17）

- **现场（web profile，PID 12408，数据目录 `sync/`）**：活动页「同步执行」卡片显示 `成功 0 · 警告 0 · 失败 289 · 跳过 211`，徽章却是「已完成」，进度停在 `settings · 1/1`。`MAX_RUN_LOG_LINES = 500`，`run.log` 尾部正好是 289 条 `✗ … — content-conflict` + 211 条 `– …` = 500 行；这 500 行是 `buildImportLogModel(run.log)` 的计数来源，不是本轮全量结果。
- **真实状态**：`sync/v2/conflicts.json` 有 1604 条 open `delete-vs-modify`（全部 `skills`，detected 21:20Z）；`skills` 任务处理 2075 个对象后以 `content conflict: skills/canvas-design/canvas-fonts/CrimsonPro-OFL.txt — delete-vs-modify` 失败。本地 `~/.dsh/skills` 122 个文件、`~/.dsh/skills-archive` 1954 个文件（12/14 23:31 归档）、基线 skills 2074 个对象；这是旧技能被移出本机而远端相对祖先有改动导致的真实冲突（本轮只修展示，不自动裁决数据）。
- **修法**：同步类 run 在 `runCards` 中不再由 `run.log` 生成 `counts`；宿主把真实失败结果写进 `RunState.result.syncOutcome`（`failedSections` + `conflictCount`）。手动 `POST /sync/v2/run` 在 `withMutationGate` handler 内通过 `currentOperationRunId()` 取得本轮 operation run；`report.failed > 0 || report.retried > 0` 时写 `runs.fail(runId, 'sync-v2-run-failed', { syncOutcome })`（`conflictCount` 读当前 open 冲突数，读不出则省略），`trackOperation` 发现 run 已终态后不再用 `{ op }` 覆写成 done。`runtime.runOnce` 经 `onTaskFailure` / 非 PASS `onTaskResult` 收集 `failedSections`（仅非空时出现在 `RunPendingReport`）；自动同步 `partial` / `failed` 轮经 `finishRun` 落 `failed` 并保留 `worked` / `trigger` 与 `syncOutcome.failedSections`。活动页在进度行下用既有 `.runsWarnNote` 渲染失败分区与冲突数（字典 `runs.syncOutcome*`，zh/en）。
- **验证**：`node --test src/ui/runs-view.test.ts src/core/run-registry-runs.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts src/routes/sync-v2.test.ts` 85 pass；`npm run typecheck`、`npm run typecheck:tests` 通过；全量与构建见 `docs/plans/2026-12-17-activity-sync-outcome/walkthrough.md`。
- **边界**：只有手动 `/sync/v2/run` 读取 open 冲突数；自动同步失败卡片只显示失败分区（不读盘补冲突数）。写入/响应格式未变，`syncOutcome` 是 `RunState.result` 内的结构化附加字段。

## Git 同步通道字节透明与换行假冲突根治（2026-12-17）

- **现场（web profile `sync/`）**：`skills/canvas-design/canvas-fonts/CrimsonPro-OFL.txt` 归档原文与基线均为 `sha256:fd2bc4…`（CRLF，4487 B），远端 git blob 实际是 `sha256:35680d…`（LF，4394 B），远端 `objects/manifest.json` 却记 `fd2bc4…`。抽样 196/196 条 open `delete-vs-modify` 均为「归档原文哈希 == ancestor；CRLF→LF 后哈希 == remote」。根因：`sync/v2/work` 的 `core.autocrlf=true`，旧写路径「写工作树 → `git add` → `commit`」在提交时把 CRLF 转成 LF；读面 `cat-file blob` 得到 LF、基线取本机 CRLF，本机删除后即命中 `delete-vs-modify`。旧写后复核在 push 之后才跑，无法阻止已推送偏差；远端清单哈希（写前 body 哈希）也随之与 blob 实际哈希不一致。
- **修法**：`GitProvider` 的单写/单删/批写改走对象库 plumbing（`hash-object -w --no-filters` → 临时 index `read-tree`/`update-index --cacheinfo` → `write-tree` → `commit-tree` → `update-ref` 带旧值 CAS），不经过工作树过滤器；受管工作副本提交后 `reset --hard` 刷新视图，非受管工作副本只更新受影响路径与 index 条目；连接时幂等写作用域 `.git/info/attributes`（`<objectsRoot>/** -text -filter -ident`）与受管 `core.autocrlf=false`；push 前核对提交树内写入 blob 哈希 == 预期 body 哈希、删除对象必须不在树中，失败回滚 `prevHead` 且不 push；批内写/删在 flush 前只缓冲，不写工作树。
- **一次性修复**：`src/sync/v2/engine/eol-conflict-repair.ts` + `scripts/repair-sync-v2-eol.mjs`。默认 dry-run；只把「归档原文哈希 == 祖先，且 CRLF→LF 归一后与远端 blob 字节相同」的 open `delete-vs-modify` 列为候选，真正内容差异进 skipped；归档原路径缺失时回退查 `_flat-md/` 且同样要求哈希等于祖先。`--apply --direction delete-remote|restore-local --yes` 先快照（冲突库、基线、旧远端清单、旧远端 commit、plan/meta），再用既有 `advanceLocalBaseline` / `buildRemoteManifest` / `projectSectionDigest` 生成新代次并关闭已修复冲突。脚本按 `sync-config.json` 的 `git.subdir` 推导 `objectsRoot`（web profile 为 `dsh备份/objects`），连接前预检 `work-identity.json`，不一致直接拒绝，避免 provider 隔离改名工作副本。
- **现场 dry-run**：web profile 1604 条 open 冲突中，**1603 条**可证明为仅换行差异（1577 条原路径 + 26 条 `_flat-md/` 旧形态），1 条归档来源哈希不匹配被明确跳过；1603 条的远端清单哈希均与实际 blob 哈希不一致。dry-run 未修改冲突库/基线/本机技能/远端。
- **现场执行（`--apply --direction delete-remote --yes`，2026-12-18）**：快照 `sync/v2/backups/eol-repair-1797549737035`（conflicts / baseline / remote-manifest / plan / meta）；远端分支推送新提交 `7cfb07cb64930222ff50fbfb715aefc72b4bbaf7`，`manifest.generation` 17→18、objects 2105→502（skills 2074→471）、tombstones 1603；本机基线 generation 127→128、objects 502、tombstones 1603；open 冲突 1604→1，剩余 `skills/issue-intake-response/SKILL.md`（来源哈希不匹配，未裁）；本机 `~/.dsh/skills` 保持 122 个文件；工作副本 `git status` 干净。
- **收尾（单条人工确认，`delete-remote`，2026-12-18）**：最后一条 `skills/issue-intake-response/SKILL.md`（冲突祖先 `ace734…`，远端实际 LF blob `54f55a…`，归档 `_flat-md/issue-intake-response.md` 哈希不匹配无法证明仅换行差异）由用户确认直接删除远端旧对象。快照 `sync/v2/backups/manual-delete-1797550814770`（conflicts / baseline / remote-manifest / meta）；远端提交 `24790165242b37e4bb69f756346e2d1337a074bd`（`origin` 一致），`manifest.generation` 19、objects 501、tombstones 1604；基线 generation 129；open 冲突 0。
- **验证**：`node --test src/sync/v2/providers/git-byte-transparency.test.ts` 7 pass（真实 git + `core.autocrlf=true` + `.gitattributes text`：CRLF/孤立 CR/BOM/无结尾换行/二进制、单写/批写/删除、写前校验不 push、非受管不夹带用户暂存）；`node --test src/sync/v2/engine/eol-conflict-repair.test.ts` 4 pass（dry-run 零写入、配置预检不隔离 workdir、双方向收敛、真实内容冲突保留与快照）。全量与构建见 `docs/plans/2026-12-17-git-byte-transparent-sync/walkthrough.md`。
- **边界**：不做换行归一化的身份哈希；不改 WebDAV/S3/Gist 写路径；`--apply` 需用户选定方向并显式确认，不自动替用户裁决；不移动/删除 `skills-archive`。

## WebDAV v2 空远端首次同步误报 remote-manifest-corrupt（issue #213，2026-12-18）

- **现场（issue #213，坚果云空目录）**：v2 基地址为 `<配置根>/v2/`（`deriveWebDavV2BaseUrl`），该集合不存在时 `PROPFIND /v2/` 返回 404/409，`GET /v2/manifest.json` 返回 409；`WebDavProvider.read()` 只认 404/410，409 走 `httpFailure`；0.16.0 的 `observeRemote()` 把非可重试错误收敛为 `corrupt/unparsable`，触发 `safety-gate` R-03 `remote-manifest-corrupt`。
- **第二处根因**：`WebDavProvider.ensureParentCollections()` 只按对象 key 的父段 MKCOL，不确保基地址集合；单段 key `manifest.json` 直接 return，且 MKCOL 409 一律当已存在。首次推送 PUT 到不存在的 `/v2/` 仍会 409。v1 `webdav-transport.ts` 的 `ensureCollection` 已记录「坚果云等对已存在目录回 409」的二义处理。
- **修法**：读路径对 GET/HEAD/DELETE 的 409 做父集合 `PROPFIND Depth:0` 确证（404/409/410 → 对象不存在；207/2xx → 真实冲突；401/403/5xx 原样上抛），根集合 PROPFIND 409 归 `missing`（子集合 409 仍报错）；`observeRemote` 对「列表 missing 但清单可读」的矛盾观测 fail-closed 成 corrupt。写路径先确保基地址集合（MKCOL 409 用 PROPFIND 确证；基地址确证不了报 `webdav-collection-create-failed` 且不 PUT），再按共享的集合链逐级 MKCOL；所有请求留在基地址以下（S-21）。观测路径零 MKCOL。
- **UI**：`state-unreadable` 的已知引擎码 `remote-manifest-corrupt` / `diff-source-failed` 增加专用中英文文案，不再落「未识别的读取失败」。
- **验证**：`src/sync/v2/providers/webdav-provider.test.ts`、`observe-webdav.test.ts`、`observe.test.ts`、`src/client/sync/v2/v2-labels.test.ts` 新增回归用例；全量结果见 `docs/plans/2026-12-18-webdav-v2-empty-remote/walkthrough.md`。
- **边界**：真实坚果云等 WebDAV 服务端未在本次做凭据端到端复测（协议分支由注入 HTTP 桩覆盖）；不向上创建配置根以外的目录。

## 同步账本列表/详情/差异与冲突批量裁决（2026-12-18）

- **范围**：同步页「可撤销的同步操作」卡片/全量页需要分区、来源计数、代表路径、cursor 分页与按需差异；冲突页需要摘要、搜索/筛选、证据与批量裁决。
- **事实**：账本记录原先没有分区；`defaultListUndoTxs` 只返回前 3 条路径且 limit 被夹在 1–50；单条冲突 resolve 每项都会观察一次远端并整份重写 `conflicts.json`，1604 条逐条调用代价不可接受。
- **改动**：账本记录带可选 `sectionId`；摘要新增 `sectionId`、`sourceCounts`（按路径最终 source，合计=文件数）与代表路径；列表改为 cursor 分页（`.done` mtime + txId）并支持 query/source/sectionId/since；新增只读 `detail`/`diff` 动作（复用 `collapseByPath`/`decideUndoPath`、`diffLines`，diff 文本出口与渲染双重脱敏、二进制/缺内容返回不可用原因）；冲突列表投影 `sectionId`；新增 `resolve-batch`：一次远端快照、一次冲突库写入、逐项复核 planId/本机与远端事实，批量不含 delete，单批上限 2000。
- **验证**：`src/sync/v2/view-types.undo.test.ts`、`src/ui/sync-v2/conflict-view.test.ts`、`tests/sync/v2-undo-list-detail.test.ts`、`src/sync/v2/state/conflict-resolution-batch.test.ts`、`src/routes/sync-v2.test.ts`（新增 list/detail/diff 与 resolve-batch 用例）、`tests/conformance/sync-v2-api.test.ts` 均通过；全量结果见 `docs/plans/2026-12-18-sync-undo-conflict-workbench/walkthrough.md`。

## 自动同步检查与执行分离（2026-12-18）

- **现场数据**：web profile `sync-autosync.json` 的 git 通道 `remoteCheckMs=60000`、`realtime=true`；`tasks.json`/`tasks.journal.jsonl` 显示 13:34:25→13:35:06（约 41s）、13:35:25→13:36:14（约 49s）每分钟一整轮 10 个 `trigger=timer` 分区任务，skills 122 个对象处理约 36s，进度 `done 1..122` 而日志全是 `– skills/...`（in-sync/skipped）。活动页因此每分钟显示「正在同步配置」。
- **根因**：`makeHostV2AutosyncRunner` 忽略 `reason` 每次都 `enqueue` 全部分区并 `runOnce`；`runOnceInternal` 在观察前就 `runs.register('autosync')` 并绑定逐对象进度；执行器 `listRemote` 的 refs 来自 `listDetailed`（Git 只给 key/size 不给 hash），`resolveRemoteInfo` 对每个远端对象 `provider.read` 计算哈希（每次 `ls-tree`+`cat-file` 两个子进程），且未复用同轮观测的 `manifest.objects[].hash`（P1-01 只在 `observeRemote` 做了补全）。
- **修法**：新增 `createHostRemoteChangeProbe`（`src/sync/v2/engine/host-diff.ts`）与 `GitProvider.probeRemoteTip()`：Git 一次 `ls-remote` 取分支 tip，WebDAV/S3 读清单对象版本/ETag；token 内含通道配置/凭据指纹/分区选择 scope 摘要与远端版本摘要。`AutoSyncScheduler` 在无本地 dirty 的 `remote-poll`/`interval` 轮先探测，令牌等于上次已确认观察值就只更新检查状态并 `finalizeV2AutosyncRound(upToDate)`，不登记 run、不入队、不取 GLOBAL；令牌变化才执行完整轮，成功收尾才记录 pre-round 令牌，失败/部分失败/锁跳过清令牌且 `unknown`/首次/本地改动/配置变化一律回退完整轮。执行器通过 `remoteManifest` getter 用同轮清单明文域哈希补全 refs（已有 `logicalHash`/非 plaintext `hashDomain` 不覆盖，缺 key 回退读），in-sync 对象不再回读 blob。宿主 `index.ts` 接线 probe 并把 `reason` 映射进任务 trigger（remote-poll→remote-change、local-change→local-change，其余 timer）。
- **验证**：`src/sync/v2/coordinator/remote-probe.test.ts`（真实 git 裸仓 ls-remote 令牌稳定/变化/配置分区变化、探测失败 unknown、WebDAV fake 版本变化与 unsupported）；`src/sync/autosync-scheduler.test.ts`、`src/sync/v2/coordinator/host-autosync.test.ts`、`v2-autosync-round.test.ts`、`src/sync/v2/engine/executor.test.ts`（新增 `h)` 3 对象 in-sync 时 provider.read 0 次、缺哈希才回退、无清单对照 3 次）、`host-diff.test.ts`、`runtime.test.ts` 均通过；真实 web profile workdir 的 `probeRemoteTip()` 实测两次 `ls-remote` 均得 `present:9cabdd4d…`（约 4s/次网络等待，token 无地址/凭据）且稳定。全量结果与现场稳态验收见 `docs/plans/2026-12-18-autosync-cheap-poll/walkthrough.md`。

## 冲突裁决目标状态模型（2026-12-18）

- **根因**：裁决用三个命令值但真正要求的是两边收敛到同一目标；`keep-local` 在 local 缺席时被拒、按钮按侧存在性裁剪、`delete` 实际两边都删却被叫「删除本机」，导致「本机已删除、远端有修改」没有入口，且单侧删除的对称方向行为不一致。
- **改动**：`src/sync/v2/view-types.ts` 的 `conflictTargetHashOf(choice, localHash, remoteHash)` 成为唯一目标映射（`keep-local`→本机记录状态、`use-remote`→远端记录状态、`delete`→absent）；`src/ui/sync-v2/conflict-view.ts` 的真实冲突始终提供本机/远端为准，`delete` 只在两侧都有内容时出现，批量仍只含前两项；`conflict-resolution.ts` 不再按单侧缺席拒绝；`conflict-store.ts` 的 `pendingTargetReached` 按目标 hash（null=absent）判断；`executor.ts` 的 `applyPendingConflict` 增加 `keep-local` 目标 absent 删远端、`use-remote` 目标 absent 删本机，并沿用 drift/capability/`markLanded`/`onLocalChange`/converge 记账。
- **兼容**：未改 choice union、intent/conflicts schema、planId 算法或 API 字段；旧 intent 直接映射为同一目标，无需迁移。
- **验证**：`tests/sync/v2-conflict-target.test.ts`、`src/ui/sync-v2/conflict-view.test.ts`、`src/client/sync/v2/conflict-labels.test.ts`、`src/sync/v2/state/conflict-resolution.test.ts`、`conflict-resolution-batch.test.ts`、`conflict-store.test.ts`、`repair-contracts.test.ts`、`src/sync/v2/engine/conflict-state-machine.test.ts`（13 pass）、`conflict-convergence.test.ts`、`conflict-multi-device.test.ts`、`conflict-partial-crash.test.ts`、`assemble.test.ts` 均通过；全量 `npm test` 结果见 `docs/plans/2026-12-18-sync-conflict-target-state/walkthrough.md`。

## 从某一版恢复对象：所选版本证据 / 单锁批量 / 归档对象 / 安全副本（2026-12-18）

- **证据**：`src/sync/v2/engine/version-catalog.ts` 命中任一证据源即停、远端固定 pin 树按操作记忆一次、删除不可达兜底分支；`sources.ts` 的 `restore` 对无 `snapshotId` 请求只解析一次并把 `{ preverified: true }` 传入宿主执行器（`host-restore.ts`），消除每对象两次全树扫描。
- **所选版本**：`src/sync/v2/engine/version-selection.ts` 把 v1 快照目录名、`v2git:<sha>`、`v2hist:<file>` 统一投影为 `path → hash` 清单；`host-restore.restoreVersions` 先整批校验再逐项写，失败项只记该项，`expectedCurrentHash` 由 `localIndex.query` 实测；`restore-batch` 路由用 `updateCurrentOperation` 写 operation run 进度。
- **归档对象**：`src/sync/v2/model/history-archive.ts` 定义包装格式，`history-archive-store.ts` 归档对象随机键写入（明文 hash 去重复用）、保留 50 版并按保留清单回收无主对象；`remote-timeline.ts` 兼容旧裸清单、归档时间线有界并发读取、Git 时间线改用一次 `cat-file --batch`。
- **安全副本**：`src/sync/v2/state/restore-copy-store.ts` 统一布局、校验 `before.bin`、50 份 / 14 天裁剪、`planId` 算法；`host-restore` 写前落副本、`listRestoreCopies` 按当前盘面重算 planId、`applyRestoreCopy` 锁内重验后退回（原本不存在则删除）。
- **验证**：`src/sync/v2/engine/restore-batch.test.ts`（4 pass）、`src/sync/v2/model/history-archive-store.test.ts`（2 pass）、`src/sync/v2/timeline/remote-timeline.test.ts`（4 pass）、`src/sync/v2/engine/host-restore.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、`tests/route/route-fence.test.ts`、`tests/route/route-parity.test.ts` 通过；路由总数更新为 98（built 91 + index 7）。

## 同步账本与祖先缓存的有界保留（2026-12-18）

- **事实**：`<syncDir>/v2/ledger/` 的 `.jsonl`/`.done` 与 `blobs/` 原先没有删除路径，崩溃残留（缺 `.done`）永久不可见；`v2/base-blobs/` 已有 `prune` 但生产代码零调用；撤销列表要遍历所有已提交事务并读记录，`VersionCatalog` 每次 resolve 扫遍全部已提交事务。
- **实现**：`src/sync/v2/state/ledger-retention.ts` 是纯规划层（最新前缀保留、去重 blob 可达集、planId、水位解析）；`ledger.ts` 新增 `planCleanup`/`collectGarbage`/`inspectSpace`/`readRetention`，删除顺序 `.done` → `.jsonl` → `.tmp` → 不可达 blob（默认 10 分钟保护窗），任一已提交事务记录读坏即 blocked 零删除；`base-blob-store.ts` 新增 `inspect`/`planPrune`，`baseline-store.ts` 新增 `collectBaselineKeepHashes`；`runtime.ts` 在轮首/轮末持 GLOBAL 执行 `runRetentionMaintenance`；`space-maintenance.ts` 组合两个 store 并支撑 `GET/POST /sync/v2/ledger` 的三段式手动清理；`version-catalog.ts`/`host-restore.ts` 用保留水位把曾发生淘汰后的无证据版本报为 `version-not-retained`。
- **验证**：`src/sync/v2/state/ledger-retention.test.ts`（8 条：保留前缀/共享 blob 存活/最新超预算/保护窗/无主垃圾/损坏阻塞/planId 过期与盘面变化/删除断点收敛/年龄上限与只读统计）全过；`base-blob-store.test.ts`、`baseline-store.test.ts`、`runtime.test.ts`（轮首回收、轮末回收、baseline 损坏跳过）、`version-catalog.test.ts`、`host-restore.test.ts`、`src/routes/sync-v2.test.ts`（GET/preview/apply/stale/blocked）、`src/client/sync/sync-api.test.ts`、`src/ui/sync-v2/ledger-space-view.test.ts` 均通过。全量结果见 `docs/plans/2026-12-18-sync-ledger-retention/walkthrough.md`。

## Git 通道 Sync v2 单分支共存（阶段 1，2026-12-22）

- **实现**：`git.ts` 自动分支解析（显式 `git.branch` → 默认分支已有 manifest → identity/`dsh-sync-v2` 旧 v2 → 默认分支；无 symref 多 head 报 `git-default-branch-unknown`）；`GitProvider` 非空远端不再建 orphan，v2 `objectsRoot` 冲突不覆盖并自愈 managed workdir；managed workdir 用 `--filter=blob:none` + sparse cone 只落地 `objectsRoot`；`namespace/api.ts` 提供只读视图与 `migrate-preview`/`migrate-apply`；`V2GitWorkDir`/时间线/`probeRemoteTip`/host-diff identity 使用有效分支；v1 `syncDirs()` 收窄为四目录。
- **验证**：真实 bare 仓库覆盖空远端、仅 v1 默认分支、默认分支已有 v2、`dsh-sync-v2` legacy、identity 旧分支、无 HEAD symref 单/多 head、并发 push 合并重试、分叉自愈、迁移/幂等/plan-changed/blocked；`src/sync/v2/namespace/*.test.ts`、`git-shared-branch*.test.ts`、`routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts` 通过（数字见 `docs/plans/2026-12-22-sync-git-shared-branch/walkthrough.md`）。

## WebDAV / S3 统一同步命名空间（阶段 2，2026-12-22）

- **实现**：`cloud.ts` 保留旧 `/v2` 推导并提供统一推导/位置描述/只读 manifest 探测（统一有→统一、仅旧有→旧、都无→统一、非缺失错误 fail-closed）；`host-diff.ts` 对 WebDAV/S3 构造候选 provider（先 `connect()` 携带认证）自动探测，runtime/observe/probe/timeline/read 源共享同一结果；`migrate-cloud.ts` 原始键复制（非 manifest 先复制，manifest 最后 `ifNoneMatch:'*'` 并读回校验），旧 `/v2` 零删除，目标冲突阻断不覆盖，中断可续跑，apply 前重读旧 manifest 比对哈希；`WebDavProvider` 支持 `rootUrl` 深路径逐级创建。
- **验证**：假 provider/内存存储与本地 Basic Auth HTTP 假服务覆盖统一/旧/双有/部分目标续跑/目标冲突/plan-changed/旧位置保留/条件写；`cloud-auth.test.ts` 覆盖认证 WebDAV 自动判定、GET/preview/apply、401 fail-closed；路由/conformance 覆盖迁移写门与 runtime 失效（数字见 `docs/plans/2026-12-22-sync-cloud-unified-namespace/walkthrough.md`）。

## 多通道命名空间视图与按通道迁移（增量，2026-12-23）

- **实现**：`readSyncV2Namespace` 返回 `{ views }`，`listConfiguredChannels` + `readSyncConfigFor` 按 `git → webdav → s3 → gist` 构建已配置通道视图；单通道探测失败隔离为 `mode:'error'`/`probe-failed`、已配置但配置读取/校验失败为 `mode:'error'`/`config-invalid`（行不得消失、不泄露路径/凭据）；POST 接受 `channel`（缺省活动 transport；未配置→`channel-unconfigured`，Gist/不支持→`channel-unsupported`，非法/空串→`invalid-request`），跨通道 planId→`plan-changed`；`routes/sync-v2.ts` 校验/透传 channel，写门与 `invalidateRuntime('namespace-migrated')` 保持一致。
- **验证**：`src/sync/v2/namespace/multi-channel.test.ts` 覆盖无配置/单通道/多通道顺序/各自 legacy/探测失败隔离/config-invalid/非活动 S3 与 Git 迁移/跨通道 planId/未配置与非法 channel/blocked 独立；相关回归与全量数字见 `docs/plans/2026-12-23-sync-namespace-multi-channel/walkthrough.md`。

## Sync v2 baseline 归属与旧无主基线重置（2026-12-23 增量）

- **实现**：`baseline-store.ts` 新增 v2 schema、`baselineOriginOf` 哈希指纹、`<groupId>.<originHash>.json` 存取、`readUnowned`、`baselineStatusOf(syncDir, origin)` 精确匹配、`archive/` 保留；runtime/host-diff 按当前远端位置（Git repoUrl+生效分支+objectsRoot，WebDAV/S3 解析后位置）读取/写入当前 origin baseline；去掉旧 v1 fallback；GC 保留所有 origin 与归档引用。namespace view 增加 `initialized`/`baseline`；新增 `baseline-reset-preview`/`baseline-reset-apply`（写门 `sync-v2-baseline-reset`，planId 绑定 channel+origin+旧文件哈希+远端无 v2，归档不删除、远端零写入、`invalidateRuntime('baseline-reset')`）；`/sync/v2/diff` 对 unowned+未初始化返回 `baseline-unowned`（detail `origin-unknown`）；`SYNC_V2_UNAVAILABLE_REASONS` 正式加入 `baseline-unowned`（界面队补 `v2-labels.ts`/`host-error.ts` 穷尽映射）。
- **验证**：`tests/sync-v2-baseline-origin.test.ts` 真实本地 bare 仓库覆盖 origin 隔离/切回、unowned 判定、v1-only 远端 reset preview/plan-changed/归档保留/GC 保留/远端零写入/`no-legacy-baseline`/`remote-has-v2`/`baseline-corrupt`；`baseline-store.test.ts`、`multi-channel.test.ts`、`api.test.ts` 等回归通过；界面 T4 真实页面探针 13/13 PASS（`docs/plans/2026-12-23-sync-baseline-origin/ui-evidence.md`）。
