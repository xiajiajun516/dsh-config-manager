/**
 * 可选 I/O 超时与协同取消原语（P2-7 / F4-11 · F4-12）。
 *
 * 缺省语义：调用方不传 `timeoutMs`（或 `<= 0`）且不传 `signal` 时，
 * `withIoTimeout` 零分配直接透传原 Promise，保证既有路径零开销、行为逐字不变。
 */

export class IoTimeoutError extends Error {
  readonly code = 'IO_TIMEOUT' as const;
  readonly timeoutMs: number;
  readonly label: string;

  constructor(label: string, timeoutMs: number) {
    super(`I/O operation timed out after ${timeoutMs}ms: ${label}`);
    this.name = 'IoTimeoutError';
    this.timeoutMs = timeoutMs;
    this.label = label;
  }
}

export class IoAbortedError extends Error {
  readonly code = 'IO_ABORTED' as const;
  readonly label?: string;
  readonly partial?: unknown;

  constructor(label?: string, partial?: unknown) {
    super(label !== undefined ? `I/O operation aborted: ${label}` : 'I/O operation aborted');
    this.name = 'IoAbortedError';
    if (label !== undefined) this.label = label;
    if (partial !== undefined) this.partial = partial;
  }
}

export function isIoControlError(err: unknown): err is IoTimeoutError | IoAbortedError {
  return err instanceof IoTimeoutError || err instanceof IoAbortedError;
}

export function assertNotAborted(signal?: AbortSignal, label?: string, partial?: unknown): void {
  if (signal?.aborted === true) {
    throw new IoAbortedError(label, partial);
  }
}

/**
 * 为异步操作施加可选超时与 `AbortSignal` 取消。
 * 未传有效 `timeoutMs` 且无 `signal` 时零开销直接返回原 Promise。
 */
export async function withIoTimeout<T>(
  op: Promise<T>,
  timeoutMs: number | undefined,
  label: string,
  signal?: AbortSignal,
): Promise<T> {
  const hasTimeout = timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0;
  if (!hasTimeout && signal === undefined) return op;
  assertNotAborted(signal, label);

  // Race 提前退出时吞掉迟到拒绝，避免产生 unhandledRejection。
  op.catch(() => undefined);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const guards: Promise<never>[] = [];
    if (hasTimeout) {
      guards.push(new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new IoTimeoutError(label, timeoutMs)), timeoutMs);
        timer.unref?.();
      }));
    }
    if (signal !== undefined) {
      guards.push(new Promise<never>((_, reject) => {
        onAbort = () => reject(new IoAbortedError(label));
        signal.addEventListener('abort', onAbort, { once: true });
      }));
    }
    return await Promise.race([op, ...guards]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort !== undefined && signal !== undefined) signal.removeEventListener('abort', onAbort);
  }
}
