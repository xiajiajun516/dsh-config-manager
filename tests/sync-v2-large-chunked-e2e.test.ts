/**
 * R4-8：`>16 MiB` 真端到端测试（双设备完整链路，含明文与加密校验）。
 *
 * 完整覆盖真实默认 16 MiB 分块阈值（不缩小 `chunkSizeBytes`）：
 * 1. 设备 A 写入 `17 MiB + 137 B` 大对象 + 伴随文本对象 → `push` 触发真实 `chunked-provider` 分块（≥2 块 + 指针 JSON）；
 * 2. 设备 B `diff`（`classifyRemoteDiff` + `observeRemote`）正确识别远端大对象为可拉取（不误报 `unknown`）；
 * 3. 设备 B `pull` 逐块拉取重组校验 sha256，本机磁盘字节与设备 A 逐字节一致；
 * 4. 双设备分别修改伴随文本文件的不同区域，走 `bidirectional` 三方合并（含 `base-blobs` 祖先仓）无冲突收敛，且 >16 MiB 大对象毫发无损；
 * 5. 本机破坏 >16 MiB 大对象后，走 `makeHostRestoreVersion().restoreVersion(...)` 单对象恢复，完整还原 >16 MiB 字节；
 * 6. 加密通道对照组：全链路开启加密，断言远端零明文泄漏（所有分块 + 指针 + 清单均不含明文标记），设备 B 解密重组与单对象恢复均逐字节还原。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createAdapters } from '../src/adapters/index.ts';
import { makeContext } from '../src/adapters/test-helpers.ts';
import { SyncTransportError } from '../src/sync/transport.ts';
import type {
  ContentHash,
  ProviderCapability,
  RemoteObjectRef,
  SyncProvider,
} from '../src/sync/v2/contracts.ts';
import { hashBytes } from '../src/sync/v2/core/handlers/conflict.ts';
import { classifyRemoteDiff } from '../src/sync/v2/engine/diff-source.ts';
import type { DetailedLister } from '../src/sync/v2/engine/executor.ts';
import { makeHostRestoreVersion } from '../src/sync/v2/engine/host-restore.ts';
import { resolveHostChannelCipher } from '../src/sync/v2/engine/host-diff.ts';
import { makeSyncV2Runtime } from '../src/sync/v2/engine/runtime.ts';
import { makeSectionScanLocal } from '../src/sync/v2/engine/section-scan.ts';
import {
  CHUNKED_POINTER_SCHEMA,
  SYNC_V2_CHUNK_SIZE_BYTES,
  SYNC_V2_CHUNKS_PREFIX,
} from '../src/sync/v2/providers/chunked-provider.ts';
import { listOk } from '../src/sync/v2/providers/listing.ts';
import { observeRemote } from '../src/sync/v2/providers/observe.ts';
import { composeProviderStack } from '../src/sync/v2/security/provider-stack.ts';

const LARGE_SIZE = SYNC_V2_CHUNK_SIZE_BYTES + 1024 * 1024 + 137; // 17 MiB + 137 B (> 16 MiB 默认分块阈值)
const LARGE_REL = 'skills/big-pack/large.bin';
const TEXT_REL = 'skills/big-pack/SKILL.md';

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function textOf(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** 构造确定性不可重复的 >16 MiB 字节（两块哈希不同，并在第 1 块与第 2 块各埋入明文标记）。 */
function makeLargePayload(marker: string): Uint8Array {
  const buf = new Uint8Array(LARGE_SIZE);
  // 用轻量 LCG 填充，保证每块内容唯一、不会被块内去重折叠成 1 块
  let state = 0x13579bdf;
  const view = new Uint32Array(buf.buffer, 0, Math.floor(LARGE_SIZE / 4));
  for (let i = 0; i < view.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    view[i] = state;
  }
  const markerBytes = bytesOf(marker);
  buf.set(markerBytes, 64);
  buf.set(markerBytes, SYNC_V2_CHUNK_SIZE_BYTES + 64);
  return buf;
}

