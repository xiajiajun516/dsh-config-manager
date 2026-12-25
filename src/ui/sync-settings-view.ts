/**
 * 同步设置面板的**框架无关纯逻辑**（t42：从 src/client/sync/SyncSettingsView.tsx 下沉）。
 *
 * 分层约定（AGENTS.md「逻辑放 src/ui/」）：
 * - 本模块**不 import src/client/**（避免 ui → client 反向依赖，也让 node 可直接测）；
 * - 入参用**结构类型**：client 侧的 `SyncPushPayload` / `ChannelSyncState` / `SyncStatusResponse`
 *   与这里的结构同形，可直接传入（类型变了会在 typecheck 阶段报出来，不会静默漂移）；
 * - 只放「状态机 / 派生计算 / 请求体组装 / 格式化」四类可测逻辑，**不放 React**。
 *
 * 组件（SyncSettingsView.tsx）保留：React 状态、useRef 定时器、网络调用与 JSX 装配。
 */
import type { SectionId } from '../schema/types.ts'
import type { Selection } from './selection-model.ts'
// 通道枚举：唯一声明处是**零依赖**的 utils/shared-constants.ts（宿主 sync-config.ts 只是 re-export）。
import { SYNC_CHANNELS, S3_COMPAT_PROVIDERS } from '../utils/shared-constants.ts'
// 出口脱敏（AGENTS.md「脱敏在出口」）：工作副本诊断里的 path / origin / error 原文都是宿主来的文本，
// 展示副本一律过既有 redact()（与 src/ui/rollback-view.ts、session-inventory-view.ts 同一做法）。
import { redact } from '../security/redaction.ts'
// 仅取**类型**：宿主错误码 / 兼容商枚举是唯一声明处，客户端镜像它们并按穷尽检查钉住漂移。
// type-only 引用打包时被完全擦除，不会把 sync-config.ts 的 node:fs 带进浏览器产物。
import type { CloudConfigIssueCode, S3CompatProvider, SyncTransportType } from '../sync/sync-config.ts'
import { validateGitBranchInput } from './sync-namespace/model.ts'

export { validateGitBranchInput }

/**
 * 转出宿主错误码联合（客户端要按它建「码 → 字典键」的全量 Record）。
 * 仅类型转出：不在本模块产生任何运行期依赖。
 */
export type { CloudConfigIssueCode }

/* ---------------------------------------------------------------- 基础类型 */

/**
 * 通道名（**由 `SYNC_CHANNELS` 单一事实源派生**：git | webdav | s3 | gist）。
 *
 * 与 `src/client/sync/sync-view.ts` 的 `SyncChannel` 同集合（两者都派生自同一常量）。
 * 历史：本类型曾与 `SyncUiState.channel` 一起被**故意收窄**成 `'git' | 'webdav'`（s3/gist 界面
 * 未接线时），t12 接线后两处一起放宽 —— 放宽是成对的，只改一处会立刻编译报错。
 */
export type SyncChannelName = (typeof SYNC_CHANNELS)[number]

/** 自动同步间隔（与 client 的 AutosyncInterval 同形）。 */
export type SyncAutosyncInterval = '5m' | '15m' | '30m' | '60m' | '6h' | '12h' | '24h'

/** 表单快照（组件 state 里与本模块相关的那部分）。 */
export interface SyncFormSnapshot {
  channel: SyncChannelName
  repoUrl: string
  /** 仓库内子目录前缀（空 = 仓库根；issue #131：多工具共用一个私有仓库时各自独立） */
  gitSubdir: string
  /** git 仓库分支（空 = 自动使用远端默认分支；保存体字段 `branch`，空串不落字段） */
  gitBranch: string
  /** 仅内存；成功后由组件清空（已写入 DSH credentials） */
  token: string
  webdavUrl: string
  webdavUsername: string
  /** 仅内存；成功后由组件清空 */
  webdavPassword: string
  /* ---- s3 通道表单（S3 兼容系五家共用同一条通道，provider 决定 endpoint 的默认形态） ---- */
  /** 具体兼容商（s3 / oss / cos / minio / kodo） */
  s3Provider: string
  s3Endpoint: string
  s3Region: string
  s3Bucket: string
  /** 对象键前缀（空 = 根前缀） */
  s3Prefix: string
  /** AccessKey ID（标识符，可回显；**不是**密钥） */
  s3AccessKeyId: string
  /** path-style 寻址（MinIO 常需 true；缺省跟随兼容商变体） */
  s3PathStyle: boolean
  /** 仅内存；成功后由组件清空（已写入 DSH credentials 的 cloudSecretRef 槽位） */
  s3Secret: string
  /* ---- gist 通道表单 ---- */
  gistId: string
  /** GitHub API 根（空 = 缺省 https://api.github.com；GitHub Enterprise 可改） */
  gistApiBaseUrl: string
  /** gist 内文件名前缀（空 = 缺省 dsh-sync） */
  gistFilePrefix: string
  /** 仅内存；成功后由组件清空（已写入 DSH credentials 的 gist token 槽位） */
  gistToken: string
}

/** 当前通道的设置快照（组件 state.byChannel[channel] 中与本模块相关的那部分）。 */
export interface SyncChannelSettings {
  syncSections: readonly SectionId[]
  sessionsLimit: number
  /**
   * 显式点名的会话单元 id（非空时优先于 sessionsLimit；空 = 「最新 N 个」模式）。
   * 与导出选择器的单元 id 同命名空间（sessions:<projectKey>/<sessionId>）。
   */
  sessionsInclude: readonly string[]
  /** pluginData 区域白名单（`pluginData:<relPath>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  pluginDataInclude?: readonly string[]
  /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  pluginAssetsInclude?: readonly string[]
  encrypt: boolean
  includeSecrets: boolean
  /**
   * 跟随远端删除插件（issue #132，缺省 **false**）：祖先有、远端没有、本机未改过的插件
   * 会执行 `dsh plugin remove`。勾上 = 用户显式授权手动合并与自动同步都删。
   */
  deletePlugins: boolean
  /**
   * 恢复时安装/升级插件（issue #152，缺省 **true**）：开 = 按导入计划尽力 `dsh plugin install / update`；
   * 关 = 只写配置、不碰插件环境。与 `deletePlugins` 方向刻意相反（那条缺省关：破坏性动作要显式授权）。
   */
  installPlugins: boolean
  encryptPassword: string
  encryptPasswordConfirm: string
  /** 本机凭据库里是否已有密码（只回布尔，值永不回浏览器） */
  encryptPasswordSaved: boolean
  decryptPassword: string
}

/** 推/拉请求体（与 client 的 SyncPushPayload / SyncPullPayload 同形）。 */
export interface SyncPushBody {
  /**
   * 请求体 transport：**宿主可接受的通道全集**（`SYNC_CHANNELS` = git/webdav/s3/gist）。
   *
   * 为什么是宽集合而不是上面的 `SyncChannelName`：client 的 `SyncPushPayload.transport`
   * 已是宽集合（云端通道并入 `SYNC_CHANNELS` 后由 `SyncTransportType` 派生），t42 组装器
   * 的产物会直接喂给 `saveQueueOnRequest` 等以 `SyncPushBody` 为参的纯函数；写窄会让
   * 「client 宽 → ui 窄」在 typecheck 阶段失败（T0 合并 origin/main 实测 3 条）。
   * transport 是**线上形状**，宿主按 `isSyncTransportType` 校验，宽集合才是正确口径。
   */
  transport?: SyncTransportType
  repoUrl?: string
  /** git：仓库分支（空 / 缺省 = 自动；仅保存配置时携带） */
  branch?: string
  /** git：仓库内子目录前缀（issue #131；空 / 缺省 = 仓库根，旧配置读出来即空） */
  subdir?: string
  token?: string
  url?: string
  username?: string
  password?: string
  sections?: SectionId[]
  /**
   * sessions（可选分区）选项：**只有显式提供它**，会话才被允许进入同步通道
   * （Host 侧安全默认：未提供则按非 portable 分区跳过）。绝不悄悄携带。
   */
  sessions?: { limit?: number; include?: string[] }
  /** pluginData 区域白名单（与 sync-selection.json 同形，仅勾选 pluginData 时携带） */
  pluginDataInclude?: string[]
  /** pluginAssets 区域白名单（与 sync-selection.json 同形，仅勾选 pluginAssets 时携带） */
  pluginAssetsInclude?: string[]
  /* ---- 云端点通道（s3 / gist）的扁平字段：与宿主 parseSyncBody / parseCloudS3Body 同形 ---- */
  /** s3：具体兼容商 */
  provider?: string
  endpoint?: string
  region?: string
  bucket?: string
  prefix?: string
  accessKeyId?: string
  pathStyle?: boolean
  /** 显式覆盖签名方言（高级覆盖；宿主忽略非法值，回落兼容商变体默认） */
  dialectId?: 'aws4' | 'oss4'
  /** gist：目标 gist id */
  gistId?: string
  apiBaseUrl?: string
  filePrefix?: string
  /**
   * 云端点密钥（s3 的 AccessKey Secret / gist 的 token）：**只写**。
   * 仅请求体内存传输 → 宿主写入 DSH credentials 槽位（cloudSecretRef）后即丢弃；
   * 绝不落配置文件 / 日志 / 响应（凭据铁律）。
   */
  secret?: string
  encrypt?: boolean
  encryptPassword?: string
  includeSecrets?: boolean
}

