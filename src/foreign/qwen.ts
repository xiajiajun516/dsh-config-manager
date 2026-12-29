/**
 * 千问办公 / Qwen（~\.qwenworkcn/projects）→ DSH bundle 翻译层（会话类）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readQwenSessions } from './read-qwen.ts';
import type { QwenSessionFile } from './read-qwen.ts';

export const QWEN_PROVIDER = 'qwen';

export function createQwenSource(): ForeignSource {
  return truthSessionSourceOf<QwenSessionFile>({
    id: 'qwen',
    provider: QWEN_PROVIDER,
    read: (opts) => readQwenSessions(opts),
  });
}

export const qwenSource: ForeignSource = createQwenSource();
