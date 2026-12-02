/**
 * 路由组的显式依赖契约（替代改造前的 makeRoutes 闭包捕获）。
 *
 * 唯一构造点：src/index.ts 的 makeRouteEnv()。类型由该构造推断（RouteEnvInferred），
 * 避免手抄一份类型后与实现漂移 —— 新增依赖时编译器会在组文件与构造点同时报错。
 */
import type { RouteEnvInferred } from '../index.ts'
import type { SyncV2EnginePort } from './sync-v2.ts'

/**
 * 路由组共享依赖（见 makeRouteEnv 的构造注释）。
 *
 * `syncV2Engine` 是**可选**成员：只有 `resolveSyncV2Engine` 的形状检查通过才算接线，
 * 缺省/形状不符一律当未接线（端点回 `engine-not-implemented`），与其他可选服务同口径。
 */
export type RoutesEnv = RouteEnvInferred & { syncV2Engine?: SyncV2EnginePort }
