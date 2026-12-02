/**
 * provider 工厂（WS-C）。
 *
 * 职责只有两条：
 * 1. 按 `ProviderKind` 构造对应实现；
 * 2. 保证「能力声明 = 实现真相」—— 构造出来的 `capabilities` 由各 provider 自己的构造代码决定，
 *    工厂**不注入、不追加、不乐观补齐**任何能力（追加能力就是替实现吹牛，R-06 的假成功窗口就是这么来的）。
 *
 * 另外提供 `capabilityDiff()`：把「调用方期望的能力」和「provider 实际声明的能力」对差，
 * 供协调层在同步开始前就如实告知用户「这条通道做不到哪些事」，而不是等写到一半才降级。
 */
import type { ProviderCapability, ProviderKind, SyncProvider } from '../contracts.ts';
import { SyncTransportError } from '../../transport.ts';
import { GitProvider } from './git-provider.ts';
import type { GitProviderOptions } from './git-provider.ts';
import { WebDavProvider } from './webdav-provider.ts';
import type { WebDavProviderOptions } from './webdav-provider.ts';
import { S3Provider } from './s3-provider.ts';
import type { S3ProviderOptions } from './s3-provider.ts';
import { GistProvider } from './gist-provider.ts';
import type { GistProviderOptions } from './gist-provider.ts';
import { GitHubRestProvider } from './github-rest-provider.ts';
import type { GitHubRestProviderOptions } from './github-rest-provider.ts';
import { RestProvider } from './rest-provider.ts';
import type { RestProviderOptions } from './rest-provider.ts';

/** 全部受支持的通道种类（顺序即 UI 展示顺序）。 */
export const PROVIDER_KINDS: readonly ProviderKind[] = [
  'git',
  'webdav',
  's3',
  'gist',
  'github-rest',
  'rest',
];

/** 工厂入参：按 kind 判别联合，编译期强制带对配置。 */
export type ProviderSpec =
  | ({ readonly kind: 'git' } & GitProviderOptions)
  | ({ readonly kind: 'webdav' } & WebDavProviderOptions)
  | ({ readonly kind: 's3' } & S3ProviderOptions)
  | ({ readonly kind: 'gist' } & GistProviderOptions)
  | ({ readonly kind: 'github-rest' } & GitHubRestProviderOptions)
  | ({ readonly kind: 'rest' } & RestProviderOptions);

/** 能力差集结果。 */
export interface CapabilityDiff {
  /** 调用方期望、provider 确实声明了 */
  satisfied: ProviderCapability[];
  /** 调用方期望、provider 没声明（必须走降级或明确拒绝） */
  missing: ProviderCapability[];
}

/**
 * 按 spec 构造 provider。
 *
 * 未知 kind 抛 `kind:'config'`（永远不要「猜一个默认通道」——那会让同步写进用户没配置的地方）。
 */
export function createProvider(spec: ProviderSpec): SyncProvider {
  switch (spec.kind) {
    case 'git':
      return new GitProvider(spec);
    case 'webdav':
      return new WebDavProvider(spec);
    case 's3':
      return new S3Provider(spec);
    case 'gist':
      return new GistProvider(spec);
    case 'github-rest':
      return new GitHubRestProvider(spec);
    case 'rest':
      return new RestProvider(spec);
    default: {
      const kind: never = spec;
      throw new SyncTransportError(`unknown sync channel kind: ${String((kind as { kind?: unknown }).kind)}`, {
        kind: 'config',
        retryable: false,
        code: 'provider-kind-unknown',
      });
    }
  }
}

/** 判断某个字符串是不是受支持的通道种类（配置文件来源用）。 */
export function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && (PROVIDER_KINDS as readonly string[]).includes(value);
}

/**
 * 期望能力 vs 实际能力。
 *
 * 协调层拿它决定「能不能用条件写 / 能不能端到端复核」，并把 `missing` 如实写进提示，
 * 禁止在这里做「差不多能用」的替换。
 */
export function capabilityDiff(
  provider: Pick<SyncProvider, 'capabilities'>,
  expected: readonly ProviderCapability[],
): CapabilityDiff {
  const satisfied: ProviderCapability[] = [];
  const missing: ProviderCapability[] = [];
  for (const capability of expected) {
    if (provider.capabilities.has(capability)) satisfied.push(capability);
    else missing.push(capability);
  }
  return { satisfied, missing };
}

/** 构造并核对期望能力：缺任何一项都抛错（用于「该场景必须有条件写」这类硬要求）。 */
export function createProviderRequiring(
  spec: ProviderSpec,
  required: readonly ProviderCapability[],
): SyncProvider {
  const provider = createProvider(spec);
  const diff = capabilityDiff(provider, required);
  if (diff.missing.length > 0) {
    throw new SyncTransportError(
      `channel ${provider.kind} lacks required capabilities: ${diff.missing.join(', ')}`,
      { kind: 'config', retryable: false, code: 'provider-unsupported' },
    );
  }
  return provider;
}
