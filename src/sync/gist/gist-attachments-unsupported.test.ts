/**
 * gist 通道的附件能力边界（计划 `docs/plans/2026-11-28-sync-attachments.md` §4 D3 / 验收 A15）。
 *
 * 判据：
 *  - 含附件（`attachments`）的 push **在写任何远端内容之前**失败：机器码
 *    `GIST_ATTACHMENTS_UNSUPPORTED_CODE`（`attachments-unsupported`），文案键
 *    `sync.gistAttachmentsUnsupported`（`src/sync/messages.ts`，zh + en 各一条）；
 *  - **报告可见**：错误是带本地化 message 的 `SyncTransportError`（路由 `writeSyncRouteError`
 *    把 message 原样放进响应体 ⇒ 用户看到的是人话，不是裸键名），且 `kind`/`code`/`retryable`
 *    可判定 —— 不是「抛了个只有栈的异常」；
 *  - **无部分写入**：`upload()` 一次请求都不发（GET 也没有）、索引 PATCH 计数 0、远端文件原样
 *    不动、连 token 都没读 ⇒ 写前失败的可证观察点；
 *  - **不静默裁剪**：同一 mock 上「不含附件」的快照照常 PATCH 一次（对照组证明上面的 0 不是空转）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { GIST_ATTACHMENTS_UNSUPPORTED_CODE, GIST_DEFAULT_FILE_PREFIX, GistTransport, GistTransportError } from './gist-transport.ts';
import type { GistRequestFn, GistResponse } from './gist-transport.ts';
import { isSyncTransportError } from '../transport.ts';
import type { SyncSnapshot } from '../transport.ts';
import type { FilesSection, SectionData, SectionId } from '../../schema/types.ts';
import type { MsgFunc } from '../../core/msg-types.ts';
import { en, zh } from '../messages.ts';
import { setEngineLocale } from '../../core/engine-locale.ts';
import { sha256Hex } from '../../utils/hashing.ts';

const GIST_ID = 'aa5a315d61ae9438b18d';
const TOKEN = 'ghp_ExampleTokenValueThatMustNeverLeak123456';
/** 要断言的文案键（与 `src/sync/messages.ts` 里的键逐字一致；A20 也会 grep 这个名字）。 */
const KEY = 'sync.gistAttachmentsUnsupported';

const MANIFEST_BASE: SyncSnapshot['manifest'] = {
  schemaVersion: 1,
  dshVersion: '1.2.3',
  platform: 'win32',
  sectionIds: ['settings', 'sessions'],
  containsSecrets: false,
};

const ATTACHMENT_BYTES = new Uint8Array([9, 8, 7, 6, 5]);

/** 附件分区的真实形态：内容寻址文件名 + 逐文件 contentHash。 */
function attachmentsSection(): FilesSection {
  const hash = sha256Hex(ATTACHMENT_BYTES);
  return {
    version: 1,
    files: [{ relativePath: `sha256/${hash}.bin`, data: ATTACHMENT_BYTES, contentHash: hash }],
  };
}

/** 明文 sections（不含附件）：配置 + 一个会话文件。 */
function plainSections(): Partial<Record<SectionId, SectionData>> {
  return {
    settings: { version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 1, secrets: [] } } },
    sessions: {
      version: 1,
      files: [{
        relativePath: 'proj/a.jsonl',
        data: new Uint8Array([1, 2, 3, 4]),
        contentHash: sha256Hex(new Uint8Array([1, 2, 3, 4])),
      }],
    },
  };
}

function sampleSnapshot(overrides: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return {
    id: 'snap-001',
    createdAt: '2026-11-28T00:00:00.000Z',
    manifest: MANIFEST_BASE,
    sections: plainSections(),
    ...overrides,
  };
}

/** 含附件的明文快照（真实形状：manifest 与 sections 都带上 attachments）。 */
function snapshotWithAttachments(): SyncSnapshot {
  return sampleSnapshot({
    manifest: { ...MANIFEST_BASE, sectionIds: ['settings', 'sessions', 'attachments'] },
    sections: { ...plainSections(), attachments: attachmentsSection() },
  });
}

