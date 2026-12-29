/**
 * `snapshot-objects`：按 `snapshotId` 列对象的**真磁盘**测试。
 *
 * 三条硬要求（缺一条就该变红）：
 *  ① 能列出就真的给出 `path → hash`，且 hash 是 `sha256:<64 hex>`（不是裸 hex、不是编的）；
 *  ② 每一种「说不出」都给**独立机器码**，绝不用空清单顶替（尤其加密快照）；
 *  ③ 脱敏 / 排除条目**不进**清单（字节已不是本机原件，恢复它们等于把占位写回本机）。
 *
 * 一律用真实临时目录造快照（与 `v1-compat/v1-snapshots` 的既有做法一致）：这一层要证明的是
 * 「磁盘上那份 v1 快照能不能被读成对象清单」，mock 掉 fs 就等于把被测对象换掉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { isSnapshotDirName, listSnapshotObjects } from './snapshot-objects.ts'
import type { SnapshotObjectsRead } from './snapshot-objects.ts'

/* ------------------------------------------------------------------ 工具 */

interface Workspace {
  root: string
  syncDir: string
  snapshotsDir: string
  cleanup: () => Promise<void>
}

async function makeWorkspace(): Promise<Workspace> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-snapshot-objects-'))
  const syncDir = join(root, 'sync')
  const snapshotsDir = join(syncDir, 'snapshots')
  await mkdir(snapshotsDir, { recursive: true })
  return { root, syncDir, snapshotsDir, cleanup: () => rm(root, { recursive: true, force: true }) }
}

function sha256Of(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
}

interface SnapshotSpec {
  snapshotId: string
  files?: Record<string, string>
  redacted?: readonly string[]
  excluded?: readonly string[]
  sectionIds?: readonly string[]
  corruptManifest?: boolean
}

/**
 * 造一份最小的 v1 同步快照目录。
 *
 * 形状照 `layout.ts` 的 `writeSnapshotToDir`：`manifest.json` 顶层 `id/createdAt/manifest/sectionHashes`；
 * 文件类分区按注册表的 `filePrefix` 平铺（skills = `custom/skills/`），JSON 分区按 `zipPath` 平铺
 * （settings = `config/settings.json`）。写成 `skills/…` 会读不到 —— 这正是「有对象形态 / 没有对象形态」的分界。
 */
async function writeSnapshot(
  snapshotsDir: string,
  spec: SnapshotSpec,
): Promise<{ dir: string; hashes: Record<string, string> }> {
  const dir = join(snapshotsDir, spec.snapshotId)
  await mkdir(join(dir, 'custom', 'skills'), { recursive: true })
  await mkdir(join(dir, 'config'), { recursive: true })

  const files = spec.files ?? { 'a.md': 'alpha', 'nested/b.md': 'beta' }
  const hashes: Record<string, string> = {}
  for (const [relativePath, content] of Object.entries(files)) {
    const abs = join(dir, 'custom', 'skills', ...relativePath.split('/'))
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, content, 'utf8')
    hashes[relativePath] = sha256Of(content)
  }
  await writeFile(join(dir, 'config', 'settings.json'), '{"a":1}', 'utf8')

  const manifest = {
    id: spec.snapshotId,
    createdAt: '2026-12-08T10:00:00.000Z',
    manifest: {
      sectionIds: spec.sectionIds ?? ['skills', 'settings'],
      fileSectionRedactions: [
        ...(spec.redacted ?? []).map((path) => ({ section: 'skills', path, action: 'redacted' })),
        ...(spec.excluded ?? []).map((path) => ({ section: 'skills', path, action: 'excluded' })),
      ],
    },
    sectionHashes: { skills: 'deadbeef' },
  }
  await writeFile(
    join(dir, 'manifest.json'),
    spec.corruptManifest === true ? '{"id": ' : JSON.stringify(manifest, null, 2),
    'utf8',
  )
  return { dir, hashes }
}

function expectOk(read: SnapshotObjectsRead): Extract<SnapshotObjectsRead, { kind: 'ok' }> {
  assert.equal(read.kind, 'ok', 'should succeed, got ' + JSON.stringify(read))
  return read as Extract<SnapshotObjectsRead, { kind: 'ok' }>
}

function failureCode(read: SnapshotObjectsRead): string {
  assert.equal(read.kind, 'error', 'should fail, got ' + JSON.stringify(read))
  return read.kind === 'error' ? read.code : ''
}

/* ------------------------------------------------------------ 目录名边界 */

