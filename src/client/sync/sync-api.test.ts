/**
 * m-sync-ui：SyncApi（/api/dsh-config-manager/sync/*）请求契约测试。
 * 用全局 fetch mock 验证 status/push/pull 的路径/方法/请求体与响应解析（含 4xx 错误映射）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ConfigManagerApiError } from '../api.ts';
import {
  SYNC_API, SYNC_WEBDAV_CREDENTIAL_REF, SyncApi, describeSyncScope, describeWorkdirBusy, isWorkdirBusyError,
  unlandedRoundsOf, workdirBusyFromStatus, type WorkdirLockInfo,
} from './sync-api.ts';
import { SYNC_V2_API } from '../common/infra/routes.ts';
import { namespaceMigrationErrorKind } from '../../ui/sync-namespace/model.ts';
import { zhUiT } from '../../ui/i18n.ts';
import { en as syncEn, zh as syncZh, type SyncKey } from './sync-locales.ts';
import { evaluateBaselineStaleness } from '../../sync/baseline/staleness.ts';

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function installFetchMock(handler: (call: FetchCall) => Response): void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    return handler({ url: String(input), init });
  }) as typeof fetch;
  test.after(() => {
    globalThis.fetch = original;
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** 仓库选择器用例共用的宿主投影（与 src/market/github-repos.ts 的 GitHubRepoSummary 同构）。 */
const REPO_SUMMARY = {
  fullName: 'xiaojun/dsh-configs',
  htmlUrl: 'https://github.com/xiaojun/dsh-configs',
  cloneUrl: 'https://github.com/xiaojun/dsh-configs.git',
  defaultBranch: 'main',
  private: true,
  fork: false,
  pushedAt: '2026-09-30T10:00:00Z',
  updatedAt: '2026-09-30T11:00:00Z',
};

test('S-01 api.status()：GET 到 /sync/status，解析配置/凭据/上次同步', async () => {
  const body = {
    ok: true, configured: true, repoUrl: 'https://github.com/u/r.git',
    credentialConfigured: true, credentialWritable: true,
    lastSyncAt: '2026-08-16T10:30:00.000Z', sectionCount: 3,
    transport: { type: 'git', ref: 'main' },
  };
  let called: FetchCall | null = null;
  installFetchMock((call) => {
    called = call;
    return jsonResponse(200, body);
  });
  // 经读取函数解除闭包赋值导致的 CFA 窄化（called 在回调内赋值，外部保持 null 窄化）
  const lastCall = (): FetchCall | null => called;

  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.configured, true);
  assert.equal(result.repoUrl, 'https://github.com/u/r.git');
  assert.equal(result.credentialConfigured, true);
  assert.equal(lastCall()?.url, SYNC_API.status);
  assert.equal(lastCall()?.init?.method, undefined, 'GET 不设 method');
});

test('S-02 api.push()：POST /sync/push，请求体携带 repoUrl/token', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, snapshotId: 'sync-1', sections: ['settings'], warnings: [] });
  });

  const api = new SyncApi(zhUiT);
  const result = await api.push({ repoUrl: 'https://github.com/u/r.git', token: 'ghp_secret' });
  assert.equal(result.ok, true);
  assert.equal(result.snapshotId, 'sync-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, SYNC_API.push);
  assert.equal(calls[0]?.init?.method, 'POST');
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['repoUrl'], 'https://github.com/u/r.git');
  assert.equal(sent['token'], 'ghp_secret');
  assert.equal(sent['gitBin'], undefined);
});

test('S-04 错误映射：4xx 携带 error → ConfigManagerApiError', async () => {
  installFetchMock(() => jsonResponse(400, { error: 'repoUrl is required' }));
  const api = new SyncApi(zhUiT);
  await assert.rejects(api.push({ repoUrl: '' }), (err: unknown) => {
    assert.ok(err instanceof ConfigManagerApiError);
    assert.match(err.message, /repoUrl is required/);
    return true;
  });
});

test('S-05 接口路径未命中：404（非 JSON 体）→ 提示请求前缀而不是「插件未挂载」（issue #108）', async () => {
  // 网关对未知路径回 HTML 404：这是「前缀没转发到插件」，不是「插件没装」
  installFetchMock(() => new Response('Not Found', { status: 404 }));
  const api = new SyncApi(zhUiT);
  await assert.rejects(api.status(), (err: unknown) => {
    assert.ok(err instanceof ConfigManagerApiError);
    assert.match(err.message, /接口路径未命中/);
    assert.match(err.message, /\/api\/dsh-config-manager/);
    assert.doesNotMatch(err.message, /未挂载/);
    return true;
  });
});

/* ------------------------------------------------ GitHub OAuth device flow 契约 */

test('S-06 api.githubStart()：POST /sync/github/start，解析 flowId/userCode/授权页', async () => {
  const body = {
    flowId: 'flow-1', userCode: 'ABCD-EFGH',
    verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5,
  };
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, body);
  });

  const api = new SyncApi(zhUiT);
  const result = await api.githubStart();
  assert.equal(result.flowId, 'flow-1');
  assert.equal(result.userCode, 'ABCD-EFGH');
  assert.equal(result.verificationUri, 'https://github.com/login/device');
  assert.equal(calls[0]?.url, SYNC_API.githubStart);
  assert.equal(calls[0]?.init?.method, 'POST');
});

test('S-07 api.githubPoll()：POST /sync/github/poll 携带 flowId；pending 透传 pollDelayMs', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { status: 'pending', pollDelayMs: 5000 });
  });

  const api = new SyncApi(zhUiT);
  const result = await api.githubPoll('flow-1');
  assert.equal(result.status, 'pending');
  assert.equal(result.pollDelayMs, 5000);
  assert.equal(calls[0]?.url, SYNC_API.githubPoll);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['flowId'], 'flow-1');
});

test('S-08 api.githubPoll() 成功 → 响应只含状态，token 永不回传', async () => {
  installFetchMock(() => jsonResponse(200, { status: 'success', credentialConfigured: true }));
  const api = new SyncApi(zhUiT);
  const result = await api.githubPoll('flow-1');
  assert.equal(result.status, 'success');
  assert.equal(result.credentialConfigured, true);
  assert.equal('accessToken' in result, false, '响应契约不得携带 access token 字段');
  assert.equal('token' in result, false);
});

test('S-09 api.githubCancel()：POST /sync/github/cancel 携带 flowId', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true });
  });
  const api = new SyncApi(zhUiT);
  const result = await api.githubCancel('flow-1');
  assert.equal(result.ok, true);
  assert.equal(calls[0]?.url, SYNC_API.githubCancel);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['flowId'], 'flow-1');
});

/* ------------------------------------------------ 一键同步（方案 A）端点契约 */

test('S-10 api.snapshotsList()：POST /sync/snapshots-list，解析倒序快照列表 + currentSnapshotId', async () => {
  const body = {
    ok: true,
    snapshots: [
      { id: 'sync-2', createdAt: '2026-08-17T10:00:00.000Z', sectionCount: 3, platform: 'darwin', dshVersion: '1.0.0' },
      { id: 'sync-1', createdAt: '2026-08-16T10:00:00.000Z', sectionCount: 2, platform: 'darwin', dshVersion: '1.0.0' },
    ],
    currentSnapshotId: 'sync-1',
  };
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, body);
  });
  const api = new SyncApi(zhUiT);
  const result = await api.snapshotsList({ repoUrl: 'https://github.com/u/r.git' });
  assert.equal(result.ok, true);
  assert.equal(result.snapshots.length, 2);
  assert.equal(result.snapshots[0]?.id, 'sync-2');
  assert.equal(result.currentSnapshotId, 'sync-1');
  assert.equal(calls[0]?.url, SYNC_API.snapshotsList);
  assert.equal(calls[0]?.init?.method, 'POST');
});

test('S-11 api.sync()：POST /sync/sync，请求体携带 snapshotId；响应含 items/needsReview/compatibility', async () => {
  const body = {
    ok: true,
    syncSessionId: 'sess-1',
    snapshotId: 'sync-3',
    items: [{ itemId: 'settings:a', adapter: 'settings', kind: 'Update', description: '更新', severity: 'info', defaultAdopt: true, adopt: true }],
    needsReview: false,
    compatibility: 'good',
  };
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, body);
  });
  const api = new SyncApi(zhUiT);
  const result = await api.sync({ repoUrl: 'https://github.com/u/r.git', snapshotId: 'sync-3' });
  assert.equal(result.syncSessionId, 'sess-1');
  assert.equal(result.items.length, 1);
  assert.equal(result.compatibility, 'good');
  assert.equal(calls[0]?.url, SYNC_API.sync);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['snapshotId'], 'sync-3');
});

test('S-12 api.applyItems()：POST /sync/apply-items，携带 adoptions（含 Conflict resolution）', async () => {
  const body = {
    ok: true, applied: ['settings'], skipped: ['plugin:x'], needsRestart: false,
    warnings: [], restoreId: 'rest-1', rolledBack: false, failed: [], result: {},
  };
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, body);
  });
  const api = new SyncApi(zhUiT);
  const result = await api.applyItems({
    syncSessionId: 'sess-1',
    adoptions: [
      { itemId: 'settings:a', adopt: true },
      { itemId: 'plugin:x', adopt: true, resolution: 'useRemote' },
    ],
  });
  assert.equal(result.applied[0], 'settings');
  assert.equal(result.restoreId, 'rest-1');
  assert.equal(calls[0]?.url, SYNC_API.applyItems);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['syncSessionId'], 'sess-1');
  const adoptions = sent['adoptions'] as Array<Record<string, unknown>>;
  assert.equal(adoptions[1]?.['resolution'], 'useRemote');
});

