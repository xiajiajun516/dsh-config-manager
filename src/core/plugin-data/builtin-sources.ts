import type {
  PluginDataArea,
  PluginDataBackup,
  PluginDataEntryRef,
  PluginDataRole,
  PluginDataSection,
  PluginDataSource,
} from './types.ts';

export const BUILTIN_PLUGIN_DATA_SOURCES: readonly PluginDataSource[] = [
  {
    // DSH 宿主自己的 storages/：三个单文件是配置类状态；会话工程缓存是可再生产物（只报告不收录）。
    // 目录与文件同形（一个叫 session_projcache 的目录 + 一个 session_projcache.json 单文件）。
    id: 'dsh-storages',
    packages: [],
    evidence: 'measured',
    areas: [
      { root: 'dshHome', relPath: 'storages/schedule.json', role: 'config', labelKey: 'pluginAreaLabel.storagesSchedule' },
      { root: 'dshHome', relPath: 'storages/dsh_prompt.json', role: 'config', labelKey: 'pluginAreaLabel.storagesPrompt' },
      { root: 'dshHome', relPath: 'storages/deep-ptc-project-cards.json', role: 'config', labelKey: 'pluginAreaLabel.storagesProjectCards' },
      { root: 'dshHome', relPath: 'storages/session_projcache.json', role: 'cache', labelKey: 'pluginAreaLabel.storagesProjCache' },
      { root: 'dshHome', relPath: 'storages/session_projcache', role: 'cache', labelKey: 'pluginAreaLabel.storagesProjCache' },
    ],
  },
  {
    // ds-bot 团队数据在 $DSH_HOME/bot；按 DS-Bot src/host/storage-manifest.js 的
    // STORAGE_MANIFEST（2026-12-18 核对）拆成独立可勾选区域：只声明持久、非敏感、不可重建的条目。
    // 清单里标 rebuildable 的（logs、chat-index.sqlite*、usage.sqlite*、chat-tails、chat-map、
    // memory/reviewed.json、telemetry.json、ocr.json、plugin-catalog-cache.json、
    // plugin-kill-list.json、ui-plugin-consent.json 等）、不随数据迁移的（state.lock、secrets.lock、
    // update.json、inflight.json、transfer-wal、workspace）与凭据/敏感项（secrets.json、phone.json、
    // xai-plan.json、connectors、.env、api-*、mcp.json、browser-profiles/*/cookies.json）不声明，
    // 因此不会进包；原子写 *.tmp 同理。只有 DS_BOT_HOME 会把数据根整体搬走（同
    // docs/proposals/ds-bot-data-dirs.md §2.2）。
    id: 'ds-bot',
    packages: ['ds-bot'],
    evidence: 'documented',
    areas: [
      { root: 'dshHome', relPath: 'bot/state.json', role: 'config', labelKey: 'pluginAreaLabel.botState', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/script-schedules.json', role: 'config', labelKey: 'pluginAreaLabel.botScriptSchedules', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/segment-notes', role: 'config', labelKey: 'pluginAreaLabel.botSegmentNotes', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/coordination.sqlite', role: 'config', labelKey: 'pluginAreaLabel.botCoordinationDb', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/ledger', role: 'config', labelKey: 'pluginAreaLabel.botLedger', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/memory', role: 'config', labelKey: 'pluginAreaLabel.botMemory', envOverrides: ['DS_BOT_HOME'], excludeRel: ['reviewed.json'] },
      { root: 'dshHome', relPath: 'bot/plugin-data', role: 'config', labelKey: 'pluginAreaLabel.botPluginData', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/browser-profiles', role: 'config', labelKey: 'pluginAreaLabel.botBrowserProfiles', envOverrides: ['DS_BOT_HOME'], excludeRel: ['*/cookies.json'] },
      { root: 'dshHome', relPath: 'bot/browser-downloads', role: 'config', labelKey: 'pluginAreaLabel.botBrowserDownloads', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/learning', role: 'config', labelKey: 'pluginAreaLabel.botLearning', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/im', role: 'config', labelKey: 'pluginAreaLabel.botIm', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/btw', role: 'config', labelKey: 'pluginAreaLabel.botBtw', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/side', role: 'config', labelKey: 'pluginAreaLabel.botSide', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/avatars', role: 'config', labelKey: 'pluginAreaLabel.botAvatars', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/backgrounds', role: 'config', labelKey: 'pluginAreaLabel.botBackgrounds', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/handoff-results', role: 'config', labelKey: 'pluginAreaLabel.botHandoffResults', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/reports', role: 'config', labelKey: 'pluginAreaLabel.botReports', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/task-reports', role: 'config', labelKey: 'pluginAreaLabel.botTaskReports', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/group-lines', role: 'config', labelKey: 'pluginAreaLabel.botGroupLines', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/group-logs', role: 'config', labelKey: 'pluginAreaLabel.botGroupLogs', envOverrides: ['DS_BOT_HOME'] },
      { root: 'dshHome', relPath: 'bot/chat-index.sqlite', role: 'cache', labelKey: 'pluginAreaLabel.botChatIndex' },
    ],
  },
];

/** 角色 → 分区（cache 不属于任何分区） */
export function sectionOfRole(role: PluginDataRole): PluginDataSection | null {
  if (role === 'config') return 'pluginData';
  if (role === 'assets') return 'pluginAssets';
  return null;
}


/** 区域是否随包带走：显式 `backup` 优先，否则 cache 一律 skip、其余 take */
export function areaBackup(area: PluginDataArea): PluginDataBackup {
  if (area.backup !== undefined) return area.backup;
  return area.role === 'cache' ? 'skip' : 'take';
}

/**
 * 区域最终落到哪个分区（null = 不进包）。
 *
 * 这是 `role` 与 `backup` 的唯一合流点：
 *  - `effectiveBackup = explicitBackup ?? (role === 'cache' ? 'skip' : 'take')`；
 *  - `skip` 一律不进包；`cache` 显式写 `backup: 'take'` 时按资源进 `pluginAssets`。
 */
export function areaSection(area: PluginDataArea): PluginDataSection | null {
  if (areaBackup(area) === 'skip') return null;
  if (area.role === 'cache') return 'pluginAssets';
  return sectionOfRole(area.role);
}

/** 该分区要收集的区域清单（保序：来源顺序 → 区域内顺序；父子所有权扣除为 v1 固定语义，不可关闭） */
export function areasForSection(
  sources: readonly PluginDataSource[],
  section: PluginDataSection,
): readonly PluginDataEntryRef[] {
  const deductions = parentDeductions(sources);
  const out: PluginDataEntryRef[] = [];
  for (const source of sources) {
    for (const area of source.areas) {
      const target = section === 'customData'
        // 用户规则：config/assets 都进 customData；cache 与 backup:skip 仍不采集
        ? (area.role === 'cache' || areaBackup(area) === 'skip' ? null : 'customData')
        : areaSection(area);
      if (target !== section) continue;
      out.push({ source, area: withDeductions(area, deductions.get(area) ?? []) });
    }
  }
  return out;
}


export function parentDeductions(
  sources: readonly PluginDataSource[],
): Map<PluginDataArea, readonly string[]> {
  const out = new Map<PluginDataArea, readonly string[]>();
  for (const source of sources) {
    const isDeclared = source.id.startsWith('declared:');
    const isDeclaredDescendantOf = (childIdx: number, ancestorIdx: number): boolean => {
      let curIdx: number | undefined = source.areas[childIdx]?.parentIndex;
      const visited = new Set<number>([childIdx]);
      while (curIdx !== undefined) {
        if (curIdx === ancestorIdx) return true;
        if (visited.has(curIdx)) return false;
        visited.add(curIdx);
        curIdx = source.areas[curIdx]?.parentIndex;
      }
      return false;
    };
    for (let pIdx = 0; pIdx < source.areas.length; pIdx += 1) {
      const parent = source.areas[pIdx]!;
      const deducted: string[] = [];
      for (let cIdx = 0; cIdx < source.areas.length; cIdx += 1) {
        if (cIdx === pIdx) continue;
        const child = source.areas[cIdx]!;
        if (child.root !== parent.root) continue;
        if (!child.relPath.startsWith(parent.relPath + '/')) continue;
        if (isDeclared && !isDeclaredDescendantOf(cIdx, pIdx)) continue;
        deducted.push(child.relPath.slice(parent.relPath.length + 1));
      }
      if (deducted.length > 0) out.set(parent, deducted);
    }
  }
  return out;
}

/** 把扣除项挂到区域上（`excludeRel` 一律不动：它只放作者写的，台账比对要读它） */
function withDeductions(
  area: PluginDataArea,
  deducted: readonly string[],
): PluginDataArea {
  if (deducted.length === 0) return area;
  return { ...area, deductedRel: deducted };
}

/**
 * `(root, rel)` 到底归哪个区域 —— 父子扣除与「同一文件不得重复进包」的判定核心。
 *
 * 口径（`V3-D-01` 推荐方案）：**最长前缀**优先；区域自身的 `excludeRel` 命中即不算候选
 * （作者明确说过「这块不属于我」）；同长度时按声明顺序**后到者优先**。
 *
 * 同长度的两个前缀同时命中同一个 rel，只可能是**同一个路径串被声明了不止一次**：
 *  - 同一来源里重复写两遍 ⇒ 后到者优先（确定性的，不走「谁先谁赢」这种无法复现的顺序）；
 *  - 两个来源都要同一路径 ⇒ **抛错**。这不是能靠排序消解的重复，而是「这份数据到底归谁」没有
 *    答案：静默挑一个会让同一个物理目录在两台机器上落进不同分区。契约 `INV-V3-1` 要求
 *    「同一 ref 在同一分区内恰好一个 owner」，所以让它以测试失败暴露，绝不在收集期猜。
 */
