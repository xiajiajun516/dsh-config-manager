/**
 * 结构化本机失败（issue #220）。
 *
 * 本机扫描快照与写/删瞬间的真实状态不一致（文件被外部改动、被删、或扫描口径与写入端不一致）时，
 * 失败发生在**本机保护条件**上，不是远端条件写冲突，也不代表「两侧都改了」。把它继续伪装成
 * `provider local conditional write conflict`（kind conflict / HTTP 412 / provider-conflict）会让
 * 任务被归入 conflict（retryable:false）并诱导工作台/摘要显示误导性的 `both-modified-same-region`。
 *
 * 统一用既有 `local-changed-during-sync` 口径（与 `executor.ts` 的 `readLocalChecked` 一致）：
 *  - `kind: 'protocol'`、`retryable: false`、无 HTTP status；
 *  - 消息带真实错误码，便于任务日志/用户看到准确原因；
 *  - 不写任何冲突记录；下一轮重新扫描后才能收敛（同一轮的旧快照期望重放只会重复失败）。
 */
import type { ObjectPath } from '../contracts.ts';
import { SyncTransportError } from '../../transport.ts';

export function localChangedDuringSyncError(path: ObjectPath, detail: string): SyncTransportError {
  return new SyncTransportError(
    `local-changed-during-sync: local object changed during sync: ${path} (${detail})`,
    {
      kind: 'protocol',
      retryable: false,
      code: 'local-changed-during-sync',
    },
  );
}
