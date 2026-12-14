/**
 * 分区专用 JSON 语义三方合并 handler（WS-B / #180 / #178）：
 * - `workspaces/workspaces.json` → 复用 `mergeWorkspacesSection`（保留 `archivedSessionIds` / `pinnedSessionIds` 与记录内 `sessionIds` 并集）；
 * - `plugins/plugins.json` → 复用 `mergePluginsSection`（按包名/patch 行键三方合并，遵循 `deletePlugins` 与 `selfPluginName` 守卫）。
 *
 * 优先级 `150` 高于通用 `json-deep`（100），且不 import `src/sync/v2/engine/`（保持 core 层纯正无环）。
 */
import { jsonPathOf } from '../../../../schema/section-registry.ts';
import type { SectionData } from '../../../../schema/types.ts';
import type { MergeHandler, MergeOutcome, ObjectPath } from '../../contracts.ts';
import type { MergeConflict } from '../../../merge-types.ts';
import { mergePluginsSection } from '../../../plugin-removals.ts';
import { tryParseJson } from '../../../text-merge.ts';
import { mergeWorkspacesSection } from '../../../workspace-merge.ts';
import type { GranularMergeHooks, GranularMergeOutcome } from '../../../workspace-merge.ts';
import {
  buildConflictBundle,
  bytesContent,
  decodeTextStrict,
  encodeText,
  jsonFieldLocation,
  serializeLeaf,
} from './conflict.ts';
import type { ConflictDetail } from './conflict.ts';
import { createJsonFieldsHandler } from './json-fields.ts';

export const WORKSPACES_JSON_HANDLER_ID = 'workspaces-json';
export const PLUGINS_JSON_HANDLER_ID = 'plugins-json';
export const SECTION_JSON_PRIORITY = 150;

export const WORKSPACES_JSON_STRATEGY = 'workspaces-json: record-level three-way merge with union session/archive/pin sets';
export const PLUGINS_JSON_STRATEGY = 'plugins-json: keyed three-way merge for plugins, patch lines, and tarballs';

const WORKSPACES_JSON_PATH = jsonPathOf('workspaces') ?? 'workspaces/workspaces.json';
const PLUGINS_JSON_PATH = jsonPathOf('plugins') ?? 'plugins/plugins.json';

function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => canonicalizeJsonValue(item));
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) out[key] = canonicalizeJsonValue(entry);
  }
  return out;
}

function encodeCanonicalJson(value: unknown): Uint8Array {
  return encodeText(`${JSON.stringify(canonicalizeJsonValue(value), null, 2)}\n`);
}

function mapGranularConflict(path: ObjectPath, codePrefix: string, conflict: MergeConflict): ConflictDetail {
  const reason: ConflictDetail['reason'] =
    conflict.reason === 'modify-delete' || conflict.reason === 'delete-modify'
      ? 'delete-vs-modify'
      : conflict.reason === 'binary'
        ? 'binary-conflict'
        : conflict.reason === 'format'
          ? 'unparseable'
          : 'both-modified-same-region';
  const rawPath = conflict.path === '$' ? '' : conflict.path;
  return {
    reason,
    code: `${codePrefix}-${conflict.reason ?? 'both-modified'}`,
    path,
    location: jsonFieldLocation(rawPath),
    content: bytesContent(
      serializeLeaf(conflict.ancestor),
      serializeLeaf(conflict.local),
      serializeLeaf(conflict.remote),
    ),
  };
}

async function runGranularJsonMerge(input: {
  readonly mergeInput: { path: ObjectPath; base?: Uint8Array; local?: Uint8Array; remote?: Uint8Array };
  readonly codePrefix: string;
  readonly strategy: string;
  readonly mergeFn: (
    local: SectionData,
    remote: SectionData,
    ancestor: SectionData | undefined,
  ) => GranularMergeOutcome | undefined;
}): Promise<MergeOutcome> {
  const { path, base, local, remote } = input.mergeInput;
  if (local === undefined || remote === undefined) {
    return {
      kind: 'conflict',
      reason: 'delete-vs-modify',
      detail: buildConflictBundle(path, [
        {
          reason: 'delete-vs-modify',
          code: 'handler-precondition',
          path,
          location: { kind: 'whole-file' },
          content: bytesContent(base, local, remote),
        },
      ]),
    };
  }
  if (base === undefined) {
    return {
      kind: 'conflict',
      reason: 'both-modified-same-region',
      detail: buildConflictBundle(path, [
        {
          reason: 'both-modified-same-region',
          code: 'ancestor-missing',
          path,
          location: { kind: 'whole-file' },
          content: bytesContent(base, local, remote),
        },
      ]),
    };
  }

  const baseText = decodeTextStrict(base);
  const localText = decodeTextStrict(local);
  const remoteText = decodeTextStrict(remote);
  if (baseText === null || localText === null || remoteText === null) {
    return { kind: 'unmergeable', reason: 'unparseable' };
  }

  const baseParsed = tryParseJson(baseText);
  const localParsed = tryParseJson(localText);
  const remoteParsed = tryParseJson(remoteText);
  if (!baseParsed.ok || !localParsed.ok || !remoteParsed.ok) {
    return { kind: 'unmergeable', reason: 'unparseable' };
  }

  const outcome = input.mergeFn(
    localParsed.value as SectionData,
    remoteParsed.value as SectionData,
    baseParsed.value as SectionData,
  );
  if (outcome === undefined) {
    return createJsonFieldsHandler().merge(input.mergeInput);
  }
  if (outcome.conflicts.length > 0) {
    const details = outcome.conflicts.map((conflict) => mapGranularConflict(path, input.codePrefix, conflict));
    return {
      kind: 'conflict',
      reason: details[0]?.reason ?? 'both-modified-same-region',
      detail: buildConflictBundle(path, details),
    };
  }
  return {
    kind: 'merged',
    bytes: encodeCanonicalJson(outcome.merged),
    strategy: input.strategy,
  };
}

/** `workspaces/workspaces.json` 专用三方合并 handler（#180）。 */
export function createWorkspacesJsonHandler(): MergeHandler {
  return {
    id: WORKSPACES_JSON_HANDLER_ID,
    priority: SECTION_JSON_PRIORITY,
    canHandle(path: ObjectPath): boolean {
      return path === WORKSPACES_JSON_PATH;
    },
    async merge(input) {
      return runGranularJsonMerge({
        mergeInput: input,
        codePrefix: 'workspaces',
        strategy: WORKSPACES_JSON_STRATEGY,
        mergeFn: (local, remote, ancestor) => mergeWorkspacesSection(local, remote, ancestor),
      });
    },
  };
}

/** `plugins/plugins.json` 专用三方合并 handler（#178）。 */
export function createPluginsJsonHandler(hooks?: GranularMergeHooks): MergeHandler {
  return {
    id: PLUGINS_JSON_HANDLER_ID,
    priority: SECTION_JSON_PRIORITY,
    canHandle(path: ObjectPath): boolean {
      return path === PLUGINS_JSON_PATH;
    },
    async merge(input) {
      return runGranularJsonMerge({
        mergeInput: input,
        codePrefix: 'plugins',
        strategy: PLUGINS_JSON_STRATEGY,
        mergeFn: (local, remote, ancestor) => mergePluginsSection(local, remote, ancestor, hooks),
      });
    },
  };
}
