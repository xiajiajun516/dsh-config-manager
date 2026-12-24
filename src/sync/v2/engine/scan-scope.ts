/**
 * 同步扫描的**作用域**（v2 载荷装配侧）：哪些分区可以进载荷、pluginData 只带哪些区域。
 *
 * 为什么需要这个模块（而不是在 `src/index.ts` 里写闭包）：
 *  - `src/index.ts` 有文件体量棘轮（`tests/file-size-ratchet.test.ts`），组合根只剩个位数行；
 *  - 「勾选面 → 扫描面」的推导必须**单点**：v1 引擎在 `SyncEngine` 构造期用
 *    `OPT_IN_SYNC_SECTIONS ∩ 勾选` 推导，v2 若另写一套就会漂成两份口径（勾了不带、没勾却带）。
 *
 * 三条硬语义（用户已裁定，逐条对应）：
 *  ① 可选分区（`syncOptIn !== 'off'`，含 pluginData）**只在 advanced 模式且被显式勾选**时参与。
 *     默认模式 = 只带 portable 推荐分区（与 v1 `selectionOptInSections` 同口径）。
 *  ② pluginData 的粒度是**区域**：白名单本体是 `SyncSelection.pluginDataInclude`；
 *     白名单为空 = 一个区域都不带（绝不退化成「全量导出插件数据」）。
 *  ③ **首启播种不在只读扫描里发生**（S-28）：`readScanScope` 只读，绝不写
 *     `sync-selection.json`。播种放在显式 selection 写（`POST /sync/selection`）与显式同步
 *     装配（`POST /sync/push`）的路径里；`/diff`、`/dashboard` 与只读扫描前后磁盘零变化。
 */
import type { SectionId } from '../../../schema/types.ts'
import { SECTION_IDS, SECTION_REGISTRY } from '../../../schema/section-registry.ts'
import {
  defaultSyncSelection,
  effectiveSections,
} from '../../sync-selection.ts'
import type { SyncSelection } from '../../sync-selection.ts'
import { channelOf, readSyncConfig } from '../../sync-config.ts'
import type { SyncTransportType } from '../../sync-config.ts'
import { currentScanTrigger } from './run-trigger.ts'

/** 与 `section-scan.ts` 的 `ScanScope` 同形（那边只声明接口，不 import 本模块，避免成环）。 */
export interface SyncScanScope {
  readonly sections: readonly SectionId[]
  readonly includeItems: Partial<Record<SectionId, string[]>>
  /** 被作用域挡下的分区与原因（给报告用：**看得见**才叫「剥掉」，看不见就是静默少收）。 */
  readonly excluded: readonly { readonly section: SectionId; readonly reason: ScanExcludeReason }[]
}

/** 分区被挡下的原因码（报告侧直接渲染原因，不猜）。 */
export type ScanExcludeReason =
  /** 可选分区没被显式勾选（默认模式 / advanced 但没勾它） */
  | 'not-selected'
  /** 自动同步档：该分区只允许手动 push/pull（pluginData / sessions / workspaces） */
  | 'auto-tier-excluded'
  /** 结构性拒绝（凭据类等 syncOptIn='off' 的非 portable 分区） */
  | 'structurally-excluded'

export interface ScanScopeOptions {
  /** 档案级同步目录（`sync-selection.json` 在这里） */
  readonly syncDir: string
  /** 全机级根（`backup-schedule.json` 在这里：定时备份配置是全机一份） */
  readonly syncRootDir: string
  /** 活取某个通道的同步选择（组合根传 `(ch) => selectionCache[ch]`；绝不在此另读一份配置） */
  readonly selection: (channel: SyncTransportType) => SyncSelection | undefined
  /** 本次同步的触发档：`'auto'` 时可选分区必须同时在 `AUTO_SYNC_OPT_IN_SECTIONS` 里。 */
  readonly trigger?: 'manual' | 'auto'
  /** 兼容旧调用方的占位选项：只读扫描不再读取或落盘播种。 */
  readonly readBackup?: (dir: string) => Promise<{
    includeItems?: { pluginData?: readonly string[]; pluginAssets?: readonly string[] }
  }>
}

/**
 * 生效的扫描作用域（每次调用都活取：用户在设置页改完，下一轮就生效，不需要重启）。
 *
 * 读不到通道配置时按 `git` 兜底（v1 的既有约定：未配置通道 = 无通道，取缺省选择集）。
 */
export async function readScanScope(options: ScanScopeOptions): Promise<SyncScanScope> {
  const cfg = await readSyncConfig(options.syncDir).catch(() => null)
  const channel: SyncTransportType = cfg === null ? 'git' : channelOf(cfg)
  let sel = options.selection(channel) ?? defaultSyncSelection()
  const selected = effectiveSections(sel)
  // 档位来源：显式传入优先（测试/预览），否则读当前任务的环境档位（`runPending` 按队列任务设的）。
  const onlyAuto = (options.trigger ?? currentScanTrigger()) === 'auto'
  const excluded: { section: SectionId; reason: ScanExcludeReason }[] = []
  const participates = (id: SectionId): boolean => {
    const meta = SECTION_REGISTRY[id]
    if (meta.portability === 'portable') return true
    if (meta.syncOptIn === 'off') return false
    const chosen = selected !== undefined && selected.includes(id)
    if (!chosen) {
      excluded.push({ section: id, reason: 'not-selected' })
      return false
    }
    // ② 自动同步档：只放行注册表里 'auto' 的可选分区（当前仅 mcp）。
    // pluginData / sessions / workspaces 是 'manual' —— 自动同步绝不带，且原因要看得见。
    if (onlyAuto && meta.syncOptIn !== 'auto') {
      excluded.push({ section: id, reason: 'auto-tier-excluded' })
      return false
    }
    return true
  }
  const sections = SECTION_IDS.filter(participates)
  const pluginAssetsInScope = sections.includes('pluginAssets')

  return {
    sections,
    // ② 白名单为空 = 不带任何区域（绝不退化成全量）
    includeItems: {
      pluginData: [...(sel.pluginDataInclude ?? [])],
      customData: [...(sel.customDataInclude ?? [])],
      ...(pluginAssetsInScope || sel.pluginAssetsInclude !== undefined
        ? { pluginAssets: [...(sel.pluginAssetsInclude ?? [])] }
        : {}),
    },
    excluded,
  }
}

/** 组合根用的构造器（与 `makeSectionScanLocal` 同为 `assemble.ts` 的转出项）。 */
export function makeScanScope(options: ScanScopeOptions): () => Promise<SyncScanScope> {
  return async () => await readScanScope(options)
}
