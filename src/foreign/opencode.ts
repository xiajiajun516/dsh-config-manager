/**
 * opencode 会话来源翻译层。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { opencodeDbPath, readOpencode } from './read-opencode.ts';

export function opencodeProbePaths(opts: RootProbeOptions): readonly string[] {
  return [opencodeDbPath(opts)];
}

export function opencodeDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'opencode');
}

export function createOpencodeSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'opencode',
    probePaths: opencodeProbePaths,
    read: readOpencode,
    draftOf: opencodeDraftOf,
  });
}
