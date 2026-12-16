/**
 * 极简 XML 提取（WebDAV PROPFIND / S3 ListObjectsV2 响应）。
 *
 * 为什么不引 XML 库：仓库运行时依赖只允许 `js-yaml`（AGENTS.md「依赖」条），
 * 且这里只需要「按标签名取出扁平层级」这一件事，不涉及 DTD / 命名空间继承 / 混合内容。
 * 限制写明：只做单层标签提取，同名嵌套取最内层，不做 schema 校验；
 * 因此**解析不出结构时必须报 corrupt 而不是当成空**（R-03）。
 */
import { SyncTransportError } from '../../transport.ts';

/** XML 数字实体非法/越界（S-20）：结构化协议错误，绝不裸抛 RangeError。 */
export const XML_ENTITY_INVALID_CODE = 'xml-entity-invalid';

function invalidXmlEntity(detail: string): SyncTransportError {
  return new SyncTransportError(`XML entity rejected: ${detail}`, {
    kind: 'protocol',
    retryable: false,
    code: XML_ENTITY_INVALID_CODE,
  });
}

/**
 * XML 1.0 Char 合法码点：`#x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD] | [#x10000-#x10FFFF]`。
 *
 * 单列一项的原因是 `String.fromCodePoint()` 对孤立代理项不会抛错，会静默产出
 * 非法字符串；只有越界值才抛 RangeError。
 */
function isLegalXmlCodePoint(code: number): boolean {
  if (!Number.isInteger(code)) return false;
  return (
    code === 0x9
    || code === 0xa
    || code === 0xd
    || (code >= 0x20 && code <= 0xd7ff)
    || (code >= 0xe000 && code <= 0xfffd)
    || (code >= 0x10000 && code <= 0x10ffff)
  );
}

/** 解 XML 文本实体（够用即可：五个预定义实体 + 数字实体）。 */
export function decodeXmlText(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, body: string) => {
    if (body === 'amp') return '&';
    if (body === 'lt') return '<';
    if (body === 'gt') return '>';
    if (body === 'quot') return '"';
    if (body === 'apos') return "'";
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      if (!isLegalXmlCodePoint(code)) {
        throw invalidXmlEntity(`numeric character reference is not a legal XML code point: ${_m.slice(0, 24)}`);
      }
      return String.fromCodePoint(code);
    }
    const code = Number.parseInt(body.slice(1), 10);
    if (!isLegalXmlCodePoint(code)) {
      throw invalidXmlEntity(`numeric character reference is not a legal XML code point: ${_m.slice(0, 24)}`);
    }
    return String.fromCodePoint(code);
  });
}

/**
 * 从 `from`（指向 `<`）起找到标签结束的 `>`，跳过引号内的 `>`（属性值里可能有）。
 *
 * 返回 -1 表示这个 `<` 之后没有结束符。只为结构校验服务，不参与取值。
 */
function tagEndIndex(xml: string, from: number): number {
  let quote: '"' | "'" | undefined;
  for (let i = from + 1; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return -1;
}

/**
 * 结构是否闭合：每个起始标签都要有成对闭合（且嵌套正确）。
 *
 * 为什么需要这一层（R-03）：只做「有没有根元素」的检查时，
 * `<ListBucketResult><Name>b</Name>` 这种**缺闭合标签**的响应会因为有根元素被当成
 * 「格式正确、零条目」⇒ 「索引读不懂」被冒充成「远端什么都没有」。这里补的是
 * 纯结构判定，字段提取逻辑不变。
 *
 * 跳过注释、CDATA、处理指令与 DOCTYPE，所以注释/CDATA 里出现 `</tag>` 不会被误判；
 * 自闭合标签（`<Foo/>`）不要求闭合标签。
 */
export function isWellFormedXml(xml: string): boolean {
  if (xml.trim() === '') return false;
  const stack: string[] = [];
  let i = 0;
  for (;;) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end === -1) return false;
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      if (end === -1) return false;
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end === -1) return false;
      i = end + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      const end = tagEndIndex(xml, lt);
      if (end === -1) return false;
      i = end + 1;
      continue;
    }
    const gt = tagEndIndex(xml, lt);
    if (gt === -1) return false;
    const inner = xml.slice(lt + 1, gt);
    if (inner === '') return false;
    if (inner.startsWith('/')) {
      const name = inner.slice(1).trim();
      if (name === '') return false;
      const top = stack.pop();
      if (top === undefined || top !== name) return false;
    } else if (inner.endsWith('/')) {
      const name = inner.slice(0, -1).trim();
      if (name === '') return false;
    } else {
      const name = (inner.split(/[\s/]/)[0] ?? '').trim();
      if (name === '') return false;
      stack.push(name);
    }
    i = gt + 1;
  }
  return stack.length === 0;
}

/** 标签名匹配片段：允许任意命名空间前缀（D: / d: / lp1: / 无前缀）。 */
function tagPattern(tag: string): string {
  return `(?:[A-Za-z_][\\w.-]*:)?${tag}`;
}

/** 取第一个匹配标签的**内层原文**（未解实体）；自闭合标签返回 ''。 */
export function firstElementText(xml: string, tag: string): string | undefined {
  const t = tagPattern(tag);
  const re = new RegExp(`<${t}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${t}\\s*>)`, 'i');
  const m = re.exec(xml);
  if (m === null) return undefined;
  return m[1] ?? '';
}

