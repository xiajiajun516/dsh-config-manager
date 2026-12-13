/**
 * issue #180 跨机 e2e（**进程内**）：workspaces 分区顶层的 `archivedSessionIds` /
 * `pinnedSessionIds` 从「A 机快照」→ 三方合并 → 「B 机落地」→ 读回 `workspace.json`，
 * 「B 机拉取后归档列表真的出现」这件事在这里可验。
 *
 * 为什么还需要这一条（修复已落地、单测已绿）：
 *  - `src/sync/workspace-merge.test.ts` 只证明「合并结果里这两个字段还在」；
 *  - `src/adapters/workspaces.test.ts` 只证明「给一条 workspaces 分区，收尾会调 archiveSession」；
 *  - 两段各自绿 ≠ 端到端通：中间还隔着 合并段 → `finalizeImport` → `DshWorkspaceFacade`
 *    → 宿主 `workspaceRegistry` → 落盘。原始症状（导出带得出、导入认得、只有远程同步这一段断掉）
 *    断的就是这一层，所以这一条测试把整段串起来跑。
 *
 * 链路（除 DSH 服务边界那一层，全是生产代码）：
 *   merge(local, remote, ancestor)                 // src/sync/merge.ts（workspaces 走记录级钩子）
 *     → WorkspacesAdapter.analyzeImport / applyItem // 记录落地
 *     → WorkspacesAdapter.finalizeImport            // restorePinSet + restoreArchiveSet
 *     → DshWorkspaceFacade                          // 生产门面（就是宿主侧的 ctx.workspace）
 *     → FileBackedWorkspaceRegistry                 // 替身：按真机形态写 storages/workspace.json
 *     → 读回 storages/workspace.json 断言
 *
 * 替身只压在「DSH workspaceRegistry 服务」这一层：`unit` / `global` / `tables` 与真机
 * `.qa/home/storages/workspace.json` 同形；fs 用既有 `MemFs`（`src/adapters/test-helpers.ts`），
 * 不另造一套，夹具内存 home 就是这里的「临时 DSH_HOME」。
 *
 * 与真机 DSH 的已知差异（只影响失败路径，不影响本测试的断言）：
 *  - `archiveSession` 不校验会话存在性（真机会查 live / 索引 / 持久化列表）；
 *  - `attachSession` 不做 cwd realpath 校验。
 * 这两条都是「替身比真机宽松」，所以本测试里落地成功，不代表真机会因路径不匹配而拒绝。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { merge } from '../src/sync/merge.ts';
import { mergeWorkspacesSection } from '../src/sync/workspace-merge.ts';
import { WorkspacesAdapter } from '../src/adapters/workspaces.ts';
import { DshWorkspaceFacade } from '../src/core/host-workspace-facade.ts';
import { MemFs, makeContext, makeImportContext } from '../src/adapters/test-helpers.ts';
import type { HostContext, WorkspaceFacade } from '../src/core/types.ts';
import type { WorkspaceRecord, WorkspacesSection } from '../src/schema/types.ts';

/** B 机的 DSH_HOME（夹具内存 home；`MemFs` 即既有适配器测试用的那套 fake fs）。 */
const HOME_B = 'C:\\Users\\b-machine';
/** 真机落盘位置：`<DSH_HOME>/storages/workspace.json`。 */
const STORE = 'storages/workspace.json';
const B_PATH = 'C:\\Users\\b-machine\\proj-b';
const A_PATH = 'C:\\Users\\a-machine\\proj-a';
const NOW = '2026-12-13T00:00:00.000Z';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** B 机上已有的工作区记录。 */
const B_RECORD: WorkspaceRecord = {
  id: 'w-b',
  path: B_PATH,
  title: 'proj-b',
  sessionIds: ['b-session-1'],
  createdAt: NOW,
  updatedAt: NOW,
};

/** A 机上另一个工作区（B 机没有）—— 用来证明「记录」也真的跨机落到了新机。 */
const A_RECORD: WorkspaceRecord = {
  id: 'w-a',
  path: A_PATH,
  title: 'proj-a',
  sessionIds: ['a-session-1'],
  createdAt: NOW,
  updatedAt: NOW,
};

