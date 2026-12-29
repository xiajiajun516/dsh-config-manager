/**
 * 同步目标配置文件禁区（原审计项 SEC-01；单一事实源，W2 / W5）。
 *
 * `sync-config.json`、`sync-autosync.json` 与 `sync-cloud-config.json`（含 `sync-profiles/<profile>/`）
 * 决定本机同步仓库 / 云端点目标与自动同步开关。无论是导入配置包还是从 0.3.0 前旧快照恢复，
 * 都绝不可被外部产物或旧快照静默覆写或删除本机当前同步目标配置。
 */
import { normalizePath } from '../utils/paths.ts';

/** 相对 `dsh-config-manager/` 根的禁区相对路径。 */
export const SYNC_CONFIG_BLOCKED_RELS: readonly string[] = [
  'sync/sync-config.json',
  'sync/sync-autosync.json',
  'sync/sync-cloud-config.json',
];

/** 分档案作用域（`sync-profiles/<profile>/`）下同语义文件的匹配模式。 */
export const SYNC_CONFIG_BLOCKED_PATTERNS: readonly RegExp[] = [
  /^sync-profiles\/[A-Za-z0-9][A-Za-z0-9._-]*\/sync-(?:config|autosync|cloud-config)\.json$/,
];

const SELF_HOME_PREFIX = 'dsh-config-manager/';

/** 判定相对 `dsh-config-manager/` 的路径是否命中 SEC-01 禁区。 */
export function isSyncConfigSelfRel(rel: string): boolean {
  const norm = normalizePath(rel);
  return SYNC_CONFIG_BLOCKED_RELS.includes(norm)
    || SYNC_CONFIG_BLOCKED_PATTERNS.some((pattern) => pattern.test(norm));
}

/** 判定相对 `$DSH_HOME` 的路径是否命中 SEC-01 禁区。 */
export function isSyncConfigHomeRel(homeRel: string): boolean {
  const norm = normalizePath(homeRel);
  if (!norm.startsWith(SELF_HOME_PREFIX)) return false;
  return isSyncConfigSelfRel(norm.slice(SELF_HOME_PREFIX.length));
}
