/**
 * 同步 2.0 · manifest v2 模型（WS-B：清单与合并）。
 *
 * 职责边界：
 * - **纯函数**：只做「字节 ↔ 结构」与校验，不碰文件系统、不碰 transport、不发网络请求。
 *   读写落盘由 WS-A 的 state/ 与 WS-C 的通道层负责，本文件只保证「解析不出来就说 corrupt」。
 * - 只依赖 `../contracts.ts`（冻结接口）与 `schema/` 的分区注册表（分区集合的唯一权威）。
 *
 * 三条硬性质（对应计划 §11.1 的 R-11 / R-13 与 §6.1）：
 * a. **绝不回落空清单**：`readManifestV2` 把「没有」与「读不出」分成 `missing` 与 `corrupt` 两态；
 *    只有调用方明确给出 `null`/`undefined`（表示「远端确实没有这个对象」）才是 `missing`。
 *    空字符串、空字节、坏 JSON、字段形状不符一律 `corrupt` 并带可诊断的 `reason`/`detail`。
 * b. **generation 链必须自洽**：`generation === 1` 时 `parentGeneration` 必须为 `null`；
 *    `generation > 1` 时 `parentGeneration` 必须等于 `generation - 1`，否则判 `generation-chain-broken`，
 *    避免「拿着断链的清单继续写」把历史覆盖掉。
 * c. **墓碑是结构化三元组且可增量合并**：`tombstones[path] = { at, deviceId, generation }`，
 *    提供两方/三方合并与上限溢出策略，见下方 `mergeTombstones*` 与 `enforceTombstoneLimit`。
 *
 * 老清单（v1 `SnapshotDirManifest` / `ManifestSummary`）只读：只解析出可核对的事实，
 * **不提供任何写回 v1 的函数**。v1 清单里没有逐对象 hash，因此无法从它推出 v2 的 `objects`；
 * 迁移必须重新扫描本机内容（由 WS-A 的扫描阶段完成），本文件不编造对象条目。
 */
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION, SYNC_V2_MAX_OBJECT_BYTES } from '../contracts.ts';
import type { ContentHash, ManifestV2, ObjectEntry, ObjectPath, ProviderCapability } from '../contracts.ts';
import { SECTION_IDS } from '../../../schema/section-registry.ts';
import type { SectionId } from '../../../schema/types.ts';

/** 墓碑三元组（与 `ManifestV2['tombstones']` 的元素同形，起别名便于签名可读）。 */
export type ManifestTombstone = ManifestV2['tombstones'][ObjectPath];
/** 墓碑表。 */
export type TombstoneMap = ManifestV2['tombstones'];

/**
 * 读取清单的墓碑水位（缺失 / 形状不合法 ⇒ 0）。
 *
 * 字段本身活在 `contracts.ts` 的 `ManifestV2.minTombstoneGeneration`（唯一出处），这里只读。
 *
 * 为什么「形状不合法也不抛」：这是消费侧读旧清单的路径，坏值不该让整轮同步炸掉；
 * 真正的拒绝发生在 `validateManifestV2`（新写入侧），读侧只把不可信值当「没淘汰过」。
 * 注意与远端守卫侧的口径区别：守卫侧要的是「未知」（`landed-baseline.ts` 的 `tombstoneFloorOf`
 * → `null`），本轮写回才用 0 —— 两者都合法，但**不能混用**（缺席当 0 会让守卫误判复活）。
 */
export function tombstoneWatermarkOf(manifest: ManifestV2 | null | undefined): number {
  if (manifest === null || manifest === undefined) return 0;
  // 运行时守卫不信任外部对象：类型上是 `number | undefined`，实际可能来自未校验的 JSON。
  const raw: unknown = manifest.minTombstoneGeneration;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) return 0;
  return raw;
}

/** `corrupt` 的成因分类；进日志与 UI 诊断，不参与契约联合。 */
export type ManifestCorruptReason =
  | 'empty'
  | 'encoding-invalid'
  | 'not-json'
  | 'not-object'
  | 'schema-mismatch'
  | 'version-unsupported'
  | 'field-invalid'
  | 'path-invalid'
  | 'generation-invalid'
  | 'generation-chain-broken'
  | 'unknown-section'
  /**
   * 写侧拒绝：序列化产物超过 `SYNC_V2_MAX_OBJECT_BYTES`。
   *
   * 只可能出现在 `serializeManifestV2`/`writeManifestV2`：清单比单个对象还大，
   * 说明调用方塞进了不该进清单的东西（或对象上限被绕过），必须显式失败而不是写出去。
   */
  | 'object-too-large';

