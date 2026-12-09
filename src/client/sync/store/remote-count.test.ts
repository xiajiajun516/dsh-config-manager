/**
 * ADV2-B-2：push 预览里「远端现有快照数」的三档分档（未知 / 确知为空 / 确知有几份）。
 *
 * 背景：引擎在「同步状态读不出」时返回结构化失败，并 `Reflect.deleteProperty(preview, 'remoteSnapshotCount')`
 * （`src/sync/push-skip.ts`）—— 那一刻它无法知道远端有几份快照。客户端曾把这个缺键当 0 读，
 * 于是「未知」被渲染成「远端暂无快照：本次将创建首个同步基线」，与引擎侧刚修掉的谎话同义。
 *
 * 本用例钉住三件事：
 *  - `undefined` ⇒ 未知档（新增键），且**不等于** 0 档（变异回 `?? 0` 必须红）；
 *  - `0` ⇒ 改动前那句文案**逐字**不变（既有键，本轮不改措辞）；
 *  - 正数 ⇒ 既有数字档照常（`probe.snapshotCount` 的 `{count}` 插值）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { TranslateNS } from '../../client-types.ts';
import { zhUiT } from '../../../ui/i18n/i18n.ts';
import { en as syncEn, zh as syncZh } from '../i18n/sync-locales.ts';
import { remoteCountText, remoteCountTone } from './remote-count.ts';
import type { SyncPushPreviewView } from '../api/sync-api.ts';
import { pushPreviewView } from './sync-view.ts';

/** 字典对象 → TranslateNS（支持 {name}；缺键回退键名，与运行时同口径）。与 history-model.test.ts 同款。 */
function mkSyncT(dict: Record<string, string>): TranslateNS<'config-manager-sync'> {
  return ((key: string, params?: Record<string, unknown>): string => {
    const raw = dict[key] ?? key;
    return params === undefined
      ? raw
      : raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  }) as unknown as TranslateNS<'config-manager-sync'>;
}

/**
 * 最小可用预览。`undefined` 时**真的不带这个键** —— 正是引擎删键后的线上形状
 * （不是「键在、值 undefined」，测试夹具要跟引擎行为一致）。
 */
function previewOf(remoteSnapshotCount: number | undefined): SyncPushPreviewView {
  const base: SyncPushPreviewView = {
    ok: true,
    sections: [{ section: 'settings', count: 12, changed: true }],
    encrypted: false,
    credentialsIncluded: false,
  };
  return remoteSnapshotCount === undefined ? base : { ...base, remoteSnapshotCount };
}

const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const PLURAL = /\{\s*\w+\s*,\s*plural/;

test('remote-count-unknown-vs-zero：undefined 走未知档、0 走既有的首次基线档、正数照常', () => {
  const t = mkSyncT(syncZh);

  // 1) 未知档 = 新增键，且与 0 档**不是同一句**（缺键被读成 0 就是这次要修的病）
  assert.equal(remoteCountText(undefined, t), '远端快照数未知');
  assert.notEqual(remoteCountText(undefined, t), remoteCountText(0, t), '未知不许落进「确知为空」那一档');

  // 2) 0 档 = 改动前那句，逐字（既有键 syncflow.pushFirstBaseline，别在这轮改文案）
  assert.equal(remoteCountText(0, t), '远端暂无快照：本次将创建首个同步基线');
  assert.equal(remoteCountText(0, t), syncZh['syncflow.pushFirstBaseline']);

  // 3) 正数照常（既有数字档）
  assert.equal(remoteCountText(3, t), '远端现有快照：3 份');
  assert.equal(remoteCountText(1, t), '远端现有快照：1 份');

  // 4) 档位：未知与「确知为空」都警示，正数只是信息
  assert.equal(remoteCountTone(undefined), 'warn');
  assert.equal(remoteCountTone(0), 'warn');
  assert.equal(remoteCountTone(3), 'info');

  // 5) 渲染模型层也不许折成 0：缺键的预览进来，出去仍是 undefined
  assert.equal('remoteSnapshotCount' in previewOf(undefined), false, '夹具必须模拟「键被删掉」');
  const unknownView = pushPreviewView(previewOf(undefined), zhUiT);
  assert.ok(unknownView !== null);
  assert.equal(unknownView.remoteSnapshotCount, undefined, '缺键 ≠ 0（折成 0 就把未知说成首次推送）');
  assert.equal(remoteCountText(unknownView.remoteSnapshotCount, t), '远端快照数未知');

  const zeroView = pushPreviewView(previewOf(0), zhUiT);
  assert.ok(zeroView !== null);
  assert.equal(zeroView.remoteSnapshotCount, 0);
  assert.equal(remoteCountText(zeroView.remoteSnapshotCount, t), '远端暂无快照：本次将创建首个同步基线');

  const threeView = pushPreviewView(previewOf(3), zhUiT);
  assert.ok(threeView !== null);
  assert.equal(remoteCountText(threeView.remoteSnapshotCount, t), '远端现有快照：3 份');
});

test('remote-count-unknown-copy：zh 逐字、en 零 CJK、en 无 plural 段语法', () => {
  // zh：逐字（未知档这句是引擎「读不出」时界面唯一能说真话的措辞）
  assert.equal(syncZh['syncflow.pushRemoteCountUnknown'], '远端快照数未知');
  // en：逐字，且必须是纯英文
  assert.equal(syncEn['syncflow.pushRemoteCountUnknown'], 'remote snapshot count unknown');
  assert.doesNotMatch(syncEn['syncflow.pushRemoteCountUnknown'], CJK, 'en 值必须是纯英文（零 CJK）');
  assert.doesNotMatch(syncEn['syncflow.pushRemoteCountUnknown'], PLURAL, '单花括号 {name} 形态，不要 plural 段');
  assert.doesNotMatch(syncZh['syncflow.pushRemoteCountUnknown'], /\{/, '未知档不插值，别写占位符');

  // zh/en 同键：en 的类型已由 Record<keyof typeof zh, string> 在编译期钉住，这里再钉运行时形状
  assert.ok('syncflow.pushRemoteCountUnknown' in syncZh);
  assert.ok('syncflow.pushRemoteCountUnknown' in syncEn);

  // 两本字典各出各的语言：英文环境不得漏中文，中文环境不得漏英文
  const enT = mkSyncT(syncEn);
  assert.equal(remoteCountText(undefined, enT), 'remote snapshot count unknown');
  assert.doesNotMatch(remoteCountText(undefined, enT) ?? '', CJK);
  assert.equal(remoteCountText(undefined, mkSyncT(syncZh)), '远端快照数未知');
});
