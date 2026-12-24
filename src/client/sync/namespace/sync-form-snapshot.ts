/**
 * 同步面板状态 → 表单快照（`SyncFormSnapshot`）。
 *
 * 独立成文件是为了让装配层（`use-sync-panel-controller.ts`）保持在行数棘轮内：这个映射是纯数据装配，
 * 新增表单字段（如 `gitBranch`）只需要改这一处。`use-sync-panel-controller.ts` 仍 re-export 原名字，
 * 既有导入方无需改动。
 */
import type { SyncFormSnapshot } from '../../../ui/sync-settings-view.ts'

/** 表单快照所需的控制器状态子集（结构类型；不反向 import 控制器，避免循环依赖）。 */
export interface SyncFormStateLike {
  channel: SyncFormSnapshot['channel']
  repoUrl: string
  gitSubdir: string
  gitBranch: string
  token: string
  webdavUrl: string
  webdavUsername: string
  webdavPassword: string
  s3Provider: string
  s3Endpoint: string
  s3Region: string
  s3Bucket: string
  s3Prefix: string
  s3AccessKeyId: string
  s3PathStyle: boolean
  s3Secret: string
  gistId: string
  gistApiBaseUrl: string
  gistFilePrefix: string
  gistToken: string
}

export function formOfSyncUiState(s: SyncFormStateLike): SyncFormSnapshot {
  return {
    channel: s.channel,
    repoUrl: s.repoUrl,
    gitSubdir: s.gitSubdir,
    gitBranch: s.gitBranch,
    token: s.token,
    webdavUrl: s.webdavUrl,
    webdavUsername: s.webdavUsername,
    webdavPassword: s.webdavPassword,
    s3Provider: s.s3Provider,
    s3Endpoint: s.s3Endpoint,
    s3Region: s.s3Region,
    s3Bucket: s.s3Bucket,
    s3Prefix: s.s3Prefix,
    s3AccessKeyId: s.s3AccessKeyId,
    s3PathStyle: s.s3PathStyle,
    s3Secret: s.s3Secret,
    gistId: s.gistId,
    gistApiBaseUrl: s.gistApiBaseUrl,
    gistFilePrefix: s.gistFilePrefix,
    gistToken: s.gistToken,
  }
}
