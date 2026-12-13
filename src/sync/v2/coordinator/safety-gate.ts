/**
 * 编排层安全门（WS-E）：R-01 / R-02 / R-03 的第一道拦截点。
 *
 * 位置说明：R-01/R-03 的**根治**在 WS-A（manifest 三态、基线语义）与 WS-C（list 三态），
 * 但审计明确要求编排层是「提交前」的拦截器 —— 因为 v1 的数据丢失正是发生在
 * 「引擎照常提交」那一步（`src/sync/sync-engine.ts:1087` 照常记基线）。
 * 所以这里做的是**提交闸门**：观测不成立就转 `conflict`，绝不进 `committing`。
 *
 * 三条硬规则（任何一条不满足即拒绝，不存在「先放过再看」）：
 * 1. R-03：远端 manifest 损坏是一个**独立事实**，不得与「不存在」混同；
 * 2. R-01：有基线时，远端对象数/分区数降幅 > 30%（或 manifest 消失）即为异常，
 *    **不存在「空列表即放行」**；
 * 3. R-02：加密通道的 `sections` 为空即内容级安全网整体失效；完整性判定
 *    `unsupported` 不等于通过 —— 通道没有校验能力时不能假装校验过。
 */
import type { ContentHash, IntegrityVerdict, ManifestV2, ObjectPath } from '../contracts.ts';

/**
 * 远端观测三态。`corrupt` 必须由 Provider 显式给出（WS-C 的 `list` 三态）。
 *
 * `manifestHash`（BUG-07）：观测那一刻远端清单的**内容摘要**，由观测方在**执行前**捕获。
 * 收尾写清单时直接拿它当 CAS 期望值 —— 绝不在执行后重读远端再算（那次重读会把「执行期间
 * 别人改了远端」读成「这就是我该覆盖的旧值」，正是 TOCTOU）。
 */
export type RemoteObservation =
  | { status: 'ok'; manifest: ManifestV2; manifestHash?: ContentHash }
  | { status: 'missing' }
  | { status: 'corrupt'; reason: string };

/** 本模块负责的风险编号。 */
export type SafetyRisk = 'R-01' | 'R-02' | 'R-03';

/** 拒绝结论。`code` 稳定可断言，`message` 面向日志/诊断。 */
export interface SafetyRefusal {
  decision: 'refuse';
  risk: SafetyRisk;
  code: string;
  message: string;
  detail: Record<string, number | string>;
}

/** 放行结论。`reason` 必须能被日志逐条解释（R-02「无无法解释状态」）。 */
export interface SafetyAllow {
  decision: 'allow';
  reason: string;
  detail?: Record<string, number | string>;
}

export type SafetyVerdict = SafetyAllow | SafetyRefusal;

/** 计划 §10 B7：远端 objects 骤降 > 30% 即拒绝。 */
export const DEFAULT_MAX_DROP_RATIO = 0.3;

export interface RemoteSafetyInput {
  /** 上次双方一致的对象清单；首次同步为 null。 */
  previous: ManifestV2 | null;
  remote: RemoteObservation;
  /** 本轮是否为加密通道（决定 R-02 的 sections 空集检查是否生效）。 */
  encrypted: boolean;
  /** 仅供测试/配置放宽，缺省 0.3。 */
  maxDropRatio?: number;
}

function countEntries(record: Record<string, unknown>): number {
  return Object.keys(record).length;
}

function refuse(
  risk: SafetyRisk,
  code: string,
  message: string,
  detail: Record<string, number | string>,
): SafetyRefusal {
  return { decision: 'refuse', risk, code, message, detail };
}

function allow(reason: string, detail?: Record<string, number | string>): SafetyAllow {
  const result: SafetyAllow = { decision: 'allow', reason };
  if (detail !== undefined) result.detail = detail;
  return result;
}

/**
 * 提交前远端观测闸门。
 *
 * 判定顺序：损坏 → 缺失 → 加密不变量 → 骤降。顺序即优先级：
 * 损坏时谈骤降没有意义（数值不可信）。
 */
