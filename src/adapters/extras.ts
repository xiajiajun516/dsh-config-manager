/**
 * `extras`（附加文件）分区 adapter —— 2026-11-24 extras 计划 §5 / D3 / D9。
 *
 * 收集面 = **未被其它分区归属的 home 顶层条目**（`profiles/` 一律不产单元）；单元 id 形如
 * `extras:<home 相对路径>`（缺省 `unitIdOf` = 首段，顶层目录整块成一个单元）。
 *
 * 三处容易写错、这里钉住的地方：
 *  1) **`baseDir = ''` 但包内前缀恒 `extras/`**：`baseDir` 是「相对 home 读哪里」（与
 *     `core/backup.ts` 的 `FILE_BASES.extras = ''` 一致），包内目录由注册表
 *     `payload.filePrefix = 'extras/'` 决定（`core/exporter.ts` 按 `SECTION_FILE_PREFIXES` 拼）。
 *     把 `baseDir` 写成 `'extras'` 会让所有路径静默落到 `$DSH_HOME/extras/` 下。
 *  2) **字节原样**：`comparableContent` 保持基类恒等实现 —— extras 不做脱敏、不改写、不折叠。
 *  3) **排除表只有一份**：`COVERAGE_ROOTS` 派生出的 `EXTRAS_EXCLUDED_TOP_LEVEL`（其它分区静态根 +
 *     `profiles` + 结构性噪声目录）+ `isSensitiveHomeRel`（凭据/`.env` 一类，绝不因「未归属」
 *     就整包带走）。
 *
 * S3 尚未落地的部分（本波只做 S0 要求的可运行骨架，缺口如实写在这里，不假装已实现）：
 *  - 顶层定向枚举：现在借一次 home 全量遍历再按顶层段过滤（结果正确，但多走了别的分区的树）；
 *    S3 改成「先列顶层、只走入选子树」，`followedLinks` 计数才能精确到本分区
 *    （当前是**上界**：把其它分区的已跟随链接也数进来了，宁多报不少报）；
 *  - `extras/symlinks.json`（链接结构载体内文件）、`manifest.extrasSkipped` 产出、预算对齐。
 *
 * 市场禁入：`BANNED_MARKET_SECTIONS` 已含 `extras`（任意文件直通 + 无内容过滤）。
 */
import { isSensitiveHomeRel, pathRuleViolations } from '../utils/paths.ts';
import { listFilesDetailed } from './link-report.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import type { ApplyResult, ImportContext, HostContext, PlanItem } from '../core/types.ts';
import type { FilesSection } from '../schema/types.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import { EXTRAS_META_BASENAMES, isExtrasEligibleTopLevel } from '../schema/coverage-map.ts';
import { FileCollectionAdapter } from './file-collection.ts';

/** 路径的顶层段（POSIX 分隔；空 = 根本身） */
function topSegment(rel: string): string {
  const idx = rel.indexOf('/');
  return idx < 0 ? rel : rel.slice(0, idx);
}

/**
 * 这条 home 相对路径是否允许作为 extras 成员。
 *
 * 三件事：顶层条目未被别的分区认领（含 `profiles/`）、不是凭据形态、**通过严格路径规则**
 * （S13：Windows 保留名/尾点尾空格/ADS/8.3/超长 —— 只对这个分区生效，既有分区逐字节不变）。
 * 大小写折叠交给平台语义：登记表里的名字都是 DSH 自己创建的小写形态，原样比较即可。
 */
export function isExtrasMemberRel(rel: string): boolean {
  const top = topSegment(rel);
  if (!isExtrasEligibleTopLevel(top)) return false;
  // 包内元数据文件名不是单元（`extras/symlinks.json` 这类由 S3 写入，绝不当用户文件收/写）
  if (EXTRAS_META_BASENAMES.includes(top)) return false;
  if (isSensitiveHomeRel(rel)) return false;
  return pathRuleViolations(rel).length === 0;
}

export class ExtrasAdapter extends FileCollectionAdapter {
  readonly id = 'extras' as const;
  // 元数据唯一来源 = 注册表（与 pluginFiles / skills 同一口径：不在 adapter 里另写一份）
  readonly displayName = sectionMeta('extras').displayName;
  readonly defaultIncluded = sectionMeta('extras').defaultIncluded;
  readonly portability = sectionMeta('extras').portability;
  /** home 根：extras 的成员本身就是 home 相对路径 */
  readonly baseDir = '';

  /**
   * 只枚举「未归属的顶层条目」下的文件。
   *
   * 覆写理由与 `AgentInstructionsAdapter` 同族：基类缺省会对 `baseDir` 整目录递归，而 extras 的
   * `baseDir` 是 home 根 —— 不覆写就会把 `sessions/`、`skills/`、`profiles/` 全部当成自己的单元。
   * 这里保留一次遍历 + 顶层过滤（正确性优先），S3 收窄为定向枚举。
   */
  protected override async listRelPaths(ctx: HostContext): Promise<RecursiveListing> {
    const listing = await listFilesDetailed(ctx.fs, this.baseDir);
    return {
      paths: listing.paths.filter(isExtrasMemberRel),
      skippedLinks: listing.skippedLinks.filter((link) => isExtrasMemberRel(link.path)),
      skippedDepDirs: listing.skippedDepDirs.filter((dir) => isExtrasMemberRel(dir.path)),
      // 上界（见文件头注释）：宿主只给总数，无法按子树拆；S3 定向枚举后改为精确值。
      followedLinks: listing.paths.some(isExtrasMemberRel) ? listing.followedLinks : 0,
      unreadableDirs: listing.unreadableDirs.filter(isExtrasMemberRel),
    };
  }

  /**
   * 导入侧同一道围栏（S13）：命中严格规则的条目降级为 `kind:'Error'` —— 计划阶段就不可执行，
   * 绝不靠 `applyItem` 抛错兜底（§3p.1：结构上写不了 = Error，与「可写但危险」的 Conflict 分开）。
   */
  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const items = await super.analyzeImport(data, ctx);
    const byId = new Map(items.map((item) => [item.id, item]));
    const out: PlanItem[] = [];
    for (const file of data.files) {
      const item = byId.get(`${this.id}:${file.relativePath}`);
      if (item === undefined) continue;
      const violations = pathRuleViolations(file.relativePath);
      const rule = violations[0];
      if (rule === undefined) {
        out.push(item);
        continue;
      }
      out.push({
        ...item,
        kind: 'Error',
        severity: 'error',
        target: undefined,
        description: ctx.msg('adapter.extrasUnsafePath', { path: file.relativePath, rule }),
      });
    }
    return out;
  }

  /** 纵深防御：即便调用方绕开计划直接执行某项，也不写命中严格规则的路径 */
  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const ref = item.target?.ref;
    const rule = ref === undefined ? 'empty' : pathRuleViolations(ref)[0];
    if (rule !== undefined) {
      return { ok: false, message: ctx.msg('adapter.extrasUnsafePath', { path: ref ?? '', rule }) };
    }
    return super.applyItem(item, ctx);
  }
}