/**
 * 加密快照：`sections` 整份是密文，判据只能来自 `manifest.sectionIds`（明文分区清单）。
 * 密文内部形状与本案无关，这里刻意不构造合法密文 —— 闸门绝不解析它。
 */
function encryptedSnapshotWithAttachments(): SyncSnapshot {
  const base = sampleSnapshot({ manifest: { ...MANIFEST_BASE, sectionIds: ['settings', 'sessions', 'attachments'] } });
  return { ...base, sections: { encrypted: { info: {}, data: 'AAAA' } } as unknown as SyncSnapshot['sections'] };
}

interface GistFile {
  filename?: string;
  content?: string;
  truncated?: boolean;
  size?: number;
}

interface MockCall {
  method: string;
  url: string;
  body?: string;
}

function res(status: number, bodyText: string): GistResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() { return bodyText; },
  };
}

/** 最小 gist 端点 mock：记录每次请求（含读），并统计 PATCH 次数。 */
function makeGistMock(init: { files?: Record<string, GistFile> } = {}) {
  const state = {
    files: { ...(init.files ?? {}) } as Record<string, GistFile>,
    calls: [] as MockCall[],
    patches: 0,
  };
  const request: GistRequestFn = async (method, url, options = {}) => {
    state.calls.push({ method, url, ...(options.body !== undefined ? { body: options.body } : {}) });
    const u = new URL(url);
    if (u.pathname === '/gists/' + GIST_ID) {
      if (method === 'GET') return res(200, JSON.stringify({ id: GIST_ID, files: state.files }));
      if (method === 'PATCH') {
        state.patches += 1;
        const body = JSON.parse(options.body ?? '{}') as { files?: Record<string, { content?: string } | null> };
        for (const [name, spec] of Object.entries(body.files ?? {})) {
          if (spec === null) {
            delete state.files[name];
            continue;
          }
          const content = spec.content ?? '';
          state.files[name] = { filename: name, content, size: content.length, truncated: false };
        }
        return res(200, JSON.stringify({ id: GIST_ID, files: state.files }));
      }
    }
    return res(404, '{"message":"Not Found"}');
  };
  return { state, request };
}

function makeCredentials() {
  const state = { reads: 0 };
  return {
    state,
    provider: {
      async getToken(): Promise<string> {
        state.reads += 1;
        return TOKEN;
      },
    },
  };
}

function build(mock: ReturnType<typeof makeGistMock>, msg?: MsgFunc) {
  const credentials = makeCredentials();
  const transport = new GistTransport({
    gistId: GIST_ID,
    credentials: credentials.provider,
    request: mock.request,
    indexConflictRetryDelayMs: 0,
    ...(msg !== undefined ? { msg } : {}),
  });
  return { transport, credentials };
}

/** 断言 upload() 必失败，并把错误对象取回来做细节断言。 */
async function captureFailure(transport: GistTransport, snapshot: SyncSnapshot): Promise<GistTransportError> {
  try {
    await transport.upload(snapshot);
  } catch (err) {
    if (err instanceof GistTransportError) return err;
    assert.fail('失败类型不是 GistTransportError: ' + String(err));
  }
  assert.fail('含附件的快照必须被拒绝，但 upload() 成功返回了（静默裁剪 = 违规）');
}

