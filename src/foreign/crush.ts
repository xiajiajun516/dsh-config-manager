/**
 * crush 会话来源翻译层（用户级 `projects.json` + 项目级 `.crush/crush.db`）。
 */
import { draftFromTranscript, truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions, SessionDraft } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import type { SqliteSessionFile } from './read-opencode.ts';
import { crushProjectDbPath, crushRegistryPath, readCrush } from './read-crush.ts';

export function crushProbePaths(opts: RootProbeOptions): readonly string[] {
  const paths: string[] = [crushRegistryPath(opts)];
  if (opts.projectDir !== undefined && opts.projectDir !== '') {
    paths.push(crushProjectDbPath(opts.platform, opts.projectDir));
  }
  return paths;
}

export function crushDraftOf(file: SqliteSessionFile): SessionDraft {
  return draftFromTranscript(file.id, file.parsed, 'crush');
}

export function createCrushSource(): ForeignSource {
  return truthSessionSourceOf<SqliteSessionFile>({
    id: 'crush',
    probePaths: crushProbePaths,
    probeEnvKeys: ['CRUSH_GLOBAL_DATA', 'XDG_DATA_HOME'],
    read: readCrush,
    draftOf: crushDraftOf,
  });
}
