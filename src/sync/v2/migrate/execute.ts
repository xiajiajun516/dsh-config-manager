/**
 * 执行 / 校验 / 回滚。
 *
 * 三条硬要求在这一个文件里各自有落点：
 * 1. **执行前自动快照**：写任何目标字节之前，先把「每个目标的原始字节」写进
 *    `<syncDir>/v2/.migration-tx/<txId>.json`。快照是**文件**不是内存，进程崩了重开仍能回滚。
 * 2. **执行后逐项校验**：不认「写成功了」，只认「读回来逐字节相同 + 计划重跑变成 up-to-date」。
 * 3. **失败可回滚**：写一半失败立即按快照还原（原本不存在的目标删掉），并把每项结果留在报告里。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { dirname, join } from 'node:path';
import { readManifestV2 } from '../model/manifest.ts';
import {
  MigrationError,
} from './types.ts';
import type {
  MigrationCheck,
  MigrationPlan,
  MigrationRollbackResult,
  MigrationRunResult,
  MigrationVerifyReport,
} from './types.ts';
import { planMigration } from './plan.ts';
import type { PlanMigrationOptions } from './plan.ts';

const TX_SUBDIR = join('v2', '.migration-tx');
const TX_SCHEMA = 'dcm-sync-migration-tx';
const TX_VERSION = 1;

interface TxEntry {
  readonly path: string;
  /** 执行前的原始字节（base64）；null = 执行前不存在 */
  readonly previousBase64: string | null;
  readonly previousSha256: string | null;
  /** 本次期望写入的字节 hash（校验用） */
  readonly targetSha256: string;
}

interface TxRecord {
  readonly schema: typeof TX_SCHEMA;
  readonly schemaVersion: typeof TX_VERSION;
  readonly txId: string;
  readonly takenAt: string;
  readonly planStatus: string;
  readonly entries: readonly TxEntry[];
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

async function readOrNull(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    throw new MigrationError(
      'source-unreadable',
      `read failed: ${path}`,
      `${code ?? 'unknown'}: ${String(error)}`,
    );
  }
}

/** 目标路径的 stat（不存在 = null）；读不出 stat 也是错误，不猜。 */
async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await stat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    throw new MigrationError(
      'targets-unreadable',
      `target not statable: ${path}`,
      `${code ?? 'unknown'}: ${String(error)}`,
    );
  }
}

function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function decodeBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

/** 目标路径 → 当前字节的 sha256（不存在 = null）。dry-run 断言「字节不变」就靠它。 */
export async function fingerprintFiles(
  paths: readonly string[],
): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {};
  for (const path of paths) {
    const bytes = await readOrNull(path);
    result[path] = bytes === null ? null : sha256Hex(bytes);
  }
  return result;
}