/** 同步分区选择请求体（与 client 的 SyncSelectionPayload 同形；响应回填字段不在此列）。 */
export interface SyncSelectionRequestBody {
  transport: SyncChannelName
  mode: 'advanced'
  sections: SectionId[]
  sessionsLimit: number
  sessionsInclude: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  encrypt: boolean
  includeSecrets: boolean
  deletePlugins: boolean
  /** issue #152：缺字段 = 开（旧客户端不传时行为与改造前一致） */
  installPlugins: boolean
  encryptPassword?: string
  decryptPassword?: string
  clearEncryptPassword?: boolean
  clearDecryptPassword?: boolean
}

/** 分区选择的部分更新（与组件内 SelectionPatch 同形）。 */
export interface SyncSelectionPatch {
  sections?: SectionId[]
  sessionsLimit?: number
  sessionsInclude?: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  encrypt?: boolean
  includeSecrets?: boolean
  deletePlugins?: boolean
  installPlugins?: boolean
  encryptPassword?: string
  decryptPassword?: string
  clearEncryptPassword?: boolean
  clearDecryptPassword?: boolean
}

/** 组件 state 的通道补丁（Partial<ChannelSyncState> 的可用子集）。 */
export interface SyncChannelSettingsPatch {
  syncSections?: SectionId[]
  sessionsLimit?: number
  sessionsInclude?: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  encrypt?: boolean
  includeSecrets?: boolean
  deletePlugins?: boolean
  installPlugins?: boolean
  encryptPassword?: string
  encryptPasswordConfirm?: string
  encryptPasswordSaved?: boolean
  decryptPassword?: string
  decryptPasswordSaved?: boolean
}

/** 从 /sync/status 回填到单个通道的字段（与 ChannelSyncState 的这些字段同形）。 */
export interface SyncChannelBackfill {
  syncMode: 'advanced'
  syncSections: SectionId[]
  sessionsLimit: number
  sessionsInclude: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  encrypt: boolean
  includeSecrets: boolean
  deletePlugins: boolean
  installPlugins: boolean
  encryptPasswordSaved: boolean
  decryptPasswordSaved: boolean
  autosyncEnabled: boolean
  autosyncInterval: SyncAutosyncInterval
}

/** 按通道的持久化选择（/sync/status 的 syncSelectionByChannel[ch]）。 */
export interface SyncSelectionLike {
  sessionsLimit?: number
  sessionsInclude?: string[]
  pluginDataInclude?: string[]
  pluginAssetsInclude?: string[]
  encrypt?: boolean
  includeSecrets?: boolean
  deletePlugins?: boolean
  installPlugins?: boolean
}

/** 按通道的自动同步状态（/sync/status 的 autosyncByChannel[ch]）。 */
export interface SyncAutosyncLike {
  enabled: boolean
  interval: SyncAutosyncInterval
}

/** 按通道的凭据状态（/sync/status 的 syncCredentialsByChannel[ch]；只回布尔）。 */
export interface SyncCredentialsLike {
  encryptPasswordConfigured?: boolean
  decryptPasswordConfigured?: boolean
}

/** GitHub device flow 轮询响应里本模块关心的字段。 */
export interface GithubPollLike {
  status: 'pending' | 'success' | 'denied' | 'expired' | 'error'
  /** 服务端建议的下次轮询间隔（ms）；缺省用 interval 兜底 */
  pollDelayMs?: number
}

/** GitHub device flow 轮询的下一步决策（组件据此 patch 状态 / 排下一次定时器）。 */
export interface GithubPollDecision {
  /** 下一步相位（pending → waiting；success → success；其余终止态 → error） */
  phase: 'waiting' | 'success' | 'error'
  /** pending 时下一次轮询的延迟（ms）；非 pending 为 null（不再排期） */
  delayMs: number | null
}

/* ---------------------------------------------------------------- 常量 */

/** 表单改动 → 自动保存的防抖时长（ms）。 */
export const SYNC_CONFIG_SAVE_DEBOUNCE_MS = 600

/* ------------------------------------------------------------ 请求体组装 */

/**
 * 组装通道鉴权字段（git：repoUrl/token；webdav：url/username/password；s3 / gist：云端点非密字段
 * + 仅内存的密钥；全部扁平顶层，与宿主 parseSyncBody 同形）。
 *
 * `trimToken` 是搬家前就存在的**既有差异**，本次只做搬迁、保持行为完全一致：
 * - git 的 push / 一键同步路径沿用输入原值（不 trim）；
 * - git 的「保存配置」路径对 token 做 trim。
 * 用显式参数把差异固定下来，避免以后有人「顺手统一」而改变行为。
 *
 * **云端点密钥（s3 Secret / gist token）不受这条历史差异影响，两条路径一律 trim**：
 * 它们是本次新增的通道（没有兼容包袱），而密钥里夹带粘贴来的空白/换行会直接让签名校验失败 ——
 * 那种失败在界面上只会显示成「远端拒绝」，用户无从自查。
 *
 * 凭据铁律：密钥只以 `secret` 字段出现在**本次请求体内**；空串一律不携带（= 沿用已保存的密钥，
 * 绝不覆盖）。响应与配置文件里只有 `secretStored` 布尔。
 */
function channelAuthBody(form: SyncFormSnapshot, opts: { trimToken: boolean; includeBranch?: boolean }): SyncPushBody {
  if (form.channel === 'webdav') {
    const url = form.webdavUrl.trim()
    return {
      transport: 'webdav',
      url: url !== '' ? url : undefined,
      username: form.webdavUsername.trim() !== '' ? form.webdavUsername.trim() : undefined,
      password: form.webdavPassword !== '' ? form.webdavPassword : undefined,
    }
  }
  if (form.channel === 's3') {
    // 前缀与端点尾部斜杠先归一（与宿主 parseCloudS3Body 的 normalize 同口径）：粘贴噪声不算错误
    const prefix = form.s3Prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '')
    const secret = form.s3Secret.trim()
    return {
      transport: 's3',
      provider: form.s3Provider,
      endpoint: form.s3Endpoint.trim().replace(/\/+$/, ''),
      region: form.s3Region.trim(),
      bucket: form.s3Bucket.trim(),
      accessKeyId: form.s3AccessKeyId.trim(),
      ...(prefix === '' ? {} : { prefix }),
      // pathStyle 只在用户**显式勾选**时携带 true；不勾 = 不携带（跟随兼容商变体默认，宿主语义）
      ...(form.s3PathStyle ? { pathStyle: true } : {}),
      // 密钥一律用 trim 后的值（见函数头：云端点是新通道，没有 git 那条历史差异）
      ...(secret === '' ? {} : { secret }),
    }
  }
  if (form.channel === 'gist') {
    const apiBaseUrl = form.gistApiBaseUrl.trim()
    const filePrefix = form.gistFilePrefix.trim().replace(/^\/+/, '').replace(/\/+$/, '')
    const token = form.gistToken.trim()
    return {
      transport: 'gist',
      gistId: form.gistId.trim(),
      ...(apiBaseUrl === '' ? {} : { apiBaseUrl }),
      ...(filePrefix === '' ? {} : { filePrefix }),
      // 宿主 gist 分支接受 token 或 secret 两个字段名，这里统一用 secret（与 s3 同一口径、同样 trim）
      ...(token === '' ? {} : { secret: token }),
    }
  }
  const subdir = form.gitSubdir.trim()
  const branch = opts.includeBranch === true ? form.gitBranch.trim() : ''
  return {
    transport: 'git',
    repoUrl: form.repoUrl.trim(),
    // 空串不携带：宿主按「缺省 = 仓库根」解析，旧配置与旧宿主都能吃这份载荷
    ...(subdir === '' ? {} : { subdir }),
    // 空串不携带 = 自动（不落字段）；push 体不携带（仅保存配置时写）
    ...(branch === '' ? {} : { branch }),
    token: form.token.trim() !== '' ? (opts.trimToken ? form.token.trim() : form.token) : undefined,
  }
}

/** push / pull / 一键同步的公共请求体（仅通道鉴权字段；空串不携带，密码仅内存）。 */
export function buildSyncChannelBody(form: SyncFormSnapshot): SyncPushBody {
  return channelAuthBody(form, { trimToken: false })
}

