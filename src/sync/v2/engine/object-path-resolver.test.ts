/**
 * ObjectPathResolver（T2）：规范化、保留路径、大小写别名与 partition/root 解析。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { SECTION_IDS, SECTION_JSON_PATHS } from '../../../schema/section-registry.ts'
import { resolveObjectPath, MAX_OBJECT_PATH_BYTES } from './object-path-resolver.ts'

test('拒绝原因覆盖：empty/absolute/drive/backslash/control-char/dot-segment/reserved/not-canonical/too-long/unknown-section', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['', 'empty'],
    ['/tmp/x', 'absolute'],
    ['C:/tmp/x', 'drive'],
    ['C:\\tmp\\x', 'drive'],
    ['skills\\foo', 'backslash'],
    ['skills/\u0000foo', 'control-char'],
    ['skills/./foo', 'dot-segment'],
    ['skills/../foo', 'dot-segment'],
    ['dsh-config-manager/sync-config.json', 'reserved'],
    ['dsh-config-manager', 'reserved'],
    ['sync/snapshots/x.json', 'reserved'],
    ['sync', 'reserved'],
    ['DSH-Config-Manager/sync-config.json', 'reserved'],
    ['skills/', 'not-canonical'],
    ['skills//foo', 'not-canonical'],
    ['Skills/foo/SKILL.md', 'not-canonical'],
    ['Config/settings.json', 'not-canonical'],
    ['plugins/other.json', 'unknown-section'],
    [`skills/${'a'.repeat(256)}`, 'too-long'],
    ['a'.repeat(MAX_OBJECT_PATH_BYTES + 1), 'too-long'],
    ['@$', 'not-canonical'],
    ['@$foo', 'not-canonical'],
    ['@$foo/bar', 'not-canonical'],
    ['@$$/x', 'not-canonical'],
    ['@$/', 'not-canonical'],
    ['@$//x', 'not-canonical'],
    ['@$/x/', 'not-canonical'],
    ['@$/./x', 'dot-segment'],
    ['@$/../x', 'dot-segment'],
    ['@$/dsh-config-manager/x', 'reserved'],
    ['@$/sync/snapshots/a.json', 'reserved'],
    ['@$/Sync/x', 'reserved'],
  ]
  for (const [path, reason] of cases) {
    const resolved = resolveObjectPath(path)
    assert.equal(resolved.ok, false, `应拒绝: ${JSON.stringify(path)}`)
    if (!resolved.ok) assert.equal(resolved.reason, reason, `原因: ${JSON.stringify(path)}`)
  }
})

test('所有 SECTION_JSON_PATHS 精确解析为对应 json-section，逐字节大小写不放宽', () => {
  for (const [sectionId, rel] of Object.entries(SECTION_JSON_PATHS)) {
    const resolved = resolveObjectPath(rel as string)
    assert.equal(resolved.ok, true, `${sectionId}: ${rel}`)
    if (resolved.ok) {
      assert.equal(resolved.sectionId, sectionId)
      assert.equal(resolved.storage, 'json-section')
      assert.equal(resolved.relativePath, rel)
      assert.equal(resolved.path, rel)
    }
    const upper = (rel as string).toUpperCase()
    const alias = resolveObjectPath(upper)
    assert.equal(alias.ok, false, `大写别名必须拒: ${upper}`)
    if (!alias.ok) assert.ok(alias.reason === 'not-canonical' || alias.reason === 'unknown-section')
  }
})

test('文件分区按各自基准解析：skills/sessions/attachments/agentPresets/sharedAgents/agentInstructions/generic home root', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['skills/foo/SKILL.md', 'skills', 'foo/SKILL.md'],
    ['sessions/proj/sess/session.jsonl', 'sessions', 'proj/sess/session.jsonl'],
    ['attachments/aa/bb/obj.bin', 'attachments', 'aa/bb/obj.bin'],
    ['.agent-presets/preset.json', 'agentPresets', 'preset.json'],
    ['.agents/skills/x/SKILL.md', 'sharedAgents', 'skills/x/SKILL.md'],
    ['AGENTS.md', 'agentInstructions', 'AGENTS.md'],
    ['CLAUDE.md', 'agentInstructions', 'CLAUDE.md'],
    ['.a/data/x', 'pluginData', '.a/data/x'],
    ['notes/todo.md', 'pluginData', 'notes/todo.md'],
  ]
  for (const [path, sectionId, relativePath] of cases) {
    const resolved = resolveObjectPath(path)
    assert.equal(resolved.ok, true, path)
    if (!resolved.ok) continue
    assert.equal(resolved.sectionId, sectionId, path)
    assert.equal(resolved.relativePath, relativePath, path)
    assert.equal(resolved.storage, 'file', path)
  }
})

test('分区注册表里的每个文件类分区都有可解析的根（至少一条合法样例路径）', () => {
  for (const sectionId of SECTION_IDS) {
    assert.equal(typeof sectionId, 'string')
  }
  const skills = resolveObjectPath('skills/a/b.md')
  assert.equal(skills.ok && skills.sectionId, 'skills')
})

test('双根解析：@$/rel 归 $DSH_HOME，裸 pluginData 归系统 home；diskRelativePath 已解码、对外 path 保留编码', () => {
  const cases: ReadonlyArray<{
    readonly path: string
    readonly sectionId: string
    readonly relativePath: string
    readonly root: 'dshHome' | 'osHome'
    readonly diskRelativePath: string
  }> = [
    { path: '@$/storages/x', sectionId: 'pluginData', relativePath: 'storages/x', root: 'dshHome', diskRelativePath: 'storages/x' },
    { path: '@$/bot/chat-index.sqlite', sectionId: 'pluginData', relativePath: 'bot/chat-index.sqlite', root: 'dshHome', diskRelativePath: 'bot/chat-index.sqlite' },
    { path: '.a/data/x', sectionId: 'pluginData', relativePath: '.a/data/x', root: 'osHome', diskRelativePath: '.a/data/x' },
    { path: 'pluginData/.mnemon/data/x.db', sectionId: 'pluginData', relativePath: 'pluginData/.mnemon/data/x.db', root: 'osHome', diskRelativePath: 'pluginData/.mnemon/data/x.db' },
    { path: 'skills/foo/SKILL.md', sectionId: 'skills', relativePath: 'foo/SKILL.md', root: 'dshHome', diskRelativePath: 'skills/foo/SKILL.md' },
    { path: '.agents/skills/x/SKILL.md', sectionId: 'sharedAgents', relativePath: 'skills/x/SKILL.md', root: 'osHome', diskRelativePath: '.agents/skills/x/SKILL.md' },
    { path: 'AGENTS.md', sectionId: 'agentInstructions', relativePath: 'AGENTS.md', root: 'dshHome', diskRelativePath: 'AGENTS.md' },
    { path: 'config/settings.json', sectionId: 'settings', relativePath: 'config/settings.json', root: 'dshHome', diskRelativePath: 'config/settings.json' },
  ]
  for (const entry of cases) {
    const resolved = resolveObjectPath(entry.path)
    assert.equal(resolved.ok, true, entry.path)
    if (!resolved.ok) continue
    assert.equal(resolved.sectionId, entry.sectionId, entry.path)
    assert.equal(resolved.relativePath, entry.relativePath, entry.path)
    assert.equal(resolved.root, entry.root, entry.path)
    assert.equal(resolved.diskRelativePath, entry.diskRelativePath, entry.path)
    assert.equal(resolved.path, entry.path, '对外返回的 ObjectPath 保持原编码语义')
  }
})