async function writeTxRecord(syncDir: string, record: TxRecord): Promise<string> {
  const path = join(syncDir, TX_SUBDIR, `${record.txId}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return path;
}

async function loadTxRecord(syncDir: string, txId: string): Promise<TxRecord> {
  const path = join(syncDir, TX_SUBDIR, `${txId}.json`);
  const raw = await readOrNull(path);
  if (raw === null) {
    throw new MigrationError('rollback-failed', `transaction snapshot not found: ${path}`, 'tx-record-missing');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch (error) {
    throw new MigrationError('rollback-failed', `transaction snapshot is not valid JSON: ${path}`, String(error));
  }
  const record = parsed as Partial<TxRecord>;
  if (record.schema !== TX_SCHEMA || record.schemaVersion !== TX_VERSION || !Array.isArray(record.entries)) {
    throw new MigrationError('rollback-failed', `transaction snapshot shape invalid: ${path}`, 'tx-record-invalid');
  }
  return record as TxRecord;
}

/** 按快照把目标还原到执行前状态，并逐项校验。 */
async function restoreFromRecord(record: TxRecord): Promise<MigrationRollbackResult> {
  const checks: MigrationCheck[] = [];
  const restored: string[] = [];
  let ok = true;
  let error: string | null = null;
  for (const entry of record.entries) {
    try {
      if (entry.previousBase64 === null) {
        try {
          await unlink(entry.path);
        } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError;
        }
      } else {
        const bytes = decodeBase64(entry.previousBase64);
        await mkdir(dirname(entry.path), { recursive: true });
        await writeFile(entry.path, bytes);
      }
      const after = await readOrNull(entry.path);
      const expected = entry.previousBase64 === null ? null : decodeBase64(entry.previousBase64);
      const same = expected === null
        ? after === null
        : after !== null && bytesEqual(after, expected);
      checks.push({
        name: `rollback.${entry.path}`,
        ok: same,
        detail: same ? 'restored to pre-execution bytes or absence' : 'bytes after restore differ from pre-execution',
      });
      if (same) restored.push(entry.path);
      else ok = false;
    } catch (restoreError) {
      ok = false;
      error = restoreError instanceof Error ? restoreError.message : String(restoreError);
      checks.push({ name: `rollback.${entry.path}`, ok: false, detail: `restore failed: ${error}` });
    }
  }
  return { txId: record.txId, ok, restored, checks, error };
}

/**
 * 执行迁移计划。
 *
 * - `ready` → 先落事务快照，再逐目标写盘；任一步失败立即按快照回滚，返回 `rolled-back`。
 * - `up-to-date` / `nothing-to-migrate` → 零写入，返回 `applied`（幂等重跑不该再造一次写）。
 * - `blocked` → 抛 `plan-not-ready`，一个字节都不动（计划里有 blocker 时执行就是把问题写进盘）。
 */
export async function executeMigration(plan: MigrationPlan): Promise<MigrationRunResult> {
  if (plan.status === 'blocked') {
    throw new MigrationError(
      'plan-not-ready',
      'plan has blockers, refusing to execute',
      plan.blockers.map((blocker) => `${blocker.reason}: ${blocker.detail}`).join(' | '),
    );
  }
  const txId = randomUUID().replace(/-/g, '').slice(0, 16);
  const takenAt = new Date().toISOString();
  if (plan.status !== 'ready') {
    return {
      status: 'applied',
      txId,
      written: [],
      restored: [],
      checks: [{
        name: 'execute.noop',
        ok: true,
        detail: `plan.status=${plan.status}: zero writes (targets already match or nothing to migrate)`,
      }],
      error: null,
    };
  }

  // ① 执行前自动快照：原始字节先落文件，进程崩了也能回滚。
  const entries: TxEntry[] = [];
  for (const target of plan.targets) {
    // 目标被目录/设备占用时读不出前像就没法写回滚凭据 —— 在写任何字节之前就拒绝。
    const stat = await statOrNull(target.path);
    if (stat !== null && !stat.isFile()) {
      throw new MigrationError(
        'write-failed',
        `target path occupied by a non-regular file, refusing to execute (no rollback pre-image possible): ${target.path}`,
        'target-not-regular-file',
      );
    }
    const previous = await readOrNull(target.path);
    entries.push({
      path: target.path,
      previousBase64: previous === null ? null : encodeBase64(previous),
      previousSha256: previous === null ? null : sha256Hex(previous),
      targetSha256: sha256Hex(target.bytes),
    });
  }
  const record: TxRecord = {
    schema: TX_SCHEMA,
    schemaVersion: TX_VERSION,
    txId,
    takenAt,
    planStatus: plan.status,
    entries,
  };
  let recordPath: string;
  try {
    recordPath = await writeTxRecord(plan.syncDir, record);
  } catch (error) {
    throw new MigrationError(
      'write-failed',
      'pre-execution snapshot unwritable, refusing to continue (no snapshot means no rollback)',
      error instanceof Error ? error.message : String(error),
    );
  }

  // ② 逐目标写盘。
  const written: string[] = [];
  const checks: MigrationCheck[] = [];
  for (const target of plan.targets) {
    try {
      await mkdir(dirname(target.path), { recursive: true });
      await writeFile(target.path, target.bytes);
      written.push(target.path);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const rollback = await restoreFromRecord(record);
      return {
        status: 'rolled-back',
        txId,
        written,
        restored: rollback.restored,
        checks: [
          ...checks,
          { name: `execute.${target.path}`, ok: false, detail: `write failed: ${message}` },
          ...rollback.checks,
        ],
        error: `write ${target.path} failed: ${message}`,
      };
    }
  }

  // ③ 执行后逐项校验：读回来逐字节比，不认「写成功」的返回值。
  for (const target of plan.targets) {
    const after = await readOrNull(target.path);
    const same = after !== null && bytesEqual(after, target.bytes);
    checks.push({
      name: `execute.${target.path}`,
      ok: same,
      detail: same
        ? `written and read back identical (sha256=${sha256Hex(target.bytes)})`
        : 'read-back bytes differ from expected',
    });
    if (!same) {
      const rollback = await restoreFromRecord(record);
      return {
        status: 'rolled-back',
        txId,
        written,
        restored: rollback.restored,
        checks: [...checks, ...rollback.checks],
        error: `verification of ${target.path} failed: read-back bytes differ from expected`,
      };
    }
  }
  checks.push({
    name: 'execute.tx-record',
    ok: true,
    detail: `pre-execution snapshot kept at ${recordPath} (rollback credential, never auto-deleted)`,
  });
  return { status: 'applied', txId, written, restored: [], checks, error: null };
}

/**
 * 回滚一次已执行的迁移。
 *
 * 快照文件是唯一凭据：找不到就失败（`rollback-failed`），绝不「大概是空的就当没写过」。
 */
export async function rollbackMigration(syncDir: string, txId: string): Promise<MigrationRollbackResult> {
  const record = await loadTxRecord(syncDir, txId);
  const result = await restoreFromRecord(record);
  return result;
}

/**
 * 执行后的整体校验：计划重跑必须变成 `up-to-date`，清单必须能过 v2 校验器。
 *
 * 「重跑后 up-to-date」比任何字段比对都强：它证明盘上字节与计划期望逐字节相同、且幂等。
 */
export async function verifyMigration(options: PlanMigrationOptions): Promise<MigrationVerifyReport> {
  const checks: MigrationCheck[] = [];
  const plan = await planMigration(options);
  checks.push({
    name: 'verify.plan-status',
    ok: plan.status === 'up-to-date' || plan.status === 'nothing-to-migrate',
    detail: `replanned status=${plan.status} (expected up-to-date)`,
  });
  for (const target of plan.targets) {
    checks.push({
      name: `verify.target.${target.path}`,
      ok: target.existedBefore && target.identicalBefore,
      detail: target.existedBefore
        ? (target.identicalBefore ? 'on-disk bytes match the plan' : 'on-disk bytes differ from the plan')
        : 'target absent',
    });
  }
  if (plan.manifestPath !== null) {
    const raw = await readOrNull(plan.manifestPath);
    const read = raw === null ? null : readManifestV2(raw);
    checks.push({
      name: 'verify.manifest',
      ok: read !== null && read.kind === 'ok',
      detail: read === null
        ? 'manifest file absent'
        : read.kind === 'ok'
          ? `manifest readable: generation=${read.manifest.generation}, objects=${Object.keys(read.manifest.objects).length}`
          : read.kind === 'missing'
            ? 'manifest read result: missing'
            : `manifest corrupt: ${read.reason} (${read.detail})`,
    });
  } else {
    checks.push({
      name: 'verify.manifest',
      ok: plan.rescanRequired.length > 0,
      detail: 'this plan produces no manifest; recorded via rescanRequired (not a silent gap)',
    });
  }
  return { ok: checks.every((check) => check.ok), checks };
}