/**
 * 「保存配置」请求体：该通道远端**未就绪** → null（自动保存跳过）。
 *
 * 四通道共用 `channelRemoteReady` 一条判据（git/webdav = 地址非空；s3/gist = 表单全部校验通过）——
 * 拿一个必然被宿主 400 的载荷去自动保存，只会让用户每敲一个字符就吃一条失败提示。
 */
export function buildSyncConfigBody(form: SyncFormSnapshot): SyncPushBody | null {
  if (!channelRemoteReady(form)) return null
  // 非法分支名与宿主同规则拦截在这里：不发送必然 400 的自动保存请求，由表单内联错误提示用户改正。
  if (form.channel === 'git' && !validateGitBranchInput(form.gitBranch).ok) return null
  return channelAuthBody(form, { trimToken: true, includeBranch: true })
}

/* ------------------------------------------------ 云端点通道（s3 / gist）表单逻辑 */

/**
/**
 * S3 兼容商清单（t88：**不再是客户端副本**，直接用零依赖共享常量 S3_COMPAT_PROVIDERS；
 * 宿主 sync-config.ts 只是它的 re-export）。下面的穷尽检查保留为双保险：
 * 宿主若新增兼容商而共享清单没同步，编译仍然失败；结构/运行时守卫见 sync-config.test.ts 的 t88。
 */
export const S3_PROVIDERS = S3_COMPAT_PROVIDERS
type MissingProvider = Exclude<S3CompatProvider, (typeof S3_PROVIDERS)[number]>
const s3ProvidersAreExhaustive: MissingProvider extends never ? true : never = true
void s3ProvidersAreExhaustive

/** 缺省兼容商（AWS S3）。 */
export const DEFAULT_S3_PROVIDER: S3CompatProvider = 's3'

/** 桶名（与宿主同口径）：3-63 位小写字母/数字/点/连字符，首尾为字母或数字。 */
const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/
/** gist id（与宿主同口径）：GitHub 的十六进制串。 */
const GIST_ID_RE = /^[0-9a-f]{5,64}$/i

/** 云端点表单里会出错、且能内联定位的字段。 */
export type CloudFormField =
  | 'provider' | 'endpoint' | 'region' | 'bucket' | 'prefix' | 'accessKeyId'
  | 'gistId' | 'apiBaseUrl' | 'filePrefix'

/** 一条表单问题：字段 + 稳定码（码与宿主一致，字典键 = 码本身）。 */
export interface CloudFormIssue {
  readonly field: CloudFormField
  readonly code: CloudConfigIssueCode
}

/**
 * 端点校验（http(s)、无空白、无 userinfo、无 query/hash）→ 码或 null。
 * 与宿主 `validateCloudEndpoint` **同口径**：客户端先校验只为「填错立刻可见 + 不拿必然 400 的
 * 载荷去打宿主」；宿主仍是最终权威，拒绝时回同一个码，UI 映射同一条文案。
 */
export function validateCloudEndpoint(endpoint: string): CloudConfigIssueCode | null {
  if (endpoint.trim() === '') return 'cloud.endpointRequired'
  const raw = endpoint.trim()
  if (/\s/.test(raw)) return 'cloud.endpointInvalid'
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return 'cloud.endpointInvalid'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'cloud.endpointInvalid'
  if (parsed.username !== '' || parsed.password !== '') return 'cloud.endpointUserinfo'
  if (parsed.search !== '' || parsed.hash !== '') return 'cloud.endpointInvalid'
  return null
}

/** region 校验：非空、无空白。 */
export function validateCloudRegion(region: string): CloudConfigIssueCode | null {
  if (region.trim() === '' || /\s/.test(region.trim())) return 'cloud.regionRequired'
  return null
}

/** 桶名校验（同宿主规则）。 */
export function validateCloudBucket(bucket: string): CloudConfigIssueCode | null {
  if (bucket.trim() === '') return 'cloud.bucketRequired'
  const b = bucket.trim()
  if (!BUCKET_NAME_RE.test(b) || b.includes('..')) return 'cloud.bucketInvalid'
  return null
}

/** 对象键前缀校验（首尾斜杠先归一，再判非法形态；空 = 根前缀，合法）。 */
export function validateCloudPrefix(prefix: string): CloudConfigIssueCode | null {
  const p = prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '')
  if (p === '') return null
  if (p.includes('\\') || p.includes('//') || p.includes('..')) return 'cloud.prefixInvalid'
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'cloud.prefixInvalid'
  return null
}

/** gist id 校验（同宿主规则）。 */
export function validateGistId(gistId: string): CloudConfigIssueCode | null {
  if (gistId.trim() === '') return 'cloud.gistIdRequired'
  if (!GIST_ID_RE.test(gistId.trim())) return 'cloud.gistIdInvalid'
  return null
}

/** GitHub API 根校验（http(s)、无 userinfo）。 */
export function validateCloudApiBaseUrl(url: string): CloudConfigIssueCode | null {
  if (url.trim() === '') return 'cloud.apiBaseUrlInvalid'
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return 'cloud.apiBaseUrlInvalid'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'cloud.apiBaseUrlInvalid'
  if (parsed.username !== '' || parsed.password !== '') return 'cloud.apiBaseUrlInvalid'
  return null
}

/** s3 表单的全部问题（顺序 = 字段出现顺序：provider → endpoint → region → bucket → prefix → accessKeyId）。 */
export function validateS3Form(form: SyncFormSnapshot): CloudFormIssue[] {
  const issues: CloudFormIssue[] = []
  if (!(S3_PROVIDERS as readonly string[]).includes(form.s3Provider)) {
    issues.push({ field: 'provider', code: 'cloud.providerUnknown' })
  }
  const endpoint = validateCloudEndpoint(form.s3Endpoint)
  if (endpoint !== null) issues.push({ field: 'endpoint', code: endpoint })
  const region = validateCloudRegion(form.s3Region)
  if (region !== null) issues.push({ field: 'region', code: region })
  const bucket = validateCloudBucket(form.s3Bucket)
  if (bucket !== null) issues.push({ field: 'bucket', code: bucket })
  const prefix = validateCloudPrefix(form.s3Prefix)
  if (prefix !== null) issues.push({ field: 'prefix', code: prefix })
  if (form.s3AccessKeyId.trim() === '') issues.push({ field: 'accessKeyId', code: 'cloud.accessKeyIdRequired' })
  return issues
}

/** gist 表单的全部问题（gistId 必填；两个可选字段**填了才校验**，空 = 用缺省）。 */
export function validateGistForm(form: SyncFormSnapshot): CloudFormIssue[] {
  const issues: CloudFormIssue[] = []
  const gistId = validateGistId(form.gistId)
  if (gistId !== null) issues.push({ field: 'gistId', code: gistId })
  if (form.gistApiBaseUrl.trim() !== '') {
    const api = validateCloudApiBaseUrl(form.gistApiBaseUrl)
    if (api !== null) issues.push({ field: 'apiBaseUrl', code: api })
  }
  const filePrefix = validateCloudPrefix(form.gistFilePrefix)
  if (filePrefix !== null) issues.push({ field: 'filePrefix', code: filePrefix })
  return issues
}

/** 按通道校验表单；git / webdav 走「地址非空」一条规则（见 channelRemoteReady），故返回空表。 */
export function validateCloudForm(form: SyncFormSnapshot): CloudFormIssue[] {
  if (form.channel === 's3') return validateS3Form(form)
  if (form.channel === 'gist') return validateGistForm(form)
  return []
}

/** 每个字段的首条问题（内联提示用；字段顺序稳定 = 上面的问题顺序）。 */
export function cloudFieldIssues(form: SyncFormSnapshot): Partial<Record<CloudFormField, CloudConfigIssueCode>> {
  const out: Partial<Record<CloudFormField, CloudConfigIssueCode>> = {}
  for (const issue of validateCloudForm(form)) {
    if (out[issue.field] === undefined) out[issue.field] = issue.code
  }
  return out
}

/** /sync/status 的 s3 / gist 非密视图（结构类型：只含可回显字段，**没有任何密钥值**）。 */
export interface CloudStatusLike {
  s3?: {
    provider?: string
    endpoint?: string
    region?: string
    bucket?: string
    prefix?: string
    accessKeyId?: string
    pathStyle?: boolean
  }
  gist?: { gistId?: string; apiBaseUrl?: string; filePrefix?: string }
}

/** 云端点表单里可回填的字段（= 非密字段；密钥**永不回传**，故不在其中）。 */
export type CloudFormBackfill = Pick<
  SyncFormSnapshot,
  | 's3Provider' | 's3Endpoint' | 's3Region' | 's3Bucket' | 's3Prefix' | 's3AccessKeyId' | 's3PathStyle'
  | 'gistId' | 'gistApiBaseUrl' | 'gistFilePrefix'
>

/**
 * /sync/status 的云端点视图 → 表单字段（**只回填非密字段**）。
 *
 * 密钥（AccessKey Secret / gist token）永远不在响应里：宿主只回 `secretStored` 布尔，
 * 该布尔供界面显示「密钥已保存」徽章（由组件直接读 statusInfo），不映射成任何表单值。
 */