/**
 * 读取结果三态。
 *
 * `corrupt` 不是异常也不是空清单：调用方必须把它当「冲突」处理（计划 R-03），
 * 例如进 review 队列或中止本轮提交，绝不能当成「远端没有清单」而重建。
 */
export type ManifestReadResult =
  | { kind: 'ok'; manifest: ManifestV2 }
  | { kind: 'missing' }
  | { kind: 'corrupt'; reason: ManifestCorruptReason; detail: string };

/** 写侧校验失败。`writeManifestV2` 在校验不通过时抛它，绝不写出半合法清单。 */
export class ManifestValidationError extends Error {
  readonly code: ManifestCorruptReason;
  readonly detail: string;

  constructor(code: ManifestCorruptReason, detail: string) {
    super(`manifest v2 validation failed (${code}): ${detail}`);
    this.name = 'ManifestValidationError';
    this.code = code;
    this.detail = detail;
  }
}

/** `sha256:<64 hex>`，小写十六进制（D-3：内容 hash 是唯一权威）。 */
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
/** ISO-8601（允许毫秒与偏移；不做时区归一会改变语义，只校验形状）。 */
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const OBJECT_KINDS: ReadonlySet<string> = new Set(['file', 'symlink']);

const PROVIDER_CAPABILITIES: ReadonlySet<string> = new Set<ProviderCapability>([
  'list',
  'read',
  'write',
  'delete',
  'conditional-write',
  'object-version',
  'atomic-batch',
  'range-read',
  'resumable',
  'encryption',
]);

const SECTION_ID_SET: ReadonlySet<string> = new Set<string>(SECTION_IDS);

/** 校验失败时抛出的内部信号（公开出口会把它翻成 `ManifestReadResult.corrupt`）。 */
class InvalidManifest extends Error {
  readonly code: ManifestCorruptReason;

  constructor(code: ManifestCorruptReason, detail: string) {
    super(detail);
    this.code = code;
  }
}