test('S-13 api.cancel()：POST /sync/cancel 携带 syncSessionId', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true });
  });
  const api = new SyncApi(zhUiT);
  const result = await api.cancel('sess-1');
  assert.equal(result.ok, true);
  assert.equal(calls[0]?.url, SYNC_API.cancel);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['syncSessionId'], 'sess-1');
});

/* ------------------------------------------------ 自动同步端点契约 */

test('S-14 api.autosyncStatus()：GET /sync/autosync 返回 { git, webdav }，按通道取状态', async () => {
  const body = {
    git: {
      enabled: true, interval: '30m', lastRunAt: '2026-08-17T10:00:00.000Z',
      lastRunStatus: 'success', consecutiveFailures: 0, elapsedMs: 60000,
    },
    webdav: { enabled: false, interval: '30m', consecutiveFailures: 0, elapsedMs: -1 },
  };
  let called: FetchCall | null = null;
  installFetchMock((call) => {
    called = call;
    return jsonResponse(200, body);
  });
  const lastCall = (): FetchCall | null => called;
  const api = new SyncApi(zhUiT);
  const result = await api.autosyncStatus('git');
  assert.equal(result.enabled, true);
  assert.equal(result.interval, '30m');
  assert.equal(result.consecutiveFailures, 0);
  assert.equal(result.elapsedMs, 60000);
  assert.equal(lastCall()?.url, SYNC_API.autosync);
  // 全量返回：webdav 通道独立
  const all = await api.autosyncStatusAll();
  assert.equal(all.git.enabled, true);
  assert.equal(all.webdav.enabled, false, 'webdav 通道自动同步独立');
});

test('S-15 api.autosyncUpdate()：POST /sync/autosync，请求体携带 transport + enabled/interval', async () => {
  const body = {
    enabled: true, interval: '60m', consecutiveFailures: 0, elapsedMs: -1,
  };
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, body);
  });
  const api = new SyncApi(zhUiT);
  const result = await api.autosyncUpdate({ transport: 'webdav', enabled: true, interval: '60m' });
  assert.equal(result.enabled, true);
  assert.equal(result.interval, '60m');
  assert.equal(calls[0]?.url, SYNC_API.autosync);
  assert.equal(calls[0]?.init?.method, 'POST');
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['transport'], 'webdav', '按通道写入 autosync 配置');
  assert.equal(sent['enabled'], true);
  assert.equal(sent['interval'], '60m');
});

test('S-16 api.history()：GET /sync/history，解析 { entries }（含 autosync 记录）', async () => {
  const body = {
    entries: [
      { id: 'sync-1', createdAt: '2026-08-17T10:00:00.000Z', kind: 'apply', sectionCount: 3, reviewCount: 0 },
      {
        id: '2026-08-17T09:00:00.000Z', createdAt: '2026-08-17T09:00:00.000Z', kind: 'autosync',
        autosync: {
          direction: 'both', status: 'skipped', skipReason: 'conflict',
          conflictedSections: ['settings'], failureCountAtRun: 0, createdAt: '2026-08-17T09:00:00.000Z',
        },
      },
    ],
  };
  installFetchMock(() => jsonResponse(200, body));
  const api = new SyncApi(zhUiT);
  const result = await api.history();
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0]?.kind, 'apply');
  assert.equal(result.entries[1]?.kind, 'autosync');
  assert.deepEqual(result.entries[1]?.autosync?.conflictedSections, ['settings']);
});

/* ------------------------------------------------ WebDAV 通道契约 */

test('S-17 WebDAV 密码凭据引用名常量存在', () => {
  assert.equal(SYNC_WEBDAV_CREDENTIAL_REF, 'DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD');
});

test('S-18 api.status()：webdav 通道 → 解析 webdav 配置状态（url/username/usernameConfigured/passwordConfigured，无 secret 值）', async () => {
  const body = {
    ok: true, configured: true, credentialConfigured: false, credentialWritable: true,
    webdav: {
      url: 'https://dav.example.com/dav/config', username: 'alice', usernameConfigured: true, passwordConfigured: true,
    },
    lastSyncAt: '2026-08-16T10:30:00.000Z', sectionCount: 2,
    transport: { type: 'webdav', ref: 'https://dav.example.com/dav/config' },
  };
  let called: FetchCall | null = null;
  installFetchMock((call) => {
    called = call;
    return jsonResponse(200, body);
  });
  const lastCall = (): FetchCall | null => called;
  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.webdav?.url, 'https://dav.example.com/dav/config');
  assert.equal(result.webdav?.username, 'alice', 'status 可回传 username 值（非敏感，供表单回填）');
  assert.equal(result.webdav?.usernameConfigured, true);
  assert.equal(result.webdav?.passwordConfigured, true);
  assert.equal('password' in (result.webdav ?? {}), false, 'status 契约不得携带 webdav 密码值');
  assert.equal(lastCall()?.url, SYNC_API.status);
});

test('S-19 api.push()：transport=webdav → 请求体携带顶层扁平 url/username/password（不携带 git 字段）', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, snapshotId: 'sync-w1', sections: [], warnings: [] });
  });
  const api = new SyncApi(zhUiT);
  const result = await api.push({
    transport: 'webdav',
    url: 'https://dav.example.com/dav/config', username: 'alice', password: 'secret-pass',
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, SYNC_API.push);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['transport'], 'webdav');
  assert.equal(sent['url'], 'https://dav.example.com/dav/config', 'webdav url 应处于请求体顶层（flat）');
  assert.equal(sent['username'], 'alice', 'webdav username 应处于请求体顶层（flat）');
  assert.equal(sent['password'], 'secret-pass', 'webdav password 应处于请求体顶层（flat）');
  assert.equal(sent['webdav'], undefined, '不应再嵌套 webdav 对象');
  assert.equal(sent['repoUrl'], undefined, 'webdav 通道不应携带 git repoUrl');
});

test('S-21 git 通道缺省：不带 transport → 请求体仍只含 git 字段（向后兼容）', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, snapshotId: 'sync-1', sections: [], warnings: [] });
  });
  const api = new SyncApi(zhUiT);
  await api.push({ repoUrl: 'https://github.com/u/r.git', token: 't' });
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['transport'], undefined, '缺省不声明 transport（Host 视为 git）');
  assert.equal(sent['repoUrl'], 'https://github.com/u/r.git');
  assert.equal(sent['webdav'], undefined);
});

test('S-22 api.push()：高级（自定义导出）模式 → 请求体携带 sections；缺省不携带', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, snapshotId: 'sync-sel', sections: ['settings'], warnings: [] });
  });
  const api = new SyncApi(zhUiT);
  // 高级模式：传勾选分区
  await api.push({ repoUrl: 'https://github.com/u/r.git', sections: ['settings', 'skills'] });
  assert.equal(calls.length, 1);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.deepEqual(sent['sections'], ['settings', 'skills'], '高级模式应携带 sections');

  // 默认模式：不传 sections（undefined → 全量推荐分区）
  const calls2: FetchCall[] = [];
  installFetchMock((call) => {
    calls2.push(call);
    return jsonResponse(200, { ok: true, snapshotId: 'sync-def', sections: ['settings'], warnings: [] });
  });
  await api.push({ repoUrl: 'https://github.com/u/r.git' });
  const sent2 = JSON.parse(String(calls2[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent2['sections'], undefined, '默认模式不应携带 sections');
});

test('S-23 api.status()：解析 syncSections（可同步分区目录，无 secret 值）', async () => {
  const body = {
    ok: true, configured: true, credentialConfigured: true, credentialWritable: true, sectionCount: 4,
    syncSections: [
      { id: 'settings', displayName: 'Settings', portability: 'portable', defaultIncluded: true },
      { id: 'skills', displayName: 'Skills', portability: 'portable', defaultIncluded: true },
    ],
  };
  let called: FetchCall | null = null;
  installFetchMock((call) => {
    called = call;
    return jsonResponse(200, body);
  });
  const lastCall = (): FetchCall | null => called;
  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.syncSections?.length, 2);
  assert.equal(result.syncSections?.[0]?.id, 'settings');
  assert.equal(result.syncSections?.[1]?.portability, 'portable');
  assert.equal(lastCall()?.url, SYNC_API.status);
});

test('S-24 api.status()：解析 syncSelection（持久化分区选择，UI 回填用）', async () => {
  const body = {
    ok: true, configured: true, credentialConfigured: true, credentialWritable: true, sectionCount: 2,
    syncSelection: { mode: 'advanced', sections: ['settings', 'skills'] },
  };
  let called: FetchCall | null = null;
  installFetchMock((call) => {
    called = call;
    return jsonResponse(200, body);
  });
  const lastCall = (): FetchCall | null => called;
  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.syncSelection?.mode, 'advanced');
  assert.deepEqual(result.syncSelection?.sections, ['settings', 'skills']);
  assert.equal(lastCall()?.url, SYNC_API.status);
});