export function cloudFormFromStatus(info: CloudStatusLike): CloudFormBackfill {
  return {
    s3Provider: info.s3?.provider ?? DEFAULT_S3_PROVIDER,
    s3Endpoint: info.s3?.endpoint ?? '',
    s3Region: info.s3?.region ?? '',
    s3Bucket: info.s3?.bucket ?? '',
    s3Prefix: info.s3?.prefix ?? '',
    s3AccessKeyId: info.s3?.accessKeyId ?? '',
    s3PathStyle: info.s3?.pathStyle ?? false,
    gistId: info.gist?.gistId ?? '',
    gistApiBaseUrl: info.gist?.apiBaseUrl ?? '',
    gistFilePrefix: info.gist?.filePrefix ?? '',
  }
}

/**
 * 通道「远端是否就绪」（四通道**唯一**判定；按钮可用性与自动保存共用同一条规则）：
 * - git = repoUrl 非空；webdav = url 非空（与拆分前逐字一致）；
 * - s3 / gist = 表单**全部校验通过**（必填 + 格式）—— 半截的云端点配置没有任何可用动作。
 */
export function channelRemoteReady(form: SyncFormSnapshot): boolean {
  if (form.channel === 'webdav') return form.webdavUrl.trim() !== ''
  if (form.channel === 'git') return form.repoUrl.trim() !== ''
  return validateCloudForm(form).length === 0
}

/* ------------------------------------------------- 通道区首屏骨架（形状预判） */

/**
 * 首屏通道区骨架的形状（2026-11-19 用户要求：骨架必须是**真实尺寸**的填充符，
 * 数据到货后页面不抖）。
 *
 * 判据与真实渲染**共用同一条** `channelRemoteReady`：git / webdav 看持久化地址是否非空，
 * s3 / gist 看表单是否能通过校验。因此骨架铺几张卡、哪张带展开体、还要不要「添加通道」行，
 * 与 status 到货后的版面逐项对应 —— 不靠猜，也不铺会凭空消失的假卡。
 *
 * 已知边界（**故意不猜**）：首帧只有持久化过的 git / webdav 表单可用，s3 / gist 的字段要等
 * /sync/status 回填 ⇒ 这两条通道即使已配置，首帧也只按「未配置」处理（它们会在数据到货时
 * 插入，而不是先出现再消失）。宁少铺一张，也不让用户看到骨架建了又拆。
 */
export interface SyncChannelSkeletonPlan {
  /** 预判为「已配置」的通道（顺序 = SYNC_CHANNELS，与真实渲染顺序一致） */
  cards: SyncChannelName[]
  /** 预判展开的那张卡（真实渲染缺省只展开当前活跃通道；不在 cards 里时为 null） */
  expanded: SyncChannelName | null
  /** 是否预判「添加通道」行会出现（仍有未配置的通道） */
  addRow: boolean
}

/** 首屏骨架形状：入参 = 当前表单快照 + 活跃通道（数据到货后缺省展开它）。 */
export function syncChannelSkeletonPlan(input: {
  form: SyncFormSnapshot
  channel: SyncChannelName
}): SyncChannelSkeletonPlan {
  const cards = SYNC_CHANNELS.filter((ch) => channelRemoteReady({ ...input.form, channel: ch }))
  return {
    cards,
    expanded: cards.includes(input.channel) ? input.channel : null,
    addRow: cards.length < SYNC_CHANNELS.length,
  }
}

/**
 * push / 预览的完整请求体 = 通道鉴权 + 分区选择 + 加密选项。安全不变量：
 * - **sessions 必须显式放行**：只有勾选了 sessions 才携带 `sessions`（否则会话绝不随同步上行）；
 * - **includeSecrets ⇒ encrypt**：勾了「导出密钥」即使没勾加密，也强制 `encrypt: true`（密钥绝不明文上行）。
 */
export function buildSyncPushBody(form: SyncFormSnapshot, settings: SyncChannelSettings): SyncPushBody {
  const sections = [...settings.syncSections]
  const selection = sections.length > 0 ? { sections } : {}
  // 显式点名（include）优先于数量上限（limit）：非空时只带用户勾中的对话
  const sessionsOpt = sections.includes('sessions')
    ? {
        sessions: {
          limit: settings.sessionsLimit,
          ...(settings.sessionsInclude.length > 0 ? { include: [...settings.sessionsInclude] } : {}),
        },
      }
    : {}
  const pluginDataOpt = {
    ...(sections.includes('pluginData') && settings.pluginDataInclude !== undefined
      ? { pluginDataInclude: [...settings.pluginDataInclude] }
      : {}),
    ...(sections.includes('pluginAssets') && settings.pluginAssetsInclude !== undefined
      ? { pluginAssetsInclude: [...settings.pluginAssetsInclude] }
      : {}),
  }
  const cryptoOpts =
    settings.encrypt || settings.includeSecrets
      ? { encrypt: true, encryptPassword: settings.encryptPassword, includeSecrets: settings.includeSecrets }
      : {}
  return { ...buildSyncChannelBody(form), ...selection, ...sessionsOpt, ...pluginDataOpt, ...cryptoOpts }
}

/**
 * 同步分区选择请求体（POST /sync/selection）。既有语义：
 * - mode 恒 `advanced`（勾选集合就是同步范围，UI 已无模式概念）；
 * - 未给出的字段沿用当前通道既有值；
 * - 密码字段：**非空才携带**（空 = 沿用本机凭据库里已保存的密码）；
 * - `clear*` 删除标记与密码写入可同时出现（Host 侧以删除优先）。
 */
export function buildSelectionRequest(
  channel: SyncChannelName,
  current: SyncChannelSettings,
  patch: SyncSelectionPatch = {},
): SyncSelectionRequestBody {
  const pluginDataInclude = patch.pluginDataInclude !== undefined
    ? [...patch.pluginDataInclude]
    : current.pluginDataInclude !== undefined
      ? [...current.pluginDataInclude]
      : undefined
  const pluginAssetsInclude = patch.pluginAssetsInclude !== undefined
    ? [...patch.pluginAssetsInclude]
    : current.pluginAssetsInclude !== undefined
      ? [...current.pluginAssetsInclude]
      : undefined
  return {
    transport: channel,
    mode: 'advanced',
    sections: [...(patch.sections ?? current.syncSections)],
    sessionsLimit: patch.sessionsLimit ?? current.sessionsLimit,
    sessionsInclude: [...(patch.sessionsInclude ?? current.sessionsInclude)],
    ...(pluginDataInclude === undefined ? {} : { pluginDataInclude }),
    ...(pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude }),
    encrypt: patch.encrypt ?? current.encrypt,
    includeSecrets: patch.includeSecrets ?? current.includeSecrets,
    deletePlugins: patch.deletePlugins ?? current.deletePlugins,
    // issue #152：缺省开 —— patch 没点名时沿用当前通道既有值（而不是把 undefined 落成 false）
    installPlugins: patch.installPlugins ?? current.installPlugins,
    ...(patch.encryptPassword !== undefined && patch.encryptPassword !== ''
      ? { encryptPassword: patch.encryptPassword }
      : {}),
    ...(patch.decryptPassword !== undefined && patch.decryptPassword !== ''
      ? { decryptPassword: patch.decryptPassword }
      : {}),
    ...(patch.clearEncryptPassword === true ? { clearEncryptPassword: true } : {}),
    ...(patch.clearDecryptPassword === true ? { clearDecryptPassword: true } : {}),
  }
}

/* ------------------------------------------------------------ 派生计算 */

/** 勾选/取消某个同步分区（不产生重复项；取消时按 id 过滤）。 */
export function toggleSectionSelection(
  current: readonly SectionId[],
  id: SectionId,
  checked: boolean,
): SectionId[] {
  if (!checked) return current.filter((s) => s !== id)
  return current.includes(id) ? [...current] : [...current, id]
}

/** 勾选是否非空（勾选集合就是同步范围 → 空集合禁止推送）。 */
export function hasSelectedSections(settings: Pick<SyncChannelSettings, 'syncSections'>): boolean {
  return settings.syncSections.length > 0
}

/* ------------------------------------------------ 历史会话逐项勾选（P0-3） */

/**
 * 本次勾选是否需要会话单元清单（= 勾了 sessions 才需要）。
 *
 * 为什么是个函数而不是让组件直接判：仓库的结构守卫禁止「sessions 显式放行规则」散落在
 * React 壳里（src/client/sync/SyncSettingsView.test.ts 的 t42 分层守卫），且这条规则
 * 属于业务判断 —— 放在 ui 层可 node 直测，组件只消费结论。
 */
export function needsSessionInventory(sections: readonly SectionId[]): boolean {
  return sections.includes('sessions')
}

