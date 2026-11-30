/**
 * 一键同步差异确认视图（方案 A §5 差异确认数据流）。
 *
 * 消费 POST /sync/sync 返回的 items[]，渲染分步向导（2026-11-30 起与导入向导同一样式：
 * 顶部步骤条 + 每步一屏，替代此前「一屏到底 + 底部咨询卡」）：
 * - 第 1 屏「逐项确认」：**按分区聚合、可折叠**（与导入决策页 `ConflictList` 同一套分组口径，
 *   见 src/ui/sync-confirm-groups.ts）；组头 = 分区名 + 计数 + 未决数 + 本组两枚批量按钮；
 *   组内每项 = 类型 + severity + description + 「采用远端」复选框，Conflict 项内联解决。
 * - 第 2 屏「确认」：失败是否整体回滚的开关（缺省开=既有行为）+「确认导入」（apply-items）。
 * - 第 3/4 步「执行 / 完成」由 phase 接管步骤条（见 src/ui/sync-confirm-stepper.ts，纯函数 + 单测）。
 *
 * 这条流程**每一次**从远端合并都走（不再「首次走向导、之后走裁决弹窗」）：`SyncPanel` 的智能
 * 分派只保留「已是最新」短路，需要落地时一律回到这里 —— 用户 2026-11-30 要求只有一套流程。
 *
 * 全部渲染模型来自 ./sync-view.ts 纯函数（node 单测覆盖），组件只做装配 + 交互状态。
 */
import type { ReactNode } from 'react'
import { useMemo, useState } from 'react'

import { redact } from '../../security/redaction.ts'
import { Badge, Banner, Button, Checkbox, Stepper } from '../common/ui.tsx'
import { Modal } from '../common/Modal.tsx'
import { Collapse } from '../common/Motion.tsx'
import { ExpandChevron } from '../common/Icon.tsx'
import { toast } from '../common/toast-store.ts'
import type { SyncApi, SyncConfirmItem } from './sync-api.ts'
import {
  buildAdoptions, confirmListSummary, hasBulkDecidable, isBulkDecidable, keepLocalAll, kindLabel, reviewItems, severityLabel,
  summarizeConfirmItems, useRemoteAll, type BulkDecision, type SyncConflictResolution,
} from './sync-view.ts'
import type { ApplyItemsResponse, SyncRollbackResponse } from './sync-api.ts'
import { applySkippedNotice, applySkippedText } from './apply-skipped.ts'
import type { TranslateNS } from '../client-types.ts'
import type { SyncConfirmDecisions } from '../run-store.ts'
import { compatibilityBadgeKind, compatibilityLevel, type CompatibilityLevel } from '../../ui/import-wizard.ts'
import {
  syncConfirmStepperModel, type SyncConfirmPhase, type SyncConfirmStage, type SyncConfirmStepKey,
} from '../../ui/sync-confirm-stepper.ts'
import { countBulkDecidable, groupSyncConfirmItems, type SyncConfirmGroupKey } from '../../ui/sync-confirm-groups.ts'
import css from '../config-manager.module.css'

/**
 * 兼容性等级 → sync 字典键（sync 命名空间与 config-manager 命名空间是两本字典：
 * 导入向导用 import.compatibility.score.*，这里用 syncflow.compat.*）。
 * 等级判定与 Badge 语义色复用 src/ui 的纯函数 —— 不在视图里另写一套分级规则。
 */
const SYNC_COMPAT_KEYS: Record<CompatibilityLevel, Parameters<TranslateNS<'config-manager-sync'>>[0]> = {
  excellent: 'syncflow.compat.excellent',
  good: 'syncflow.compat.good',
  partial: 'syncflow.compat.partial',
  unsupported: 'syncflow.compat.unsupported',
}

/**
 * 步骤条标签（阶段 key → 文案）：与导入向导 `stageLabels` 同口径 ——
 * 纯函数只给 key，字典查找留在装配层（`src/ui/` 不引 client 字典）。
 */
function stepLabels(t: TranslateNS<'config-manager-sync'>): Record<SyncConfirmStepKey, string> {
  return {
    decide: t('syncflow.stage.decide'),
    confirm: t('syncflow.stage.confirm'),
    execute: t('syncflow.stage.execute'),
    result: t('syncflow.stage.result'),
  };
}