test('S-25 api.saveSelection()：POST /sync/selection 携带 transport + mode + sections（持久化到 Host）', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, transport: 'webdav', mode: 'advanced', sections: ['settings', 'skills'] });
  });
  const api = new SyncApi(zhUiT);
  const result = await api.saveSelection({ transport: 'webdav', mode: 'advanced', sections: ['settings', 'skills'] });
  assert.equal(result.mode, 'advanced');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, SYNC_API.selection);
  assert.equal(calls[0]?.init?.method, 'POST');
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['transport'], 'webdav', '按通道写入分区选择');
  assert.equal(sent['mode'], 'advanced');
  assert.deepEqual(sent['sections'], ['settings', 'skills']);
});

test('S-26 api.push()：加密快照 → 请求体携带 encrypt/encryptPassword/includeSecrets', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, snapshotId: 'sync-enc', sections: ['settings'], warnings: [] });
  });
  const api = new SyncApi(zhUiT);
  await api.push({
    repoUrl: 'https://github.com/u/r.git',
    encrypt: true,
    encryptPassword: 'pw-12345678',
    includeSecrets: true,
  });
  assert.equal(calls.length, 1);
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['encrypt'], true);
  assert.equal(sent['encryptPassword'], 'pw-12345678');
  assert.equal(sent['includeSecrets'], true);
});

test('S-28 api.status()：syncSelection 含 encrypt/includeSecrets 开关（UI 回填）', async () => {
  const body = {
    ok: true, configured: true, credentialConfigured: true, credentialWritable: true, sectionCount: 2,
    syncSelection: { mode: 'advanced', sections: ['settings'], encrypt: true, includeSecrets: true },
  };
  installFetchMock(() => jsonResponse(200, body));
  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.syncSelection?.encrypt, true);
  assert.equal(result.syncSelection?.includeSecrets, true);
});

test('S-28b api.status()：syncSelectionByChannel / autosyncByChannel 按通道独立解析（子 tab UI 回填）', async () => {
  const body = {
    ok: true, configured: true, credentialConfigured: true, credentialWritable: true, sectionCount: 2,
    syncSelectionByChannel: {
      git: { mode: 'default', sections: [], encrypt: false, includeSecrets: false },
      webdav: { mode: 'advanced', sections: ['settings'], encrypt: true, includeSecrets: true },
    },
    autosyncByChannel: {
      git: { enabled: true, interval: '30m', consecutiveFailures: 0, elapsedMs: 60000 },
      webdav: { enabled: false, interval: '5m', consecutiveFailures: 0, elapsedMs: -1 },
    },
  };
  installFetchMock(() => jsonResponse(200, body));
  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.syncSelectionByChannel?.git.mode, 'default', 'git 通道选择独立');
  assert.equal(result.syncSelectionByChannel?.webdav.mode, 'advanced');
  assert.equal(result.syncSelectionByChannel?.webdav.encrypt, true);
  assert.equal(result.autosyncByChannel?.git.enabled, true, 'git 通道自动同步独立');
  assert.equal(result.autosyncByChannel?.webdav.enabled, false);
  assert.equal(result.autosyncByChannel?.webdav.interval, '5m');
});

test('S-29 api.saveUiPrefs()：POST /sync/ui-prefs 携带 lastSyncChannel（磁盘持久化）', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call);
    return jsonResponse(200, { ok: true, lastSyncChannel: 'webdav' });
  });
  const api = new SyncApi(zhUiT);
  const result = await api.saveUiPrefs({ lastSyncChannel: 'webdav' });
  assert.equal(result.lastSyncChannel, 'webdav');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, SYNC_API.uiPrefs);
  assert.equal(calls[0]?.init?.method, 'POST');
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>;
  assert.equal(sent['lastSyncChannel'], 'webdav');
});

test('S-30 api.status()：lastSyncChannel 回填（磁盘 ui-prefs；UI 通道回填权威来源）', async () => {
  const body = {
    ok: true, configured: true, credentialConfigured: true, credentialWritable: true, sectionCount: 2,
    lastSyncChannel: 'webdav',
  };
  installFetchMock(() => jsonResponse(200, body));
  const api = new SyncApi(zhUiT);
  const result = await api.status();
  assert.equal(result.lastSyncChannel, 'webdav');
});

test('S-31 api.githubListRepositories()：GET 列举仓库（不设 method，只读）', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, { ok: true, repos: [REPO_SUMMARY] })
  })
  const api = new SyncApi(zhUiT)
  const result = await api.githubListRepositories()
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, SYNC_API.githubRepositories)
  assert.equal(calls[0]?.init?.method, undefined, 'GET 不设 method')
  assert.equal(result.repos.length, 1)
  assert.equal(result.repos[0]?.cloneUrl, 'https://github.com/xiaojun/dsh-configs.git')
});

test('S-32 api.githubCreateRepository()：POST 新建仓库，请求体不含 private（宿主恒定私有）', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, { ok: true, repo: REPO_SUMMARY })
  })
  const api = new SyncApi(zhUiT)
  const result = await api.githubCreateRepository('  dsh-configs  ', ' 我的配置 ')
  assert.equal(calls[0]?.url, SYNC_API.githubRepositories)
  assert.equal(calls[0]?.init?.method, 'POST')
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>
  assert.equal(sent['name'], 'dsh-configs', '名称前后空白被裁掉')
  assert.equal(sent['description'], '我的配置')
  assert.ok(!('private' in sent), '请求体不得出现 private —— 公开与否由宿主决定，客户端无权表达')
  assert.equal(result.repo.private, true)
});

test('S-33 api.githubCreateRepository()：描述为空时不发送 description 字段', async () => {
  const calls: FetchCall[] = [];
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, { ok: true, repo: REPO_SUMMARY })
  })
  const api = new SyncApi(zhUiT)
  await api.githubCreateRepository('dsh-configs', '   ')
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>
  assert.ok(!('description' in sent), '空描述不占字段（与 GitHub 默认描述口径一致）')
});

test('S-34 api.rollback()：POST /sync/rollback 透传 full=false 与 failed（未回滚项 + 人工提示）', async () => {
  const body = {
    ok: true,
    full: false,
    failed: [{ item: 'credentialsStatus:DEEPSEEK_API_KEY', reason: 'DSH 不回读凭据值，无法自动恢复', manualHint: '请重新补录该凭据' }],
  }
  const calls: FetchCall[] = []
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, body)
  })
  const api = new SyncApi(zhUiT)
  const result = await api.rollback({ restoreId: 'rest-9' })
  assert.equal(result.full, false)
  assert.equal(result.failed?.length, 1, '未回滚项必须透传（旧实现只回 ok/full，界面据此误报「已回滚」）')
  assert.equal(result.failed?.[0]?.item, 'credentialsStatus:DEEPSEEK_API_KEY')
  assert.equal(result.failed?.[0]?.manualHint, '请重新补录该凭据')
  assert.equal(calls[0]?.url, SYNC_API.rollback)
  assert.equal(calls[0]?.init?.method, 'POST')
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>
  assert.equal(sent['restoreId'], 'rest-9')
});

/* ------------------------------------------------ SY-10 差异预览（v2/diff） */

test('S-35 api.previewDiff()：POST /sync/v2/diff，body 为空对象（groupId 按当前通道忽略）', async () => {
  const view = {
    total: 3,
    byClass: { 'local-only': 1, 'remote-only': 0, both: 1, new: 0, conflict: 0, unknown: 1 },
    entries: [{ path: 'a.json', class: 'local-only' }],
  }
  const calls: FetchCall[] = []
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, { available: true, data: view })
  })
  const api = new SyncApi(zhUiT)
  const result = await api.previewDiff()
  assert.equal(result.stage, 'answer')
  if (result.stage !== 'answer') throw new Error('unreachable')
  assert.equal(result.answer.available, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, SYNC_V2_API.diff)
  assert.equal(calls[0]?.init?.method, 'POST')
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>
  assert.deepEqual(sent, {}, '不传 groupId：v2 尚无 group 注册表，宿主按当前通道处理')
  if (!result.answer.available) throw new Error('unreachable')
  assert.equal(result.answer.data.total, 3)
  assert.equal(result.answer.data.byClass.unknown, 1, 'unknown 必须原样到界面，不被折')
});

test('S-35b api.previewDiffCached()：POST /sync/v2/diff，body 带 preferCache:true（概览缓存首屏）', async () => {
  const calls: Array<{ url: string; body?: string }> = []
  installFetchMock((call) => {
    calls.push({ url: call.url, ...(typeof call.init?.body === 'string' ? { body: call.init.body } : {}) })
    return jsonResponse(200, {
      available: true,
      data: {
        total: 1,
        byClass: { 'local-only': 1, 'remote-only': 0, both: 0, new: 0, conflict: 0, unknown: 0 },
        entries: [{ path: 'a.txt', class: 'local-only' }],
        cacheAgeMs: 1234,
      },
    })
  })
  const api = new SyncApi(zhUiT, zhSyncT)
  const result = await api.previewDiffCached()
  assert.equal(result.stage, 'answer')
  assert.equal(calls.length, 1)
  assert.match(calls[0]!.url, /\/sync\/v2\/diff$/)
  assert.deepEqual(JSON.parse(calls[0]!.body ?? '{}'), { preferCache: true })
  if (result.stage === 'answer' && result.answer.available) assert.equal(result.answer.data.cacheAgeMs, 1234)
})

test('S-36 api.previewDiff()：非 2xx 也是答案（501 + 原因码原样交回，不抛错）', async () => {
  installFetchMock(() => jsonResponse(501, { available: false, reason: 'engine-not-implemented' }))
  const api = new SyncApi(zhUiT)
  const result = await api.previewDiff()
  assert.equal(result.stage, 'answer')
  if (result.stage !== 'answer') throw new Error('unreachable')
  assert.equal(result.answer.available, false)
  if (result.answer.available) throw new Error('unreachable')
  assert.equal(result.answer.reason, 'engine-not-implemented')
});

