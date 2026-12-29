/**
 * teleagent 会话来源翻译层。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { readTeleagent, teleagentUsersDir } from './read-teleagent.ts';

export function teleagentProbePaths(opts: RootProbeOptions): readonly string[] {
  return [teleagentUsersDir(opts)];
}

export function teleagentDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'teleagent');
}

export function createTeleagentSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'teleagent',
    probePaths: teleagentProbePaths,
    probeEnvKeys: ['TELEAGENT_HOME'],
    read: readTeleagent,
    draftOf: teleagentDraftOf,
  });
}
