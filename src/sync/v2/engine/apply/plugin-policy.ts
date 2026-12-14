/**
 * Sync v2 插件同步策略与跟随远端删除执行器（#178 / #176）。
 *
 * 复用 v1 唯一判据（`pluginRemovalPlanOf` + `applyPluginRemovalStep`），不另立第二套删除或保留口径：
 * - `deletePlugins`：远端已删除、祖先存在、本机未改版且非自身/bundlesOnly 的插件是否卸载；
 * - `installPlugins`：恢复/同步时是否执行 `plugin:*` 安装或升级；
 * - 读不到本机已装清单或解析失败时保守返回空结果（绝不盲删）。
 */
import { engineMsg } from '../../../../core/engine-locale.ts';
import type { MsgFunc } from '../../../../core/messages.ts';
import type { HostContext } from '../../../../core/types.ts';
import type { SectionData } from '../../../../schema/types.ts';
import {
  applyPluginRemovalStep,
  pluginRemovalPlanOf,
  type PluginRemovalConflictItem,
  type PluginRemovalReportItem,
  type PluginRemovalSkippedItem,
} from '../../../plugin-removal-apply.ts';
import { channelOf, readSyncConfig, type SyncConfig, type SyncTransportType } from '../../../sync-config.ts';
import { defaultSyncSelection, type SyncSelection } from '../../../sync-selection.ts';

export interface SyncV2PluginPolicy {
  readonly deletePlugins: boolean;
  readonly installPlugins: boolean;
  readonly selfPluginName: string;
}

export type SyncV2PluginPolicyProvider = () => SyncV2PluginPolicy | Promise<SyncV2PluginPolicy>;

export interface SyncV2PluginSyncSummary {
  readonly removals: readonly PluginRemovalReportItem[];
  readonly skipped: readonly PluginRemovalSkippedItem[];
  readonly conflicts: readonly PluginRemovalConflictItem[];
  readonly warnings: readonly string[];
}

export const EMPTY_PLUGIN_SYNC_SUMMARY: SyncV2PluginSyncSummary = {
  removals: [],
  skipped: [],
  conflicts: [],
  warnings: [],
};

export interface HostPluginPolicyOptions {
  readonly syncDir: string;
  readonly selection: (channel: SyncTransportType) => SyncSelection | undefined;
  readonly selfPluginName: string;
  readonly readConfig?: (dir: string) => Promise<SyncConfig | null>;
}

/** 构造宿主策略提供器：按当前活动通道读 `SyncSelection`，缺省回落安全默认值（删=关、装=开）。 */
export function makeHostPluginPolicy(options: HostPluginPolicyOptions): SyncV2PluginPolicyProvider {
  const readCfg = options.readConfig ?? ((dir: string) => readSyncConfig(dir));
  return async (): Promise<SyncV2PluginPolicy> => {
    const cfg = await readCfg(options.syncDir).catch(() => null);
    const channel: SyncTransportType = cfg === null ? 'git' : channelOf(cfg);
    const sel = options.selection(channel) ?? defaultSyncSelection();
    return {
      deletePlugins: sel.deletePlugins,
      installPlugins: sel.installPlugins,
      selfPluginName: options.selfPluginName,
    };
  };
}

function parseJsonBytes(bytes: Uint8Array): SectionData | undefined {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as SectionData;
  } catch {
    return undefined;
  }
}

/** 在 `plugins` 分区落地后按三方载荷与开关执行跟随远端删除，并返回逐项结果与保留原因。 */
export async function applySyncV2PluginRemovals(args: {
  readonly ancestorBytes: Uint8Array;
  readonly remoteBytes: Uint8Array;
  readonly host: HostContext;
  readonly policy: SyncV2PluginPolicy;
  readonly msg?: MsgFunc;
}): Promise<SyncV2PluginSyncSummary> {
  const ancestor = parseJsonBytes(args.ancestorBytes);
  const remote = parseJsonBytes(args.remoteBytes);
  if (ancestor === undefined || remote === undefined) return EMPTY_PLUGIN_SYNC_SUMMARY;

  let installed: Awaited<ReturnType<HostContext['plugins']['listInstalled']>>;
  try {
    installed = await args.host.plugins.listInstalled();
  } catch {
    // 读不到本机已装清单 = 无法证明「本机装着」，绝不盲删。
    return EMPTY_PLUGIN_SYNC_SUMMARY;
  }

  const plan = pluginRemovalPlanOf({
    ancestor,
    remote,
    installed,
    enabled: args.policy.deletePlugins,
    selfName: args.policy.selfPluginName,
  });
  const step = await applyPluginRemovalStep({
    appliedIds: ['plugins'],
    plan,
    enabled: args.policy.deletePlugins,
    uninstall: (name) => args.host.plugins.uninstall(name),
    msg: args.msg ?? engineMsg,
  });
  return {
    removals: step.removals,
    skipped: step.skipped,
    conflicts: step.conflicts,
    warnings: step.warnings,
  };
}
