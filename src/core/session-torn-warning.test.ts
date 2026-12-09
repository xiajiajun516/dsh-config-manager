/**
 * 导入侧的撕裂可见性：包内会话日志末帧不完整时必须**说出来**，且不能因为「读不出来」而静默放行。
 *
 * 背景（与导出侧 `src/adapters/sessions/sessions.ts` 的 `guardTornSessionLogs` 配对）：
 * 导出瞬间仍在追加的日志、以及被传输截断的日志，末尾会留半帧；仓库读取侧会静默截到最后一个
 * 完整帧 —— 那半帧里的消息在对面机器上永久消失。导出侧已经会在自己产的包里修复它，所以
 * 这条告警只在「别人的包 / 老版本的包」上才可能出现，必须在点执行之前让用户看见。
 *
 * 本文件分两层：
 *   - 纯函数 `sessionTornTailWarning` 的语义（撕裂 / 未检查 / 干净 / 单元清单折叠）；
 *   - **接线**：经 Exporter → Importer.analyzeImport 后 `analysis.warnings` 里真有这一条
 *     （纯函数绿了但没接线，用户照样什么都看不到）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Exporter } from './exporter.ts';
import { Importer } from './importer.ts';
import { MemSnapshotStore, makeContext } from '../adapters/test-helpers.ts';
import { decodeZstdFrame, encodeZstdFrame, scanZstdFrames } from '../utils/zstd-frame.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { sessionTornTailWarning } from './session-analyze.ts';
import { zhMsg, type MsgFunc } from './messages.ts';
import type { ConfigAdapter, ExportSection, PlanItem } from './types.ts';
import type { FileEntry, FilesSection } from '../schema/types.ts';

/* ---------------- 素材：真实多帧 zstd 日志 ---------------- */

/** 首帧 header（单行 JSON，与真实 DSH 日志同形）。 */
function headerLine(unitId: string): string {
  return JSON.stringify({ id: unitId.replace(/^.*\//, ''), cwd: 'D:/p', version: 1 });
}

/** 确定性伪随机十六进制（zstd 压不动 ⇒ 每帧都有几百字节，截 40 字节后必然剩半帧）。 */
function pad(seed: number, length = 160): string {
  let state = (seed >>> 0) || 1;
  let out = '';
  while (out.length < length) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    out += state.toString(16).padStart(8, '0');
  }
  return out.slice(0, length);
}

/** 真实多帧日志：第 1 帧 header，其后每帧一行事件（与 DSH 的写法一致）。 */
function framedLog(unitId: string, events = 3): Uint8Array {
  const parts: Buffer[] = [Buffer.from(encodeZstdFrame(Buffer.from(headerLine(unitId) + '\n', 'utf8')))];
  for (let index = 0; index < events; index += 1) {
    const line = JSON.stringify({ type: 'message', seq: index, data: { pad: pad(index + unitId.length + 7) } });
    parts.push(Buffer.from(encodeZstdFrame(Buffer.from(line + '\n', 'utf8'))));
  }
  return Buffer.concat(parts);
}

/** 截掉末尾 40 字节 ⇒ 末帧只剩前缀（帧头 + 部分块），正是线上撕裂日志的形状。 */
function tornLog(unitId: string, drop = 40): Uint8Array {
  const bytes = framedLog(unitId);
  return bytes.slice(0, bytes.length - drop);
}

function fileEntry(relativePath: string, data: Uint8Array): FileEntry {
  return { relativePath, data, contentHash: sha256Hex(data) };
}

function sectionOf(files: FileEntry[]): FilesSection {
  return { version: 1, files };
}

/** 记录调用参数（模板本身仍走真实 zh 目录，所以返回串就是用户会看到的字）。 */
function recordingMsg(): { calls: { key: string; params?: Record<string, string | number> }[]; msg: MsgFunc } {
  const calls: { key: string; params?: Record<string, string | number> }[] = [];
  const msg: MsgFunc = (key, params) => {
    calls.push({ key, params: { ...(params ?? {}) } });
    return zhMsg(key, params);
  };
  return { calls, msg };
}

/* ---------------- ① 两个单元撕裂 + 一个完整 ---------------- */

test('① 两个单元末尾帧撕裂：点名两个单元、files=2，并说清「会被截断」', () => {
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('--proj--/s1/session.jsonl.zstd', tornLog('--proj--/s1')),
    fileEntry('--proj--/s2/session.jsonl.zstd', tornLog('--proj--/s2')),
    fileEntry('--proj--/s3/session.jsonl.zstd', framedLog('--proj--/s3')),
  ]), undefined, msg);

  assert.notEqual(warning, null, '有撕裂就必须告警');
  assert.equal(calls.length, 1, '一条事实只发一条告警');
  assert.equal(calls[0]?.key, 'import.sessionTornTail');
  assert.deepEqual(calls[0]?.params, {
    count: '2',
    files: '2',
    units: '--proj--/s1, --proj--/s2',
  }, '单元去重、按出现顺序；完整的那份不得计入');
  // 真文案（zh）必须同时说到两件事，否则用户不知道该担心什么。
  assert.match(String(warning), /末尾帧不完整/);
  assert.match(String(warning), /DSH 打开时会截断/);
  // 零值分支：没有未检查项就不许出现「另有 0 条 …」（纯噪音，且与独立句重复）。
  assert.equal(/另有 0 条/.test(String(warning)), false, '零值未检查句必须整句消失：' + String(warning));
  assert.equal(/未检查/.test(String(warning)), false, '零未检查时整串不该出现「未检查」：' + String(warning));
});

