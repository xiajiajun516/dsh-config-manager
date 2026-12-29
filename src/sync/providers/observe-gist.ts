/**
 * gist 通道的远端对象观测 —— 明确不支持，并说明为什么。
 *
 * GitHub Gist API 只有**文件级**读写（一个 gist 是一袋扁平文件），没有对象级清单、
 * 没有版本、没有条件写。把文件列表冒充成「对象清单」会让上层误以为拿到了 R-03 意义上的
 * 真实远端视图，从而在 gist 上重演 ADV-15：所以这里恒返回
 * `{ status: 'corrupt', reason: 'unsupported' }`，并且**一个请求都不发**。
 *
 * 能力位同样如实：不报 `list`（没有对象级清单），也不报 `conditional-write`（PATCH 无条件语义）。
 * gist 通道要继续用，得由接线层降级成「单写者 + 事后复核」（`write-guard` 的 degraded 分支）。
 */
import type { ProviderCapability, SealedBlob } from '../contracts.ts';
import { GistProvider } from './gist-provider.ts';
import type { GistProviderOptions } from './gist-provider.ts';
import type { CapabilityAwareObserver } from './observe.ts';

export interface GistObserverOptions extends GistProviderOptions {
  /** 保留字段：与其它通道同形，gist 恒不使用（密文清单同样拿不到对象级清单）。 */
  readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
  readonly timeoutMs?: number;
}

export function createGistObserver(options: GistObserverOptions): CapabilityAwareObserver {
  // 仍然构造 provider：让「gistId 不合法 / 令牌缺失」这类**配置错误**在装配期就暴露，
  // 而不是等用户点了同步才报。
  const provider = new GistProvider(options);
  return {
    capabilities: () => gistObserverCapabilities(provider.capabilities.has('conditional-write')),
    async observe() {
      return { status: 'corrupt', reason: 'unsupported' };
    },
  };
}

/**
 * 观测能力位的静态版本。
 *
 * @param conditionalWrite 底层 provider 是否声明了条件写（gist 恒为 false；参数保留是为了
 *                         一旦 gist 侧将来真的拿到 CAS，这里不必改形状）
 */
export function gistObserverCapabilities(conditionalWrite: boolean): ProviderCapability[] {
  // 只保留 `read`：能按名字取一个对象，但**列不出**可信清单。
  return conditionalWrite ? ['read', 'conditional-write'] : ['read'];
}
