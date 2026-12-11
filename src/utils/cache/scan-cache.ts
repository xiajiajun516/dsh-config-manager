/**
 * 「便宜地重复读取一份昂贵结果」的缓存原语（stale-while-revalidate + 单飞 + 冷却）。
 *
 * 为什么需要它：本插件的两条只读体检（`GET /disk-usage`、`/coverage-audit`）都是
 * **几千到几万次 `lstat` / `readdir`** 的整树遍历。本机实测（19,295 个文件，见
 * `.tmp/bench-env-scan.mts` 的取证方式）：
 *
 *  - 串行遍历：磁盘占用 **3.0–5.3 s**、覆盖面体检 **3.7–4.5 s**；
 *  - 并发遍历（8/32/128 路）：只快 **2.4–4.0 倍** —— 天花板是 libuv 线程池（默认 4 条），
 *    再多的并发只是在队列里排队。
 *
 * 结论：想让界面「秒开」，靠并发堆不出来，必须**不重复扫**。于是把「扫描结果」本身缓存起来：
 *
 *  - 新鲜（`age < ttlMs`）→ 直接给值，一个 I/O 都不做；
 *  - 过期但**有旧值** → **立即给旧值**，同时后台续一轮（用户永远不等第二轮扫描）；
 *  - 没有任何值 → 等一次真实扫描（同一时刻只跑一份，见下）。
 *
 * 语义边界（调用方必须知道）：
 * - **单飞**：`read()` / `force()` / `warm()` 触发的扫描共享同一个 promise；并发进来的请求
 *   不会各扫一遍（宿主的「重新体检」按钮与页面挂载经常同时打过来）；
 * - **后台失败不污染旧值**：续扫失败只记 `lastError` 并保持旧值可用 —— 一份 30 s 前的磁盘
 *   报告比一张错误横幅有用；`force()` 是例外（用户明确要求重算，失败就得如实报错）；
 * - **冷却**：续扫失败或刚扫过之后，`refreshCooldownMs` 内不再排新的后台扫描，避免反复挂载
 *   把磁盘打满；
 * - 值按引用返回，调用方**不得原地修改**（报告是只读数据；改了会污染后续命中）。
 */

/** 读缓存的三种结果（`refreshing` 只用于让调用方决定要不要显示「正在更新」） */
export interface SwrRead<T> {
  value: T
  /** 值来自缓存（本轮没有等真实扫描） */
  fromCache: boolean
  /** 后台正在续扫（`value` 是旧值） */
  refreshing: boolean
}

export interface SwrCacheOptions<T> {
  /** 新鲜期：`age < ttlMs` 直接命中，不排后台扫描 */
  ttlMs: number
  /** 两次后台续扫之间的最小间隔（缺省 = ttlMs） */
  refreshCooldownMs?: number
  /** 时间源（测试注入；缺省 Date.now） */
  now?: () => number
  /** 真实扫描（可能很贵；调用方自己保证有界）。`force` = 本次是用户明确要求重算，可跳过下游缓存 */
  run: (force: boolean) => Promise<T>
  /** 后台续扫失败的通知（缺省静默：旧值仍然可用） */
  onBackgroundError?: (error: unknown) => void
}

export interface SwrCache<T> {
  /** 新鲜/过期读取；没有值时才等待真实扫描。后台续扫不阻塞返回。 */
  read(): Promise<SwrRead<T>>
  /** 当前值（没有则为 null）；不触发扫描。 */
  peek(): T | null
  /** 强制重算并等待结果（用户点「重新体检」走这条）；失败向上抛。 */
  force(): Promise<T>
  /** 用已知的新结果覆盖缓存（写操作完成后的顺带刷新）。 */
  seed(value: T): void
  /** 只排一轮后台扫描，不等待（启动预热走这条）。 */
  warm(): void
  /** 清空（写入磁盘后立刻作废旧数字）。 */
  clear(): void
}

interface CacheState<T> {
  value: T | null
  /** 值产生的时间（`now()`） */
  at: number
  /** 在飞的扫描 */
  pending: Promise<T> | null
  /** 上一次扫描结束的时间（冷却判定） */
  lastAttemptAt: number | null
}

export function createSwrCache<T>(options: SwrCacheOptions<T>): SwrCache<T> {
  const now = options.now ?? Date.now
  const ttlMs = Math.max(0, options.ttlMs)
  const cooldownMs = Math.max(0, options.refreshCooldownMs ?? ttlMs)
  const state: CacheState<T> = { value: null, at: 0, pending: null, lastAttemptAt: null }

  /** 单飞：已有在飞扫描就复用它，绝不重复扫 */
  const start = (force: boolean): Promise<T> => {
    if (state.pending !== null) return state.pending
    state.lastAttemptAt = now()
    const run = options.run(force)
    state.pending = run
    const settle = (): void => {
      state.pending = null
    }
    // 成功落值 + 记时间；失败保留旧值（不把 value/at 清掉）
    void run.then(
      (value) => {
        state.value = value
        state.at = now()
        settle()
      },
      () => { settle() },
    )
    return run
  }

  /** 后台续扫：受冷却限制，失败只通知不上抛 */
  const refreshInBackground = (): void => {
    if (state.pending !== null) return
    const at = state.lastAttemptAt
    if (at !== null && now() - at < cooldownMs) return
    const run = start(false)
    void run.catch((error: unknown) => {
      if (options.onBackgroundError !== undefined) options.onBackgroundError(error)
    })
  }

  return {
    async read() {
      const fresh = state.value !== null && now() - state.at < ttlMs
      if (state.value !== null && fresh) {
        // 新鲜：也可能有在飞扫描（刚被别处触发）—— 但仍然不等它
        return { value: state.value, fromCache: true, refreshing: state.pending !== null }
      }
      if (state.value !== null) {
        // 过期但有旧值：立即返回，后台续一轮
        refreshInBackground()
        return { value: state.value, fromCache: true, refreshing: true }
      }
      const value = await start(false)
      return { value, fromCache: false, refreshing: false }
    },

    peek() {
      return state.value
    },

    async force() {
      // 绕过 ttl：即便刚扫过也重算（用户点「重新体检」的语义就是「别给我缓存」）
      const value = await start(true)
      // start() 成功时已落值；这里再显式记一次时间，确保 `at` 是这次结果的时间
      state.value = value
      state.at = now()
      return value
    },

    seed(value) {
      state.value = value
      state.at = now()
    },

    warm() {
      refreshInBackground()
    },

    clear() {
      state.value = null
      state.at = 0
    },
  }
}