/** B 机本地新建的工作区（祖先里没有）—— 让「本地相对基线也改过」，从而必须走记录级钩子。 */
const B_RECORD2: WorkspaceRecord = {
  id: 'w-b2',
  path: 'C:\\Users\\b-machine\\proj-b2',
  title: 'proj-b2',
  sessionIds: ['b-session-2'],
  createdAt: NOW,
  updatedAt: NOW,
};

/** 真机 `workspace.json` 的形状（unit / global / tables）。 */
interface StoreDoc {
  unit: { name: string; version: number };
  global: {
    initialized: boolean;
    workspaceIds: string[];
    archivedSessionIds: string[];
    pinnedSessionIds: string[];
  };
  tables: { workspaces: Record<string, WorkspaceRecord> };
}

/** B 机拉取前的盘面（`extra` = 本机自己新建、祖先里还没有的记录）。 */
function bStore(
  archived: readonly string[],
  pinned: readonly string[],
  extra: readonly WorkspaceRecord[] = [],
): StoreDoc {
  const records: Record<string, WorkspaceRecord> = {
    [B_RECORD.id]: { ...B_RECORD, sessionIds: [...B_RECORD.sessionIds] },
  };
  for (const rec of extra) records[rec.id] = { ...rec, sessionIds: [...rec.sessionIds] };
  return {
    unit: { name: 'workspace', version: 2 },
    global: {
      initialized: true,
      workspaceIds: [B_RECORD.id, ...extra.map((rec) => rec.id)],
      archivedSessionIds: [...archived],
      pinnedSessionIds: [...pinned],
    },
    tables: { workspaces: records },
  };
}

async function seedHome(fs: MemFs, doc: StoreDoc): Promise<void> {
  await fs.writeFile(STORE, encoder.encode(JSON.stringify(doc, null, 2)));
}

/** 从盘面读回（不问门面、不问内存对象）。 */
async function readStore(fs: MemFs): Promise<StoreDoc> {
  return JSON.parse(decoder.decode(await fs.readFile(STORE))) as StoreDoc;
}

/**
 * 宿主侧 `workspaceRegistry` 的最小替身：真机形态 + 每次变更写回 `storages/workspace.json`。
 *
 * 为什么替换这一层而不是 `ctx.workspace`：`DshWorkspaceFacade` 与 `WorkspacesAdapter` 都是
 * 生产代码，把它们换成 spy 就等于自己验自己。把替身压到 DSH 服务边界，才有
 * 「合并 → finalizeImport → 门面 → 落盘」这一整段真跑。
 */
class FileBackedWorkspaceRegistry {
  /** 宿主收到的归档 / 置顶调用（按落库顺序），供断言「合并结果真的送达了宿主」。 */
  readonly archiveCalls: string[] = [];
  readonly pinCalls: string[] = [];
  private readonly doc: StoreDoc;
  private readonly fs: MemFs;
  private created = 0;

  constructor(fs: MemFs, doc: StoreDoc) {
    this.fs = fs;
    this.doc = doc;
  }

  private async persist(): Promise<void> {
    await this.fs.writeFile(STORE, encoder.encode(JSON.stringify(this.doc, null, 2)));
  }

  list(): { id: string; path: string; title: string; sessionIds: string[]; createdAt: string; updatedAt: string }[] {
    return this.doc.global.workspaceIds
      .map((id) => this.doc.tables.workspaces[id])
      .filter((rec): rec is WorkspaceRecord => rec !== undefined)
      .map((rec) => ({
        id: rec.id,
        path: rec.path,
        title: rec.title ?? '',
        sessionIds: [...rec.sessionIds],
        createdAt: rec.createdAt ?? '',
        updatedAt: rec.updatedAt ?? '',
      }));
  }

  get(id: string): { title: string; setTitle(title: string): Promise<void>; attachSession(sessionId: string): Promise<void> } | undefined {
    const rec = this.doc.tables.workspaces[id];
    if (rec === undefined) return undefined;
    return {
      get title(): string {
        return rec.title ?? '';
      },
      setTitle: async (title: string): Promise<void> => {
        rec.title = title;
        await this.persist();
      },
      attachSession: async (sessionId: string): Promise<void> => {
        if (!rec.sessionIds.includes(sessionId)) rec.sessionIds.push(sessionId);
        await this.persist();
      },
    };
  }

