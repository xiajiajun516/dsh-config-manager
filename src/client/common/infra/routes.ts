/**
 * 客户端路由常量 —— **唯一来源**（W4「路由常量单点化」）。
 *
 * 为什么单独一个模块：此前 7 个 api 文件各自手写路由字面量（`CONFIG_MANAGER_API` /
 * `SYNC_API` / `MARKET_API` / `MY_CONFIGS_API` / `INCIDENT_API` / `RECOVERY_API` /
 * `HISTORY_API`），src 里还有散落的硬编码路径（如 sync-api 的 consult）——拼错即 404，
 * 而 404 会被 `readJson` 映射成「插件未挂载」，把配置错误伪装成部署问题。
 * 现在：**客户端代码里只允许出现本模块的路由常量**（源码守卫：
 * `src/client/common/route-parity.test.ts`），并与宿主 `src/index.ts` 的路由字面量对账。
 *
 * 维护约定：新增客户端端点 → 在这里加一条常量（或挂到对应路由族），并保证宿主侧有同名字面量；
 * `route-parity.test.ts` 会点名缺失的那条。宿主 **prefix 路由**（recovery / lifecycle，
 * 由宿主内部按 path 分发，无逐条字面量）在该测试里单独登记。
 *
 * 边界：无任何 import（client bundle 自包含）。浏览器下按 `document.baseURI` 解析前缀
 * （issue #108：反代子路径），Node / 无 document 环境回落根路径默认常量。
 */

/** API 前缀的**默认**位置（同源根路径；与宿主 `src/index.ts` 的 `API` 常量完全一致）。 */
const DEFAULT_API_BASE = '/api/dsh-config-manager';

/**
 * 解析 API 前缀（issue #108）：**不能再写死根路径**。
 *
 * 反代把 DSH 挂在子路径下（如 `https://gw.example.com/app/dsh/`）时，浏览器的
 * `location.origin + '/api/dsh-config-manager'` 会丢掉前缀 → 网关回 HTML 404 →
 * 界面误报「插件未挂载」。这里改为按 `document.baseURI` 的**目录**解析：
 *
 *   /                      → /api/dsh-config-manager
 *   /app/dsh              → /app/dsh/api/dsh-config-manager
 *   /app/dsh/             → /app/dsh/api/dsh-config-manager
 *   /app/dsh/index.html   → /app/dsh/api/dsh-config-manager
 *
 * Node（单测 / 离线 CLI / 无 document 环境）一律回落 `DEFAULT_API_BASE`，与宿主常量逐字相同。
 */
export function resolveApiBase(baseUri?: string): string {
  if (typeof baseUri !== 'string' || baseUri === '') return DEFAULT_API_BASE;
  let pathname: string;
  try {
    // 浏览器给的 baseURI 是绝对 URL；解析不了（相对/畸形）就回落默认，绝不猜前缀
    pathname = new URL(baseUri).pathname;
  } catch {
    return DEFAULT_API_BASE;
  }
  if (!pathname.startsWith('/')) return DEFAULT_API_BASE;
  // 目录化：去掉 index.html，补尾斜杠（`/app/dsh` 与 `/app/dsh/` 等价）
  const dir = pathname.endsWith('/index.html') ? pathname.slice(0, -'index.html'.length) : pathname;
  const prefix = dir.endsWith('/') ? dir : dir + '/';
  return prefix === '/' ? DEFAULT_API_BASE : `${prefix}api/dsh-config-manager`;
}

/** API 前缀：按当前页面的 base 解析（无 document 时即默认根路径）。 */
export const API_BASE = resolveApiBase(typeof document === 'undefined' ? undefined : document.baseURI);

