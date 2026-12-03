/**
 * WebDAV 通道的远端对象观测。
 *
 * 复用 `WebDavProvider`：PROPFIND 已经是三态（404/410 = `missing`、坏 multistatus = `corrupt`），
 * GET 读清单。观测只做装配。
 *
 * 能力位如实交代：`WebDavProvider` 用 `If-Match` 做对象级 CAS，所以 `conditional-write`
 * 在这里是**真的有**（与 git 相反）。
 */
import type { ObjectPath, ProviderCapability, SealedBlob } from '../contracts.ts';
import { WebDavProvider } from './webdav-provider.ts';
import type { WebDavProviderOptions } from './webdav-provider.ts';
import { SYNC_V2_MANIFEST_KEY, observerCapabilitiesOf, observeRemote } from './observe.ts';
import type { CapabilityAwareObserver } from './observe.ts';

export interface WebDavObserverOptions extends WebDavProviderOptions {
  readonly manifestKey?: ObjectPath;
  readonly objectsPrefix?: string;
  readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
  readonly timeoutMs?: number;
}

export function createWebDavObserver(options: WebDavObserverOptions): CapabilityAwareObserver {
  const provider = new WebDavProvider(options);
  const capabilities = observerCapabilitiesOf(provider);
  let connected = false;
  return {
    capabilities: () => [...capabilities],
    async observe() {
      if (!connected) {
        // 只预取凭据，不发请求：真正的可达性由三态观测自己证明。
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

/** 观测能力位的静态版本；与实例派生结果同源（测试交叉验证两者一致）。 */
export function webDavObserverCapabilities(): ProviderCapability[] {
  return ['list', 'read', 'conditional-write', 'object-version'];
}
