/**
 * 路径映射表单（规范 §12，绑 src/ui/shell/types.ts 的 PathMappingDraft 形状）。
 *
 * 浏览器半不能引 node:path，所以这里只做「收集用户输入」：输入输出形状与 core 的
 * PathMapping 完全一致（oldPrefix/newPrefix/appliesTo），实际前缀替换由 Host 侧 core 在
 * createImportPlan 阶段执行。此前另有一份 src/ui/path-mapping.ts 的同规则实现（依赖
 * utils/paths.ts），生产零引用，已删（审计 P10-6：同一规则只留一处）。
 */
import { useMemo, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { PathIssue, PathMapping } from '../../core/types.ts'
import type { TranslateNS } from '../client-types.ts'
import { Banner, Button, IconButton } from '../common/primitives/ui.tsx'
import { FolderOpenIcon } from '../common/primitives/Icon.tsx'
import { PathPickerDialog } from './PathPickerDialog.tsx'
import type { PathBrowsePort } from './PathPickerDialog.tsx'
import css from '../config-manager.module.css'

/**
 * 路径来源徽章 → 字典键（UI-18 同款做法：core 只给**形态语义**，用户可见文案只在这里解析）。
 * 此前直接渲染 `issue.kind` 字面量（missing / platformMismatch）—— 用户报告「源路径永远是 missing」：
 * core 的 missing 语义是「需为本机指定新位置」（**不做存在性探测**），不是「源路径不存在」。
 */
const PATH_ISSUE_LABEL: Record<PathIssue['kind'], Parameters<TranslateNS<'config-manager'>>[0]> = {
  missing: 'import.paths.kind.missing',
  platformMismatch: 'import.paths.kind.platformMismatch',
  homeMismatch: 'import.paths.kind.homeMismatch',
}

export interface PathMappingFormProps {
  /** 分析结果中的路径问题（每条生成一行映射输入） */
  issues: PathIssue[]
  /**
   * 「导入到 <目录>」（P4）：包内每个工作区落到该目录下的同名子目录。
   * 空串 = 不推导（工作区仍按原路径 / 重定基 / 手填映射落点）。
   */
  rootDir: string
  onRootChange: (next: string) => void
  /** 预置映射（如复用上次导入的映射） */
  initial?: PathMapping[]
  t: TranslateNS<'config-manager'>
  /** 映射变化时上报（仅已填写 newPrefix 的条目进入 core） */
  onChange: (mappings: PathMapping[]) => void
  /** 本机路径来源：原生选择器优先，内置目录浏览器兜底（同一条宿主端点 /path-browse） */
  api: PathBrowsePort
}

/**
 * 路径映射表单：每条 PathIssue 一行（原路径 → 新路径输入框），
 * 留空 = 该路径不映射（unresolved）；填写 = 输出 core PathMapping[]。
 */
export function PathMappingForm({ issues, initial, rootDir, onRootChange, t, onChange, api }: PathMappingFormProps) {
  // 正在为哪条路径挑目录（oldPrefix 作 key；null = 弹窗关闭）
  const [pickingFor, setPickingFor] = useState<string | null>(null)
  // 「导入到」那一行自己的一份弹窗状态（与逐条映射的弹窗互斥：同一时刻只开一个）
  const [pickingRoot, setPickingRoot] = useState(false)
  // draft 状态：issue.value（oldPrefix）→ newPrefix；预置映射合并进 initial 状态
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    for (const m of initial ?? []) out[m.oldPrefix] = m.newPrefix
    return out
  })

  const commitDrafts = (next: Record<string, string>): void => {
    setDrafts(next)
    const mappings: PathMapping[] = Object.entries(next)
      .filter(([, v]) => v.trim() !== '')
      .map(([oldPrefix, newPrefix]) => ({ oldPrefix, newPrefix: newPrefix.trim(), appliesTo: [] }))
    onChange(mappings)
  }

  const setNewPrefix = (oldPrefix: string, value: string): void => {
    commitDrafts({ ...drafts, [oldPrefix]: value })
  }

  const suggestedIssues = issues.filter(
    (issue) =>
      typeof issue.mappedTo === 'string' &&
      issue.mappedTo.trim() !== '' &&
      (drafts[issue.value] ?? '').trim() === '',
  )

  const applySuggested = (): void => {
    const next = { ...drafts }
    for (const issue of suggestedIssues) {
      if (typeof issue.mappedTo === 'string' && issue.mappedTo.trim() !== '') {
        next[issue.value] = issue.mappedTo
      }
    }
    commitDrafts(next)
  }

  /**
   * 文件夹按钮的完整动作，三层降级，任一层拿到绝对路径就回填：
   *  ① **DSH 宿主自带**的目录选择器（就是「选择工作区目录」那个原生窗口，跟着宿主主进程走，最稳）；
   *  ② 插件自己的系统对话框（Windows = 资源管理器同款、macOS = Finder、Linux = zenity/kdialog）；
   *  ③ 内置目录浏览器（前两层都没有时才用）。
   *
   * 用户在任何一层点取消 ⇒ 什么都不做（不是错误，不弹红条）。
   */
  const pickFolderInto = (startPath: string, apply: (path: string) => void, fallback: () => void): void => {
    void (async () => {
      const viaHost = api.pickDshPath === undefined ? undefined : await api.pickDshPath()
      if (viaHost?.ok === true) {
        apply(viaHost.path)
        return
      }
      if (viaHost?.reason === 'canceled') return
      // 宿主没有该能力（非桌面宿主 / 版本较旧 / 调用抛错）⇒ 换插件自己的原生对话框
      const native = await api.pickNativePath(startPath, t('import.paths.picker.title')).catch(() => null)
      if (native !== null && native.ok) {
        apply(native.path)
        return
      }
      if (native !== null && native.reason === 'canceled') return
      fallback() // unsupported / failed / 请求失败 → 内置浏览器兜底
    })()
  }

  const pickFolder = (oldPrefix: string): void => {
    pickFolderInto((drafts[oldPrefix] ?? '').trim(), (path) => { setNewPrefix(oldPrefix, path) }, () => { setPickingFor(oldPrefix) })
  }

  const pickRoot = (): void => {
    pickFolderInto(rootDir.trim(), onRootChange, () => { setPickingRoot(true) })
  }

  const unresolved = useMemo(() => {
    return issues.filter((issue) => (drafts[issue.value] ?? '') === '')
  }, [issues, drafts])

  return (
    <div className={css.pathMappingList}>
      {/* 导入到 <目录>：一次决定所有工作区落点，因此排在逐条映射之前 */}
      <div className={css.pathRow}>
        <div className={css.pathOld}>
          <div className={css.fieldLabel}>{t('import.paths.root')}</div>
          <span className={css.pathIssueKind}>{t('import.paths.rootHint')}</span>
        </div>
        <div className={css.pathNew}>
          <div className={css.pathInputRow}>
            <input
              className={css.input}
              value={rootDir}
              placeholder={t('import.paths.rootPlaceholder')}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { onRootChange(e.target.value) }}
            />
            <IconButton
              icon={<FolderOpenIcon size={14} />}
              label={t('import.paths.browse')}
              onClick={pickRoot}
            />
          </div>
        </div>
      </div>
      {/* UI-18：留空 = 跳过该路径是**合法**操作（文案本身说明如此），且本页「下一步」不拦截 ——
          因此这里用中性 info 语义而不是 warn（DESIGN.md §9 anti-pattern 3：warn/error 语义色
          不得用于建议性内容；黄色横幅在首屏就会被读成「出错了」）。计数随输入实时更新。 */}
      {unresolved.length > 0 && (
        <Banner kind="info">{t('import.paths.unresolved', { count: String(unresolved.length) })}</Banner>
      )}
      {suggestedIssues.length > 0 && (
        <div className={css.actionRow}>
          <Button size="sm" variant="ghost" onClick={applySuggested}>
            {t('import.paths.applySuggested')}
          </Button>
        </div>
      )}
      {issues.length === 0 && <div className={css.empty}>{t('import.paths.empty')}</div>}
      {issues.map((issue) => (
        <div key={issue.value} className={css.pathRow}>
          <div className={css.pathOld}>
            {/* 块级 label：标题独占一行（原 span 为行内元素，会与 input 挤在同一行） */}
            <div className={css.fieldLabel}>{t('import.paths.old')}</div>
            <pre className={css.pathValue}>{issue.value}</pre>
            <span className={css.pathIssueKind}>{t(PATH_ISSUE_LABEL[issue.kind])}</span>
          </div>
          <div className={css.pathNew}>
            <div className={css.fieldLabel}>{t('import.paths.new')}</div>
            {/* 输入行 = 手打 + 原生选择器（不可用时回落宿主的目录浏览器；浏览器本身拿不到本机路径） */}
            <div className={css.pathInputRow}>
              <input
                className={css.input}
                value={drafts[issue.value] ?? ''}
                placeholder={issue.mappedTo ?? ''}
                onChange={(e: ChangeEvent<HTMLInputElement>) => { setNewPrefix(issue.value, e.target.value) }}
              />
              <IconButton
                icon={<FolderOpenIcon size={14} />}
                label={t('import.paths.browse')}
                onClick={() => { pickFolder(issue.value) }}
              />
            </div>
          </div>
        </div>
      ))}
      <PathPickerDialog
        open={pickingFor !== null || pickingRoot}
        api={api}
        t={t}
        startPath={pickingRoot ? rootDir.trim() : (pickingFor === null ? '' : (drafts[pickingFor] ?? ''))}
        onPick={(path) => {
          if (pickingRoot) onRootChange(path)
          else if (pickingFor !== null) setNewPrefix(pickingFor, path)
          setPickingRoot(false)
          setPickingFor(null)
        }}
        onClose={() => { setPickingFor(null); setPickingRoot(false) }}
      />
    </div>
  )
}
