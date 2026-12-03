/**
 * git 通道的远端对象观测。
 *
 * 复用 WS-C 的 `GitProvider`（工作副本 + 裸仓远端）：它的 `listDetailed` 已经是三态
 * （对象根不存在 = `missing`、读不出 = `corrupt`），`read` 直接读工作副本文件 —— 因此
 * 观测这里只做装配，不重复任何 git 命令。
 *
 * 能力位如实交代：git 的条件语义在**分支 ref** 级（一次 push 自带 CAS），不是对象级，
 * 所以 `conditional-write` 恒不出现。
 */
import type { ObjectPath, ProviderCapability, SealedBlob } from '../contracts.ts';
import { GitProvider } from './git-provider.ts';
import type { GitProviderOptions } from './git-provider.ts';
import { SYNC_V2_MANIFEST_KEY, observerCapabilitiesOf, observeRemote } from './observe.ts';
import type { CapabilityAwareObserver } from './observe.ts';

export interface GitObserverOptions extends GitProviderOptions {
  /** 观测根下的清单键，缺省 `SYNC_V2_MANIFEST_KEY` */
  readonly manifestKey?: ObjectPath;
  /** 对象前缀（相对对象根），缺省空串 */
  readonly objectsPrefix?: string;
  /** 密文清单解密（Keyring 注入） */
  readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
  /** 单次远端调用上限，缺省 `DEFAULT_SYNC_TIMEOUT_MS` */
  readonly timeoutMs?: number;
}

/**
 * 造一个 git 观测器。
 *
 * `connect()` 在第一次 `observe()` 时惰性执行（校验工作树/分支），失败照原样抛出：
 * 那是**配置错误**，不是「远端没有清单」，不该被折叠成 `missing`。
 */
export function createGitObserver(options: GitObserverOptions): CapabilityAwareObserver {
  const provider = new GitProvider(options);
  const capabilities = observerCapabilitiesOf(provider);
  let connected = false;
  return {
    capabilities: () => [...capabilities],
    async observe() {
      if (!connected) {
        await provider.connect();
        connected = true;
      }
      return observeRemote({
        source: provider,
        capabilities,
        manifestKey: options.manifestKey ?? SYNC_V2_MANIFEST_KEY,
        objectsPrefix: options.objectsPrefix ?? '',
        ...(options.openSealed === undefined ? {} : { openSealed: options.openSealed }),
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      });
    },
  };
}

/** 观测能力位的静态版本（不需要实例时用，例如渲染层列出「这个通道能做什么」）。 */
export function gitObserverCapabilities(): ProviderCapability[] {
  return ['list', 'read', 'object-version'];
}