test('S-37 api.previewDiff()：应答不是数据面信封 → shape-mismatch（不冒充「读不出」）', async () => {
  installFetchMock(() => jsonResponse(200, { ok: true }))
  const api = new SyncApi(zhUiT)
  const result = await api.previewDiff()
  assert.equal(result.stage, 'shape-mismatch')
  if (result.stage !== 'shape-mismatch') throw new Error('unreachable')
  assert.equal(result.status, 200, '状态码要带出去：代理兜底页与老宿主靠它区分')
});

test('S-38 api.previewDiff()：网络/超时 → request-failed（不压成「引擎未实现」）', async () => {
  installFetchMock(() => {
    throw new Error('network down')
  })
  const api = new SyncApi(zhUiT)
  const result = await api.previewDiff()
  assert.equal(result.stage, 'request-failed')
  if (result.stage !== 'request-failed') throw new Error('unreachable')
  assert.match(result.detail, /network down/)
});

/* ------------------------------------------------ SY-12 对象级恢复 */

test('S-39 api.snapshotObjects()：GET ?snapshotId=（URL 编码），清单原样交回', async () => {
  const data = {
    snapshotId: 'sync a/b',
    createdAt: '2026-12-08T10:00:00.000Z',
    objects: [{ path: 'skills/alpha.md', hash: 'sha256:' + '1'.repeat(64), size: 26 }],
    nonObjectSections: ['settings'],
    skipped: { redacted: 0, excluded: 0, other: 0 },
  }
  const calls: FetchCall[] = []
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, { available: true, data })
  })
  const api = new SyncApi(zhUiT)
  const result = await api.snapshotObjects('sync a/b')
  assert.equal(result.available, true)
  assert.equal(calls.length, 1)
  assert.equal(
    calls[0]?.url,
    SYNC_V2_API.snapshotObjects + '?snapshotId=' + encodeURIComponent('sync a/b'),
    'snapshotId 必须编码（含分隔符的 id 在宿主侧本就会被拒，但不能靠不编码兜底）',
  )
  assert.equal(calls[0]?.init?.method, undefined, 'GET 不设 method')
  if (!result.available) throw new Error('unreachable')
  assert.equal(result.data.objects.length, 1)
  assert.equal(result.data.nonObjectSections[0], 'settings', '「不是全部内容」的事实必须透传')
});

test('S-40 api.restoreObject()：POST {path,hash}，返回点与安全副本凭证原样交回', async () => {
  const calls: FetchCall[] = []
  installFetchMock((call) => {
    calls.push(call)
    return jsonResponse(200, {
      available: true,
      data: { path: 'skills/alpha.md', hash: 'sha256:' + '1'.repeat(64), action: 'restored', safetyCopy: { token: 'pre-restore/20261209-010845-791', createdAt: '2026-12-09T00:08:45.796Z' } },
    })
  })
  const api = new SyncApi(zhUiT)
  const hash = 'sha256:' + '1'.repeat(64)
  const result = await api.restoreObject('skills/alpha.md', hash)
  assert.equal(calls[0]?.url, SYNC_V2_API.restore)
  assert.equal(calls[0]?.init?.method, 'POST')
  const sent = JSON.parse(String(calls[0]?.init?.body ?? '{}')) as Record<string, unknown>
  assert.equal(sent['path'], 'skills/alpha.md')
  assert.equal(sent['hash'], hash)
  assert.equal(result.available, true)
  if (!result.available) throw new Error('unreachable')
  assert.equal(result.data.action, 'restored')
  assert.equal(result.data.safetyCopy?.token, 'pre-restore/20261209-010845-791', '安全副本凭证必须能到界面（否则用户以为没有退路）')
});

test('S-41 api.restoreObject()：失败是答案不是异常（503 + 原因码原样交回）', async () => {
  installFetchMock(() => jsonResponse(503, { available: false, reason: 'state-unreadable', detail: 'EACCES' }))
  const api = new SyncApi(zhUiT)
  const result = await api.restoreObject('skills/alpha.md', 'sha256:' + '1'.repeat(64))
  assert.equal(result.available, false)
  if (result.available) throw new Error('unreachable')
  assert.equal(result.reason, 'state-unreadable')
  assert.equal(result.detail, 'EACCES')
});

/* ------------------------------------------------ 2026-12-12 真机：423 被说成「无效的 JSON 响应」 */

/**
 * 用户实测：首次进同步页点「从远端合并到本机」，宿主写入门以
 * `423 {error, code:'mutation-locked'}` 挡回（宿主日志 `mutation lock blocked: op=sync-v2-run
 * reason=locked detail=owner op=…`），客户端只认 `available` 布尔，于是把**有原因有机器码**的拒绝
 * 降级成「HTTP 423: 无效的 JSON 响应」——真因当场丢失。
 */
test('S-42 api.runSyncV2()：423 写入门拒绝 → 说原因 + 出口（不再退化成「无效的 JSON 响应」）', async () => {
  installFetchMock(() => jsonResponse(423, {
    error: '另一个写操作正在执行，请稍后重试',
    code: 'mutation-locked',
  }))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings'], { direction: 'pull' }),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError, '必须是带状态码的错误（界面按它分流）')
      assert.equal(err.status, 423, '状态码必须保留')
      assert.equal(err.code, 'mutation-locked', '机器码必须保留：界面/日志靠它区分锁 / SAFE MODE')
      assert.match(err.message, /另一个写操作正在执行/, '宿主给的原因原样到界面')
      assert.match(err.message, /环境/, '必须指向已有出口（「环境」页处理环境锁 / 解除安全模式）')
      assert.doesNotMatch(err.message, /无效的 JSON/, '绝不能再把业务拒绝说成「无效的 JSON 响应」')
      return true
    },
  )
});

test('S-43 同一路径：事务未收敛（423 transaction-recovery-required）→ 给事故恢复指引', async () => {
  installFetchMock(() => jsonResponse(423, {
    error: '上次写操作未收敛，需要先做事故恢复',
    code: 'transaction-recovery-required',
  }))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings']),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError)
      assert.equal(err.code, 'transaction-recovery-required')
      assert.match(err.message, /事故恢复/)
      return true
    },
  )
});

test('S-44 非 JSON 兜底页（反代 HTML）→ 仍判 error.httpInvalidJson（不是业务拒绝）', async () => {
  installFetchMock(() => new Response('<html><body>502 Bad Gateway</body></html>', {
    status: 502,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  }))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings']),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError)
      assert.equal(err.message, zhUiT('error.httpInvalidJson', { status: '502' }))
      return true
    },
  )
});

test('S-45 空应答体（423 但无 body）→ 仍判 error.httpInvalidJson', async () => {
  installFetchMock(() => new Response('', { status: 423 }))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings']),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError)
      assert.equal(err.message, zhUiT('error.httpInvalidJson', { status: '423' }))
      return true
    },
  )
});

test('S-46 陌生 JSON（2xx 且有 error 字段但无 available）→ 仍判 httpInvalidJson，不冒充业务拒绝', async () => {
  installFetchMock(() => jsonResponse(200, { error: 'whatever' }))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings']),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError)
      assert.equal(err.message, zhUiT('error.httpInvalidJson', { status: '200' }))
      return true
    },
  )
});

test('S-47 api.previewDiff()：423 写入门拒绝 → request-failed 带原因（不是 shape-mismatch）', async () => {
  installFetchMock(() => jsonResponse(423, { error: '另一个写操作正在执行，请稍后重试', code: 'mutation-locked' }))
  const api = new SyncApi(zhUiT)
  const result = await api.previewDiff()
  assert.equal(result.stage, 'request-failed', '弹窗要说「为什么读不出」，不能说「应答形状不对」')
  if (result.stage !== 'request-failed') throw new Error('unreachable')
  assert.match(result.detail, /另一个写操作正在执行/)
});

/**
 * S-48 钉「解析真的换成了 describeHostError」（SYNC-LOCK-02）。
 *
 * 用 `body` 是**字符串化 JSON** 的应答：`response.json()` 得到 string，
 * 旧的 `hostRejectionOf()` 只认 `typeof body === 'object'`，会把它判成
 * 「无效的 JSON 响应」；`describeHostError()` 会再解析一次，认出这是业务拒绝。
 * 这是能证明走了新路径、而不是碰巧复用了旧分支的最小差异。
 */
test('S-48 423 + 字符串化 JSON body → 仍解析出原因与出口（证明确实经 describeHostError）', async () => {
  installFetchMock(() => jsonResponse(423, JSON.stringify({
    error: '环境锁被另一个任务占用，请稍后重试',
    code: 'mutation-locked',
  })))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings'], { direction: 'pull' }),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError)
      assert.equal(err.status, 423)
      assert.equal(err.code, 'mutation-locked', '机器码必须从字符串化 body 里读出来')
      assert.match(err.message, /环境锁被另一个任务占用/, '原因原样到界面')
      assert.match(err.message, /环境/, '出口指引也要补上')
      assert.doesNotMatch(err.message, /无效的 JSON/, '不能被判成「无效的 JSON 响应」')
      return true
    },
  )
});

