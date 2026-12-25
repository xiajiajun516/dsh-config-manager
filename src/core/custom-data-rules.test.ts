import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  parseCustomDataRules,
  readCustomDataRules,
  readCustomDataRulesSync,
  writeCustomDataRules,
} from './custom-data-rules.ts'
import { areasForSection } from './plugin-data-registry.ts'

test('parseCustomDataRules：每条规则各自成源，来源 id 带规则 id、分组名用规则名', () => {
  const parsed = parseCustomDataRules({
    rules: [
      {
        id: 'plugin1',
        name: '插件1数据',
        dataDirsVersion: 2,
        dataDirs: [
          { root: 'dshHome', path: 'notes', id: 'notes', role: 'config' },
          { path: 'media', id: 'media', role: 'assets' },
          { path: 'cache', id: 'cache', role: 'cache' },
          { path: 'skip', id: 'skip', backup: 'skip' },
        ],
      },
      {
        id: 'plugin2',
        name: '插件2数据',
        dataDirsVersion: 2,
        dataDirs: [{ path: '.aider', id: 'aider', role: 'config' }],
      },
    ],
  })

  assert.equal(parsed.fileError, undefined)
  assert.deepEqual(parsed.ruleErrors, [])
  assert.equal(parsed.rules.length, 2)
  assert.deepEqual(parsed.sources.map((source) => source.id), ['custom-data-plugin1', 'custom-data-plugin2'])
  assert.deepEqual(parsed.sources.map((source) => source.groupLabel), ['插件1数据', '插件2数据'])
  assert.deepEqual(parsed.sources.map((source) => source.protocolVersion), [2, 2])

  const entries = areasForSection(parsed.sources, 'customData')
  assert.deepEqual(entries.map((entry) => entry.source.id + ':' + entry.area.areaId).sort(), [
    'custom-data-plugin1:media',
    'custom-data-plugin1:notes',
    'custom-data-plugin2:aider',
  ])
  assert.deepEqual(parsed.dropped, [])
})

test('parseCustomDataRules：空 dataDirs 是合法空规则；非法条目只影响自身并带规则 id', () => {
  const parsed = parseCustomDataRules({
    rules: [
      { id: 'empty', name: '空规则', dataDirsVersion: 2, dataDirs: [] },
      {
        id: 'bad',
        name: '坏条目',
        dataDirsVersion: 2,
        dataDirs: [{ path: '../escape', id: 'bad-area' }],
      },
    ],
  })

  assert.equal(parsed.rules.length, 2)
  assert.equal(parsed.rules[0]!.source, null)
  assert.equal(parsed.rules[1]!.source, null)
  assert.ok(parsed.dropped.some((item) => item.ruleId === 'bad' && String(item.reason) === 'invalid-path'))
  assert.equal(parsed.dropped.some((item) => item.ruleId === 'empty'), false)
  assert.deepEqual(parsed.ruleErrors, [])
})

test('parseCustomDataRules：规则级元数据错误进入 ruleErrors，只跳过该规则', () => {
  const parsed = parseCustomDataRules({
    rules: [
      { id: 'ok', name: '正常规则', dataDirsVersion: 2, dataDirs: [{ path: '.aider', id: 'aider' }] },
      { name: '缺 id', dataDirsVersion: 2, dataDirs: [] },
      { id: 'Bad Id', name: '非法 id', dataDirsVersion: 2, dataDirs: [] },
      { id: 'ok', name: '重复 id', dataDirsVersion: 2, dataDirs: [] },
      { id: 'no-name', dataDirsVersion: 2, dataDirs: [] },
      { id: 'dup-name', name: '正常规则', dataDirsVersion: 2, dataDirs: [] },
      { id: 'bad-dirs', name: '坏 dataDirs', dataDirsVersion: 2, dataDirs: 'nope' },
      { id: 'bad-version', name: '坏版本', dataDirsVersion: 3, dataDirs: [] },
    ],
  })

  assert.equal(parsed.rules.length, 1)
  assert.equal(parsed.rules[0]!.id, 'ok')
  assert.deepEqual(parsed.ruleErrors, [
    { index: 1, reason: 'invalid-rule-id' },
    { index: 2, ruleId: 'Bad Id', reason: 'invalid-rule-id' },
    { index: 3, ruleId: 'ok', reason: 'duplicate-rule-id' },
    { index: 4, ruleId: 'no-name', reason: 'invalid-rule-name' },
    { index: 5, ruleId: 'dup-name', reason: 'duplicate-rule-name' },
    { index: 6, ruleId: 'bad-dirs', reason: 'invalid-data-dirs' },
    { index: 7, ruleId: 'bad-version', reason: 'invalid-data-dirs-version' },
  ])
  assert.equal(parsed.sources.length, 1)
})

