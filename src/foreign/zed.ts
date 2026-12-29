/**
 * zed 会话来源翻译层（win32 目录名大写 Zed；`data` BLOB 恒 zstd）。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { readZed, zedThreadsDbPath } from './read-zed.ts';

export function zedProbePaths(opts: RootProbeOptions): readonly string[] {
  return [zedThreadsDbPath(opts)];
}

export function zedDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'zed');
}

export function createZedSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'zed',
    probePaths: zedProbePaths,
    probeEnvKeys: ['XDG_DATA_HOME'],
    read: readZed,
    draftOf: zedDraftOf,
  });
}
