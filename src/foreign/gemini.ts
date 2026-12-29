/**
 * Gemini CLI（~\.gemini/history）→ DSH bundle 翻译层（会话类，单对象 JSON）。
 */
import { truthSessionSourceOf } from './session-source.ts';
import type { ForeignSource } from './types.ts';
import { readGeminiSessions } from './read-gemini.ts';
import type { GeminiSessionFile } from './read-gemini.ts';

export const GEMINI_PROVIDER = 'gemini';

export function createGeminiSource(): ForeignSource {
  return truthSessionSourceOf<GeminiSessionFile>({
    id: 'gemini',
    provider: GEMINI_PROVIDER,
    read: (opts) => readGeminiSessions(opts),
  });
}

export const geminiSource: ForeignSource = createGeminiSource();
