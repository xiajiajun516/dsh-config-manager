/**
 * 导出 / 导入互斥锁（计划 §3g / §3i / §3k.2）—— **进程内**单互斥，取一种行为：**拒绝，不排队**。
 *
 * 为什么必须互斥：两条链路都会改/读同一批文件的字节（导出读盘打包、导入写盘与快照）。真机上
 * 「导入执行中顺手点导出」的后果不是慢一点，而是导出一个**半写状态**的包 —— 包是完整的 ZIP、
 * manifest 也自洽，但其中若干文件是导入写了一部分的样子；这种包事后无从分辨（manifest 只说
 * 含哪些分区），用户会拿它当「备份」。
 *
 * 为什么拒绝而不是排队：
 *  1) 导入可能跑几分钟（插件安装 + 会话写入），排队会让导出请求挂在那里，HTTP 层（含代理）先超时，
 *     用户看到的是超时而不是「正在导入」；
 *  2) 排队会掩盖真实原因：用户点两次导出得到两个包时，无法判断哪个是「刚导完导入之后」的。
 * 因此冲突一律 `busy`，由宿主翻译成 409 语义（HTTP 形状归路由层；本模块只做判定，可单测）。
 *
 * 严格性：**任何**第二次取得都拒绝，包括同 kind（两个并发导出也拒绝）。理由：导出本身没有
 * 幂等键，两个并发导出会争同一个 `exports/<name>` 与临时明文 ZIP 路径，得到的失败比「busy」更难懂；
 * 导入侧则更显然（两次快照 + 两次写盘交错，回滚顺序无法证明）。
 *
 * 进程内与跨进程互斥分工（P0-D INV-CONCURRENCY-003）：
 *  - 本模块是进程内单互斥（L1），用于同一进程内导出 / 导入 / 恢复 / 只读预览之间不互相踩踏；
 *  - 跨进程 / 跨入口全局互斥（L2）由 `utils/env-lock.ts` 承担：`POST /export` 经
 *    `routes/export-gate.ts` 按 **L2 → L1** 取锁、**L1 → L2** 释放（与 `POST /import/execute`
 *    同序防死锁，SAFE MODE 下放行）；`POST /export-preview` 仍保持只读不取 L2。
 */
import type { MsgFunc } from './msg-types.ts';

/**
 * 操作种类（判定与文案都按它区分：谁被谁挡住）。
 *
 * `'restore'`（P1-7）：恢复同样读/写同一批文件的字节（写盘 + 读 snapshot blobs），而且它**比导出
 * 更坏** —— 恢复进行中导出的包是「半恢复盘面」，ZIP 完整、manifest 自洽，用户会当备份用。
 * 因此恢复与导出/导入共用同一把单互斥：任一方持锁，另一方都 busy。
 */
export type ExportImportKind = 'export' | 'import' | 'restore';

/**
 * 冲突的**机器码**（宿主把它放进 409 响应的 `code`，客户端按码换文案，不解析中文串）。
 *
 * 放在 core 而不是各路由文件里：导出侧（`src/index.ts`）与导入侧（`src/routes/import.ts`）
 * 必须回同一个码 —— 两处各写一份字符串字面量，改一处就会漂。
 */
export const EXPORT_IMPORT_BUSY_CODE = 'export-import-busy';

/** 冲突判据（唯一成功形状之外的返回值；`code` 固定为 `'busy'`） */
export interface ExportImportBusy {
  ok: false;
  code: 'busy';
  /** 当前持锁的那一项（用于「导入进行中，导出已拒绝」这类可读原因） */
  holder: ExportImportKind;
}

export type ExportImportResult<T> = { ok: true; value: T } | ExportImportBusy;

interface LockState {
  holder: ExportImportKind;
  /** 单调递增的取得序号（诊断用；也让「谁先谁后」在日志里可排序） */
  seq: number;
  at: number;
}

let state: LockState | null = null;
/** 只读预览共享锁（`/export-preview`）：多个预览之间、以及预览与只读配置盘面的真导出之间允许共存，仅与写盘操作（import/restore）互斥。 */
const readLocks = new Set<symbol>();
let seqCounter = 0;

/** 当前持锁方（无锁 → null）。只读，供路由层生成 409 文案与诊断。 */
export function exportImportLockHolder(): ExportImportKind | null {
  if (state !== null) return state.holder;
  return readLocks.size > 0 ? 'export' : null;
}

