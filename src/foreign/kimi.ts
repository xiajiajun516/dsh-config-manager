/**
 * Kimi Code（~\.kimi/sessions）→ DSH bundle 翻译层（会话类）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readKimiSessions } from './read-kimi.ts';
import type { KimiSessionFile } from './read-kimi.ts';

export const KIMI_PROVIDER = 'kimi';

export function createKimiSource(): ForeignSource {
  return truthSessionSourceOf<KimiSessionFile>({
    id: 'kimi',
    provider: KIMI_PROVIDER,
    read: (opts) => readKimiSessions(opts),
  });
}

export const kimiSource: ForeignSource = createKimiSource();
