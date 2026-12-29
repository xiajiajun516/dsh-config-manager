/**
 * 零依赖运行时类型守卫（host 与浏览器半**共用**的唯一实现）。
 *
 * 为什么必须是独立模块、且**零 import**：
 * `isRecord` 的消费者里有 `src/client/run-store.ts`（持久化载荷校验），而 client 半禁止任何
 * node 依赖（`.dependency-cruiser.cjs` 的 `client-no-node` 规则；bundle 自包含护栏还会
 * 检查产物）。任何 node: import 落进本文件都会把 node 依赖打进浏览器 bundle，插件整体加载失败。
 */
/** 普通对象判定（数组 / null / 原始值均不算）。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 将未知值收窄为普通对象；非对象或数组返回 null。 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

/** ENOENT 判定（「文件/目录不存在」的唯一口径；其余错误必须原样上抛）。 */
export function isENOENT(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

/** 取 errno 码（`EACCES` / `EPERM` / `EBUSY` / `EIO` …）：只在它确实是字符串时给出，否则 undefined。 */
export function errnoCodeOf(err: unknown): string | undefined {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/**
 * 错误 → 文本的一口径（原先 65 处 `error instanceof Error ? error.message : String(error)` 的内联三元）。
 *
 * 为什么在 utils 而不是 routes：这是最底层的纯函数，`routes`（HTTP 出口）与 `adapters`
 * （宿主门面）都需要它。放在 `routes/kit.ts` 会让下层（adapters）反过来依赖上层（routes），
 * 既破坏「adapters 可独立测试」的边界，也给循环依赖留了口子。实现逐字未改；
 * `routes/kit.ts` 仍 `export { errorMessage }`（re-export），既有调用方零改动。
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 字节数组逐字节相等判定（零依赖，host/client 共用）。 */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
