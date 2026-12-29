/**
 * 路由表装配点（W1）：把按域拆分的组文件拼成一张路由表。
 *
 * 顺序对匹配无影响：DSH webServer 的契约是「命名路由必须互不相同，注册顺序不影响请求」
 * （见 @deepseek-ai/dsh-host-webserver 的 WebServer 文档）。src/index.ts 保留的 7 条被源码级
 * 守卫按文件窗口钉住，其余 93 条在这里组装（总数 100：含 path-browse、coverage-audit、sync/git/repositories、sync/v2 run/versions/ledger/namespace
 * 与 sync/v2 snapshot-objects）。
 */
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import { importRoutes } from './import.ts'
import { snapshotRoutes } from './snapshots.ts'
import { profileRoutes } from './profiles.ts'
import { backupRoutes } from './backup.ts'
import { consultRoutes } from './consult.ts'
import { foreignRoutes } from './foreign.ts'
import { syncRoutes } from './sync.ts'
import { syncV2Routes } from './sync-v2.ts'
import { prefsRoutes } from './prefs.ts'
import { marketRoutes } from './market.ts'
import { meRoutes } from './me.ts'
import { historyRoutes } from './history.ts'
import { recoveryRoutes } from './recovery.ts'
import { sessionExportRoutes } from './session-export.ts'
import { pathBrowseRoutes } from './path-browse.ts'
import { customDataRoutes } from './custom-data.ts'
import { scheduleAttachmentRefWarmup } from '../adapters/attachments.ts'

export function buildRoutes(env: RoutesEnv): WebRoute[] {
  // 挂载时在后台预热「附件引用面」索引（见 adapters/attachments.ts 的 scheduleAttachmentRefWarmup）：
  // 它是预览里唯一要整份解压会话日志的一段（本机约 7–9 s），落在用户第一次打开「历史对话」时
  // 就是一次明显的卡顿。这里只排期、不等待，失败静默；`DCM_DISABLE_PREVIEW_WARMUP=1` 可关。
  scheduleAttachmentRefWarmup(env.host)
  return [
    ...importRoutes(env),
    ...snapshotRoutes(env),
    ...profileRoutes(env),
    ...backupRoutes(env),
    ...consultRoutes(env),
    ...foreignRoutes(env),
    ...syncRoutes(env),
    ...syncV2Routes(env),
    ...prefsRoutes(env),
    ...marketRoutes(env),
    ...meRoutes(env),
    ...historyRoutes(env),
    ...recoveryRoutes(env),
    ...sessionExportRoutes(env),
    ...pathBrowseRoutes(env),
    ...customDataRoutes(env),
  ]
}
