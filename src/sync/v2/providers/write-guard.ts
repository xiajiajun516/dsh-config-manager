/**
 * 条件写与镜像降级（R-06）。
 *
 * R-06 的成因：不同通道的「条件写」方言并不等价（S3 家族里 OSS 只有
 * `x-oss-forbid-overwrite`＝只能表达「不许覆盖」，表达不了「必须匹配某个版本」）。
 * 如果能力集一律声明 `conditional-write`，协调层就会以为并发被保护了，而实际上
 * 写是盲写 —— 这就是「假成功」窗口。
 *
 * 本文件的三个不变量：
 *   1. 声明了 `conditional-write` 才走 CAS；没声明**绝不**假装保护并发；
 *   2. 无条件写通道一律降级成「单写者 + 版本复核」，写前校验 expectedCurrentHash、
 *      写后复核远端内容；复核发现被改就抛 conflict（**事后一定能发现**，不是必保成功）；
 *   3. 降级必须带 `notice`，由调用方原样展示给用户 —— 措辞不许弱化。
 */
import type {
  ContentHash,
  ProviderCapability,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { isSyncTransportError } from '../../transport.ts';
import {
  assertCapability,
  isProviderConflict,
  isUnsupportedCapability,
  providerConflict,
  unsupportedCapability,
} from './errors.ts';

/** 期望的远端当前状态：要么是某个确定内容，要么「必须不存在」。 */
export type ExpectedCurrent =
  | { kind: 'hash'; hash: ContentHash }
  | { kind: 'absent' }
  /**
   * 「刚刚的列举已经证明它不存在」。
   *
   * 与 `absent` 的差别只有一件事：调用方在**同一轮**里刚拿到过一份成功的对象列举，
   * 且列举中没有这个键。此时再花一次往返去 GET 一遍「不存在」，拿不到任何新信息；
   * 而条件写通道的 `If-None-Match: *`（S3 的 `x-oss-forbid-overwrite` 亦然）本身就是
   * 完整的「必须不存在」断言，冲突时会以 412/409 回来。
   *
   * 无条件写能力的通道**不享受**这条捷径：它没有服务端断言，只能靠写前核对。
   */
  | { kind: 'absent-listed' }
  /**
   * 「远端此刻是 `hash` 那份内容，版本令牌是 `version`」——两个事实取自**同一次列举**。
   *
   * 条件写通道可以直接 `If-Match: version`：只要远端还是被列举的那一版就被接受，
   * 被别人改过则以 412 回来。这与「把全文读回来自己算 hash」等价（同一版本 ⇒ 同一内容），
   * 但省掉「取版本 → 读全文 → 复核版本」三次往返。
   */
  | { kind: 'version-pinned'; version: string; hash: ContentHash };

/** 单写者 + 版本复核的降级口径（唯一一种降级，避免出现多种「半保护」）。 */
export const DEGRADED_WRITE_MODE = 'single-writer-recheck';

/** 降级提示文案：必须承认「不能防止并发写」，只承诺「事后能发现」。 */
export const DEGRADED_WRITE_NOTICE =
  'This channel has no object-level conditional write; degraded to single writer + post-write verification: the remote is checked before the write and re-read afterwards. '
  + 'Concurrent writes are only detected afterwards and overwriting cannot be prevented. Keep exactly one sync client writing this channel at a time.';

/** 条件写的落地策略。 */
export type MirrorWriteStrategy =
  | { kind: 'conditional'; capability: 'conditional-write'; notice: null }
  | {
      kind: 'degraded';
      capability: null;
      mode: typeof DEGRADED_WRITE_MODE;
      reason: 'no-conditional-write';
      notice: string;
    };

/** 判定策略：只看能力集，不看通道类型（能力集才是唯一权威）。 */
export function resolveMirrorWriteStrategy(
  capabilities: ReadonlySet<string>,
): MirrorWriteStrategy {
  if (capabilities.has('conditional-write')) {
    return { kind: 'conditional', capability: 'conditional-write', notice: null };
  }
  return {
    kind: 'degraded',
    capability: null,
    mode: DEGRADED_WRITE_MODE,
    reason: 'no-conditional-write',
    notice: DEGRADED_WRITE_NOTICE,
  };
}

/** 受保护写入的结果。 */
export interface GuardedWriteResult {
  ref: RemoteObjectRef;
  /** conditional = 真的用了 CAS；recheck = 降级路径 */
  guard: 'conditional' | 'recheck';
  /** 是否走了降级路径（调用方必须据此提示用户） */
  degraded: boolean;
  /** 降级时必填，非降级为 undefined */
  notice: string | undefined;
  /** 写后复核发生在本次写后（immediate）还是延后到批 flush/push（deferred-to-batch-flush）。 */
  postWriteVerification?: 'immediate' | 'deferred-to-batch-flush';
}

/** 受保护删除的结果。 */
export interface GuardedRemoveResult {
  guard: 'conditional' | 'recheck';
  degraded: boolean;
  notice: string | undefined;
  /** 删后复核发生在本次删后（immediate）还是延后到批 flush/push（deferred-to-batch-flush）。 */
  postWriteVerification?: 'immediate' | 'deferred-to-batch-flush';
}

/** 批写/批删的写后复核视图：pinned = 本次提交/删除后的验证 pin；deferred = 延后到 flush/push。 */
export type PostWriteVerifyView =
  | { readonly kind: 'pinned'; read(ref: RemoteObjectRef): Promise<Uint8Array> }
  | { readonly kind: 'deferred'; readonly detail: string };

/** 可选 provider 钩子（不改冻结 SyncProvider 签名）；Git provider 实现之。 */
export interface PostWriteVerifiableProvider {
  openWritePostVerify?(): Promise<PostWriteVerifyView>;
}

/**
 * 可选 provider 钩子：默认 pin 上的写前预检不符时，给出以显式 fetch 得到的远端
 * 固定 pin 读取的复核视图（不移动 defaultPin、不读共享工作树/HEAD）。
 * 用于区分「默认 pin 陈旧」与「远端真的冲突」。
 */
export interface PreWriteVerifiableProvider {
  openWritePreVerify?(): Promise<PostWriteVerifyView>;
}

/**
 * 批写/批删复核延后说明：必须显性交代，不能静默跳过。
 * Git provider 在 flushBatch push 成功后以「本次推送提交的 committed tree」核验全部批内写/删；
 * 核验失败报 conflict（远端 push 已发生，不回滚远端，下次 openRemotePin 会看到该提交）。
 */
export const BATCH_POST_WRITE_DEFERRED_NOTICE =
  'Post-write verification is deferred to batch flush/push: this operation only stages in the v2 workdir; '
  + 'flushBatch commits, pushes and verifies every staged write/delete against the pushed committed tree '
  + '(a verification failure at flush is reported as conflict and never silently skipped).';

/** 读取远端当前对象：区分「确证不存在」与「读失败」。 */
type KeyReader = (key: string) => Promise<Uint8Array>;

async function readCurrent(
  provider: SyncProvider,
  key: string,
  readKey?: KeyReader,
): Promise<{ kind: 'present'; bytes: Uint8Array } | { kind: 'missing' }> {
  try {
    const bytes = readKey === undefined ? await provider.read({ key }) : await readKey(key);
    return { kind: 'present', bytes };
  } catch (err) {
    if (isSyncTransportError(err) && err.kind === 'notfound') return { kind: 'missing' };
    throw err;
  }
}

/** 校验远端当前内容与期望一致；不一致直接冲突（不写、不删）。 */
async function assertExpectedCurrent(
  provider: SyncProvider,
  key: string,
  expected: ExpectedCurrent,
  readKey?: KeyReader,
): Promise<void> {
  const current = await readCurrent(provider, key, readKey);
  if (expected.kind === 'absent' || expected.kind === 'absent-listed') {
    if (current.kind === 'present') {
      throw providerConflict(
        provider.id,
        key,
        `expected the remote object to be absent (treated as a create), but it exists ${hashBytes(current.bytes)}`,
      );
    }
    return;
  }
  if (current.kind === 'missing') {
    throw providerConflict(
      provider.id,
      key,
      `expected remote content ${expected.hash}, but the object is gone`,
    );
  }
  const actual = hashBytes(current.bytes);
  if (actual !== expected.hash) {
    throw providerConflict(provider.id, key, `expected remote content ${expected.hash}, found ${actual}`);
  }
}

/** 取版本令牌；能力集没有 object-version 时返回 undefined（不是错误）。 */
async function versionOf(provider: SyncProvider, key: string): Promise<string | undefined> {
  if (!provider.capabilities.has('object-version')) return undefined;
  try {
    return await provider.getVersion(key);
  } catch (err) {
    // 对象不存在（例如 expected=absent 的首次写）→ 没有版本，正常。
    if (isSyncTransportError(err) && err.kind === 'notfound') return undefined;
    throw err;
  }
}

/**
 * 原子化校验期望内容并绑定版本令牌（BUG-22）。
 *
 * 旧实现先 `read()` 验 hash、再 `getVersion()` 取 ETag：两步之间若他机推进了远端，
 * `getVersion()` 会拿到**他机的新版本**，随后的 `ifMatch` 就会成功覆盖别人。
 *
 * 这里用「读前取版本 → 读并验内容 → 读后复核版本一致」把内容与版本钉死在同一快照上：
 * - 任一窗口有并发改写，`versionBefore !== versionAfter` 立刻报 conflict；
 * - 若 provider 自身提供单次原子 `readWithVersion`，优先直走单次调用。
 */
interface AtomicVersionReader {
  readWithVersion(ref: RemoteObjectRef): Promise<{ readonly bytes: Uint8Array; readonly version: string | undefined }>;
}

function hasAtomicVersionReader(provider: SyncProvider): provider is SyncProvider & AtomicVersionReader {
  return typeof (provider as Partial<AtomicVersionReader>).readWithVersion === 'function';
}

async function verifyExpectedAndPinVersion(
  provider: SyncProvider,
  key: string,
  expected: ExpectedCurrent,
): Promise<string | undefined> {
  // 「列举已把内容与版本钉在同一快照上」⇒ 不需要任何读往返，直接把该版本当 CAS 断言。
  if (expected.kind === 'version-pinned') return expected.version;
  if (hasAtomicVersionReader(provider) && expected.kind === 'hash') {
    let snapshot: { readonly bytes: Uint8Array; readonly version: string | undefined };
    try {
      snapshot = await provider.readWithVersion({ key });
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') {
        throw providerConflict(
          provider.id,
          key,
          `expected remote content ${expected.hash}, but the object is gone`,
        );
      }
      throw err;
    }
    const actual = hashBytes(snapshot.bytes);
    if (actual !== expected.hash) {
      throw providerConflict(provider.id, key, `expected remote content ${expected.hash}, found ${actual}`);
    }
    return snapshot.version;
  }

  const versionBefore = await versionOf(provider, key);
  await assertExpectedCurrent(provider, key, expected);
  const versionAfter = await versionOf(provider, key);
  if (versionBefore !== versionAfter) {
    throw providerConflict(
      provider.id,
      key,
      `remote version changed during pre-write verification (${versionBefore ?? 'absent'} -> ${versionAfter ?? 'absent'})`,
    );
  }
  return versionBefore;
}

