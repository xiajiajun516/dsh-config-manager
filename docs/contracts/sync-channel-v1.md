# 同步通道快照格式 v1（sync-channel）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27
>
> 性质：**对外契约**（写给第三方实现者）。本文件描述 `/sync/*` 通道在**远端**存放快照的
> 布局与载荷扩展；`bundle-format-v1.md` 描述的是导入/导出用的 ZIP 包，两者共用分区语义，
> 但传输形态不同。改本文件描述的行为必须同时改 `src/sync/` 并重跑 `npm test`。
>
> 实现锚点：`src/sync/layout.ts`（散文件布局）、`src/sync/snapshot-json.ts`（JSON 载荷）、
> `src/sync/blob-store.ts`（内容寻址外置）、已移除的 v1 `session-tombstones`（删除墓碑）、
> `src/sync/git/git-transport.ts` / `src/sync/webdav/webdav-transport.ts` / `src/sync/s3/s3-transport.ts` / `src/sync/gist/gist-transport.ts`。

## 1. 各通道的落地形态

| 通道 | 快照位置 | 形态 |
|---|---|---|
| git | `snapshots/<snapshotId>/`（加密快照：`snapshots-encrypted/<snapshotId>.json`；可选的仓库内子目录前缀 `subdir` 会整体前移：`<subdir>/snapshots/...`、`<subdir>/snapshots-encrypted/...`、`<subdir>/blobs/...`） | 散文件目录（`manifest.json` + 按分区平铺）；另有**只读派生视图** `<subdir>/latest/`（见 §1.1） |
| webdav | `<base>/dsh-config-manager/<snapshotId>.json` + 集合索引 `index.json` | 单文件 JSON 载荷 |
| s3（含 oss / cos / minio / kodo） | `<prefix>/<snapshotId>.json` + 总索引 `<prefix>/index.json`（blob：`<prefix>/blobs/<sha256>` + `<prefix>/blobs-index.json`；`prefix` 缺省 `dsh-config-manager`） | 单文件 JSON 载荷（与 WebDAV 同构，便于跨通道迁移与排障） |
| gist | `<filePrefix>-<snapshotId>.json` + 索引 `<filePrefix>-index.json`（`filePrefix` 缺省 `dsh-sync`） | 单文件 JSON 载荷（gist 是**扁平文件名**命名空间，故用前缀隔离；**不外置 blob**，见 §3） |

git 通道的 `subdir`（缺省空 = 仓库根，issue #131）让多个工具各自独占同一个私有仓库里的一个子目录：
写入方只碰 `<subdir>/` 下的三个同步目录（`snapshots` / `snapshots-encrypted` / `blobs`），仓库根与别的
子目录保持不动。前缀变更**不迁移**已有快照 —— 根布局与子目录布局是两套互不互通的同步历史；实现侧
把前缀记进工作副本的 git 本地配置，前缀与工作副本不一致时明确报「同步布局已变、需重建工作副本」，
绝不静默按旧布局读写（否则表现为「远端没有快照」）。`adopt` 采纳远端时只校验 `<subdir>/` 子树。

散文件目录布局与 `layout.ts` 一致：JSON 分区按 `SECTION_JSON_PATHS` 平铺，
文件类分区按 `SECTION_FILE_PREFIXES` 建目录放真实文件，`manifest.json` 记录
`{ id, createdAt, manifest, sectionHashes }`。

### 1.1 git 通道的 `latest/` 派生视图（issue #141）

git 通道在**同一次提交**里额外维护 `<subdir>/latest/`：当前最新**明文**快照的逐文件副本，
布局与 `snapshots/<id>/` 完全相同，`manifest.json` 里保留**真实快照 id**（不是字面量 `latest`）。
用途是给人/别的工具一个「拿最新配置」的稳定路径，不必先枚举 `snapshots/`。

实现方必须遵守：

1. **存在性**：它是派生物，**允许不存在**（用户手工删掉、或上一次写失败）。读路径不得因为缺它报错；
   下一次 push 会重建它。
2. **只写不读**：`latest/` **不是**快照目录 —— 快照列表、拉取、合并、远端保留/裁剪、冲突判定
   一律只看 `snapshots/` 与 `snapshots-encrypted/`。实现方不得把它枚举成第 N 份快照
   （它的 `manifest.json` 里的 id 与 `snapshots/<id>/` 重复）。
3. **同一次提交**：视图与快照写在**同一个 commit** 内，绝不能先 push 快照再补一次提交 ——
   那正好造出「快照已更新、`latest/` 还是上一份」的窗口。
4. **永远指向最新**：按 `createdAt` 判；补推更旧的快照不会让视图回退。被它镜像的那份快照被删除时，
   视图**随同一提交**移除，不留悬空指向。
5. **加密快照不生成视图**：密文没有明文镜像，也不为它造密文副本；push 侧**显式告警**（不静默跳过）。
6. **与幂等 push 的关系**：内容哈希判定为「无变化」时不 upload，视图保持指向既有快照 id，
   既不重建也不产生提交。
7. **跨版本**：老版本客户端只在 `adopt`（换仓库 / 远端历史重写）时因未知顶层目录拒绝该远端
   （fail-closed）；日常 push/pull 不受影响。见 `docs/known-issues/known-limits.md` §19。
8. **不阻断换仓库**：`adopt` 合并两条历史时，若冲突路径**全部**落在 `latest/`，按远端版本收敛后继续合并
   （派生层不该让换仓库失败）；只要有一处冲突在其它路径，仍整笔 abort 回起点报冲突。

### 1.2 Sync 2.0 共用分支与 `git.branch`（阶段 1）

- **v2 布局**：Sync 2.0 的 Git 通道与 v1 共用默认/跟踪分支（或显式配置的分支），v2 对象在 `<subdir>/objects/`，v1 的 `snapshots/`、`snapshots-encrypted/`、`blobs/`、`latest/` 原地保留。v1 的 `sparse-checkout` 面只含自身四目录；`adopt` 的顶层白名单仍接受 `objects`。
- **兼容门槛**：同分支 `objects/` 需要 v1 客户端 **≥v0.15.0**（adopt 白名单与 sparse 面认识 `objects`）；**≤v0.13.0** 的日常 list/pull/upload 仍可用，但 `adopt` 可能因未知顶层 `objects` 拒绝。仍留在 `dsh-sync-v2` 的旧 v2 数据可继续被旧客户端使用，或由用户显式迁移到默认分支（旧分支保留）。
- **`git.branch`**：`sync-config.json` 的 git 命名空间新增可选 `branch`（空白=自动），schemaVersion 升到 5；旧插件读到 v5 会显示未配置而不是写错分支。自动解析顺序与迁移/并发恢复规则见 `docs/architecture/sync.md` §16 与 `docs/contracts/sync-v2-api-v1.md`。

### 1.3 WebDAV / S3 统一同步命名空间（阶段 2）

- **v2 统一位置**：WebDAV 的 Sync v2 对象根为 `<webdav.url>/dsh-config-manager/objects`（v1 集合 `<webdav.url>/dsh-config-manager/` 下的 `objects` 子集合）；S3 为 `<v1 prefix>/objects`（缺省 `dsh-config-manager/objects`）。provider 相对键（`manifest.json`、对象路径、`chunks/`、`history/`、密文）不变；v1 的 `index.json`、快照与 `blobs/` 不被触碰，v1 客户端无需升级。
- **旧位置兼容**：旧 v2 数据仍可在 `<webdav.url>/v2` 或 `<prefix>/v2`；自动探测统一位置与旧位置的 `manifest.json` 是否存在（统一优先、仅旧有走旧、都无走统一；非 404/409 缺失错误 fail-closed）。仅旧位置有数据时不会自动切换/复制，用户可通过 `/sync/v2/namespace` 显式迁移；迁移只复制原始字节到统一位置并保留旧位置全部键，manifest 最后写，失败/中断后可续跑。
- **Gist / github-rest / rest**：Gist 保持 `-v2` 前缀与 `unsupported` 状态；其余 v2 专属通道不变。详见 `docs/architecture/sync.md` §17 与 `docs/contracts/sync-v2-api-v1.md`。

## 2. `manifest` 扩展字段（相对 `bundle-format-v1`）

同步快照的 `manifest` 是 `ManifestSummary`（`src/sync/transport.ts`），除通用字段外还有：

| 字段 | 类型 | 缺省 | 语义 |
|---|---|---|---|
| `transport` | `string?` | 无 | 产生该快照的通道（`git` / `webdav` / `s3` / `gist`）；仅供同步历史展示 |
| `encrypted` | `boolean?` | false | `sections` 为 `EncryptedSections` 密文载荷 |
| `sourceHome` | `string?` | 无 | **导出机的 DSH home**。拉取侧与**本机** home 比较后由 Importer 生成自动重定基规则（工作区 `path` + 会话日志首帧 cwd 一并改写）。缺字段 = 不猜（行为与改造前一致） |
| `deletedSessions` | `string[]?` | 无 | **会话删除墓碑**（见 §4）。缺字段 = 旧快照，无墓碑信息 |
| `deviceId` | `string?` | 无 | 产生该快照的**设备稳定标识**（UUID）。首次推送时生成并持久化在推送机的设备侧状态里；换主机名 / 改机器名都不变。供同步历史展示「哪台设备推的」。缺字段 = 旧快照 / 未记录（读侧不猜） |
| `deviceName` | `string?` | 无 | 该设备的人类可读名（缺省取主机名；取不到时由实现回落到本地化兜底文案）。与 `deviceId` 同源，**仅供展示**，不参与任何判定 |

### 2.1 sync v2 清单的墓碑水位（`minTombstoneGeneration`）

v2 通道的清单是 `ManifestV2`（`src/sync/v2/contracts.ts:70` 起，`schema: "dsh-sync-manifest"`、`schemaVersion: 2`），比 v1 的 `ManifestSummary` 多一个顶层字段：

