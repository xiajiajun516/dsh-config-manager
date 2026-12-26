/**
 * JSON 分区载荷写回本机执行器（从 `executor.ts` 拆出，供同步执行器与历史恢复共用）。
 *
 * 职责：
 * 1. 写前条件复核（`expectedHash` 必须匹配本机当前规范化 JSON 摘要）；
 * 2. 解析、校验并生成导入计划；
 * 3. `installPlugins === false` 时按与 v1 `gatePluginInstalls` 同一判据跳过 npm 安装/升级项；
 * 4. 执行 `applyItem` → `finalizeApply` → `finalizeImport`（含 #180 工作区归档/置顶恢复与失败回滚）。
 */
import type { ConfigAdapter, HostContext, ImportContext, PlanItem } from '../../../../core/types.ts';
import { PLUGIN_NPM_ITEM_PREFIX } from '../../../../adapters/plugins.ts';
import { jsonPathOf, SECTION_IDS } from '../../../../schema/section-registry.ts';
import type { Manifest, SectionId } from '../../../../schema/types.ts';
import { createLogger } from '../../../../utils/logger.ts';
import type { ContentHash } from '../../contracts.ts';
import { hashBytes } from '../../core/handlers/conflict.ts';
import { localChangedDuringSyncError } from '../local-errors.ts';
import { SyncTransportError } from '../../../transport.ts';
import { canonicalJsonBytes } from '../section-scan.ts';
import { engineMsg } from '../../../messages.ts';

export interface ApplyJsonSectionOptions {
  /** false 时跳过 `plugin:<pkg>` 的 Install / Update 计划项（与 v1 `gatePluginInstalls` 同口径）。 */
  readonly installPlugins?: boolean;
}

/**
 * 这一项是不是「信息项」（只说明状态，不写目标）。
 *
 * 口径与 v1 单点判据 `core/backup.ts` 的 `planItemWritesTarget()` 对齐：
 * `Skip` / `Warning` / `MissingDependency` 一律**不调用** `adapter.applyItem`
 * （`Error` 项由下面的 `errorItems` 闸门整批拒掉，不进本函数）。
 *
 * 为什么必须对齐（这是本文件曾经漏掉的一条）：adapters 里有好几处 `Warning` 计划项
 * **不带 target** —— plugins 的 `patch-chain:partial`、mcp 的 `mcp-connector:*`、
 * prompts 的「需手工配置」、self 的「self 导入被拦」……它们一旦进了 `applyItem`，
 * 就会落到各适配器的「缺 target.ref」分支 → `applyItem` 返回 `ok:false` →
 * 本文件抛 `local-apply-failed` → **整个分区失败并回滚**（一台装了不可读 bundle 的机器上，
 * plugins / mcp / prompts / self 四个分区会一起挂）。
 *
 * 与 v1 的 `planItemWritesTarget` 的唯一差别：这里的 `Conflict` 一律按「会写」处理
 * —— 本文件在调用 `applyItem` 前把 `importCtx.resolutions[item.id]` 设成 `useImported`，
 * 而 v1 是把裁决结果放在 `item.conflict.resolution` 上（两者不是同一处状态，不能直接复用）。
 */
function isInformationalPlanItem(item: PlanItem): boolean {
  return item.kind === 'Skip' || item.kind === 'Warning' || item.kind === 'MissingDependency';
}

function shouldGatePluginInstall(section: SectionId, item: PlanItem, installPlugins: boolean | undefined): boolean {
  if (section !== 'plugins' || installPlugins !== false) return false;
  return item.id.startsWith(PLUGIN_NPM_ITEM_PREFIX) && (item.kind === 'Install' || item.kind === 'Update');
}

function buildJsonImportContext(host: HostContext, section: SectionId, data: unknown): ImportContext {
  const sectionsRecord = Object.fromEntries(
    SECTION_IDS.map((id) => [id, id === section]),
  ) as Record<SectionId, boolean>;
  const platform: Manifest['source']['platform'] =
    host.platform === 'win32' || host.platform === 'darwin' || host.platform === 'linux'
      ? host.platform
      : 'linux';
  const manifest: Manifest = {
    schemaVersion: 1,
    exporter: { name: 'dsh-config-manager', version: '2.0.0' },
    source: { dshVersion: host.dshVersion ?? '0.0.0', platform, arch: process.arch },
    exportedAt: new Date().toISOString(),
    sourceHome: host.homeDir,
    sections: sectionsRecord,
    security: { containsSecrets: false, encrypted: false, encryption: null },
  };
  return {
    manifest,
    targetPlatform: host.platform,
    target: host,
    sections: new Map<SectionId, unknown>([[section, data]]),
    pathMappings: [],
    resolutions: {},
    secretInputs: {},
    log: createLogger({ level: 'error' }),
    msg: (key: string) => key,
  };
}

