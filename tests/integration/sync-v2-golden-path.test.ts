/**
 * Sync 2.0 · v2 端到端金路径（Work #W20）—— 本地裸仓，无网络。
 *
 * 链路：push → 远端被第三方改 → pull → 冲突 → 恢复，外加三条硬断言：
 *  ① 中途失败**可续**：已落地单元不重做、失败单元按持久化的 attempts 继续计数；
 *  ② 失败**不推进基线**：`baselineComplete === false` 时基线文件逐字节不变；
 *  ③ 冲突/失败**在只读数据面可见**：`/sync/v2/tasks` 读的是真队列；`/diff` `/conflict`
 *     `/devices` `/undo` 的五个注入源在本构建不存在 ⇒ 端点必须 `available:false` +
 *     `state-unreadable`，**不得**回 `available:true` 配空数组（那是把「不知道」说成「没有」）。
 *
 * 为什么用裸仓而不是 mock：`GitProvider` 真正需要的只有 `git` 与一个工作副本；裸仓给了
 * 「第三方也在写同一个远端」的真实性，且完全不触网（remote.origin.url 是本地路径，测试里
 * 有一条断言钉住这一点）。
 *
 * 未落地层的处理（不允许绕过）：v2 的 diff/devices/conflicts/versions/undo 五个数据源
 * 目前没有实体（`src/sync/v2/engine/port.ts` 只接 `queue`，`requireSource()` 抛
 * `capability-missing`）。因此「冲突在数据面可见」这一条**只验到诚实拒绝那一半**，
 * 报告里按 NOT VERIFIED 处理并写明继续所需前置条件，不用假源冒充。
 *
 * i18n：本文件所有断言消息与桩数据均为 ASCII；中文只出现在注释里。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { GitProvider } from '../../src/sync/v2/providers/git-provider.ts';
import {
  resolveMirrorWriteStrategy,
  writeGuarded,
} from '../../src/sync/v2/providers/write-guard.ts';
import { isProviderConflict } from '../../src/sync/v2/providers/errors.ts';
import { hashBytes } from '../../src/sync/v2/core/merge.ts';
import { createSyncGroup } from '../../src/sync/v2/coordinator/sync-group.ts';
import type { RetrySink, SyncRunResult } from '../../src/sync/v2/coordinator/sync-group.ts';
import type { SectionPlanItem } from '../../src/sync/v2/coordinator/types.ts';
import type { RemoteObservation } from '../../src/sync/v2/coordinator/safety-gate.ts';
import { PersistentTaskQueue } from '../../src/sync/v2/state/task-queue.ts';
import { createSyncV2Engine } from '../../src/sync/v2/engine/port.ts';
import {
  MANIFEST_V2_SCHEMA,
  MANIFEST_V2_VERSION,
  type ContentHash,
  type ManifestV2,
} from '../../src/sync/v2/contracts.ts';
import { serializeManifestV2 } from '../../src/sync/v2/model/manifest.ts';
import { syncV2Routes } from '../../src/routes/sync-v2.ts';
import { routeSpecOf } from '../../src/routes/kit.ts';
import type { WebRoute } from '../../src/routes/kit.ts';
import type { RoutesEnv } from '../../src/routes/context.ts';
import type { GitAuthor, GitExecFn } from '../../src/sync/git/git-transport.ts';

/* ------------------------------------------------------------------ git 底座 */

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** 恒不抛的运行器：退出码与输出都是断言素材，不能被 Promise 拒绝吞掉。 */
function run(
  cmd: string,
  args: readonly string[],
  cwd: string | null,
  env: Record<string, string>,
  timeoutMs = 60_000,
): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      [...args],
      {
        ...(cwd === null ? {} : { cwd }),
        env: { ...process.env, ...env },
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        const raw = error === null ? 0 : (error as { code?: unknown }).code;
        const code = typeof raw === 'number' ? raw : error === null ? 0 : 1;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/** 关掉系统/全局配置与交互提示：autocrlf 与 gpg 签名会让跨机字节与退出码漂移。 */
const GIT_DEFAULTS: readonly string[] = [
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.autocrlf=false',
  '-c',
  'core.safecrlf=false',
  '-c',
  'advice.mergeConflict=false',
  // 身份显式给出：`GIT_CONFIG_GLOBAL` 指向空文件后，全局 user.name/email 不再生效。
  '-c',
  'user.name=golden-path',
  '-c',
  'user.email=golden-path@example.invalid',
];

const GIT_AUTHOR: GitAuthor = { name: 'golden-path', email: 'golden-path@example.invalid' };

function makeExec(gitEnv: Record<string, string>): GitExecFn {
  return async (cmd, args, opts) => {
    const result = await run(
      cmd,
      [...GIT_DEFAULTS, ...args],
      opts.cwd ?? null,
      { ...gitEnv, ...(opts.env ?? {}) },
      opts.timeoutMs ?? 60_000,
    );
    return { stdout: result.stdout, stderr: result.stderr, code: result.code };
  };
}

/* ------------------------------------------------------------------ 数据面替身 */

function fakeRequest(options: { method?: string; body?: string; url?: string } = {}): IncomingMessage {
  const req = {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (options.body !== undefined) yield Buffer.from(options.body, 'utf8');
    },
  };
  return req as unknown as IncomingMessage;
}

