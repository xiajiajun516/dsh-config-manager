/**
 * 宿主 web 端口就绪装配：DSH 0.3 起 `WebServer.port` 在 listen 之前是 `undefined`，
 * `apply()` 阶段拿不到值。端口相关的赋值与心跳延后到 `appReady.onReady()`；
 * 路由注册与请求信任安装不依赖端口，由调用方无条件执行（不能被端口未就绪一起挡掉）。
 *
 * F-2：`host.webPort` 是 routeEnv `sessionExportPort` 的活 getter 来源；赋值对已构造好的
 * 路由表同样生效、无需重建，且端口变化只有重启才会发生。
 */
import { readService } from '../core/host-service.ts'

export interface WebPortBox {
  value: number | null
}

export interface WebServerPortLike {
  readonly port: number | undefined
}

export interface WebPortHostLike {
  webPort?: number
}

export interface WebPortLog {
  warn(message: string): void
}

export interface WebPortEffectContext {
  effect(callback: () => () => void, label: string): unknown
  get(name: string): unknown
}

export interface AppReadyLike {
  onReady(listener: () => void): () => void
}

export interface InstallWebPortOptions {
  webServer: WebServerPortLike
  webPort: WebPortBox
  host: WebPortHostLike
  ctx: WebPortEffectContext
  onReady: () => void
  log?: WebPortLog
}

/**
 * 端口就绪后写入 `webPort.value` / `host.webPort` 并触发 `onReady`（重新自报带端口的心跳）。
 * 端口已就绪时立即执行；否则挂到 `appReady.onReady`（可随插件卸载取消）。
 */
export function installWebPortWhenReady(opts: InstallWebPortOptions): void {
  const { webServer, webPort, host, ctx, onReady, log } = opts
  const bind = (): void => {
    const port = webServer.port
    if (port === undefined) return
    webPort.value = port
    host.webPort = port
    onReady()
  }
  if (webServer.port !== undefined) {
    bind()
    return
  }
  const appReady = readService<AppReadyLike>(ctx, 'appReady')
  if (typeof appReady?.onReady !== 'function') {
    if (log !== undefined) log.warn('webServer 端口尚未就绪且 appReady 不可用：跳过端口自报（路由与请求信任已装配）')
    return
  }
  ctx.effect(() => appReady.onReady(bind), 'config-manager: web port ready')
}