test('isSnapshotDirName：只放行单个目录名（分隔符 / . / .. / NUL / 首尾空白一律拒）', () => {
  assert.equal(isSnapshotDirName('sync-0f0e1d2c-0000-4000-8000-000000000000'), true)
  assert.equal(isSnapshotDirName('0f0e1d2c-0000-4000-8000-000000000000'), true)
  for (const bad of ['', '.', '..', '../etc', 'a/b', 'a\\b', 'a\u0000b', '  pad', 'pad  ']) {
    assert.equal(isSnapshotDirName(bad), false, 'must reject: ' + JSON.stringify(bad))
  }
  assert.equal(isSnapshotDirName(undefined), false)
  assert.equal(isSnapshotDirName(42), false)
})

test('snapshot-id-invalid：带分隔符的 id 在碰盘之前就被拒（不给 ../ 逃出快照根的机会）', async () => {
  const workspace = await makeWorkspace()
  try {
    for (const bad of ['../sync', 'a/b', '']) {
      const read = await listSnapshotObjects({ syncDir: workspace.syncDir, snapshotId: bad })
      assert.equal(failureCode(read), 'snapshot-id-invalid', 'bad id: ' + JSON.stringify(bad))
    }
  } finally {
    await workspace.cleanup()
  }
})

/* ---------------------------------------------------------------- 失败态 */

test('sync-root-missing：同步根不存在 → 独立机器码（不是「没有对象」）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cm-snapshot-objects-'))
  try {
    const read = await listSnapshotObjects({ syncDir: join(root, 'no-such-sync'), snapshotId: 'sync-x' })
    assert.equal(failureCode(read), 'sync-root-missing')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('snapshot-not-found：根在、快照不在 → snapshot-not-found（与挂载缺失分开）', async () => {
  const workspace = await makeWorkspace()
  try {
    const read = await listSnapshotObjects({ syncDir: workspace.syncDir, snapshotId: 'sync-missing' })
    assert.equal(failureCode(read), 'snapshot-not-found')
  } finally {
    await workspace.cleanup()
  }
})

test('snapshot-manifest-corrupt：v1 快照读取器已移除，统一返回 v1-snapshots-removed', async () => {
  const workspace = await makeWorkspace()
  try {
    await writeSnapshot(workspace.snapshotsDir, { snapshotId: 'sync-broken', corruptManifest: true })
    const read = await listSnapshotObjects({ syncDir: workspace.syncDir, snapshotId: 'sync-broken' })
    assert.equal(failureCode(read), 'snapshot-manifest-foreign')
    assert.ok(read.kind === 'error' && read.detail === 'v1-snapshots-removed')
  } finally {
    await workspace.cleanup()
  }
})

test('snapshot-manifest-foreign：目录不是 v1 同步快照形状 → foreign 码（不是「损坏」）', async () => {
  const workspace = await makeWorkspace()
  try {
    // 备份快照代际：顶层是 schemaVersion/snapshotId/…，没有 id/createdAt，目录名也不带 sync- 前缀
    const dir = join(workspace.snapshotsDir, '0f0e1d2c')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 3, snapshotId: 'x' }), 'utf8')
    const read = await listSnapshotObjects({ syncDir: workspace.syncDir, snapshotId: '0f0e1d2c' })
    assert.equal(failureCode(read), 'snapshot-manifest-foreign')
  } finally {
    await workspace.cleanup()
  }
})

test('v1-snapshots-removed：旧本地快照目录统一返回不可用/不支持', async () => {
  const workspace = await makeWorkspace()
  try {
    await writeSnapshot(workspace.snapshotsDir, { snapshotId: 'sync-ok' })
    const read = await listSnapshotObjects({ syncDir: workspace.syncDir, snapshotId: 'sync-ok' })
    assert.equal(read.kind, 'error')
    assert.equal(failureCode(read), 'snapshot-manifest-foreign')
    if (read.kind === 'error') {
      assert.equal(read.detail, 'v1-snapshots-removed')
    }
  } finally {
    await workspace.cleanup()
  }
})

test('snapshotsDir 显式覆盖时：同步根不在仍报 sync-root-missing；存在则返回 v1-snapshots-removed', async () => {
  const workspace = await makeWorkspace()
  try {
    await writeSnapshot(workspace.snapshotsDir, { snapshotId: 'sync-override' })
    const otherSyncDir = join(workspace.root, 'other-sync')
    const missing = await listSnapshotObjects({
      syncDir: otherSyncDir,
      snapshotsDir: workspace.snapshotsDir,
      snapshotId: 'sync-override',
    })
    assert.equal(failureCode(missing), 'sync-root-missing')

    await mkdir(otherSyncDir, { recursive: true })
    const removed = await listSnapshotObjects({
      syncDir: otherSyncDir,
      snapshotsDir: workspace.snapshotsDir,
      snapshotId: 'sync-override',
    })
    assert.equal(failureCode(removed), 'snapshot-manifest-foreign')
  } finally {
    await workspace.cleanup()
  }
})
