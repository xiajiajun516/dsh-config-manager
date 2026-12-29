/**
 * OpenClaw（~\.openclaw/agents）→ DSH bundle 翻译层（会话类）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readOpenclawSessions } from './read-openclaw.ts';
import type { OpenclawSessionFile } from './read-openclaw.ts';

export const OPENCLAW_PROVIDER = 'openclaw';

export function createOpenclawSource(): ForeignSource {
  return truthSessionSourceOf<OpenclawSessionFile>({
    id: 'openclaw',
    provider: OPENCLAW_PROVIDER,
    read: (opts) => readOpenclawSessions(opts),
  });
}

export const openclawSource: ForeignSource = createOpenclawSource();