/** 主 API 路由族（导出 / 导入 / 快照 / 档案 / 备份文件 / 咨询 / 弹窗偏好）。 */
export const CONFIG_MANAGER_API = {
  base: API_BASE,
  status: `${API_BASE}/status`,
  export: `${API_BASE}/export`,
  exportPreview: `${API_BASE}/export-preview`,
  download: `${API_BASE}/download`,
  upload: `${API_BASE}/upload`,
  analyze: `${API_BASE}/analyze`,
  plan: `${API_BASE}/plan`,
  execute: `${API_BASE}/execute`,
  skipExecute: `${API_BASE}/execute/skip`,
  decryptArchive: `${API_BASE}/decrypt-archive`,
  progress: `${API_BASE}/progress`,
  runs: `${API_BASE}/runs`,
  runsCancel: `${API_BASE}/runs/cancel`,
  runsCancelDecision: `${API_BASE}/runs/cancel/decision`,
  snapshots: `${API_BASE}/snapshots`,
  restore: `${API_BASE}/restore`,
  snapshotDelete: `${API_BASE}/snapshots/delete`,
  snapshotFileDiff: `${API_BASE}/snapshots/file-diff`,
  backupSchedule: `${API_BASE}/backup-schedule`,
  backupScheduleRun: `${API_BASE}/backup-schedule/run`,
  backupFiles: `${API_BASE}/backup-files`,
  backupFilesDelete: `${API_BASE}/backup-files/delete`,
  diskUsage: `${API_BASE}/disk-usage`,
  diskUsageCleanup: `${API_BASE}/disk-usage/cleanup`,
  /** 统一「占用与删除」页：按区整块删除的三段式接口（preview → apply，同 path 按 action 分发）。 */
  diskUsageDelete: `${API_BASE}/disk-usage/delete`,
  consult: `${API_BASE}/consult`,
  profiles: `${API_BASE}/profiles`,
  profilesDetail: `${API_BASE}/profiles/detail`,
  profilesCreate: `${API_BASE}/profiles/create`,
  profilesCopy: `${API_BASE}/profiles/copy`,
  profilesDelete: `${API_BASE}/profiles/delete`,
  profilesRename: `${API_BASE}/profiles/rename`,
  profilesLaunch: `${API_BASE}/profiles/launch`,
  profilesStop: `${API_BASE}/profiles/stop`,
  starPrompt: `${API_BASE}/star-prompt`,
  releaseNotesPrompt: `${API_BASE}/release-notes-prompt`,
  updateCheck: `${API_BASE}/update-check`,
  /** 用户显式点「立即更新」后的写动作（官方 dsh plugin 通道，钉住精确版本；见 routes/prefs.ts）。 */
  updateApply: `${API_BASE}/update-apply`,
  /**
   * 外部 agent 来源发现（**只读**：只 stat、不回传绝对路径）。
   * 见 src/routes/foreign.ts。
   */
  foreignSources: `${API_BASE}/foreign-sources`,
  /** 外部来源 → 标准 bundle v1 ZIP（受控临时目录）→ zipPath，供导入向导消费。 */
  foreignImport: `${API_BASE}/foreign-import`,
  /**
   * F-2：官方 session.export 通道（**只读**）。缺 `sessionId` = 探测可用性（回结构化三态），
   * 带 `sessionId` = 流式代理 DSH 自己的 `/api/session.export`（原始日志 ZIP，含子会话与附件）。
   */
  sessionExport: `${API_BASE}/session-export`,
  /**
   * 本机目录列举（**只读**）：`?path=` 缺省 = 「此电脑」根列表。
   * 导入向导「路径映射 → 选本机路径」弹窗的唯一数据源（浏览器拿不到真实目录树）。
   */
  pathBrowse: `${API_BASE}/path-browse`,
  /**
   * 覆盖面体检（S7）：`POST` 跑一次体检并回 `{ ok: true, report }`。
   *
   * 与 `/disk-usage` 同属只读体检（宿主侧 `core/coverage-audit.ts` 没有写入口，绝不修改文件），
   * 但条目可能上万条 ⇒ 分页参数走 body（`offset`/`limit`），首页只回摘要 + 前 `limit` 条。
   * 单 path 双方法（GET 取上次报告 / POST 跑一次）由宿主 handler 按 `req.method` 分发。
   */
  coverageAudit: `${API_BASE}/coverage-audit`,
} as const;