export interface SyncConfirmViewProps {
  api: SyncApi
  /** 差异确认会话 id（apply-items / cancel 引用）。 */
  syncSessionId: string
  items: SyncConfirmItem[]
  needsReview: boolean
  /** 兼容性评级（可选展示）。 */
  compatibility?: 'excellent' | 'good' | 'partial' | 'unsupported'
  /** 翻译器。 */
  t: TranslateNS<'config-manager-sync'>
  /** 逐项决策（受控：来自 runStore.sync.confirmDecisions；null = 无持久化决策，按 defaultAdopt 初始化） */
  decisions: SyncConfirmDecisions | null
  /** 决策变更上抛（SyncSettingsView patch 镜像 runStore，切 tab/刷新不丢） */
  onDecisionsChange: (decisions: SyncConfirmDecisions) => void
  /** 任一项失败时是否整体回滚（缺省 true = 既有行为，由 runStore 承载）。 */
  rollbackOnError: boolean
  /** 开关变更上抛（写回 runStore；与导入向导同一个语义）。 */
  onRollbackChange: (rollbackOnError: boolean) => void
  /** 用户取消确认后回调（复位到空闲态）。 */
  onCancel: () => void
  /** 回滚成功后回调（清空 lastRestoreId）。 */
  onRollbackDone?: () => void
  /** 分区可读名映射（避免直接渲染裸 SectionId；分组标题与失败项都走它） */
  sectionName?: (id: string) => string
}

/** 冲突解决方式：与导入恢复向导一致的两项（保留当前 / 使用备份）。 */
type ConflictResolution = SyncConflictResolution

/** 单条差异项的可变决策状态。 */
interface ItemState {
  adopted: boolean
  resolution?: ConflictResolution
}

