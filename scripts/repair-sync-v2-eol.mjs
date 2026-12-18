#!/usr/bin/env node
/**
 * 同步 v2 换行假冲突修复 CLI（2026-12-17-git-byte-transparent-sync T3）。
 *
 * 默认 dry-run：只读取冲突库、基线、归档与远端，打印可修复计划，不写任何状态。
 * 真正执行必须同时给 `--apply --direction <delete-remote|restore-local> --yes`。
 *
 * 示例（web profile）：
 *   node scripts/repair-sync-v2-eol.mjs --sync-dir C:\Users\<you>\.dsh\dsh-config-manager\sync
 *   node scripts/repair-sync-v2-eol.mjs --sync-dir ... --apply --direction delete-remote --yes
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { applyEolRepair, planEolRepair } from '../src/sync/v2/engine/eol-conflict-repair.ts';

function usage() {
  return [
    '用法: node scripts/repair-sync-v2-eol.mjs --sync-dir <同步目录> [选项]',
    '',
    '选项:',
    '  --sync-dir <dir>       必填；同步根目录（含 v2/conflicts.json 与 baseline/）',
    '  --group <id>           baseline 分组，缺省 default',
    '  --section <id>         分区，缺省 skills',
    '  --workdir <dir>        git 工作副本，缺省 <sync-dir>/v2/work',
    '  --objects-root <rel>   工作副本内对象根，缺省按 sync-config.json 的 git.subdir 推导，否则 objects',
    '  --repo-url <url>       可选；缺省沿用工作副本现有 origin',
    '  --branch <name>        可选；缺省按工作副本当前分支',
    '  --local-dir <dir>      本机分区根，缺省 $DSH_HOME/skills 或 ~/.dsh/skills',
    '  --archive-dir <dir>    旧内容归档根，缺省 $DSH_HOME/skills-archive 或 ~/.dsh/skills-archive',
    '  --json                 输出完整 JSON（计划/结果）',
    '  --apply                执行修复（必须同时给 --direction 与 --yes）',
    '  --direction <name>     delete-remote 或 restore-local',
    '  --yes                  确认执行不可逆写入（快照会自动创建）',
  ].join('\n');
}

function parseArgs(argv) {
  const out = {
    syncDir: undefined,
    group: 'default',
    section: 'skills',
    workdir: undefined,
    repoUrl: undefined,
    branch: undefined,
    localDir: undefined,
    archiveDir: undefined,
    apply: false,
    direction: undefined,
    yes: false,
    json: false,
    help: false,
  };
  const takesValue = new Set([
    '--sync-dir', '--group', '--section', '--workdir', '--repo-url',
    '--branch', '--local-dir', '--archive-dir', '--direction', '--objects-root',
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') { out.help = true; continue; }
    if (arg === '--apply') { out.apply = true; continue; }
    if (arg === '--yes') { out.yes = true; continue; }
    if (arg === '--json') { out.json = true; continue; }
    if (takesValue.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`参数 ${arg} 缺少值`);
      }
      index += 1;
      if (arg === '--sync-dir') out.syncDir = value;
      else if (arg === '--group') out.group = value;
      else if (arg === '--section') out.section = value;
      else if (arg === '--workdir') out.workdir = value;
      else if (arg === '--repo-url') out.repoUrl = value;
      else if (arg === '--branch') out.branch = value;
      else if (arg === '--local-dir') out.localDir = value;
      else if (arg === '--archive-dir') out.archiveDir = value;
      else if (arg === '--objects-root') out.objectsRoot = value;
      else if (arg === '--direction') out.direction = value;
      continue;
    }
    throw new Error(`未知参数: ${arg}`);
  }
  return out;
}

function printPlanSummary(plan) {
  const skippedByReason = new Map();
  for (const item of plan.skipped) {
    skippedByReason.set(item.reason, (skippedByReason.get(item.reason) ?? 0) + 1);
  }
  console.log(`分组 ${plan.groupId} · 分区 ${plan.sectionId}`);
  console.log(`open 冲突总数: ${plan.totalOpenConflicts}`);
  console.log(`可修复的仅换行差异: ${plan.candidates.length}`);
  console.log(`其中远端清单与实际 blob 哈希不一致: ${plan.manifestMismatchCount}`);
  console.log(`跳过: ${plan.skipped.length}`);
  for (const [reason, count] of skippedByReason) console.log(`  - ${reason}: ${count}`);
  if (plan.candidates.length > 0) {
    console.log('候选样例（最多前 5 条）:');
    for (const candidate of plan.candidates.slice(0, 5)) console.log(`  - ${candidate.path}`);
  }
  if (plan.candidates.length > 0) {
    console.log('');
    console.log('确认方向后执行（会先创建快照）：');
    console.log('  node scripts/repair-sync-v2-eol.mjs --sync-dir <同步目录> --apply --direction <delete-remote|restore-local> --yes');
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }
  if (args.syncDir === undefined || args.syncDir.trim() === '') {
    throw new Error(`缺少 --sync-dir\n\n${usage()}`);
  }
  const dshHome = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const baseOptions = {
    syncDir: args.syncDir,
    groupId: args.group,
    sectionId: args.section,
    ...(args.workdir === undefined ? {} : { workdir: args.workdir }),
    ...(args.repoUrl === undefined ? {} : { repoUrl: args.repoUrl }),
    ...(args.branch === undefined ? {} : { branch: args.branch }),
    ...(args.objectsRoot === undefined ? {} : { objectsRoot: args.objectsRoot }),
    localDir: args.localDir ?? join(dshHome, 'skills'),
    archiveDir: args.archiveDir ?? join(dshHome, 'skills-archive'),
  };

  if (args.apply) {
    if (args.direction !== 'delete-remote' && args.direction !== 'restore-local') {
      throw new Error('--apply 必须带 --direction delete-remote 或 --direction restore-local');
    }
    if (!args.yes) {
      throw new Error('--apply 是远端/本机不可逆写入；请确认快照与方向后追加 --yes');
    }
    const result = await applyEolRepair({ ...baseOptions, direction: args.direction });
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`已修复 ${result.repairedCount} 条冲突（方向 ${result.direction}）`);
      console.log(`快照: ${result.snapshotDir}`);
      console.log(`远端清单 generation: ${result.manifestGeneration}`);
      console.log(`本机基线 generation: ${result.baselineGeneration}`);
    }
    return;
  }

  const plan = await planEolRepair(baseOptions);
  if (args.json) console.log(JSON.stringify(plan, null, 2));
  else printPlanSummary(plan);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