function fail(code: ManifestCorruptReason, detail: string): never {
  throw new InvalidManifest(code, detail);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * 校验并使用一个对象路径。
 *
 * 契约要求路径**已经规范化**，所以这里不做「悄悄修好」：带前导 `/`、反斜杠、`.`/`..` 段、
 * 空段或尾部 `/` 的路径一律判非法——静默规范化会让「两个不同对象被当成同一个」。
 */
export function assertObjectPath(raw: unknown, where: string): ObjectPath {
  if (typeof raw !== 'string' || raw.length === 0) fail('path-invalid', `${where} must be a non-empty string`);
  if (raw.startsWith('/')) fail('path-invalid', `${where} must not start with /: ${raw}`);
  if (raw.includes('\\')) fail('path-invalid', `${where} must not contain a backslash: ${raw}`);
  if (raw.endsWith('/')) fail('path-invalid', `${where} must not end with /: ${raw}`);
  for (const segment of raw.split('/')) {
    if (segment === '') fail('path-invalid', `${where} has an empty path segment: ${raw}`);
    if (segment === '.' || segment === '..') fail('path-invalid', `${where} has a relative segment: ${raw}`);
  }
  return raw;
}

/** 解析结果：成功即完整结构，失败带分类。 */
function parseManifestText(text: string): ManifestReadResult {
  if (text.trim() === '') return { kind: 'corrupt', reason: 'empty', detail: 'manifest is empty' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      kind: 'corrupt',
      reason: 'not-json',
      detail: `JSON parse failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  try {
    return { kind: 'ok', manifest: validateManifestV2(parsed) };
  } catch (err) {
    if (err instanceof InvalidManifest) {
      return { kind: 'corrupt', reason: err.code, detail: err.message };
    }
    throw err;
  }
}

/**
 * 读取 manifest v2。
 *
 * - `null` / `undefined`：调用方已确认「远端没有这个对象」⇒ `missing`。
 * - 字节：严格按 UTF-8 解码（非法序列判 `encoding-invalid`，不用替换字符蒙混过关）。
 * - 字符串：直接按文本解析。
 */
export function readManifestV2(source: Uint8Array | string | null | undefined): ManifestReadResult {
  if (source === null || source === undefined) return { kind: 'missing' };
  if (typeof source === 'string') return parseManifestText(source);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(source);
  } catch (err) {
    return {
      kind: 'corrupt',
      reason: 'encoding-invalid',
      detail: `not valid UTF-8: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return parseManifestText(text);
}

/**
 * 校验任意输入并返回**重建过**的 `ManifestV2`。
 *
 * 重建（而不是直接返回入参）有两个目的：丢掉未知字段，保证 `writeManifestV2` 的输出只由
 * 契约字段构成；让返回值与校验逻辑对同一份数据做同一遍判定。
 */
export function validateManifestV2(input: unknown): ManifestV2 {
  if (!isPlainObject(input)) fail('not-object', `manifest top level must be an object, got ${typeof input}`);

  const schema = input['schema'];
  if (schema !== MANIFEST_V2_SCHEMA) {
    fail('schema-mismatch', `schema must be ${MANIFEST_V2_SCHEMA}, got ${JSON.stringify(schema)}`);
  }
  const version = input['schemaVersion'];
  if (version !== MANIFEST_V2_VERSION) {
    fail('version-unsupported', `schemaVersion must be ${MANIFEST_V2_VERSION}, got ${JSON.stringify(version)}`);
  }

  const groupId = requireNonEmptyString(input['groupId'], 'groupId');
  const providerId = requireNonEmptyString(input['providerId'], 'providerId');
  const deviceId = requireNonEmptyString(input['deviceId'], 'deviceId');
  const deviceNameRaw = input['deviceName'];
  let deviceName: string | undefined;
  if (deviceNameRaw !== undefined) {
    if (typeof deviceNameRaw !== 'string' || deviceNameRaw.trim() === '' || deviceNameRaw.length > 200) {
      fail('field-invalid', 'deviceName must be a non-empty string of at most 200 characters');
    }
    deviceName = deviceNameRaw;
  }
  const createdAt = requireIso(input['createdAt'], 'createdAt');

  const generation = requireInteger(input['generation'], 'generation', 1);
  const parentGeneration = input['parentGeneration'];
  if (parentGeneration === null) {
    if (generation !== 1) {
      fail(
        'generation-chain-broken',
        `generation=${generation} declares parentGeneration=null; only generation=1 may have no parent`,
      );
    }
  } else if (typeof parentGeneration === 'number' && Number.isInteger(parentGeneration) && parentGeneration >= 1) {
    if (parentGeneration !== generation - 1) {
      fail(
        'generation-chain-broken',
        `parentGeneration=${parentGeneration} is not contiguous with generation=${generation} (expected ${generation - 1})`,
      );
    }
  } else {
    fail('generation-invalid', `parentGeneration must be null or an integer >= 1, got ${JSON.stringify(parentGeneration)}`);
  }

  const objectsRaw = input['objects'];
  if (!isPlainObject(objectsRaw)) fail('field-invalid', 'objects must be an object');
  const objects: Record<ObjectPath, ObjectEntry> = {};
  for (const key of Object.keys(objectsRaw).sort()) {
    const path = assertObjectPath(key, 'objects key');
    objects[path] = validateObjectEntry(objectsRaw[key], path);
  }

  const tombstonesRaw = input['tombstones'];
  if (!isPlainObject(tombstonesRaw)) fail('field-invalid', 'tombstones must be an object');
  const tombstones: TombstoneMap = {};
  for (const key of Object.keys(tombstonesRaw).sort()) {
    const path = assertObjectPath(key, 'tombstones key');
    tombstones[path] = validateTombstone(tombstonesRaw[key], path);
  }
  for (const path of Object.keys(tombstones)) {
    if (hasOwn(objects, path)) {
      fail('field-invalid', `path appears in both objects and tombstones (an existing object must not leave a tombstone): ${path}`);
    }
  }

  const sectionsRaw = input['sections'];
  if (!isPlainObject(sectionsRaw)) fail('field-invalid', 'sections must be an object');
  const sections: ManifestV2['sections'] = {} as ManifestV2['sections'];
  for (const key of Object.keys(sectionsRaw).sort()) {
    if (!SECTION_ID_SET.has(key)) fail('unknown-section', `sections has an unregistered section id: ${key}`);
    const entry = sectionsRaw[key];
    if (!isPlainObject(entry)) fail('field-invalid', `sections.${key} must be an object`);
    const hash = requireHash(entry['hash'], `sections.${key}.hash`);
    const objectCount = requireInteger(entry['objectCount'], `sections.${key}.objectCount`, 0);
    const encrypted = entry['encrypted'];
    if (typeof encrypted !== 'boolean') {
      fail('field-invalid', `sections.${key}.encrypted must be a boolean`);
    }
    sections[key as SectionId] = { hash, objectCount, encrypted };
  }

  const capabilitiesRaw = input['capabilitiesUsed'];
  if (!Array.isArray(capabilitiesRaw)) fail('field-invalid', 'capabilitiesUsed must be an array');
  const seenCapabilities = new Set<string>();
  const capabilitiesUsed: ProviderCapability[] = [];
  for (const item of capabilitiesRaw) {
    if (typeof item !== 'string' || !PROVIDER_CAPABILITIES.has(item)) {
      fail('field-invalid', `capabilitiesUsed has an unknown capability: ${JSON.stringify(item)}`);
    }
    if (seenCapabilities.has(item)) fail('field-invalid', `capabilitiesUsed declares a capability twice: ${item}`);
    seenCapabilities.add(item);
    capabilitiesUsed.push(item as ProviderCapability);
  }

  // 墓碑水位（BUG-04）：缺失按 0 处理，存在则必须是非负整数。旧清单因此照常可读，
  // 但「写进去一个 -1 / 1.5 / 字符串」必须当场拒 —— 水位是判「复活」还是「淘汰」的判据，
  // 读歪一次就会把真复活静默吞掉。
  const watermarkRaw = input['minTombstoneGeneration'];
  const minTombstoneGeneration =
    watermarkRaw === undefined ? 0 : requireInteger(watermarkRaw, 'minTombstoneGeneration', 0);

  const base = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId,
    generation,
    parentGeneration,
    createdAt,
    deviceId,
    ...(deviceName === undefined ? {} : { deviceName }),
    providerId,
    objects,
    tombstones,
    sections,
    capabilitiesUsed,
  } satisfies ManifestV2;
  // 0 不写回对象：与序列化侧同一口径（省略 = 0）。写 0 会让「读→校验→再写」的往返
  // 凭空多出一个键，既有基线快照测试的 `deepEqual` 就是这样炸的（BUG-04 回归）。
  return minTombstoneGeneration === 0 ? base : Object.assign(base, { minTombstoneGeneration });
}

function validateObjectEntry(raw: unknown, path: ObjectPath): ObjectEntry {
  if (!isPlainObject(raw)) fail('field-invalid', `objects.${path} must be an object`);
  const declaredPath = raw['path'];
  if (declaredPath !== path) {
    fail('path-invalid', `objects.${path}.path does not match its key (${JSON.stringify(declaredPath)})`);
  }
  const hash = requireHash(raw['hash'], `objects.${path}.hash`);
  const size = requireInteger(raw['size'], `objects.${path}.size`, 0);
  const kind = raw['kind'];
  if (typeof kind !== 'string' || !OBJECT_KINDS.has(kind)) {
    fail('field-invalid', `objects.${path}.kind must be file or symlink`);
  }
  const entry: ObjectEntry = { path, hash, size, kind: kind as ObjectEntry['kind'] };
  const mode = raw['mode'];
  if (mode !== undefined) {
    if (typeof mode !== 'number' || !Number.isInteger(mode) || mode < 0 || mode > 0o7777) {
      fail('field-invalid', `objects.${path}.mode must be an integer in 0..0o7777`);
    }
    entry.mode = mode;
  }
  const mtimeMs = raw['mtimeMs'];
  if (mtimeMs !== undefined) {
    if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs)) {
      fail('field-invalid', `objects.${path}.mtimeMs must be a finite number`);
    }
    entry.mtimeMs = mtimeMs;
  }
  // BUG-06：显式分区归属必须**原样往返**。缺失 = 未知（旧清单），既不填默认值也不按路径猜，
  // 更不因此拒绝整份清单 —— 升级策略由用户决定，读侧回退 `pathBelongsToSection` 即可。
  const sectionId = raw['sectionId'];
  if (sectionId !== undefined) {
    if (typeof sectionId !== 'string' || !SECTION_ID_SET.has(sectionId)) {
      fail('field-invalid', `objects.${path}.sectionId must be a registered section id`);
    }
    entry.sectionId = sectionId as SectionId;
  }
  return entry;
}