  async create(path: string, title?: string): Promise<string> {
    // 真机 `create(path, title)` 不接受 id：新记录由宿主生成 id。
    this.created += 1;
    const id = `ws-created-${this.created}`;
    this.doc.tables.workspaces[id] = {
      id,
      path,
      title: title ?? path,
      sessionIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    };
    this.doc.global.workspaceIds.push(id);
    await this.persist();
    return id;
  }

  async delete(id: string): Promise<boolean> {
    if (this.doc.tables.workspaces[id] === undefined) return false;
    delete this.doc.tables.workspaces[id];
    this.doc.global.workspaceIds = this.doc.global.workspaceIds.filter((w) => w !== id);
    await this.persist();
    return true;
  }

  get archivedSessionIds(): readonly unknown[] {
    return this.doc.global.archivedSessionIds;
  }

  /** 归档 = 追加（宿主的归档集是**只增**的显示状态）；同时掉置顶（真机同为互斥）。 */
  async archiveSession(sessionId: string): Promise<void> {
    this.archiveCalls.push(sessionId);
    if (!this.doc.global.archivedSessionIds.includes(sessionId)) {
      this.doc.global.archivedSessionIds.push(sessionId);
    }
    this.doc.global.pinnedSessionIds = this.doc.global.pinnedSessionIds.filter((id) => id !== sessionId);
    await this.persist();
  }

  get pinnedSessionIds(): readonly unknown[] {
    return this.doc.global.pinnedSessionIds;
  }

  /** 置顶 = 前插（真机语义，最近置顶在前）；已归档的会话拒绝置顶。 */
  async pinSession(sessionId: string): Promise<void> {
    this.pinCalls.push(sessionId);
    if (this.doc.global.archivedSessionIds.includes(sessionId)) {
      throw new Error(`workspace: session ${sessionId} is archived`);
    }
    this.doc.global.pinnedSessionIds = [sessionId, ...this.doc.global.pinnedSessionIds.filter((id) => id !== sessionId)];
    await this.persist();
  }
}

/** 生产入口的装配方式：`ctx.get('workspaceRegistry')` → `DshWorkspaceFacade`。 */
function facadeOver(registry: FileBackedWorkspaceRegistry): WorkspaceFacade {
  return new DshWorkspaceFacade({
    get: (name: string) => (name === 'workspaceRegistry' ? registry : undefined),
  });
}

/** B 机 HostContext：只把 workspace 门面换成「真门面 + 落盘替身」，其余沿用既有夹具。 */
function bMachine(registry: FileBackedWorkspaceRegistry): HostContext {
  const ctx = makeContext('win32', HOME_B);
  (ctx as unknown as { workspace: WorkspaceFacade }).workspace = facadeOver(registry);
  return ctx;
}

/**
 * B 机落地：与真实导入同一条路 —— 先 `analyzeImport` 出计划，再逐项 `applyItem`，
 * 最后 `finalizeImport`（归档 / 置顶在这一步：DSH 要求工作区与会话都已就位才认）。
 */
async function landOnB(target: HostContext, section: WorkspacesSection): Promise<void> {
  const adapter = new WorkspacesAdapter();
  const ctx = makeImportContext(target, new Map([['workspaces', section]]));
  for (const item of await adapter.analyzeImport(section, ctx)) {
    // Skip = 本地已相同、无需写入（真实导入器也不会去 apply 它；它连 target.ref 都不带）
    if (item.kind === 'Skip') continue;
    const applied = await adapter.applyItem(item, ctx);
    assert.equal(applied.ok, true, `applyItem(${item.id}) 应成功：${applied.message ?? ''}`);
  }
  const results = await adapter.finalizeImport(ctx);
  assert.deepEqual(
    results.filter((r) => !r.ok),
    [],
    '收尾动作不应有失败项（归档/置顶/会话登记）',
  );
}

/** 合并计划里取 workspaces 分区（必须存在，否则后续断言会在 undefined 上炸得莫名其妙）。 */
function workspacesResult(
  plan: ReturnType<typeof merge>,
): { decision: string; merged?: unknown } {
  const found = plan.sections.find((s) => s.id === 'workspaces');
  assert.ok(found !== undefined, '合并计划里应有 workspaces 分区');
  return found;
}

