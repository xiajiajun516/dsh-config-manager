/**
 * R4-3：6 个崩溃切点真强杀验证子进程入口（由 `tests/sync-v2-crash-cuts.test.ts` 通过 `child_process.spawn` 拉起）。
 *
 * 在每个精确切点向 stdout 打印 `CUT_ARMED\n` 并挂起，由父进程调用 `child.kill('SIGKILL')`
 * （Windows 下即操作系统级 `TerminateProcess`，不执行任何 `finally` / `beforeExit`），
 * 随后父进程启动全新进程执行 `recover` 验证重启自愈与四本账一致性。
 *
 * 切点枚举（argv[2]）：
 * - `cut1-after-object`: 远端对象字节已落盘后强杀（清单/基线均未写）
 * - `cut2-before-manifest`: 即将写远端 `manifest.json` 前强杀
 * - `cut3-after-manifest-before-baseline`: 远端 `manifest.json` 已落盘、本机 `baseline` 写前强杀
 * - `cut4-after-baseline-before-complete`: 本机 `baseline` 已落盘、`queue.complete` 前强杀
 * - `cut5-before-ledger-done`: 撤销账本 blob + `.jsonl` 已写盘、`.done` 写前强杀
 * - `cut6-journal-half-line`: 队列 `claim` 后向 `tasks.journal.jsonl` 追加半行残缺 JSON 后强杀
 * - `recover`: 重启恢复进程，跑完整一轮 `makeSyncV2Runtime(...).runOnce()` 并输出 JSON 状态报告
 */
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { createAdapters } from '../../src/adapters/index.ts';
import { makeContext } from '../../src/adapters/test-helpers.ts';
import { SyncTransportError } from '../../src/sync/transport.ts';
import type {
  ContentHash,
  ProviderCapability,
  RemoteObjectRef,
  SyncProvider,
} from '../../src/sync/v2/contracts.ts';
import { hashBytes } from '../../src/sync/v2/core/handlers/conflict.ts';
import { baselineOriginFor, createBaselineStore } from '../../src/sync/v2/engine/baseline-store.ts';
import type { DetailedLister } from '../../src/sync/v2/engine/executor.ts';
import { makeSyncV2Runtime } from '../../src/sync/v2/engine/runtime.ts';
import { listOk } from '../../src/sync/v2/providers/listing.ts';
import { SYNC_V2_MANIFEST_KEY } from '../../src/sync/v2/providers/observe.ts';
import { createSyncV2Ledger } from '../../src/sync/v2/state/ledger.ts';
import { PersistentTaskQueue, TASK_JOURNAL_FILE } from '../../src/sync/v2/state/task-queue.ts';

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** 在精确切点通知父进程并挂起等待内核级 SIGKILL（绝不返回、绝不走 finally）。 */
async function armKill(): Promise<never> {
  process.stdout.write('CUT_ARMED\n');
  await new Promise<never>(() => {
    setInterval(() => {}, 60_000);
  });
  throw new Error('unreachable');
}

interface DiskProviderHooks {
  onAfterObjectWrite?: (key: string) => Promise<void>;
  onBeforeManifestWrite?: (key: string) => Promise<void>;
  onAfterManifestWrite?: (key: string) => Promise<void>;
}

/** 真实磁盘远端 provider（把对象与 manifest.json 真实写入 remoteDir，跨进程持久化）。 */
function makeDiskProvider(remoteDir: string, hooks: DiskProviderHooks = {}): SyncProvider & DetailedLister {
  const capabilities = new Set<ProviderCapability>(['list', 'read', 'write', 'delete', 'conditional-write']);
  const filePath = (key: string): string => join(remoteDir, ...key.split('/'));

  const walk = async (dir: string, prefix: string, out: RemoteObjectRef[]): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(full, rel, out);
      } else if (entry.isFile()) {
        const data = new Uint8Array(await readFile(full));
        const h = hashBytes(data);
        out.push({ key: rel, size: data.byteLength, version: h, hash: h });
      }
    }
  };

  const provider: SyncProvider & DetailedLister = {
    id: 'disk:crash-test',
    kind: 'webdav',
    capabilities,
    async connect() {
      await mkdir(remoteDir, { recursive: true });
    },
    async test() {
      return { ok: true, message: 'ok', capabilities };
    },
    async listDetailed(prefix: string) {
      const all: RemoteObjectRef[] = [];
      await walk(remoteDir, '', all);
      return listOk(prefix === '' ? all : all.filter((o) => o.key.startsWith(prefix)));
    },
    async list(prefix: string) {
      const outcome = await provider.listDetailed(prefix);
      return outcome.kind === 'ok' ? outcome.objects : [];
    },
    async read(ref: RemoteObjectRef) {
      try {
        return new Uint8Array(await readFile(filePath(ref.key)));
      } catch {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
      }
    },
    async write(key: string, body: Uint8Array, opts) {
      const isManifest = key === SYNC_V2_MANIFEST_KEY || key.endsWith(`/${SYNC_V2_MANIFEST_KEY}`);
      if (isManifest && hooks.onBeforeManifestWrite !== undefined) {
        await hooks.onBeforeManifestWrite(key);
      }
      const target = filePath(key);
      let existingVersion: string | undefined;
      try {
        const prev = new Uint8Array(await readFile(target));
        existingVersion = hashBytes(prev);
      } catch {
        existingVersion = undefined;
      }
      if (opts?.ifNoneMatch === '*' && existingVersion !== undefined) {
        throw new SyncTransportError('already exists', { kind: 'conflict', retryable: false });
      }
      if (opts?.ifMatch !== undefined && existingVersion !== opts.ifMatch) {
        throw new SyncTransportError('etag mismatch', { kind: 'conflict', retryable: false });
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, body);
      const h = hashBytes(body);
      if (!isManifest && hooks.onAfterObjectWrite !== undefined) {
        await hooks.onAfterObjectWrite(key);
      }
      if (isManifest && hooks.onAfterManifestWrite !== undefined) {
        await hooks.onAfterManifestWrite(key);
      }
      return { key, size: body.byteLength, version: h, hash: h };
    },
    async remove(key: string) {
      await rm(filePath(key), { force: true });
    },
    async getVersion(key: string) {
      try {
        const data = new Uint8Array(await readFile(filePath(key)));
        return hashBytes(data);
      } catch {
        return undefined;
      }
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      try {
        const data = new Uint8Array(await readFile(filePath(ref.key)));
        return hashBytes(data) === expected ? 'ok' : 'mismatch';
      } catch {
        return 'missing';
      }
    },
  };
  return provider;
}