function validateTombstone(raw: unknown, path: ObjectPath): ManifestTombstone {
  if (!isPlainObject(raw)) fail('field-invalid', `tombstones.${path} must be an object`);
  const at = requireIso(raw['at'], `tombstones.${path}.at`);
  const deviceId = requireNonEmptyString(raw['deviceId'], `tombstones.${path}.deviceId`);
  const generation = requireInteger(raw['generation'], `tombstones.${path}.generation`, 1);
  return { at, deviceId, generation };
}

function requireNonEmptyString(raw: unknown, where: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') fail('field-invalid', `${where} must be a non-empty string`);
  return raw;
}

function requireIso(raw: unknown, where: string): string {
  if (typeof raw !== 'string' || !ISO_PATTERN.test(raw)) {
    fail('field-invalid', `${where} must be an ISO-8601 timestamp, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

function requireHash(raw: unknown, where: string): ContentHash {
  if (typeof raw !== 'string' || !HASH_PATTERN.test(raw)) {
    fail('field-invalid', `${where} must be sha256:<64 hex>, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

function requireInteger(raw: unknown, where: string, min: number): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min) {
    fail('field-invalid', `${where} must be an integer >= ${min}, got ${JSON.stringify(raw)}`);
  }
  return raw;
}

/**
 * 确定性序列化：对象键递归排序、2 空格缩进、结尾一个换行。
 *
 * 为什么不直接 `JSON.stringify(manifest, null, 2)`：`objects`/`tombstones` 的插入顺序随遍历来源
 * 变化，同一份清单会得到不同字节，进而让「内容寻址」和「本地有无改动」的比对全部失真。
 * 数组不排序（顺序是语义，例如 `capabilitiesUsed` 的声明顺序）。
 */
export function serializeManifestV2(manifest: ManifestV2): string {
  // 水位**只在 > 0 时写**（BUG-04 序列化口径，队长裁定 (b)）。理由两条：
  // 1. 老清单字节兼容：旧对端生成的清单没有该键。恒写 `0` 会让同一语义的清单字节变掉，
  //    升级后第一轮同步就凭空多出一次「清单变化」；省略 0 让新旧字节一致。
  // 2. 省略即 0（`tombstoneWatermarkOf` 归一口径），语义不丢，只是不占字节。
  const normalized: Record<string, unknown> = { ...manifest };
  const floor = tombstoneWatermarkOf(manifest);
  if (floor === 0) delete normalized['minTombstoneGeneration'];
  else normalized['minTombstoneGeneration'] = floor;
  const text = `${JSON.stringify(sortKeysDeep(normalized), null, 2)}\n`;
  // 清单本身也是「一个对象」：超过单对象上限说明调用方塞进了不该进清单的东西，
  // 必须显式拒绝而不是把一份超限清单写进通道。按 UTF-8 字节计，不按字符数。
  assertSerializedSizeWithinLimit(text);
  return text;
}

/**
 * 序列化产物的大小上限判定。
 *
 * 单独导出是为了让测试能直接钉住「超限即拒」这条分支与 detail 的字节数格式，
 * 而不必在 CI 里真的造一份 64 MiB 的清单；`serializeManifestV2` 走的是同一个函数，
 * 不存在「测试测的是另一套逻辑」。
 */
export function assertSerializedSizeWithinLimit(
  text: string,
  limit: number = SYNC_V2_MAX_OBJECT_BYTES,
): void {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > limit) {
    throw new ManifestValidationError('object-too-large', `bytes=${bytes} limit=${limit}`);
  }
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sortKeysDeep(item));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeysDeep(value[key]);
    return out;
  }
  return value;
}

