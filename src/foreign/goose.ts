/**
 * goose 会话来源翻译层。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { gooseDbPath, readGoose } from './read-goose.ts';

export function gooseProbePaths(opts: RootProbeOptions): readonly string[] {
  return [gooseDbPath(opts)];
}

export function gooseDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'goose');
}

export function createGooseSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'goose',
    probePaths: gooseProbePaths,
    probeEnvKeys: ['GOOSE_PATH_ROOT'],
    read: readGoose,
    draftOf: gooseDraftOf,
  });
}