/**
 * 打开会话选择器时的初始勾选：
 * - 已有显式点名（include 非空）→ 原样返回（绝不覆盖用户的结果）；
 * - 否则取清单**前 N 条**作为「最新 N 个」的可视化预选 —— 清单由宿主按会话最新活动
 *   时间倒序返回（/export-preview 注入 unitActivityTimes），所以前 N 条就是引擎会带走的那几个。
 *
 * 为什么要有这一步：sessionsInclude 为空时引擎按「最新 N 个」筛选，用户看不到是哪几个。
 * 预选把它们显式呈现出来，从「数量」平滑过渡到「点名」，也让「不勾任何 = 回到最新 N 个」
 * 这条回退语义有据可依。
 */
export function initialSessionPicks(
  unitIds: readonly string[],
  include: readonly string[],
  limit: number,
): string[] {
  if (include.length > 0) return [...include]
  return unitIds.slice(0, Math.max(limit, 0))
}

/** sessionsInclude（白名单）→ ContentPicker 的 Selection（excluded = 清单里没被点名的那些）。 */
export function sessionPickerSelection(unitIds: readonly string[], picks: readonly string[]): Selection {
  const set = new Set(picks)
  return { sections: ['sessions'], excluded: unitIds.filter((id) => !set.has(id)) }
}

/**
 * ContentPicker 的 Selection → sessionsInclude（按清单顺序，结果稳定可复现）。
 *
 * 绕开 buildExportRequest 的「整分区全选 = 不下发白名单」压缩：同步侧的 include 空数组
 * 有**独立语义**（= 回到「最新 N 个」），不能被“全选”悄悄吞掉。
 */
export function pickedSessionIds(sel: Selection, unitIds: readonly string[]): string[] {
  if (!sel.sections.includes('sessions')) return []
  return unitIds.filter((id) => !sel.excluded.includes(id))
}

/** 同步侧 pluginData 分区行三态（与备份不同：空数组 = 0 个目录，绝不退化成全选）。 */
export type SyncPluginDataCheckState = 'checked' | 'indeterminate' | 'unchecked'

/** 同步侧 pluginData + pluginAssets 合并树的当前激活单元 id 集合。 */
function activeSyncPluginAreaSet(
  sections: readonly SectionId[],
  pluginDataInclude: readonly string[] | undefined,
  pluginAssetsInclude?: readonly string[] | undefined,
): Set<string> {
  const out = new Set<string>()
  if (sections.includes('pluginData')) {
    for (const id of pluginDataInclude ?? []) out.add(id)
  }
  if (sections.includes('pluginAssets')) {
    for (const id of pluginAssetsInclude ?? []) out.add(id)
  }
  return out
}

export function syncPluginDataSectionState(
  sections: readonly SectionId[],
  pluginDataInclude: readonly string[] | undefined,
  loadedUnitIds: readonly string[] | undefined,
  pluginAssetsInclude?: readonly string[] | undefined,
): SyncPluginDataCheckState {
  const active = activeSyncPluginAreaSet(sections, pluginDataInclude, pluginAssetsInclude)
  if (active.size === 0) return 'unchecked'
  if (loadedUnitIds !== undefined && loadedUnitIds.length > 0) {
    const hit = loadedUnitIds.filter((id) => active.has(id)).length
    if (hit === 0) return 'unchecked'
    if (hit === loadedUnitIds.length) return 'checked'
  }
  return 'indeterminate'
}

export function isSyncPluginDataUnitChecked(
  unitId: string,
  sections: readonly SectionId[],
  pluginDataInclude: readonly string[] | undefined,
  pluginAssetsInclude?: readonly string[] | undefined,
): boolean {
  return activeSyncPluginAreaSet(sections, pluginDataInclude, pluginAssetsInclude).has(unitId)
}

export function syncPluginDataGroupState(
  presentIds: readonly string[],
  sections: readonly SectionId[],
  pluginDataInclude: readonly string[] | undefined,
  pluginAssetsInclude?: readonly string[] | undefined,
): SyncPluginDataCheckState {
  if (presentIds.length === 0) return 'unchecked'
  const active = activeSyncPluginAreaSet(sections, pluginDataInclude, pluginAssetsInclude)
  const hit = presentIds.filter((id) => active.has(id)).length
  if (hit === 0) return 'unchecked'
  if (hit === presentIds.length) return 'checked'
  return 'indeterminate'
}

function splitPluginAreaSelection(
  baseSections: readonly SectionId[],
  activeIds: Iterable<string>,
): { sections: SectionId[]; pluginDataInclude: string[]; pluginAssetsInclude: string[] } {
  const dataIds: string[] = []
  const assetIds: string[] = []
  for (const id of activeIds) {
    if (id.startsWith('pluginAssets:')) assetIds.push(id)
    else if (id.startsWith('pluginData:')) dataIds.push(id)
  }
  let nextSections: SectionId[] = baseSections.filter((s) => s !== 'pluginData' && s !== 'pluginAssets')
  if (dataIds.length > 0) nextSections = toggleSectionSelection(nextSections, 'pluginData', true)
  if (assetIds.length > 0) nextSections = toggleSectionSelection(nextSections, 'pluginAssets', true)
  return { sections: nextSections, pluginDataInclude: dataIds, pluginAssetsInclude: assetIds }
}

/**
 * 同步侧切换插件数据/资产区域叶子或插件分组（纯函数）：
 * - 按前缀自动分流到 `pluginData` / `pluginAssets` 分区与对应白名单；
 * - 全部取消时移出对应分区并写入明确 `[]`（不再触发首启从备份播种）。
 */
export function toggleSyncPluginDataUnits(
  targetIds: readonly string[],
  checked: boolean,
  sections: readonly SectionId[],
  pluginDataInclude: readonly string[] | undefined,
  pluginAssetsInclude?: readonly string[] | undefined,
): { sections: SectionId[]; pluginDataInclude: string[]; pluginAssetsInclude: string[] } {
  const activeSet = activeSyncPluginAreaSet(sections, pluginDataInclude, pluginAssetsInclude)
  for (const id of targetIds) {
    if (checked) activeSet.add(id)
    else activeSet.delete(id)
  }
  return splitPluginAreaSelection(sections, activeSet)
}

/**
 * 同步侧点击顶层 `pluginData` 复选框（纯函数）：
 * - 取消：同时移出 `pluginData` 与 `pluginAssets` 并明确清空为 `[]`；
 * - 勾选：已加载出磁盘现存目录时按前缀全选 `pluginData` / `pluginAssets`，否则加入 `pluginData` 等待加载。
 */
export function toggleSyncPluginDataSection(
  checked: boolean,
  loadedPresentIds: readonly string[] | undefined,
  sections: readonly SectionId[],
  pluginDataInclude: readonly string[] | undefined,
  pluginAssetsInclude?: readonly string[] | undefined,
): { sections: SectionId[]; pluginDataInclude: string[] | undefined; pluginAssetsInclude: string[] | undefined } {
  if (!checked) {
    return {
      sections: sections.filter((s) => s !== 'pluginData' && s !== 'pluginAssets'),
      pluginDataInclude: [],
      pluginAssetsInclude: [],
    }
  }
  if (loadedPresentIds !== undefined && loadedPresentIds.length > 0) {
    return splitPluginAreaSelection(sections, loadedPresentIds)
  }
  return {
    sections: toggleSectionSelection(sections, 'pluginData', true),
    pluginDataInclude: pluginDataInclude === undefined ? undefined : [...pluginDataInclude],
    pluginAssetsInclude: pluginAssetsInclude === undefined ? undefined : [...pluginAssetsInclude],
  }
}

/** 同步侧支持按区域细选的分区（pluginData / pluginAssets / customData；各自独立展开与勾选）。 */
export type SyncPluginAreaSection = 'pluginData' | 'pluginAssets' | 'customData'

export function isSyncPluginAreaSection(id: SectionId): id is SyncPluginAreaSection {
  return id === 'pluginData' || id === 'pluginAssets' || id === 'customData'
}

export function syncPluginAreaSectionState(
  sec: SyncPluginAreaSection,
  sections: readonly SectionId[],
  include: readonly string[] | undefined,
  loadedUnitIds: readonly string[] | undefined,
): SyncPluginDataCheckState {
  if (!sections.includes(sec)) return 'unchecked'
  const picked = include ?? []
  if (picked.length === 0) return 'unchecked'
  if (loadedUnitIds !== undefined && loadedUnitIds.length > 0) {
    const pickedSet = new Set(picked)
    const hit = loadedUnitIds.filter((id) => pickedSet.has(id)).length
    if (hit === 0) return 'unchecked'
    if (hit === loadedUnitIds.length) return 'checked'
  }
  return 'indeterminate'
}

export function isSyncPluginAreaUnitChecked(
  sec: SyncPluginAreaSection,
  unitId: string,
  sections: readonly SectionId[],
  include: readonly string[] | undefined,
): boolean {
  return sections.includes(sec) && (include ?? []).includes(unitId)
}