test('#180 e2e：A 机快照 → 三方合并 → B 机落地 → workspace.json 里归档/置顶真的出现（本机原有归档仍在）', async () => {
  const fs = new MemFs(HOME_B);
  const store = bStore(['b-arch-own'], ['b-pin-own']);
  await seedHome(fs, store);
  const registry = new FileBackedWorkspaceRegistry(fs, store);
  const target = bMachine(registry);

  // 拉取前：B 机盘面上确实没有 A 机那批 id（否则后面的断言就是自证）
  assert.deepEqual((await readStore(fs)).global.archivedSessionIds, ['b-arch-own']);

  // 上次同步的基线（两侧共同形态）：B 尚未置顶，A 尚未归档
  const ancestor: WorkspacesSection = {
    version: 1,
    workspaces: [B_RECORD],
    archivedSessionIds: ['b-arch-own'],
    pinnedSessionIds: [],
  };
  // B 机本地：基线之后自己置顶了一条 → 分区相对基线已改，因此这次必须走**并集**，
  // 而不是「本地没改就整分区采用远端」（后者会把 B 自己的归档/置顶整段覆盖掉）
  const local: WorkspacesSection = {
    version: 1,
    workspaces: [B_RECORD],
    archivedSessionIds: ['b-arch-own'],
    pinnedSessionIds: ['b-pin-own'],
  };
  // A 机快照：归档两条、置顶一条，并新增一个工作区
  const remote: WorkspacesSection = {
    version: 1,
    workspaces: [{ ...B_RECORD, sessionIds: [...B_RECORD.sessionIds] }, A_RECORD],
    archivedSessionIds: ['a-arch-1', 'a-arch-2'],
    pinnedSessionIds: ['a-pin-1'],
  };

  // ① 三方合并段：两侧都改 → workspaces 记录级合并（不冲突、不整分区覆盖）
  const result = workspacesResult(merge({ workspaces: local }, { workspaces: remote }, { workspaces: ancestor }));
  assert.equal(result.decision, 'merge', '两侧都改 → 走 workspaces 记录级合并');
  assert.notEqual(result.merged, undefined, 'decision=merge 必须带 merged');
  const merged = result.merged as WorkspacesSection;
  // 两个顶层集合都是并集：本地在前，远端独有按原序追加（与记录内 sessionIds 同口径）
  assert.deepEqual(merged.archivedSessionIds, ['b-arch-own', 'a-arch-1', 'a-arch-2']);
  assert.deepEqual(merged.pinnedSessionIds, ['b-pin-own', 'a-pin-1']);

  // ② B 机落地（真实 adapter + 真实门面）
  await landOnB(target, merged);

  // ③ 从盘面读回：A 机新增的归档 id 到位，B 机原有归档没被抹掉（这是 #180 的核心症状）
  const landed = await readStore(fs);
  assert.ok(landed.global.archivedSessionIds.includes('b-arch-own'), 'B 机原有归档被抹掉了（#180 的另一种症状）');
  assert.ok(landed.global.archivedSessionIds.includes('a-arch-1'), 'A 机新增归档 1 没落到 B 机');
  assert.ok(landed.global.archivedSessionIds.includes('a-arch-2'), 'A 机新增归档 2 没落到 B 机');
  assert.equal(landed.global.archivedSessionIds.length, 3, '归档集不该出现重复项');
  // 置顶同款：两侧都在（顺序归 restorePinSet 的「倒序逐条置顶」口径，见 src/adapters/workspaces.test.ts P2-14）
  assert.deepEqual([...landed.global.pinnedSessionIds].sort(), ['a-pin-1', 'b-pin-own'].sort());
  // 送达宿主的那几次调用也按合并顺序发生（合并结果没有在中途被重排/截断）
  assert.deepEqual(registry.archiveCalls, ['b-arch-own', 'a-arch-1', 'a-arch-2']);

  // ④ 记录也真的跨机落到了新机（归档/置顶不是「孤立 id 被写进文件」的假通过）
  const landedPaths = Object.values(landed.tables.workspaces).map((rec) => rec.path);
  assert.ok(landedPaths.includes(A_PATH), 'A 机新增的工作区记录没落到 B 机注册表');
});