| 字段 | 类型 | 缺省 | 语义 |
|---|---|---|---|
| `minTombstoneGeneration` | `number`（整数 ≥ 0） | 0 | **墓碑水位**：本清单保证「任何 `generation ≤ minTombstoneGeneration` 的墓碑，若不在 `tombstones` 里，都是本端按上限主动淘汰的，不是复活」。对端据此**不得**把「缺失」读成「复活尝试」 |

五条实现口径（`src/sync/v2/model/manifest.ts`）：

1. **写侧：缺失即 0**：`tombstoneWatermarkOf`（`:54`）对缺失或形状不合法一律返回 0 —— 本机清单缺这个字段 = **我从没淘汰过任何墓碑**。写侧不抛错，形状校验留到 `validateManifestV2`（`:310`，`requireInteger(..., 0)`）。
2. **写侧的 0 不是「未知」**：`validateTombstone` 强制墓碑 `generation ≥ 1`（`:363` 起 `requireInteger(..., 1)`），0 落在值域下界之外，因此它只能表示「没有任何墓碑被淘汰」。这是写侧可证明安全的默认。
3. **读侧必须走 `tombstoneFloorOf`，缺失 = `null` = 水位未知**：`src/sync/v2/engine/landed-baseline.ts:302` 的 `tombstoneFloorOf` 对「字段缺失」返回 `null`，语义是**水位未知** —— 调用方必须按「无法判定是否被截断」保守处理，**绝不得当成 0，不得据此判「墓碑被合法淘汰」**。
   **两侧口径故意不对称**：写侧 `tombstoneWatermarkOf(缺失) = 0`（我自己的清单，我知道自己没淘汰过）／读侧 `tombstoneFloorOf(缺失) = null`（对端的清单，我不能替它保证）。把读侧也当成 0，等于替对端宣称「它从没淘汰过」，会把真复活静默吞掉。
4. **只增不减**：`enforceTombstoneLimit` 把水位抬到 `max(上一轮水位, 被淘汰墓碑的最大 generation)`（jsdoc `:706`，函数体 `:710` 起）。
5. **水位为 0 时不写出该字段**：`validateManifestV2` 在 0 时返回**不含该键**的对象（`:330`）；序列化 `serializeManifestV2` 再显式 `delete` 一次（`:411`）。所以「没淘汰过墓碑的清单」字节与加字段之前完全一致 —— 这是 byte-level 兼容的依据。

兼容矩阵（向后 / 向前 / 字节）见 `compat-matrix.md` §5.2。

### 2.2 v2 远端对象布局与提交序（BUG-08 / BUG-14）

v2 通道把一个对象**直接放在对象根下**，远端键就是 `ObjectPath` 本身（`config/settings.json`、`mcp/servers.json`），**不做内容寻址重命名**。对象根由通道实现决定（git 通道缺省 `objects/`，`src/sync/v2/providers/git-provider.ts` 的 `GIT_DEFAULT_OBJECTS_ROOT` / `objectsRoot`）；清单固定为根下的 `manifest.json`（`src/sync/v2/providers/observe.ts:76` 的 `SYNC_V2_MANIFEST_KEY`）。

| 位置 | 内容 | 谁写 |
|---|---|---|
| `<对象根>/<ObjectPath>` | 对象字节；分块时是**指针 JSON** | 执行器逐对象条件写 |
| `<对象根>/manifest.json` | `ManifestV2`（对象表 + 墓碑 + 分区摘要 + 墓碑水位，见 §2.1） | **只有收尾那一次 CAS 写**（`runtime.ts:482`） |
| `<对象根>/chunks/<域段>/<32hex>` | 分块字节 | 分块层（`chunked-provider.ts`） |

**提交序是硬约束**，代码与注释逐行对应（`src/sync/v2/engine/runtime.ts:590`）：

`执行器逐对象写入` → `buildRemoteManifest`（`:470`）→ `writeGuarded(manifestKey, …)` 条件写清单（`:482`，期望值是**执行前**观测捕获的 `manifestHash`，BUG-07 灭 TOCTOU）→ **清单写成功才** `store.write(groupId, 本地基线)`（`:597`）→ `queue.complete(taskId)`（`:602`）。

由此推出三条读侧口径：

- **清单是唯一提交点**：对象字节先落地、清单后提交。清单没更新 = 本轮没发生，读侧不得把「孤立的对象文件」当已同步对象。
- **CAS 失败不推进基线**：`:591` 的注释写明「写失败就不许 `store.write`」—— 基线推进了而远端没接受，下一轮会按「远端未改」误判。
- **任务完成晚于清单**：`queue.complete` 在清单提交之后，中途崩溃只会留一条未完成任务，不会留一条「已完成但远端没有」的任务。

#### 分块层（`chunks/`）

分块是**可选**一层，只对超过单对象上限的对象启用；启用后 `<对象根>/<ObjectPath>` 存的是指针 JSON，不是明文。

| 项 | 值 | 出处 |
|---|---|---|
| 命名空间根 | `chunks/`（`SYNC_V2_CHUNKS_PREFIX`） | `chunked-provider.ts:43` |
| 按密钥域隔离 | 实际前缀 `chunks/<domainSegment(域id)>/` | `chunked-provider.ts:301` |
| 块名 | 128 位随机十六进制（`^[0-9a-f]{32}$`），与路径和内容都无关 | `chunked-provider.ts:59`、`:65` |
| 域 id 缺省派生 | 通道 id + 观测前缀的 sha256 前 8 字节，形如 `git-x#1a2b3c4d` | `security/provider-stack.ts:96` |

指针结构与校验（`chunked-provider.ts:75` 的 `ChunkedObjectPointer`）：

| 字段 | 语义 |
|---|---|
| `schema` / `schemaVersion` | 固定 `dcm-sync-chunked-object` / `1`（`:52`、`:53`）；不匹配即视为「不是指针」 |
| `totalSize` / `totalHash` | 逻辑字节总数与**明文**总摘要；读回后逐块拼完复核，不符 fail-closed（`:365`） |
| `chunkSize` / `chunks[]` | 每块 `{ key, hash, size }`；`hash` 是该块**分块层字节**（即加密层解密后的明文片）的 sha256（`:420`） |
| 上限 | 逻辑对象 ≤ 2 GiB（`:50`）；块数 ≤ 1,000,000（`:56`） |

四条实现约束：

- **块先落地、指针后写**（`:440` 注释）：绝不留下悬空指针；指针写成功才返回逻辑域摘要。
- **同对象内重复块只传一次**（`:421`）：按块摘要去重，但块名仍是随机名 —— 去重不泄露「重复出现在哪里」。
- **块名与内容无关，指针字节进物理域**：写回值是 `plaintextPrimaryRef`（`:441`），`hash` = 明文总摘要、`physicalHash` = 指针字节摘要、`hashDomain: "chunked"`（见 `sync-v2-api-v1.md` §4）。
- **读侧不信任指针**：`detectChunkedPointer`（`:104`）只做形状识别；真正拒绝发生在块名形状（`CHUNK_NAME_PATTERN` `:59`）、内容摘要形状（`CONTENT_HASH_PATTERN` `:62`）、逐块 `size`/`hash` 校验（`:350`）与 `totalSize`/`totalHash` 复核（`:365`）。

### 2.3 远端删除只认「已提交墓碑」（BUG-04 执行侧）

远端对象「不在了」≠「远端删了」。观测窗口、GC、别人清空目录都会让对象消失；只有**已提交清单里有一条墓碑**才是删除意图的证明。执行器据此判定（`src/sync/v2/engine/executor.ts:87` 的 `evaluateRemoteDeletion`）：

| 情形 | 判定 | 结果 |
|---|---|---|
| 调用方没给墓碑事实（`facts === undefined`） | `refuse: tombstone-facts-missing` | **保留本机文件**，转冲突 |
| 水位已知且 `baseline.generation < floor`（墓碑历史被截断） | `refuse: tombstone-truncated` | 同上。「没有这条墓碑」既可能是从没删过、也可能是墓碑被淘汰，**禁止静默复活** |
| 该路径没有墓碑 | `refuse: tombstone-missing` | 同上 |
| 有墓碑且水位不挡 | `allowed` + `tombstoneGeneration` | 才允许跟随远端删除 |

事实由 `runtime.ts` 用**执行前捕获的远端清单**填（`observed.tombstones` + `tombstoneFloorOf(observed)`，形状见 `executor.ts:62` 的 `RemoteTombstoneFacts`），执行器只消费、不自己推。水位为 `null`（老清单）按「可能被截断」保守处理 —— 与 §2.1 第 3 条同一条口径，**绝不当成 0**。

一句话：**没有墓碑就删本机文件 = 用一次观测事故换用户数据丢失**。所以「零删除」是默认，删除是例外且必须有证据（`cc0d948c`）。

### 2.4 对象的显式分区归属：`ObjectEntry.sectionId`（BUG-06）

**问题**：`pluginData` / `pluginFiles` / `pluginAssets` / `customData` 四个分区的对象根都是同一条 `''`。只靠路径前缀反推归属会**串台** —— 只推 `customData` 会把远端的 `pluginData` 对象算进本分区，再按「本机没有 = 本机删了」把它们删掉。

**字段**：`ObjectEntry.sectionId?: SectionId`（`contracts.ts:50`）。**可选**，缺省 = **归属未知**：消费侧不得填默认值、不得按路径猜、也不强制升级清单。

**往返**：`validateObjectEntry`（`model/manifest.ts:360-368`）把它**原样保留** —— 不是「放过未知字段」，而是校验后写回条目（且必须是已注册分区 id）；缺失不拒绝整份清单。所以远端清单能带住归属。