export function syncPluginAreaGroupState(
  sec: SyncPluginAreaSection,
  presentIds: readonly string[],
  sections: readonly SectionId[],
  include: readonly string[] | undefined,
): SyncPluginDataCheckState {
  if (presentIds.length === 0 || !sections.includes(sec)) return 'unchecked'
  const pickedSet = new Set(include ?? [])
  const hit = presentIds.filter((id) => pickedSet.has(id)).length
  if (hit === 0) return 'unchecked'
  if (hit === presentIds.length) return 'checked'
  return 'indeterminate'
}

export function toggleSyncPluginAreaUnits(
  sec: SyncPluginAreaSection,
  targetIds: readonly string[],
  checked: boolean,
  sections: readonly SectionId[],
  include: readonly string[] | undefined,
): { sections: SectionId[]; include: string[] } {
  const activeSet = new Set<string>(sections.includes(sec) ? (include ?? []) : [])
  for (const id of targetIds) {
    if (checked) activeSet.add(id)
    else activeSet.delete(id)
  }
  if (activeSet.size === 0) {
    return {
      sections: sections.filter((s) => s !== sec),
      include: [],
    }
  }
  return {
    sections: toggleSectionSelection(sections, sec, true),
    include: [...activeSet],
  }
}

export function toggleSyncPluginAreaSection(
  sec: SyncPluginAreaSection,
  checked: boolean,
  loadedPresentIds: readonly string[] | undefined,
  sections: readonly SectionId[],
  include: readonly string[] | undefined,
): { sections: SectionId[]; include: string[] | undefined } {
  if (!checked) {
    return {
      sections: sections.filter((s) => s !== sec),
      include: [],
    }
  }
  const nextSections = toggleSectionSelection(sections, sec, true)
  if (loadedPresentIds !== undefined && loadedPresentIds.length > 0) {
    return { sections: nextSections, include: [...loadedPresentIds] }
  }
  return {
    sections: nextSections,
    include: include === undefined ? undefined : [...include],
  }
}

/**
 * 「加密备份」开关的联动（既有语义，搬家不改）：
 * - 打开：只改 encrypt（密钥导出的勾选保持用户原样）；
 * - 关闭：一并取消「导出密钥」、清空两个密码输入框、复位「已保存」标记，并**删除本机凭据库里保存的加密密码**
 *   （用户主动取消勾选即清除保存的密码，密钥绝不明文进同步通道）。
 */
export function encryptToggle(
  next: boolean,
  settings: SyncChannelSettings,
): { channelPatch: SyncChannelSettingsPatch; selectionPatch: SyncSelectionPatch } {
  const includeSecrets = next ? settings.includeSecrets : false
  return {
    channelPatch: {
      encrypt: next,
      includeSecrets,
      ...(next ? {} : { encryptPassword: '', encryptPasswordConfirm: '', encryptPasswordSaved: false }),
    },
    selectionPatch: {
      encrypt: next,
      includeSecrets,
      ...(next ? {} : { clearEncryptPassword: true }),
    },
  }
}

/** 「导出密钥」开关的联动：勾选时自动打开加密（密钥绝不明文进同步通道）。 */
export function includeSecretsToggle(
  next: boolean,
  settings: SyncChannelSettings,
): { channelPatch: SyncChannelSettingsPatch; selectionPatch: SyncSelectionPatch } {
  const encrypt = next ? true : settings.encrypt
  return {
    channelPatch: { includeSecrets: next, encrypt },
    selectionPatch: { includeSecrets: next, encrypt },
  }
}

/**
 * 该通道的同步路径是否搬运凭据（「导出密钥」开关是否有意义）。
 *
 * Sync v2 通道（git / webdav / s3）按对象同步配置，没有凭据载荷槽位；
 * 只有仍走 v1 快照的 Gist 支持。选 1A（issue #226）：v2 不搬运凭据，
 * 跨机迁移走导出页「加密备份 + 导出密钥」→ 另一台导入。
 */
export function syncChannelCarriesSecrets(channel: SyncChannelName | undefined): boolean {
  return channel === 'gist'
}

/**
 * 加密推送校验（加密/导出密钥已勾选时）：
 * - 输入框填了 → 必须与确认框一致（半截密码不算数）；
 * - 输入框留空 → 必须本机凭据库里已有密码（留空即沿用）。
 */
export function computeEncryptInvalid(settings: SyncChannelSettings): boolean {
  if (!settings.encrypt && !settings.includeSecrets) return false
  if (settings.encryptPassword !== '') return settings.encryptPassword !== settings.encryptPasswordConfirm
  return !settings.encryptPasswordSaved
}

/** GitHub device flow 是否进行中（请求设备码 / 等待授权 / 轮询）：进行中禁用 push/pull。 */
export function isGithubFlowInFlight(phase: string): boolean {
  return phase === 'starting' || phase === 'waiting' || phase === 'polling'
}

/**
 * GitHub 轮询的下一步决策：pending → 继续等待并按服务端建议（缺省 interval，最小 1 秒）排期；
 * success → 成功（组件刷新状态）；其余终止态（denied/expired/error）→ 错误态、不再排期。
 */
export function githubPollDecision(poll: GithubPollLike, fallbackIntervalSec: number): GithubPollDecision {
  if (poll.status === 'pending') {
    const delayMs = poll.pollDelayMs ?? Math.max(fallbackIntervalSec, 1) * 1000
    return { phase: 'waiting', delayMs }
  }
  return { phase: poll.status === 'success' ? 'success' : 'error', delayMs: null }
}

/**
 * /sync/status → 单通道设置回填。既有语义：
 * - 模式恒 advanced；
 * - 分区初始值由调用方算好传入（推荐分区规则住在 sync-view.ts 的 initialSyncSections，
 *   本模块不重复实现；用户主动清空 → 传空数组，保持为空，绝不悄悄填回来）；
 * - 密码「已保存」来自本机凭据库，只回布尔；库里没有 → 复位 false。
 */
export function channelBackfillFromStatus(input: {
  selection: SyncSelectionLike | undefined
  autosync: SyncAutosyncLike | undefined
  credentials: SyncCredentialsLike | undefined
  /** 初始勾选：推荐分区规则住在 sync-view.ts 的 initialSyncSections（本模块不重复实现） */
  persistedSections: readonly SectionId[]
  /** 已归一化的 sessions 上限：归一化规则住在 sync-view.ts 的 normalizeSessionsLimit */
  sessionsLimit: number
}): SyncChannelBackfill {
  const { selection, autosync, credentials, persistedSections, sessionsLimit } = input
  return {
    syncMode: 'advanced',
    syncSections: [...persistedSections],
    sessionsLimit,
    sessionsInclude: [...(selection?.sessionsInclude ?? [])],
    ...(selection?.pluginDataInclude === undefined ? {} : { pluginDataInclude: [...selection.pluginDataInclude] }),
    ...(selection?.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: [...selection.pluginAssetsInclude] }),
    encrypt: selection?.encrypt ?? false,
    includeSecrets: selection?.includeSecrets ?? false,
    deletePlugins: selection?.deletePlugins ?? false,
    // issue #152：与上面方向刻意相反 —— 缺字段（老宿主 / 旧选择文件）必须回落**开**，否则升级插件会静默消失
    installPlugins: selection?.installPlugins ?? true,
    encryptPasswordSaved: credentials?.encryptPasswordConfigured ?? false,
    decryptPasswordSaved: credentials?.decryptPasswordConfigured ?? false,
    autosyncEnabled: autosync?.enabled ?? false,
    autosyncInterval: autosync?.interval ?? '30m',
  }
}

/* -------------------------------------------------- 配置保存的防重入状态机 */

/** 配置保存的防重入状态（纯数据；组件用 useRef 持有，不用 useState —— 不触发重渲）。 */
export interface SaveQueueState {
  /** 保存请求在途 */
  inFlight: boolean
  /** 在途期间排入的待发改动（`null` = 无待发；地址清空时也会被置 null） */
  pending: SyncPushBody | null
}

/**
 * 一次保存请求的入口决策（对应 doSaveConfig 开头）：
 * - 已在途 → 记下最新待发改动并返回 `'queue'`（防重入，不并发发请求）；
 * - 空闲 → 置在途并返回 `'send'`（待发改动**原样保留**，与原实现一致）。
 */
export function saveQueueOnRequest(
  state: SaveQueueState,
  requested: SyncPushBody | null,
): { state: SaveQueueState; action: 'send' | 'queue' } {
  if (state.inFlight) return { state: { inFlight: true, pending: requested }, action: 'queue' }
  return { state: { inFlight: true, pending: state.pending }, action: 'send' }
}

/**
 * 请求结束（成功/失败都走）后的收敛（对应 finally）：清在途，返回需要在途期间排入的
 * 待发改动（非 null 则由调用方立即补发，保证「保存中又改」的内容不丢）。
 */
