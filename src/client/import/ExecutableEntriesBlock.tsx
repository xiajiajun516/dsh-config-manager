/**
 * 分析页「备份包含可执行文件，本插件不会执行它」清单（T2，计划 §19.6 / D3 按分区排序）。
 *
 * 为什么单独成块：`analyzer` 原先给**每一个**可执行条目 push 一条
 * `import.executableWarning` 警告 —— 实测 114 个条目的备份会把兼容性页撑成三屏，
 * 把路径映射 / 密钥 / 冲突全挤到首屏之外，而那句话在每一条里逐字重复。
 * 现在 analyzer 不再生成这些文案，改为回传结构化 `executableEntries`（路径 + 所属分区），
 * 由本块统一呈现：
 *   - 折叠态（默认）：一句安全说明 + 总数 —— 安全文案不允许只活在折叠体里；
 *   - 展开态：按分区 applyOrder 排序分组，组头带小计数，组内只列路径（不再重复整句）。
 *
 * 数据容错：`analysis` 以 `unknown` 传入并交给 `executableEntriesFromAnalysis()` ——
 * 老宿主 / 老 sessionStorage 快照没有该字段时退化为空数组（整块不渲染），
 * 旧结果不会因为新增字段而报错，也不会凭空显示一个「0 个」的空壳。
 *
 * 危险来源：路径来自备份**包内**，渲染前一律 `redact()`（与 `ReportView` / `ErrorBanner` 同口径）。
 */
import { useId, useState } from 'react'
import { executableEntriesFromAnalysis, UNKNOWN_SECTION } from '../../core/executable-entries.ts'
import { redact } from '../../security/redaction.ts'
import { groupExecutableEntries } from '../../ui/import/import-executables.ts'
import type { TranslateNS } from '../client-types.ts'
import { sectionLabeler } from '../common/data/section-labels.ts'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import css from '../config-manager.module.css'

/**
 * 可执行文件清单块（空数组不渲染）。
 *
 * 无障碍：触发器是**整行** button（命中面远大于单个 chevron），`aria-expanded` 表示开合、
 * `aria-controls` 指向恒有值的 `Collapse` 容器 id；可访问名保留可见文案（标题 + 总数），
 * 因此不用 `aria-label` 覆盖它，只在 `title` 上复用既有 `picker.expand` / `picker.collapse`。
 */
export function ExecutableEntriesBlock({ analysis, t }: {
  analysis: unknown
  t: TranslateNS<'config-manager'>
}) {
  const [open, setOpen] = useState(false)
  // 容器 id 必须**恒有值**（Collapse 常驻挂载）：沿用 ContentPicker 的 sanitize 口径，
  // 把 useId 里的 `:` 换成 `_`，免得 id 里带选择器/查询字符串的敏感字符。
  const bodyId = 'executable-entries-' + useId().replace(/[^A-Za-z0-9_-]/g, '_')
  const entries = executableEntriesFromAnalysis(analysis)
  if (entries.length === 0) return null
  const labelOf = sectionLabeler(t)
  const groups = groupExecutableEntries(entries)
  return (
    <div className={css.executablesBlock}>
      <button
        type="button"
        className={css.executablesHead}
        aria-expanded={open}
        aria-controls={bodyId}
        title={open ? t('picker.collapse') : t('picker.expand')}
        onClick={() => { setOpen(!open) }}
      >
        <ExpandChevron open={open} />
        <span className={css.executablesTitle}>{t('import.executableEntries.title')}</span>
        <span className={css.executablesCount}>
          {t('import.executableEntries.count', { count: String(entries.length) })}
        </span>
      </button>
      <Collapse open={open} id={bodyId}>
        <div className={css.executablesScroll}>
          {groups.map((group) => (
            <div key={group.section} className={css.executablesGroup}>
              <div className={css.executablesGroupHead}>
                <span>
                  {group.section === UNKNOWN_SECTION
                    ? t('import.executableEntries.unknownSection')
                    : labelOf(group.section)}
                </span>
                <span className={css.executablesCount}>
                  {t('import.executableEntries.count', { count: String(group.items.length) })}
                </span>
              </div>
              {group.items.map((entry) => (
                <div key={entry.path} className={css.executablesPath + ' ' + css.mono}>{redact(entry.path)}</div>
              ))}
            </div>
          ))}
        </div>
      </Collapse>
    </div>
  )
}