interface SharedRemote extends SyncProvider, DetailedLister {
  readonly store: Map<string, Uint8Array>;
  readonly versions: Map<string, string>;
}

function makeSharedRemote(): SharedRemote {
  const store = new Map<string, Uint8Array>();
  const versions = new Map<string, string>();
  let seq = 0;
  const capabilities = new Set<ProviderCapability>(['list', 'read', 'write', 'delete', 'conditional-write']);
  const provider: SharedRemote = {
    id: 'mem:large-e2e',
    kind: 'webdav',
    capabilities,
    store,
    versions,
    async connect() {},
    async test() {
      return { ok: true, message: 'ok', capabilities };
    },
    async listDetailed(prefix: string) {
      const objects: RemoteObjectRef[] = [];
      for (const [key, data] of store.entries()) {
        if (prefix === '' || key.startsWith(prefix)) {
          objects.push({
            key,
            size: data.byteLength,
            version: versions.get(key),
            hash: hashBytes(data),
          });
        }
      }
      return listOk(objects);
    },
    async list(prefix: string) {
      const outcome = await provider.listDetailed(prefix);
      return outcome.kind === 'ok' ? outcome.objects : [];
    },
    async read(ref: RemoteObjectRef) {
      const data = store.get(ref.key);
      if (data === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false });
      }
      return new Uint8Array(data);
    },
    async write(key: string, body: Uint8Array, opts) {
      const existing = store.get(key);
      const currentVersion = versions.get(key);
      if (opts?.ifNoneMatch === '*' && existing !== undefined) {
        throw new SyncTransportError('already exists', { kind: 'conflict', retryable: false });
      }
      if (opts?.ifMatch !== undefined && currentVersion !== opts.ifMatch) {
        throw new SyncTransportError('etag mismatch', { kind: 'conflict', retryable: false });
      }
      const copy = new Uint8Array(body);
      store.set(key, copy);
      seq += 1;
      const ver = `v${seq}`;
      versions.set(key, ver);
      return { key, size: copy.byteLength, version: ver, hash: hashBytes(copy) };
    },
    async remove(key: string) {
      store.delete(key);
      versions.delete(key);
    },
    async getVersion(key: string) {
      return versions.get(key);
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      const data = store.get(ref.key);
      if (data === undefined) return 'missing';
      return hashBytes(data) === expected ? 'ok' : 'mismatch';
    },
  };
  return provider;
}