/** S-49 回归护栏：非 JSON 兜底页仍是 httpInvalidJson（这条链路由 `runAnswer` 保证，接线不得弄坏）。 */
test('S-49 423 + 纯文本 body → 仍判 error.httpInvalidJson（不是业务拒绝）', async () => {
  installFetchMock(() => new Response('Locked by upstream proxy', {
    status: 423,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  }))
  const api = new SyncApi(zhUiT)
  await assert.rejects(
    () => api.runSyncV2(['settings']),
    (err: unknown) => {
      assert.ok(err instanceof ConfigManagerApiError)
      assert.equal(err.message, zhUiT('error.httpInvalidJson', { status: '423' }))
      return true
    },
  )
});

/* ------------------------------------------------ SYNC-LOCK-03：按 suggestedActionKey 分开显示 */

/** sync 域取词器（等价于生产里 `ctx.locale.bind(SYNC_NS)`）。 */
const zhSyncT = (key: SyncKey): string => syncZh[key];

const LOCKED_BODY = { error: '另一个写操作正在执行，请稍后重试', code: 'mutation-locked' };
const SAFE_MODE_BODY = { error: '配置修改已被保护（SAFE MODE）', code: 'mutation-safe-mode' };

/** 跑一次必然被拒的 v2 调用，取回最终 message。 */
async function rejectionMessage(api: SyncApi): Promise<string> {
  try {
    await api.runSyncV2(['settings'], { direction: 'pull' });
  } catch (error) {
    assert.ok(error instanceof ConfigManagerApiError, '必须是带状态码的错误')
    return error.message;
  }
  throw new Error('预期抛出 ConfigManagerApiError');
}

/**
 * S-50 注入 syncT：两档必须**真的分开显示**。
 *
 * 这是本卡的目标 —— 接线前两条都拼同一句 `error.mutationLockedHint`，用户读不出
 * 「SAFE MODE 要去事故恢复」和「等它结束就好」的区别。
 */
test('S-50 注入 syncT：retryable-now 与 blocked 的最终 message 不同，各有自己的建议', async () => {
  installFetchMock(() => jsonResponse(423, LOCKED_BODY));
  const locked = await rejectionMessage(new SyncApi(zhUiT, zhSyncT));

  installFetchMock(() => jsonResponse(423, SAFE_MODE_BODY));
  const blocked = await rejectionMessage(new SyncApi(zhUiT, zhSyncT));

  assert.notEqual(locked, blocked, '两档必须真的分开显示');
  // 各自的独有措辞，防止「两个键指向同一句文案」的假分开。
  assert.match(locked, /马上就能过/, 'retryable-now 应给「等它结束」的建议');
  assert.doesNotMatch(locked, /不要干等重试/, 'retryable-now 不该说「别等」');
  assert.match(blocked, /不要干等重试/, 'blocked 应给「去检查环境锁」的建议');
  assert.doesNotMatch(blocked, /马上就能过/, 'blocked 不该许诺马上能过');
  // 宿主原因仍逐字保留。
  assert.match(locked, /另一个写操作正在执行/);
  assert.match(blocked, /SAFE MODE/);
  for (const text of [locked, blocked]) {
    assert.doesNotMatch(text, /sync\.lock\.|sync\.error\./, '不得透出裸键');
    assert.doesNotMatch(text, /undefined/);
    assert.ok(text.trim() !== '');
  }
});

/** S-51 未注入 syncT：回退 `hintKey` 白名单，行为与接线前一致，且不产生裸键/空串/undefined。 */
test('S-51 未注入 syncT：回退 hintKey 白名单，不出现裸键 / undefined / 空串', async () => {
  installFetchMock(() => jsonResponse(423, LOCKED_BODY));
  const locked = await rejectionMessage(new SyncApi(zhUiT));

  installFetchMock(() => jsonResponse(423, SAFE_MODE_BODY));
  const blocked = await rejectionMessage(new SyncApi(zhUiT));

  for (const [label, text] of [['locked', locked], ['blocked', blocked]] as const) {
    assert.ok(text.trim() !== '', `${label} 不得为空串`);
    assert.doesNotMatch(text, /undefined/, `${label} 不得出现 undefined`);
    assert.doesNotMatch(text, /sync\.lock\.|sync\.error\./, `${label} 不得透出裸键`);
    // 回退通道仍要给出可用出口（error.mutationLockedHint 里点名「环境」页）。
    assert.match(text, /环境/, `${label} 回退后仍要有出口指引`);
  }
});

/** S-52 未知 code fail-closed 归 blocked → 也走 `sync.lock.blockedHint`，不许给「马上能过」。 */
test('S-52 未知 code（fail-closed → blocked）走 sync.lock.blockedHint', async () => {
  installFetchMock(() => jsonResponse(423, { error: '未知的拒绝原因', code: 'never-seen-code' }));
  const text = await rejectionMessage(new SyncApi(zhUiT, zhSyncT));

  assert.match(text, /不要干等重试/, '未知码的建议必须是「别等」');
  assert.doesNotMatch(text, /马上就能过/, '未知码不许被说成「等一会就好」');
  assert.match(text, /未知的拒绝原因/, '宿主原文仍要显示');
  assert.doesNotMatch(text, /sync\.lock\./, '不得透出裸键');
});

/**
 * S-53 `previewDiff()` 与 `syncV2Answer()` 同口径（SYNC-LOCK-04）。
 *
 * 前者此前没注入 `syncT`（被 W-02 的源码正则钉住形状），差异预览弹窗仍拼通用 hint。
 * 现在两条路径用同一个 code 必须给出**同一句** message —— 取词口径只有一份。
 */
test('S-53 previewDiff 与 syncV2Answer 同口径：同一 423 的 message 逐字相同', async () => {
  installFetchMock(() => jsonResponse(423, SAFE_MODE_BODY));
  const result = await new SyncApi(zhUiT, zhSyncT).previewDiff();
  assert.equal(result.stage, 'request-failed', '结构化拒绝不是 shape-mismatch');
  if (result.stage !== 'request-failed') throw new Error('unreachable');
  const detail = result.detail;

  installFetchMock(() => jsonResponse(423, SAFE_MODE_BODY));
  const runMessage = await rejectionMessage(new SyncApi(zhUiT, zhSyncT));

  assert.equal(detail, runMessage, '两条路径的出口指引必须同源（hint 片段一致）');
  assert.match(detail, /不要干等重试/, 'blocked 档的建议要到预览弹窗');
  assert.doesNotMatch(detail, /马上就能过/);
  assert.match(detail, /SAFE MODE/, '宿主原因仍逐字保留');
  assert.doesNotMatch(detail, /sync\.lock\.|sync\.error\./, '不得透出裸键');
  assert.doesNotMatch(detail, /undefined/);
  assert.ok(detail.trim() !== '', '不得为空白');
});

test('SYNC-DATA-C1 api.previewDiff()：400/405 无 code 的宿主拒绝归 request-failed（不误报 shape-mismatch）', async () => {
  installFetchMock(() => jsonResponse(400, { error: 'invalid JSON body' }));
  const result = await new SyncApi(zhUiT, zhSyncT).previewDiff();
  assert.equal(result.stage, 'request-failed');
  if (result.stage !== 'request-failed') throw new Error('unreachable');
  assert.match(result.detail, /invalid JSON body/);
});

test('api.applySyncV2Undo()：三段式 POST /sync/v2/undo { action: apply, txId, planId }，支持 200 与 409 plan-changed', async () => {
  const calls: Array<{ url: string; body: string }> = [];
  installFetchMock((call) => {
    calls.push({ url: call.url, body: typeof call.init?.body === 'string' ? call.init.body : '' });
    return jsonResponse(200, {
      available: true,
      data: { txId: 'tx-1', planId: 'undo-0123456789abcdef', restored: [], deleted: [], skipped: [], failed: [] },
    });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const ok = await api.applySyncV2Undo('tx-1', 'undo-0123456789abcdef');
  assert.equal(ok.available, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, SYNC_V2_API.undo);
  assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), {
    action: 'apply',
    txId: 'tx-1',
    planId: 'undo-0123456789abcdef',
  });

  installFetchMock(() => jsonResponse(409, { available: false, reason: 'invalid-request', detail: 'plan-changed' }));
  const stale = await api.applySyncV2Undo('tx-1', 'undo-0000000000000000');
  assert.equal(stale.available, false);
  if (!stale.available) {
    assert.equal(stale.detail, 'plan-changed');
  }
});

test('api.listSyncV2UndoTxs()：POST /sync/v2/undo { action: list, limit } 返回已提交可撤销事务列表', async () => {
  const calls: Array<{ url: string; body: string }> = [];
  installFetchMock((call) => {
    calls.push({ url: call.url, body: typeof call.init?.body === 'string' ? call.init.body : '' });
    return jsonResponse(200, {
      available: true,
      data: { txs: [{ txId: 'tx-1', at: '2026-12-13T00:00:00.000Z', objectCount: 2, paths: ['config/settings.json'] }] },
    });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const res = await api.listSyncV2UndoTxs({ limit: 8 });
  assert.equal(res.available, true);
  if (res.available) {
    assert.equal(res.data.txs.length, 1);
    assert.equal(res.data.txs[0]?.txId, 'tx-1');
  }
  assert.equal(calls[0]?.url, SYNC_V2_API.undo);
  assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), { action: 'list', limit: 8 });
});

/* ---------------------------------- 工作副本忙 = 状态（SYNC-DIAG-05） ---------------------------------- */