/** 降级路径的写后复核：远端必须等于刚写的字节，否则说明被别人覆盖。 */
async function recheckAfterWrite(
  provider: SyncProvider,
  key: string,
  body: Uint8Array,
  readKey?: KeyReader,
): Promise<void> {
  const after = await readCurrent(provider, key, readKey);
  if (after.kind === 'missing') {
    throw providerConflict(provider.id, key, 'post-write verification found no object (possibly deleted concurrently)');
  }
  const expectedHash = hashBytes(body);
  const actualHash = hashBytes(after.bytes);
  if (actualHash !== expectedHash) {
    throw providerConflict(
      provider.id,
      key,
      `post-write verification found the content changed concurrently: expected ${expectedHash}, found ${actualHash}`,
    );
  }
}

function postWriteVerifierOf(provider: SyncProvider): PostWriteVerifiableProvider | undefined {
  const candidate = provider as SyncProvider & Partial<PostWriteVerifiableProvider>;
  return typeof candidate.openWritePostVerify === 'function' ? candidate : undefined;
}

function preWriteVerifierOf(provider: SyncProvider): PreWriteVerifiableProvider | undefined {
  const candidate = provider as SyncProvider & Partial<PreWriteVerifiableProvider>;
  return typeof candidate.openWritePreVerify === 'function' ? candidate : undefined;
}

