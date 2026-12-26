/**
 * `PatchFileFacade` 的宿主实现：cordis.patch.yml 的**两层**（home 层 + profile 层）读写。
 *
 * 为什么单独成模块：它只做「相对 home 的路径解析 → YAML 方言读写 → 生效链缓存失效」三件事，
 * 依赖全在 core 的 patch 三件（messages、patch-chain / patch-document / patch-layers、types）
 * 与 utils（atomic-write、guards、patch-yaml、paths、patch-chain-read），无 DSH 运行时、无 ctx；
 * 搬出组合根后宿主入口只留装配。方法体与注释**一字未改**；`src/index.ts` 仍
 * `export { DshPatchFileFacade }`，既有调用方（含 `src/index.facade.test.ts`）路径不变。
 *
 * 边界：只依赖 node 内置 + core + utils。
 */
import fs from 'node:fs/promises'
import { resolve } from 'node:path'

import { zhMsg, type MsgFunc } from '../../core/messages.ts'
import { alignOverrideNames, patchChainIndex, type PatchChainRead, type PatchWriteOutcome } from '../../core/patch-chain.ts'
import { describePatchDocument, describePatchLayoutDrift, planPatchDocument, unprovidedTopLevelIds } from '../../core/patch-document.ts'
import { USER_PATCH_FILE, isPatchLayerRel, profilePatchRel } from '../../core/patch-layers.ts'
import type { PatchFileFacade } from '../../core/types.ts'
import { SYMLINK_REJECTED_CODE, atomicWriteFile } from '../../utils/atomic-write.ts'
import { isENOENT } from '../../utils/guards.ts'
import {
  PatchChainCache,
  downgradeProvidedInserts,
  readExistingPatchDocument,
  readPatchChainFromProfile,
} from '../../utils/patch-chain-read.ts'
import { describePatchYamlError, dumpPatchDocument, loadPatchDocument } from '../../utils/patch-yaml.ts'
import { isSameOrChild } from '../../utils/paths.ts'
/** 生效链缓存时长（#144）：一次导入逐行写 patch，逐行重读 30+ 个 bundle 纯属浪费；写盘即 invalidate。 */
const PATCH_CHAIN_CACHE_MS = 2000

/**
 * Patch-file facade：patch 的**两层**都在 home 根内 ——
 *   - 用户（home）层：`$DSH_HOME/cordis.patch.yml`
 *   - profile 层：`$DSH_HOME/profiles/<name>/cordis.patch.yml`
 *
 * `file` 参数是**相对 homeDir 的 POSIX 路径**（issue #71；层身份的定义见 core/patch-layers.ts）。
 * 改造前这里是「拿文件名字符串当枚举」的两个分支，而两个分支比较的是同一个字面量
 * `'cordis.patch.yml'` —— profile 分支永远不可达，于是 profile 层的 MCP / prompts 行
 * 在备份里凭空消失（用户报告的「备份不到外壳 mcp」）。现在按路径解析，两层都能读写。
 *
 * YAML 侧一律走 `utils/patch-yaml.ts` 的 **DSH 方言**（issue #75）：`!!js` 必须能读写往返，
 * 且原文件解析不了时**拒绝覆盖**（读不出来 ≠ 空文档）。
 */

export class DshPatchFileFacade implements PatchFileFacade {
  private readonly homeDir: string
  private readonly profile: string
  private readonly msg: MsgFunc
  /**
   * 宿主给出的**安装锚点**（`profileContext.installAnchor` = 拉起本宿主那份
   * `@deepseek-ai/dsh/package.json` 的绝对路径；桌面端在 `app.asar` 内）。
   *
   * 为什么链读取要它：bundle 层除了 profile 目录那几棵 node_modules，还可能只存在于**运行时
   * 自己的安装目录**里（桌面端的 inbox bundle 只在 `app.asar` 内，磁盘上没有）。宿主按
   * 「锚点 1 = installAnchor、锚点 2 = profile 目录」两锚点解析 bundle；只实现锚点 2 时，
   * 锚点里的 bundle 一个都读不到 ⇒ 生效链判据永远不完整 ⇒ 「这个 id 是否已存在」被误判。
   *
   * 缺省 null = 宿主没给锚点（老宿主 / 测试替身）⇒ 判据退化为改造前的三个 home 内候选。
   */
  private readonly installAnchor: string | null

