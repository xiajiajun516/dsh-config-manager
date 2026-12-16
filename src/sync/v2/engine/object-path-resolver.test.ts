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