/** 将一份 JSON 分区载荷条件写回本机，并按适配器生命周期运行 `finalizeApply` 与 `finalizeImport`。 */
export async function applyJsonSectionPayload(
  adapter: ConfigAdapter<unknown>,
  host: HostContext,
  section: SectionId,
  body: Uint8Array,
  expectedHash: ContentHash | null,
  options?: ApplyJsonSectionOptions,
): Promise<void> {
  // 写前条件复核：重新导出本机该分区，验证 hash 与 expectedHash 一致
  const currentExported = await adapter.export(host, { includeSecrets: false });
  const currentHash = currentExported.data === undefined ? null : hashBytes(canonicalJsonBytes(currentExported.data));
  if (expectedHash !== currentHash) {
    throw localChangedDuringSyncError(
      jsonPathOf(section) ?? section,
      `local section ${section} changed before write (missing or modified since scan)`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch (error) {
    throw new SyncTransportError(`invalid JSON payload for ${section}: ${error instanceof Error ? error.message : String(error)}`, {
      kind: 'protocol',
      retryable: false,
      code: 'invalid-json-payload',
    });
  }

  const validation = await adapter.validate(parsed);
  if (!validation.valid) {
    const details = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ');
    throw new SyncTransportError(`validation failed for ${section}: ${details}`, {
      kind: 'protocol',
      retryable: false,
      code: 'json-validation-failed',
    });
  }

  const importCtx = buildJsonImportContext(host, section, parsed);
  const items: PlanItem[] = await adapter.analyzeImport(parsed, importCtx);
  const errorItems = items.filter((planItem) => planItem.kind === 'Error');
  if (errorItems.length > 0) {
    const details = errorItems.map((entry) => `${entry.id}: ${entry.description}`).join('; ');
    throw new SyncTransportError(`plan errors for ${section}: ${details}`, {
      kind: 'protocol',
      retryable: false,
      code: 'json-plan-error',
    });
  }

  const appliedIds = new Set<string>();
  const rollbackApplied = async (): Promise<void> => {
    if (appliedIds.size === 0 || currentExported.data === undefined) return;
    try {
      const rollbackCtx = buildJsonImportContext(host, section, currentExported.data);
      const rollbackItems = await adapter.analyzeImport(currentExported.data, rollbackCtx);
      for (const rbItem of rollbackItems) {
        if (!appliedIds.has(rbItem.id)) continue;
        // 回滚批次同样只写「会写目标」的项：Warning / Skip / MissingDependency / Error 都不写。
        // （回滚批次读的是**写前导出的那份**，同一 id 在这一批里的 kind 可能与正向批次不同 ——
        //  正向是 Update、回滚变成 Warning/Error 是真会发生的形态。）
        if (isInformationalPlanItem(rbItem) || rbItem.kind === 'Error') continue;
        if (rbItem.kind === 'Conflict') rollbackCtx.resolutions[rbItem.id] = 'useImported';
        await adapter.applyItem(rbItem, rollbackCtx).catch((rbErr) => {
          host.log.warn(`sync-v2 json rollback applyItem failed (${section}/${rbItem.id}): ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        });
      }
      if (adapter.finalizeApply !== undefined) {
        await adapter.finalizeApply(rollbackCtx).catch((rbErr) => {
          host.log.warn(`sync-v2 json rollback finalizeApply failed (${section}): ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        });
      }
    } catch (rbErr) {
      host.log.warn(`sync-v2 json rollback failed (${section}): ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
    }
  };

  try {
    for (const planItem of items) {
      if (isInformationalPlanItem(planItem)) {
        // 信息项不写目标，但**必须仍然可见**：被跳过的 Warning 不是「无事发生」。
        // 导入日志是 `createLogger({ level: 'error' })`（warn 会被吞），所以走宿主日志交出去。
        if (planItem.kind === 'Warning') {
          host.log.warn(engineMsg('sync.jsonWarningSkipped', {
            section,
            id: planItem.id,
            description: planItem.description ?? '',
          }));
        }
        continue;
      }
      if (shouldGatePluginInstall(section, planItem, options?.installPlugins)) continue;
      if (planItem.kind === 'Conflict') {
        importCtx.resolutions[planItem.id] = 'useImported';
      }
      const result = await adapter.applyItem(planItem, importCtx);
      if (!result.ok) {
        throw new SyncTransportError(`applyItem failed for ${section}/${planItem.id}: ${result.message ?? 'unknown'}`, {
          kind: 'protocol',
          retryable: false,
          code: 'local-apply-failed',
        });
      }
      appliedIds.add(planItem.id);
      if (result.warning === true) {
        importCtx.log.warn(`sync-v2 json apply warning (${section}/${planItem.id}): ${result.message ?? 'warning'}`);
      }
    }
    if (adapter.finalizeApply !== undefined) {
      const finalized = await adapter.finalizeApply(importCtx);
      const failed = finalized.find((entry) => !entry.ok);
      if (failed !== undefined) {
        throw new SyncTransportError(`finalizeApply failed for ${section}: ${failed.message ?? 'unknown'}`, {
          kind: 'protocol',
          retryable: false,
          code: 'local-finalize-failed',
        });
      }
    }
    if (adapter.finalizeImport !== undefined) {
      const finalizedImport = await adapter.finalizeImport(importCtx);
      for (const entry of finalizedImport) {
        if (entry.warning === true) {
          importCtx.log.warn(`sync-v2 json finalizeImport warning (${section}): ${entry.message ?? 'warning'}`);
        }
      }
      const failed = finalizedImport.find((entry) => !entry.ok && entry.warning !== true);
      if (failed !== undefined) {
        throw new SyncTransportError(`finalizeImport failed for ${section}: ${failed.message ?? 'unknown'}`, {
          kind: 'protocol',
          retryable: false,
          code: 'local-finalize-failed',
        });
      }
    }
  } catch (error) {
    await rollbackApplied();
    throw error;
  }
}
