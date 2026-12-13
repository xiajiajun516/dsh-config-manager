/**
 * 前后端插件版本一致性校验（Phase 1.3，对应 known-limits.md §22）。
 *
 * 升级只换了一半（或未重启 DSH）时，浏览器侧已加载新客户端，但宿主进程仍跑旧版本，
 * 导致新开关/字段被宿主静默忽略。纯函数只比对非空版本号，不做任何猜测。
 */

export interface HostClientVersionMismatch {
  readonly hostVersion: string;
  readonly clientVersion: string;
}

/** 归一化版本串：去前后空白与可选前导 `v`。 */
function normalizeVersion(raw: string | undefined | null): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^v(?=\d)/i, '');
}

/**
 * 检查宿主版本与客户端构建期版本是否不一致。
 *
 * - 任一侧为空（开发态未注入 / 宿主未返回）⇒ 返回 `null`（不误报）；
 * - 两侧一致 ⇒ 返回 `null`；
 * - 两侧均非空且不等 ⇒ 返回具体版本对，供顶栏横幅提示用户重启 DSH。
 */
export function checkHostClientVersionMismatch(
  hostVersion: string | undefined | null,
  clientVersion: string | undefined | null,
): HostClientVersionMismatch | null {
  const host = normalizeVersion(hostVersion);
  const client = normalizeVersion(clientVersion);
  if (host === '' || client === '') return null;
  if (host === client) return null;
  return { hostVersion: host, clientVersion: client };
}