interface CapturedResponse {
  res: ServerResponse;
  status: () => number;
  body: () => Record<string, unknown>;
}

function fakeResponse(): CapturedResponse {
  const state = { status: 0, text: '' };
  const res = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status;
      this.headersSent = true;
      return this;
    },
    end(payload?: string) {
      state.text = payload ?? '';
      return this;
    },
  };
  return {
    res: res as unknown as ServerResponse,
    status: () => state.status,
    body: () => JSON.parse(state.text) as Record<string, unknown>,
  };
}

async function callRoute(
  routes: readonly WebRoute[],
  path: string,
  options: { method?: string; body?: string; url?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const route = routes.find((candidate) => routeSpecOf(candidate)?.path === path);
  assert.ok(route !== undefined, 'route missing: ' + path);
  const captured = fakeResponse();
  await route.handler(fakeRequest(options), captured.res);
  return { status: captured.status(), body: captured.body() };
}

/* ------------------------------------------------------------------ manifest 工具 */

interface ManifestEntry {
  path: string;
  hash: ContentHash;
  size: number;
}

/** 造一份通过 `validateManifestV2` 的清单（generation 与 parent 必须连号）。 */
function manifestOf(options: {
  generation: number;
  parentGeneration: number | null;
  providerId: string;
  entries: readonly ManifestEntry[];
  capabilities: readonly string[];
  createdAt: string;
}): ManifestV2 {
  const objects: ManifestV2['objects'] = {};
  for (const entry of options.entries) {
    objects[entry.path] = { path: entry.path, hash: entry.hash, size: entry.size, kind: 'file' };
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-golden',
    generation: options.generation,
    parentGeneration: options.parentGeneration,
    createdAt: options.createdAt,
    deviceId: 'device-golden',
    providerId: options.providerId,
    objects,
    tombstones: {},
    // 本测试只关心 objects/revision 链：sections 空表就是「没有分区级摘要」这一真实状态。
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: [...options.capabilities] as ManifestV2['capabilitiesUsed'],
  };
}

function toBytes(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'utf8'));
}

function hashOf(text: string): ContentHash {
  return hashBytes(toBytes(text));
}

/**
 * 续跑任务落库适配器（接线层职责）。
 *
 * 为什么需要它：`SyncGroup.taskDraft()`（src/sync/v2/coordinator/sync-group.ts:144）把
 * `trigger` 一起塞进 payload，而 `TASK_PAYLOAD_ALLOWED_KEYS`（src/sync/v2/state/task-queue.ts:79-94，
 * 校验在 :613-621）不含 `trigger` ⇒ 把队列**直接**当 RetrySink 时，每一次可重试失败的重试任务
 * 都会被队列拒收，只留一条 `retry task enqueue failed: task payload rejected: 'trigger' is not an
 * allowed payload key` 的 diagnostics，续跑任务永远落不了库。这是**别人层**的缺陷（报告里记作
 * D-1），本文件不改那两处源码，只在接线处做一次显式白名单投影；缺陷本身就由 S2 的
 * 「direct sink」探针断言，修好后自动走另一支。
 */
