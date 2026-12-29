/**
 * Continue（`CONTINUE_GLOBAL_DIR` → ~/.continue）→ DSH bundle 翻译层（会话类）。
 * 见 read-continue.ts：`CONTINUE_GLOBAL_DIR` 为替换语义，命中仅报键名。
 */
import { envValue } from './platform-paths.ts';
import { truthSessionSourceOf } from './session-source.ts';
import type { RootProbeOptions } from './session-source.ts';
import { probePathsFromTruth } from './truth-table.ts';
import type { ForeignSource } from './types.ts';
import { CONTINUE_ENV_KEY, readContinueSessions } from './read-continue.ts';
import type { ContinueSessionFile } from './read-continue.ts';

export const CONTINUE_PROVIDER = 'continue';

function probePathsOf(opts: RootProbeOptions): readonly string[] {
  const overridden = envValue(opts.env, CONTINUE_ENV_KEY);
  if (overridden !== undefined) return [overridden.split(String.fromCharCode(92)).join('/').replace(/\/+$/, '') + '/sessions'];
  return probePathsFromTruth('continue', opts);
}

export function createContinueSource(): ForeignSource {
  return truthSessionSourceOf<ContinueSessionFile>({
    id: 'continue',
    provider: CONTINUE_PROVIDER,
    probePaths: probePathsOf,
    probeEnvKeys: [CONTINUE_ENV_KEY],
    read: (opts) => readContinueSessions(opts),
  });
}

export const continueSource: ForeignSource = createContinueSource();

export function continueDefaultProbe(platform: string, homeDir: string): readonly string[] {
  return probePathsFromTruth('continue', { platform, homeDir });
}