/** 远程同步路由族（git / webdav 通道、GitHub device flow、历史快照、自动同步、分区选择）。 */
export const SYNC_API = {
  base: `${API_BASE}/sync`,
  status: `${API_BASE}/sync/status`,
  push: `${API_BASE}/sync/push`,
  githubStart: `${API_BASE}/sync/github/start`,
  githubPoll: `${API_BASE}/sync/github/poll`,
  githubCancel: `${API_BASE}/sync/github/cancel`,
  githubValidate: `${API_BASE}/sync/github/validate`,
  githubRepositories: `${API_BASE}/sync/github/repositories`,
  history: `${API_BASE}/sync/history`,
  snapshotsList: `${API_BASE}/sync/snapshots-list`,
  download: `${API_BASE}/sync/download`,
  snapshotDelete: `${API_BASE}/sync/snapshot-delete`,
  sync: `${API_BASE}/sync/sync`,
  applyItems: `${API_BASE}/sync/apply-items`,
  cancel: `${API_BASE}/sync/cancel`,
  autosync: `${API_BASE}/sync/autosync`,
  /** 「立即跑一轮自动同步」（unlanded 重试的唯一正确入口；长耗时，客户端须用长超时）。 */
  autosyncRun: `${API_BASE}/sync/autosync/run`,
  selection: `${API_BASE}/sync/selection`,
  config: `${API_BASE}/sync/config`,
  uiPrefs: `${API_BASE}/sync/ui-prefs`,
  /** issue #79：工作副本显式重建（relink 非破坏 / reclone 需 confirm；写动作过 mutation gate） */
  workdirReset: `${API_BASE}/sync/workdir/reset`,
  rollback: `${API_BASE}/sync/rollback`,
  /** T-ui-merge：远程合并**只读**预览（三方合并 + 冲突清单，零写入）。 */
  mergePreview: `${API_BASE}/sync/merge-preview`,
  /**
   * cloud-sync 借鉴项 ②：**只读**连通性自检（凭据 / 端点 / 目标容器 / 目录可达）。
   * 失败回 200 + ok:false —— 「测试连接」是预期会失败的诊断动作（→ routes/sync.ts 的 sync/probe）。
   */
  probe: `${API_BASE}/sync/probe`,
} as const;

/**
 * Sync 2.0 数据面路由族（全量 9 条端点）。
 *
 * 答案形状恒为 `SyncV2Result`（判别联合）：**非 2xx 也是答案**（501/503 表达「我说不出」），
 * 所以读端点走 `getJsonAnswer` 而不是 `getJson` —— 详见 `common/http.ts` 的 `JsonAnswer`。
 */
