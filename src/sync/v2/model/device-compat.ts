/**
 * 多设备插件版本护栏与兼容模式（Phase 5，对应 known-limits.md §19 / §24）。
 *
 * 解决多台设备混用新旧插件版本共用同一远端时的隐性冲突：
 * - 识别近 30 天内活跃的旧版设备（`< 0.14.0` 不支持 `@$/` 插件数据、`< 0.9.0` 不支持 `latest/`、
 *   以及仍停留在 `v1` 引擎的设备）；
 * - 提供显式兼容模式过滤器：返回允许推送的分区与被跳过的分区及原因，绝不静默丢弃。
 */
import type { SectionId } from '../../../schema/types.ts';

/** 活跃设备窗口：默认 30 天。 */
export const DEFAULT_PEER_ACTIVE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** 已知跨版本能力下限。 */
export const MIN_VERSION_PLUGIN_DATA_AT_HOME = '0.14.0';
export const MIN_VERSION_GIT_LATEST_VIEW = '0.9.0';

export interface DevicePeerRecord {
  readonly deviceId: string;
  readonly deviceName?: string;
  readonly pluginVersion?: string;
  readonly engine?: 'v1' | 'v2';
  readonly lastSeenAt: string;
}

export type PeerCompatIssueKind =
  | 'legacy-engine-v1'
  | 'unsupported-plugin-data-v2'
  | 'unsupported-git-latest';

export interface LegacyPeerWarning {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly pluginVersion: string | null;
  readonly engine: 'v1' | 'v2' | null;
  readonly issues: readonly PeerCompatIssueKind[];
}

export interface CompatSkippedSection {
  readonly section: SectionId;
  readonly reason: PeerCompatIssueKind;
  readonly affectedDevices: readonly string[];
}

export interface CompatFilterResult {
  readonly allowed: readonly SectionId[];
  readonly skipped: readonly CompatSkippedSection[];
}

/** 解析三段式 semver（忽略前导 `v` 与预发布后缀）；解析失败返回 null。 */
export function parseSemverTuple(raw: string | undefined): readonly [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(cleaned);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** 比较两个 semver：a < b 返 -1，a === b 返 0，a > b 返 1；任一非法返 null。 */
export function compareSemver(a: string | undefined, b: string | undefined): -1 | 0 | 1 | null {
  const ta = parseSemverTuple(a);
  const tb = parseSemverTuple(b);
  if (ta === null || tb === null) return null;
  for (let i = 0; i < 3; i += 1) {
    if (ta[i]! < tb[i]!) return -1;
    if (ta[i]! > tb[i]!) return 1;
  }
  return 0;
}

/** 扫描活跃对端设备，列出存在跨版本兼容性风险的旧设备。 */
export function detectLegacyPeers(
  peers: readonly DevicePeerRecord[],
  options: {
    readonly currentDeviceId?: string;
    readonly nowMs?: number;
    readonly activeWindowMs?: number;
  } = {},
): readonly LegacyPeerWarning[] {
  const nowMs = options.nowMs ?? Date.now();
  const windowMs = options.activeWindowMs ?? DEFAULT_PEER_ACTIVE_WINDOW_MS;
  const warnings: LegacyPeerWarning[] = [];

  for (const peer of peers) {
    if (options.currentDeviceId !== undefined && peer.deviceId === options.currentDeviceId) {
      continue;
    }
    const seenMs = Date.parse(peer.lastSeenAt);
    if (!Number.isFinite(seenMs) || nowMs - seenMs > windowMs) {
      continue;
    }
    const issues: PeerCompatIssueKind[] = [];
    if (peer.engine === 'v1') {
      issues.push('legacy-engine-v1');
    }
    const cmpPluginData = compareSemver(peer.pluginVersion, MIN_VERSION_PLUGIN_DATA_AT_HOME);
    if (cmpPluginData !== null && cmpPluginData < 0) {
      issues.push('unsupported-plugin-data-v2');
    }
    const cmpLatest = compareSemver(peer.pluginVersion, MIN_VERSION_GIT_LATEST_VIEW);
    if (cmpLatest !== null && cmpLatest < 0) {
      issues.push('unsupported-git-latest');
    }
    if (issues.length > 0) {
      warnings.push({
        deviceId: peer.deviceId,
        deviceName: peer.deviceName ?? peer.deviceId,
        pluginVersion: peer.pluginVersion ?? null,
        engine: peer.engine ?? null,
        issues,
      });
    }
  }
  return warnings;
}

/**
 * 兼容模式分区过滤器：当远端存在活跃旧版设备时，显式跳过不兼容分区并记录受影响设备名，
 * 绝不静默丢弃。
 */
export function filterSectionsForCompatMode(
  sections: readonly SectionId[],
  legacyPeers: readonly LegacyPeerWarning[],
): CompatFilterResult {
  const pluginDataPeers = legacyPeers
    .filter((p) => p.issues.includes('unsupported-plugin-data-v2'))
    .map((p) => p.deviceName);

  const allowed: SectionId[] = [];
  const skipped: CompatSkippedSection[] = [];

  for (const section of sections) {
    if ((section === 'pluginData' || section === 'pluginAssets') && pluginDataPeers.length > 0) {
      skipped.push({
        section,
        reason: 'unsupported-plugin-data-v2',
        affectedDevices: pluginDataPeers,
      });
      continue;
    }
    allowed.push(section);
  }
  return { allowed, skipped };
}