/** 取第一个匹配标签的解码后文本。 */
export function firstElementDecoded(xml: string, tag: string): string | undefined {
  const raw = firstElementText(xml, tag);
  return raw === undefined ? undefined : decodeXmlText(raw);
}

/** 取所有匹配标签的内层原文（扁平提取，不跟踪嵌套深度）。 */
export function allElementTexts(xml: string, tag: string): string[] {
  const t = tagPattern(tag);
  const re = new RegExp(`<${t}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${t}\\s*>)`, 'gi');
  const out: string[] = [];
  for (;;) {
    const m = re.exec(xml);
    if (m === null) break;
    out.push(m[1] ?? '');
  }
  return out;
}

/** 判断某段 XML 里是否存在某标签（含自闭合）。 */
export function hasElement(xml: string, tag: string): boolean {
  const t = tagPattern(tag);
  return new RegExp(`<${t}(?:\\s[^>]*)?(?:/>|>)`, 'i').test(xml);
}

/** WebDAV 单个 `<response>` 的可提取字段。 */
export interface DavResponseEntry {
  href: string;
  isCollection: boolean;
  contentLength?: number;
  etag?: string;
}

/**
 * 解析 WebDAV 多状态响应。
 *
 * 返回 `undefined` 表示「**响应里没有任何 `<response>` 结构，或整体未闭合**」——
 * 调用方必须当成 corrupt（R-03：读不懂 ≠ 空目录）。合法的空目录会有一个指向自身的
 * `<response>`，因此不会走到这里。
 */
export function parseDavResponses(xml: string): DavResponseEntry[] | undefined {
  if (!isWellFormedXml(xml)) return undefined;
  const blocks = allElementTexts(xml, 'response');
  if (blocks.length === 0) {
    // 兼容 `<D:response/>` 自闭合（理论上是空响应，实际罕见）：仍视为「解析不出结构」。
    return undefined;
  }
  const out: DavResponseEntry[] = [];
  for (const block of blocks) {
    const href = firstElementDecoded(block, 'href');
    if (href === undefined) continue;
    const len = firstElementDecoded(block, 'getcontentlength');
    const parsedLen = len === undefined ? undefined : Number.parseInt(len, 10);
    const etagRaw = firstElementDecoded(block, 'getetag');
    out.push({
      href,
      isCollection: hasElement(block, 'collection'),
      contentLength:
        parsedLen !== undefined && Number.isFinite(parsedLen) && parsedLen >= 0
          ? parsedLen
          : undefined,
      etag: etagRaw === undefined ? undefined : stripEtagQuotes(etagRaw),
    });
  }
  return out.length === 0 ? undefined : out;
}

/** ETag 去掉包裹引号与 W/ 前缀（比较与回填条件头都统一用裸值）。 */
export function stripEtagQuotes(raw: string): string {
  let v = raw.trim();
  if (v.startsWith('W/') || v.startsWith('w/')) v = v.slice(2);
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  return v;
}

/** S3 ListObjectsV2 单个对象。 */
export interface S3ListEntry {
  key: string;
  etag?: string;
  size?: number;
}

/** S3 ListObjectsV2 一页结果。 */
export interface S3ListPage {
  entries: S3ListEntry[];
  isTruncated: boolean;
  nextToken?: string;
}

/**
 * 解析 S3 ListObjectsV2 一页。
 *
 * 返回 `undefined` = 结构不符（整体未闭合，或既没有 `<Contents>` 也没有
 * `<ListBucketResult>` 根）—— 调用方必须报 corrupt。**合法的空桶**有根元素、成对闭合
 * 且 `KeyCount=0`，能被正确识别为空。
 */
export function parseS3ListPage(xml: string): S3ListPage | undefined {
  if (!isWellFormedXml(xml)) return undefined;
  const hasRoot = hasElement(xml, 'ListBucketResult');
  const isTruncatedText = firstElementDecoded(xml, 'IsTruncated');
  if (!hasRoot) return undefined;
  const entries: S3ListEntry[] = [];
  for (const block of allElementTexts(xml, 'Contents')) {
    const key = firstElementDecoded(block, 'Key');
    if (key === undefined) continue;
    const etagRaw = firstElementDecoded(block, 'ETag');
    const sizeText = firstElementDecoded(block, 'Size');
    const size = sizeText === undefined ? undefined : Number.parseInt(sizeText, 10);
    entries.push({
      key,
      etag: etagRaw === undefined ? undefined : stripEtagQuotes(etagRaw),
      size: size !== undefined && Number.isFinite(size) && size >= 0 ? size : undefined,
    });
  }
  const token = firstElementDecoded(block0(xml), 'NextContinuationToken');
  return {
    entries,
    isTruncated: (isTruncatedText ?? '').trim().toLowerCase() === 'true',
    nextToken: token === undefined || token === '' ? undefined : token,
  };
}

/** 取根级 `<ListBucketResult>` 内层（NextContinuationToken 只在根下出现，避免误取对象字段）。 */
function block0(xml: string): string {
  return firstElementText(xml, 'ListBucketResult') ?? xml;
}

/**
 * 取 S3 错误响应里的 `<Code>`（如 NoSuchBucket / AccessDenied）。
 *
 * 只取错误码，不取 `<Message>`：message 可能回显请求细节，落日志等于绕过脱敏。
 */
export function parseS3ErrorCode(xml: string): string | undefined {
  const code = firstElementDecoded(xml, 'Code');
  if (code === undefined) return undefined;
  const trimmed = code.trim();
  return trimmed === '' ? undefined : trimmed;
}