/** 写前预检：默认 pin 不符时，若 provider 提供新鲜远端固定 pin 视图则再核对一次。 */
async function assertExpectedCurrentFresh(
  provider: SyncProvider,
  key: string,
  expected: ExpectedCurrent,
): Promise<void> {
  try {
    await assertExpectedCurrent(provider, key, expected);
  } catch (err) {
    if (!isProviderConflict(err)) throw err;
    const hook = preWriteVerifierOf(provider);
    if (hook?.openWritePreVerify === undefined) throw err;
    const view = await hook.openWritePreVerify();
    if (view.kind !== 'pinned') throw err;
    await assertExpectedCurrent(provider, key, expected, (k) => view.read({ key: k }));
  }
}

/** provider 抛出的写/删冲突统一成 provider-conflict 码，同时保留原始说明。 */
function asProviderConflict(
  provider: SyncProvider,
  key: string,
  err: unknown,
): unknown {
  if (isSyncTransportError(err) && err.kind === 'conflict' && !isProviderConflict(err)) {
    return providerConflict(provider.id, key, `provider rejected the mutation: ${err.message}`);
  }
  return err;
}

/** 单写后的复核：优先用 provider 的本次验证 pin 视图；批写返回 deferred（由 flush 复核）。 */
async function verifyWriteAfter(
  provider: SyncProvider,
  key: string,
  body: Uint8Array,
): Promise<{ readonly deferred: boolean }> {
  const hook = postWriteVerifierOf(provider);
  if (hook?.openWritePostVerify !== undefined) {
    const view = await hook.openWritePostVerify();
    if (view.kind === 'deferred') return { deferred: true };
    await recheckAfterWrite(provider, key, body, (k) => view.read({ key: k }));
    return { deferred: false };
  }
  await recheckAfterWrite(provider, key, body);
  return { deferred: false };
}

