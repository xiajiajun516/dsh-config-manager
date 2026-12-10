/**
 * P0-D 第二件（S1 / D1 / D2 / D4 / Q1 / Q2）：CLI `dcm backup` 并发锁与 DSH 未运行门。
 *
 * 为什么从 `src/cli/index.ts` 下沉：入口文件受体量棘轮约束；将「GLOBAL 环境锁 + DSH 运行门 +
 * 离线打包/校验」收敛到独立模块，与 `src/cli/restore-resume.ts` 同构。
 *
 * 三条硬约束：
 *  1. 复用既有 GLOBAL 环境锁（`EnvironmentLockManager` + `runWithMutationLock`），不新建第二把锁；
 *  2. **省略 `isBlocked`**（D2）：SAFE MODE 激活下离线备份仍须放行（事故后留底）；
 *  3. **DSH 运行时默认拒绝**（D4 + Q2）：锁内调 `readRunningInstances(controlRoots)` 命中即拒，不提供 `--force`。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';

import {
  collectBackupEntries,
  buildSectionFlags,
  type BackupCollection,
} from '../core/backup-plan.ts';
import { verifyBackupZip, type BackupVerifyResult } from '../core/backup-verify.ts';
import { buildManifest, CHECKSUMS_FILE, MANIFEST_FILE } from '../schema/manifest.ts';
import type { Manifest, SectionId } from '../schema/types.ts';
import { EnvironmentLockManager, EnvironmentLockUnavailableError, runWithMutationLock } from '../utils/env-lock.ts';
import { buildChecksums } from '../utils/hashing.ts';
import { stringifyJsonSafe } from '../utils/json.ts';
import { formatDateStamp } from '../utils/time.ts';
import { writeZip } from '../utils/zip.ts';
import { readRunningInstances } from './actions.ts';
import { pathExists, randomHex4 } from './cli-fs.ts';

export interface BackupCliIo {
  log: (s: string) => void;
  error: (s: string) => void;
}

export interface GuardedBackupInput {
  homeDir: string;
  exportsDir: string;
  locksDir: string;
  controlRoots: readonly string[];
  only: readonly SectionId[];
  /** profile 名：pluginData 区域表取本 profile 安装的插件声明 */
  profile?: string;
  /** 区域级白名单（`pluginData:<relPath>`）；缺省 = 全部声明区域 */
  includeItems?: readonly string[];
  out?: string;
  exporterVersion: string;
  io: BackupCliIo;
  printPlan: (col: BackupCollection, outPath: string, io: BackupCliIo) => void;
  printVerify: (result: BackupVerifyResult, io: BackupCliIo) => void;
}

/** 导出目录内取不冲突的文件名（foo.zip → foo-1.zip）。 */
async function resolveNonCollidingName(dir: string, desired: string): Promise<string> {
  let existing: string[] = [];
  try {
    existing = await fsp.readdir(dir);
  } catch {
    existing = [];
  }
  if (!existing.includes(desired)) return path.join(dir, desired);
  const base = desired.endsWith('.zip') ? desired.slice(0, -4) : desired;
  for (let i = 1; ; i += 1) {
    const candidate = `${base}-${i}.zip`;
    if (!existing.includes(candidate)) return path.join(dir, candidate);
  }
}