test('parseCustomDataRules：跨规则同物理路径时后者区域被跳过并给诊断，不同根不算冲突', () => {
  const parsed = parseCustomDataRules({
    rules: [
      {
        id: 'rule-a',
        name: '规则 A',
        dataDirsVersion: 2,
        dataDirs: [{ root: 'dshHome', path: 'notes', id: 'notes' }],
      },
      {
        id: 'rule-b',
        name: '规则 B',
        dataDirsVersion: 2,
        dataDirs: [
          { root: 'dshHome', path: 'notes', id: 'notes-dup' },
          { root: 'osHome', path: 'notes', id: 'notes-os' },
          { root: 'dshHome', path: 'extra', id: 'extra' },
        ],
      },
    ],
  })

  const entries = areasForSection(parsed.sources, 'customData')
  assert.deepEqual(entries.map((entry) => entry.source.id + ':' + entry.area.areaId).sort(), [
    'custom-data-rule-a:notes',
    'custom-data-rule-b:extra',
    'custom-data-rule-b:notes-os',
  ])
  assert.ok(parsed.dropped.some((item) => (
    item.ruleId === 'rule-b' && item.path === 'notes' && item.reason === 'duplicate-rule-path'
  )))
  assert.equal(parsed.ruleErrors.length, 0)
})

test('readCustomDataRules：缺文件/坏 JSON/缺 rules 与写读往返', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'dcm-custom-rules-'))
  try {
    const missing = await readCustomDataRules(home)
    assert.equal(missing.exists, false)
    assert.equal(missing.fileError, undefined)
    assert.deepEqual(missing.rules, [])
    assert.deepEqual(missing.sources, [])

    const dir = path.join(home, 'dsh-config-manager')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'custom-data.json'), '{bad json', 'utf8')
    const broken = await readCustomDataRules(home)
    assert.equal(broken.exists, true)
    assert.ok(broken.fileError !== undefined)
    assert.deepEqual(broken.rules, [])

    await writeFile(path.join(dir, 'custom-data.json'), '{}', 'utf8')
    const noRules = await readCustomDataRules(home)
    assert.ok(noRules.fileError !== undefined)

    const declaration = {
      rules: [
        { id: 'plugin1', name: '插件1数据', dataDirsVersion: 2 as const, dataDirs: [{ root: 'dshHome', path: 'notes', id: 'notes' }, { path: '../bad' }] },
        { id: 'plugin2', name: '插件2数据', dataDirsVersion: 2 as const, dataDirs: [{ path: '.aider', role: 'config' as const }] },
      ],
    }
    await writeCustomDataRules(home, declaration)
    const ok = await readCustomDataRules(home)
    assert.equal(ok.exists, true)
    assert.equal(ok.fileError, undefined)
    assert.deepEqual(ok.rules.map((rule) => ({ id: rule.id, name: rule.name, version: rule.dataDirsVersion })), [
      { id: 'plugin1', name: '插件1数据', version: 2 },
      { id: 'plugin2', name: '插件2数据', version: 2 },
    ])
    assert.equal(ok.rules[0]!.dataDirs.length, 2, '无效 dataDirs 条目仍保留在规则原文里')
    assert.equal(areasForSection(ok.sources, 'customData').length, 2)
    assert.equal(readCustomDataRulesSync(home).rules.length, 2)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