**生产者（两边都写）**：执行单元本来就知道自己扫哪个分区 ⇒ `markLanded`（`executor.ts:443`）带上 `item.sectionId`，`LandedObjectRecord.sectionId?`（`coordinator/types.ts:97`）一路传到：

- `advanceLocalBaseline`（本机基线）：`landed-baseline.ts:170`；
- `buildRemoteManifest`（远端清单）：`landed-baseline.ts:247`。

两处都是「**有才写、没有不写**」（`...(record.sectionId === undefined ? {} : { sectionId: record.sectionId })`），所以无归属的对象不会凭空多出一个键（`hasOwnProperty('sectionId') === false` 有断言钉住）。

**消费**：`sectionIdOfEntry(entry)`（`executor.ts:246`）读它；`ownsObject(candidate, path, section)`（`:260`）两条路**不可混用** —— 有字段**只认它**，无字段才回退 `pathBelongsToSection`（`:267-268`）。两个消费点：`:417`（评估集准入）与 `:430`（基线侧对象过滤）。

**唯一残留（归 R2）**：远端 listing 里**首次出现、且基线/本机都没有该路径**的对象 —— `RemoteObjectRef` 不带 `sectionId`，`execute` 也拿不到远端清单，只能回退前缀。彻底消掉要把远端清单传进 `execute`、按 `manifest.objects[path].sectionId` 反查，属接口扩展。**旧清单（无该字段）回退前缀是兼容要求，不是缺口。**

**兼容口径**：无字段 = **归属未知**，按路径回退；**不静默填默认值**（填成某个分区就等于替对端认领对象）、**不强制升级清单**。双向矩阵见 `compat-matrix.md` §5.4。

**正面证据**：`runtime.test.ts` 的 `n)` 端到端（真 push → 读回 `manifest.json` → `objects['settings/a.json'].sectionId === 'settings'`，且 `sectionIdOfEntry` 对读回来的条目仍返回 `'settings'`）；`landed-baseline.test.ts` 的「不带 ⇒ `hasOwnProperty` 为 false」；`manifest.test.ts` 的往返与「旧清单读回仍是 `undefined`」；`executor.test.ts` 的 `m)` 四同根分区不串台。

## 3. 内容寻址外置（大文件分区）

**目的**：会话日志是「大且多数 push 不变」的内容。内联进每份快照会让 WebDAV 通道
每次复制一遍整份字节（保留 10 份 = 最多 10 份），git 通道每次也要重写工作树。

**布局**：与快照同根共享一个内容寻址仓。

| 通道 | blob 位置 | 索引 |
|---|---|---|
| git | `blobs/<sha256>`（与 `snapshots/` 同级，同一次 commit） | 无（目录即索引） |
| webdav | `<col>/blobs/<sha256>` | `<col>/blobs-index.json`（`{ "<sha256>": <mtimeMs> }`） |
| s3（五家兼容商） | `<prefix>/blobs/<sha256>` | `<prefix>/blobs-index.json`（`{ "<sha256>": <mtimeMs> }`） |

> **gist 通道刻意不做外置**：GitHub Gist 一次 GET 返回**全部文件内容**、单文件内容超限会被**截断**、文件数有上限 —— 三条都会撞上「逐文件外置大分区」的做法。因此 gist 定位是「**配置类分区的低门槛远端**」，会话这类大分区请走 git / webdav / s3（能力边界登记于 `known-gaps.md` **G-34**）。
>
> **gist 也物理装不下附件分区（`attachments`，同属 G-34）**：gist 里每份快照就是**一个 JSON 文件**，
> 读回解析上限 `MAX_OWN_PAYLOAD_JSON_BYTES = 512 MiB`（`src/utils/json.ts`），二进制还要按 `$bin`
> 走 base64 再放大 **+33%**（`src/sync/snapshot-json.ts` 的 `encodeFileData()`）—— 附件（对话里的图片、
> 文件对象）很容易把单文件顶到上限。因此 **含附件的 push 必须显式失败**：`upload()` 在发出任何请求之前抛
> `SyncTransportError`（`kind='client'`、`retryable=false`、机器码 `GIST_ATTACHMENTS_UNSUPPORTED_CODE`
> = `attachments-unsupported`、用户文案键 `sync.gistAttachmentsUnsupported`）。**绝不静默裁剪**：
> 裁掉附件继续推 = 远端多一份「看起来成功、实际缺东西」的快照；也**没有部分写入**（零请求、零 PATCH、
> 不建半截提交）。判据同时看 `manifest.sectionIds` 与明文 `sections.attachments` 两条（加密快照只靠 manifest）。

**载荷形态**：走外置的分区（当前 `sessions` 与 `attachments`）在快照里不再是
`{ version: 1, files: [{ relativePath, data }] }`，而是引用形态：

```json
{ "version": 1, "blobRefs": [ { "relativePath": "--p--/u1/session.jsonl.zstd", "blobHash": "<sha256>", "sizeBytes": 12345 } ] }
```

- 散文件布局下，该分区**不建** `<prefix>/` 目录，改写 `<section>.blobs.json`（同形状）。
- WebDAV 单文件载荷下，该分区直接以引用形态内联在 `sections` 里。

**读写规则（实现方必须遵守）**：

1. 写：按 `contentHash`（缺省现算 sha256）落仓，命中已有 blob 则**跳过传输**；
2. 读：按引用取回字节；**任一 blob 取不到必须硬失败**，绝不降级成空分区
   （静默降级会让用户看到「同步成功但对话没了」）；
3. `sectionHashes` / 索引里的 `sections` hash 一律按**明文分区**计算（不是引用形态），
   这样拉取侧不解仓也能比较变更；
4. 加密快照**永不外置**（整份 `sections` 是密文，没有可拆的文件分区）；
5. **逐文件 `contentHash` 校验必须硬失败**：走外置的分区（当前 `sessions` 与 `attachments`）读回时，
   引用里的 `blobHash` **就是**该文件的 `contentHash`，取回字节后逐文件比对；任一文件不符 ⇒ 整轮读快照
   **硬失败**，`attachments` 分区的错误码是 `sync.layoutAttachmentHashMismatch`（文案键同名，
   带 `{section}` / `{path}` / `{hash}` / `{actual}` / `{size}` 五个参数；实现锚点
   `src/sync/layout.ts` 的 `refsOptionsFor()` 与 `src/sync/blob-store.ts` 的 `refsToSection()`）。
   它与 section 级 `sync.layoutFileSectionHashMismatch` 是**两个不同故障面**：「某几个 blob 的字节被改」
   与「整个分区被删空 / 声明哈希不符」——用户侧必须能分开看，不得合并成一句。

**并发写入（通道实现必须遵守）**：快照索引（`index.json` / `<prefix>/index.json` / gist 索引文件）是读改写形态，
通道**必须**用条件写（WebDAV / S3 的 `If-Match`，索引本不存在则 `If-None-Match: *`；服务端不实现 `If-\*` 时见 §7.5——
阿里云 OSS 的 PutObject 收到 `If-Match`/`If-None-Match` 一律回 400 `InvalidArgument`（错误码 0017-00000245），
只能用 `x-oss-forbid-overwrite: true`，索引已存在时退化为写前 HEAD 复核 ETag）保护它：读到的 ETag 与实际写入之间
若远端被其它设备改过（HTTP 412，S3 兼容端点可能是 409），**必须中止本次写入并如实报错**，绝不覆盖别人的索引条目。
服务端不返回 ETag / 不实现条件写时退化为无条件写（行为与本条引入前一致），但**不得**把「拿不到 ETag」判成本次同步失败。

> **gist 通道是这条规则的例外（issue #110）**：GitHub 的 `PATCH /gists/{id}` 对**任何**条件请求头都回
> `400 Conditional request headers are not allowed in unsafe requests unless supported by the endpoint` ——
> 与 ETag 强弱无关。故 gist 通道的写（upload / delete）**一律不带条件头**，也没有写前并发保护，
> 改用**写后复核 + 有界重做**：PATCH 之后重读索引，校验「本次条目已落盘 / 目标已消失」且「读前看到的条目一个不少」，
> 不成立就整轮重做（最多 3 轮）；仍不成立抛 `index-conflict`（错误码 `index-conflict`，用户文案键 `sync.gist.indexConflict`）。
> **残余窗口如实登记**：别人在「我们读取索引」与「我们 PATCH」之间写入的条目仍会被覆盖（快照载荷本身不丢）。
> 需要强并发保证请使用 git / webdav / s3 通道（索引写是条件写）。

**GC**：删除快照后回收无人引用的 blob。

- 保护窗口 `BLOB_GC_MIN_AGE_MS = 10 分钟`：窗口内的 blob 一律不删（防与并发 push 竞态）；
- 任一引用文件/快照读不出来 → **本轮直接放弃**（宁可留垃圾，不可删在用的）；
- 失败只记日志，不影响删除快照本身的结果。