/** 解析最终输出路径（--out 优先；否则导出目录内按时间自动命名，绝不覆盖既有文件）。 */
export async function resolveBackupOutPath(
  exportsDir: string,
  explicitOut: string | undefined,
  io: BackupCliIo,
): Promise<string | null> {
  if (explicitOut !== undefined && explicitOut !== '') {
    let outPath = path.resolve(explicitOut);
    if (await pathExists(outPath)) {
      const base = outPath.endsWith('.zip') ? outPath.slice(0, -4) : outPath;
      let candidate = `${base}-1.zip`;
      for (let i = 2; await pathExists(candidate); i += 1) candidate = `${base}-${i}.zip`;
      outPath = candidate;
    }
    return outPath;
  }
  const stamp = formatDateStamp();
  try {
    const rand = await randomHex4();
    return await resolveNonCollidingName(exportsDir, `dsh-config-cli-${stamp}-${rand}.zip`);
  } catch (err) {
    io.error(`生成输出路径失败 / failed to build output path: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * 持 GLOBAL 锁执行一次真实离线备份（非 `--dry-run` 唯一路径）。
 *
 * 顺序：取 GLOBAL 锁（不传 `isBlocked`，D2 允许 SAFE MODE 下备份）→ 查 `readRunningInstances`
 * （D4 默认拒绝）→ 收集条目 → 写入 ZIP → 自检。
 */
export async function executeGuardedOfflineBackup(input: GuardedBackupInput): Promise<number> {
  const {
    homeDir, exportsDir, locksDir, controlRoots, only, out, exporterVersion, io, printPlan, printVerify,
  } = input;

  const lock = new EnvironmentLockManager({
    locksDir,
    op: 'cli-backup',
    target: exportsDir,
    lockVersion: exporterVersion,
  });

  try {
    const outcome = await runWithMutationLock(lock, { op: 'cli-backup', target: exportsDir }, async () => {
      const running = await readRunningInstances(controlRoots);
      if (running.length > 0) return { kind: 'dsh-running' as const, running };

      const collection = await collectBackupEntries(homeDir, only, { profile: input.profile, includeItems: input.includeItems });
      if (collection.entries.length === 0) return { kind: 'empty' as const };

      const outPath = await resolveBackupOutPath(exportsDir, out, io);
      if (outPath === null) return { kind: 'exit' as const, code: 1 };

      const sectionFlags = buildSectionFlags(collection.included);
      const checksums = buildChecksums(collection.entries);
      const manifest = buildManifest({
        exporterVersion,
        // 离线 CLI 探测不到真实 DSH 版本：如实标注（不谎报成某个版本号）
        dshVersion: 'cli-offline',
        platform: process.platform as Manifest['source']['platform'],
        arch: process.arch,
        sections: sectionFlags,
        containsSecrets: collection.secretsHandled,
        encrypted: false,
        encryption: null,
      });
      const entries = [
        ...collection.entries,
        { name: CHECKSUMS_FILE, data: new TextEncoder().encode(stringifyJsonSafe(checksums, { space: 2 })) },
        { name: MANIFEST_FILE, data: new TextEncoder().encode(stringifyJsonSafe(manifest, { space: 2 })) },
      ];
      try {
        await fsp.mkdir(path.dirname(outPath), { recursive: true });
        await writeZip(outPath, entries);
      } catch (err) {
        io.error(`写入备份失败 / failed to write backup: ${err instanceof Error ? err.message : String(err)}`);
        return { kind: 'exit' as const, code: 1 };
      }

      printPlan(collection, outPath, io);
      io.log(`备份已创建 / backup created: ${outPath}`);
      for (const w of collection.warnings) io.error(`  - ${w}`);

      const check = await verifyBackupZip(outPath);
      printVerify(check, io);
      if (check.verdict !== 'OK') {
        io.error('备份自检未通过（文件已保留，请复核）/ self-verification failed（file kept for inspection）');
        return { kind: 'exit' as const, code: 1 };
      }
      io.log('自检通过 / self-verification OK');
      return { kind: 'exit' as const, code: 0 };
    });

    if (outcome.kind === 'dsh-running') {
      const list = outcome.running.map((i) => `${i.name} pid=${String(i.pid)}`).join('、');
      io.error(`检测到 DSH 正在运行（${list}）：请先关闭 DSH 再执行离线备份，或改用插件界面导出。`);
      io.error(`Running DSH instance(s) detected (${list}): stop DSH before running offline backup, or use GUI export.`);
      return 1;
    }
    if (outcome.kind === 'empty') {
      io.error(`没有可打包的内容 / nothing to back up（${homeDir} 下未找到可离线收集的分区）`);
      return 1;
    }
    return outcome.code;
  } catch (err) {
    if (err instanceof EnvironmentLockUnavailableError) {
      io.error(`拒绝执行 / refused: ${err.message}`);
      return 1;
    }
    throw err;
  }
}
