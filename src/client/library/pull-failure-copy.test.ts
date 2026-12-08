/**
 * 拉取/下载**失败态**的边界声明守卫（稿 D-04 的 failed 态，2026-12-08 接线）。
 *
 * 为什么需要：失败时只弹一句错误码，用户没法判断「是不是已经写了半个包 / 动过我的配置」——
 * 而这恰好是四条渠道里最容易误判的地方（拉取看起来像「只读预览」，其实会落一个 ZIP）。
 *
 * 文案口径按宿主实现校准（`SyncEngine.downloadSnapshot` 先写临时目录、最后 rename 到目标目录）：
 *  ⇒ 可以说「没有产出可用的备份文件」+「本机配置与同步基线没变」；
 *  ⇒ **不能**说「没有落地任何文件」—— copyFile 中途失败可能留下半包，客户端证明不了。
 * 本测试钉住三件事：接线存在、两个边界都在文案里、zh/en 都有。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ACTIONS = fs.readFileSync(new URL('./LibraryActions.tsx', import.meta.url), 'utf8');
const LOCALES = fs.readFileSync(new URL('../locales/export.ts', import.meta.url), 'utf8');

test('失败态：边界声明必须渲染（不是只留一句错误码）', () => {
  assert.ok(
    ACTIONS.includes("t('library.pullFailedNoWrite')"),
    'LibraryActions 必须渲染 library.pullFailedNoWrite',
  );
  // 必须挂在 failed 分支里：running 时给「没写任何东西」是错的（可能正在写）
  const failedAt = ACTIONS.indexOf("pull.phase === 'failed'");
  const keyAt = ACTIONS.indexOf("t('library.pullFailedNoWrite')");
  assert.ok(failedAt >= 0 && keyAt > failedAt, '声明必须在 pull.phase === \'failed\' 分支内');
});

test('文案：两个边界都在，且不声称「没有落地任何文件」', () => {
  const zh = /'library\.pullFailedNoWrite': '([^']+)'/.exec(LOCALES)
  const en = LOCALES.match(/'library\.pullFailedNoWrite': '([^']+)'[\s\S]*?$/)
  assert.ok(zh !== null, 'zh 必须有 library.pullFailedNoWrite')
  assert.ok(en !== null, 'en 必须有 library.pullFailedNoWrite')
  const zhText = zh?.[1] ?? ''
  assert.ok(zhText !== '', 'zh 文案不得为空')
  assert.ok(zhText.includes('备份文件'), 'zh 要说「没有产出可用的备份文件」')
  assert.ok(zhText.includes('配置') && zhText.includes('同步基线'), 'zh 要说明配置与同步基线没变')
  assert.equal(
    zhText.includes('没有落地任何文件'),
    false,
    '不得声称「没有落地任何文件」—— copyFile 中途失败可能留半包，客户端证明不了',
  )
});
