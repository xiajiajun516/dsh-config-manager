/**
 * 结构化文本合并：YAML 走结构性三方，TOML 明确降级。
 *
 * 两条如实记录的事实（不要在本文件之外粉饰）：
 *
 * 1. **YAML 的注释只能"尽量保留"，不能承诺无损。**
 *    js-yaml v5 的 AST 通道（`parseEvents` + `eventsToAst`）并不填充 `comment`/`commentBefore`
 *    —— 类型注释原文写明 "Reserved for the formatting layer; not populated by the dumper yet"，
 *    `present()` 输出的也是无注释文本（实测见 `.tmp/probe-yaml.mjs`）。所以做不到
 *    "AST 级改写 + 原样回写注释"。本文件的策略是**顶层键块手术**：
 *    - 内容没变的顶层块，整块保留原文（连同块内注释与原作者排版）；
 *    - 只有真正被改动的顶层块才重新 dump（该块内部的注释会丢）；
 *    - 产出文本必须重新 `load` 并与结构合并结果深比较，验证不通过就返回 `unmergeable`，
 *      绝不把"看起来对"的文本交出去。
 *
 * 2. **TOML 没有结构化合并。** 运行时依赖只允许 `js-yaml`（见 AGENTS.md 依赖铁律），
 *    仓库里没有 TOML 解析器，也不为这件事新增依赖。因此 TOML **不注册** `toml-structured`
 *    handler，而是由 `text-3way` 接管，strategy 里明写"降级为行级三方"。
 *    行级合并会按行对齐，注释跟着行移动：改动区域附近的注释可能错位甚至丢失，
 *    这是降级本身的代价，由 strategy 串如实告知，而不是假装结构化。
 */
import { JSON_SCHEMA, dump, load } from 'js-yaml';
import type { MergeHandler, MergeOutcome, ObjectPath } from '../../contracts.ts';
import { mergeJsonValues } from '../../../text-merge.ts';
import type { TextMergeConflict } from '../../../text-merge.ts';
import {
  buildConflictBundle,
  bytesContent,
  encodeText,
  jsonFieldLocation,
  serializeLeaf,
} from './conflict.ts';
import type { ConflictDetail } from './conflict.ts';

export const YAML_HANDLER_ID = 'yaml-structured';
/** 低于 `json-deep`（JSON 更严格），高于 `text-3way`。 */
export const YAML_HANDLER_PRIORITY = 90;

/** 结构化成功、且需要改写某个块的策略串。 */
export const YAML_STRATEGY_SPLICED = 'yaml-structured: structural three-way with top-level key surgery (untouched blocks keep their text and comments)';
/** 结构合并结果与本机文本等价，原样沿用本机字节。 */
export const YAML_STRATEGY_LOCAL = 'yaml-structured: merged result equals local content, keep local text as-is';
/** 结构合并结果等于远端内容（本机未实质改动），采用远端文本。 */
export const YAML_STRATEGY_REMOTE = 'yaml-structured: merged result equals remote content, use remote text';
/** 根不是 mapping 且无注释时，整份重新序列化。 */
export const YAML_STRATEGY_REDUMP = 'yaml-redump: no comments to keep, re-serialize the whole merged result';

/** TOML 的降级策略串（`text.ts` 直接用它，保证口径只有一处）。 */
export const TOML_DEGRADED_STRATEGY = 'toml: no structural parser, degraded to text-3way (line-level three-way; comments near edits may shift)';

const YAML_EXTENSIONS: ReadonlySet<string> = new Set(['.yaml', '.yml']);

/** 该路径是不是 YAML。 */
export function isYamlPath(path: ObjectPath): boolean {
  const lower = path.toLowerCase();
  return YAML_EXTENSIONS.has(lower.slice(lower.lastIndexOf('.')));
}

/** 该路径是不是 TOML（TOML 一律降级到文本合并，见文件头说明）。 */
export function isTomlPath(path: ObjectPath): boolean {
  return path.toLowerCase().endsWith('.toml');
}

interface YamlLoad {
  ok: true;
  value: unknown;
} 

interface YamlLoadFailure {
  ok: false;
  error: string;
}

