/**
 * S3（含 OSS/COS/MinIO/Kodo 兼容方言）通道的远端对象观测。
 *
 * 复用 `S3Provider`：`listDetailed` 已处理分页 + 三态（`NoSuchBucket`/404 = `missing`、
 * 坏 `ListBucketResult` = `corrupt`），GET 用 signed 请求读清单。观测只做装配。
 *
 * 能力位**随方言变化**，这是本文件与 webdav/git 的关键差别：
 * - AWS/COS/MinIO/Kodo 用 `If-Match` ⇒ `conditional-write` 真有；
 * - OSS 只有 `x-oss-forbid-overwrite`（仅 ifNoneMatch 语义）⇒ 没有对象级 CAS，
 *   观测必须如实不报该位，否则 R-06 的「假成功」窗口会从这里重新长出来。
 */
import type { ObjectPath, ProviderCapability, SealedBlob } from '../contracts.ts';
import { S3Provider } from './s3-provider.ts';
import type { S3ProviderOptions } from './s3-provider.ts';
import { SYNC_V2_MANIFEST_KEY, observerCapabilitiesOf, observeRemote } from './observe.ts';
import type { CapabilityAwareObserver } from './observe.ts';

export interface S3ObserverOptions extends S3ProviderOptions {
  readonly manifestKey?: ObjectPath;
  readonly objectsPrefix?: string;
  readonly openSealed?: (blob: SealedBlob) => Promise<Uint8Array>;
  readonly timeoutMs?: number;
}

export function createS3Observer(options: S3ObserverOptions): CapabilityAwareObserver {
  const provider = new S3Provider(options);
  // 派生：etag 方言拿到 conditional-write，forbid-overwrite 方言拿不到。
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

/**
 * 观测能力位的静态版本。
 *
 * @param conditionalWrite 该方言是否真的有对象级条件写（etag 方言 true、forbid-overwrite false）
 */
export function s3ObserverCapabilities(conditionalWrite: boolean): ProviderCapability[] {
  return conditionalWrite
    ? ['list', 'read', 'conditional-write', 'object-version']
    : ['list', 'read', 'object-version'];
}
