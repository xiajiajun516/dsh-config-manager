/**
 * 文件类分区的静态收集规格与白名单单一事实源。
 *
 * 宿主端适配器（`src/adapters/self.ts`、`src/adapters/plugin-files.ts`）与离线 CLI
 * （`src/core/backup-plan.ts`）共同引用这里的常量，避免两处手工维护导致收集面漂移。
 */

/** `self` 分区在 `$DSH_HOME` 下的基准目录。 */
export const SELF_BASE_DIR = 'dsh-config-manager';

/**
 * `self` 分区白名单文件（相对 `SELF_BASE_DIR`，即 `$DSH_HOME/dsh-config-manager/`）。
 *
 * `sync/sync-config.json` 与 `sync/sync-autosync.json` 不在其中（SEC-01）：同步目标与自动同步
 * 开关属于目标机本地决定，不随备份搬运。
 */
export const SELF_CONFIG_FILES: readonly string[] = [
  'custom-data.json',
  'sync/sync-selection.json',
  'sync/ui-prefs.json',
  'sync/backup-schedule.json',
  'market/market-config.json',
  'exports/.backup-notes.json',
];

/** `pluginFiles` 分区默认白名单固定文件（相对 `~/.dsh` 根）。 */
export const DEFAULT_PLUGIN_FILE_WHITELIST: readonly string[] = ['pet.json'];

/** `pluginFiles` 分区默认递归收集的约定插件配置目录（相对 `~/.dsh` 根）。 */
export const PLUGIN_FILES_DEFAULT_COLLECT_DIR = 'plugin-config';
