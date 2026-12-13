/**
 * 错误 → 文本的一口径（原先 65 处 `error instanceof Error ? error.message : String(error)` 的内联三元）。
 *
 * 为什么在 utils 而不是 routes：这是最底层的纯函数，`routes`（HTTP 出口）与 `adapters`
 * （宿主门面）都需要它。放在 `routes/kit.ts` 会让下层（adapters）反过来依赖上层（routes），
 * 既破坏「adapters 可独立测试」的边界，也给循环依赖留了口子。
 *
 * 实现逐字未改；`routes/kit.ts` 仍 `export { errorMessage }`（re-export），
 * 既有调用方（`src/index.ts`、`routes/path-browse.ts`、`routes/route-support.ts`）零改动。
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