export function SyncConfirmView(props: SyncConfirmViewProps): ReactNode {
  const { api, syncSessionId, items, needsReview, compatibility, t, decisions, onDecisionsChange, rollbackOnError, onRollbackChange, onCancel, onRollbackDone, sectionName } = props;
  // 逐项决策状态（受控：来自 props.decisions；null 时按 defaultAdopt 初始化；持久化决策覆盖同名项）
  const states = useMemo<Record<string, ItemState>>(() => {
    const base: Record<string, ItemState> = {};
    for (const it of items) base[it.itemId] = { adopted: it.defaultAdopt, resolution: undefined };
    if (decisions === null) return base;
    for (const [id, d] of Object.entries(decisions)) {
      if (base[id] !== undefined) base[id] = { adopted: d.adopted, resolution: d.resolution };
    }
    return base;
  }, [items, decisions]);
  // 执行阶段：'idle' | 'applying' | 'done' | 'failed' | 'cancelling'
  const [phase, setPhase] = useState<SyncConfirmPhase>('idle');
  // 当前向导屏（decide → consult → confirm）；执行与完成由 phase 接管，屏本身不跟着跳
  const [stage, setStage] = useState<SyncConfirmStage>('decide');
  const [applyResult, setApplyResult] = useState<ApplyItemsResponse | null>(null);
  /** 一键回滚的诚实结果：full=false 时留在界面列出未恢复项（绝不只弹一句「已回滚」） */
  const [rollbackResult, setRollbackResult] = useState<SyncRollbackResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const summary = useMemo(() => summarizeConfirmItems(
    items.map((it) => ({ ...it, adopt: states[it.itemId]?.adopted ?? it.defaultAdopt })),
  ), [items, states]);

  // 仅需人工决策的项进入确认列表；非决策项（Create/Update 等）默认自动采用，不逐项展示
  const displayItems = useMemo(() => reviewItems(items), [items])
  // 列表只渲染 reviewItems，摘要徽章统计的却是全量差异 —— 两个数字用于说明「其余项去哪了」
  const listSummary = useMemo(() => confirmListSummary(items), [items]);
  // 批量按钮的可用性：列表里存在可批量决策项（Error 项除外，需逐项处理）
  const bulkDecidable = useMemo(() => hasBulkDecidable(displayItems), [displayItems]);
  // 批量按钮实际会改到的项数（= 列表里的可决策项，Error 项除外）—— 直接标在按钮行尾，不另写一段说明
  const bulkCount = useMemo(() => displayItems.filter((it) => isBulkDecidable(it)).length, [displayItems]);
  // 按分区聚合（与导入决策页同一套口径与排序）；组内保持计划项顺序
  const groups = useMemo(() => groupSyncConfirmItems(displayItems), [displayItems]);
  // 折叠态按分组键记录：缺省 = 展开（只有显式收起才写入 true），新增分区不会因漏配初值而默认收起
  const [collapsed, setCollapsed] = useState<Partial<Record<SyncConfirmGroupKey, boolean>>>({});
  /** 组头显示名：danger / unknown 走专用字典键，其余分区走 `sectionName`（UI 不渲染裸 SectionId）。 */
  const groupTitle = (key: SyncConfirmGroupKey): string => {
    if (key === 'danger') return t('syncflow.group.danger');
    if (key === 'unknown') return t('syncflow.group.unknown');
    return sectionName !== undefined ? sectionName(key) : key;
  };

  const setAdopted = (itemId: string, adopted: boolean): void => {
    const existing: ItemState = states[itemId] ?? { adopted: false, resolution: undefined };
    onDecisionsChange({ ...(decisions ?? {}), [itemId]: { adopted, resolution: existing.resolution } });
  };

  const setResolution = (itemId: string, resolution: ConflictResolution): void => {
    const existing: ItemState = states[itemId] ?? { adopted: false, resolution: undefined };
    onDecisionsChange({ ...(decisions ?? {}), [itemId]: { adopted: existing.adopted, resolution } });
  };

  // 批量决策（作用于确认列表里的全部项：Conflict 项连带给出解决方式，其余项只改 adopt）
  const applyBulkDecision = (bulk: readonly BulkDecision[]): void => {
    if (bulk.length === 0) return;
    const next: SyncConfirmDecisions = { ...(decisions ?? {}) };
    for (const d of bulk) {
      const existing: ItemState = states[d.itemId] ?? { adopted: false, resolution: undefined };
      next[d.itemId] = { ...existing, resolution: d.resolution, adopted: d.adopt };
    }
    onDecisionsChange(next);
  };

  const runApply = async (): Promise<void> => {
    // 校验冲突项必须已解决（与 buildAdoptions 的强制先解决一致）
    const unresolved = items.find(
      (it) => it.kind === 'Conflict' && (states[it.itemId]?.adopted === true) && states[it.itemId]?.resolution === undefined,
    );
    if (unresolved !== undefined) {
      setError(t('syncflow.conflictUnresolved', { itemId: unresolved.itemId }));
      return;
    }
    setPhase('applying');
    setError(null);
    try {
      const adoptedMap = new Map<string, boolean>();
      for (const it of items) {
        adoptedMap.set(it.itemId, states[it.itemId]?.adopted ?? false);
      }
      const resolutions = new Map<string, ConflictResolution>();
      for (const it of items) {
        const res = states[it.itemId]?.resolution;
        if (res !== undefined) resolutions.set(it.itemId, res);
      }
      const adoptions = buildAdoptions(items, adoptedMap, resolutions, api.t);
      // T1：一键同步的确认页尚无「中止 / 跳过 / 引导」三选一控件（服务端已支持三态校验），
      // 因此显式传 `guide`：不改变既有写入行为，也避免缺省 abort 把用户挡在门外。
      // rollbackOnError 由确认屏的开关决定（缺省 true = 既有行为）：关掉后失败项之外已干净
      // 落地的分区会被保留，否则用户每轮都被整批回滚、永远同步不完。
      const result = await api.applyItems({ syncSessionId, adoptions, sessionFormatDisposition: 'guide', rollbackOnError });
      // issue #56 第二条线：有未生效项（warning）时**不得**判成 done/绿色成功。
      // 真机：插件安装失败（warning）排在凭据写入之前且中断了它，界面却弹绿 Toast
      // 「已导入 N 个分区」，用户以为同步成功，密钥没进来是完全看不见的。
      const ineffective = result.ineffective ?? [];
      const partial = result.ok && ineffective.length > 0;
      setPhase(result.ok ? 'done' : 'failed');
      setApplyResult(result);
      // R-05：导入成功改走 Toast —— 在此处（而非 ApplyResultCard 渲染期）触发，
      // 保证每次 apply 恰好一次、且重渲染不会重复弹。失败分支**不**弹 Toast，
      // 由 ApplyResultCard 的 error Banner 承载（K-06：同卡内还有 warnings 明细与
      // 回滚危险按钮，用户必须停在此处决策）。
      if (partial) {
        // 部分成功：warn 态 + 明确条数（自动消失的 Toast 不该承载「要不要回滚」的决策，
        // 因此结果卡里同时置顶渲染同一结论）
        toast.warn(t('syncflow.importPartialToast', { n: String(ineffective.length) }));
      } else if (result.ok) {
        toast.ok(t('syncflow.importDone', { n: String(result.applied.length) }));
      }
    } catch (err) {
      setPhase('failed');
      setError(redact(err instanceof Error ? err.message : String(err)));
    }
  };

  const runCancel = async (): Promise<void> => {
    setPhase('cancelling');
    setError(null);
    try {
      await api.cancel(syncSessionId);
    } catch { /* 取消失败无需打扰 */ }
    onCancel();
  };

  const runRollback = async (restoreId: string): Promise<void> => {
    setPhase('applying');
    setError(null);
    try {
      const result = await api.rollback({ restoreId });
      const failed = result.failed ?? [];
      setPhase('done');
      setApplyResult(null);
      if (result.full === false) {
        // 诚实性（2026-10）：部分回滚**绝不**弹「已回滚」Toast —— 留在卡里列出未恢复项
        // 与人工提示（凭据这类无法自动恢复的项会带 manualHint）。
        setRollbackResult(result);
        toast.warn(t('syncflow.rollbackPartialToast', { n: String(failed.length) }));
        // 回滚没完成 ⇒ 不通知上层清空 lastRestoreId：那个回滚点仍然相关，用户可能想重试/排查。
      } else {
        setRollbackResult(null);
        // R-04：回滚成功改走 Toast（原 ok Banner 只在「回滚成功」这一条路径出现；
        // 操作已完成、用户可离开，不需要停留阅读）。下方「关闭」按钮保留。
        toast.ok(t('syncflow.rollbackDone'));
        onRollbackDone?.();
      }
    } catch (err) {
      setPhase('failed');
      setError(redact(err instanceof Error ? err.message : String(err)));
    }
  };

  const busy = phase === 'applying' || phase === 'cancelling';
  // 步骤条模型（纯函数）：执行/完成由 phase 接管，屏切换由 stage 决定
  const stepper = useMemo(() => syncConfirmStepperModel({ stage, phase }), [stage, phase]);

  if (items.length === 0) {
    return (
      <>
        <Modal.Body scroll style={{ maxHeight: '72vh' }}>
          <div className={css.blockStack}>
            <Banner kind="ok">{t('syncflow.empty')}</Banner>
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button disabled={busy} onClick={() => { void runCancel() }}>
            {t('common.close')}
          </Button>
        </Modal.Footer>
      </>
    );
  }

  const labels = stepLabels(t);
  const stageKey = stepper.steps[stepper.index]?.key ?? 'decide';
  const settled = phase === 'done' || phase === 'failed';

  return (
    <>
      {/* 步骤条（与导入向导同一个 Stepper 原语与同一外壳类）：4 步，执行/完成由 phase 推进 */}
      <div className={`${css.wizardStepperRow} ${css.wizardStepperBar}`}>
        <Stepper
          steps={stepper.steps.map((s) => ({ key: s.key, label: labels[s.key], state: s.state }))}
          ariaLabel={t('syncflow.stepper.label', {
            current: String(stepper.index + 1),
            total: String(stepper.steps.length),
            label: labels[stageKey],
          })}
        />
      </div>
      <Modal.Body scroll style={{ maxHeight: '72vh' }}>
        {stage === 'decide' && (
          <div className={css.blockStack}>
            {/* 状态与计数一律徽章，不再先来一条整句 Banner：此前 Banner 与下面的徽章把「共 N 项差异」
                在同一屏里说了两遍。映射用 src/ui 的纯函数（等级 + 语义色），文案走 sync 字典 —— 不在这里另写分级规则。 */}
            <div className={css.statRow}>
              {compatibility !== undefined && (
                <Badge kind={compatibilityBadgeKind(compatibilityLevel(compatibility))}>
                  {t(SYNC_COMPAT_KEYS[compatibilityLevel(compatibility)])}
                </Badge>
              )}
              {needsReview && <Badge kind="warn">{t('syncflow.needsReviewBadge')}</Badge>}
              {/* 一个徽章给两个数字：本次会导入几项 / 差异几项（原来的「共 N 项差异」与此重复） */}
              <Badge kind="ok">{t('syncflow.adoptRemote')} {summary.adopted}/{summary.total}</Badge>
              {summary.error > 0 && <Badge kind="error">{severityLabel('error', api.t)} × {summary.error}</Badge>}
              {summary.warning > 0 && <Badge kind="warn">{severityLabel('warning', api.t)} × {summary.warning}</Badge>}
            </div>

            {/* 列表图例（合成一行）：勾选框怎么读 + 列表为什么比全量短。两件事都在解释下面这张列表，
                各占一段只会把列表推到更低处。autoCount=0 时后半句不显示（没有差集可交代）。 */}
            <div className={css.hint}>
              {t('syncflow.adoptHint')}
              {listSummary.autoCount > 0 && (
                <> · {t('syncflow.listScope', { review: String(listSummary.reviewCount), auto: String(listSummary.autoCount) })}</>
              )}
            </div>

            {/* 批量决策（快捷方式，一律 ghost —— primary 只留给弹窗底部真正的主操作「确认导入」）。
                作用范围标在按钮行尾：能批量决策几项、错误项为什么只能逐项处理。 */}
            <div className={css.actionRow}>
              <Button variant="ghost" disabled={busy || !bulkDecidable} onClick={() => { applyBulkDecision(keepLocalAll(items)) }}>
                {t('syncflow.keepLocalAll')}
              </Button>
              <Button variant="ghost" disabled={busy || !bulkDecidable} onClick={() => { applyBulkDecision(useRemoteAll(items)) }}>
                {t('syncflow.useRemoteAll')}
              </Button>
              <span className={css.hint}>
                {t('syncflow.bulkHint', { n: String(bulkCount) })}
                {summary.error > 0 && <> · {t('syncflow.bulkErrorNote')}</>}
              </span>
            </div>

            {/* 逐项差异列表（仅需人工决策的项）：**按分区聚合、可折叠**，与导入决策页同一个
                `conflictGroup*` 外壳与同一套排序（见 src/ui/sync-confirm-groups.ts）。
                固定容器限高 + 内部滚动，防止整页被拉长；全部自动采用时不留空滚动盒。 */}
            {displayItems.length > 0 && (
              <div className={css.confirmScroll}>
                {groups.map((group) => {
                  const open = collapsed[group.key] !== true;
                  const bodyId = `sync-confirm-group-${group.key}`;
                  // 组内可批量条数决定两枚按钮是否可用（危险组恒 0 —— 那类项只能逐项看）
                  const groupBulk = countBulkDecidable(group, isBulkDecidable);
                  // 组头常驻摘要：本组还有几项没被采纳（收起后仍要能看出）
                  const unadopted = group.items.filter(
                    (it) => !(states[it.itemId]?.adopted ?? it.defaultAdopt),
                  ).length;
                  return (
                    <section
                      key={group.key}
                      className={group.danger ? `${css.conflictGroup} ${css.conflictGroupDanger}` : css.conflictGroup}
                    >
                      <div className={css.conflictGroupHead}>
                        <button
                          type="button"
                          className={css.conflictGroupToggle}
                          aria-expanded={open}
                          aria-controls={bodyId}
                          onClick={() => { setCollapsed((prev) => ({ ...prev, [group.key]: open })) }}
                        >
                          <ExpandChevron open={open} size={14} />
                          <span className={css.conflictGroupTitle}>{groupTitle(group.key)}</span>
                          <span className={css.conflictGroupCount}>{group.items.length}</span>
                          {unadopted > 0 && (
                            <span className={css.conflictGroupPending}>
                              {t('syncflow.groupPending', { count: String(unadopted) })}
                            </span>
                          )}
                        </button>
                        {/* 组内批量：只作用于本组（危险组禁用）。按钮是折叠开关的兄弟节点 ——
                            放进 button 内部会让点击连带折叠。 */}
                        <div className={css.conflictGroupBulk}>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy || groupBulk === 0}
                            onClick={() => { applyBulkDecision(keepLocalAll(group.items)) }}
                          >
                            {t('syncflow.group.keepLocalAll')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy || groupBulk === 0}
                            onClick={() => { applyBulkDecision(useRemoteAll(group.items)) }}
                          >
                            {t('syncflow.group.useRemoteAll')}
                          </Button>
                        </div>
                      </div>
                      <Collapse open={open} id={bodyId}>
                        <div className={css.conflictGroupBody}>
                          {group.items.map((it) => {
                            const st = states[it.itemId] ?? { adopted: it.defaultAdopt };
                            const isConflict = it.kind === 'Conflict';
                            return (
                              <div key={it.itemId} className={css.confirmItem}>
                                {/* 首行 = 勾选 + 类型 + 级别 + 描述；冲突的解决方式另起一行 ——
                                    此前它们挤在同一个 flex 行里，描述被压成窄列、勾选框被撑高的冲突块顶到垂直居中。 */}
                                <div className={css.confirmItemHead}>
                                  <Checkbox
                                    checked={st.adopted}
                                    disabled={busy}
                                    onChange={(checked) => { setAdopted(it.itemId, checked) }}
                                    label={kindLabel(it.kind, api.t)}
                                  />
                                  <Badge kind={it.severity === 'error' ? 'error' : it.severity === 'warning' ? 'warn' : 'info'}>
                                    {severityLabel(it.severity, api.t)}
                                  </Badge>
                                  {/* 同步差异项描述由宿主/引擎拼装，可能含本地配置值 → 渲染前过 redact（安全自查） */}
                                  <span className={css.confirmItemDesc}>{redact(it.description)}</span>
                                </div>
                                {isConflict && (
                                  <ConflictResolver
                                    item={it}
                                    resolution={st.resolution}
                                    busy={busy}
                                    t={t}
                                    onResolve={(r) => { setResolution(it.itemId, r) }}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </Collapse>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {stage === 'confirm' && (
          <div className={css.blockStack}>
            <div className={css.statRow}>
              <Badge kind="ok">{t('syncflow.adoptRemote')} {summary.adopted}/{summary.total}</Badge>
            </div>
            {/* 失败是否整体回滚：与导入向导同一个开关、缺省同为开（既有行为）。
                关掉后失败项之外已干净落地的分区会保留 —— 否则失败项每轮都把整批拖回去，
                用户永远同步不完（真机现象）。 */}
            <div>
              <Checkbox
                checked={rollbackOnError}
                disabled={busy}
                onChange={onRollbackChange}
                label={t('syncflow.rollbackOnError')}
              />
              <div className={css.hint}>{t('syncflow.rollbackOnErrorHint')}</div>
            </div>

            {error !== null && <Banner kind="error">{error}</Banner>}

            {/* 执行结果 */}
            {settled && applyResult !== null && (
              <ApplyResultCard result={applyResult} busy={busy} t={t} sectionName={sectionName} onRollback={runRollback} />
            )}
            {settled && applyResult === null && rollbackResult !== null && rollbackResult.full === false && (
              <>
                {/* 诚实性（2026-10）：回滚未完成（full=false）时逐条列出未恢复项与人工提示，
                    绝不用「已回滚」这一句话盖过去。完整回滚仍走 Toast（见 runRollback）。 */}
                <Banner kind="error">
                  {t('syncflow.rollbackIncomplete', { n: String((rollbackResult.failed ?? []).length) })}
                </Banner>
                {(rollbackResult.failed ?? []).length > 0 && (
                  <div>
                    <span className={css.fieldLabel}>{t('syncflow.rollbackFailedItems')}</span>
                    <ul className={css.warnList}>
                      {(rollbackResult.failed ?? []).map((f, i) => (
                        <li key={i}>
                          {redact(f.item)} —— {redact(f.reason)}
                          {f.manualHint !== undefined && f.manualHint !== '' ? t('common.parens', { text: redact(f.manualHint) }) : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        {!settled && (
          <>
            {/* 分步导航（ghost）：primary 只留给当前屏真正的主操作 */}
            {stage === 'decide' && (
              <Button variant="primary" disabled={busy || summary.adopted === 0} onClick={() => { setStage('confirm') }}>
                {t('common.next')}
              </Button>
            )}
            {stage === 'confirm' && (
              <>
                <Button variant="ghost" disabled={busy} onClick={() => { setStage('decide') }}>
                  {t('common.back')}
                </Button>
                <Button variant="primary" loading={phase === 'applying'} disabled={busy || summary.adopted === 0} onClick={() => { void runApply() }}>
                  {t('syncflow.confirmImport')}
                </Button>
              </>
            )}
            <Button disabled={busy} onClick={() => { void runCancel() }}>
              {t('syncflow.cancel')}
            </Button>
          </>
        )}
        {settled && (
          <Button variant="primary" disabled={busy} onClick={() => { onCancel() }}>
            {t('common.close')}
          </Button>
        )}
      </Modal.Footer>
    </>
  );
}

/* ---------------------------------------------------------------- 冲突内联解决 */

interface ConflictResolverProps {
  item: SyncConfirmItem
  resolution?: ConflictResolution
  busy: boolean
  t: TranslateNS<'config-manager-sync'>
  onResolve: (r: ConflictResolution) => void
}

function ConflictResolver({ item, resolution, busy, t, onResolve }: ConflictResolverProps): ReactNode {
  const conflict = item.conflict;
  const options: { value: ConflictResolution; label: string }[] = [
    { value: 'keepLocal', label: t('syncflow.conflictUseLocal') },
    { value: 'useRemote', label: t('syncflow.conflictUseRemote') },
  ];
  return (
    <div className={css.conflictItem}>
      {/* 变更详情（与导入恢复向导一致：如插件「当前 1.1 vs 备份 1.6」） */}
      {item.detail !== undefined && item.detail !== '' && (
        /* 原来是 <pre> + .conflictDetail：overflow-wrap 在 pre 上无效（同 UI-01/F-05），
           长 JSON 会横向溢出被裁 —— 改用普通块元素，脱敏同样在渲染前完成。 */
        <div className={css.conflictDetail}>{redact(item.detail)}</div>
      )}
      {conflict?.diff !== undefined && (
        <details className={css.conflictDetail}>
          <summary>{t('syncflow.diff')}</summary>
          {/* diff 保留 <pre>（对齐语义有价值），容器 .diffScroll 自带横向滚动，不会裁切 */}
          <pre className={css.diffScroll}>{redact(conflict.diff)}</pre>
        </details>
      )}
      {/* 与导入恢复向导 ConflictList 相同的两项单选（保留当前 / 使用备份） */}
      <div className={css.conflictOptions}>
        {options.map((opt) => (
          <label key={opt.value} className={css.radioLabel}>
            <input
              type="radio"
              name={`sync-conflict-${item.itemId}`}
              checked={resolution === opt.value}
              disabled={busy}
              onChange={() => { onResolve(opt.value) }}
            />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 执行结果 */

interface ApplyResultCardProps {
  result: ApplyItemsResponse
  busy: boolean
  t: TranslateNS<'config-manager-sync'>
  sectionName?: (id: string) => string
  onRollback: (restoreId: string) => Promise<void>
}

function ApplyResultCard({ result, busy, t, sectionName, onRollback }: ApplyResultCardProps): ReactNode {
  const ok = result.ok;
  /** issue #56：未生效项（warning）= 非致命但确实没写进去（旧宿主无字段 → 空数组） */
  const ineffective = result.ineffective ?? [];
  /** 失败项（2026-11-30）：此前只显示一句「导入失败」，用户看不出是哪个配置项失败 —— 逐条点明 */
  const failed = result.failed ?? [];
  /** 关掉整体回滚且真的写过盘：已干净落地的分区被保留，未落地分区在 unlandedSections 里 */
  const keptLanded = result.partial === true;
  /**
   * ADV-3：引擎跳过项。旧宿主回 `string[]`、新宿主回对象数组，形状归一只在
   * `./apply-skipped.ts` 做一处；0 项 → null（整行不渲染）。两个数都真：
   * `n` = 本轮未写入全集，`m` = 其中的 npm 插件项（`plugin:` 前缀）。
   */
  const skipped = applySkippedNotice(result.skipped);
  return (
    <>
      {/* R-05：成功分支已改走 Toast（见 runApply）；此处只保留失败 Banner ——
          K-06 要求失败后用户停留本卡阅读 warnings 明细并决定是否回滚，
          自动消失的 Toast 无法承载这个决策入口。 */}
      {!ok && (result.rollbackFull === false
        // 诚实性（2026-10）：rolledBack=true 但整体回滚未完成时，'syncflow.importFailed'
        //（文案断言「已整体回滚」）是错的 —— 换专用措辞，未恢复项见下方 warnings 列表。
        ? <Banner kind="error">{t('syncflow.importRollbackIncomplete')}</Banner>
        : keptLanded
          // 关掉整体回滚后的失败：不是「什么都没写」，也不是「已回滚」—— 说清留住了几个分区、几项没落地
          ? <Banner kind="warn">{t('syncflow.importKeptLanded', { ok: String(result.applied.length), n: String((result.unlandedSections ?? failed.map((f) => f.itemId)).length) })}</Banner>
          : <Banner kind="error">{t('syncflow.importFailed')}</Banner>)}
      {/* issue #56：部分成功必须**留在卡里**（Toast 会消失，而用户需要据此判断
          「我这次到底缺了什么、要不要回滚」）。措辞与事实同强度：不是失败，是 N 项没生效。 */}
      {ok && ineffective.length > 0 && (
        <Banner kind="warn">{t('syncflow.importPartial', { n: String(ineffective.length) })}</Banner>
      )}
      {result.needsRestart && <Banner kind="warn">{t('syncflow.needsRestart')}</Banner>}
      {/* ADV-3：N 项未写入（其中 M 个插件未安装）。一键同步把「恢复时安装插件」关掉时 npm 插件项
          会被摘成 skip，此前这条路径完全无声 —— 用户会以为「全都恢复了」。归因只给 `plugin:` 前缀的项：
          `skipped` 也收凭据同值 / 保留本机 / 会话裁决等非插件 skip，整句说「插件未安装」是错的。
          0 项时整行不渲染。 */}
      {skipped !== null && <Banner kind="info">{applySkippedText(skipped, t)}</Banner>}
      {/* 失败项逐条列出（带引擎给的原始 message）：这是「哪个配置项没导入」的答案 */}
      {failed.length > 0 && (
        <div>
          <span className={css.fieldLabel}>{t('syncflow.importFailedItems')}</span>
          <ul className={css.warnList}>
            {failed.map((f) => {
              const name = sectionName !== undefined ? sectionName(f.itemId) : f.itemId;
              return (
                <li key={f.itemId}>
                  {redact(name)}
                  {f.message !== undefined && f.message !== '' ? t('common.parens', { text: redact(f.message) }) : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {/* 未生效项逐条列出（含可复制的手动修复命令，来自各 adapter 的 message） */}
      {ineffective.length > 0 && (
        <div>
          <span className={css.fieldLabel}>{t('syncflow.ineffectiveItems')}</span>
          <ul className={css.warnList}>
            {ineffective.map((it) => (
              <li key={it.itemId}>{redact(it.message ?? it.itemId)}</li>
            ))}
          </ul>
        </div>
      )}
      {result.applied.length > 0 && (
        <div>
          <span className={css.fieldLabel}>{t('syncflow.importedSections')}</span>
          <div className={css.statRow}>
            {result.applied.map((sid) => <Badge key={sid} kind="ok">{sectionName !== undefined ? sectionName(sid) : sid}</Badge>)}
          </div>
        </div>
      )}
      {result.warnings.length > 0 && (
        <div>
          <span className={css.fieldLabel}>{t('syncflow.importWarnings')}</span>
          <ul className={css.warnList}>
            {result.warnings.map((w, i) => <li key={i}>{redact(w)}</li>)}
          </ul>
        </div>
      )}
      {result.restoreId !== '' && (
        <Button
          variant="danger"
          loading={busy}
          onClick={() => { void onRollback(result.restoreId) }}
        >
          {t('syncflow.rollback')}
        </Button>
      )}
    </>
  );
}