> ⚠️ **跨版本不兼容（登记于 `known-gaps.md` G-19）**：本格式不做协议协商，**同步通道两端应使用同一插件版本**。
> 附件分区（`attachments`）上线后，「旧客户端会怎样」不能再用一句「静默忽略」概括；按当前实现口径分条写清：
>
> - **读回不看调用方想要哪些分区**：`readSnapshotFromDir()` 的选项只有 `missingFileDir` 与 `blobs`，
>   **没有 `sections` 白名单**（`src/sync/layout.ts` 的函数签名），它按 `manifest.sectionHashes` 声明的
>   **全部分区**逐个读回；`opts.sections` 只出现在写侧（决定哪些分区落成引用形态）。
> - **认识 `attachments`、也认识外置引用的旧客户端**：会把该分区的**全部 blob 下载并逐文件校验**；
>   任一 blob 缺失（`sync.blobMissing`）或字节不符（`sync.layoutAttachmentHashMismatch`）⇒
>   **整轮读快照硬失败**，没有「这个分区我不要、跳过它」的分支（`readSnapshotFromDir()` 的外置引用分支
>   与 `refsOptionsFor()`；git 通道把 `blobs: this.blobSink(fsx)` 交给**同一条**读回路径，缺 blob 一样硬失败）。
>   目录缺失那条老降级（`missingFileDir='empty'`）只对**未声明内容**的空分区成立：manifest 一旦声明了该分区，
>   `assertSectionHash()` 就让「降级成空分区」变成硬失败 —— 「认不出来 ⇒ 丢内容但不崩」只成立于没有声明哈希校验的极老实现。
> - **更老的客户端**（分区注册表里还没有 `attachments`）：manifest 一声明该分区就撞
>   `sync.layoutManifestSectionUnsupported`（同一函数开头的分区白名单校验），同样不是静默忽略。
> - **「静默忽略」只发生在落地阶段**：整份快照下载完成之后，引擎才用 `pullSectionIds()` 过滤本次要走的分区
>   （唯一落地调用点是 `snapshotToZip(tempSnapshot, this.pullSectionIds())`）—— 此时的表现是
>   「不写本机、也不删本机」，而不是「读的时候假装没看见」。
> - **落后设备与最新设备之间附件不同步**：落后设备的后续 push 不含 `attachments`，按「缺失非删除」的口径
>   不会删掉新设备上的附件；本格式**不强制全设备升级**，代价就是这条不对称。

## 4. 会话删除墓碑（`deletedSessions`）

**问题**：会话按快照整体搬运。机器 A 删掉对话 X 后 push，B 拉最新快照不会拿到它；但 B 若
之后**显式拉一次更旧的快照**（UI 有历史快照下拉），X 就回来了，B 下次 push 又把它带回 A。

**格式**：`manifest.deletedSessions` = **累积**的会话单元 id 列表
（`sessions:<projectKey>/<sessionId>`，与分区选择/单元 id 同一命名空间）。

**产生（push 侧）**：

```text
本机现存集合 = adapter.listAllUnitIds(ctx)      // 全量枚举，不是本次勾选
新删 = 上次推送记录集合 − 本机现存集合
墓碑 = union(此前墓碑, 新删) − 本机现存集合     // 本机又有实体 → 撤销墓碑
```

- 上次推送记录集合存于 `sync-state.json` 的 `sessionUnits`；
- 三情形一律**不动**既有记录：本次没推 `sessions` / 适配器不支持全量枚举 / 本机枚举为空或失败
  （把「读不到」当「全删了」会一次性标错几百条）；
- 上限 `MAX_SESSION_TOMBSTONES = 5000`（FIFO 保留最新）。

**消费（pull / preview / merge 侧）**：把墓碑命中的会话单元从**将要导入的载荷**里剔除
（按 relativePath 的前两段，整目录一起踢）。这**不删除本机已有数据** —— 删除是不可回滚的
用户动作，本实现只阻止「复活」。

**边界（不谎报能力）**：

- 墓碑随快照传播，因此**只拉过旧快照**的机器看不到更新的墓碑；
- **不代本机删除**（登记于 `known-gaps.md` G-20）。

## 5. 分区选择（宿主侧持久化，不在远端格式内）

`sync-selection.json`（按通道独立）决定推什么：

| 字段 | 语义 |
|---|---|
| `mode` / `sections` | 缺省 `mode='default'` = 全部 portable 且 `defaultIncluded` 的分区（`src/sync/sync-selection.ts:101`、`:134-139`，此时 `sections` 不参与）；只有 `mode='advanced'` 且 `sections` 非空才以勾选集合为范围 |
| `sessionsLimit` | `sessions` 勾选时只带「最新 N 个」（按会话日志 mtime 倒序；0 = 不带） |
| `sessionsInclude` | **显式点名的会话单元**；非空时**优先于 `sessionsLimit`**（用户点名的必须赢） |
| `deletePlugins` | 缺省 `false`。**只决定删不删，不决定合不合**：plugins 分区**恒参与**按键三方合并（`src/sync/plugin-removals.ts` 的 `mergePluginsSection`：插件按 `name`、patch 行按 `file`+`lineId`、tarball 按 `packageName`、`patchFiles` 按 `relativePath`，`pnpmWorkspace` 走 JSON 三方），与开关无关。开启后跟随远端删除插件：只删「共同祖先还有它、远端没有、本机未改过版本」的包，且只在 plugins 分区本轮真正应用那一轮执行（同文件的 `planPluginRemovals`）；关着时跟随删除降级为「保留本机条目并逐项写 switch-off」，合并本身照常进行（issue #132 的原始实现让关着时退回通用数组合并，issue #145 已修正）。宿主自身与 `bundlesOnly` 条目永不删 |
| `retention`（远端保留） | 来自 `backup-schedule.json`：远端快照裁剪走 GFS（keepDays/keepLast/keepMonthly/keepYearly）；`keepDays`（近 N 天全留，0 = 关闭）与定时备份清理同口径，缺省 = 最近 10 个（与旧硬编码 FIFO 逐字等价） |

## 6. 云端点通道（s3 / gist）的配置形状与密钥纪律

> **性质**：本节描述**通道配置**（不是远端快照载荷）。git / webdav 的配置住在 `sync-config.json`；
> 云端点通道的**非密字段**住在独立文件 `sync-cloud-config.json`（`CLOUD_SYNC_CONFIG_FILE`，`schemaVersion: 1`；
> `active` 记录每条通道当前选用的 provider —— 缺省时读侧按「唯一已保存者」推断，**多家并存不猜**）。
> 通道枚举 = `SYNC_CHANNELS = ['git', 'webdav', 's3', 'gist']`（声明处 = 零依赖 `src/utils/shared-constants.ts`，
> 宿主 `sync-config.ts` re-export，客户端运行时 import 同一常量）。

**非密字段（会落盘、可回显）**：

| 通道 | 字段 | 语义 |
|---|---|---|
| s3 | `provider` | `s3` / `oss` / `cos` / `minio` / `kodo`（五家共用同一份 SigV4 实现，差异在 endpoint / region / 寻址风格 / 签名方言） |
| s3 | `endpoint` | 对象存储端点（http(s)，**不含凭据、不含桶名**），如 `https://s3.us-east-1.amazonaws.com` |
| s3 | `region` | 签名作用域里的 region（如 `us-east-1` / `cn-hangzhou` / `ap-guangzhou`） |
| s3 | `bucket` | 桶名 |
| s3 | `prefix` | 对象键前缀（缺省 `dsh-config-manager`） |
| s3 | `accessKeyId` | AccessKey **ID**（标识符，可回显；**不是**密钥） |
| s3 | `pathStyle` | path-style 寻址开关（缺省取变体默认：MinIO `true`，其余 `false`） |
| s3 | `dialectId` | 可选：显式覆盖签名方言（`aws4` / `oss4`）；非法值在解析期被忽略（回落变体默认） |
| git | `subdir` | 仓库内子目录前缀（缺省空 = 仓库根；允许 UTF-8 与 `a/b` 嵌套，拒绝绝对路径 / `..` / 反斜杠 / 空段 / `.git` 段）。改前缀 = 换一套互不互通的同步历史 |
| gist | `gistId` | 目标 gist id（十六进制串） |
| gist | `apiBaseUrl` | GitHub API 根（缺省 `https://api.github.com`；GitHub Enterprise 可改） |
| gist | `filePrefix` | gist 内文件名前缀（缺省 `dsh-sync`；改前缀 = 同一 gist 里换一套互不干扰的同步数据） |
| 两者 | `secretStored` | **布尔标记**：密钥是否已在 DSH 凭据槽位。**只回标记，绝不回值** |

**密钥纪律（硬约束，第三方实现者请照抄）**：

1. **值只在 DSH 凭据槽位**：AccessKey **Secret** / Gist **Token 的值**绝不写进 `sync-cloud-config.json`、快照、日志或任何响应。槽位引用 = `cloudSecretRef(provider)`：`DSH_CONFIG_MANAGER_SYNC_S3_SECRET_ACCESS_KEY` / `..._OSS_...` / `..._COS_...` / `..._MINIO_...` / `..._KODO_...` / `DSH_CONFIG_MANAGER_SYNC_GIST_TOKEN`。
2. **只写不回读**：写入经 `CloudSecretWriter` 的 `set(ref, value)` / `has(ref)` —— 该端口**故意没有 `get()`**（结构性保证，不靠纪律）；回传 UI 的 `CloudChannelView` 只带 `secretStored` 布尔。
3. **读侧丢弃手写密钥字段**：即使有人把 secret / token 直接写进 `sync-cloud-config.json`，读侧也一律**丢弃**（绝不回读、绝不回传）。
4. **加解密密码同族**：`syncPasswordRef('ENCRYPT'|'DECRYPT', 's3'|'gist')` → `DSH_CONFIG_MANAGER_SYNC_{ENCRYPT|DECRYPT}_PASSWORD_{S3|GIST}`，值只在进程内存 / DSH 凭据槽位，**永不落盘**。
5. **断开通道即清槽位**：`/sync/config` 的 clear 分支 unset 该通道的密钥槽位（s3 → 五家全清）与加解密密码槽位，并关 autosync。
6. **gist 不做内容寻址外置、也不收附件**（§3 的例外）：会话这类大分区请走 git / webdav / s3；含 `attachments` 的 push 直接失败（`sync.gistAttachmentsUnsupported`，能力边界见 `known-gaps.md` G-34）。
7. **SEC-01 导入与恢复不落地（W2 / W5）**：`sync-cloud-config.json` 与 `sync-config.json` / `sync-autosync.json`（含 `sync-profiles/<profile>/` 下同族文件）均受 `src/core/sec01.ts` 保护：既不纳入导出收集，也在配置包导入与旧快照恢复时强制跳过，绝不被远端包或历史快照覆写或删除本机云端点配置。