/** 一份完整的占用者描述（宿主 #W220 的只读字段形状）。 */
function lockInfo(over: Partial<WorkdirLockInfo> = {}): WorkdirLockInfo {
  return {
    pid: 4321,
    profile: 'desktop',
    op: 'sync-push',
    startedAtMs: 1_766_000_000_000,
    waitedMs: 0,
    ...over,
  };
}

test('SYNC-DIAG-05：waitedMs=0 → holding（正在同步）；params 只有 profile', () => {
  const busy = describeWorkdirBusy(lockInfo({ waitedMs: 0 }));
  assert.equal(busy.key, 'sync.busy.holding');
  assert.deepEqual(busy.params, { profile: 'desktop' });
});

test('SYNC-DIAG-05：waitedMs>0 → waiting（已排队 Ns）；秒数取整且不为 0', () => {
  assert.deepEqual(describeWorkdirBusy(lockInfo({ waitedMs: 4200 })), {
    key: 'sync.busy.waiting',
    params: { profile: 'desktop', seconds: '4' },
  });
  // 0.3s 不能显示成「已排队 0s」（会让用户以为没在等）
  assert.equal(describeWorkdirBusy(lockInfo({ waitedMs: 300 })).params.seconds, '1');
});

test('SYNC-DIAG-05：lock 为 null/缺省 → unknown，只说「同步进行中」，不猜持有还是排队', () => {
  for (const lock of [null, undefined] as const) {
    assert.deepEqual(describeWorkdirBusy(lock), { key: 'sync.busy.unknown', params: {} });
  }
  // 脏值（旧宿主 / 反序列化失败）同样退化 unknown，不抛异常
  assert.equal(describeWorkdirBusy('oops' as unknown as WorkdirLockInfo).key, 'sync.busy.unknown');
});

test('SYNC-DIAG-05：三档键互不相同（防止又合并成一句）', () => {
  const keys = [
    describeWorkdirBusy(lockInfo({ waitedMs: 0 })).key,
    describeWorkdirBusy(lockInfo({ waitedMs: 5000 })).key,
    describeWorkdirBusy(null).key,
  ];
  assert.equal(new Set(keys).size, 3, '三档必须是三个键: ' + keys.join(' / '));
});

test('SYNC-DIAG-05：params 只含允许的字段（pid / op / startedAtMs 不得抄进文案参数）', () => {
  const allowed = new Set(['profile', 'seconds']);
  for (const lock of [lockInfo(), lockInfo({ waitedMs: 9000 })]) {
    const params = describeWorkdirBusy(lock).params as Record<string, unknown>;
    for (const key of Object.keys(params)) {
      assert.ok(allowed.has(key), '文案参数不得出现 ' + key);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(params, 'pid'), false, 'pid 只作排障，不进文案');
    assert.ok(!Object.values(params).some((value) => String(value) === String(lock.pid)), 'pid 的值也不得混进参数');
  }
});

test('SYNC-DIAG-05：旧宿主不返回 workdirLock → workdirBusyFromStatus 为 null（不误报「忙」）', () => {
  assert.equal(workdirBusyFromStatus(undefined), null);
  assert.equal(workdirBusyFromStatus(null), null);
  assert.equal(workdirBusyFromStatus({}), null, '字段缺省 = 没人在占用');
  assert.equal(workdirBusyFromStatus({ workdirLock: null }), null);
  const busy = workdirBusyFromStatus({ workdirLock: lockInfo({ waitedMs: 2500 }) });
  assert.deepEqual(busy, { key: 'sync.busy.waiting', params: { profile: 'desktop', seconds: '3' } });
});

test('SYNC-DIAG-05：忙错误按 code 认出来（workdir + busy/lock），环境锁与导出锁不得混为一类', () => {
  assert.equal(isWorkdirBusyError(new ConfigManagerApiError('busy', 409, 'workdir-busy')), true);
  assert.equal(isWorkdirBusyError(new ConfigManagerApiError('busy', 423, 'workdir-locked')), true);
  // 同一道 423 上的其他门：环境锁 / SAFE MODE / 导出锁 —— 都不是「工作副本忙」
  assert.equal(isWorkdirBusyError(new ConfigManagerApiError('locked', 423, 'mutation-locked')), false);
  assert.equal(isWorkdirBusyError(new ConfigManagerApiError('busy', 409, 'export-import-busy')), false);
  assert.equal(isWorkdirBusyError(new ConfigManagerApiError('no code', 423)), false, '没 code 不许猜');
  assert.equal(isWorkdirBusyError(new Error('workdir-busy')), false, '不是宿主拒绝包就不归这里');
  assert.equal(isWorkdirBusyError(null), false);
});

test('SYNC-DIAG-05：四句忙文案在 zh / en 里都存在、非空，且中文不出现「损坏」', () => {
  const keys = ['sync.busy.holding', 'sync.busy.waiting', 'sync.busy.unknown', 'sync.busy.hint'] as const;
  for (const key of keys) {
    const zh = syncZh[key];
    const en = syncEn[key];
    assert.equal(typeof zh, 'string', key + ' 缺 zh');
    assert.equal(typeof en, 'string', key + ' 缺 en');
    assert.ok(zh.trim() !== '', key + ' zh 不得为空');
    assert.ok(en.trim() !== '', key + ' en 不得为空');
    assert.doesNotMatch(zh, /损坏/, key + ' 中文不得断言「损坏」：' + zh);
    assert.doesNotMatch(en.toLowerCase(), /corrupt/, key + ' en 不得断言 corrupt：' + en);
  }
  // hint 必须给出「会自己恢复、不用改设置」的定性（这才是「忙是状态」的落点）
  assert.match(syncZh['sync.busy.hint'], /自己恢复/);
  assert.match(syncEn['sync.busy.hint'], /on its own/);
});

/* -------------------------------- 当前同步作用域（SYNC-DIAG-06） -------------------------------- */

test('SYNC-DIAG-06：有 scope → current 档，params 用 profile 原文，默认作用域不给提示', () => {
  const scope = describeSyncScope({ profile: 'desktop', syncDir: '/home/u/.dsh/sync' });
  assert.equal(scope.key, 'sync.scope.current');
  assert.deepEqual(scope.params, { profile: 'desktop' });
  assert.equal(scope.fallbackHint, false, '已经有明确档案名 → 不打扰');
});

test('SYNC-DIAG-06：scope 为 null/缺省 → unknown 档，只有「宿主未返回」，不猜档案名', () => {
  for (const value of [null, undefined] as const) {
    const scope = describeSyncScope(value);
    assert.equal(scope.key, 'sync.scope.unknown');
    assert.deepEqual(scope.params, {});
    assert.equal(scope.fallbackHint, false, '不知道作用域时不得再叠一条「没分档」的断言');
  }
});

test('SYNC-DIAG-06：profile=web + 默认目录，但来源是 config → fallbackHint 为假（这条就是反误报）', () => {
  // SYNC-DIAG-07 钉死的误报：宿主**确实**提供了档案名 web（source=config），只是目录恰好以 sync 结尾。
  // 旧判据（profile==='web' && syncDir 以 sync 结尾）会给这一态弹「宿主没有提供档案名」——纯属误报。
  const scope = describeSyncScope({ profile: 'web', syncDir: '/home/u/.dsh/sync', source: 'config' });
  assert.equal(scope.key, 'sync.scope.current');
  assert.equal(scope.fallbackHint, false, '来源是 config ⇒ 档案名是宿主给的，不得说「没提供」');
});

test('SYNC-DIAG-06：source=default → fallbackHint 为真（只在宿主明确兜底时提示）', () => {
  for (const dir of ['/home/u/.dsh/sync', '/home/u/.dsh/sync/', 'C:\\Users\\u\\.dsh\\sync', '/home/u/.dsh/my-sync']) {
    const scope = describeSyncScope({ profile: 'web', syncDir: dir, source: 'default' });
    assert.equal(scope.key, 'sync.scope.current');
    assert.deepEqual(scope.params, { profile: 'web' });
    assert.equal(scope.fallbackHint, true, '来源是 default ⇒ 必须提示（路径形态无关）: ' + dir);
  }
});

test('SYNC-DIAG-07：来源判定 —— 缺 source / profileContext / env 一律 false（宁可少说不可误报）', () => {
  // 旧宿主不返回 source：即使档案名是 web、目录以 sync 结尾，也不再猜（保守不提示）
  assert.equal(describeSyncScope({ profile: 'web', syncDir: '/home/u/.dsh/sync' }).fallbackHint, false, 'source 缺失必须保守');
  // 宿主真的拿到了档案名（来自 profile 上下文 / 环境变量）→ 不提示
  assert.equal(
    describeSyncScope({ profile: 'web', syncDir: '/home/u/.dsh/sync', source: 'profileContext' }).fallbackHint,
    false,
  );
  assert.equal(describeSyncScope({ profile: 'web', syncDir: '/home/u/.dsh/sync', source: 'env' }).fallbackHint, false);
  // 非 web 档案即便 source=default 也不该说「web 兜底」之外的废话：这里只断言不抛、键仍是 current
  assert.equal(describeSyncScope({ profile: 'work', syncDir: '/x', source: 'default' }).key, 'sync.scope.current');
});

