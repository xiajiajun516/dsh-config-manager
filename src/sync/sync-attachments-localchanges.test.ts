/**
 * A4（计划 `docs/plans/2026-11-28-sync-attachments.md` D1-⑥ / D2 / §5 硬要求 1）：
 * 附件分区的「本地有改动」与推送载荷必须同源，且**白名单不许二次导出 sessions**。
 *
 * 钉死的四件事：
 *  ① 库里有「当前无会话引用的对象」（孤儿）时，push 之后同盘面 `hasLocalChanges() === false`
 *     —— 载荷里不含孤儿，基线也就不含它，逐轮轮询不会因此反复真推；
 *  ② 新增一个**被引用**的附件 ⇒ 载荷变宽 ⇒ `hasLocalChanges() === true`；
 *     且 `adapter.export()` 的 `files.length` < 库内对象总数（孤儿没有混进来）；
 *  ③ 本机删掉一个被引用对象 ⇒ `hasLocalChanges() === true`；再 push 后 `false`，且该对象**不进**
 *     `droppedUnits`（它不是被闸门丢下的，而是本机已经没有了 —— 报告若把它们混在一起，用户会以为
 *     有东西没同步上去）；
 *  ⑤ ADV-8：某分区**读不出**（如列举 EACCES）⇒ `hasLocalChanges() === true` —— 「读不出」不是「没变化」，
 *     否则基线永远补不上、自动同步永不自愈；恢复后仍能推回。
 *  ④ 探针（§5 硬要求 1 / 红队 RT-3 下游）：**一次 push 中 sessions 的 `export` 调用计数 == 1**
 *     —— 附件白名单必须直接吃「即将入包的那一份 sessions 产物」，不许为拿白名单再导一次。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';

import { SyncEngine } from './sync-engine.ts';
import { SectionExporter } from './section-export.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { computeSnapshotMeta } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { defaultSecretScanner } from '../core/exporter.ts';
import { Importer } from '../core/importer.ts';
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts';
import type { FilesSection, SectionId } from '../schema/types.ts';

const NS = ['general', 'theme'];

/** 内存传输（与仓库其它同步测试同款最小实现）。 */
class MemSyncTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.snapshots.set(snapshot.id, snapshot);
    this.metas.push(computeSnapshotMeta(snapshot));
    return computeSnapshotMeta(snapshot);
  }
  async download(id: string): Promise<SyncSnapshot> {
    const s = this.snapshots.get(id);
    if (!s) throw new Error('快照不存在: ' + id);
    return s;
  }
  async delete(id: string): Promise<void> {
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

const hex = (seed: string): string => seed.repeat(64).slice(0, 64);
const HEX_A = hex('a');
const HEX_B = hex('b');
const HEX_ORPHAN = hex('c');
const HEX_C = hex('d');
const ID_A = `sha256:${HEX_A}`;
const ID_B = `sha256:${HEX_B}`;
const ID_C = `sha256:${HEX_C}`;

const UNIT = '--proj--/session-a';
const LOG_REL = `sessions/${UNIT}/session.jsonl.zstd`;
/** 第二个会话（只用于「按勾选裁剪」的用例：它的独占对象不得进包）。 */
const UNIT_B = '--proj--/session-b';
const LOG_B = `sessions/${UNIT_B}/session.jsonl.zstd`;
/** home 相对路径（落盘位置）。 */
const OBJ = (h: string): string => `attachments/v1/${h}`;
/** 导出产物里的相对路径（相对 attachments 根目录）。 */
const SHIPPED = (h: string): string => `v1/${h}`;

/**
 * 会话日志夹具：真 zstd 帧 + 明文 JSON 行（只写 `"attachmentId":"sha256:<hex>"` 这一形状）。
 * 必须是**真帧** —— 引用面扫描遇到 `.zstd` 名字会真解压，假帧会被判「读不出」并退回整库。
 */
function logBytes(ids: readonly string[]): Uint8Array {
  const text = ids.map((id, i) => JSON.stringify({ type: 'user', index: i, data: { attachmentId: id } })).join('\n');
  return zstdCompressSync(Buffer.from(text, 'utf8'));
}

interface Probe<T> {
  calls: () => number;
  sections: ExportSection<T>[];
}

/** 给 adapter 实例挂自有 `export` 做计数（不改原型，不动适配器源码）。 */
function instrument<T>(adapter: ConfigAdapter<T>): Probe<T> {
  const original = adapter.export.bind(adapter);
  const sections: ExportSection<T>[] = [];
  let calls = 0;
  (adapter as unknown as { export: unknown }).export = async (ctx: HostContext, options: ExportOptions): Promise<ExportSection<T>> => {
    calls += 1;
    const section = await original(ctx, options);
    sections.push(section);
    return section;
  };
  return { calls: () => calls, sections };
}

function filesOf(section: ExportSection<FilesSection>): string[] {
  return section.data.files.map((f) => f.relativePath);
}

/** `droppedUnits` 是 `ExportSection` 的正式字段（types.ts 的 D4 注释），直接按类型读，不再强转。 */
function droppedIds(section: ExportSection<FilesSection>): string[] {
  return (section.droppedUnits ?? []).flatMap((unit) => [unit.unitId, ...(unit.paths ?? [])]);
}

test('A4：附件载荷只带被引用对象；孤儿不进载荷、不进基线；白名单不二次导出 sessions', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-a4-'));
  // 引用面缓存是进程级单例：跨用例必须显式清空，否则上一个用例的索引会被当成这次的「事实」。
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    // 夹具：一条会话引用 A；库里另有孤儿对象（当前无会话引用）
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    // 引用面缓存键 = mtime（缺 mtime 时 MemFs 一律回 null ⇒ 键恒定 ⇒ 后续写入看不见）
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));
    await ctx.fs.writeFile(OBJ(HEX_ORPHAN), Buffer.from('orphan', 'utf8'));

    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const sessions = adapters.find((a) => a.id === 'sessions');
    const attachments = adapters.find((a) => a.id === 'attachments');
    assert.ok(sessions !== undefined, 'includeSessions: true 必须带 sessions 适配器');
    assert.ok(attachments !== undefined, 'includeSessions: true 必须带 attachments 适配器');
    const sessionsProbe = instrument<FilesSection>(sessions as ConfigAdapter<FilesSection>);
    const attachProbe = instrument<FilesSection>(attachments as ConfigAdapter<FilesSection>);

    const transport = new MemSyncTransport();
    const engine = new SyncEngine({
      ctx,
      transport,
      stateDir: tmp,
      adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'] satisfies SectionId[],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // 用**缺省档**（portable 全量 + optIn 的 sessions + 派生 attachments）而不是只推 sessions：
    // `hasLocalChanges()` 逐 adapter 比对基线，缺任何一个候选分区的记录都会恒为 true（与本文件主题无关）。
    const push = async (snapshotId: string) => {
      const beforeSessions = sessionsProbe.calls();
      const report = await engine.push({ snapshotId, sessions: {} });
      return { report, sessionsDelta: sessionsProbe.calls() - beforeSessions };
    };

    // ① 首次 push：载荷只带 A
    const first = await push('sync-att-1');
    assert.equal(first.report.ok, true, '首次 push 必须成功');
    assert.equal(first.sessionsDelta, 1, '探针：一次 push 中 sessions 的 export 调用计数 == 1（白名单吃的是即将入包的那一份）');
    const firstAttach = attachProbe.sections.at(-1);
    assert.ok(firstAttach !== undefined);
    assert.deepEqual(filesOf(firstAttach), [SHIPPED(HEX_A)], '载荷只含被引用的 A（路径相对 attachments 根目录）');
    assert.equal(await engine.hasLocalChanges(), false, '同盘面：基线 == 本机导出（孤儿不参与比对）');

    // ② 新增一个**被引用**的附件 ⇒ 有改动；载荷变宽但仍排除孤儿
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A, ID_B]));
    ctx.fs.setMtime(LOG_REL, 2000);
    await ctx.fs.writeFile(OBJ(HEX_B), Buffer.from('B', 'utf8'));
    assert.equal(await engine.hasLocalChanges(), true, '新增被引用附件必须被认成「本地有改动」');

    const second = await push('sync-att-2');
    assert.equal(second.report.ok, true);
    assert.equal(second.sessionsDelta, 1, '探针：每次 push 只导一次 sessions');
    const secondAttach = attachProbe.sections.at(-1);
    assert.ok(secondAttach !== undefined);
    assert.equal(filesOf(secondAttach).length, 2, '载荷含 A、B 两条');
    assert.equal(filesOf(secondAttach).some((rel) => rel.includes(HEX_ORPHAN)), false, '孤儿对象不进包');
    assert.equal(filesOf(secondAttach).length < 3, true, '载荷条数 < 库内对象总数（孤儿没有混进来）');
    assert.equal(await engine.hasLocalChanges(), false, 'push 后同盘面必须收敛为「无改动」');

    // ③ 本机删掉一个被引用对象 ⇒ 有改动；再 push 后无改动，且不进 droppedUnits
    await ctx.fs.remove(OBJ(HEX_A));
    assert.equal(await engine.hasLocalChanges(), true, '本机少了被引用对象必须被认成「本地有改动」');

    const third = await push('sync-att-3');
    assert.equal(third.report.ok, true);
    const thirdAttach = attachProbe.sections.at(-1);
    assert.ok(thirdAttach !== undefined);
    assert.deepEqual(filesOf(thirdAttach), [SHIPPED(HEX_B)], '只剩仍存在的 B');
    assert.equal(
      droppedIds(thirdAttach).some((id) => id.includes(HEX_A)),
      false,
      '本机已删的对象不进 droppedUnits（它不是被闸门丢下的）',
    );
    assert.equal(await engine.hasLocalChanges(), false, 'push 后重新收敛为「无改动」');

    // ④ AUD-E4 + AUD-E2：再加一条会话（独占对象 C），只把 session-a 勾进推送。
    //    ① 白名单必须真的按「被勾中的会话集合」裁剪 —— 删掉白名单就是整库（C 会混进来）；
    //    ② 受限推送之后 `hasLocalChanges()` 必须同参比对 —— 否则基线是子集、比对是全量 ⇒ 永远「有改动」。
    await ctx.fs.writeFile(LOG_B, logBytes([ID_C]));
    ctx.fs.setMtime(LOG_B, 3000);
    await ctx.fs.writeFile(OBJ(HEX_C), Buffer.from('C', 'utf8'));
    const beforeScoped = sessionsProbe.calls();
    const scoped = await engine.push({ snapshotId: 'sync-att-4', sessions: { include: [`sessions:${UNIT}`] } });
    assert.equal(scoped.ok, true, '受限推送必须成功');
    assert.equal(sessionsProbe.calls() - beforeScoped, 1, '探针：受限推送同样只导一次 sessions');
    const scopedAttach = attachProbe.sections.at(-1);
    assert.ok(scopedAttach !== undefined);
    assert.deepEqual(filesOf(scopedAttach), [SHIPPED(HEX_B)], '只带被勾中会话（session-a）引用的 B');
    assert.equal(
      filesOf(scopedAttach).some((rel) => rel.includes(HEX_C)),
      false,
      '未勾选会话（session-b）独占的对象 C 不得进包 —— 白名单按会话集合裁剪',
    );
    assert.equal(await engine.hasLocalChanges(), false, '受限推送后同参比对必须收敛为「无改动」（AUD-E2）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * AUD-E1：`localSections` / `appliedSections` 里 sessions 只能导**一次**。
 *
 * 这两个入口点开 `sessions` 与 `attachments` 时，sessions 会被请求两次（一次入包、一次算白名单）；
 * `appliedSections` 的两次还都是 `fresh`（单轮缓存按设计旁路）⇒ 不复用就是每次多导一遍全量会话日志。
 * 这里直接用编排器（`SectionExporter`）断言：导入次数就是审计看的那条。
 */
test('AUD-E1：localSections / appliedSections 里 sessions 只导一次', async () => {
  resetAttachmentsScanCache();
  const ctx = makeContext('win32', 'C:\\Users\\carol');
  await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
  ctx.fs.setMtime(LOG_REL, 1000);
  await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));

  const adapters = createAdapters({ namespaces: NS, includeSessions: true });
  const sessions = adapters.find((a) => a.id === 'sessions');
  assert.ok(sessions !== undefined);
  const probe = instrument<FilesSection>(sessions as ConfigAdapter<FilesSection>);
  const exporter = new SectionExporter({
    ctx,
    adapters,
    scanner: defaultSecretScanner(),
    cache: null,
    msg: (key) => key,
  });
  const ids: SectionId[] = ['sessions', 'attachments'];

  const local = await exporter.localSections(new Set(ids));
  assert.equal(probe.calls(), 1, 'localSections：sessions 只导一次（入包 + 白名单复用同一份）');
  assert.ok(local.sections.attachments !== undefined, '伴随分区仍按白名单导出');
  assert.equal(local.sections.sessions !== undefined, true, 'sessions 本身也在 sections 里');

  const applied = await exporter.appliedSections(ids);
  assert.equal(probe.calls(), 2, 'appliedSections：fresh 也复用 —— 本轮只多了 1 次，不是 2 次');
  assert.ok(applied !== null, '落地后重导必须成功');
  assert.ok(applied.attachments !== undefined, '伴随分区仍在 out 里');

  // AUD-E2 交叉：带上受限选项后仍只导一次，且「入包的 sessions」与「白名单来源」是同一份口径
  const scopedLocal = await exporter.localSections(new Set(ids), { include: [`sessions:${UNIT}`] });
  assert.equal(probe.calls(), 3, '受限选项下 sessions 仍只导一次（白名单来源与自身同参复用）');
  const scopedSessions = scopedLocal.sections.sessions as FilesSection | undefined;
  assert.equal(scopedSessions?.files.length, 1, 'sessions 自身按 include 收窄，不是全量');
  const scopedAttach = scopedLocal.sections.attachments as FilesSection | undefined;
  assert.deepEqual(
    (scopedAttach?.files ?? []).map((file) => file.relativePath),
    [`v1/${HEX_A}`],
    '白名单与入包 sessions 同源：仍恰好带被引用对象',
  );
});

