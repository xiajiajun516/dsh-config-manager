/**
 * kilocode 会话来源翻译层。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { kilocodeDbPath, readKilocode } from './read-kilocode.ts';

export function kilocodeProbePaths(opts: RootProbeOptions): readonly string[] {
  return [kilocodeDbPath(opts)];
}

export function kilocodeDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'kilocode');
}

export function createKilocodeSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'kilocode',
    probePaths: kilocodeProbePaths,
    read: readKilocode,
    draftOf: kilocodeDraftOf,
  });
}