## 7. 三方合并与冲突裁决（应用侧契约）

> **性质**：本节描述**同步引擎在下行/合并时**的判定与基线纪律，供第三方实现者对齐；
> 实现锚点 = `src/sync/merge.ts`（纯函数合并）、`src/sync/text-merge.ts`（行级/JSON 合并）、
> 已移除的 v1 `sync-engine`（`merge` / `previewMerge` / `applyMergeResolutions`）、
> `src/routes/sync.ts`（`/sync/merge-preview`、`/sync/apply-merge`）。

### 7.1 三方输入与分区决策

合并输入是**三个**分区视图（不是两方 diff）：

| 位置 | 来源 | 说明 |
|---|---|---|
| `local` | 本机此刻的真实导出（密钥已过 scanner 剥离） | 与 push 同口径 |
| `remote` | 下载的远端快照 `sections` | 墓碑命中的会话单元先剔除 |
| `ancestor` | 本机保存的**共同祖先副本**（`sync-state.ancestorId` 指向的目录） | 副本缺失/被裁剪 → 退化为无祖先 |

分区决策是**闭集 5 值**（`MergeDecision` + `'conflict'`）：

| 决策 | 判据 | `merged` |
|---|---|---|
| `skip` | localHash == remoteHash（或无实质变化） | 无 |
| `useRemote` | 仅远端相对祖先改动 | 远端整分区原值 |
| `keepLocal` | 仅本地相对祖先改动 | 本地整分区原值 |
| `merge` | 双侧都改且**精细合并成功、无残留冲突** | 合并结果（+ `autoMerged` 变更点数） |
| `conflict` | 双侧都改且无法安全自动合并（含无祖先） | **无**（绝不返回半成品） |

**`merge` 绝不等于 `useRemote`**：把自动合并报成「用了远端」会让界面/日志谎报数据来源。
精细合并规则：JSON 分区按**递归对象键**合并（数组**绝不按索引合并**，双侧都改即冲突）；
文件类分区（`{version:1, files:[...]}`）按 `relativePath` 逐文件合并，双侧都改的**文本**文件再做行级三方合并
（CRLF/LF 逐字保留；> 1 MiB 或二进制不做文本合并）。
**形状闸门**先于一切取舍：任一侧分区值不是普通对象（例如被破坏成字符串）→ `conflict`，绝不原样采用；
一侧为文件类、另一侧为 JSON 分区 → `conflict`。

### 7.2 冲突成因（`reason` 闭集）

| reason | 含义 |
|---|---|
| `both-modified` | 双侧改同一处（含文本行重叠） |
| `overlap` | 文本/JSON 值级重叠（底层成因，界面按 both-modified 措辞） |
| `modify-delete` | 本机改、远端删 |
| `delete-modify` | 本机删、远端改 |
| `no-ancestor` | 无共同祖先 → 差异一律待裁决（拒绝猜测） |
| `binary` | 二进制文件，未做文本合并 |
| `too-large` | 超过文本合并字节上限 |
| `array` | 数组双侧都改（不按索引合并） |
| `format` | 分区值形状不合法（不可信载荷） |
| `section` | 分区形态不一致（文件类 vs JSON） |

冲突条目携带 `path`（JSON 分区为**点号路径**、文件类为 `relativePath`、整分区为 `$`）、`kind`（key/file）、
`autoMergeAttempted`，以及 `local`/`remote`/`ancestor` 原始值（只读预览接口只下发**截断并脱敏**后的文本预览）。

### 7.3 基线推进规则（硬约束）

| 情形 | `lastSnapshotId`（远端指针） | 说明 |
|---|---|---|
| push 成功 | → 本次快照 id | 同时写 `ancestorId`（未加密时）与各分区 hash |
| push 被前置检查拒绝 | **不动** | 不 upload、不改 `sections`/`lastSyncAt` |
| apply/合并**失败**（含整体回滚；含关闭「失败时整体回滚」后的分区级部分落地） | **不动** | 失败不是「部分成功」。唯一例外见 §7.3.1「第二个来源」：干净分区照常落地并随本轮上行按上一条「push 成功」只记自己的 hash，失败分区整块未落地，**远端指针本身仍不动** |
| apply/合并成功但**仍有未裁决冲突**（或用户 `action='skip'`） | **不动**，并写 `pendingMerge` | 未裁决冲突下一轮必须重新出现，绝不静默丢一侧改动 |
| 全部裁决完且应用成功 | → 本次远端快照 id，清空 `pendingMerge` | |
| push 有分区仍在等裁决、或上一轮未落地（unlanded，见 §7.3.1）（`skipSections` 扣下 ∪ 恒扣） | **只记已推分区**，被扣分区保持原 hash | 被扣分区不算「已同步」，下一轮照旧需要裁决；若此前远端已推进且 `pendingMerge.remoteSnapshotId === latest`，仅允许带 `skipSections` 且有非扣下本地改动时推上去：新快照原样保留远端已改动但未裁决/未修改的分区，本地仅推进已推分区 hash，祖先副本保留原未推送分区的共同祖先，`pendingMerge.remoteSnapshotId` 同步更新为新快照 id（保留原 `since`）。**未落地分区同样「不算已同步」，但原因不是待裁决**：不进隔离分支（隔离只吃冲突类），清空条件只有「本轮 applied 且本轮无未生效项」 |
| push 全部分区都被扣下（待裁决 / 上一轮未落地（unlanded） / 仅被扣分区有本地改动） | **不动** | 返回 `{ ok:true, snapshotId:'', sections:[], skipped }`：`skipped` 按**唯一来源**分两档 —— 零冲突类且只有未落地 ⇒ `'all-unlanded'`；其余（待裁决、混合、纯点名）⇒ `'all-conflicted'`（客户端只有两档文案，这一档会被说成冲突）。零远端写入、零基线变化、`pendingMerge` 原样（`since` 保留） |

- **基线以「实际落地的本地导出」为准**（不是 merged 载荷）：适配器写回时可能自增
  revision 这类派生字段（真机 settings 即如此），拿 merged 载荷记基线会让下一轮把「只有派生字段不同」
  判成双侧改动 → 每轮重复冲突、无法收敛。重新导出失败时**不推进基线**并如实告警
  （引擎消息键 `sync.baselineRexportFailed`）。
- `ancestor` 目录（本地祖先副本）是**可缺失**的：加密快照不发明文副本、副本会被裁剪 —— 缺失时退化为
  两方合并（所有双侧差异呈现为 `conflict`），**绝不上抛成整轮失败**。
- `pendingMerge` 记录 `{ remoteSnapshotId, sections, since }`（同一远端快照上的连续待裁决保留首次时间）。
- **推送目标必须减去待裁决分区与未落地分区**：`skipSections` **不传** = 不扣冲突类（手动推送照旧）；**传了（含空数组）就扣** ——
  实际扣下 = 点名分区 ∪ 磁盘上 `pendingMerge.sections`（自动同步本轮没判出新冲突时也必须传空数组，否则上一轮
  留下的待裁决会在别的分区有改动时被推上去）。`force` 只让**冲突类**让路（点名 + 磁盘待裁决），**不解除未落地**（§7.3.1）。
  **未落地（`unlandedSections`）是独立来源、恒扣**：`skipSections` 传不传、是不是 `force` 都不影响 —— 三个来源的并集只由
  已移除的 v1 `push-skip` 的 `resolveHeldSections()` 算、只由 `resolvePushTargets()` 减（唯一过滤点）。同一集合也用于 `previewPush()`（预览 = 实际）。
  推送成功后 `pendingMerge` 只剔除**真正推上去**的分区（不在候选里的分区记录保留）。
  `skipped:'all-conflicted'`/`'all-unlanded'` 都是**成功但什么都没做**，界面不得显示成「已推送」；两档的分派规则见 §7.3.1。
  预览与 push 同口径：`previewPush()` 全被扣下时返回 `{ ok:true, skipped, sections:[] }`（`skipped` 与实推同档、`message` 同一句）
  （`ok:false` 只留给「没有任何可同步分区」），两种空目标文案不同。
  「同口径」只在**同一份 `opts`** 下成立；跨入口的差异全部来自调用方传没传 `skipSections`，四个生产入口：

  | 入口 | 传参 | 与磁盘待裁决的关系 | 与未落地（unlanded）的关系 |
  |---|---|---|---|
  | 自动同步 Phase C（`autosync-scheduler.ts`） | 本轮 `heldUp` 分区 | 显式点名 ∪ 磁盘 | 恒扣（本轮未生效项 ∪ 磁盘 `unlandedSections`） |
  | GUI 立即推送（`routes/sync.ts` 的 push） | `[]` | 读磁盘：没裁决过的分区一律不上行 | 恒扣（与传参无关） |
  | GUI 预览（`routes/sync.ts` 的 previewPush） | `[]` | 与上面的实推同集合 | 恒扣，且与实推同排程、同 `message` |
  | agent `config_sync_push`（`core/model-tools.ts`） | `[]` | 同上（模型不掌握待裁决，不能替用户裁决） | 恒扣（模型也不掌握落地结论） |

  `force:true` 只让**冲突类**恒不扣（强推 = 用户明确覆盖），未落地照样扣；`skipped:'all-conflicted'`/`'all-unlanded'` 在自动同步台账里必须落成
  「成功但跳过 + 原因」，不得记成 `success`/`direction:'push'`（自动同步另有 `skipReason` 档：`all-unlanded` / `unlanded` 分开记）。