/* ---------------- ② 超限落盘条目：不读字节，只计入 unchecked ---------------- */

test('② 外部条目（超限落盘）只计入 unchecked，绝不读字节、也不当作撕裂', () => {
  const rel = '--proj--/s9/session.jsonl.zstd';
  const { calls, msg } = recordingMsg();
  // 故意给一份**真的撕裂**的字节：若实现偷看 `file.data`，这里就会多算一条撕裂。
  const warning = sessionTornTailWarning(
    sectionOf([fileEntry(rel, tornLog('--proj--/s9'))]),
    new Map([[rel, { path: 'C:/tmp/session.jsonl.zstd', size: 123 }]]),
    msg,
  );

  assert.notEqual(warning, null, '「无法判定」也是必须说出来的事实');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.key, 'import.sessionTornTailUnchecked', '零撕裂时不得借用撕裂模板（否则会以 count=0 断言撕裂）');
  assert.deepEqual(calls[0]?.params, { unchecked: '1' }, 'count/files 根本不出现 ⇒ 它没被算进撕裂单元');
  assert.equal(/末尾帧不完整/.test(String(warning)), false, '未检查 ≠ 撕裂');
  // AT-5：`unchecked` 计的是**日志文件数**（同一单元两个 0 字节日志 = 1 个会话 2 个文件），
  // 措辞必须说「条日志文件」，否则用户会把文件数读成会话数。
  assert.match(String(warning), /1 条日志文件未检查末尾帧/);
  assert.equal(/条会话/.test(String(warning)), false, '不许把文件数说成会话数：' + String(warning));
});

/* ---------------- ③ 干净包 → null；negative control ---------------- */

test('③ 全部完整 → null；把其中一份截断后必须非 null（negative control）', () => {
  const relA = '--proj--/s1/session.jsonl.zstd';
  const relB = '--proj--/s2/session.jsonl.zstd';
  const healthy = sectionOf([fileEntry(relA, framedLog('--proj--/s1')), fileEntry(relB, framedLog('--proj--/s2'))]);
  assert.equal(sessionTornTailWarning(healthy, undefined, zhMsg), null, '干净包不能多出一行噪音');
  assert.equal(sessionTornTailWarning(undefined, undefined, zhMsg), null, '没有 sessions 分区也不许编造');

  const { calls, msg } = recordingMsg();
  const broken = sectionOf([fileEntry(relA, tornLog('--proj--/s1')), fileEntry(relB, framedLog('--proj--/s2'))]);
  const warning = sessionTornTailWarning(broken, undefined, msg);
  assert.notEqual(warning, null, 'negative control：同一批字节截断后必须报警（否则上面那条 null 毫无意义）');
  assert.equal(calls[0]?.params?.files, '1');
});

/* ---------------- ②b 撕裂 + 未检查同时存在：未检查句只在真的有时才拼 ---------------- */