async function runLargeE2E(password: string | undefined): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), password === undefined ? 'dshcm-17m-plain-' : 'dshcm-17m-enc-'));
  const dirA = join(root, 'devA');
  const dirB = join(root, 'devB');
  const syncDirA = join(root, 'syncA');
  const syncDirB = join(root, 'syncB');

  try {
    const marker = password === undefined ? 'PLAIN-17MIB-MARKER' : 'SECRET-17MIB-MARKER-ZERO-LEAK';
    const largeBytes = makeLargePayload(marker);
    const largeHash = hashBytes(largeBytes);
    const baseText = 'line1-header\nline2-keep\nline3-keep\nline4-keep\nline5-footer\n';

    const remote = makeSharedRemote();
    const hostA = makeContext('win32', dirA);
    const hostB = makeContext('win32', dirB);
    await hostA.fs.writeFile(LARGE_REL, largeBytes);
    await hostA.fs.writeFile(TEXT_REL, bytesOf(baseText));

    const skillsAdapterA = createAdapters({ namespaces: ['general'] }).find((a) => a.id === 'skills')!;
    const skillsAdapterB = createAdapters({ namespaces: ['general'] }).find((a) => a.id === 'skills')!;

    const credentials = {
      async resolve(ref: string) {
        if (password !== undefined && (ref.includes('ENCRYPT') || ref.includes('DECRYPT'))) {
          return { value: password };
        }
        return undefined;
      },
    };
    const readConfig = async () => ({
      schemaVersion: 2 as const,
      transport: 'webdav' as const,
      webdav: { url: 'https://dav.example.com/sync/' },
    });

    const makeRtA = () =>
      makeSyncV2Runtime({
        syncDir: syncDirA,
        adapters: [skillsAdapterA],
        host: hostA,
        credentials,
        readConfig,
        providerFactory: () => remote,
      });

    const makeRtB = () =>
      makeSyncV2Runtime({
        syncDir: syncDirB,
        adapters: [skillsAdapterB],
        host: hostB,
        credentials,
        readConfig,
        providerFactory: () => remote,
      });

    // ── 1. 设备 A 推送 >16 MiB 大对象（触发真实分块） ──
    const rtA1 = await makeRtA();
    await rtA1.enqueue({ sections: ['skills'], direction: 'push' });
    const pushRep = await rtA1.runOnce();
    assert.equal(pushRep.succeeded, 1, '设备 A 首推 >16 MiB 对象必须成功');

    const chunkKeys = [...remote.store.keys()].filter((k) => k.startsWith(SYNC_V2_CHUNKS_PREFIX));
    assert.ok(chunkKeys.length >= 2, `>16 MiB 对象必须触发真实分块（≥2 块），实际块数: ${chunkKeys.length}`);

    if (password === undefined) {
      // 明文模式：远端指针对象必须是合法 ChunkedObjectPointer JSON
      const pointerRaw = remote.store.get(LARGE_REL);
      assert.ok(pointerRaw !== undefined, '远端应存在分块指针对象');
      const pointer = JSON.parse(textOf(pointerRaw)) as {
        schema: string;
        totalSize: number;
        totalHash: string;
        chunks: unknown[];
      };
      assert.equal(pointer.schema, CHUNKED_POINTER_SCHEMA);
      assert.equal(pointer.totalSize, LARGE_SIZE);
      assert.equal(pointer.totalHash, largeHash);
      assert.equal(pointer.chunks.length, 2);
    } else {
      // 加密模式：远端任何对象（含全部分块、指针、清单）不得含明文标记
      for (const [key, bytes] of remote.store.entries()) {
        assert.equal(
          new TextDecoder('utf-8', { fatal: false }).decode(bytes).includes(marker),
          false,
          `加密远端对象 ${key} 不得包含明文标记`,
        );
      }
      const baseA = await rtA1.baseline();
      assert.equal(baseA?.sections.skills?.encrypted, true);
    }

    // ── 2. 设备 B diff：正确识别 >16 MiB 远端对象（不标 unknown） ──
    const resolvedCipher =
      password === undefined
        ? null
        : await resolveHostChannelCipher({ syncDir: syncDirB, credentials, readConfig });
    const inspectStack = composeProviderStack(remote, {
      chunking: true,
      ...(resolvedCipher === null ? {} : { encryption: resolvedCipher }),
    });
    const observedForB = await observeRemote({
      source: inspectStack.provider,
      capabilities: [...inspectStack.provider.capabilities],
      ...(resolvedCipher === null ? {} : { openSealed: (blob) => resolvedCipher.cipher.open(blob) }),
    });
    assert.equal(observedForB.status, 'ok');
    const scanB = await makeSectionScanLocal({ adapters: [skillsAdapterB], host: hostB, deviceId: 'devB' })('default');
    const diffEntries = classifyRemoteDiff({
      baseline: null,
      local: Object.values(scanB.manifest.objects),
      unreadable: [],
      remote: observedForB,
    });
    const largeDiff = diffEntries.find((e) => e.path === LARGE_REL);
    assert.ok(largeDiff !== undefined, 'diff 必须包含 >16 MiB 大对象');
    assert.equal(largeDiff.class, 'remote-only', '分块大对象 diff 必须正确判为 remote-only（不得标 unknown）');

    // ── 3. 设备 B 拉取 >16 MiB 对象并逐字节校验 ──
    const rtB1 = await makeRtB();
    await rtB1.enqueue({ sections: ['skills'], direction: 'pull' });
    const pullRep = await rtB1.runOnce();
    assert.equal(pullRep.succeeded, 1, '设备 B 拉取 >16 MiB 对象必须成功');

    const pulledLarge = await hostB.fs.readFile(LARGE_REL);
    assert.equal(pulledLarge.byteLength, LARGE_SIZE, '拉取后的大对象字节数必须精确等于 17 MiB + 137');
    assert.equal(hashBytes(pulledLarge), largeHash, '拉取后的大对象 sha256 必须与设备 A 逐字节一致');
    assert.equal(textOf(await hostB.fs.readFile(TEXT_REL)), baseText);

    // ── 4. 双设备三方合并（A 改头、B 改尾，>16 MiB 大对象保持不变） ──
    await hostA.fs.writeFile(TEXT_REL, bytesOf('line1-header-from-A\nline2-keep\nline3-keep\nline4-keep\nline5-footer\n'));
    const rtA2 = await makeRtA();
    await rtA2.enqueue({ sections: ['skills'], direction: 'push' });
    assert.equal((await rtA2.runOnce()).succeeded, 1);

    await hostB.fs.writeFile(TEXT_REL, bytesOf('line1-header\nline2-keep\nline3-keep\nline4-keep\nline5-footer-from-B\n'));
    const rtB2 = await makeRtB();
    await rtB2.enqueue({ sections: ['skills'], direction: 'bidirectional' });
    assert.equal((await rtB2.runOnce()).succeeded, 1, '双设备不相交改动应经三方合并无冲突收敛');

    const mergedText = textOf(await hostB.fs.readFile(TEXT_REL));
    assert.ok(mergedText.includes('line1-header-from-A'), `三方合并必须保留设备 A 改动: ${mergedText}`);
    assert.ok(mergedText.includes('line5-footer-from-B'), `三方合并必须保留设备 B 改动: ${mergedText}`);
    assert.equal(hashBytes(await hostB.fs.readFile(LARGE_REL)), largeHash, '合并后 >16 MiB 对象必须完好无损');

    // ── 5. 单对象恢复（本机篡改 >16 MiB 对象后从分块远端精确恢复） ──
    await hostB.fs.writeFile(LARGE_REL, bytesOf('corrupted-local-bytes'));
    assert.notEqual(hashBytes(await hostB.fs.readFile(LARGE_REL)), largeHash);

    const restorer = makeHostRestoreVersion({
      fs: hostB.fs,
      homeDir: dirB,
      profile: 'default',
      syncDir: syncDirB,
      readRemoteObjectBytes: async (objectPath, expectedHash) => {
        const data = await inspectStack.provider.read({ key: objectPath, size: 0 });
        return hashBytes(data) === expectedHash ? data : null;
      },
    });
    const restoreRes = await restorer.restoreVersion(LARGE_REL, largeHash);
    assert.equal(restoreRes.action, 'restored');
    assert.equal(restoreRes.hash, largeHash);

    const restoredLarge = await hostB.fs.readFile(LARGE_REL);
    assert.equal(restoredLarge.byteLength, LARGE_SIZE);
    assert.equal(hashBytes(restoredLarge), largeHash, '单对象恢复必须逐字节还原 >16 MiB 对象');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('R4-8a: >16 MiB 明文通道双设备完整链路（分块 push → diff → pull → 3-way merge → restore）', async () => {
  await runLargeE2E(undefined);
});

test('R4-8b: >16 MiB 加密通道双设备完整链路（零明文泄漏 + 解密重组 + 3-way merge + restore）', async () => {
  await runLargeE2E('r4-8-strong-passphrase');
});
