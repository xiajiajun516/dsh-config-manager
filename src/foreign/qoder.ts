/**
 * Qoder（~\.qoder/projects）→ DSH bundle 翻译层（会话类）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readQoderSessions } from './read-qoder.ts';
import type { QoderSessionFile } from './read-qoder.ts';

export const QODER_PROVIDER = 'qoder';

export function createQoderSource(): ForeignSource {
  return truthSessionSourceOf<QoderSessionFile>({
    id: 'qoder',
    provider: QODER_PROVIDER,
    read: (opts) => readQoderSessions(opts),
  });
}

export const qoderSource: ForeignSource = createQoderSource();