- **`conflictPolicy='local'` 的触发条件是「本轮冲突 ∪ 磁盘 `pendingMerge.sections`」**：local 是用户的长期决定，
  只对本轮新冲突生效会让存量待裁决永远等一个不会再来的「本轮冲突」——既不推也不报错地空转（issue #146 F9）。
  存量被 force 消解时台账记 `skipReason='conflict-kept-local'` 并列出被覆盖的分区（`conflictedSections`），
  状态 `partial`（覆盖了远端就不是干净的成功）。首轮 / 远端有新快照两道高危闸不变：即使有存量也降级 `ask`（`forced=true`）。

### 7.3.1 未落地分区（unlanded）

issue #155：**部分应用不得回推**。上一轮恢复只装上了一部分插件时，未生效项是刻意非致命的 `warning`，分区仍被整块记成
applied —— 若没有任何地方单独记住「这一块没真的落地」，下一轮推送就会把已知不完整的本机状态推回远端
（真机：`plugins` 21 个只装上 18 个，远端被压成 18，来回横跳）。

- **定义**：`SyncState.unlandedSections?: SectionId[]`（可选字段，**不升 `schemaVersion`**；缺字段 / 形状不符一律当空集）。
  内容 = 上一轮 **applied 但仍有未生效项**的分区。判据只认 `ImportIneffectiveItem.sectionId`（真分区 id，
  已移除的 v1 `unlanded` 的 `ineffectiveSectionsOf`）：`adapter` 是展示串（插件项取到 `'plugin'`，不是 `'plugins'`），**绝不**用它派生分区；
  用户主动 `skipped` 的项**不算**未生效 —— 用户的决定不是缺陷。
- **第二个来源：关闭「失败时整体回滚」后的写入失败**（自动同步设置项，per channel，缺省**开** = 本节描述之外的既有行为逐字不变）。
  关闭后，本轮「写了又失败」的项由引擎合成未生效项（已移除的 v1 `partial-apply` 的 `failedAsIneffective()`：只收能映射到真分区的项，
  映射不到的按 `hasUnattributedIneffective` 走保守侧），失败分区因此整块进 unlanded；**同轮干净落地的分区照常写盘；如有可推改动则照常上行**，
  但本轮 apply **不推进基线**（`settled.landed === null` 直接返回，`recordBaseline` 不被调用，与 §7.3「重新导出失败不推进基线」同一条出口），
  上行侧仍按 §7.3 只记**真正推上去**的分区 hash、被扣分区保持原 hash。报告侧：部分落地时 `ok:false` 但 `applied` 非空、
  并带 `unlandedSections`（调用方据此区分「整笔失败」与「部分落地」，不得只看 `ok`）。手动「一键同步」不受这个开关影响（恒 `rollbackOnError: true`，整笔回滚）。
- **写入时机**：apply / merge 之后由 `recordUnlandedAfterApply()` 落盘（只在集合变化时写；空集 ⇒ `delete state.unlandedSections`，
  盘上不留 `[]`）。集合 =（上一轮 ∪ 本轮未生效）− 本轮**干净落地**的分区；「干净落地」= 本轮 applied **且** 本轮没有它的未生效项
  （只按「应用了」清除是不够的：重新合并常带旧值，未生效项还在，清了下一轮立刻推不完整状态）。本轮没碰过的分区原样保留；
  缺 `sectionId` 的未生效项属「不可归属」，按保守侧处理：本轮 applied 的分区全记未落地（下一轮干净落地即自动解除）。
- **唯一过滤点**：已移除的 v1 `push-skip` 的 `resolvePushTargets()`。`held = 点名 ∪ pendingMerge.sections ∪ unlanded`，
  `targets =（portable ∪ 放行的可选项）− held`；push 与 `previewPush()` 共用它 ⇒ **同一份 `opts` 下预览必等于实际**。
- **恒扣**：`skipSections` 传不传都扣（与冲突类不同），`force:true` 也**不解除**（强推同样不许用已知不完整的本机状态覆盖远端）。
- **不参与的三件事**（审计 AUD-S3-1；这三个消费方只吃 `heldConflicted`）：

  | 消费方 | 只吃 | 为什么 |
  |---|---|---|
  | `canIsolate`（能否进隔离快照） | `heldConflicted` | 把 unlanded 算进前置会让「零待裁决冲突」也建出并上传一张快照（真机发生过） |
  | `carryOverFromRemoteId`（沿用远端被扣分区） | `heldConflicted` | unlanded 不是「远端有别人改过、等我裁决」；它的缺口由 G-35 在**载荷层**补，不进隔离前置 —— 算进去会让零待裁决冲突的轮次也建快照并提出上传（真机发生过） |
  | `buildConflictIsolatedSnapshot({ held })` | `heldConflicted` | 隔离快照只沿用它认识的冲突分区 |

- **清空条件**：只有「本轮 applied 且本轮无未生效项」。推送**不**解除（推送不改变落地事实）；基线也只推进
  `applied − unlanded`（`landedAfterUnlanded`）—— 把未落地分区写进基线等于把不完整状态变成「正确起点」，永久化 #155。
- **远端已有该分区新版本时：能沿用就不拒，沿不了才整轮拒绝**（`sync.pushSkipUnlandedDropped`）：上传的快照只装 `targets`，
  被扣下的分区不在里面 ⇒ 远端最新一份不再携带它们（旧快照仍在历史里，但保留策略会裁）。因此
  `unlandedDroppedByUpload(heldUnlanded, latestMeta.sections, baseline)` 先找出「远端有该分区 hash 且 ≠ 本机基线」的那些：
  其中**远端带着明文副本**的按 **G-35** 填回本轮快照（快照不再缺口，也就不必拒）；沿不了的那些先看两个出口（issue #158），
  都不成立才扣下：返回 `{ ok:true, snapshotId:'', sections:[], skipped:'unlanded-dropped', message }`，零远端写入、基线不动；
  预览与实推**同一句 message**（审计 AUD-S3R2-2；hard 分支的文案在既有键后追加 `sync.pushPreserveRemedy` 的两条出路）。
- **这条拒绝的两个出口（issue #158，判据只有 `unlandedGuardExempt` 一份）**：
  1. `force:true` —— 显式覆盖意图（旧快照仍在远端历史里，可拉回）。可沿用的分区照 G-35 沿用；沿不了的**真的丢弃**，
     故此时必须告警 `sync.pushForceDroppedUnlanded`（加密通道另有 `sync.pushForceOverEncryptedRemote`）。
  2. **本轮载荷已把远端那份带进来**（`remoteCarryOverSnapshotId` 非 `undefined`，即 §7.4 的隔离/继承轮）——
     隔离快照会把缺的分区整份从远端填回（含 `heldUnlanded`），没有东西会被抹掉，再拒就是重复阻断。
     判据是「真的带进来了」，**不是**「有冲突类分区」：`conflictsIntoIsolatingRound()` 要求「前置闸门报冲突 + 显式窄化 +
     非加密 + `heldConflicted` 非空 + `stateBefore.pendingMerge?.remoteSnapshotId === latest.id`」。另一来源是「远端那份与基线分叉」
     （`remoteCarryOverSnapshotId()`）。两个来源在 push 里并成 `carryOverFromRemoteId`；预览只复刻后者 —— 残留差异仅限
     「硬扣下 + 隔离轮」（明文下可沿用的分区不会硬扣，硬扣只剩下被排除沿用的 `sessions`），见证据库 #158 一节。
- **扣下的状态位（issue #158）**：`skipped:'unlanded-dropped'` + `ok:true` + `snapshotId:''`，**`conflict` 不置位**。它是「按设计扣下」（与 `all-unlanded` 同一口径：一个分区都没上行 = 成功但跳过，不是故障），所以
  既不能借待裁决冲突（`all-conflicted` 会把用户送去一个点不出东西的裁决入口），也不能落进 `ok:false`（手动推送的终局回执会变成「推送失败」、
  自动同步会记 `failed` 并累加连续失败）。自动同步台账与界面同码 `skipReason='unlanded-dropped'`；`force` 与沿用成功的轮次根本不进这一档。
- **加密通道（issue #158）不再「守卫永不拦」**：加密快照的明文 hash 表恒空（`transport.ts`）⇒ 沿用取不到明文 ⇒ 按上一行退回
  整轮拒绝（`sync.pushPreserveFailed`：修好读权限重试 / 关闭加密后重试）。只有「远端清单里根本没有该分区」才放行 —— 那时没有
  可丢的东西。#158 已定案：加密通道**维持整轮拒绝**（`remoteCarriesButUnreadable` 靠 `manifest.sectionIds` 在密文状态下也判得出），
  不降级成「告警放行」；用户的显式覆盖走 §7.3.1 的 `force` 出口，代价以 `sync.pushForceDroppedUnlanded` /
  `sync.pushForceOverEncryptedRemote` 两条告警如实披露。**不得声称「沿用远端副本」在加密通道可用**。
- **`unlandedSections` 是设备级状态，与通道无关**：它落在 `sync-state.json`，回答的是「**本机**哪些分区没落地」——而各通道同步的是
  同一批本机文件 ⇒ **任一通道的界面展示的都是同一份清单**，切换通道看到相同内容不是数据错位，也不得据此判定某通道自身的落地失败。
  实现上 `buildAutosyncStatusByChannel()` 读一次状态文件（`readUnlandedSections()`）后给每个通道回填同一份；界面只在当前通道卡上渲染。
  按通道拆分只有在「落地状态本身按通道记账」时才成立，当前不成立。

### 7.4 push 前置：远端推进检测与 `force`

- 判据：本机已有基线（`lastSnapshotId !== ''`）且远端最新快照 id ≠ 基线 id → 默认**拒绝本次 push**：
  返回 `{ ok:false, snapshotId:'', sections:[], conflict:true, warnings, message }`（**不抛错**），
  零远端写入、基线字段零变化；界面据此引导「先同步远端」。