test('SYNC-DIAG-06：两档键互不相同，params 只含 profile（syncDir 不拼进文案）', () => {
  const current = describeSyncScope({ profile: 'desktop', syncDir: '/home/u/.dsh/sync' });
  const unknown = describeSyncScope(null);
  assert.notEqual(current.key, unknown.key, '有/无作用域不能共用一句');
  for (const scope of [current, unknown]) {
    assert.deepEqual(Object.keys(scope.params), scope.params.profile === undefined ? [] : ['profile']);
    assert.equal(Object.prototype.hasOwnProperty.call(scope.params, 'syncDir'), false, 'syncDir 是路径，不进文案参数');
    const json = JSON.stringify(scope);
    assert.ok(!json.includes('/home/u'), '任何参数值都不得把路径带出去');
  }
});

test('SYNC-DIAG-06：三句作用域文案在 zh / en 里都存在、非空，且中文不出现「损坏」', () => {
  const keys = ['sync.scope.current', 'sync.scope.unknown', 'sync.scope.fallbackHint'] as const;
  for (const key of keys) {
    const zh = syncZh[key];
    const en = syncEn[key];
    assert.equal(typeof zh, 'string', key + ' 缺 zh');
    assert.equal(typeof en, 'string', key + ' 缺 en');
    assert.ok(zh.trim() !== '' && en.trim() !== '', key + ' 不得为空串');
    assert.doesNotMatch(zh, /损坏/, key + ' 中文不得断言「损坏」：' + zh);
    assert.doesNotMatch(en.toLowerCase(), /corrupt/, key + ' en 不得断言 corrupt：' + en);
  }
  // current 档必须带 {profile} 占位（否则界面上看不出同步的是哪个档案）
  assert.match(syncZh['sync.scope.current'], /\{profile\}/);
  assert.match(syncEn['sync.scope.current'], /\{profile\}/);
  // fallbackHint 必须给出可执行的出口（--profile）
  assert.match(syncZh['sync.scope.fallbackHint'], /--profile/);
  assert.match(syncEn['sync.scope.fallbackHint'], /--profile/);
});

/**
 * issue #178：轮数表 → 逐轮观测的还原（面板判定「基线过期」的唯一入口）。
 *
 * 三条判据（缺一条 #178 就会以另一种形式复发）：
 *  1. **缺席 = 未知**：老 state / 状态读不到时返回 `undefined`，绝不返回 `[]`（空数组会被顺手
 *     当成「没有历史 = 干净」，又变成谎报「新鲜」）；
 *  2. **只信仍在未落地集合里的 id**：轮数表比清单旧的每一对都是崩溃窗口残留，用了只会虚增轮数；
 *  3. 映射唯一：count=c 的分区出现在最后 c 轮里，阈值仍由判定层判（这里不复制 2）。
 */
test('issue #178：unlandedRoundsOf —— 缺席=未知、坏值丢弃、陈旧 id 不虚增、count=c 落最后 c 轮', () => {
  // 1) 未知：计数表缺席 / 空表 / 全是坏值 ⇒ undefined（不是 []）
  assert.equal(unlandedRoundsOf(undefined, ['plugins']), undefined);
  assert.equal(unlandedRoundsOf(null, ['plugins']), undefined);
  assert.equal(unlandedRoundsOf({}, ['plugins']), undefined);
  assert.equal(unlandedRoundsOf({ plugins: 0 }, ['plugins']), undefined, '0 不是证据');
  assert.equal(unlandedRoundsOf({ plugins: -1, settings: 1.5 }, ['plugins', 'settings']), undefined);
  assert.equal(unlandedRoundsOf({ plugins: 2 }, []), undefined, '清单已空 ⇒ 计数作废');

  // 2) 陈旧 id：不在当前未落地清单里 ⇒ 丢弃，不许把轮数加给别人
  assert.deepEqual(
    unlandedRoundsOf({ plugins: 2, ghost: 5 }, ['plugins']),
    [{ unlandedSections: ['plugins'] }, { unlandedSections: ['plugins'] }],
    'ghost 已不在清单里 ⇒ 只剩 plugins 的 2 轮',
  );

  // 3) 映射：count=c 出现在最后 c 轮（升序 = 判定层要求的「按时间升序」）
  assert.deepEqual(unlandedRoundsOf({ plugins: 1 }, ['plugins']), [{ unlandedSections: ['plugins'] }], '1 轮');
  assert.deepEqual(
    unlandedRoundsOf({ plugins: 2 }, ['plugins']),
    [{ unlandedSections: ['plugins'] }, { unlandedSections: ['plugins'] }],
    '2 轮',
  );
  assert.deepEqual(
    unlandedRoundsOf({ plugins: 3, settings: 1 }, ['plugins', 'settings']),
    [
      { unlandedSections: ['plugins'] },
      { unlandedSections: ['plugins'] },
      { unlandedSections: ['plugins', 'settings'] },
    ],
    'settings 刚失败一轮 ⇒ 只出现在最近一轮；plugins 连续三轮',
  );
});

test('issue #178：1 轮不报、2 轮报、缺席落未知（真实判定层口径，不在适配层复制阈值）', () => {
  const verdictOf = (unlanded: string[], rounds: ReturnType<typeof unlandedRoundsOf>): string => {
    const r = evaluateBaselineStaleness({ state: { unlandedSections: unlanded as never }, rounds });
    return String(r.stale);
  };
  // 1 轮未落地：刚失败一次是正常重试路径 —— 既不报「过期」，也不能反过来说「新鲜」
  // （判定层给 unknown，面板照纪律不出提示；这正是「1 轮不报」的实现形态）
  assert.equal(verdictOf(['plugins'], unlandedRoundsOf({ plugins: 1 }, ['plugins'])), 'undefined');
  // 1 轮且最近一轮干净：这是唯一能证明「新鲜」的形态
  assert.equal(verdictOf([], unlandedRoundsOf(undefined, [])), 'false');
  // 2 轮：连续没落地 ⇒ 基线必然停在旧版本，跟随删除不可信
  assert.equal(verdictOf(['plugins'], unlandedRoundsOf({ plugins: 2 }, ['plugins'])), 'true');
  // 3 轮：仍然只报过期，不清零也不加倍
  const three = unlandedRoundsOf({ plugins: 3 }, ['plugins']);
  assert.equal(verdictOf(['plugins'], three), 'true');
  assert.equal(three?.length, 3);
  // 轮数缺席 ⇒ 未知（undefined），**不是** false —— 这条是 #178 的命门
  assert.equal(verdictOf(['plugins'], undefined), 'undefined');
  assert.equal(verdictOf(['plugins'], unlandedRoundsOf({ ghost: 2 }, ['plugins'])), 'undefined', '陈旧计数不能拿来报过期');
});

test('api.getSyncV2LedgerSpace/preview/apply：GET 统计、POST preview/apply，并支持 409 plan-changed', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  installFetchMock((call) => {
    calls.push({
      url: call.url,
      method: String(call.init?.method ?? 'GET'),
      body: typeof call.init?.body === 'string' ? call.init.body : '',
    });
    return jsonResponse(200, { available: true, data: { planId: 'sha256:abc', cleanup: { planId: 'sha256:abc' } } });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const space = await api.getSyncV2LedgerSpace();
  assert.equal(space.available, true);
  const preview = await api.previewSyncV2LedgerCleanup();
  assert.equal(preview.available, true);
  const applied = await api.applySyncV2LedgerCleanup('sha256:abc');
  assert.equal(applied.available, true);
  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.url, SYNC_V2_API.ledger);
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[1]?.url, SYNC_V2_API.ledger);
  assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { action: 'preview' });
  assert.deepEqual(JSON.parse(calls[2]?.body ?? '{}'), { action: 'apply', planId: 'sha256:abc' });

  installFetchMock(() => jsonResponse(409, { available: false, reason: 'invalid-request', detail: 'plan-changed' }));
  const stale = await api.applySyncV2LedgerCleanup('sha256:stale');
  assert.equal(stale.available, false);
  if (!stale.available) assert.equal(stale.detail, 'plan-changed');
});

test('NS-API-1 GET/POST /sync/v2/namespace：单 view 载荷透传，preview/apply 带 channel', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  installFetchMock((call) => {
    const body = typeof call.init?.body === 'string' ? call.init.body : '';
    calls.push({ url: call.url, method: String(call.init?.method ?? 'GET'), body });
    if (call.url.endsWith('/sync/v2/namespace') && String(call.init?.method ?? 'GET') === 'GET') {
      return jsonResponse(200, { available: true, data: { channel: 'git', mode: 'unified', active: { kind: 'git-branch', label: 'main', branch: 'main', path: 'objects/' }, target: null, configuredBranch: null, legacy: null } });
    }
    const parsed = JSON.parse(body || '{}') as { action?: string };
    return jsonResponse(200, {
      available: true,
      data: parsed.action === 'migrate-preview'
        ? { planId: 'sha256:plan', channel: 's3', from: {}, to: {}, status: 'ready', objects: 12, bytes: 345 }
        : { channel: 's3', from: {}, to: {}, migrated: true, status: 'migrated', objects: 12, bytes: 345, legacyKept: true },
    });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const got = await api.getSyncV2Namespace();
  assert.equal(got.available, true);
  const previewNoChannel = await api.previewSyncV2NamespaceMigration();
  assert.equal(previewNoChannel.available, true);
  const preview = await api.previewSyncV2NamespaceMigration('s3');
  assert.equal(preview.available, true);
  const applied = await api.applySyncV2NamespaceMigration('sha256:plan', 's3');
  assert.equal(applied.available, true);
  assert.equal(calls.length, 4);
  assert.equal(calls[0]?.url, SYNC_V2_API.namespace);
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[1]?.url, SYNC_V2_API.namespace);
  assert.equal(calls[1]?.method, 'POST');
  assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { action: 'migrate-preview' });
  assert.deepEqual(JSON.parse(calls[2]?.body ?? '{}'), { action: 'migrate-preview', channel: 's3' });
  assert.deepEqual(JSON.parse(calls[3]?.body ?? '{}'), { action: 'migrate-apply', planId: 'sha256:plan', channel: 's3' });
});

