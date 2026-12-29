import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * issue #120：**不依赖 shell、不依赖可执行文件**的 git 认证兜底。
 *
 * 真机现场（Android，App 内嵌 `dsh web`）：git 二进制编译期把 GIT_SHELL_PATH 钉成
 * Termux 的 `/data/data/com.termux/files/usr/bin/sh`，该路径在 App 沙箱里不存在，而 git 执行
 * credential helper 的方式是把 helper 值拼成 `sh -c 'git <helper> ...'` —— **没有**「值里不含空格
 * 就不经 shell」这种写法（本机 git trace 实测：`run_command: 'git credential-store get'` 之后紧接
 * `start_command: '<git>/usr/bin/sh.exe' -c 'git credential-store get'`；裸 `credential.helper=store`
 * 也一样）。于是 helper 恒定失败：
 * `fatal: cannot exec 'git credential-store --file=... credential get': No such file or directory`
 * → 无 tty 时退化成 `fatal: could not read Password for 'https://oauth2@github.com': terminal prompts disabled`。
 *
 * 换成 `core.askpass` 躲不开：askpass 是一个**要被 exec 的脚本**，而 Android 10 起 targetSdk ≥ 29
 * 的应用不允许执行自己数据目录里的文件（SELinux untrusted_app_29+ 对 app_data_file 无 execute 权限）。
 *
 * 唯一不需要 exec 的通道是 git 自己从环境变量读配置（git ≥ 2.31 的 GIT_CONFIG_COUNT 协议）：
 * 把 `http.<scope>.extraheader = Authorization: Basic <base64(user:token)>` 挂进 git 子进程的 env，
 * 凭据既不进 argv、也不落临时文件、更不需要 sh —— token 只出现在 git 子进程的环境里
 * （Android 上 /proc/<pid>/environ 也只有同 uid 可读，比临时凭据文件更窄）。
 *
 * 用法：helper 路线先跑；失败且命中 isCredentialExecFailure() 时换这份 env 重试一次。
 */

/**
 * credential helper 无法被执行时的 git 原文特征：
 * - `cannot exec ...: No such file or directory`：shell 或 helper 二进制不存在；
 * - `could not read Password ...` / `terminal prompts disabled`：helper 没跑成，退化成读终端口令。
 */
const CREDENTIAL_EXEC_FAILURE_RE = /cannot exec|could not read Password|terminal prompts disabled/i;

/** 这条 git 失败是不是「credential helper 根本没能执行」（→ 值得改用 HTTP 认证头重试）。 */
export function isCredentialExecFailure(text: string): boolean {
  return CREDENTIAL_EXEC_FAILURE_RE.test(text);
}

/** 目录是否为空（读不到 = 非空：拿不准时绝不删东西，见 runGit 的 clone 重试）。 */
export async function isEmptyDir(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length === 0;
  } catch {
    return false;
  }
}

/** 清空目录内容但保留目录本身（只用于「命令开跑前确认为空」的 clone 重试路径）。 */
export async function clearDirContents(dir: string): Promise<void> {
  const entries = await readdir(dir).catch(() => [] as string[]);
  for (const entry of entries) {
    await rm(join(dir, entry), { recursive: true, force: true });
  }
}

/**
 * 非交互 git 子进程环境变量（禁用终端提示、askpass 与 Windows GCM 弹窗）。
 * 所有由插件 spawn 的 git 子进程都应合并此对象，避免回退到系统 Git Credential Manager。
 */
export const NON_INTERACTIVE_GIT_ENV: Readonly<Record<string, string>> = Object.freeze({
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GCM_INTERACTIVE: 'never',
});

/**
 * 按托管方主机解析 HTTP Basic Auth 缺省用户名（issue #261）：
 * - Bitbucket Cloud Access Token 固定要求 `x-token-auth`；
 * - CNB（cnb.cool）Access Token 固定要求 `cnb`；
 * - GitHub / GitCode / Gitee / GitLab 等使用缺省 `oauth2`（可由调用方覆盖）。
 */
export function credentialUsernameForRepoUrl(repoUrl: string, fallback = 'oauth2'): string {
  let host: string;
  try {
    host = new URL(repoUrl).hostname.toLowerCase();
  } catch {
    return fallback;
  }
  if (host === 'bitbucket.org' || host.endsWith('.bitbucket.org')) return 'x-token-auth';
  if (host === 'cnb.cool' || host.endsWith('.cnb.cool')) return 'cnb';
  return fallback;
}

/**
 * 向 `GIT_CONFIG_COUNT` 配置列表追加键值对（不覆盖已有 `GIT_CONFIG_KEY_*` / `GIT_CONFIG_VALUE_*`）。
 * 若原 env 没有合法的 `GIT_CONFIG_COUNT`，从 0 开始计数。
 */
export function appendGitConfigEnv(
  baseEnv: Record<string, string>,
  pairs: ReadonlyArray<readonly [string, string]>,
): Record<string, string> {
  if (pairs.length === 0) return baseEnv;
  const rawCount = baseEnv['GIT_CONFIG_COUNT'];
  const parsed = rawCount === undefined ? 0 : Number.parseInt(rawCount, 10);
  const start = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  const out: Record<string, string> = { ...baseEnv };
  pairs.forEach(([key, value], offset) => {
    const index = start + offset;
    out[`GIT_CONFIG_KEY_${String(index)}`] = key;
    out[`GIT_CONFIG_VALUE_${String(index)}`] = value;
  });
  out['GIT_CONFIG_COUNT'] = String(start + pairs.length);
  return out;
}

/**
 * 构造 `http.<origin>.extraheader = Authorization: Basic ...` 的配置键值对（不含 `credential.helper=`）。
 * 返回空数组 = 注入不了（repoUrl 不是合法 URL，或令牌为空）。
 */
export function credentialHeaderPairs(repoUrl: string, username: string, token: string): Array<[string, string]> {
  if (token === '') return [];
  let origin: string;
  try {
    const u = new URL(repoUrl);
    // 只取 scheme://host[:port]/ 作作用域：路径无关（同主机全部仓库都用这份令牌）
    origin = `${u.protocol}//${u.host}/`;
  } catch {
    return [];
  }
  const scopes = [origin];
  if (origin.startsWith('http://')) scopes.push(`https://${origin.slice('http://'.length)}`);
  // issue #224：部分远端（Gitee）对 scheme 大小写敏感，小写 basic 会被 401 拒绝；使用规范大小写。
  const authorization = `Authorization: Basic ${Buffer.from(`${username}:${token}`, 'utf8').toString('base64')}`;
  return scopes.map((scope) => [`http.${scope}.extraheader`, authorization]);
}

/**
 * 构造「用 HTTP 认证头代替 credential helper」的子进程环境变量。
 *
 * - 顺带把 `credential.helper` 置空：否则全局 `.gitconfig` 里配的 helper 仍会被调用并再次 cannot exec。
 * - 明文 http 常被远端重定向到 https，而 git 是按**每条请求的 URL** 匹配配置的 → 两个前缀都挂一份。
 * - 返回空对象 = 注入不了（repoUrl 不是合法 URL，或令牌为空），调用方保持原有失败路径。
 */
export function credentialHeaderEnv(repoUrl: string, username: string, token: string): Record<string, string> {
  const headerPairs = credentialHeaderPairs(repoUrl, username, token);
  if (headerPairs.length === 0) return {};
  return appendGitConfigEnv({}, [['credential.helper', ''], ...headerPairs]);
}
