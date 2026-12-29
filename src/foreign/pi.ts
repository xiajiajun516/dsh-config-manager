/**
 * Pi Coding Agent（~\.pi/agent/sessions）→ DSH bundle 翻译层（会话类）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readPiSessions } from './read-pi.ts';
import type { PiSessionFile } from './read-pi.ts';

export const PI_PROVIDER = 'pi';

export function createPiSource(): ForeignSource {
  return truthSessionSourceOf<PiSessionFile>({
    id: 'pi',
    provider: PI_PROVIDER,
    read: (opts) => readPiSessions(opts),
  });
}

export const piSource: ForeignSource = createPiSource();
