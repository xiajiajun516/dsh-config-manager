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
import type { SyncV2RunHost } from '../engine/host-run.ts';

const AUTO_ALLOWED_SECTIONS = new Set<SectionId>([
  ...PORTABLE_SECTION_IDS,
  ...AUTO_SYNC_OPT_IN_SECTION_IDS,
]);

/** 从通道勾选列表筛出允许自动同步的分区（严格遵循 `'auto'` 档红线）。 */
export function selectAutoSyncV2Sections(selected: readonly SectionId[] | undefined): SectionId[] {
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
  return async (channel): Promise<AutosyncV2RoundOutcome> => {
    if (channel === 'gist') {
      return { status: 'skipped', skipReason: 'v2-unsupported', idle: true };
    }
    const cfg = await readCfg(options.syncDir);
    if (cfg === null || cfg.transport !== channel) {
      return { status: 'skipped', skipReason: 'unconfigured', idle: true };
    }
    const sections = selectAutoSyncV2Sections(options.selectedSections(channel));
    if (sections.length === 0) {
      return { status: 'skipped', skipReason: 'empty-sections', idle: true };
    }
    try {
      await options.runHost.enqueue({
        sections,
        trigger: 'timer',
        direction: 'bidirectional',
      });
      const outcome = await options.runHost.runOnce({
        maxTasks: Math.max(sections.length, 16),
      });
      if (outcome.kind === 'busy') {
        return { status: 'skipped', skipReason: 'running' };
      }
      const { report } = outcome;
      if (report.failed > 0 && report.succeeded > 0) {
        return { status: 'partial', error: `sync-v2 partial: ${String(report.succeeded)} ok, ${String(report.failed)} failed` };
      }
      if (report.failed > 0 || report.retried > 0) {
        return { status: 'failed', error: `sync-v2 failed: ${String(report.failed)} failed, ${String(report.retried)} retried` };
      }
      if (report.remoteMissing === true) {
        return { status: 'skipped', skipReason: 'remote-missing', idle: true };
      }
      if (report.succeeded > 0) {
        return { status: 'success' };
      }
      return { status: 'skipped', skipReason: 'upToDate', idle: true };
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
  };
}
