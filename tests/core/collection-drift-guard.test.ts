/**
 * 收集一致守卫（P0-C / INV-COLLECTION-004，任务书 §7.5 / §7.6）。
 *
 * 守的是什么：同一个 `self` 分区有**两套收集面** ——
 *  - GUI 侧：`src/adapters/self.ts` 的 `SELF_CONFIG_FILES`（相对 `$DSH_HOME/dsh-config-manager/`）；
 *  - 离线（CLI）侧：`src/core/backup-plan.ts` 的 `SELF_OFFLINE_FILES`（home 相对，带 baseDir 前缀）。
 *
 * 两边是**手工维护的两份清单**，没有任何一处代码把它们绑在一起 —— 这正是 INV-COLLECTION-004
 * 的成因：CLI 侧曾比 GUI 多出 `sync/sync-config.json` 与 `sync/sync-autosync.json` 两项，
 * 于是「离线备份打包带走了同步目标与自动同步开关」，而 GUI 不带。
 *
 * 守卫的判据是**集合相等**，不是「谁包含谁」：只改一边（任一边新增/删除）都必须红。
 *
 * 坐标系：CLI 条目带 `dsh-config-manager/` 前缀（那是 `baseDir`），GUI 白名单是相对 baseDir 的。
 * 所以比对前统一剥前缀，并且**先单独钉住前缀形状** —— 否则以后有人写成裸 rel，剥离会静默变成
 * 空操作，守卫会在错误的坐标系上「相等」，比没有守卫更坏。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SELF_OFFLINE_FILES } from '../../src/core/backup-plan.ts';
import { SELF_CONFIG_FILES, SELF_IMPORT_BLOCKED_RELS } from '../../src/adapters/self.ts';

/** `self` 分区在 `$DSH_HOME` 下的 baseDir（与 `SELF_CONFIG_FILES` 的上游契约一致）。 */
const SELF_BASE_PREFIX = 'dsh-config-manager/';

/**
 * 冻结基线：`self` 分区的可搬配置文件条数。
 *
 * 为什么要有这个数字：集合相等只能发现「两边不一致」，发现不了「两边被同时改宽」。
 * 这个数字是给人看的刹车 —— 想改它，必须同时改 GUI 白名单、CLI 清单与本行三处，
 * 并在变更说明里写清「新增的这份文件为什么可以跨机搬运」。
 */
const SELF_FILE_COUNT_BASELINE = 5;

function stripBasePrefix(rel: string): string {
  return rel.startsWith(SELF_BASE_PREFIX) ? rel.slice(SELF_BASE_PREFIX.length) : rel;
}

const CLI_RELS = SELF_OFFLINE_FILES.map(stripBasePrefix).sort();
const GUI_RELS = [...SELF_CONFIG_FILES].sort();

test('漂移守卫：CLI 清单的每一项都带 self 的 baseDir 前缀（否则下面的坐标换算会静默失效）', () => {
  for (const rel of SELF_OFFLINE_FILES) {
    assert.ok(
      rel.startsWith(SELF_BASE_PREFIX),
      `CLI 条目必须以 ${SELF_BASE_PREFIX} 开头（那是 baseDir），实际是 ${rel}`,
    );
  }
});

test('漂移守卫：CLI 离线清单 == GUI 白名单（集合相等，任一边改单边都红）', () => {
  assert.deepEqual(CLI_RELS, GUI_RELS, 'GUI 与离线 CLI 的 self 收集面必须逐项一致');
});

test('漂移守卫：导入侧挡下的 rel 绝不出现在导出清单里（导出侧也不带走）', () => {
  const cli = new Set(CLI_RELS);
  for (const blocked of SELF_IMPORT_BLOCKED_RELS) {
    assert.equal(
      cli.has(blocked),
      false,
      `${blocked} 被 SELF_IMPORT_BLOCKED_RELS 挡在导入侧，导出侧也不该打包带走（SEC-01）`,
    );
  }
});

test('漂移守卫：GUI 白名单每一项都在 CLI 清单里（防只改一边的另一半）', () => {
  const cli = new Set(CLI_RELS);
  for (const rel of SELF_CONFIG_FILES) {
    assert.equal(cli.has(rel), true, `GUI 白名单里的 ${rel} 在离线 CLI 清单里缺失`);
  }
});

test('漂移守卫：条目数钉在冻结基线（同时改宽两边也要被这行拦住）', () => {
  assert.equal(SELF_OFFLINE_FILES.length, SELF_FILE_COUNT_BASELINE, 'CLI 清单条目数偏离冻结基线');
  assert.equal(SELF_CONFIG_FILES.length, SELF_FILE_COUNT_BASELINE, 'GUI 白名单条目数偏离冻结基线');
});