function legalRetrySink(queue: PersistentTaskQueue): RetrySink {
  return {
    async enqueue(task) {
      const payload = task.payload as { sectionId?: unknown } | null;
      const sectionId = payload === null ? undefined : payload.sectionId;
      const projected: Record<string, unknown> = typeof sectionId === 'string' ? { sectionId } : {};
      return queue.enqueue({ ...task, payload: projected });
    },
  };
}

/* ------------------------------------------------------------------ 金路径 */

const FIXED_NOW = Date.parse('2026-12-02T10:00:00.000Z');
const FIXED_STAMP = '2026-12-02T10:00:00.000Z';

const KEY_SETTINGS = 'settings/dsh-settings.json';
const KEY_UI = 'ui/dsh-ui.json';
const KEY_MCP = 'mcp/servers.json';

const BODY_SETTINGS_V1 = '{"theme":"dark","locale":"zh-CN"}\n';
const BODY_SETTINGS_LOCAL = '{"theme":"dark","locale":"zh-CN","local":true}\n';
const BODY_SETTINGS_REMOTE = '{"theme":"light","locale":"zh-CN"}\n';
const BODY_UI = '{"density":"compact"}\n';
const BODY_MCP = '{"servers":[]}\n';

test('v2 golden path: push -> third-party change -> pull conflict -> recovery (local bare repo)', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-cm-golden-'));
  const remoteBare = join(base, 'remote.git');
  const localWork = join(base, 'local');
  const thirdWork = join(base, 'third');
  const syncDir = join(base, 'sync');
  const baselineFile = join(base, 'baseline.json');
  const gitConfigFile = join(base, 'gitconfig');

  const gitEnv: Record<string, string> = {
    GIT_CONFIG_GLOBAL: gitConfigFile,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
  };
  const exec = makeExec(gitEnv);
  const git = (args: readonly string[], cwd: string | null = null): Promise<RunResult> =>
    run('git', [...GIT_DEFAULTS, ...args], cwd, gitEnv);

  try {
    /* ------------------------------------------------ S0 夹具：裸仓 + 工作副本 */
    await writeFile(gitConfigFile, '', 'utf8');
    await mkdir(syncDir, { recursive: true });

    const bareInit = await git(['init', '--bare', '--initial-branch=main', remoteBare]);
    assert.equal(bareInit.code, 0, 'bare init failed: ' + bareInit.stderr);

    await mkdir(localWork, { recursive: true });
    assert.equal((await git(['init', '--initial-branch=main'], localWork)).code, 0);
    await writeFile(join(localWork, 'README.md'), '# golden path\n', 'utf8');
    assert.equal((await git(['add', '--', 'README.md'], localWork)).code, 0);
    assert.equal(
      (await git(['commit', '-m', 'seed', '--', 'README.md'], localWork)).code,
      0,
      'seed commit failed',
    );
    assert.equal((await git(['remote', 'add', 'origin', remoteBare], localWork)).code, 0);
    assert.equal((await git(['push', '-u', 'origin', 'main'], localWork)).code, 0);

    // 无网络的证据：remote 是本地文件系统路径，不是 URL。
    const remoteUrl = await git(['config', '--get', 'remote.origin.url'], localWork);
    assert.equal(remoteUrl.stdout.trim(), remoteBare, 'remote origin must be a local path');

    const provider = new GitProvider({
      workdir: localWork,
      objectsRoot: 'objects',
      remote: 'origin',
      branch: 'main',
      author: GIT_AUTHOR,
      exec,
      timeoutMs: 60_000,
      id: 'git-golden',
    });
    await provider.connect();

    let baselineBytes = '';

    await t.test('S1 push: capability honesty + first object lands on the remote', async () => {
      // 能力诚实：git 没有对象级 conditional-write（push 的 CAS 在分支 ref 级）⇒ 必须降级。
      const strategy = resolveMirrorWriteStrategy(provider.capabilities);
      assert.equal(strategy.kind, 'degraded', 'git must not claim conditional-write');
      assert.equal(provider.capabilities.has('conditional-write'), false);

      const result = await writeGuarded(provider, KEY_SETTINGS, toBytes(BODY_SETTINGS_V1), { kind: 'absent' });
      assert.equal(result.guard, 'recheck', 'degraded path must be reported as recheck');
      assert.equal(result.degraded, true);
      assert.ok(typeof result.notice === 'string' && result.notice.length > 0, 'degraded write needs a notice');

      // 本地与远端都真的落了这份字节。
      assert.equal(await readFile(join(localWork, 'objects', KEY_SETTINGS), 'utf8'), BODY_SETTINGS_V1);
      const remoteShow = await git(['--git-dir', remoteBare, 'show', 'main:objects/' + KEY_SETTINGS]);
      assert.equal(remoteShow.code, 0, 'remote must carry the object: ' + remoteShow.stderr);
      assert.equal(remoteShow.stdout, BODY_SETTINGS_V1);

      baselineBytes = serializeManifestV2(
        manifestOf({
          generation: 1,
          parentGeneration: null,
          providerId: provider.id,
          entries: [{ path: KEY_SETTINGS, hash: hashOf(BODY_SETTINGS_V1), size: toBytes(BODY_SETTINGS_V1).byteLength }],
          capabilities: [...provider.capabilities],
          createdAt: FIXED_STAMP,
        }),
      );
      await writeFile(baselineFile, baselineBytes, 'utf8');
    });

    const planS2: SectionPlanItem[] = [
      { sectionId: 'settings', providerId: provider.id },
      { sectionId: 'mcp', providerId: provider.id },
    ];

    let partial: SyncRunResult | undefined;

    await t.test('S2 interrupted run: landed part persists, failed part does not advance baseline', async () => {
      const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2'), now: () => FIXED_NOW, random: () => 0.5 });
      const executed: string[] = [];
      const group = createSyncGroup({
        groupId: 'group-golden',
        mode: 'mirror',
        providers: [provider],
        retrySink: legalRetrySink(queue),
        now: () => FIXED_NOW,
        random: () => 0.5,
        executor: {
          async execute(item) {
            executed.push(item.sectionId);
            if (item.sectionId === 'mcp') {
              // 传输层超时：可重试 + 不推进基线。
              throw Object.assign(new Error('simulated transport timeout'), { kind: 'timeout', retryable: true });
            }
            await writeGuarded(provider, KEY_UI, toBytes(BODY_UI), { kind: 'absent' });
            return { status: 'succeeded' };
          },
        },
      });

      const remoteView: RemoteObservation = {
        status: 'ok',
        manifest: manifestOf({
          generation: 1,
          parentGeneration: null,
          providerId: provider.id,
          entries: [{ path: KEY_SETTINGS, hash: hashOf(BODY_SETTINGS_V1), size: toBytes(BODY_SETTINGS_V1).byteLength }],
          capabilities: [...provider.capabilities],
          createdAt: FIXED_STAMP,
        }),
      };

      partial = await group.run({
        trigger: 'manual',
        direction: 'push',
        baseline: JSON.parse(baselineBytes) as ManifestV2,
        remote: remoteView,
        plan: planS2,
      });

      assert.equal(partial.verdict, 'PARTIAL', 'one landed + one failed must be PARTIAL');
      assert.equal(partial.baselineComplete, false, 'baseline must not be complete on partial success');
      assert.deepEqual(partial.landed, [{ sectionId: 'settings', providerId: provider.id }]);
      assert.deepEqual(partial.notLanded, [{ sectionId: 'mcp', providerId: provider.id }]);
      assert.deepEqual(
        partial.baselineAdvance.map((item) => item.sectionId),
        ['settings'],
        'only landed units may advance the baseline',
      );
      assert.deepEqual(executed, ['settings', 'mcp'], 'both units must have been attempted');

      // 已落地部分真的在远端（"不丢已落地部分"）。
      const remoteUi = await git(['--git-dir', remoteBare, 'show', 'main:objects/' + KEY_UI]);
      assert.equal(remoteUi.code, 0, 'landed unit must be on the remote: ' + remoteUi.stderr);
      assert.equal(remoteUi.stdout, BODY_UI);

      // ② 基线文件逐字节不变。
      assert.equal(await readFile(baselineFile, 'utf8'), baselineBytes, 'failed run must not rewrite the baseline');

      // ① 可续：失败单元的续跑计划真的进了持久化队列。
      const queued = await queue.list({ state: 'queued' });
      assert.equal(
        queued.length,
        1,
        'exactly one retry task expected: diagnostics=' + JSON.stringify(partial.diagnostics),
      );
      const retryTask = queued[0];
      assert.ok(retryTask !== undefined);
      assert.equal((retryTask.payload as { sectionId?: string }).sectionId, 'mcp');
      assert.equal(retryTask.attempts, 0);
      assert.equal(retryTask.state, 'queued');
      // 退避时刻由编排层的重试计划给出（队列只负责按 nextAttemptAt 排期，入队那一刻还不设）。
      const retryPlan = partial.retries[0];
      assert.ok(retryPlan !== undefined);
      assert.equal(retryPlan.attemptsAfterFailure, 1);
      assert.equal(retryPlan.nextAttemptAt, new Date(FIXED_NOW + 1000).toISOString());

      // D-1 探针：把队列**直接**当 RetrySink（生产接线形状）时的真实行为。
      // 断言只要求「要么真的落库，要么带原因码明确拒绝」，两种世界都成立；缺陷修好后走第一支。
      const directQueue = new PersistentTaskQueue({
        dir: join(syncDir, 'v2-direct-probe'),
        now: () => FIXED_NOW,
        random: () => 0.5,
      });
      const directRun = await createSyncGroup({
        groupId: 'group-golden',
        mode: 'mirror',
        providers: [provider],
        retrySink: directQueue,
        now: () => FIXED_NOW,
        random: () => 0.5,
        executor: {
          async execute() {
            throw Object.assign(new Error('simulated transport timeout'), { kind: 'timeout', retryable: true });
          },
        },
      }).run({
        trigger: 'manual',
        direction: 'push',
        baseline: JSON.parse(baselineBytes) as ManifestV2,
        remote: remoteView,
        plan: [{ sectionId: 'mcp', providerId: provider.id }],
      });
      assert.equal(directRun.verdict, 'FAIL');
      assert.equal(directRun.baselineComplete, false);
      const directQueued = await directQueue.list({ state: 'queued' });
      if (directQueued.length === 0) {
        // D-1 仍在：必须是「带原因码的拒绝」，不是静默丢任务。
        assert.match(
          directRun.diagnostics.join('|'),
          /task payload rejected/,
          'a refused retry task must be explained in diagnostics, never dropped silently',
        );
        assert.match(directRun.diagnostics.join('|'), /trigger/);
      } else {
        assert.equal(directQueued.length, 1);
        assert.equal(directQueued[0]?.attempts, 0);
      }
    });

    await t.test('S3 resume: only the not-landed unit runs again and attempts keep counting', async () => {
      const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2'), now: () => FIXED_NOW, random: () => 0.5 });
      const executed: string[] = [];
      const itemKey = provider.id + '::mcp';
      const makeGroup = (fail: boolean): ReturnType<typeof createSyncGroup> =>
        createSyncGroup({
          groupId: 'group-golden',
          mode: 'mirror',
          providers: [provider],
          retrySink: legalRetrySink(queue),
          now: () => FIXED_NOW,
          random: () => 0.5,
          executor: {
            async execute(item) {
              executed.push(item.sectionId);
              if (fail) {
                throw Object.assign(new Error('simulated transport timeout again'), {
                  kind: 'timeout',
                  retryable: true,
                });
              }
              await writeGuarded(provider, KEY_MCP, toBytes(BODY_MCP), { kind: 'absent' });
              return { status: 'succeeded' };
            },
          },
        });

      const remote = (): RemoteObservation => ({
        status: 'ok',
        manifest: manifestOf({
          generation: 1,
          parentGeneration: null,
          providerId: provider.id,
          entries: [{ path: KEY_SETTINGS, hash: hashOf(BODY_SETTINGS_V1), size: toBytes(BODY_SETTINGS_V1).byteLength }],
          capabilities: [...provider.capabilities],
          createdAt: FIXED_STAMP,
        }),
      });

      // 第一次续跑仍然失败：attempts 必须从 1 变 2（不是从 0 重来）。
      const again = await makeGroup(true).run({
        trigger: 'resume',
        direction: 'push',
        baseline: JSON.parse(baselineBytes) as ManifestV2,
        remote: remote(),
        plan: [{ sectionId: 'mcp', providerId: provider.id }],
        attempts: { [itemKey]: 1 },
      });
      assert.deepEqual(executed, ['mcp'], 'resume must not re-run landed units');
      assert.equal(again.verdict, 'FAIL');
      assert.equal(again.retries.length, 1);
      const retry = again.retries[0];
      assert.ok(retry !== undefined);
      assert.equal(retry.attemptsAfterFailure, 2, 'attempts must continue from the persisted count');
      assert.equal(again.baselineComplete, false);
      assert.equal(await readFile(baselineFile, 'utf8'), baselineBytes, 'failed resume must not rewrite the baseline');

      // 第二次续跑成功：基线这时才允许推进。
      const done = await makeGroup(false).run({
        trigger: 'resume',
        direction: 'push',
        baseline: JSON.parse(baselineBytes) as ManifestV2,
        remote: remote(),
        plan: [{ sectionId: 'mcp', providerId: provider.id }],
        attempts: { [itemKey]: 2 },
      });
      assert.deepEqual(executed, ['mcp', 'mcp'], 'landed units still must not be re-run');
      assert.equal(done.verdict, 'PASS');
      assert.equal(done.baselineComplete, true);

      const remoteMcp = await git(['--git-dir', remoteBare, 'show', 'main:objects/' + KEY_MCP]);
      assert.equal(remoteMcp.code, 0, 'resumed unit must be on the remote: ' + remoteMcp.stderr);
      assert.equal(remoteMcp.stdout, BODY_MCP);

      baselineBytes = serializeManifestV2(
        manifestOf({
          generation: 2,
          parentGeneration: 1,
          providerId: provider.id,
          entries: [
            { path: KEY_SETTINGS, hash: hashOf(BODY_SETTINGS_V1), size: toBytes(BODY_SETTINGS_V1).byteLength },
            { path: KEY_UI, hash: hashOf(BODY_UI), size: toBytes(BODY_UI).byteLength },
            { path: KEY_MCP, hash: hashOf(BODY_MCP), size: toBytes(BODY_MCP).byteLength },
          ],
          capabilities: [...provider.capabilities],
          createdAt: '2026-12-02T10:05:00.000Z',
        }),
      );
      await writeFile(baselineFile, baselineBytes, 'utf8');
      assert.equal(await readFile(baselineFile, 'utf8'), baselineBytes);
    });

    await t.test('S4 third party moves the same object on the remote', async () => {
      assert.equal((await git(['clone', remoteBare, thirdWork])).code, 0, 'third-party clone failed');
      await mkdir(join(thirdWork, 'objects', 'settings'), { recursive: true });
      await writeFile(join(thirdWork, 'objects', KEY_SETTINGS), BODY_SETTINGS_REMOTE, 'utf8');
      assert.equal((await git(['add', '--', 'objects/' + KEY_SETTINGS], thirdWork)).code, 0);
      assert.equal(
        (await git(['commit', '-m', 'third party edit', '--', 'objects/' + KEY_SETTINGS], thirdWork)).code,
        0,
        'third-party commit failed',
      );
      assert.equal((await git(['push', 'origin', 'main'], thirdWork)).code, 0, 'third-party push failed');

      const remoteShow = await git(['--git-dir', remoteBare, 'show', 'main:objects/' + KEY_SETTINGS]);
      assert.equal(remoteShow.stdout, BODY_SETTINGS_REMOTE, 'remote must now carry the third-party bytes');

      // 本地还不知道这件事：工作副本仍是旧字节（这就是「pull 之前」的真实状态）。
      const localRead = await provider.read({ key: KEY_SETTINGS });
      assert.equal(Buffer.from(localRead).toString('utf8'), BODY_SETTINGS_V1);
      assert.notEqual(hashOf(BODY_SETTINGS_REMOTE), hashOf(BODY_SETTINGS_V1));
    });

    await t.test('S5 pull: divergence is a real git conflict and v2 refuses to overwrite', async () => {
      // 本地也有一次未上行的改动（模拟 push 阶段之前就中断）→ 与第三方分叉。
      const localOnly = new GitProvider({
        workdir: localWork,
        objectsRoot: 'objects',
        remote: '',
        branch: 'main',
        author: GIT_AUTHOR,
        exec,
        timeoutMs: 60_000,
        id: 'git-golden-local',
      });
      await localOnly.connect();
      await localOnly.write(KEY_SETTINGS, toBytes(BODY_SETTINGS_LOCAL));
      assert.equal(await readFile(join(localWork, 'objects', KEY_SETTINGS), 'utf8'), BODY_SETTINGS_LOCAL);

      const fetch = await git(['fetch', 'origin', 'main'], localWork);
      assert.equal(fetch.code, 0, 'fetch failed: ' + fetch.stderr);

      const merge = await git(['merge', 'origin/main'], localWork);
      assert.notEqual(merge.code, 0, 'divergent edits of one file must conflict');
      const mergeText = merge.stdout + merge.stderr;
      assert.match(mergeText, /conflict/i, 'git must report a conflict: ' + mergeText.slice(0, 400));

      const abort = await git(['merge', '--abort'], localWork);
      assert.equal(abort.code, 0, 'merge --abort failed');

      // v2 层：拿陈旧基线当断言去写 → 必须拒绝，且远端一个字节都不动。
      await assert.rejects(
        () => writeGuarded(provider, KEY_SETTINGS, toBytes(BODY_SETTINGS_LOCAL), { kind: 'hash', hash: hashOf(BODY_SETTINGS_V1) }),
        (error: unknown) => {
          assert.equal(isProviderConflict(error), true, 'stale-base write must be a provider conflict');
          return true;
        },
      );
      assert.equal(await readFile(join(localWork, 'objects', KEY_SETTINGS), 'utf8'), BODY_SETTINGS_LOCAL);
      const remoteShow = await git(['--git-dir', remoteBare, 'show', 'main:objects/' + KEY_SETTINGS]);
      assert.equal(remoteShow.stdout, BODY_SETTINGS_REMOTE, 'refused write must not touch the remote');
      assert.equal(await readFile(baselineFile, 'utf8'), baselineBytes, 'conflict must not advance the baseline');
    });

    await t.test('S6 recovery: adopt the remote side, converge, then advance the baseline', async () => {
      // 恢复 = 重做合并并以远端那份为准（保留历史，不重写已推送的提交）。
      assert.equal((await git(['merge', 'origin/main'], localWork)).code !== 0, true, 'merge must conflict again');
      assert.equal((await git(['checkout', '--theirs', '--', 'objects/' + KEY_SETTINGS], localWork)).code, 0);
      assert.equal((await git(['add', '--', 'objects/' + KEY_SETTINGS], localWork)).code, 0);
      assert.equal((await git(['commit', '-m', 'resolve by adopting remote'], localWork)).code, 0);
      assert.equal(await readFile(join(localWork, 'objects', KEY_SETTINGS), 'utf8'), BODY_SETTINGS_REMOTE);

      // 幂等重放：内容已等于远端 → 不得报冲突，也不得重复造提交。
      const recovered = await writeGuarded(provider, KEY_SETTINGS, toBytes(BODY_SETTINGS_REMOTE), {
        kind: 'hash',
        hash: hashOf(BODY_SETTINGS_REMOTE),
      });
      assert.equal(recovered.guard, 'recheck');
      assert.equal(recovered.degraded, true);

      const integrity = await provider.checkIntegrity(
        { key: KEY_SETTINGS, hash: hashOf(BODY_SETTINGS_REMOTE) },
        hashOf(BODY_SETTINGS_REMOTE),
      );
      assert.equal(integrity, 'ok', 'recovered object must verify against the remote bytes');

      // 远端与本地 HEAD 同一提交（push 真的发生了）。
      const remoteHead = await git(['--git-dir', remoteBare, 'rev-parse', 'main']);
      const localHead = await git(['rev-parse', 'HEAD'], localWork);
      assert.equal(remoteHead.stdout.trim(), localHead.stdout.trim(), 'recovery must be pushed');
      const remoteShow = await git(['--git-dir', remoteBare, 'show', 'main:objects/' + KEY_SETTINGS]);
      assert.equal(remoteShow.stdout, BODY_SETTINGS_REMOTE);

      // 恢复成功之后才推进基线（generation 3）。
      baselineBytes = serializeManifestV2(
        manifestOf({
          generation: 3,
          parentGeneration: 2,
          providerId: provider.id,
          entries: [
            { path: KEY_SETTINGS, hash: hashOf(BODY_SETTINGS_REMOTE), size: toBytes(BODY_SETTINGS_REMOTE).byteLength },
            { path: KEY_UI, hash: hashOf(BODY_UI), size: toBytes(BODY_UI).byteLength },
            { path: KEY_MCP, hash: hashOf(BODY_MCP), size: toBytes(BODY_MCP).byteLength },
          ],
          capabilities: [...provider.capabilities],
          createdAt: '2026-12-02T10:10:00.000Z',
        }),
      );
      await writeFile(baselineFile, baselineBytes, 'utf8');
      assert.equal(await readFile(baselineFile, 'utf8'), baselineBytes);
    });

    await t.test('S7 data plane: tasks are real; missing sources refuse instead of pretending', async () => {
      const queue = new PersistentTaskQueue({ dir: join(syncDir, 'v2'), now: () => FIXED_NOW, random: () => 0.5 });
      const engine = createSyncV2Engine({ queue });
      const gates: string[] = [];
      const env = {
        syncDir,
        msg: (key: string) => key,
        withMutationGate: (op: string, handler: unknown) => {
          gates.push(op);
          return handler;
        },
        syncV2Engine: engine,
      } as unknown as RoutesEnv;
      const routes = syncV2Routes(env);

      // ③ 前半：失败/重试任务在只读数据面可见（真队列，真投影）。
      const tasks = await callRoute(routes, '/api/dsh-config-manager/sync/v2/tasks', { method: 'GET' });
      assert.equal(tasks.status, 200);
      assert.equal(tasks.body['available'], true);
      const rows = tasks.body['data'] as Array<Record<string, unknown>>;
      assert.ok(Array.isArray(rows) && rows.length >= 1, 'retry task must be visible through /tasks');
      assert.equal(rows[0]?.['state'], 'queued');
      assert.equal('payload' in (rows[0] ?? {}), false, 'payload must never be projected');

      // ③ 后半：冲突/差异源不存在 ⇒ 四个端点必须诚实拒绝，不得 available:true。
      const refusals: ReadonlyArray<{ path: string; method: string; body?: string; detailPart: string }> = [
        { path: '/api/dsh-config-manager/sync/v2/diff', method: 'POST', body: '{}', detailPart: 'diff' },
        {
          path: '/api/dsh-config-manager/sync/v2/conflict',
          method: 'POST',
          body: JSON.stringify({ path: KEY_SETTINGS }),
          detailPart: 'conflicts',
        },
        { path: '/api/dsh-config-manager/sync/v2/devices', method: 'GET', detailPart: 'devices' },
        {
          path: '/api/dsh-config-manager/sync/v2/undo',
          method: 'POST',
          body: JSON.stringify({ txId: 'tx-1' }),
          detailPart: 'undo',
        },
      ];
      for (const refusal of refusals) {
        const answer = await callRoute(routes, refusal.path, {
          method: refusal.method,
          ...(refusal.body === undefined ? {} : { body: refusal.body }),
        });
        assert.equal(answer.status, 503, 'unimplemented source must answer 503: ' + refusal.path);
        assert.equal(answer.body['available'], false, 'must not pretend to have data: ' + refusal.path);
        assert.equal(answer.body['reason'], 'state-unreadable');
        assert.equal('data' in answer.body, false, 'unavailable answers carry no data field: ' + refusal.path);
        assert.match(
          String(answer.body['detail']),
          /capability-missing/,
          'detail must name the missing source: ' + refusal.path,
        );
        assert.match(String(answer.body['detail']), new RegExp(refusal.detailPart));
      }

      // 直接对端口取证：五个源缺失是 `capability-missing`，不是空数组。
      await assert.rejects(
        () => engine.previewDiff(null),
        (error: unknown) => {
          assert.equal((error as { code?: string }).code, 'capability-missing');
          return true;
        },
      );

      // dashboard 同时需要 diff/device 两源 → 同样拒绝，不给「0/0/0/0/0」当数据。
      const dashboard = await callRoute(routes, '/api/dsh-config-manager/sync/v2/dashboard', { method: 'GET' });
      assert.equal(dashboard.status, 503);
      assert.equal(dashboard.body['available'], false);
      assert.equal('data' in dashboard.body, false);
    });
  } finally {
    await rm(base, { recursive: true, force: true });
    assert.equal(existsSync(base), false, 'temporary fixture must be removed');
    const leftovers = (await readdir(tmpdir())).filter((name) => name === base.split(/[\\/]/).pop());
    assert.deepEqual(leftovers, [], 'no fixture directory may survive the run');
  }
});