test('②b 同时有撕裂与未检查项：撕裂句 + 未检查尾句各司其职', () => {
  const tornRel = '--proj--/s1/session.jsonl.zstd';
  const externalRel = '--proj--/s9/session.jsonl.zstd';
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(
    sectionOf([
      fileEntry(tornRel, tornLog('--proj--/s1')),
      fileEntry(externalRel, new Uint8Array(0)),
    ]),
    new Map([[externalRel, { path: 'C:/tmp/x', size: 9 }]]),
    msg,
  );

  assert.notEqual(warning, null);
  assert.deepEqual(calls.map((call) => call.key), [
    'import.sessionTornTail', 'import.sessionTornTailUncheckedSuffix',
  ], '撕裂本体与未检查尾句各一条，顺序固定');
  assert.deepEqual(calls[0]?.params, { count: '1', files: '1', units: '--proj--/s1' });
  assert.deepEqual(calls[1]?.params, { unchecked: '1' });
  // AT-5：尾句同样以「日志文件」计量（unchecked 是文件数），不得写成「条会话」。
  assert.match(String(warning), /另有 1 条超限\/无法判定的日志文件未检查/);
  assert.equal(/条会话/.test(String(warning)), false, String(warning));
});

/* ---------------- ④ 帧头损坏：不得静默 null ---------------- */

test('④ 帧头被破坏（读不出）→ unchecked>0 且必须非 null，绝不静默当作「没撕裂」', () => {
  const broken = new Uint8Array(framedLog('--proj--/s4'));
  broken[0] = 0x00; // 魔数被打掉 ⇒ scanZstdFrames 抛错
  assert.throws(() => scanZstdFrames(broken), /corrupt Zstandard stream/, '前提：这确实是「读不出」的字节');

  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([fileEntry('--proj--/s4/session.jsonl.zstd', broken)]), undefined, msg);
  assert.notEqual(warning, null, '无法判定必须说出来');
  assert.equal(calls[0]?.key, 'import.sessionTornTailUnchecked');
  assert.ok(Number(calls[0]?.params?.unchecked) > 0, '未检查计数必须 > 0：' + JSON.stringify(calls[0]?.params));
});

/* ---------------- ⑤ 开销：只走帧头，不解压 ---------------- */

test('⑤ ~20 MB 健康多帧日志：只走帧头（不解压任何块），且不因「读不出」变成告警', () => {
  // 一份 ~48 KB 的难压缩载荷编成一帧，然后原样拼 20 MB —— 每帧独立、帧头合法、内容完整。
  const payload = Buffer.from(JSON.stringify({ type: 'turn/step', seq: 0, data: { pad: pad(424242, 48_000) } }) + '\n', 'utf8');
  const oneFrame = Buffer.from(encodeZstdFrame(payload));
  const frames = Math.ceil((20 * 1024 * 1024) / oneFrame.length);
  const big = Buffer.concat(Array.from({ length: frames }, () => oneFrame));
  assert.ok(big.length >= 20 * 1024 * 1024, '素材要够大：' + String(big.length));

  // 「不 decode」的可执行证据（ESM 命名空间不可写 ⇒ mock.method 拦不住实现里的静态 import；
  // 这里改用更强的结构性证据）：把所有帧的**内容校验和**改掉 —— 帧结构完全不变，
  // scanZstdFrames 照样成功，而 decodeZstdFrame 必然抛错。
  // 于是：本函数若解压过任何一帧，就会掉进 catch 变成非 null；它返回 null 就证明一帧都没解压。
  const scan = scanZstdFrames(big);
  assert.equal(scan.tornStart, undefined, '素材本身必须是完整的（否则这条测试没意义）');
  const corrupt = Buffer.from(big);
  for (const frame of scan.frames) {
    const at = frame.end - 1;
    corrupt[at] = (corrupt[at] ?? 0) ^ 0xff;
  }
  const first = scan.frames[0]!;
  assert.doesNotThrow(() => decodeZstdFrame(big.subarray(first.start, first.end)), '前提：未改的帧能正常解压');
  assert.throws(
    () => decodeZstdFrame(corrupt.subarray(first.start, first.end)),
    /./,
    '前提：改了校验和的帧解压必失败（所以「解压过」一定看得出来）',
  );
  assert.equal(scanZstdFrames(corrupt).tornStart, undefined, '改校验和不影响帧结构');

  const started = performance.now();
  const warning = sessionTornTailWarning(
    sectionOf([fileEntry('--proj--/big/session.jsonl.zstd', corrupt)]),
    undefined,
    zhMsg,
  );
  const elapsed = performance.now() - started;
  assert.equal(warning, null, '帧结构完整 ⇒ 无告警；若实现解压过就会变成 unchecked');
  assert.ok(elapsed < 200, `扫描 ${(corrupt.length / 1024 / 1024).toFixed(1)} MB / ${String(scan.frames.length)} 帧耗时 ${elapsed.toFixed(1)} ms`);
});

/* ---------------- 单元清单折叠：最多点名 3 个 ---------------- */