  constructor(homeDir: string, profile: string, msg: MsgFunc = zhMsg, installAnchor: string | null = null) {
    this.homeDir = homeDir
    this.profile = profile
    this.msg = msg
    this.installAnchor = installAnchor
  }

  /**
   * 层路径 → 绝对路径。
   *
   * 只接受**已知的层路径**（用户层 / 本 profile 的 profile 层），且解析结果必须落在 home 根内：
   * 调用方传进来的是快照里存的字符串，跨机器恢复时不能让它变成任意路径写。
   * 本 profile 之外的 profile 层同样拒绝 —— 一个档案的备份不该写另一个档案的 patch。
   */
  private patchPath(file: string): string {
    const rel = file.replace(/\\/g, '/')
    const allowed = rel === USER_PATCH_FILE || (isPatchLayerRel(rel) && rel === profilePatchRel(this.profile))
    if (!allowed) {
      throw new Error(this.msg('host.patchUnsupported', {
        user: USER_PATCH_FILE,
        profile: profilePatchRel(this.profile),
        file,
      }))
    }
    const abs = resolve(this.homeDir, rel)
    if (!isSameOrChild(abs, this.homeDir)) {
      throw new Error(this.msg('host.patchUnsupported', {
        user: USER_PATCH_FILE,
        profile: profilePatchRel(this.profile),
        file,
      }))
    }
    return abs
  }