export const SYNC_V2_API = {
  tasks: `${API_BASE}/sync/v2/tasks`,
  dashboard: `${API_BASE}/sync/v2/dashboard`,
  /**
   * 差异预览（只读 `POST { groupId? }` → 六类对象差异）。
   *
   * 数据源是**真注入**的：`src/index.ts` 把 `credentials` + `scanLocal` 交给
   * `makeSyncV2Engine`，装配点据此造 `createLazyHostDiffSource`（见 `engine/assemble.ts`）。
   * 只读不过写门；`groupId` 在 v2 尚无注册表，按「当前生效通道」语义忽略。
   */
  diff: `${API_BASE}/sync/v2/diff`,
  devices: `${API_BASE}/sync/v2/devices`,
  /** 对象级冲突三侧摘要（`POST { path }` → ancestor / local / remote）。 */
  conflict: `${API_BASE}/sync/v2/conflict`,
  /** 撤销计划预览（`POST { txId }` → restores / deletions / skipped）。 */
  undo: `${API_BASE}/sync/v2/undo`,
  /** 账本与 base-blobs 的空间统计 + 三段式手动清理（GET 只读 / POST preview|apply）。 */
  ledger: `${API_BASE}/sync/v2/ledger`,
  /** 统一同步命名空间视图与旧位置迁移（GET 只读 / POST migrate-preview|migrate-apply）。 */
  namespace: `${API_BASE}/sync/v2/namespace`,
  /** 入队 + 消费一轮（`POST { action:'run', sections, direction? }`）：v2 执行路径。 */
  run: `${API_BASE}/sync/v2/run`,
  /**
   * 一份历史快照里的对象（`GET ?snapshotId=<快照目录名>` → `path` / `hash` 清单）。
   *
   * 恢复面板「挑对象逐个恢复」的**数据源**：`/sync/v2/restore` 的入参是 `(path, hash)`，
   * 没有这份清单就没人知道能恢复什么。只读；失败回 `available:false` + 机器码，绝不回空数组。
   */
  snapshotObjects: `${API_BASE}/sync/v2/snapshot-objects`,
  restore: `${API_BASE}/sync/v2/restore`,
  restoreBatch: `${API_BASE}/sync/v2/restore-batch`,
  restoreCopies: `${API_BASE}/sync/v2/restore-copies`,
  /** v1 → v2 主动迁移（GET 探测状态 + planId；POST 执行三段式迁移或受控重置）。 */
  /** v2 远端多版本时间线（GET ?limit=&fetch= → `{ versions }`）。 */
  versions: `${API_BASE}/sync/v2/versions`,
} as const;

/** 配置市场路由族（内置单市场：浏览 / 下载；无 add/remove）。 */
export const MARKET_API = {
  base: `${API_BASE}/market`,
  status: `${API_BASE}/market/status`,
  refresh: `${API_BASE}/market/refresh`,
  browse: `${API_BASE}/market/browse`,
  download: `${API_BASE}/market/download`,
} as const;

/** 「我的配置」路由族（一键上传 / 查看 / 更新 / 收录状态）。 */
export const MY_CONFIGS_API = {
  base: `${API_BASE}/me`,
  status: `${API_BASE}/me/status`,
  upload: `${API_BASE}/me/upload`,
  items: `${API_BASE}/me/items`,
  update: `${API_BASE}/me/update`,
  listing: `${API_BASE}/me/listing`,
  relist: `${API_BASE}/me/relist`,
  delete: `${API_BASE}/me/delete`,
} as const;

/**
 * 事故恢复路由族（crash / rescue 两条 exact 路由）。
 *
 * 灾备快照线（自动快照 / 撤销重做 / 快照库）已按产品定位收敛下线，/lifecycle prefix 路由
 * 随之删除；保留的这两条服务「上次没起来 / 插件把 DSH 搞挂」的处置，浏览器半入口 =
 * recovery/incident-api.ts 的 IncidentApi。
 */
export const INCIDENT_API = {
  crash: `${API_BASE}/crash`,
  rescue: `${API_BASE}/rescue`,
} as const;