/**
 * 写 manifest v2：先按读侧同一套规则校验，再确定性序列化。
 * 校验失败抛 `ManifestValidationError`——不写半合法清单、不吞错误。
 */
export function writeManifestV2(manifest: ManifestV2): Uint8Array {
  let verified: ManifestV2;
  try {
    verified = validateManifestV2(manifest);
  } catch (err) {
    if (err instanceof InvalidManifest) throw new ManifestValidationError(err.code, err.message);
    throw err;
  }
  return new TextEncoder().encode(serializeManifestV2(verified));
}

// ─────────────────────────────────────────────────────────────
// 老清单（v1）只读迁移
// ─────────────────────────────────────────────────────────────

/**
 * v1 清单可核对的事实。
 *
 * v1 的 `SnapshotDirManifest` 只有 `{ id, createdAt, manifest: ManifestSummary, sectionHashes }`，
 * `ManifestSummary` 只有 `{ schemaVersion, dshVersion, platform, sectionIds, containsSecrets, ... }`：
 * **没有逐对象 hash、没有 generation、没有墓碑**。所以从 v1 清单出发能做的是「确认这是谁的清单、
 * 它声称带哪些分区」，v2 的对象清单必须由扫描阶段重新产出——本文件不伪造 `objects`/`sections.hash`。
 */