test('#180 已定口径（不是缺陷）：并集只增不减 ⇒「取消归档」不跨机传播，B 机仍保留该会话', async () => {
  const fs = new MemFs(HOME_B);
  const store = bStore(['x-cancelled', 'b-arch-own'], []);
  await seedHome(fs, store);
  const registry = new FileBackedWorkspaceRegistry(fs, store);
  const target = bMachine(registry);

  // 基线：A / B 两机都归档了 x-cancelled
  const ancestor: WorkspacesSection = {
    version: 1,
    workspaces: [B_RECORD],
    archivedSessionIds: ['x-cancelled', 'b-arch-own'],
    pinnedSessionIds: [],
  };
  // B 机本地：只在置顶上改过（归档集与基线一致）
  const local: WorkspacesSection = {
    version: 1,
    workspaces: [B_RECORD],
    archivedSessionIds: ['x-cancelled', 'b-arch-own'],
    pinnedSessionIds: ['b-pin-own'],
  };
  // A 机：**取消**了 x-cancelled 的归档（远端集合里已经没有它）
  const remote: WorkspacesSection = {
    version: 1,
    workspaces: [B_RECORD],
    archivedSessionIds: ['b-arch-own'],
    pinnedSessionIds: [],
  };

  const result = workspacesResult(merge({ workspaces: local }, { workspaces: remote }, { workspaces: ancestor }));
  // 顶层集合取并集 ⇒ 不会因为「两侧都改过」判冲突（#180 的另一半症状：每轮都要手工裁决）
  assert.notEqual(result.decision, 'conflict', '顶层 id 集合不该产生冲突');
  const merged = result.merged as WorkspacesSection;

  // ① 合并段不删：并集把 A 机的「取消」吸收了，x-cancelled 仍在合并结果里
  assert.deepEqual(merged.archivedSessionIds, ['x-cancelled', 'b-arch-own']);

  await landOnB(target, merged);

  // ② 落地段也不删：`restoreArchiveSet` 只做**正向**归档
  //    （src/adapters/workspaces.ts:760-796：缺字段/空数组都一条动作都不做，从不对齐成空集）
  const landed = await readStore(fs);
  assert.ok(landed.global.archivedSessionIds.includes('x-cancelled'), '取消归档不该跨机传播（issue #180 已定口径）');
  assert.deepEqual([...landed.global.archivedSessionIds].sort(), ['b-arch-own', 'x-cancelled'].sort());

  // ③ 判据在端口本身：`WorkspaceFacade` 没有「解除归档」这条能力，B 机不可能被远程反归档
  //    （src/core/types.ts:418-468 只有 archiveSession，没有 unarchive*）
  assert.equal(
    (target.workspace as unknown as Record<string, unknown>).unarchiveSession,
    undefined,
    '宿主端口不该有解除归档能力',
  );
});

/**
 * #180 的**真实触发形态**：只有远端有这两个集合，B 机一侧压根读不到（字段缺失）。
 *
 * 上一条测试是「两侧都有值」；但 #180 报的症状恰恰是「A 机归档了、B 机从没见过」——
 * 本地字段缺失。修复前 `mergeWorkspacesSection` 只搬记录、整段丢字段，于是
 * 目标机 `restoreArchiveSet` 拿不到 `archivedSessionIds`，一条归档动作都不做（静默无事发生）。
 *
 * 这条把「读不到 ≠ 空集」这一条口径钉在端到端：合并必须**出字段**，且落地后盘面集合
 * 逐条等于远端（不丢条目、不重复、顺序不乱）。
 */