/** Recovery 路由族（宿主以 `API.recovery` prefix 路由注册，operationId 在 path 里）。 */
export const RECOVERY_API = {
  base: `${API_BASE}/recovery`,
  status: `${API_BASE}/recovery/status`,
  /** issue #31：残留锁显式回收（非 operationId 路径；'lock' 不是 UUID）。 */
  lockRecover: `${API_BASE}/recovery/lock/recover`,
  /** issue #56：显式解除 SAFE MODE（非 operationId 路径；'safe-mode' 不是 UUID）。 */
  safeModeClear: `${API_BASE}/recovery/safe-mode/clear`,
  /**
   * T5：**只读**会话体检（本机存量会话的损坏/可见性分类）。
   *
   * 路径形态与 'status' / 'lock/recover' 同族（都是 recovery prefix 路由下的子路径）——
   * 不新增注册路由条目，只多一个逻辑端点（见 tests/route/route-parity.test.ts 的说明）。
   */
  sessions: `${API_BASE}/recovery/sessions`,
  /** T8：应用内会话修复（写路径；同样由 recovery prefix 路由内部按 path 分发，不新增注册路由条目）。 */
  sessionsRepair: `${API_BASE}/recovery/sessions/repair`,
  /** T8：按 repairId 回滚一次修复（同上）。 */
  sessionsRollback: `${API_BASE}/recovery/sessions/rollback`,
  /**
   * S7：`/recovery/checkpoints/*` → `/recovery/rollback-points/*`（**工作区 + 会话回滚**，两态；
   * 旧的 checkpoints 常量已随旧检查点代码一起删除）。
   * 挂在 recovery prefix 路由内部按 path 分发，**不新增注册路由条目**（宿主注册路由条目数仍为 79）。
   * `<id>` 段由调用方拼接（宿主侧校验 id 形态，越界一律 404 `record-not-found`）。
   */
  rollbackPoints: `${API_BASE}/recovery/rollback-points`,
  rollbackPointsStorage: `${API_BASE}/recovery/rollback-points/storage`,
  /**
   * issue #88 / #89：回合自动留点的总开关（GET 读 / POST 写；同样由 recovery prefix 路由内部
   * 按 path 分发，不新增注册路由条目）。存在 dataDir/sync/ui-prefs.json，与 /sync/ui-prefs 同一份。
   */
  rollbackPointsPrefs: `${API_BASE}/recovery/rollback-points/prefs`,
  /**
   * issue #89：台账清理（POST，过 mutation gate）—— 只删自动点，guard 与 protected 保留。
   * 用来把「已经涨上去的占用」收回来（改写入原语不会让现有字节自动变小）。
   */
  rollbackPointsCleanup: `${API_BASE}/recovery/rollback-points/cleanup`,
} as const;

/**
 * rollback-points 族的 7 条端点 ↔ RecoveryApi 方法名（**唯一来源**）。
 *
 * 为什么不并进 `RECOVERY_API`：`<id>` 是**占位符**，不是可直接请求的路径 —— 并进去会被
 * `client-route-parity` 当成真实路由去与宿主字面量对账（假红/假绿各一半）。
 * 这里显式登记，`client-route-parity` 逐条对账「路由 ↔ 方法」两个方向。
 */
export const ROLLBACK_POINT_ROUTES = {
  list: { path: RECOVERY_API.rollbackPoints, method: 'rollbackPoints' },
  storage: { path: RECOVERY_API.rollbackPointsStorage, method: 'rollbackPointStorage' },
  detail: { path: `${RECOVERY_API.rollbackPoints}/<id>`, method: 'rollbackPoint' },
  preview: { path: `${RECOVERY_API.rollbackPoints}/<id>/preview`, method: 'rollbackPointPreview' },
  // 单文件前后对照（只读）：预览弹窗里「查看」的数据源（`?path=` 携带记录在案的绝对路径）
  fileDiff: { path: `${RECOVERY_API.rollbackPoints}/<id>/file-diff`, method: 'rollbackPointFileDiff' },
  rewind: { path: `${RECOVERY_API.rollbackPoints}/<id>/rewind`, method: 'restoreRollbackPoint' },
  delete: { path: `${RECOVERY_API.rollbackPoints}/<id>/delete`, method: 'removeRollbackPoint' },
} as const;

/** 迁移历史审计路由族（只读列表 + 导出 + 自动清理策略）。 */
export const HISTORY_API = {
  list: `${API_BASE}/history`,
  export: `${API_BASE}/history/export`,
  /** 自动清理策略：GET 读当前上限 + 现状，POST 改上限并立即清理一次。 */
  retention: `${API_BASE}/history/retention`,
} as const;