/** 用 JSON_SCHEMA 解析：只认 JSON 类型，时间戳保持字符串，未知标签直接报错（不猜语义）。 */
function loadYaml(text: string): YamlLoad | YamlLoadFailure {
  try {
    const value = load(text, { schema: JSON_SCHEMA });
    // 空文档解析为 undefined；结构合并里把它当 null（YAML 的空值语义）。
    return { ok: true, value: value === undefined ? null : value };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function dumpYaml(value: unknown): string {
  return dump(value, { schema: JSON_SCHEMA, lineWidth: -1, noRefs: true });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 结构相等（对象键序无关，数组顺序有关）。 */
function deepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualJson(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const key of ka) {
      if (!hasOwn(b, key)) return false;
      if (!deepEqualJson(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

interface YamlBlock {
  key: string;
  /** 该块的原始行（含 header 与所有缩进行；块后的顶格空行/注释也归它）。 */
  lines: string[];
}

interface YamlSplit {
  preamble: string[];
  blocks: YamlBlock[];
}

/** 顶格且不是注释/文档标记/空行 ⇒ 可能是新的顶层键。 */
function isTopLevelCandidate(line: string): boolean {
  if (line.length === 0) return false;
  const first = line[0];
  if (first === ' ' || first === '\t' || first === '#') return false;
  if (line.startsWith('---') || line.startsWith('...')) return false;
  return true;
}

/** 从 `key: value` 头部行里取出 key；引号键去引号。取不出返回 null。 */
function parseKeyFromHeader(line: string): string | null {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ':') {
      const rawKey = line.slice(0, i).trim();
      if (rawKey === '') return null;
      if (rawKey.length >= 2) {
        const head = rawKey[0];
        const tail = rawKey[rawKey.length - 1];
        if ((head === '"' && tail === '"') || (head === "'" && tail === "'")) {
          const inner = rawKey.slice(1, -1);
          return head === '"' ? unescapeDoubleQuoted(inner) : inner.replace(/''/g, "'");
        }
      }
      return rawKey;
    }
  }
  return null;
}

function unescapeDoubleQuoted(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_match, token: string) => {
    if (token.startsWith('u')) return String.fromCharCode(Number.parseInt(token.slice(1), 16));
    if (token.startsWith('x')) return String.fromCharCode(Number.parseInt(token.slice(1), 16));
    switch (token) {
      case 'n':
        return '\n';
      case 't':
        return '\t';
      case 'r':
        return '\r';
      case '"':
        return '"';
      case '\\':
        return '\\';
      case '0':
        return '\0';
      default:
        return token;
    }
  });
}

/**
 * 把 YAML 文本切成「前言 + 顶层键块」。
 *
 * 只在**块式 mapping 根**上工作：根是序列（首行 `-`）或用了显式复杂键（`? key`）时返回 null，
 * 由调用方决定「无注释就整份重排、有注释就 unmergeable」。
 */
function splitTopLevelMapping(text: string): YamlSplit | null {
  const lines = text.split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line === '' || line.startsWith('#') || line.startsWith('---') || line.startsWith('...')) continue;
    if (line.startsWith(' ') || line.startsWith('\t')) return null;
    if (line.startsWith('-') || line.startsWith('?')) return null;
    start = i;
    break;
  }
  if (start < 0) return null;

  const preamble = lines.slice(0, start);
  const blocks: YamlBlock[] = [];
  let current: YamlBlock | null = null;
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isTopLevelCandidate(line)) {
      const key = parseKeyFromHeader(line);
      if (key !== null) {
        if (current !== null) blocks.push(current);
        current = { key, lines: [line] };
        continue;
      }
      // 顶格但取不出 key（例如顶格的多行标量续行）⇒ 视为上一个块的续行。
    }
    if (current === null) {
      // 理论上不会发生（start 已定位到第一个块）；保守地并入前言。
      preamble.push(line);
      continue;
    }
    current.lines.push(line);
  }
  if (current !== null) blocks.push(current);
  return { preamble, blocks };
}

/** 键名是否可裸写（否则用双引号；双引号标量 ≈ JSON 字符串）。 */
function formatKey(key: string): string {
  if (/^[A-Za-z0-9_.-]+$/.test(key) && !/^(?:true|false|null|yes|no|on|off|~)$/i.test(key) && !/^[+-]?\d/.test(key)) {
    return key;
  }
  return JSON.stringify(key);
}

