/**
 * WS-E 测试夹具 —— **仅供测试**，任何实现文件都不得 import 本文件。
 *
 * 为什么单独放一个文件：`ManifestV2.sections` 是 `Record<SectionId, …>`（19 个键全必填），
 * 每个用例手写会淹没真正的断言。安全门与编排层只读「对象数 / 分区数 / 是否标记加密」
 * 三个维度，所以夹具只暴露这三个旋钮，其余字段给稳定常量。
 *
 * 这里的数据不是"模拟状态"：它们代表 Provider 真实返回值的形状，测试断言的是
 * 编排层对这些形状的**判定**，而不是在生产路径上伪造结果。
 */
import type {
  ManifestV2,
  ObjectEntry,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
  IntegrityVerdict,
  ContentHash,
} from '../contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';

/** 与 `src/schema/types.ts` 的 `SectionId` 逐一对应（顺序按该文件给出）。 */
const SECTION_IDS: readonly SectionId[] = [
  'settings',
  'ui',
  'providers',
  'plugins',
  'mcp',
  'prompts',
  'skills',
  'agentPresets',
  'agentInstructions',
  'workspaces',
  'pluginFiles',
  'credentialsStatus',
  'secrets',
  'sessions',
  'self',
  'pluginData',
  'pluginAssets',
  'attachments',
  'customData',
];

/** 稳定可读的假摘要（形状与 `ContentHash` 一致：`sha256:` + 64 hex）。 */
export function hashOf(seed: number): ContentHash {
  return `sha256:${seed.toString(16).padStart(64, '0')}`;
}

export interface ManifestKnobs {
  /** 对象数，缺省 10。 */
  objects?: number;
  /** 分区数（取 `SECTION_IDS` 前 N 个），缺省 8。 */
  sections?: number;
  /** 分区是否全部标记为加密，缺省 false。 */
  encrypted?: boolean;
}

export function makeManifest(knobs: ManifestKnobs = {}): ManifestV2 {
  const objectCount = knobs.objects ?? 10;
  const sectionCount = knobs.sections ?? 8;
  const encrypted = knobs.encrypted ?? false;

  const objects: Record<string, ObjectEntry> = {};
  for (let index = 0; index < objectCount; index += 1) {
    const path = `sections/o${index}.json`;
    objects[path] = { path, hash: hashOf(index + 1), size: 32, kind: 'file' };
  }

  const sections: Record<string, { hash: ContentHash; objectCount: number; encrypted: boolean }> = {};
  for (const sectionId of SECTION_IDS.slice(0, sectionCount)) {
    sections[sectionId] = { hash: hashOf(900), objectCount: 1, encrypted };
  }

  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 3,
    parentGeneration: 2,
    createdAt: '2026-12-02T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'provider-a',
    objects,
    tombstones: {},
    // 19 个键全必填，夹具只造前 N 个；断言只依赖计数，所以这里显式标注来源。
    sections: sections as unknown as ManifestV2['sections'],
    capabilitiesUsed: [],
  };
}

/** 一个满足 `SyncProvider` 契约的替身：只有能力位与方法存在性，没有网络。 */
export function makeProvider(id: string, capabilities: readonly ProviderCapability[]): SyncProvider {
  const capabilitySet: ReadonlySet<ProviderCapability> = new Set(capabilities);
  return {
    id,
    kind: 'rest',
    capabilities: capabilitySet,
    async connect(): Promise<void> {
      return;
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities: capabilitySet };
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [];
    },
    async read(_ref: RemoteObjectRef): Promise<Uint8Array> {
      return new Uint8Array();
    },
    async write(key: string, _body: Uint8Array): Promise<RemoteObjectRef> {
      return { key };
    },
    async remove(_key: string): Promise<void> {
      return;
    },
    async getVersion(_key: string): Promise<string | undefined> {
      return undefined;
    },
    async checkIntegrity(_ref: RemoteObjectRef, _expected: ContentHash): Promise<IntegrityVerdict> {
      return 'ok';
    },
  };
}
