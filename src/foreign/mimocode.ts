/**
 * mimocode 会话来源翻译层。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { mimocodeDbPath, readMimocode } from './read-mimocode.ts';

export function mimocodeProbePaths(opts: RootProbeOptions): readonly string[] {
  return [mimocodeDbPath(opts)];
}

export function mimocodeDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'mimocode');
}

export function createMimocodeSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'mimocode',
    probePaths: mimocodeProbePaths,
    read: readMimocode,
    draftOf: mimocodeDraftOf,
  });
}