  async readPatchLines(file: string): Promise<{ lineId: string; raw: unknown }[]> {
    const p = this.patchPath(file)
    let text: string
    try {
      text = await fs.readFile(p, 'utf8')
    } catch (err) {
      // 真不存在 = 「按需创建、本来就没有」→ 空层（既有语义）。
      // 其余 errno（EACCES / EBUSY / …）**必须上抛**：读不到 ≠ 没有；静默返回空会让这一层的
      // patch 行在导出/同步里无声消失（t23 口径；readEffectivePatchLines 的 failures 通道会转成
      // 可见告警，三个适配器都会展示）。
      if (isENOENT(err)) return []
      throw new Error(this.msg('host.patchUnreadable', { file, reason: describePatchYamlError(err) }), { cause: err })
    }
    let doc: unknown
    try {
      doc = loadPatchDocument(text)
    } catch (err) {
      // 解析失败同样上抛（issue #75）：`!!js` 这类 DSH 方言一旦读不出来，返回 [] 就等于把用户
      // 手写的整层配置从导出/同步里抹掉（比「报错」糟得多）。
      throw new Error(this.msg('host.patchUnreadable', { file, reason: describePatchYamlError(err) }), { cause: err })
    }
    if (!Array.isArray(doc)) return []
    const lines: { lineId: string; raw: unknown }[] = []
    for (const item of doc) {
      if (item === null || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const insert = obj['insert']
      if (Array.isArray(insert)) {
        for (const entry of insert) {
          if (entry === null || typeof entry !== 'object') continue
          const id = (entry as Record<string, unknown>)['id']
          if (typeof id === 'string' && id !== '') lines.push({ lineId: id, raw: entry })
        }
        continue
      }
      const id = obj['id']
      if (typeof id === 'string' && id !== '') lines.push({ lineId: id, raw: obj })
    }
    return lines
  }

  async applyPatchChanges(
    file: string,
    changes: { lineId: string; raw: unknown; action: 'insert' | 'update' | 'remove' }[],
  ): Promise<PatchWriteOutcome> {
    const p = this.patchPath(file)

    // 0. 生效链兜底（#144）：id 已被别层（bundle 最典型）提供时再写 insert = 两条「新增」抢同一 id
    //    ⇒ 插件保存配置必报 overridden。统一降级成顶层覆盖行（含 mcp/prompts/激活行）。
    const chain = await this.readPatchChainQuietly()
    const { effective, downgraded } = downgradeProvidedInserts(chain, file, changes)

    // 1. 读既有文档：只有真不存在才算空文档；读不到 / 解析不了一律抛错（#75：当空文档 = 删行）。
    let doc: unknown
    try {
      doc = await readExistingPatchDocument(p)
    } catch (err) {
      throw new Error(this.msg('host.patchRefuseClobber', { file, reason: describePatchYamlError(err) }), { cause: err })
    }

    // 2. 经 core/patch-document.ts 重建（#133）：顶层行只覆盖、查不到 id 就整行丢弃，只有 insert 成员才新增。
    const plan = planPatchDocument(doc, effective)
    // 2b. 顶层行的 name 必须与既有条目逐字一致（#144）：不一致宿主 `patch: name mismatch … skipping` 整行丢弃。
    const items = chain === null ? plan.items : alignOverrideNames(plan.items, patchChainIndex(chain))
    const text = '# rewritten by dsh-config-manager import (original comments not preserved)\n'
      + dumpPatchDocument(items)

    // 3. 写盘前结构自检：重新解析刚序列化的文本，两组 id 必须与计划逐项一致（序列化退化即零写入）。
    const drift = describePatchLayoutDrift(plan, describePatchDocument(loadPatchDocument(text)))
    if (drift !== null) {
      throw new Error(this.msg('host.patchSemanticDrift', { file, detail: drift }))
    }

    // 4. 覆盖行孤儿守卫（#133 起、#144 改判到整条链）：只拒绝「任何一层都没提供这个 id」的顶层行；
    //    且只在**整链可信**（零失败层）时拒绝 —— 缺口层可能恰好提供该 id，拒绝 = 用户永久卡死。
    const chainTrusted = chain !== null && chain.failures.length === 0
    if (chainTrusted) {
      const orphans = unprovidedTopLevelIds([...chain.sources.map((source) => source.doc), doc], plan.topLevelIds)
      if (orphans.length > 0) {
        throw new Error(this.msg('host.patchRefuseUnknownId', { file, ids: orphans.join(', ') }))
      }
    }
    // INV-FS-008：写这一层之前必须挡「目标此刻已是符号链接」。
    //   · 「路径不可构造」那半由 `patchPath` 的白名单 + `isSameOrChild` 保证（纯字符串，别削）；
    //   · 「目标本身是 symlink」这半由这里的 `reject` 保证 —— 缺省 `follow` 会跟穿链接把 home 外的
    //     文件整份改写，而链接结构不变、调用方还拿到「成功」；
    //   · 「中间目录是 junction」那半**不在本层**：那要父级 realpath 投影（1b 主修 / D14 门面扩展的射程）。
    // 拒绝文案必须翻成人话：`reject` 抛的是实现语汇（「原子写：目标为符号链接且策略为 reject…」），
    // 用户要判断的是「该改盘还是该改包」——这里明确说清「本机这个配置文件是个符号链接，没动它」。
    try {
      await atomicWriteFile(p, text, { symlink: 'reject' })
    } catch (err) {
      // 只认 W2 给 `reject` 挂的码（`utils/atomic-write.ts` 导出的 `SYMLINK_REJECTED_CODE`）。
      // 引用常量而非字面量：仓里不留第二份码，改码时不会漏改。
      if ((err as { code?: string }).code === SYMLINK_REJECTED_CODE) {
        throw new Error(this.msg('host.patchSymlinkRefused', { file }), { cause: err })
      }
      throw err
    }
    // 盘面变了：销毁链缓存，否则同一批次里「刚写下的行」对后续判定不可见
    this.chainCache.invalidate()
    return { downgraded }
  }

  /** 生效链缓存（见 `utils/patch-chain-read.ts`）：一次导入逐行写 patch，不必逐行重读 30+ 个 bundle。 */
  private readonly chainCache = new PatchChainCache(PATCH_CHAIN_CACHE_MS)

  /** 读整条生效 patch 链（issue #144）：bundle 层 → profile 层 → home 层，宿主合并序。 */
  async readPatchChain(): Promise<PatchChainRead> {
    return this.chainCache.get(() => readPatchChainFromProfile(this.homeDir, this.profile, this.installAnchor))
  }

  /** 读链失败（profile 清单整体不可读等）→ `null`：判定退化为两层，绝不阻断写入。 */
  private async readPatchChainQuietly(): Promise<PatchChainRead | null> {
    try {
      return await this.readPatchChain()
    } catch {
      return null
    }
  }

}