test('NS-API-2 409 plan-changed / migration-blocked 以 unavailable 原样交回（不抛错）', async () => {
  installFetchMock((call) => {
    const parsed = JSON.parse(String(call.init?.body ?? '{}')) as { action?: string };
    if (parsed.action === 'migrate-preview') {
      return jsonResponse(409, { available: false, reason: 'invalid-request', detail: 'plan-changed' });
    }
    return jsonResponse(409, { available: false, reason: 'state-unreadable', detail: 'migration-blocked' });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const preview = await api.previewSyncV2NamespaceMigration('git');
  assert.equal(preview.available, false);
  if (!preview.available) {
    assert.equal(preview.reason, 'invalid-request');
    assert.equal(preview.detail, 'plan-changed');
  }
  const applied = await api.applySyncV2NamespaceMigration('sha256:stale', 'git');
  assert.equal(applied.available, false);
  if (!applied.available) {
    assert.equal(applied.reason, 'state-unreadable');
    assert.equal(applied.detail, 'migration-blocked');
  }
});

test('NS-API-3 400 channel-unsupported / channel-unconfigured 保留 detail 供界面映射', async () => {
  installFetchMock((call) => {
    const parsed = JSON.parse(String(call.init?.body ?? '{}')) as { channel?: string };
    return parsed.channel === 'gist'
      ? jsonResponse(400, { available: false, reason: 'invalid-request', detail: 'channel-unsupported' })
      : jsonResponse(400, { available: false, reason: 'invalid-request', detail: 'channel-unconfigured' });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const unsupported = await api.previewSyncV2NamespaceMigration('gist');
  assert.equal(unsupported.available, false);
  if (!unsupported.available) assert.equal(unsupported.detail, 'channel-unsupported');
  const unconfigured = await api.applySyncV2NamespaceMigration('sha256:x', 'webdav');
  assert.equal(unconfigured.available, false);
  if (!unconfigured.available) assert.equal(unconfigured.detail, 'channel-unconfigured');
});

test('NS-API-4 baseline-reset-preview/apply：URL、请求体精确形状（无 channel 不带 channel）与成功载荷', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = [];
  installFetchMock((call) => {
    const body = typeof call.init?.body === 'string' ? call.init.body : '';
    calls.push({ url: call.url, method: String(call.init?.method ?? 'GET'), body });
    const parsed = JSON.parse(body || '{}') as { action?: string; channel?: string };
    if (parsed.action === 'baseline-reset-preview') {
      return jsonResponse(200, { available: true, data: { channel: parsed.channel ?? 'git', status: 'ready', planId: 'sha256:reset-plan' } });
    }
    return jsonResponse(200, { available: true, data: { channel: parsed.channel ?? 'git', status: 'reset', reset: true } });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const p1 = await api.previewSyncV2BaselineReset();
  const p2 = await api.previewSyncV2BaselineReset('git');
  const a1 = await api.applySyncV2BaselineReset('sha256:reset-plan');
  const a2 = await api.applySyncV2BaselineReset('sha256:reset-plan', 'webdav');
  assert.equal(p1.available, true);
  if (p1.available) assert.deepEqual(p1.data, { channel: 'git', status: 'ready', planId: 'sha256:reset-plan' });
  assert.equal(p2.available, true);
  assert.equal(a1.available, true);
  if (a1.available) assert.deepEqual(a1.data, { channel: 'git', status: 'reset', reset: true });
  assert.equal(a2.available, true);
  assert.equal(calls.length, 4);
  for (const call of calls) {
    assert.equal(call.url, SYNC_V2_API.namespace);
    assert.equal(call.method, 'POST');
  }
  assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), { action: 'baseline-reset-preview' });
  assert.deepEqual(JSON.parse(calls[0]?.body ?? '{}'), { action: 'baseline-reset-preview' });
  assert.equal('channel' in JSON.parse(calls[0]?.body ?? '{}'), false, '不传 channel 时不得带 channel');
  assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { action: 'baseline-reset-preview', channel: 'git' });
  assert.deepEqual(JSON.parse(calls[2]?.body ?? '{}'), { action: 'baseline-reset-apply', planId: 'sha256:reset-plan' });
  assert.equal('channel' in JSON.parse(calls[2]?.body ?? '{}'), false, '不传 channel 时不得带 channel');
  assert.deepEqual(JSON.parse(calls[3]?.body ?? '{}'), { action: 'baseline-reset-apply', planId: 'sha256:reset-plan', channel: 'webdav' });
})

test('NS-API-5 baseline-reset：409 plan-changed 分类为 plan-changed；400 channel-unconfigured/unsupported 与失败信封不被吞', async () => {
  let mode: 'plan-changed' | 'unconfigured' | 'unsupported' = 'plan-changed';
  installFetchMock(() => {
    if (mode === 'plan-changed') return jsonResponse(409, { available: false, reason: 'invalid-request', detail: 'plan-changed' });
    if (mode === 'unconfigured') return jsonResponse(400, { available: false, reason: 'invalid-request', detail: 'channel-unconfigured' });
    return jsonResponse(400, { available: false, reason: 'invalid-request', detail: 'channel-unsupported' });
  });
  const api = new SyncApi(zhUiT, zhSyncT);
  const changed = await api.applySyncV2BaselineReset('sha256:old', 'git');
  assert.equal(changed.available, false);
  if (!changed.available) {
    assert.equal(changed.reason, 'invalid-request');
    assert.equal(changed.detail, 'plan-changed');
    assert.equal(namespaceMigrationErrorKind(changed), 'plan-changed');
  }
  mode = 'unconfigured';
  const unconfigured = await api.previewSyncV2BaselineReset('gist');
  assert.equal(unconfigured.available, false);
  if (!unconfigured.available) {
    assert.equal(unconfigured.detail, 'channel-unconfigured');
    assert.equal(namespaceMigrationErrorKind(unconfigured), 'unconfigured');
  }
  mode = 'unsupported';
  const unsupported = await api.previewSyncV2BaselineReset('gist');
  assert.equal(unsupported.available, false);
  if (!unsupported.available) {
    assert.equal(unsupported.detail, 'channel-unsupported');
    assert.equal(namespaceMigrationErrorKind(unsupported), 'unsupported');
  }
})

test('issue #223：SyncApi 把 channel 透传到 v2 请求（body / query）', async () => {
  const calls: FetchCall[] = []
  installFetchMock((call) => {
    calls.push(call)
    if (call.url.includes('/sync/v2/diff')) {
      return jsonResponse(200, {
        available: true,
        data: { total: 0, byClass: { 'local-only': 0, 'remote-only': 0, both: 0, new: 0, conflict: 0, unknown: 0 }, entries: [] },
      })
    }
    if (call.url.includes('/sync/v2/run')) return jsonResponse(200, { available: true, data: { enqueued: [], busy: false, report: null } })
    if (call.url.includes('/sync/v2/versions')) return jsonResponse(200, { available: true, data: { versions: [] } })
    if (call.url.includes('/sync/v2/snapshot-objects')) {
      return jsonResponse(200, {
        available: true,
        data: { snapshotId: 'v2git:abc', objects: [], nonObjectSections: [], skipped: { redacted: 0, excluded: 0, other: 0 } },
      })
    }
    if (call.url.includes('/sync/v2/restore-batch')) {
      return jsonResponse(200, { available: true, data: { snapshotId: 'v2hist:x', items: [], restored: 0, noop: 0, failed: 0 } })
    }
    return jsonResponse(200, { available: true, data: {} })
  })
  const api = new SyncApi(zhUiT, zhSyncT)
  await api.previewDiff('webdav')
  await api.runSyncV2(['settings'], { direction: 'push', channel: 's3' })
  await api.v2Versions({ channel: 'webdav', fetch: false })
  await api.snapshotObjects('v2git:abc', 's3')
  await api.restoreBatch('v2hist:x', [], 'webdav')
  const find = (path: string): FetchCall => {
    const call = calls.find((c) => c.url.includes(path))
    assert.ok(call !== undefined, 'missing request: ' + path)
    return call
  }
  assert.deepEqual(JSON.parse(String(find('/sync/v2/diff').init?.body ?? '{}')), { channel: 'webdav' })
  const runBody = JSON.parse(String(find('/sync/v2/run').init?.body ?? '{}')) as Record<string, unknown>
  assert.equal(runBody['channel'], 's3')
  const versionsUrl = new URL('http://x' + find('/sync/v2/versions').url)
  assert.equal(versionsUrl.searchParams.get('channel'), 'webdav')
  const objectsUrl = new URL('http://x' + find('/sync/v2/snapshot-objects').url)
  assert.equal(objectsUrl.searchParams.get('channel'), 's3')
  const restoreBody = JSON.parse(String(find('/sync/v2/restore-batch').init?.body ?? '{}')) as Record<string, unknown>
  assert.equal(restoreBody['channel'], 'webdav')
})