test('单元清单最多点名 3 个，其余折成 (+ N)', () => {
  const files = Array.from({ length: 5 }, (_, index) => {
    const unit = `--proj--/u${String(index + 1)}`;
    return fileEntry(`${unit}/session.jsonl.zstd`, tornLog(unit));
  });
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf(files), undefined, msg);
  assert.notEqual(warning, null);
  assert.deepEqual(calls[0]?.params, {
    count: '5',
    files: '5',
    units: '--proj--/u1, --proj--/u2, --proj--/u3 (+ 2)',
  });
});

/* ---------------- ⑦ 反斜杠路径：折成 POSIX 再判，别静默漏判 ---------------- */

test('⑦ 反斜杠 relativePath 也要判撕裂，单元名归一成 POSIX', () => {
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('--proj--\\s1\\session.jsonl.zstd', tornLog('--proj--/s1')),
  ]), undefined, msg);

  assert.notEqual(warning, null, 'Windows 侧写法的会话日志不能被静默漏判');
  assert.equal(calls[0]?.key, 'import.sessionTornTail');
  assert.deepEqual(calls[0]?.params, { count: '1', files: '1', units: '--proj--/s1' }, '单元名必须是 POSIX 形态');
});

test('⑦b 外部条目仍用**原样** key 命中（归一值只用于文件名判断与单元名）', () => {
  const rel = '--proj--\\s9\\session.jsonl.zstd';
  const { calls, msg } = recordingMsg();
  // 故意给撕裂字节：若实现拿归一后的 key 查表，就会查不到而掉进 scan 分支，这里便会变成撕裂告警。
  const warning = sessionTornTailWarning(
    sectionOf([fileEntry(rel, tornLog('--proj--/s9'))]),
    new Map([[rel, { path: 'C:/tmp/y', size: 12 }]]),
    msg,
  );

  assert.notEqual(warning, null);
  assert.equal(calls[0]?.key, 'import.sessionTornTailUnchecked', '原样 key 命中 ⇒ 只计入未检查');
  assert.deepEqual(calls[0]?.params, { unchecked: '1' });
});

/* ---------------- ⑥ 接线：经 analyzeImport 的 warnings ---------------- */

function sessionsStub(log: Uint8Array): ConfigAdapter {
  return {
    id: 'sessions',
    displayName: 'Sessions',
    defaultIncluded: false,
    portability: 'deviceSpecific',
    async export(): Promise<ExportSection> {
      return {
        sectionId: 'sessions',
        data: { version: 1, files: [{ relativePath: '--proj--/s1/session.jsonl.zstd', contentHash: sha256Hex(log), data: log }] },
        counts: { files: 1 },
        warnings: [],
      };
    },
    async validate(): Promise<{ valid: boolean; issues: [] }> { return { valid: true, issues: [] }; },
    async analyzeImport(): Promise<PlanItem[]> { return []; },
    async applyItem() { return { ok: true }; },
  } as unknown as ConfigAdapter;
}

function workspacesStub(): ConfigAdapter {
  return {
    id: 'workspaces',
    displayName: 'Workspaces',
    defaultIncluded: true,
    portability: 'platformSpecific',
    async export(): Promise<ExportSection> {
      return { sectionId: 'workspaces', data: { version: 1, workspaces: [] }, counts: {}, warnings: [] };
    },
    async validate(): Promise<{ valid: boolean; issues: [] }> { return { valid: true, issues: [] }; },
    async analyzeImport(): Promise<PlanItem[]> { return []; },
    async applyItem() { return { ok: true }; },
  } as unknown as ConfigAdapter;
}

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-torn-tail-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function analyzePack(dir: string, log: Uint8Array): Promise<string[]> {
  const adapters = [workspacesStub(), sessionsStub(log)];
  const zipPath = path.join(dir, 'bundle.zip');
  const only = adapters.map((adapter) => adapter.id);
  const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
  await new Exporter({ ctx: src, adapters, now: () => new Date('2026-09-22T00:00:00.000Z') })
    .export({ includeSecrets: false, only, outPath: zipPath });
  const dst = makeContext('win32', 'C:/dst-home/.dsh', 'web');
  const importer = new Importer({ ctx: dst, adapters, snapshotStore: new MemSnapshotStore() });
  return (await importer.analyzeImport(zipPath)).warnings;
}