- **例外（分区级冲突扣下推非冲突改动）**：调用方显式传入 `skipSections`、存在非空 `held` 分区、非加密通道、且 `state.pendingMerge?.remoteSnapshotId === latest`（说明该版远端快照已评估过并记录待裁决分区）时，允许把不冲突且本地确有改动的分区推上去，并在新快照中沿用该远端快照的被扣与远端已改写而本地未动之分区（若非扣下分区也发生双侧改动或远端为加密快照，仍按冲突拒绝）。**例外只对「冲突类」held 生效**：前置判据吃的是 `heldConflicted`（`pendingMerge.sections`），未落地（unlanded）既不是例外条件、也不进隔离快照（§7.3.1）。
- **另一道前置（未落地 / 导不出的分区会被上传抹掉）**：`unlandedDroppedByUpload` / `exportFailedDroppedByUpload` 一旦发现远端已有这些分区的新版本，先按 **G-35** 尝试沿用远端明文副本（沿用成功就不拒、快照不缺口）；沿不了的那些才扣下 `{ ok:true, snapshotId:'', sections:[], skipped:'unlanded-dropped', message }`（#158 起单开一档、**不置 `conflict`**、零上传；不是「远端已推进」那句文案，也不借它）；两个出口（`force` / 本次载荷已沿用远端那份）与状态位口径见 §7.3.1；加密通道恒落在「沿不了」一侧。**被点名 `skipSections` 与待裁决冲突分区不在沿用候选里**（G-35 第 2 条）。
- 首次同步（无基线）与远端为空**不拦**；`list()` 读不到时**不把「读不到」当「没变」**：照常继续但如实告警。
- `force: true` 是**显式覆盖意图**：跳过该检查直接推送（用户确认要覆盖远端时使用）。
- 通道自身的条件写（§3 索引 `If-Match`）是**另一道**防线：两者互补，不互相替代。

### 7.5 通道能力边界（如实）

| 能力 | git | webdav | s3（五家兼容） | gist |
|---|---|---|---|---|
| 索引条件写（`If-Match` / `If-None-Match`） | 不适用：git 通道的并发保护来自**快进/非快进语义**（工作副本侧 `pull/fetch` + `push`；`push` 被远端拒绝（`! [rejected] ... (fetch first)`）→ `SyncTransportError(kind='conflict')`），**不是** ETag 条件写 | ✅（服务端支持时） | ⚠️ **分方言**：AWS/MinIO/COS/Kodo ✅（412/409 视为冲突）；**阿里云 OSS ❌ 无 If-\***（400 InvalidArgument 0017-00000245），首推改 `x-oss-forbid-overwrite`（409 FileAlreadyExists，语义等价），索引已存在则写前 HEAD 复核 ETag —— 非原子；且该头在**开启/暂停版本控制**的 Bucket 上无效（首推保护降级为无条件写）—— 残余窗口如实登记在本表与 `docs/evidence/sync-channel.md` | ❌ **弱 ETag 不做 `If-Match`**：无条件 PATCH + **写后复核重做 ≤3 轮**，仍冲突抛 `index-conflict` |
| 大分区内容寻址外置（§3） | ✅ | ✅ | ✅ | ❌（刻意不做，G-34） |
| 同步附件分区（`attachments`，§3） | ✅ | ✅ | ✅ | ❌ 含附件 push 显式失败 `sync.gistAttachmentsUnsupported`（G-34；不裁剪、零部分写入） |
| 推送时沿用远端副本（未落地 / 导不出的分区，G-35） | ✅ | ✅ | ✅ | ✅（明文快照即可；不提附件） |
| 加密快照 | ✅ | ✅ | ✅ | ✅（但不外置） |
| 远端推进检测（§7.4） | ✅ | ✅ | ✅ | ✅（依赖 `list` 能读全索引） |

> 「沿用远端副本」（G-35）与「窄化报数」（G-36）都是**载荷层**能力，四个通道口径一致，与通道自身无关；
> 唯一例外是**加密快照**（任一通道勾选加密即取不到明文 ⇒ 沿不了 ⇒ 退回整轮拒绝 `skipped:'unlanded-dropped'`，§7.3.1）；
> 加密通道的出口只有 `force`（显式覆盖 + `sync.pushForceDroppedUnlanded` / `sync.pushForceOverEncryptedRemote` 两条告警），不走「沿用远端那份」。

### 7.6 push 失败时的写入面（有意如此）

push 被前置检查拒绝或上传失败时，**基线字段与远端都零变化**；但**设备身份**（`deviceId`/`deviceName`）
可能在本次调用中已落盘一次 —— 它是**本机身份**而不是同步进度，首次生成后幂等（下次不再写），
不会造成「部分同步状态」。实现方不要把它当成失败回滚的一部分。

### 7.7 载荷缺口的两条硬口径：沿用远端副本（G-35）与窄化报数（G-36）

> **编号说明**：本节的 **G-35 / G-36 是同步通道契约自身的条款号**（沿用计划 `2026-11-28-sync-attachments` §11），
> 与 `docs/known-issues/known-gaps.md` 里同号的台账条目（远端 404 假设 / 值形状大小写边界）**不是同一件事**；
> 本文件引用台账时一律写成「`known-gaps.md` G-NN」。

**为什么需要**：`push` 的快照只装本轮导出成功的分区。某分区这轮读不出（EACCES、磁盘满、体积闸门）或被扣下
（未裁决冲突 / 未落地 / 显式 skip）时，上传一份不含它的快照等于删掉远端那份备份。既有两道守卫对此一律整轮拒绝 ——
安全，但一处读权限坏掉就让自动同步永久卡死。G-35 给出第三条路。

#### G-35（沿用不删除）

**口径**：分区不在本轮载荷里、但**远端最新快照带着它的明文副本** ⇒ 新快照里填远端那份原样副本；基线不推进；
`pushedSections` 不含它。四条须同时成立：

| # | 约束 | 判据（唯一实现处） |
|---|---|---|
| 1 | **沿用 ≠ 合并**：只把副本塞进要上传的快照，`state.sections[sid]` 的 hash/updatedAt 一个字节都不动 | `recordBaseline(id, pushedLocalSections, …)` 的入参是「本机真推」那批；`pushedSections = Object.keys(pushedLocalSections)` |
| 2 | **只沿用「本来会被上传抹掉」的两类**：`heldUnlanded`（未落地 / 正在应用）与 `failed`（导不出）。点名 `skipSections` 与 `pendingMerge.sections` **不进候选** —— 它们缺席是**有意的**，塞回远端副本会违反 §7.3「未裁决分区绝不上行」 | `preserveRemoteSections({ candidates: [...heldUnlanded, ...failed], blocked: [...held, ...failed] })` |
| 3 | **`sessions` 永不沿用**（理由见下） | `PRESERVE_EXCLUDED = new Set(['sessions'])`，在 `preservableFromRemote()` 里先判 |
| 4 | **沿不了就不推**：远端是密文 / 清单写着而明文取不到 ⇒ 保持整轮拒绝，绝不把「少了一块」的快照落进远端历史 | `preservableFromRemote()` 只看 `meta.sections` 的键；`remoteCarriesButUnreadable()` 看 `manifest.sectionIds` 与 `meta.sections` 的差 |

**为什么 `sessions` 必须排除**（安全不变量，别顺手放宽）：会话簿记把 `sessionUnits` 写成「本机这轮实际读出的单元集」
（`computeSessionBookkeeping` → `planSessionBookkeeping`），`nextSessionTombstones(previousUnits, localUnits)` 随后按
「上次推过、本机这次没有」判**本机删除**。一旦把对端的 sessions 副本当成本轮推送载荷记进台账，下一轮就会把对端独有的
单元判成本机删除 ⇒ 墓碑上行 ⇒ 别的设备删掉那些对话。宁可让它继续走整轮拒绝（修权限即可），也不碰这条台账。

**明文判据为什么只认 `meta.sections`**：它由 `computeSnapshotMeta` 在**明文**载荷上算出，密文快照恒为空对象 ⇒
「清单看得见」与「取得到明文」是同一件事。**刻意不看 `manifest.sectionIds`**：推送侧对密文快照也写清单，拿它当判据会
认为「远端有明文副本」，然后下载到密文。

**「看不见」不等于「没有」**：`manifest.sectionIds` 写着该分区、`meta.sections` 里没有 ⇒ 它被抹掉的风险与「远端有明文副本」
完全一样，只是补不回来 ⇒ 退回整轮拒绝 + 两条出路（`sync.pushPreserveFailed`：修好读权限重试 / 关闭加密后重试）。
仅当**本机基线也带着该分区**时才这么判（基线是「这台机器曾经推过或拉过它」的证据；全新机器的首次同步不该被拦）。

**填充纪律**：只写快照里还没有的键（本机这轮导出的分区永远优先）；填不上、且该分区在 `guarded`（软集）里 ⇒ 整轮拒绝。
**成本**：只有真有待填分区才下载，且至多 1 次；上一轮 merge 刚拿到的同一份远端快照（`cached.id === latestMeta.id`）直接复用。
**时机**：`buildConflictIsolatedSnapshot` 之后（那时被扣分区已在快照里 ⇒ 待填集合为空、零下载早退）、加密与 `transport.upload` 之前。

**报告与预览**：`SyncPushReport.preservedRemoteSections?: SectionId[]`（无内容不出键；有内容时另给一条 `warnings`
`sync.pushPreservedRemoteSections`）；预览侧 `SyncPushPreviewSection.preserved?: boolean`，该行 `changed:false` 且 `count`/`sizeBytes` 为 0，
与 push 报告同一份事实。**沿用的副本可能仍是远端那一版（≠ 本机基线）**，因此下一轮 merge 与 `hasLocalChanges` 的口径不变：修好照常真推。