export function saveQueueOnSettled(
  state: SaveQueueState,
): { state: SaveQueueState; next: SyncPushBody | null } {
  return { state: { inFlight: false, pending: null }, next: state.pending }
}

/**
 * flush（手动点保存 / 防抖到点）：优先用**待发改动**，否则按当前表单值重建；
 * 无论走哪条都清空待发（一次性消费）。
 */
export function saveQueueOnFlush(
  state: SaveQueueState,
  rebuilt: SyncPushBody | null,
): { state: SaveQueueState; payload: SyncPushBody | null } {
  return { state: { ...state, pending: null }, payload: state.pending ?? rebuilt }
}

/* ------------------------------------------------------------ 格式化 */

/** 自动同步间隔 → i18n 键（组件用 `t(key)` 取文案；未知值返回 null，由调用方原样展示）。 */
export type SyncAutosyncIntervalKey =
  | 'autosync.interval5m' | 'autosync.interval15m' | 'autosync.interval30m' | 'autosync.interval60m'
  | 'autosync.interval6h' | 'autosync.interval12h' | 'autosync.interval24h'

const AUTOSYNC_INTERVAL_LABEL_KEYS: Record<SyncAutosyncInterval, SyncAutosyncIntervalKey> = {
  '5m': 'autosync.interval5m',
  '15m': 'autosync.interval15m',
  '30m': 'autosync.interval30m',
  '60m': 'autosync.interval60m',
  '6h': 'autosync.interval6h',
  '12h': 'autosync.interval12h',
  '24h': 'autosync.interval24h',
}

/** 间隔 → 文案键；未知值 → null（组件保留原样展示，与搬家前的 default 分支一致）。 */
export function autosyncIntervalKey(iv: SyncAutosyncInterval): SyncAutosyncIntervalKey | null {
  return AUTOSYNC_INTERVAL_LABEL_KEYS[iv] ?? null
}

/**
 * 初始通道解析：store 切片缺省 'git'，无法区分「持久化过 git」与「从未持久化」——
 * 无明确记录时回退 localStorage 记住的选择（升级前遗留），避免冲掉用户选择。
 */
export function resolveInitialChannel(
  persistedChannel: SyncChannelName,
  rememberedChannel: SyncChannelName | null,
): SyncChannelName {
  return persistedChannel !== 'git' ? persistedChannel : (rememberedChannel ?? 'git')
}

/**
 * 上次同步时间（ISO 字符串，来自 GET /sync/status 的 lastSyncAt）→ 展示文本。
 *
 * 既有语义原样保留：**只有 undefined** 显示占位符 `—`；空串等异常输入交给
 * `Date` 自己处理（与搬家前的 `new Date(x).toLocaleString()` 完全一致 —— 顺手改成
 * 「空串也显示 —」会改变展示行为，留作独立小项）。
 */
export function formatSyncStatusTimestamp(lastSyncAt: string | undefined, locale?: string): string {
  if (lastSyncAt === undefined) return '—'
  return locale === undefined ? new Date(lastSyncAt).toLocaleString() : new Date(lastSyncAt).toLocaleString(locale)
}

/** 远端地址预览（列表/事实行用）：超长截断到 max 字符（不省略号，保持既有展示）。 */
/* ---------------------------------------------------------------- 工作副本（issue #79） */

/**
 * 工作副本自检结果的状态字典键（issue #79）。
 *
 * 入参用**结构类型**（status.workDir 的形状），判定只有这一份实现：
 *  - 自检读不出来（error）→ unknown（读不到 ≠ 不存在）
 *  - 无 .git → missing（首次同步才会 clone）
 *  - origin 已跟随 repoUrl → match；否则 mismatch（改地址后最需要看见的那一条）
 */
export function workdirStateKey(
  workDir: { facts?: { exists: boolean; match: boolean }; error?: string } | undefined,
): 'workdir.match' | 'workdir.mismatch' | 'workdir.missing' | 'workdir.unknown' | null {
  if (workDir === undefined) return null
  if (workDir.error !== undefined) return 'workdir.unknown'
  const facts = workDir.facts
  if (facts === undefined) return 'workdir.unknown'
  if (!facts.exists) return 'workdir.missing'
  return facts.match ? 'workdir.match' : 'workdir.mismatch'
}

/** 工作副本状态 → 徽章语义（ok = 已跟随；warn = 仍指旧地址 / 读不出；info = 尚未创建）。 */
export function workdirStateBadgeKind(
  state: ReturnType<typeof workdirStateKey>,
): 'ok' | 'warn' | 'info' | null {
  switch (state) {
    case 'workdir.match': return 'ok'
    case 'workdir.mismatch': return 'warn'
    // 读不出 ≠ 不存在：不能给「正常」的绿色，也不该给「失败」的红色
    case 'workdir.unknown': return 'warn'
    case 'workdir.missing': return 'info'
    default: return null
  }
}

/**
 * 工作副本自检结果 → 详情弹窗该渲染哪一支（2026-12-12，用户实测「明细弹窗没有任何信息」）。
 *
 * 修前 `WorkDirCard` 只判 `workDir === undefined`，而自检失败是 `{ error }`（压根没有 facts）：
 * 于是它落进事实网格，把「路径」「origin」两行都渲染成 `workdir.unknown`（「读不出工作副本状态」），
 * 弹窗里同一句话出现两遍 —— 真正的原因（工作副本忙 / git 报错）在数据里，却一个字都没显示。
 *
 * - `null`：没有工作副本信息（非 git 通道 / 未配置）→ 调用方给一句兜底标签；
 * - `facts`：自检成功 → 路径 / origin / 积压都可信，照旧渲染事实网格；
 * - `unreadable`：读不出 → 只渲染**原因**（`reason` 为 null 时调用方回退兜底标签，绝不出现空白弹窗）。
 *
 * 2026-12-12 SYNC-DIAG-01 扩形状（**仍然只有这一份实现**，没有第二个平行模块）：两支都再给
 *  - `stage`：这一步到底发生了什么（八类互斥）；「自检还没回来」与「自检报错」不再共用一句状态文案；
 *  - `fields`：可展示的 path / origin（已过 `redact`）与 `missing`（缺什么就明确缺哪一项）；
 *  - `nextStep`：出口只指**已有**入口（重试探测 / 重指向仓库地址），日志排查走既有 `workdir.unreadableHint`。
 * 判定与展示分离：本函数只产出数据与键，不拼任何用户可见文案（文案在 `sync-locales.ts`）。
 */
export type WorkdirDiagStage =
  /** ① 没 facts 也没 error：自检结果还没回来（首次加载 / 请求超时前） */
  | 'probe-pending'
  /** ② 自检报了错：读不出 ≠ 不存在 */
  | 'probe-failed'
  /** ③ facts 明确说 `.git` 不存在：尚未创建（首次同步才 clone） */
  | 'workdir-missing'
  /** ④ 有 facts，但 `exists` / `match` 没给：连结论都拼不出来 */
  | 'facts-incomplete'
  /** ⑤ 有 facts，但路径缺失：展示不出工作副本在哪 */
  | 'facts-partial-path'
  /** ⑥ 有 facts、路径可读，但 origin 缺失：不知道它跟着哪个远端 */
  | 'facts-partial-origin'
  /** ⑦ 齐全，但 origin 未跟随当前仓库地址 */
  | 'workdir-mismatch'
  /** ⑧ 齐全且已跟随 */
  | 'workdir-ok'

/** 可展示事实（`null` = 取不到；`missing` 是同一条事实的显式清单，只列事实字段）。 */
export interface WorkdirDiagFields {
  readonly path: string | null
  readonly origin: string | null
  readonly missing: readonly ('path' | 'origin')[]
}

/**
 * 下一步出口：**只允许既有入口**（重试探测 / 重指向仓库地址），键写成字面量联合，
 * 于是「拼错键 / 指向不存在的按钮」在 typecheck 阶段就红，而不是在界面上变成点了没反应的死按钮。
 */
export interface WorkdirNextStep {
  readonly entry: 'retryProbe' | 'relink' | 'none'
  readonly key: 'workdir.retryProbe' | 'workdir.relink' | null
  readonly hintKey: 'workdir.unreadableHint' | null
}

/** 自检成功时的 stage（`probe-*` 只出现在 unreadable 支）。 */
export type WorkdirFactsStage = Exclude<WorkdirDiagStage, 'probe-pending' | 'probe-failed'>

export type WorkdirDetail<F> =
  | {
      readonly kind: 'facts'
      readonly facts: F
      readonly stage: WorkdirFactsStage
      readonly fields: WorkdirDiagFields
      readonly nextStep: WorkdirNextStep
    }
  | {
      readonly kind: 'unreadable'
      readonly reason: string | null
      readonly stage: 'probe-pending' | 'probe-failed'
      /** 该支的原因文案键：pending 有自己的句子；failed 用既有「读不出的原因」标签 + 宿主原文 */
      readonly reasonKey: 'workdir.diag.pendingReason' | 'workdir.reason'
      readonly fields: WorkdirDiagFields
      readonly nextStep: WorkdirNextStep
    }