export function evaluateRemoteSafety(input: RemoteSafetyInput): SafetyVerdict {
  const maxDropRatio = input.maxDropRatio ?? DEFAULT_MAX_DROP_RATIO;
  const previous = input.previous;
  const remote = input.remote;

  if (remote.status === 'corrupt') {
    return refuse('R-03', 'remote-manifest-corrupt', `remote manifest corrupt: ${remote.reason} (not the same as missing)`, {
      reason: remote.reason,
    });
  }

  if (remote.status === 'missing') {
    if (previous === null) {
      return allow('first-push: no baseline and remote manifest missing');
    }
    const previousObjects = countEntries(previous.objects);
    if (previousObjects === 0) {
      return allow('remote-missing-but-baseline-empty');
    }
    return refuse(
      'R-01',
      'remote-vanished',
      `remote manifest vanished but baseline recorded ${previousObjects} objects => refusing empty-remote commit`,
      { previousObjects },
    );
  }

  const manifest = remote.manifest;

  if (input.encrypted) {
    const sectionCount = countEntries(manifest.sections);
    if (sectionCount === 0) {
      return refuse(
        'R-02',
        'encrypted-sections-empty',
        'encrypted channel manifest.sections empty => content safety net disabled, refusing commit',
        { sectionCount },
      );
    }
    const plainSections = Object.entries(manifest.sections)
      .filter(([, section]) => !section.encrypted)
      .map(([id]) => id);
    if (plainSections.length > 0) {
      return refuse(
        'R-02',
        'encrypted-section-not-marked',
        `encrypted channel has unmarked sections: ${plainSections.join(',')}`,
        { plainSections: plainSections.join(',') },
      );
    }
  }

  if (previous !== null) {
    const previousObjects = countEntries(previous.objects);
    const nextObjects = countEntries(manifest.objects);
    if (previousObjects > 0) {
      const dropRatio = (previousObjects - nextObjects) / previousObjects;
      if (dropRatio > maxDropRatio) {
        return refuse(
          'R-01',
          'remote-objects-collapsed',
          `remote objects dropped from ${previousObjects} to ${nextObjects} ` +
            `(drop ${(dropRatio * 100).toFixed(1)}% > ${(maxDropRatio * 100).toFixed(0)}%) => refusing commit`,
          { previousObjects, nextObjects, dropRatio },
        );
      }
    }

    const previousSections = countEntries(previous.sections);
    const nextSections = countEntries(manifest.sections);
    if (previousSections > 0) {
      const sectionDrop = (previousSections - nextSections) / previousSections;
      if (sectionDrop > maxDropRatio) {
        return refuse(
          'R-01',
          'remote-sections-collapsed',
          `remote sections dropped from ${previousSections} to ${nextSections} (drop ${(sectionDrop * 100).toFixed(1)}%) => refusing commit`,
          { previousSections, nextSections, dropRatio: sectionDrop },
        );
      }
    }
  }

  return allow('remote-observation-consistent', {
    objects: countEntries(manifest.objects),
    sections: countEntries(manifest.sections),
  });
}

/** 单个远端对象的完整性观测。 */
export interface ObjectIntegrityCheck {
  path: ObjectPath;
  expected: ContentHash;
  verdict: IntegrityVerdict;
}

/**
 * 完整性闸门（R-02）。
 *
 * 关键点：`unsupported` **不是通过**。v1 的失效链条正是「加密对象做不了内容比对 ⇒
 * 判 unknown ⇒ 跳过检查」。v2 在这里把 unknown 显式变成拒绝：通道证明不了，就不要提交。
 */
export function evaluateIntegrityGate(checks: ReadonlyArray<ObjectIntegrityCheck>): SafetyVerdict {
  for (const check of checks) {
    if (check.verdict === 'ok') continue;
    if (check.verdict === 'mismatch') {
      return refuse('R-02', 'integrity-mismatch', `object ${check.path} mismatch (expected ${check.expected})`, {
        path: check.path,
        expected: check.expected,
      });
    }
    if (check.verdict === 'missing') {
      return refuse('R-02', 'integrity-missing', `object ${check.path} missing on remote`, { path: check.path });
    }
    return refuse(
      'R-02',
      'integrity-unverified',
      `object ${check.path} integrity unsupported => must not count as pass`,
      { path: check.path },
    );
  }
  return allow(`integrity-all-ok: ${checks.length} objects verified`, { objects: checks.length });
}