/**
 * 是否正忙（任一排他锁或只读预览锁持有都算忙）。
 *
 * `kind` 只为调用方表达意图，不改变判定 —— 旧实现对白名单枚举做判断，加 `'restore'` 之后
 * `isExportImportBusy('restore')` 会**错答「不忙」**（导出持锁时恢复照跑），那正是 P1-7 要堵的洞。
 * 现在判据只有一条：有没有人持锁。
 */
export function isExportImportBusy(_kind?: ExportImportKind): boolean {
  return state !== null || readLocks.size > 0;
}

/** 尝试取得排他锁（同步、无 IO）：成功返回 release，冲突返回 busy。 */
export function tryAcquireExportLock(kind: ExportImportKind): { ok: true; release: () => void } | ExportImportBusy {
  if (state !== null) return { ok: false, code: 'busy', holder: state.holder };
  // 写盘操作（import / restore）不得与正在读盘的只读预览并发；真导出只读源配置、只写 exports/，允许与预览共存。
  if (kind !== 'export' && readLocks.size > 0) return { ok: false, code: 'busy', holder: 'export' };
  seqCounter += 1;
  const mine: LockState = { holder: kind, seq: seqCounter, at: Date.now() };
  state = mine;
  let released = false;
  return {
    ok: true,
    release: () => {
      // 幂等：重复 release（如 finally + 显式调用）不得把别人的锁放掉
      if (released) return;
      released = true;
      if (state === mine) state = null;
    },
  };
}

/**
 * 尝试取得只读预览共享锁（`/export-preview` 用）：
 *  - 导入 / 恢复写盘期间一律拒绝（防止预览读到半写盘面）；
 *  - 多个只读预览之间、以及只读预览与真导出之间允许并发（两者均不改写源配置，避免导出页并发拉清单或与真导出自撞 409）。
 */
export function tryAcquireExportReadLock(): { ok: true; release: () => void } | ExportImportBusy {
  if (state !== null && state.holder !== 'export') {
    return { ok: false, code: 'busy', holder: state.holder };
  }
  const token = Symbol('export-read');
  readLocks.add(token);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      readLocks.delete(token);
    },
  };
}

/**
 * 持锁执行 `fn`（用户口径的 API）。
 *
 * 与 {@link tryAcquireExportLock} 的分工：`withExportLock` 适合「短、可包成一次 async 调用」的
 * 临界区；HTTP 处理函数体很长且有多处 `return`/`throw`，用 tryAcquire + 既有 `finally` 释放更不容易
 * 漏释放（少一层缩进，也让「锁只覆盖真正的工作段」在 diff 里一目了然）。
 */
export async function withExportLock<T>(kind: ExportImportKind, fn: () => Promise<T>): Promise<ExportImportResult<T>> {
  const acquired = tryAcquireExportLock(kind);
  if (!acquired.ok) return acquired;
  try {
    return { ok: true, value: await fn() };
  } finally {
    acquired.release();
  }
}

/**
 * 冲突文案（本地化；调用方决定 HTTP 状态码，本模块只管说人话）。
 *
 * `requested` = 被拒绝的那一项（只影响「持锁方未知」时的兜底措辞）：
 * 持锁方可知时按**持锁方**说话 —— 「导入正在进行，本次导出已拒绝」，用户才知道该等谁。
 */
export function exportImportBusyMessage(msg: MsgFunc, requested?: ExportImportKind): string {
  const holder = exportImportLockHolder();
  if (holder === 'import' && (requested === undefined || requested === 'export')) return msg('core.lock.busyImport');
  if (holder === 'export' && (requested === undefined || requested === 'import')) return msg('core.lock.busyExport');
  // holder === 'restore'：专用键（「恢复正在进行，本次导出已拒绝」）—— 通用兜底说的是
  // 「导出 / 导入正在进行」，会漏掉真正挡人的那个操作，用户不知道该等谁。
  if (holder === 'restore' && (requested === undefined || requested === 'export')) return msg('core.lock.busyRestore');
  if (holder !== null && requested !== undefined) {
    return msg('core.lock.busyPair', {
      holder: msg(`core.lock.kind.${holder}`),
      requested: msg(`core.lock.kind.${requested}`),
    });
  }
  return msg('core.lock.busyGeneric', requested === undefined ? {} : { kind: requested });
}

/**
 * 测试专用：清空锁状态。
 *
 * 生产代码**不得**调用 —— 放掉一把别人持着的锁会让互斥失效（正是本模块存在的理由）。
 * 只为「一个测试文件里多组用例」提供干净起点，与其它 `*ForTests` 钩子同风格。
 */
export function resetExportImportLockForTests(): void {
  state = null;
  readLocks.clear();
}