test('⑥ 接线：包内会话日志撕裂 → analysis.warnings 里出现这条告警', async () => {
  await withTmp(async (dir) => {
    const warnings = await analyzePack(dir, tornLog('--proj--/s1'));
    assert.ok(
      warnings.some((line) => /末尾帧不完整/.test(line) && /--proj--\/s1/.test(line)),
      '分析阶段就必须说清哪个会话会被截断：' + JSON.stringify(warnings),
    );
  });
});

test('⑥ 反面对照：同一份日志不截断 → 分析结果里没有这条告警', async () => {
  await withTmp(async (dir) => {
    const warnings = await analyzePack(dir, framedLog('--proj--/s1'));
    assert.equal(
      warnings.some((line) => /末尾帧不完整/.test(line)),
      false,
      '健康包不许报警：' + JSON.stringify(warnings),
    );
  });
});

/* ---------------- ADV-4：不足一个魔数的输入，两个方向都不许猜 ---------------- */

test('⑧ 0 字节：不猜「健康」（scan 会返回空帧表）也不猜「撕裂」，归入未检查', () => {
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('--proj--/s1/session.jsonl.zstd', new Uint8Array(0)),
  ]), undefined, msg);

  assert.notEqual(warning, null, '0 字节既判不了健康也判不了撕裂，必须说出来');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.key, 'import.sessionTornTailUnchecked');
  assert.deepEqual(calls[0]?.params, { unchecked: '1' });
  assert.equal(/末尾帧不完整/.test(String(warning)), false, '「不是 zstd」不等于「帧尾被截」：' + String(warning));
});

test('⑨ 2 字节（半个魔数）：scan 会给 tornStart=0，但那是误判 ⇒ 只计入未检查', () => {
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('--proj--/s2/session.jsonl.zstd', Uint8Array.from([0x28, 0xb5])),
  ]), undefined, msg);

  assert.notEqual(warning, null);
  assert.equal(calls[0]?.key, 'import.sessionTornTailUnchecked', '半个魔数不得被当成撕裂');
  assert.deepEqual(calls[0]?.params, { unchecked: '1' });
  assert.equal(/末尾帧不完整/.test(String(warning)), false, String(warning));
});

test('⑨b 4+ 字节但没有帧结构（明文 session.jsonl）走抛错分支，与「<4 字节」是两条独立路径', () => {
  const { calls, msg } = recordingMsg();
  const plain = Buffer.from('{"id":"s1","cwd":"D:/p"}\n'.repeat(3), 'utf8');
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('--proj--/s3/session.jsonl', plain),
  ]), undefined, msg);

  assert.notEqual(warning, null);
  assert.equal(calls[0]?.key, 'import.sessionTornTailUnchecked');
  assert.deepEqual(calls[0]?.params, { unchecked: '1' }, '明文同样只算「未检查」，绝不猜撕裂');
  assert.equal(/末尾帧不完整/.test(String(warning)), false, String(warning));
});

/* ---------------- ADV-5：文案的 count/files 与单元名都不得误导 ---------------- */

test('⑩ 同一单元两个日志文件各撕裂一次：count= 单元数、files= 文件数，句子自洽', () => {
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('--proj--/sX/session.jsonl.zstd', tornLog('--proj--/sX')),
    fileEntry('--proj--/sX/session.abc.jsonl.zstd', tornLog('--proj--/sX')),
  ]), undefined, msg);

  assert.notEqual(warning, null);
  assert.deepEqual(calls[0]?.params, { count: '1', files: '2', units: '--proj--/sX' });
  const text = String(warning);
  // 「有 1 个会话单元…（共 2 个日志文件）」——两个数字各自带单位，不再读成「1 个会话 2 个文件」的矛盾。
  assert.match(text, /1 个会话单元的日志末尾帧不完整/);
  assert.match(text, /共 2 个日志文件/);
});

test('⑪ 穿越段与换行不得进文案：单元名按白名单折叠，输出无 `..`、无换行', () => {
  const { calls, msg } = recordingMsg();
  const warning = sessionTornTailWarning(sectionOf([
    fileEntry('../../session.jsonl.zstd', tornLog('../../')),
    fileEntry('--proj--/s\n1/session.jsonl.zstd', tornLog('--proj--/s1')),
  ]), undefined, msg);

  assert.notEqual(warning, null);
  const text = String(warning);
  assert.equal(text.includes('..'), false, '穿越语义不许原样进文案：' + JSON.stringify(text));
  assert.equal(/[\r\n]/.test(text), false, '行名里的换行不许把告警切成两行：' + JSON.stringify(text));
  assert.deepEqual(calls[0]?.params, { count: '2', files: '2', units: '_/_, --proj--/s_1' });
});