test('#180 e2e：只有远端有归档/置顶（B 机从没归档过）→ 合并出字段 → 落地 → workspace.json 精确等于远端集合', async () => {
  const fs = new MemFs(HOME_B);
  const store = bStore([], [], [B_RECORD2]);
  await seedHome(fs, store);
  const registry = new FileBackedWorkspaceRegistry(fs, store);
  const target = bMachine(registry);

  // 基线与本地都**没有**这两个字段：模拟「B 机宿主从没暴露过归档集」且「上次基线里也没有」
  // （口径见 src/sync/workspace-merge.ts:125-126：读不到 ≠ 空）
  // 本地另新建了 B_RECORD2 ⇒ 相对基线改过 ⇒ 必须走 workspaces 记录级钩子（而不是整分区 useRemote）
  const ancestor: WorkspacesSection = { version: 1, workspaces: [B_RECORD] };
  const local: WorkspacesSection = { version: 1, workspaces: [B_RECORD, B_RECORD2] };
  const ARCHIVE_BAG = ['a-arch-1', 'a-arch-2'];
  /** 置顶集按宿主排序：最近置顶在前。 */
  const PIN_BAG = ['a-pin-new', 'a-pin-old'];
  const remote: WorkspacesSection = {
    version: 1,
    workspaces: [{ ...B_RECORD, sessionIds: [...B_RECORD.sessionIds] }, A_RECORD],
    archivedSessionIds: ARCHIVE_BAG,
    pinnedSessionIds: PIN_BAG,
  };

  // ① 直连分区钩子：一侧读不到也照样出字段（修复前这里两个字段直接消失）
  const hook = mergeWorkspacesSection(local, remote, ancestor);
  assert.ok(hook !== undefined, 'workspaces 分区应走记录级钩子');
  assert.deepEqual(hook.conflicts, [], '顶层 id 集合取并集 ⇒ 不该产生任何冲突');
  const hookMerged = hook.merged as WorkspacesSection;
  assert.deepEqual(hookMerged.archivedSessionIds, ARCHIVE_BAG, '本地字段缺失时归档集应取远端集合');
  assert.deepEqual(hookMerged.pinnedSessionIds, PIN_BAG, '本地字段缺失时置顶集应取远端集合');

  // ② 反向：远端字段缺失时保留本地集合（两侧不对称，但同一套并集口径）
  const localOnly = mergeWorkspacesSection(
    { version: 1, workspaces: [B_RECORD], archivedSessionIds: ['b-arch-own'] },
    { version: 1, workspaces: [B_RECORD] },
    undefined,
  );
  assert.deepEqual((localOnly?.merged as WorkspacesSection).archivedSessionIds, ['b-arch-own']);

  // ③ 裸键去重（与记录内 sessionIds 同一套）：大小写不同算同一条，保留先出现的那次写法
  const dedupe = mergeWorkspacesSection(
    { version: 1, workspaces: [B_RECORD], archivedSessionIds: ['x-1'] },
    { version: 1, workspaces: [B_RECORD], archivedSessionIds: ['X-1', 'x-2'] },
    undefined,
  );
  assert.deepEqual((dedupe?.merged as WorkspacesSection).archivedSessionIds, ['x-1', 'x-2'], '并集应按裸 id 去重');

  // ④ 走 merge() 的分区派发，确认钩子真的挂在 workspaces 上（不是只有直连才生效）
  const result = workspacesResult(merge({ workspaces: local }, { workspaces: remote }, { workspaces: ancestor }));
  assert.equal(result.decision, 'merge', '一侧字段缺失不构成冲突');
  const merged = result.merged as WorkspacesSection;
  assert.deepEqual(merged.archivedSessionIds, ARCHIVE_BAG);
  assert.deepEqual(merged.pinnedSessionIds, PIN_BAG);

  // ⑤ 落地 + 从盘面读回：逐条相等（deepEqual 同时钉住「丢条目」与「重复项」）
  await landOnB(target, merged);
  const landed = await readStore(fs);
  assert.deepEqual(landed.global.archivedSessionIds, ARCHIVE_BAG, '归档集应逐条到位，条目数与远端一致');
  assert.deepEqual(landed.global.pinnedSessionIds, PIN_BAG, '置顶集落库后应与包内顺序一致（最近在前）');

  // 送达宿主的调用顺序也是确定的：archive 正序、pin 倒序（src/adapters/workspaces.ts:706-727）
  assert.deepEqual(registry.archiveCalls, ARCHIVE_BAG);
  assert.deepEqual(registry.pinCalls, [...PIN_BAG].reverse());

  // ⑥ 记录同样跨机到位：排除「只有 id 被写进文件」的假通过
  assert.ok(
    Object.values(landed.tables.workspaces).some((rec) => rec.path === A_PATH),
    'A 机新增的工作区记录没落到 B 机注册表',
  );
});