/** 单删后的复核：优先用 provider 的本次验证 pin 视图；批删返回 deferred（由 flush 复核）。 */
async function verifyRemoveAfter(
  provider: SyncProvider,
  key: string,
): Promise<{ readonly deferred: boolean }> {
  const hook = postWriteVerifierOf(provider);
  if (hook?.openWritePostVerify !== undefined) {
    const view = await hook.openWritePostVerify();
    if (view.kind === 'deferred') return { deferred: true };
    const after = await readCurrent(provider, key, (k) => view.read({ key: k }));
    if (after.kind === 'present') {
      throw providerConflict(
        provider.id,
        key,
        'post-delete verification found the object still present (possibly recreated concurrently)',
      );
    }
    return { deferred: false };
  }
  const after = await readCurrent(provider, key);
  if (after.kind === 'present') {
    throw providerConflict(
      provider.id,
      key,
      'post-delete verification found the object still present (possibly recreated concurrently)',
    );
  }
  return { deferred: false };
}

/**
 * 受保护写入。
 *
 * expected 是**调用方对远端当前状态的断言**，不是「本地内容」：
 *  - `{kind:'hash'}`：远端必须是这份内容（CAS 的语义源头）；
 *  - `{kind:'absent'}`：远端必须不存在（新建）。
 *
 * 声明了 `conditional-write` 但服务端不返回版本令牌时，也走降级路径并在 notice 里
 * 说明「服务端未返回版本令牌」，不谎称 CAS 成功。
 */
