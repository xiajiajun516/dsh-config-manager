/**
 * 插件环境两个开关的源码守卫（审计 AUD-D1-3；本仓无 DOM 测试环境，做法同 `sync-panel-clear.test.ts`）。
 *
 * 被证伪过的错法：`setDeletePlugins` / `setInstallPlugins` 合并成一个 `setPluginSwitch(channel, key, next)`
 * 之后，键与值一旦串档（把 install 的值写进 delete 那一档，或两个 Switch 都绑同一个 checked），
 * 界面上两个开关看起来都正常，落盘却是错的 —— 而且这是 132（破坏性删除授权）与 152（安装开关）
 * 两件方向相反的事，串档没有任何运行期报错能兜住。所以钉住四处装配点：
 *  G-1 patch 构造必须按 key 分档（delete 走 deletePlugins、其余走 installPlugins）
 *  G-2 安装行的 Switch 必须回报 'installPlugins'
 *  G-3 删除行的 Switch 必须回报 'deletePlugins'
 *  G-4 两个 checked 必须各自绑定自己的值（install 进 install 行）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panel = ['./SyncPanel.tsx', './SyncDialogsHost.tsx', './use-sync-panel-controller.ts']
  .map((rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')).join('\n');
const dialog = readFileSync(new URL('./SyncSettingsDialog.tsx', import.meta.url), 'utf8');

test('plugin-switch-source-guard: 两个插件开关按 key 分档，值不得写进另一档', () => {
  // G-1：合并后的 setter 只按 key 决定写哪个字段（顺序写死，防止有人改成「先写 install 再覆盖」）
  assert.ok(
    panel.includes("const patch: SelectionPatch = key === 'deletePlugins' ? { deletePlugins: next } : { installPlugins: next }"),
    'SyncPanel.setPluginSwitch 必须按 key 分档构造 patch（delete → deletePlugins，其余 → installPlugins）',
  );
  assert.ok(
    panel.includes('patchChannelOf(channel, patch)') && panel.includes('void saveSelection(channel, patch)'),
    '补丁与落盘必须用同一份 patch（分别拼两份就会漏一个字段）',
  );

  // G-2 / G-3：两个 Switch 各自回报自己的 key
  assert.ok(dialog.includes("onTogglePluginSwitch('installPlugins', next)"), '安装行的 Switch 必须回报 installPlugins');
  assert.ok(dialog.includes("onTogglePluginSwitch('deletePlugins', next)"), '删除行的 Switch 必须回报 deletePlugins');

  // G-4：checked 各绑各的（串档时界面仍显示正常，只有落盘会错 —— 这是最隐蔽的一档）
  assert.ok(dialog.includes('checked={installPlugins}'), '安装行 Switch 必须绑定 installPlugins');
  assert.ok(dialog.includes('checked={deletePlugins}'), '删除行 Switch 必须绑定 deletePlugins');
  const installRow = dialog.indexOf('checked={installPlugins}');
  const deleteRow = dialog.indexOf('checked={deletePlugins}');
  assert.ok(installRow > 0 && deleteRow > installRow, '安装行必须排在删除行之前（与分组说明的顺序一致）');
  assert.ok(
    dialog.slice(installRow, installRow + 400).includes("onTogglePluginSwitch('installPlugins'"),
    '同一行里 checked 与 onChange 必须指向同一个 key',
  );

  // 值确实从通道状态传进弹窗（否则两个 Switch 永远显示缺省）
  assert.ok(panel.includes('installPlugins={chState.installPlugins}'), '必须把通道状态里的 installPlugins 传进弹窗');
  assert.ok(panel.includes('deletePlugins={chState.deletePlugins}'), '必须把通道状态里的 deletePlugins 传进弹窗');
  assert.ok(
    panel.includes('onTogglePluginSwitch={(key, next) => { setPluginSwitch(state.channel, key, next) }}'),
    '弹窗回调必须把 key 原样转给 setPluginSwitch（不得写死某一个开关）',
  );
});
