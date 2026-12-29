/**
 * WorkBuddy（~\.workbuddy/projects）→ DSH bundle 翻译层（会话类）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readWorkbuddySessions } from './read-workbuddy.ts';
import type { WorkbuddySessionFile } from './read-workbuddy.ts';

export const WORKBUDDY_PROVIDER = 'workbuddy';

export function createWorkbuddySource(): ForeignSource {
  return truthSessionSourceOf<WorkbuddySessionFile>({
    id: 'workbuddy',
    provider: WORKBUDDY_PROVIDER,
    read: (opts) => readWorkbuddySessions(opts),
  });
}

export const workbuddySource: ForeignSource = createWorkbuddySource();