const WORKDIR_RETRY_STEP: WorkdirNextStep = {
  entry: 'retryProbe',
  key: 'workdir.retryProbe',
  hintKey: 'workdir.unreadableHint',
}

const WORKDIR_NO_STEP: WorkdirNextStep = { entry: 'none', key: null, hintKey: null }

/** 非空字符串才算有值（空白串与空串按缺失处理，避免弹窗里出现一行空白）。 */
function workdirTextOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** 事实的形状读法：`F` 保持自由泛型，这里按运行时形状取字段（缺字段/脏值都退化成 null，不抛异常）。 */
interface WorkdirFactsRead {
  readonly path: string | null
  readonly origin: string | null
  readonly exists: boolean | null
  readonly match: boolean | null
  readonly fields: WorkdirDiagFields
}

function readWorkdirFacts(facts: unknown): WorkdirFactsRead {
  const record = typeof facts === 'object' && facts !== null ? (facts as Record<string, unknown>) : {}
  // 展示副本一律过 redact：远端 URL 的 userinfo（https://oauth2:<token>@host）与 token= 一类 query 不得出现在界面
  const path = workdirTextOrNull(record.path)
  const origin = workdirTextOrNull(record.origin)
  const missing: ('path' | 'origin')[] = []
  if (path === null) missing.push('path')
  if (origin === null) missing.push('origin')
  return {
    path: path === null ? null : redact(path),
    origin: origin === null ? null : redact(origin),
    exists: typeof record.exists === 'boolean' ? record.exists : null,
    match: typeof record.match === 'boolean' ? record.match : null,
    fields: { path: path === null ? null : redact(path), origin: origin === null ? null : redact(origin), missing },
  }
}

/** 有 facts 时的 stage（顺序即优先级：先「在不在」，再「字段全不全」，最后才是 match 的两种结论）。 */
function workdirFactsStage(read: WorkdirFactsRead): WorkdirFactsStage {
  if (read.exists === false) return 'workdir-missing'
  if (read.exists !== true) return 'facts-incomplete'
  if (read.fields.missing.includes('path')) return 'facts-partial-path'
  if (read.fields.missing.includes('origin')) return 'facts-partial-origin'
  if (read.match === true) return 'workdir-ok'
  if (read.match === false) return 'workdir-mismatch'
  return 'facts-incomplete'
}

function workdirFactsNextStep(stage: WorkdirFactsStage): WorkdirNextStep {
  switch (stage) {
    // 还没有工作副本：第一次同步才会 clone，这里不给破坏性出口
    case 'workdir-missing':
    case 'workdir-ok':
      return WORKDIR_NO_STEP
    // 地址不一致：出口是「重指向仓库地址」（既有按钮）
    case 'workdir-mismatch':
      return { entry: 'relink', key: 'workdir.relink', hintKey: null }
    default:
      return WORKDIR_RETRY_STEP
  }
}

export function workdirDetail<F>(
  workDir: { facts?: F; error?: string } | undefined,
): WorkdirDetail<F> | null {
  if (workDir === undefined) return null
  const facts = workDir.facts
  // 只有**对象**才算自检事实：宿主回脏值（字符串 / 数字）时按「没有结论」处理，
  // 绝不落进事实网格去渲染空 path / origin（与「读不出」同一支）。
  if (typeof facts === 'object' && facts !== null) {
    const read = readWorkdirFacts(facts)
    const stage = workdirFactsStage(read)
    return { kind: 'facts', facts, stage, fields: read.fields, nextStep: workdirFactsNextStep(stage) }
  }
  const error = workDir.error
  const reason = workdirTextOrNull(error)
  // 原因文本是宿主原文：展示前过 redact（幂等；调用方再套一层也不会变形）
  const masked = reason === null ? null : redact(reason)
  return {
    kind: 'unreadable',
    // 「还没回来」与「报错了」是两种不同的失败：stage 与文案键都分开，绝不回落成同一句
    stage: masked === null ? 'probe-pending' : 'probe-failed',
    reasonKey: masked === null ? 'workdir.diag.pendingReason' : 'workdir.reason',
    reason: masked,
    fields: { path: null, origin: null, missing: ['path', 'origin'] },
    nextStep: WORKDIR_RETRY_STEP,
  }
}

/** 是否需要给用户「重指向仓库地址」入口（只在自检成功、目录存在且地址不一致时）。 */
export function needsWorkdirRelink(
  workDir: { facts?: { exists: boolean; match: boolean }; error?: string } | undefined,
): boolean {
  return workdirStateKey(workDir) === 'workdir.mismatch'
}

/** 是否可以「重新克隆工作副本」（自检成功、目录存在且确实是 git 工作副本时才允许）。 */
export function canRecloneWorkdir(
  workDir: { facts?: { exists: boolean; match: boolean }; error?: string } | undefined,
): boolean {
  return workDir !== undefined && workDir.error === undefined && workDir.facts?.exists === true
}

/**
 * 是否可以「采纳远端历史」（issue #104）：前提与「重新克隆」相同（自检成功、目录里确实是 git
 * 工作副本），区别只在破坏性 —— adopt 不删任何本地提交，可以 revert。
 *
 * 为什么**不**要求 workDir.match：issue #104 的触发路径恰恰是 mismatch（用户把仓库地址改成另一个
 * 仓库后，自检看到 origin 仍指旧地址）。adopt 内部第一步就是 reconcileOrigin + fetch 当前配置地址，
 * 所以 mismatch 正是该给这个入口的时候。地址还没跟上时先 relink 也行，但两键并不互斥。
 */
export function canAdoptWorkdir(
  workDir: { facts?: { exists: boolean; match: boolean }; error?: string } | undefined,
): boolean {
  return canRecloneWorkdir(workDir)
}

/**
 * 工作副本的「积压」判定（issue #104 建议 3）。
 *
 * 要回答的是 issue 里那个拖了两周才暴露的问题：本地一直在攒提交，远端从来没收到过快照，
 * 而界面没有任何一处说这件事。判定只用状态接口回传的两个数字（`ahead` / `remoteSnapshots`），
 * 任何一个是 null（没走 detail 自检 / 无远端分支）就不猜 —— 返回 unknown，不渲染告警。
 *
 *  - clean：没有未上传的提交；
 *  - never-synced：本地领先且远端零快照 ⇒ **醒目告警**（这条通道可能一直没在真正备份）；
 *  - ahead：本地领先，但远端确实收到过快照（只是还没推完）。
 */
export type WorkdirBacklog =
  | { kind: 'unknown' }
  | { kind: 'clean'; ahead: number; remoteSnapshots: number }
  | { kind: 'ahead'; ahead: number; remoteSnapshots: number }
  | { kind: 'never-synced'; ahead: number }

export function workdirBacklog(
  workDir: { facts?: { ahead?: number | null; remoteSnapshots?: number | null }; error?: string } | undefined,
): WorkdirBacklog {
  if (workDir === undefined || workDir.error !== undefined) return { kind: 'unknown' }
  const ahead = workDir.facts?.ahead
  const remoteSnapshots = workDir.facts?.remoteSnapshots
  if (typeof ahead !== 'number' || typeof remoteSnapshots !== 'number') return { kind: 'unknown' }
  if (ahead <= 0) return { kind: 'clean', ahead, remoteSnapshots }
  if (remoteSnapshots === 0) return { kind: 'never-synced', ahead }
  return { kind: 'ahead', ahead, remoteSnapshots }
}

/**
 * 「这一步该按哪个方向」—— 动作行只留一个 primary（issue 115：两个按钮并排、首次使用看不出该按哪个）。
 *
 * 判定只用**已确证**的远端事实，没证据就回落下行：一键同步先拉远端再三方合并、逐项确认，
 * 不会拿本机默认值覆盖远端历史；上行推送才是产生新快照、改写远端历史的那个动作。
 * 唯一让上行成为 primary 的情形是「远端确证零快照」（git 工作副本自检 remoteSnapshots === 0）：
 * 此时同步无事可做，用户要的就是第一次备份。判定入口收在本函数里（channel 一并传入），
 * 组件不用在调用点再判一次通道 —— 判据只有一处。
 */
export function pickSyncPrimary(
  statusInfo: { workDir?: { facts?: { ahead?: number | null; remoteSnapshots?: number | null }; error?: string } } | null | undefined,
  channel: string,
): 'push' | 'sync' {
  // 只有 git 通道会做工作副本自检；别的通道没有这份事实，一律回落下行。
  if (channel !== 'git') return 'sync';
  const backlog = workdirBacklog(statusInfo?.workDir)
  if (backlog.kind === 'never-synced') return 'push';
  if (backlog.kind === 'clean' && backlog.remoteSnapshots === 0) return 'push';
  return 'sync';
}

export function formatSyncUrlPreview(url: string, max = 60): string {
  return url.slice(0, max)
}