export interface LegacyManifestV1Facts {
  /** 事实来源：整个快照目录清单，还是裸的 summary。 */
  shape: 'snapshot-dir-manifest' | 'manifest-summary';
  schemaVersion: number;
  createdAt: string | null;
  deviceId: string | null;
  deviceName: string | null;
  dshVersion: string;
  platform: string;
  sectionIds: SectionId[];
  containsSecrets: boolean;
  /** 迁移必须重新扫描才能得到 v2 的 objects；这里固定写清，避免调用方以为能直接转换。 */
  requiresRescan: true;
}

export type LegacyManifestReadResult =
  | { kind: 'ok'; facts: LegacyManifestV1Facts }
  | { kind: 'missing' }
  | { kind: 'corrupt'; reason: ManifestCorruptReason; detail: string };

/**
 * 读 v1 清单（只读）。
 *
 * 接受两种形状：快照目录清单（带 `manifest` 子对象）与裸 summary。
 * 只挑出可核对字段；**不产出 `ManifestV2`**，也不存在写回 v1 的入口。
 */
export function readLegacyManifestV1(source: Uint8Array | string | null | undefined): LegacyManifestReadResult {
  if (source === null || source === undefined) return { kind: 'missing' };
  let text: string;
  if (typeof source === 'string') {
    text = source;
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(source);
    } catch (err) {
      return {
        kind: 'corrupt',
        reason: 'encoding-invalid',
        detail: `not valid UTF-8: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  if (text.trim() === '') return { kind: 'corrupt', reason: 'empty', detail: 'v1 manifest is empty' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      kind: 'corrupt',
      reason: 'not-json',
      detail: `JSON parse failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(parsed)) return { kind: 'corrupt', reason: 'not-object', detail: 'v1 manifest top level must be an object' };

  const nested = parsed['manifest'];
  const summary = isPlainObject(nested) ? nested : parsed;
  const shape: LegacyManifestV1Facts['shape'] = isPlainObject(nested) ? 'snapshot-dir-manifest' : 'manifest-summary';

  const schemaVersion = summary['schemaVersion'];
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    return {
      kind: 'corrupt',
      reason: 'version-unsupported',
      detail: `v1 schemaVersion must be an integer >= 1, got ${JSON.stringify(schemaVersion)}`,
    };
  }
  const sectionIdsRaw = summary['sectionIds'];
  if (!Array.isArray(sectionIdsRaw)) {
    return { kind: 'corrupt', reason: 'field-invalid', detail: 'v1 sectionIds must be an array' };
  }
  const sectionIds: SectionId[] = [];
  for (const item of sectionIdsRaw) {
    // issue #179：extras 分区已删除；旧 v1 快照里的 extras section id 显式忽略（不波及其它未知 section 的校验）
    if (item === 'extras') continue;
    if (typeof item !== 'string' || !SECTION_ID_SET.has(item)) {
      return {
        kind: 'corrupt',
        reason: 'unknown-section',
        detail: `v1 sectionIds has an unregistered section: ${JSON.stringify(item)}`,
      };
    }
    sectionIds.push(item as SectionId);
  }

  // 快照目录清单把 createdAt 放在外层（与 manifest 子对象同级），裸 summary 才在自身。
  const createdAtRaw = shape === 'snapshot-dir-manifest' ? (parsed['createdAt'] ?? summary['createdAt']) : summary['createdAt'];
  const deviceIdRaw = summary['deviceId'];
  const deviceNameRaw = summary['deviceName'];
  const dshVersionRaw = summary['dshVersion'];
  const platformRaw = summary['platform'];
  const containsSecretsRaw = summary['containsSecrets'];

  return {
    kind: 'ok',
    facts: {
      shape,
      schemaVersion,
      createdAt: typeof createdAtRaw === 'string' && ISO_PATTERN.test(createdAtRaw) ? createdAtRaw : null,
      deviceId: typeof deviceIdRaw === 'string' && deviceIdRaw.trim() !== '' ? deviceIdRaw : null,
      deviceName: typeof deviceNameRaw === 'string' && deviceNameRaw.trim() !== '' ? deviceNameRaw : null,
      dshVersion: typeof dshVersionRaw === 'string' ? dshVersionRaw : '',
      platform: typeof platformRaw === 'string' ? platformRaw : '',
      sectionIds,
      containsSecrets: containsSecretsRaw === true,
      requiresRescan: true,
    },
  };
}