/** 渲染一个顶层键块（新值用 dump 的缩进块）。 */
function renderBlock(key: string, value: unknown): string[] {
  const dumped = dumpYaml(value).replace(/\n$/, '');
  const dumpedLines = dumped.split('\n');
  if (dumpedLines.length === 1 && !Array.isArray(value) && !isPlainObject(value)) {
    return [`${formatKey(key)}: ${dumpedLines[0] ?? ''}`];
  }
  const indented = dumpedLines.map((line) => (line === '' ? '' : `  ${line}`));
  return [`${formatKey(key)}:`, ...indented];
}

/** 语言服务式的「本文件有没有注释」判定：行级扫描，`#` 出现在引号外即算注释。 */
function containsComment(text: string): boolean {
  for (const line of text.split('\n')) {
    let quote: string | null = null;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quote !== null) {
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '#') return true;
    }
  }
  return false;
}

/** v1 冲突 → 冲突记录（YAML 的叶级路径与 JSON 同形）。 */
function toDetail(path: ObjectPath, conflict: TextMergeConflict): ConflictDetail {
  const reason: ConflictDetail['reason'] =
    conflict.reason === 'array' || conflict.reason === 'overlap'
      ? 'both-modified-same-region'
      : conflict.reason === 'binary'
        ? 'binary-conflict'
        : conflict.reason === 'too-large'
          ? 'both-modified-same-region'
          : 'unparseable';
  return {
    reason,
    code: `yaml-${conflict.reason}`,
    path,
    location: jsonFieldLocation(conflict.path),
    content: bytesContent(
      serializeLeaf(conflict.ancestor),
      serializeLeaf(conflict.local),
      serializeLeaf(conflict.remote),
    ),
  };
}

/** 把字符串数组按给定 EOL 拼回文本。 */
function joinWithEol(lines: string[], eol: '\n' | '\r\n'): string {
  const text = lines.join(eol);
  return text;
}

/** 顶层键块手术：保持未改块的原文，只重写被改动的块。 */
function spliceBlocks(
  localText: string,
  localValue: Record<string, unknown>,
  merged: Record<string, unknown>,
  eol: '\n' | '\r\n',
): string | null {
  const normalized = localText.split('\r\n').join('\n');
  const split = splitTopLevelMapping(normalized);
  if (split === null) return null;

  const localBlocks = new Map<string, string[]>();
  for (const block of split.blocks) localBlocks.set(block.key, block.lines);

  const out: string[] = [...split.preamble];
  const emitted = new Set<string>();

  const emitKey = (key: string): void => {
    if (emitted.has(key)) return;
    emitted.add(key);
    if (!hasOwn(merged, key)) return; // 合并结果里没有 ⇒ 该键被删除
    const localSub = hasOwn(localValue, key) ? localValue[key] : undefined;
    const mergedSub = merged[key];
    const existing = localBlocks.get(key);
    if (existing !== undefined && deepEqualJson(localSub, mergedSub)) {
      pushBlock(existing);
      return;
    }
    pushBlock(renderBlock(key, mergedSub));
  };

  // 每个键块自身可能带尾随空行；先剥掉再统一由 joinWithEol 补块间换行，
  // 否则会出现 "k: 2\n\nx: 9" 这类双空行。
  const pushBlock = (lines: string[]): void => {
    const trimmed = [...lines];
    while (trimmed.length > 0 && (trimmed[trimmed.length - 1] ?? '') === '') trimmed.pop();
    out.push(...trimmed);
  };

  for (const block of split.blocks) emitKey(block.key);
  for (const key of Object.keys(merged)) emitKey(key);

  // 全删空：空文本会被解析成 null 而不是 {}，必须显式写出空 mapping。
  if (emitted.size === 0) return joinWithEol([dumpYaml({}).replace(/\n$/, ''), ''], eol);

  // 末尾多余空行去掉一个，保持文件"以换行结尾"的常见形态。
  while (out.length > 0 && (out[out.length - 1] ?? '') === '') out.pop();
  return joinWithEol([...out, ''], eol);
}