#### G-36（窄化必须报数）

**口径**：`opts.sections` **显式**收窄、导致远端最新快照里的分区不在新快照里时，报告与预览必须给出
`droppedRemoteSections`（`SyncPushReport` 与 `SyncPushPreview` 同名字段），文案 `sync.pushDroppedRemoteSections` 必须报出
个数与分区名，并说明**历史快照仍然保留**它们。

- **只在 `narrowed`（`opts.sections !== undefined`）时算**：没窄化时载荷本来就是「全量 − 扣下」，任何缺口都是扣下造成的，报出来只是噪音。
- **排除 `blocked`（被扣下 ∪ 导不出）与 `preserved`**：它们不是「被窄化丢掉」，混进来会让用户以为该去重新勾选。
- **不阻止推送**：窄化是用户的显式意图，只要求如实报数（与 G-35 的「沿不了才拒」不同）。
- **文案归属**：push 报告走 `warnings`；预览只给结构化字段，界面文案由 UI 从该字段生成（`syncflow.pushDroppedRemote`），
  同一事实不在 `message` 里再说一遍。

## 8. 插件数据分区（`pluginData`）：归档形态与收录面

> **状态分两截**：§8.1–§8.4 是**已落地**的离线形态（HEAD `c93ba609`），可当契约读；
> §8.5 是**已裁定但尚未实现**的同步侧口径，代码今天**不支持**它（判据见该节）。

### 8.1 归档条目命名（已落地）

分区元数据：`payload.kind = 'files'`、`filePrefix = 'plugin-data/'`（`src/schema/section-registry.ts:399`）。
条目名在 `filePrefix` 之后**再带一段 root**：

```text
plugin-data/<root>/<relPath>/<file>
root ∈ { osHome, dshHome }
```

**为什么要 root 段**：区域身份是 `root + relPath` —— `osHome` 是系统主目录拼接、`dshHome` 是 `$DSH_HOME`，
两个根下的同名 `relPath` 是**两个不同区域**。只写 `plugin-data/<relPath>/…` 会让它们在包内撞名。
实现见 `src/core/backup-plan.ts:516-545`（归档名 = `filePrefix` + `area.root` + `/` + 相对该 root 的路径，拼在 `:538`）。

协议 v2 声明的 `root: "dshHome"` 区域与内置 `dshHome` 区域同口径进入 `dshHome` 段，包内 ref 为 `@$/<relPath>`；跨机恢复按目标机当前 `$DSH_HOME` 解析，不记录源机绝对路径。导出前自述声明已过 `$DSH_HOME` 禁认领过滤（`reserved-dsh-path`），内置 `storages`/`bot` 等来源照旧可认领自己的路径（权威规范见 [`xiajiajun516/dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.0.0/SPECIFICATION.md) §5.13，本仓说明见 [`plugin-data-declaration.md`](./plugin-data-declaration.md)）。

`absolute` 根（`allowOutsideHome` 解析到主目录外）**不进离线归档**：这个 root 在包内没有可重建语义
（目标机的绝对路径不是「按主目录推出来」的），离线侧跳过并告警（§8.2）。

**实测锚点**：`src/core/plugin-data-offline.test.ts:54-68` —— 两个 home 下同名 `.demo/data` 产出
`plugin-data/osHome/.demo/data/a.json` 与 `plugin-data/dshHome/...` 两条互不覆盖的条目；同用例断言
`included` 里带 `pluginData`（即 `manifest.sections.pluginData=true`）。

### 8.2 收录面的三条边界（已落地）

区域表**不是手抄的静态清单**：它来自「已安装插件 `package.json` 的 `dsh.dataDirs` 自述声明」，
扫描器只有一份实现 —— `src/core/plugin-data-declared.ts:131` 的 `scanDeclaredDataSourcesVia(read, profile)`；
GUI 走 `:123` 的 `ctx.fs` 包装，离线 CLI 直接传 `node:fs/promises`。两侧因此**不会因为「谁抄了一份表」而漂移**
（CLI 的硬约束是绝不 import DSH 门面，抽端口正是为了避开抄表）。

离线解析区域时按三条边界处理，且**逐区域告警、不静默**（`src/core/backup-plan.ts:391-427`）：

| 边界 | 行为 | 告警键 |
|---|---|---|
| 根是 `absolute` | 不收该区域 | `core.backupPlan.pluginDataAbsoluteSkipped` |
| 声明了 `envOverrides`，且该环境变量确实被设置（非空） | 不收该区域（位置由环境决定，离线不复现） | `core.backupPlan.pluginDataEnvOverridden` |
| 声明本身非法（形状 / 协议版本 / 保留前缀 / 重复 id … 见 `adapter.pluginDataDropReason.*`） | 只丢那一条声明，同一插件的其它区域照收 | `core.backupPlan.pluginDataDropped` |
| 声明认领 `$DSH_HOME` 禁认领路径（含 `osHome` 声明经本机前缀映射命中） | 不收该区域并告警 | `core.backupPlan.pluginDataDropped` |

区域内部还有一层同口径筛选：保留内部路径与 `isSensitivePluginFile` 命中的文件
（凭据 / 私钥 / `dsh-ssh.json` 等）即便区域被显式选中也不收（`src/core/backup-plan.ts:529`，
判据定义在 `:155`）。

### 8.3 GUI 与 CLI 的收录面差异（已落地，故意如此）

| 面 | `absolute` 区域 | 被 `envOverrides` 覆盖的区域 | 代码依据 |
|---|---|---|---|
| GUI（导出 / 导入 / 体检） | **收**（按区域取受限门面 `ctx.absoluteFsOf`，另做符号链接 / junction 逃逸校验） | **收**（按环境变量值重定位后再读） | `src/adapters/plugin-data.ts:375`、`:1326-1345` |
| 离线 CLI（`dcm backup`） | **跳过 + 告警** | **跳过 + 告警** | `src/core/backup-plan.ts:409-422` |

差异的成因不是「忘了做」，而是位置解析（绝对路径授权、环境变量归一化）住在 adapter 里、要读 `HostContext`；
离线侧不复现它，只如实报「这块没带」。同一条边界在别处还有两个同族事实：`pluginAssets` 仍只走 GUI、
`customData` 同样不进离线（`OFFLINE_EXCLUDED_SECTIONS`，`src/core/backup-plan.ts:92`）。

### 8.4 离线 CLI 的参数（已落地）

| 参数 | 语义 | 判据 |
|---|---|---|
| `--sections pluginData` | 收该 profile 的**全部**声明区域（`pluginData` 已在 `OPT_IN_BACKUP_SECTIONS`，`src/core/backup-plan.ts:73`） | `src/core/plugin-data-offline.test.ts:48-52` |
| `--include-items pluginData:<relPath>` | 区域级白名单（逗号分隔）；裸 `relPath` 自动补 `pluginData:` 前缀；**只到区域、不到文件** | `src/cli/index.ts:1368-1374` |
| 键形非法（含冒号但不以 `pluginData:` 开头） | **参数解析期**就拒，不留到收集阶段 | `src/cli/index.ts:415-417` |
| `--profile <name>` | 决定读哪个档案装的插件（缺省 `web`）；backup 自 `c93ba609` 起接受 | `src/cli/index.ts:161` |

### 8.5 同步侧口径（规划中，当前不支持）

> `pluginData.syncOptIn` 今天仍是 `'off'`（`src/schema/section-registry.ts:406`），
> 因此 `buildSyncSectionCatalog` 的 `portable ∪ OPT_IN_SYNC_SECTIONS` 不含它（`src/schema/section-catalog.ts:46`），
> 同步设置页也就没有这一行。下列语义是用户已裁定的目标，**不是已实现行为**。

1. **白名单键形与粒度沿用备份那一套**（`pluginData:<relPath>`），但同步侧**存自己的一份副本**
   （新字段 `pluginDataInclude`）；首启从备份的 `includeItems.pluginData` 复制一次，之后两份互不影响。
2. **自动同步不带** `pluginData`（与 `sessions` 同档：只有用户显式勾选的手动同步才带）。
3. **勾掉某个区域时远端那份保留**，不新增任何删除语义（删除只走既有「跟随远端删除」开关）。
4. **单包 64 MiB 硬上限**：超限**报码**，不静默截断、不静默跳过。
5. **区域内容不做三方合并**：按区域**整块哈希**，冲突只能整区域取舍（保留本机 / 用远端），没有文件级裁决。

相关实现与测试见 `src/adapters/plugin-data.ts` 与 `src/core/plugin-data-registry.ts`。

## customData（自定义数据，issue #179）

- 仅 sync v2 通道（Git / WebDAV / S3）支持 `customData`；Gist(v1) 同步不支持，按通道不支持处理并在预览/结果报告。
- `osHome`/`dshHome` 区域沿用现有 home 对象路径；absolute 区域使用 `@abs/<rootKey>[/<rel>]`（rootKey = 绝对规则路径 SHA-256 前 32 位 hex），原始绝对路径不进同步对象路径。
- `@abs/` 默认被 `object-path-resolver` 拒绝；只有本地 `customData` 规则（`allowOutsideHome: true`、固定 `id`、rootKey 匹配）生成的 authority 才能解析，读写经 `absoluteFsOf(root)` 受限门面；无规则/路径不一致/符号链接/禁区一律跳过并报告、零写入。
- absolute 单元必须显式列入 `customDataInclude`；仅勾选分区不自动带入。版本恢复与 undo 同样受授权约束。
- 规则按 `custom-data-<ruleId>` 归属；同一规则下的区域在内容选择器里归为一组。目标机缺少对应规则时按无本地规则处理（跳过并报告）；同步不自动创建或覆盖规则。
- 旧 v1 快照中的 `extras` section id 显式忽略；不波及其它未知 section 的校验。
