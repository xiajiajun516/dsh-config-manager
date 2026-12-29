/**
 * zcode 会话来源翻译层。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { readZcode, zcodeDbPath } from './read-zcode.ts';

export function zcodeProbePaths(opts: RootProbeOptions): readonly string[] {
  return [zcodeDbPath(opts)];
}

export function zcodeDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'zcode');
}

export function createZcodeSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'zcode',
    probePaths: zcodeProbePaths,
    read: readZcode,
    draftOf: zcodeDraftOf,
  });
}
