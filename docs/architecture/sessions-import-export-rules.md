# 会话 / 导入导出 / 外部来源：硬判据

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-27
>
> 由 `AGENTS.md` 迁出（2026-12-11），判据语义与证据指针原样保留。
> 改规则 = 改这里；实现形状 → `docs/architecture/backup-restore.md`、`docs/architecture/foreign-import.md`；实测证据 → `docs/evidence/sessions-import-export.md`。

## 22 条

- **只读预览与导出同口径**：共用 `collect()`；无内容形态不交给 exporter/importer/快照；收窄收集面须覆写 `listRelPaths()`；归档缓存只在只读入口读，`executeImportPlan` 均 refresh；限额按包族：本插件产物含同步快照 = BUNDLE_ZIP_LIMITS，市场/恢复/外部来源 = DEFAULT。
- **凭据计划项：值的有无优先于本机状态**：有值均 `MissingSecret` 写回，无值才按 `isCredentialConfigured` 跳过；同步侧值相同 → `Skip`；`createImportPlan` 须收到 `decryptedCredentials`。
- **磁盘清理候选只含可重建区 + 显式勾选的过期导出**：`snapshots`/`sync` 永不进候选；`categories` 是分区白名单；数字由渲染行现算；ENOENT 不计 errors。
- **「读不出」≠「不存在」（收集与导入比对同一口径）**：走 `src/utils/recursive-walk.ts`（整棵跳过 `node_modules`，跳过项须告警）；只有 ENOENT 可判 `Create`、才算没有，其余 errno 均 `Error` 且不带 target；宿主整文件快照只跳过，绝不写 `existed:false`/`hostFileRemove`（判据 → `docs/evidence/sessions-import-export.md`）。
- **整包 2 GiB 只开给备份包**：七道闸（分区累计 / 上传 / 解压总量·压缩量·单条目 / 重打包单文件 / 双侧超时）与内存预检 → `docs/evidence/sessions-import-export.md`「整包上限 256 MiB → 2 GiB」；市场包 / 恢复包 / 外部来源 / CLI 审计仍守 DEFAULT。
- **会话日志改写与导出**：字节改写只在宿主侧；改写 header 须连目录归位（搬不动就回滚）、索引用 `reindexSessionHeader`；会话只改写首帧 cwd，导出会话须连带工作区。
- **会话导出范围**：可见性由「包内实际带走的会话」驱动（每个 id 先试声明形态再试另一种命名）；白名单即权威、引擎绝不向下展开，但子代理须连带父对话。
- **会话日志导出重打包（`compressSessions`，缺省关）**：首帧逐字节搬运、其余按 4 MiB 明文块异步 L9 重编码；13 条降级均原样搬运 + 告警；窗口按编码后字节 ≤983,040；导入侧 `identical`+无单边领先的 sessions 冲突改判 Skip（判据 → `docs/evidence/sessions-import-export.md`）。
- **会话元数据与跳过项**：排序键先经 `sessionIdKey()` 归一化；journal `skipped` 只表示用户主动跳过（`warning`/`failed` 记 `attention`）；格式版本「单向兼容 + 静默跳过」，探针从 `installAnchor` 同树读，不拿 semver 猜。
- **`readSessionMeta` 有 mtime 失效缓存**：任一 storage 文件读不到 mtime 就不缓存；测试用 `clearSessionMetaCache()`。
- **v0 打包行不得当成 seq 空洞**：先展开跨度；形状不可判定 = 不透明（禁跨它下结论，计划 refuse）；未触及帧逐字节复用。
- **会话检测口径按「代际 + 载体」分级**：缺 message id / 空 tool-call id / id 不一致 / 重复 advertised tool call 均前台拒读；版本读不出降 `nextRequestFails`（`codec-uncalibrated`），不得写成「transformed 容忍」。
- **复核门与锚点链**：`unavailable` ≠ 成功验证（不标已验证、不写成功台账、不触发回滚，三态进可见输出）；catalog 按 `headerVersion` 重跑；真 codec 锚点链须外部显式给出，拿不到就 `unavailable`。
- **外部来源合成会话**：行须满足 `assertMessageEventShape`（绝不产出空 callId）；按目标机版本写（不写最高，读不到不转），标题行不停 seq 0。
- **面板侧布局归位与离线 CLI 不同**：`apply!==true` 零写入；每次移动后 `reindexSessionHeader` 须成功，失败搬回并报 `rolledBack`；差异须写进文案。
- **两侧诚实**：UI 文案每句都要能被代码逐条证明；「未知」与「确知为空」须分开；入口扫过后始终可见。
- **附件分区只带被引用过的对象**：判据只有 `"attachmentId":"sha256:<hex>"`（裸 `sha256:` 正则会误命中粘贴的源码）；降级均「退回整库 + 告警」，绝不把读不出当零引用；适配器须排在 `sessions` 之后（判据 → `docs/evidence/sessions-import-export.md`）。
- **附件只挂在会话行下，分区行本身不渲染**：导出请求按「哪些对话被勾选」推导附件白名单（`buildExportRequest`），孤儿对象永不入包；引用面缓存键 `mtime+size`（判据 → `docs/evidence/sessions-import-export.md` G5/G6 节）。
- **导入前逐条比对六态**：事件行比对前 JSON 键排序 + `cwd` 值归一成 `<cwd>`（否则跨机必误判 diverged）；解不出 → `skipped`/`unreadable`，绝不猜 `new`，覆盖暴露须报数。
- **归档 / 置顶 / 工作区顺序都交给宿主**：两个集合按被选工作区的 `sessionIds` 收窄，缺字段的老包绝不做对应动作（不「对齐成空集」）；置顶须倒序调用（宿主前插）且归档优先；无能力只告警（判据 → `docs/evidence/sessions-import-export.md` 置顶节）。
- **`customData` 规则边界**：规则文件 `$DSH_HOME/dsh-config-manager/custom-data.json` 只接受 `{ rules: [{ id, name, dataDirsVersion?, dataDirs }] }`（不读旧单列表）；每条规则复用完整 `dsh.dataDirs` 协议与同一解析器（与插件声明共用），规则身份是稳定 `id`、`name` 唯一；来源 id 为 `custom-data-<ruleId>`、`groupLabel` = 规则名，selectors 按规则名归组、单元仍是区域。规则归属固定 `customData`，`config`/`assets` 进入、`cache` 与 `backup:'skip'` 不采集；单条非法 dataDirs 只跳过自身并带 `ruleId`；规则级元数据错误或跨规则同路径重叠保存 400 零写入，读取侧后者区域剔除并报告。发现清单只扫 `osHome`/`dshHome` 顶层目录、按全部规则认领、不读内容、不跟随链接。
- **`customData` 导包与导入**：导出/备份/导入沿用 pluginData 的区域白名单与缺省不覆盖口径；被选规则的声明随 `manifest.customDataRules` 走（只含实际有文件落包的规则）；导入缺失规则生成可勾选的创建项（规则文件为快照目标，合并写入，同 id 不覆盖，与本地声明冲突拒绝；多个合并写项可共享目标）；包内带该字段且含 `customData` 时 self 不再整文件导入 `custom-data.json`；未选创建项时依赖它的文件项按白名单安全失败。绝对路径区域在导出/备份/导入走 `//…` 编码 + 受限绝对路径通道（跨机路径不一致整块拒绝）。同步仅 sync v2（Git/WebDAV/S3）支持；absolute 区域对象路径为 `@abs/<rootKey>[/<rel>]`，必须由本地匹配规则授权且逐项显式列入 `customDataInclude`；Gist(v1) 同步不支持；同步不自动创建规则。