test('ADV-8：分区读不出 ⇒ hasLocalChanges 为 true（读不出 ≠ 没变化），恢复后能推回', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-t2-adv8-'));
  resetAttachmentsScanCache();
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    await ctx.fs.writeFile(LOG_REL, logBytes([ID_A]));
    ctx.fs.setMtime(LOG_REL, 1000);
    await ctx.fs.writeFile(OBJ(HEX_A), Buffer.from('A', 'utf8'));

    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const attachments = adapters.find((a) => a.id === 'attachments');
    assert.ok(attachments !== undefined, 'includeSessions: true 必须带 attachments 适配器');
    const engine = new SyncEngine({
      ctx,
      transport: new MemSyncTransport(),
      stateDir: tmp,
      adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'] satisfies SectionId[],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // 先正常推一次：附件分区进了基线，同盘面此时应当「没改动」
    const first = await engine.push({ snapshotId: 'adv8-1', sessions: {} });
    assert.equal(first.ok, true, '首次 push 必须成功');
    assert.equal(await engine.hasLocalChanges(), false, '基线一致时先确认 false（否则下面的 true 不说明问题）');

    // 模拟列举 EACCES：该分区这一轮读不出（旧实现 catch 里 `continue` ⇒ 恒 false ⇒ 自动同步永不自愈）
    const original = attachments.export.bind(attachments);
    (attachments as unknown as { export: unknown }).export = async (): Promise<never> => {
      throw new Error('EACCES: attachments');
    };
    try {
      assert.equal(
        await engine.hasLocalChanges(),
        true,
        '读不出必须报「有改动」，不能把不确定说成没变化（否则恢复权限后远端永远缺这个分区）',
      );
    } finally {
      (attachments as unknown as { export: unknown }).export = original;
    }

    // 恢复后：盘面确实没变 ⇒ false；且仍能正常推回（不必等用户手动重来）
    assert.equal(await engine.hasLocalChanges(), false, '恢复后回到 false');
    const back = await engine.push({ snapshotId: 'adv8-2', sessions: {} });
    assert.equal(back.ok, true, '恢复后仍可推送');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