export async function writeGuarded(
  provider: SyncProvider,
  key: string,
  body: Uint8Array,
  expected: ExpectedCurrent,
): Promise<GuardedWriteResult> {
  assertCapability(provider, 'write');
  const strategy = resolveMirrorWriteStrategy(provider.capabilities);

  if (strategy.kind === 'conditional') {
    // 期望「不存在」时不需要版本令牌：`If-None-Match: *` 本身就是完整的 CAS 断言。
    if (expected.kind === 'absent') {
      await assertExpectedCurrent(provider, key, expected);
      const ref = await provider.write(key, body, { ifNoneMatch: '*' });
      return { ref, guard: 'conditional', degraded: false, notice: undefined };
    }
    if (expected.kind === 'absent-listed') {
      // 调用方刚在同一轮里列举过远端且没有这个键 ⇒ 预读拿不到新信息，只花一次往返。
      // 语义不降级：断言仍然由服务端的 `If-None-Match: *` 执行，只是把「客户端预读」这一层去掉。
      const ref = await provider.write(key, body, { ifNoneMatch: '*' });
      return { ref, guard: 'conditional', degraded: false, notice: undefined };
    }
    const version = await verifyExpectedAndPinVersion(provider, key, expected);
    if (version !== undefined) {
      const ref = await provider.write(key, body, { ifMatch: version });
      return { ref, guard: 'conditional', degraded: false, notice: undefined };
    }
    // 能力声明了条件写，但拿不到版本令牌：降级，且必须说清原因。
    const ref = await provider.write(key, body);
    const post = await verifyWriteAfter(provider, key, body);
    return {
      ref,
      guard: 'recheck',
      degraded: true,
      notice: `${DEGRADED_WRITE_NOTICE} (reason: the channel returned no version token, so a conditional write is impossible)`
        + (post.deferred ? ` ${BATCH_POST_WRITE_DEFERRED_NOTICE}` : ''),
      postWriteVerification: post.deferred ? 'deferred-to-batch-flush' : 'immediate',
    };
  }

  await assertExpectedCurrentFresh(provider, key, expected);
  let ref: RemoteObjectRef;
  try {
    ref = await provider.write(key, body);
  } catch (err) {
    throw asProviderConflict(provider, key, err);
  }
  const post = await verifyWriteAfter(provider, key, body);
  return {
    ref,
    guard: 'recheck',
    degraded: true,
    notice: post.deferred ? `${strategy.notice} ${BATCH_POST_WRITE_DEFERRED_NOTICE}` : strategy.notice,
    postWriteVerification: post.deferred ? 'deferred-to-batch-flush' : 'immediate',
  };
}

/**
 * 受保护删除。
 *
 * 与写同一套语义：能 CAS 就 CAS（`ifMatch` 版本）；不能就先核对内容再删，
 * 删完确认确实不在了。**不允许**「带着 ifMatch 却在通道里被静默忽略」——
 * 那等于无条件删除，是数据丢失级假成功。
 */
export async function removeGuarded(
  provider: SyncProvider,
  key: string,
  expected: ExpectedCurrent,
): Promise<GuardedRemoveResult> {
  assertCapability(provider, 'delete');
  const strategy = resolveMirrorWriteStrategy(provider.capabilities);

  if (strategy.kind === 'conditional') {
    const version = await verifyExpectedAndPinVersion(provider, key, expected);
    if (version !== undefined) {
      await provider.remove(key, { ifMatch: version });
      return { guard: 'conditional', degraded: false, notice: undefined };
    }
  } else {
    await assertExpectedCurrentFresh(provider, key, expected);
  }

  try {
    await provider.remove(key);
  } catch (err) {
    // 通道对条件删的支持是靠 ifMatch 表达的，但我们没传；这里只可能是真实故障。
    throw asProviderConflict(provider, key, err);
  }
  const post = await verifyRemoveAfter(provider, key);
  return {
    guard: 'recheck',
    degraded: true,
    notice:
      'This channel has no object-level conditional delete; degraded to check before + confirm after: a concurrent recreate is only detected afterwards.'
      + (post.deferred ? ` ${BATCH_POST_WRITE_DEFERRED_NOTICE}` : ''),
    postWriteVerification: post.deferred ? 'deferred-to-batch-flush' : 'immediate',
  };
}

/**
 * 供协调层探测：某个通道的条件写是否被真正支持。
 *
 * 与 `resolveMirrorWriteStrategy` 的区别：这里把「声明了但服务端不给版本令牌」也算进去，
 * 用于 UI 预先提示，而不是等到写的时候才发现降级。
 */
export function conditionalWriteSupported(provider: SyncProvider): boolean {
  if (!provider.capabilities.has('conditional-write')) return false;
  if (!provider.capabilities.has('object-version')) return false;
  return true;
}

/**
 * 明确拒绝「引用未声明能力」的辅助：给协调层在调用前自检用。
 *
 * 存在的理由：`assertCapability` 是方法内部的兜底；协调层若能在调度阶段就判掉，
 * 就不必等到网络往返之后才失败。
 */
export function requireCapability(
  provider: SyncProvider,
  capability: ProviderCapability,
): void {
  if (!provider.capabilities.has(capability)) {
    throw unsupportedCapability(provider.id, capability);
  }
}

/** 判定错误是否为「该能力未实现」（转给 UI 用中性提示）。 */
export { isUnsupportedCapability };
