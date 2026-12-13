/**
 * 档案名来源 + 同步作用域装配（SYNC-SCOPE-01 的下沉）。
 *
 * 为什么单独成模块：这三件事必须贴着**同一个**判定结果 ——
 *  ① 判定「档案名是谁给的」（`config` / `profileContext` / `env` / 兜底）；
 *  ② 把来源随 scope 一起下发给路由层（`status.scope.source`，客户端据此只对兜底告警）；
 *  ③ 兜底时给一条可读的留痕文案。
 * 拆开就会各自重算一次回落链，也就是各自猜一次来源。
 *
 * 依赖只经参数传入（`ctx` 只用 `get()`，见 `ServiceGetter`），与 `sync-scope-boot.ts` 同一口径：
 * 本模块不 import DSH 运行时、不碰 IO、不持有状态。
 */
import { engineMsg } from '../core/engine-locale.ts'
import { readService, type ServiceGetter } from '../core/host-service.ts'
import { profileNameFromArgv, profileNameFromProfileContext, resolveProfileNameFromEnv, validateProfileName } from '../core/plugin-cli.ts'
import { syncScopeFor, type SyncScope } from './sync-scope.ts'

/**
 * 档案名的来源。
 *
 * `'default'` 与其它三者**语义完全不同** —— 前三级是「有人告诉我们是哪个档案」，
 * `'default'` 是「谁都没说，我们兜底成 web」。只有后者会让不同档案静默落到同一个
 * `.../dsh-config-manager/sync` 作用域（用户以为分了档，其实没分）。
 */
export type ProfileNameSource = 'config' | 'profileContext' | 'env' | 'default'

/** 档案名解析结果：名字 + 它从哪来。 */
export interface ProfileResolution {
  name: string
  source: ProfileNameSource
}

/**
 * 解析档案名**并带上来源**。优先级：
 *   ① `config.profile`（显式配置，运维覆盖入口）
 *   ② 宿主 `profileContext` 服务（DSH ≥ 0.1.7 在 boot 时 provide）—— Desktop 外壳不传 `--profile`，
 *      只有它知道真正启动的是哪个档案（issue #52）
 *   ③ `--profile` 启动参数 / `DSH_PROFILE` / `DSH_PROFILE_DIR`
 *   ④ 兜底 `'web'`（`source: 'default'`，调用方要留痕）
 * 全程不抛错：任一来源非法即继续回落（启动期绝不允许因 profile 名崩掉 apply）。
 */
export function resolveProfileNameWithSource(
  config: { profile?: string } | undefined,
  ctx: ServiceGetter,
  argv: readonly string[] = process.argv.slice(2),
  env: Readonly<Record<string, string | undefined>> = process.env,
): ProfileResolution {
  const configured = config?.profile
  if (configured !== undefined && configured !== '') {
    return { name: validateProfileName(configured), source: 'config' }
  }
  const booted = profileNameFromProfileContext(readService<unknown>(ctx, 'profileContext'))
  if (booted !== null) return { name: booted, source: 'profileContext' }
  const fromArgv = profileNameFromArgv(argv)
  if (fromArgv !== null) return { name: fromArgv, source: 'env' }
  const fromEnv = resolveProfileNameFromEnv(env)
  if (fromEnv !== null) return { name: fromEnv, source: 'env' }
  return { name: 'web', source: 'default' }
}

/**
 * 带来源的同步作用域。
 *
 * 来源用**附加属性**表达而不是改 `SyncScope` 接口：那个形状定义在只读文件，加字段会连带
 * 改动同步引擎与全部调用方，而这里只服务「status 透出来源」一件事（路由侧按可选字段读）。
 */
export interface SyncScopeWithSource extends SyncScope {
  readonly profileSource: ProfileNameSource
}

/** 按解析结果装配同步作用域，并把来源一起带上。 */
export function syncScopeWithSourceFor(dataDir: string, resolution: ProfileResolution): SyncScopeWithSource {
  return Object.assign({}, syncScopeFor(dataDir, resolution.name), { profileSource: resolution.source })
}

/**
 * 兜底留痕文案：只有 `source === 'default'` 才有话要说，其余返回 `null`。
 *
 * 为什么只对兜底告警：前三级都是「有人告诉我们档案名」，落到 `'default'` 说明**谁都没说** ——
 * 桌面外壳不传 `--profile`、旧外壳没有 `profileContext` 时，不同档案会静默共用同一个
 * `.../dsh-config-manager/sync` 作用域。**不抛错、不阻断启动**：档案名解析永远不该让插件起不来。
 */
export function profileFallbackWarning(resolution: ProfileResolution, syncDir: string): string | null {
  if (resolution.source !== 'default') return null
  return engineMsg('sync.scope.profileFallback', {
    profile: resolution.name,
    source: resolution.source,
    syncDir,
  })
}