// ─────────────────────────────────────────────────────────────
// 墓碑合并（R-13）
// ─────────────────────────────────────────────────────────────

/** 三方合并墓碑时发现的冲突。 */
export interface TombstoneConflict {
  path: ObjectPath;
  /** 唯一成因：远端仍认为已删，而本地把这条墓碑撤了（或反之）——即「复活」。 */
  reason: 'resurrected';
  base: ManifestTombstone;
  local?: ManifestTombstone;
  remote?: ManifestTombstone;
}

/**
 * 同一路径两条墓碑谁更"新"。
 *
 * 先看 `generation`（写入者自己的清单代次），再看 `at`，最后用 `deviceId` 做确定性 tie-break。
 * 语义上两者都表示「这个路径被删过」，所以并列不影响正确性，只需要结果稳定。
 */
function pickTombstone(a: ManifestTombstone, b: ManifestTombstone): ManifestTombstone {
  if (a.generation !== b.generation) return a.generation > b.generation ? a : b;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return a.deviceId <= b.deviceId ? a : b;
}

/**
 * 两方墓碑合并（并集）。增量合并的最小单位：任何一次同步只带来"新删除了什么"，
 * 直接与本地墓碑表求并集即可，不依赖「最新的那一份快照是否携带了全量墓碑」。
 */
export function mergeTombstones2Way(left: TombstoneMap, right: TombstoneMap): TombstoneMap {
  const merged: TombstoneMap = { ...left };
  for (const [path, tombstone] of Object.entries(right)) {
    const existing = merged[path];
    merged[path] = existing === undefined ? tombstone : pickTombstone(existing, tombstone);
  }
  return merged;
}

/**
 * 三方墓碑合并。
 *
 * 规则：
 * - 三方都没有 ⇒ 无条目。
 * - 某一方「删掉了 base 里有的墓碑」⇒ 该方在复活这个路径。若另一方仍保留墓碑，
 *   记 `resurrected` 冲突并把墓碑留在结果里（**不**悄悄复活、也**不**悄悄继续删）。
 * - **例外（BUG-04 水位）**：若「缺失」那一方的清单水位 `≥ base.generation`，
 *   说明它是按上限主动淘汰的（见 `enforceTombstoneLimit`），不是复活 ⇒ 不报冲突，
 *   直接采用另一方的墓碑。没有这条，容量淘汰会被永久误报成用户级冲突。
 * - 其余情况按两方并集 + `pickTombstone` 收敛。
 */
