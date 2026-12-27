/**
 * 宿主保留路由（rescue-mode）处理函数（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import { enterRescueMode, exitRescueMode, rescueAppliedInThisProcess, rescueModeStatus } from '../core/boot-rescue.ts'
import type { HostContext } from '../core/types.ts'
import { readJsonBody, writeJson } from '../routes/kit.ts'

export async function handleRescueModeRoute(
  req: IncomingMessage,
  res: ServerResponse,
  host: HostContext,
  pluginName: string,
): Promise<void> {
  const homeDir = host.homeDir
  const profile = host.profile ?? 'web'
  try {
    if (req.method === 'GET') {
      const status = await rescueModeStatus({ homeDir, profile })
      const applied = status.state !== null
        && rescueAppliedInThisProcess(status.state.enteredAt, Date.now() - Math.round(process.uptime() * 1000))
      writeJson(res, 200, {
        active: status.active,
        stale: status.stale,
        enteredAt: status.state?.enteredAt ?? null,
        applied,
      })
      return
    }
    if (req.method !== 'POST') { writeJson(res, 405, { error: 'method not allowed' }); return }
    const body = await readJsonBody(req)
    const action = typeof body?.['action'] === 'string' ? body['action'] : 'status'
    if (action === 'off') {
      const r = await exitRescueMode({ homeDir })
      if (!r.ok) { writeJson(res, 409, { ok: false, code: r.code, message: r.message }); return }
      writeJson(res, 200, { ok: true, active: false, restored: r.restored, needsRestart: true })
      return
    }
    if (action === 'on') {
      if (body?.['confirm'] !== true) {
        writeJson(res, 400, { ok: false, code: 'confirm-required', message: 'rescue mode rewrites cordis.patch.yml; pass confirm:true' })
        return
      }
      const r = await enterRescueMode({
        homeDir,
        profile,
        rescueMount: {
          packageName: pluginName,
          row: { id: 'config-manager', name: pluginName },
        },
        disableUserBundles: true,
      })
      if (!r.ok) { writeJson(res, 409, { ok: false, code: r.code, message: r.message }); return }
      writeJson(res, 200, { ok: true, active: true, enteredAt: r.state.enteredAt, needsRestart: true })
      return
    }
    writeJson(res, 400, { error: 'unknown action (expected on|off)' })
  } catch (error) {
    writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
}
