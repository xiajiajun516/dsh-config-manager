/**
 * 宿主插件配置接口与保留路由路径常量（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import type { ConfiguredSecretPatterns } from '../security/secret-scanner.ts'

/** Plugin config (composition entry); the loader applies it as-is. */
export interface Config {
  /** Master switch; defaults to true. */
  enabled?: boolean
  /** Data root override; defaults to $DSH_HOME/dsh-config-manager. */
  dataDir?: string
  /** 管理的 profile 名（插件依赖读写/安装目标）；缺省取启动参数 --profile，再缺省 'web'。 */
  profile?: string
  /** GitHub OAuth App client_id（device flow）；缺省使用内置 DEFAULT_GITHUB_CLIENT_ID。 */
  githubClientId?: string
  /** GitHub OAuth App client_secret（confidential app 必需；仅存在于宿主进程）。 */
  githubClientSecret?: string
  /** pluginFiles 分区：额外白名单文件（相对 ~/.dsh 根）。 */
  pluginFiles?: string[]
  /** pluginFiles 分区：约定的插件配置目录（相对 ~/.dsh 根）。 */
  pluginFilesDir?: string
  /** F2 个人隐私规则（部署者注入）。 */
  personalPatterns?: ConfiguredSecretPatterns
}

/**
 * 本文件保留的 7 条路由的路径（其余 92 条声明在 `src/routes/*.ts`）。
 */
export const API = {
  status: '/api/dsh-config-manager/status',
  export: '/api/dsh-config-manager/export',
  exportPreview: '/api/dsh-config-manager/export-preview',
  analyze: '/api/dsh-config-manager/analyze',
  plan: '/api/dsh-config-manager/plan',
  crash: '/api/dsh-config-manager/crash',
  rescue: '/api/dsh-config-manager/rescue',
} as const