export function mergeTombstonesThreeWay(
  base: TombstoneMap,
  local: TombstoneMap,
  remote: TombstoneMap,
  options: { readonly localFloor?: number; readonly remoteFloor?: number } = {},
): { merged: TombstoneMap; conflicts: TombstoneConflict[] } {
  const localFloor = options.localFloor ?? 0;
  const remoteFloor = options.remoteFloor ?? 0;
  const paths = new Set<string>([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  const merged: TombstoneMap = {};
  const conflicts: TombstoneConflict[] = [];
  for (const path of [...paths].sort()) {
    const inBase = base[path];
    const inLocal = local[path];
    const inRemote = remote[path];
    if (inBase !== undefined && inLocal === undefined && inRemote !== undefined) {
      // 本地缺失：水位覆盖则是淘汰，不是复活。
      if (localFloor >= inBase.generation) {
        merged[path] = pickTombstone(inBase, inRemote);
        continue;
      }
      conflicts.push({ path, reason: 'resurrected', base: inBase, remote: inRemote });
      merged[path] = pickTombstone(inBase, inRemote);
      continue;
    }
    if (inBase !== undefined && inRemote === undefined && inLocal !== undefined) {
      // 远端缺失：同上，按远端水位判淘汰。
      if (remoteFloor >= inBase.generation) {
        merged[path] = pickTombstone(inBase, inLocal);
        continue;
      }
      conflicts.push({ path, reason: 'resurrected', base: inBase, local: inLocal });
      merged[path] = pickTombstone(inBase, inLocal);
      continue;
    }
    if (inBase !== undefined && inLocal === undefined && inRemote === undefined) {
      // 两侧都撤了墓碑：都认为该路径已复活，按复活处理（无冲突）。
      continue;
    }
    const one = inLocal ?? inRemote;
    const other = inRemote ?? inLocal;
    if (one !== undefined && other !== undefined) merged[path] = pickTombstone(one, other);
    else if (one !== undefined) merged[path] = one;
  }
  return { merged, conflicts };
}

/** 墓碑软上限（计划 R-13 的 5000 条；超出必须能分代淘汰，而不是无限增长）。 */
export const TOMBSTONE_SOFT_LIMIT = 5000;

/** 上限溢出结果。 */
export interface TombstoneLimitResult {
  kept: TombstoneMap;
  /** 被淘汰的路径，按淘汰顺序（最旧在前）。 */
  dropped: ObjectPath[];
  /** 是否发生过溢出。调用方据此决定要不要做一次全量校准/压缩。 */
  overflow: boolean;
  /**
   * 淘汰后的墓碑水位（BUG-04）：调用方必须把它写回清单的 `minTombstoneGeneration`。
   *
   * 为什么由这个函数算而不是调用方自己算：只有这里知道「到底丢了哪几条」，
   * 让调用方按 kept 反推等于把淘汰策略复制一遍，两份口径迟早漂。
   */
  minTombstoneGeneration: number;
}

/**
 * 上限溢出策略：按 `at`（跨设备唯一可比的时序线索）+ path 排序，淘汰最旧的，保留最新 `limit` 条。
 *
 * 为什么不用 `generation` 排序：`generation` 是**各设备自己的清单代次**，两台设备之间不可比
 * （设备 A 的第 3 代可能晚于设备 B 的第 300 代）。用 `generation` 淘汰会把"最近删的"提前丢掉。
 * `generation` 只在同一路径的冲突裁决里使用（见 `pickTombstone`）与水位累计里使用。
 *
 * 水位口径：`minTombstoneGeneration = max(previousFloor, 被淘汰墓碑的最大 generation)`。
 * 取「已淘汰的最大值」而不是「保留项的最小值 − 1」：后者会把本端**从未见过**的中间代数
 * 也一并赦免，那等于对真复活失明。
 */
export function enforceTombstoneLimit(
  tombstones: TombstoneMap,
  limit: number = TOMBSTONE_SOFT_LIMIT,
  previousFloor = 0,
): TombstoneLimitResult {
  if (!Number.isInteger(limit) || limit < 0) {
    throw new RangeError(`tombstone limit must be a non-negative integer, got ${String(limit)}`);
  }
  if (!Number.isInteger(previousFloor) || previousFloor < 0) {
    throw new RangeError(`tombstone floor must be a non-negative integer, got ${String(previousFloor)}`);
  }
  const paths = Object.keys(tombstones);
  if (paths.length <= limit) {
    return { kept: { ...tombstones }, dropped: [], overflow: false, minTombstoneGeneration: previousFloor };
  }
  const ordered = [...paths].sort((a, b) => {
    const ta = tombstones[a]?.at ?? '';
    const tb = tombstones[b]?.at ?? '';
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const dropCount = ordered.length - limit;
  const dropped = ordered.slice(0, dropCount);
  const kept: TombstoneMap = {};
  for (const path of ordered.slice(dropCount)) {
    const tombstone = tombstones[path];
    if (tombstone !== undefined) kept[path] = tombstone;
  }
  let floor = previousFloor;
  for (const path of dropped) {
    const generation = tombstones[path]?.generation;
    if (typeof generation === 'number' && generation > floor) floor = generation;
  }
  return { kept, dropped, overflow: true, minTombstoneGeneration: floor };
}
