/**
 * 从 v1 快照事实生成 v2 `ManifestV2`（**有边界的**生成器）。
 *
 * 边界来自两处硬事实，不是保守选择：
 * 1. v1 只有分区级 hash，没有逐对象 hash ⇒ 对象条目只能从**文件类分区**的真实文件算出来；
 *    JSON 分区（settings/ui/providers/mcp/prompts/plugins/workspaces）在 v2 里没有「对象」形态，
 *    一律进 `rescanRequired`，绝不折算成一个假的 objectCount。
 * 2. v1 快照写入磁盘前做过凭据脱敏（`fileSectionRedactions`）⇒ 该分区字节描述的是脱敏后的内容。
 *    用它的 hash 建 v2 基线，等于把脱敏值钉成「本机真实内容」，下一次同步会把脱敏结果推回去。
 *    这类分区同样进 `rescanRequired`。
 *
 * 因此清单可能只覆盖一部分分区。这是**如实覆盖**：`manifest.sections` 只列真正产出了对象的
 * 分区，缺口全部出现在 `rescanRequired` 里，读侧不会看到「看起来完整、实际缺一半」的清单。
 *
 * 生成结果一律过 `validateManifestV2`（model/ 层的唯一校验器），不在这里另写一套规则。
 */
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { ManifestV2, ObjectEntry, ProviderCapability } from '../contracts.ts';
import { assertObjectPath, validateManifestV2 } from '../model/manifest.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { HomeBaseResolution } from './home-base.ts';

/** v2 清单生成用到的通道能力：读一份对象清单至少要能 list + read。 */
const MIGRATION_CAPABILITIES: readonly ProviderCapability[] = ['list', 'read'];

/**
 * 把 v1 的裸 sha256 hex（`hashSection` 的产物）或已带前缀的字符串统一成 `sha256:<64 hex>`。
 * 形状不合规 → null（调用方据此跳过该分区，不编造 hash）。
 */
export function asContentHash(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw === '') return null;
  const value = raw.startsWith('sha256:') ? raw.slice('sha256:'.length) : raw;
  return /^[0-9a-f]{64}$/.test(value) ? `sha256:${value}` : null;
}

/**
 * 拼一个 v2 对象路径（相对 DSH_HOME 的 POSIX 路径）。
 *
 * `base` 由调用方按分区给（如 skills → `skills`、agentPresets → `.agent-presets`）；
 * 拼完立刻过 `assertObjectPath`，穿越/绝对路径在这一步就失败，不会带进清单。
 */
export function joinObjectPath(base: string, relativePath: string): string {
  const normBase = base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  const normRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const joined = normBase === '' ? normRel : `${normBase}/${normRel}`;
  assertObjectPath(joined, 'migrate.objectPath');
  return joined;
}

export interface MigratedManifestInput {
  readonly groupId: string;
  readonly deviceId: string;
  readonly providerId: string;
  readonly createdAt: string;
  readonly objects: readonly ObjectEntry[];
  readonly sections: Readonly<Record<string, { hash: string; objectCount: number; encrypted: boolean }>>;
}

/**
 * 组一份**新的** generation=1 清单（v2 首个 generation 只能从 1 起，`parentGeneration=null`）。
 *
 * 不提供 generation 参数是刻意的：迁移出来的清单若允许指定 generation，就能凭参数跳过连续性
 * 约束（R-11：generation 必须与祖先内容一一对应），而迁移没有任何 v2 祖先可继承。
 */
export function buildMigratedManifest(input: MigratedManifestInput): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {};
  for (const entry of input.objects) objects[entry.path] = entry;
  const candidate: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: input.groupId,
    providerId: input.providerId,
    deviceId: input.deviceId,
    createdAt: input.createdAt,
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: input.sections as ManifestV2['sections'],
    capabilitiesUsed: [...MIGRATION_CAPABILITIES],
  };
  return validateManifestV2(candidate);
}

export interface ManifestSourceOptions {
  readonly groupId: string;
  readonly deviceId: string;
  readonly providerId: string;
  readonly createdAt: string;
  /**
   * 分区 → home 相对基准目录。三态语义见 `home-base.ts`：
   * `string`（含 `''` = home 根）可用；`undefined` = 该分区在 v1 里不是文件类分区；
   * `null` = 是文件类分区但基准未知。
   */
  readonly homeBaseOf: (section: SectionId) => HomeBaseResolution;
}