test('A15：含附件的 push 在写任何远端内容之前失败，且文案进报告（不是裸键名）', async () => {
  const mock = makeGistMock();
  const { transport, credentials } = build(mock);
  const before = JSON.stringify(mock.state.files);

  const err = await captureFailure(transport, snapshotWithAttachments());

  // ① 稳定机器码 + 可判定的错误分类（不是「只有 message 的裸异常」）
  assert.equal(err.code, GIST_ATTACHMENTS_UNSUPPORTED_CODE);
  assert.equal(err.kind, 'client');
  assert.equal(err.retryable, false);
  assert.ok(isSyncTransportError(err), '必须是 SyncTransportError（上层按 kind/retryable 分流）');
  assert.equal(err.name, 'GistTransportError');

  // ② 报告可见：message 是本地化句子，不是键名；连 String(err) 也带着它
  assert.equal(err.message, zh[KEY]);
  assert.notEqual(err.message, KEY);
  assert.ok(err.message.includes('附件'), '文案必须说清是附件装不下：' + err.message);
  assert.ok(String(err).includes(err.message), 'String(err) 也必须带出可读文案');
  // token 值绝不进错误消息（既有安全不变量）
  assert.ok(!err.message.includes(TOKEN));

  // ③ 无部分写入：零请求（连 GET 都没有）、零 PATCH、远端原样、token 都没读
  assert.deepEqual(mock.state.calls, [], '含附件时不允许发出任何远端请求');
  assert.equal(mock.state.patches, 0);
  assert.equal(JSON.stringify(mock.state.files), before, '远端文件必须原样不动');
  assert.equal(credentials.state.reads, 0, '失败点在 token 读取之前（写前失败的可证观察点）');
});

test('A15：加密快照（sections 是密文）同样拦在写前 —— 判据是 manifest.sectionIds', async () => {
  const mock = makeGistMock();
  const { transport, credentials } = build(mock);

  const err = await captureFailure(transport, encryptedSnapshotWithAttachments());

  assert.equal(err.code, GIST_ATTACHMENTS_UNSUPPORTED_CODE);
  assert.equal(err.message, zh[KEY]);
  assert.deepEqual(mock.state.calls, []);
  assert.equal(credentials.state.reads, 0);
});

test('A15：en 目录里也有这条文案（报告跟当前语言走，仍不是裸键名）', async () => {
  setEngineLocale('en');
  try {
    const mock = makeGistMock();
    const { transport } = build(mock);
    const err = await captureFailure(transport, snapshotWithAttachments());

    assert.equal(err.code, GIST_ATTACHMENTS_UNSUPPORTED_CODE);
    assert.equal(err.message, en[KEY]);
    assert.ok(!err.message.includes('附件'), 'en 文案不得混中文：' + err.message);
    assert.ok(/attachments/i.test(err.message), 'en 文案必须点名 attachments：' + err.message);
    assert.deepEqual(mock.state.calls, []);
  } finally {
    setEngineLocale('zh');
  }
});

test('宿主注入的翻译器缺键时仍回落成本地化文案（透过 msg 选项覆盖）', async () => {
  const mock = makeGistMock();
  // 模拟「宿主 msg 眼里没有这个键」：返回键名本身，正是 makeMsg 未知键的既有回退行为
  const hostMsg: MsgFunc = (key) => key;
  const { transport } = build(mock, hostMsg);

  const err = await captureFailure(transport, snapshotWithAttachments());

  assert.equal(err.message, zh[KEY]);
  assert.notEqual(err.message, KEY);
});

test('对照组：不含附件的快照照常写入（证明上面的零请求不是空转）', async () => {
  const mock = makeGistMock();
  const { transport, credentials } = build(mock);

  const meta = await transport.upload(sampleSnapshot());

  assert.equal(meta.id, 'snap-001');
  assert.equal(mock.state.patches, 1, '不含附件时必须真的写入');
  assert.equal(credentials.state.reads, 1);
  assert.ok(mock.state.files[`${GIST_DEFAULT_FILE_PREFIX}-snap-001.json`] !== undefined, '快照文件必须落盘');
  assert.ok(mock.state.files[`${GIST_DEFAULT_FILE_PREFIX}-index.json`] !== undefined, '索引必须落盘');
});

test('文案目录：zh / en 各一条、互不相同、en 无 CJK', () => {
  assert.equal(typeof zh[KEY], 'string');
  assert.equal(typeof en[KEY], 'string');
  assert.notEqual(zh[KEY], en[KEY]);
  assert.ok(zh[KEY].length > 10 && en[KEY].length > 10);
  assert.ok(!/[\u4e00-\u9fff]/u.test(en[KEY]), 'en 文案里不得出现汉字：' + en[KEY]);
});