/**
 * YAML 结构化三方合并 handler。
 *
 * 前置条件同其它 handler：三侧都在（删除/新增由引擎级守卫先裁决）。
 */
export function createYamlHandler(): MergeHandler {
  return {
    id: YAML_HANDLER_ID,
    priority: YAML_HANDLER_PRIORITY,
    canHandle(path: ObjectPath, hint?: { mime?: string }): boolean {
      if (isYamlPath(path)) return true;
      const mime = hint?.mime?.toLowerCase();
      return mime === 'application/x-yaml' || mime === 'application/yaml' || mime === 'text/yaml';
    },
    async merge(input: {
      path: ObjectPath;
      base?: Uint8Array;
      local?: Uint8Array;
      remote?: Uint8Array;
    }): Promise<MergeOutcome> {
      const { path, base, local, remote } = input;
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

      const decode = (bytes: Uint8Array): string | null => {
        try {
          return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          return null;
        }
      };
      const baseText = decode(base);
      const localText = decode(local);
      const remoteText = decode(remote);
      if (baseText === null || localText === null || remoteText === null) {
        return { kind: 'unmergeable', reason: 'unparseable' };
      }

      const baseLoaded = loadYaml(baseText);
      const localLoaded = loadYaml(localText);
      const remoteLoaded = loadYaml(remoteText);
      if (!baseLoaded.ok || !localLoaded.ok || !remoteLoaded.ok) {
        return { kind: 'unmergeable', reason: 'unparseable' };
      }

      const result = mergeJsonValues(baseLoaded.value, localLoaded.value, remoteLoaded.value);
      if (!result.ok || result.conflicts.length > 0) {
        const details = result.conflicts.map((conflict) => toDetail(path, conflict));
        const first = details[0];
        if (first === undefined) throw new Error(`yaml-structured: ${path} failed to merge yet no conflict was recorded`);
        return { kind: 'conflict', reason: first.reason, detail: buildConflictBundle(path, details) };
      }

      const merged = result.merged;
      if (deepEqualJson(merged, localLoaded.value)) {
        return { kind: 'merged', bytes: local, strategy: YAML_STRATEGY_LOCAL };
      }
      if (deepEqualJson(merged, remoteLoaded.value)) {
        return { kind: 'merged', bytes: remote, strategy: YAML_STRATEGY_REMOTE };
      }

      const eol: '\n' | '\r\n' = localText.includes('\r\n') ? '\r\n' : '\n';
      if (!isPlainObject(merged)) {
        // 合并结果不是 mapping（两侧把根换成了序列/标量）：无法键块手术。
        if (containsComment(localText) || containsComment(remoteText)) {
          return { kind: 'unmergeable', reason: 'unparseable' };
        }
        const redumped = dumpYaml(merged);
        const verified = loadYaml(redumped);
        if (!verified.ok || !deepEqualJson(verified.value, merged)) {
          return { kind: 'unmergeable', reason: 'unparseable' };
        }
        return { kind: 'merged', bytes: encodeText(redumped), strategy: YAML_STRATEGY_REDUMP };
      }

      const spliced = spliceBlocks(localText, isPlainObject(localLoaded.value) ? localLoaded.value : {}, merged, eol);
      if (spliced === null) {
        if (containsComment(localText) || containsComment(remoteText)) {
          return { kind: 'unmergeable', reason: 'unparseable' };
        }
        const redumped = dumpYaml(merged);
        const verified = loadYaml(redumped);
        if (!verified.ok || !deepEqualJson(verified.value, merged)) {
          return { kind: 'unmergeable', reason: 'unparseable' };
        }
        return { kind: 'merged', bytes: encodeText(redumped), strategy: YAML_STRATEGY_REDUMP };
      }

      // 硬门：产出文本必须能被解析回与结构合并完全一致的值，否则不交出去。
      const reparsed = loadYaml(spliced);
      if (!reparsed.ok || !deepEqualJson(reparsed.value, merged)) {
        return { kind: 'unmergeable', reason: 'unparseable' };
      }
      return { kind: 'merged', bytes: encodeText(spliced), strategy: YAML_STRATEGY_SPLICED };
    },
  };
}