async function makeRuntimeFor(
  syncDir: string,
  homeDir: string,
  remoteDir: string,
  hooks: DiskProviderHooks = {},
) {
  const host = makeContext('win32', homeDir);
  await host.fs.writeFile('skills/alpha/SKILL.md', bytesOf('# crash-cut skill payload\n'));
  const skillsAdapter = createAdapters({ namespaces: ['general'] }).find((a) => a.id === 'skills')!;
  const provider = makeDiskProvider(remoteDir, hooks);

  return await makeSyncV2Runtime({
    syncDir,
    adapters: [skillsAdapter],
    host,
    credentials: { async resolve() { return undefined; } },
    readConfig: async () => ({ schemaVersion: 2 as const, transport: 'webdav', webdav: { url: 'https://dav.example.com/sync/' } }),
    providerFactory: () => provider,
  });
}

async function main(): Promise<void> {
  const [, , mode, syncDir, homeDir, remoteDir] = process.argv;
  if (mode === undefined || syncDir === undefined || homeDir === undefined || remoteDir === undefined) {
    process.stderr.write('usage: sync-v2-crash-worker.ts <mode> <syncDir> <homeDir> <remoteDir>\n');
    process.exit(2);
  }

  if (mode === 'cut1-after-object') {
    const rt = await makeRuntimeFor(syncDir, homeDir, remoteDir, {
      onAfterObjectWrite: async () => {
        await armKill();
      },
    });
    await rt.enqueue({ sections: ['skills'], direction: 'push' });
    await rt.runOnce();
    return;
  }

  if (mode === 'cut2-before-manifest') {
    const rt = await makeRuntimeFor(syncDir, homeDir, remoteDir, {
      onBeforeManifestWrite: async () => {
        await armKill();
      },
    });
    await rt.enqueue({ sections: ['skills'], direction: 'push' });
    await rt.runOnce();
    return;
  }

  if (mode === 'cut3-after-manifest-before-baseline') {
    const rt = await makeRuntimeFor(syncDir, homeDir, remoteDir, {
      onAfterManifestWrite: async () => {
        await armKill();
      },
    });
    await rt.enqueue({ sections: ['skills'], direction: 'push' });
    await rt.runOnce();
    return;
  }

  if (mode === 'cut4-after-baseline-before-complete') {
    const rt = await makeRuntimeFor(syncDir, homeDir, remoteDir);
    // 在 queue.complete 真正落盘前触发强杀（此时 remote manifest 与 local baseline 均已落盘）
    const origComplete = rt.queue.complete.bind(rt.queue);
    rt.queue.complete = async (id: string) => {
      const baseline = await createBaselineStore({
        syncDir,
        origin: baselineOriginFor({
          channel: 'webdav',
          baseUrl: 'https://dav.example.com/sync/dsh-config-manager/objects',
        }),
      }).read('default');
      if (baseline !== null) {
        await armKill();
      }
      return await origComplete(id);
    };
    await rt.enqueue({ sections: ['skills'], direction: 'push' });
    await rt.runOnce();
    return;
  }

  if (mode === 'cut5-before-ledger-done') {
    const ledger = createSyncV2Ledger({ syncDir });
    const h = await ledger.putBlob(bytesOf('before-crash-content'));
    await ledger.appendRecord('tx-crash-cut5', {
      seq: 1,
      txId: 'tx-crash-cut5',
      at: new Date().toISOString(),
      path: 'skills/alpha/SKILL.md',
      beforeHash: h,
      source: 'remote',
    });
    // .done 写入前强杀
    await armKill();
    return;
  }

  if (mode === 'cut6-journal-half-line') {
    const queueDir = join(syncDir, 'v2');
    const queue = new PersistentTaskQueue({ dir: queueDir });
    await queue.enqueue({
      kind: 'sync',
      groupId: 'default',
      providerId: 'disk:crash-test',
      priority: 1,
      idempotencyKey: 'cut6:skills',
      payload: { sectionId: 'skills', direction: 'push' },
    });
    await queue.claim();
    await appendFile(join(queueDir, TASK_JOURNAL_FILE), '{"seq":99,"op":"complete","task":{"id":"half', 'utf8');
    await armKill();
    return;
  }

  if (mode === 'recover') {
    const rt = await makeRuntimeFor(syncDir, homeDir, remoteDir);
    const report = await rt.runOnce();
    const baseline = await rt.baseline();
    const tasks = await rt.queue.list();
    process.stdout.write(
      `${JSON.stringify({
        report,
        baselineObjects: baseline === null ? [] : Object.keys(baseline.objects),
        tasks: tasks.map((t) => ({ id: t.id, state: t.state })),
      })}\n`,
    );
    return;
  }

  process.stderr.write(`unknown mode: ${mode}\n`);
  process.exit(2);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
