/**
 * prompts adapter 测试：patch config 提取（systemPrompt persona / planMode sections）、
 * 同行 Skip/Conflict、目标无来源行 → Warning（诚实降级）、applyItem 合并写回。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PromptsAdapter, extractPrompts, mergePromptIntoLine } from './prompts.ts';
import { makeContext, makeImportContext } from './test-helpers.ts';
import type { PromptsExportSection } from './prompts.ts';
import type { PlanItem } from '../core/types.ts';
import { profilePatchRel } from '../core/patch-layers.ts';

const LINES = [
  {
    lineId: 'persona-line',
    raw: { id: 'persona-line', name: '@deepseek-ai/dsh-web', config: { systemPrompt: { persona: 'You are a helpful coding assistant.' } } },
  },
  {
    lineId: 'plan-line',
    raw: { id: 'plan-line', name: 'plan-mode', config: { planMode: { sections: [{ name: 'plan', order: 1, text: 'Plan first, then code.' }] } } },
  },
];

test('prompts: extractPrompts 提取 persona 与 planMode sections', () => {
  const prompts = extractPrompts(LINES);
  assert.equal(prompts.length, 2);
  const persona = prompts.find((p) => p.kind === 'systemPrompt');
  assert.equal(persona?.name, 'persona-line:persona');
  assert.equal(persona?.text, 'You are a helpful coding assistant.');
  assert.equal(persona?.sourceLineId, 'persona-line');
  const plan = prompts.find((p) => p.kind === 'planMode');
  assert.equal(plan?.name, 'plan');
  assert.equal(plan?.text, 'Plan first, then code.');
});

test('prompts: mergePromptIntoLine 合并 persona / planMode 文本', () => {
  // persona 更新（原为对象形态）
  const merged = mergePromptIntoLine(LINES[0]!.raw, {
    id: 'prompt:persona-line:persona', name: 'persona-line:persona', kind: 'systemPrompt',
    text: 'New persona.', sourceLineId: 'persona-line',
  });
  const config = (merged as Record<string, unknown>)['config'] as Record<string, unknown>;
  assert.equal((config['systemPrompt'] as Record<string, unknown>)['persona'], 'New persona.');

  // planMode 新增 section
  const planMerged = mergePromptIntoLine(LINES[1]!.raw, {
    id: 'prompt:plan-line:step2', name: 'step2', kind: 'planMode',
    text: 'Step two text.', sourceLineId: 'plan-line',
  });
  const planConfig = (planMerged as Record<string, unknown>)['config'] as Record<string, unknown>;
  const sections = (planConfig['planMode'] as Record<string, unknown>)['sections'] as Record<string, unknown>[];
  assert.equal(sections.length, 2);
  assert.equal(sections[1]?.['text'], 'Step two text.');
});

test('prompts: 同行同内容 Skip / 不同 Conflict(update) / 目标无 → Warning', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  for (const l of LINES) src.patchFile.lines.set(l.lineId, { lineId: l.lineId, raw: l.raw });
  const adapter = new PromptsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  assert.equal(exported.data.prompts.length, 2);
  const sections = new Map([['prompts', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  for (const l of LINES) dst.patchFile.lines.set(l.lineId, { lineId: l.lineId, raw: l.raw });
  let items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  assert.ok(items.every((i) => i.kind === 'Skip'), '目标一致 → 全部 Skip');

  // 目标 persona 不同 → Conflict（target.ref = 来源行）
  dst.patchFile.lines.set('persona-line', {
    lineId: 'persona-line',
    raw: { id: 'persona-line', name: '@deepseek-ai/dsh-web', config: { systemPrompt: { persona: 'Old persona.' } } },
  });
  items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  const conflict = items.find((i) => i.id === 'prompt:persona-line:persona');
  assert.equal(conflict?.kind, 'Conflict');
  assert.equal(conflict?.target?.ref, 'persona-line');
  const useItem: PlanItem = { ...conflict!, kind: 'Update' };
  const r = await adapter.applyItem(useItem, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(r.needsRestart, true);
  const raw = dst.patchFile.lines.get('persona-line')?.raw as Record<string, unknown>;
  const sp = (raw['config'] as Record<string, unknown>)['systemPrompt'] as Record<string, unknown>;
  assert.equal(sp['persona'], 'You are a helpful coding assistant.', 'Conflict useImported 应合并更新 persona');

  // 目标无来源行但有行名 → Create（重建行）
  const dst2 = makeContext('darwin', '/Users/bob');
  items = await adapter.analyzeImport(exported.data, makeImportContext(dst2, sections));
  assert.ok(items.every((i) => i.kind === 'Create'), '目标无来源行但有行名 → Create 重建');
  for (const item of items) {
    const rc = await adapter.applyItem(item, makeImportContext(dst2, sections));
    assert.equal(rc.ok, true);
  }
  const created = dst2.patchFile.lines.get('persona-line')?.raw as Record<string, unknown>;
  assert.equal(((created['config'] as Record<string, unknown>)['systemPrompt'] as Record<string, unknown>)['persona'], 'You are a helpful coding assistant.');

  // 无行名的 prompt（来源信息缺失）→ Warning，不编造自动创建
  const orphan: PromptsExportSection = { version: 1, prompts: [{ id: 'p1', name: 'orphan', kind: 'systemPrompt', text: 'x' }] };
  const itemsNoName = await adapter.analyzeImport(orphan, makeImportContext(dst2, new Map([['prompts', orphan]])));
  assert.ok(itemsNoName.every((i) => i.kind === 'Warning'), '来源行名缺失 → Warning 提示手动配置');
  const w = await adapter.applyItem(itemsNoName[0]!, makeImportContext(dst2, sections));
  assert.equal(w.ok, true, 'Warning 项 applyItem 无副作用');
});

test('issue #71: profile 层 prompt 行也要导出（含 sourceFile），Create 落目标机当前 profile 层', async () => {
  const PROFILE_REL = 'profiles/tauri/cordis.patch.yml';
  const src = makeContext('win32', 'C:\\Users\\alice', 'tauri');
  src.patchFile.bucket(PROFILE_REL).set('persona-line', LINES[0]!);
  const adapter = new PromptsAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  assert.equal(exported.data.prompts.length, 1, 'profile 层的 persona 必须在备份里（此前只读 home 层 → 恒为空）');
  assert.equal(exported.data.prompts[0]?.sourceFile, PROFILE_REL, '必须记住来源层');
  const sections = new Map([['prompts', exported.data]]);

  // 目标机 profile 名不同（tauri → web）：Create 必须落**目标机自己的** profile 层
  const dst = makeContext('linux', '/home/bob', 'web');
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  assert.equal(items[0]?.kind, 'Create');
  const r = await adapter.applyItem(items[0]!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(dst.patchFile.bucket('profiles/web/cordis.patch.yml').has('persona-line'), true, '落目标机当前 profile 层');
  assert.equal(dst.patchFile.lines.size, 0, '不得搬到 home 层');

  // Update：目标机该行在 profile 层 → 合并回 profile 层（不搬家、不新建）
  const dst2 = makeContext('linux', '/home/bob', 'web');
  dst2.patchFile.bucket('profiles/web/cordis.patch.yml').set('persona-line', {
    lineId: 'persona-line',
    raw: { id: 'persona-line', name: '@deepseek-ai/dsh-web', config: { systemPrompt: { persona: 'Old persona.' } } },
  });
  const items2 = await adapter.analyzeImport(exported.data, makeImportContext(dst2, sections));
  assert.equal(items2[0]?.kind, 'Conflict');
  const r2 = await adapter.applyItem({ ...items2[0]!, kind: 'Update' }, makeImportContext(dst2, sections));
  assert.equal(r2.ok, true);
  const merged = dst2.patchFile.bucket('profiles/web/cordis.patch.yml').get('persona-line')?.raw as Record<string, unknown>;
  const sp = (merged['config'] as Record<string, unknown>)['systemPrompt'] as Record<string, unknown>;
  assert.equal(sp['persona'], 'You are a helpful coding assistant.');
  assert.equal(dst2.patchFile.lines.size, 0, 'Update 同样不得在 home 层留下副本');
});

test('issue #71: 同名行两层都有 → 只导出优先级更高的一层（home 覆盖 profile）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice', 'tauri');
  const profileRel = 'profiles/tauri/cordis.patch.yml';
  src.patchFile.lines.set('plan-line', LINES[1]!);
  src.patchFile.bucket(profileRel).set('plan-line', {
    lineId: 'plan-line',
    raw: { id: 'plan-line', name: 'plan-mode', config: { planMode: { sections: [{ name: 'plan', order: 1, text: 'Profile version.' }] } } },
  });
  const exported = await new PromptsAdapter().export(src, { includeSecrets: false });
  assert.equal(exported.data.prompts.length, 1);
  assert.equal(exported.data.prompts[0]?.text, 'Plan first, then code.', '生效值是 home 层');
  assert.equal(exported.data.prompts[0]?.sourceFile, 'cordis.patch.yml');
});

test('prompts: validate', async () => {
  const adapter = new PromptsAdapter();
  const ok = await adapter.validate({ version: 1, prompts: [{ id: 'a', name: 'n', kind: 'systemPrompt', text: 't' }] });
  assert.equal(ok.valid, true);
  const bad = await adapter.validate({ version: 1, prompts: [{ id: 'a', name: 1 as never, kind: 'systemPrompt', text: 't' }] });
  assert.equal(bad.valid, false);
});

test('clearLocal：prompts 从两层 patch 行移除 systemPrompt/planMode，保留其它配置', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice', 'web');
  ctx.patchFile.lines.set('persona-line', {
    lineId: 'persona-line',
    raw: { id: 'persona-line', name: '@deepseek-ai/dsh-web', config: { systemPrompt: 'hello', other: 1 } },
  });
  const profile = ctx.patchFile.bucket(profilePatchRel('web'));
  profile.set('plan-line', {
    lineId: 'plan-line',
    raw: { insert: [{ id: 'plan-line', name: 'plan-mode', config: { planMode: { sections: [{ name: 'plan', text: 't' }] } } }] },
  });
  const adapter = new PromptsAdapter();
  const res = await adapter.clearLocal!(ctx);
  assert.equal(res.needsRestart, true);
  assert.equal(res.cleared, 2);

  const homeRaw = ctx.patchFile.lines.get('persona-line')?.raw as Record<string, unknown>;
  const homeConfig = homeRaw['config'] as Record<string, unknown>;
  assert.equal('systemPrompt' in homeConfig, false);
  assert.equal(homeConfig['other'], 1, '同一行里的其它配置必须原样保留');
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.prompts.length, 0);
});
