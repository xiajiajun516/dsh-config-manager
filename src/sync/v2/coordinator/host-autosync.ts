/**
 * Sync v2 自动同步执行桥（Phase 3）：把宿主 `AutoSyncScheduler` 的定时 / 实时 / 重试轮次
 * 默认路由到 `SyncV2RunHost`（非 Gist 通道）。
 *
 * 硬纪律（sync-rules.md #1）：
 *  - 自动同步只允许 `portable` 分区与 `syncOptIn === 'auto'` 的可选分区；
 *  - 手动专属分区（`sessions` / `workspaces` / `pluginData` / `pluginAssets` 等）无论勾选与否，
 *    一律在进入 `enqueue` 前剥除，绝不悄悄自动同步。
 */
import { AUTO_SYNC_OPT_IN_SECTION_IDS, PORTABLE_SECTION_IDS } from '../../../schema/section-registry.ts';
import type { SectionId } from '../../../schema/types.ts';
import { readSyncConfig } from '../../sync-config.ts';
import type { SyncConfig, SyncTransportType } from '../../sync-config.ts';
import { runWithSyncChannel } from '../../sync-config.ts';
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts';
import type { SyncV2RunHost } from '../engine/host-run.ts';

/** 环境锁不可用（他进程持锁 / 端口未就绪）——按「本轮跳过」处理，绝不升级成致命错误。 */
function isEnvironmentLockUnavailable(error: unknown): boolean {
  if (error instanceof EnvironmentLockUnavailableError) return true;
  return error !== null
    && typeof error === 'object'
    && (error as { name?: unknown }).name === 'EnvironmentLockUnavailableError';
}

const AUTO_ALLOWED_SECTIONS = new Set<SectionId>([
  ...PORTABLE_SECTION_IDS,
  ...AUTO_SYNC_OPT_IN_SECTION_IDS,
]);

/** 从通道勾选列表筛出允许自动同步的分区（严格遵循 `'auto'` 档红线）。 */export function selectAutoSyncV2Sections(selected: readonly SectionId[] | undefined): SectionId[] {
  const source: readonly SectionId[] = selected === undefined || selected.length === 0
    ? PORTABLE_SECTION_IDS
    : selected;
  return source.filter((id) => AUTO_ALLOWED_SECTIONS.has(id));
}

export interface AutosyncV2RoundOutcome {
  readonly status: 'success' | 'partial' | 'failed' | 'skipped';
  readonly skipReason?: string;
  readonly error?: string;
  readonly idle?: boolean;
  /** partial / failed 时本轮有失败或重试的任务分区（真实范围，不靠日志猜）。 */
  readonly failedSections?: readonly string[];
}

export type AutosyncV2RoundFn = (
  channel: SyncTransportType,
  opts: { readonly reason?: string },
) => Promise<AutosyncV2RoundOutcome>;

export interface HostV2AutosyncOptions {
  readonly syncDir: string;
  readonly runHost: Pick<SyncV2RunHost, 'enqueue' | 'runOnce'>;
  readonly selectedSections: (channel: SyncTransportType) => readonly SectionId[] | undefined;
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
}

/** 构造供 `AutoSyncScheduler` 注入的 Sync v2 单轮执行器。 */
export function makeHostV2AutosyncRunner(options: HostV2AutosyncOptions): AutosyncV2RoundFn {
  const readCfg = options.readConfig ?? ((dir: string) => readSyncConfig(dir));
  /**
   * B-17/B-18 交接：`autoRoundHost` 的 enqueue→runOnce 是两调用协议，且协调器内部用单个
   * staged 槽暂存入队意图（run-coordinator.ts 不在 T5 白名单）。这里把「入队 + 执行」整对
   * 串行化，使并发自动轮调用不会互相覆盖 staged 槽；后到者排队而非丢意图。
   */
  let gate: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = gate.then(run, run);
    gate = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  return async (channel, opts?: { readonly reason?: string }): Promise<AutosyncV2RoundOutcome> => {
    if (channel === 'gist') {
      return { status: 'skipped', skipReason: 'v2-unsupported', idle: true };
    }
    return await runWithSyncChannel(channel, async () => {
      const cfg = await readCfg(options.syncDir);
      if (cfg === null || cfg.transport !== channel) {
        return { status: 'skipped', skipReason: 'unconfigured', idle: true };
      }
      const sections = selectAutoSyncV2Sections(options.selectedSections(channel));
      if (sections.length === 0) {
        return { status: 'skipped', skipReason: 'empty-sections', idle: true };
      }
      try {
        return await serial(async () => {
        // 把自动轮触发来源如实带入任务载荷：远端轮询 = remote-change，本地改动 = local-change，
        // 其余（间隔/启动/重试）仍走 timer 语义；调度门控不依赖这里，仅保留任务诊断口径。
        const trigger = opts?.reason === 'remote-poll'
          ? 'remote-change'
          : opts?.reason === 'local-change'
            ? 'local-change'
            : 'timer';
        await options.runHost.enqueue({
          sections,
          trigger,
          direction: 'bidirectional',
          channel,
        });
        const outcome = await options.runHost.runOnce({
          maxTasks: Math.max(sections.length, 16),
          channel,
        });
        if (outcome.kind === 'busy') {
          return { status: 'skipped', skipReason: 'running' } as AutosyncV2RoundOutcome;
        }
        const { report } = outcome;
        if (report.failed > 0 && report.succeeded > 0) {
          return {
            status: 'partial',
            error: `sync-v2 partial: ${String(report.succeeded)} ok, ${String(report.failed)} failed`,
            ...(report.failedSections === undefined ? {} : { failedSections: report.failedSections }),
          } as AutosyncV2RoundOutcome;
        }
        if (report.failed > 0 || report.retried > 0) {
          return {
            status: 'failed',
            error: `sync-v2 failed: ${String(report.failed)} failed, ${String(report.retried)} retried`,
            ...(report.failedSections === undefined ? {} : { failedSections: report.failedSections }),
          } as AutosyncV2RoundOutcome;
        }
        if (report.remoteMissing === true) {
          return { status: 'skipped', skipReason: 'remote-missing', idle: true } as AutosyncV2RoundOutcome;
        }
        // M1：无变化轮与 v1 空轮等价（success + upToDate）。runtime 的 changed=false
        // 才表示本轮没有真实收敛变化；不能只看任务 PASS（无变化轮任务也是 succeeded）。
        if (report.changed === false) {
          return { status: 'success', skipReason: 'upToDate', idle: true } as AutosyncV2RoundOutcome;
        }
        if (report.succeeded > 0) {
          return { status: 'success' } as AutosyncV2RoundOutcome;
        }
        // 没有可执行任务（空队列/全部暂不可调度）同样是「本轮无变化」，按 v1 空轮口径
        // 记为 success/upToDate，避免被当普通 skipped 清零失败计数与退避状态。
        return { status: 'success', skipReason: 'upToDate', idle: true } as AutosyncV2RoundOutcome;
        });
      } catch (error) {
      // 环境锁被别的进程持有（常见：同时开着第二个 DSH 实例）不是「同步失败」，更不该被当成崩溃：
      // 记成 skipped + idle，等下一轮或对端跑完自愈。原先这里会一路抛成未处理拒绝，
      // 宿主把整轮当成致命错误 → 进程退出（真机：启动后 1–3 分钟自动关闭）。
      if (isEnvironmentLockUnavailable(error)) {
        return { status: 'skipped', skipReason: 'mutation-locked', idle: true };
      }
        return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
      }
    });
  };
}
