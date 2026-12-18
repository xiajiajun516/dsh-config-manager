/**
 * 流程任务层的容器（UI v2 §5.8）—— 内容区上的**全宽侧滑面板**。
 *
 * 它不占布局、覆盖 `.shellContent`（不是整个画布）：导航条、全局横幅、状态栏都保留可见可点 ——
 * 横幅是急救可达性的硬要求（§4.4），导航条保留才能「切走收起、切回续做」（§5.8 的可见性规则）。
 * 面板是覆盖层，所以**底下的页面不卸载**：关闭是瞬时的，滚动位置与展开态都还在。
 *
 * 定位用 `absolute` 而不是 `fixed`：`.shellContent` 是 `position: relative`，
 * `inset: 0` 自动贴合内容区，与浏览器窗口尺寸无关。v1 抽屉用 `fixed` 是相对**视口**解析的，
 * 所以它才需要一条 `@media (max-width: 900px){ width: 100vw }` 的错误补丁（那条已删除）。
 *
 * 关闭途径只有两种，且都在这里集中：`← 返回` 恒有；`escToClose` 只对**只读视图**开
 * （多阶段流程里可能有未保存的计划或已输入的密码，Esc 误退的代价太大）。
 *
 * **换视图不重挂外壳**（调用方不得给本组件加 `key={kind}`）：按 kind 重挂 = 旧面板卸载 +
 * 新面板以 `.taskPanelIn`（opacity: 0 起步）入场，两步之间会露出一帧底下的页面 ——
 * 观感就是「切换侧拉页面时闪一下」。现在外壳只在「无面板 ⇄ 有面板」时挂载/卸载，
 * 换视图 = 原地换内容；`.taskBody` 的滚动位置由 `resetKey` 显式归零（重挂时代它自动归零）。
 */
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../common/primitives/ui.tsx'
import css from '../config-manager.module.css'

export interface TaskShellProps {
  /** 面板标题（已本地化） */
  title: string
  /** 返回按钮文案（已本地化，如「← 返回产物库」） */
  backLabel: string
  onBack: () => void
  /** 只读视图可开：Esc 关闭。多阶段流程保持缺省 false */
  escToClose?: boolean
  /** 流程自己的 Stepper / 进度条（可选，渲染在标题右侧） */
  trailing?: ReactNode
  /**
   * 视图标识（= `task.kind`）：变化时重建正文容器以归零滚动并播正文切换入场（外壳不重挂）。
   */
  resetKey?: string
  /** 退场中：面板已立即隐藏（透明面板改用内容互换、不再播退场动画），仅等外壳卸载并回调 onCloseEnd。 */
  closing?: boolean
  /** 外壳卸载回调（无退场动画，由兜底定时器触发；reduced-motion 下立即触发）。 */
  onCloseEnd?: () => void
  children: ReactNode
}

/** 关闭卸载的兜底时长（无退场动画后由这个定时器负责卸载；保留略宽于一个界面过渡的时值）。 */
const TASK_CLOSE_FALLBACK_MS = 220

export function TaskShell({
  title,
  backLabel,
  onBack,
  escToClose = false,
  trailing,
  resetKey,
  closing = false,
  onCloseEnd,
  children,
}: TaskShellProps) {
  const rootRef = useRef<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const closeDoneRef = useRef(false)
  const bodySwitchRef = useRef<{ key: string | undefined; switched: boolean }>({
    key: resetKey,
    switched: false,
  })
  if (bodySwitchRef.current.key !== resetKey) {
    bodySwitchRef.current = { key: resetKey, switched: true }
  }

  // 打开时把焦点移进面板：面板盖住了原来的内容，焦点留在底下的页面会让键盘用户「迷路」
  useEffect(() => {
    rootRef.current?.focus()
  }, [])

  // 换视图（resetKey 变化）= 原地换内容，所以滚动位置必须显式归零
  useEffect(() => {
    const body = bodyRef.current
    if (body !== null) body.scrollTop = 0
  }, [resetKey])

  // 退场兜底：reduced-motion 下没有 animationend，或后台标签页暂停动画时按时卸载
  useEffect(() => {
    if (!closing) {
      closeDoneRef.current = false
      return
    }
    const finish = (): void => {
      if (closeDoneRef.current) return
      closeDoneRef.current = true
      onCloseEnd?.()
    }
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      finish()
      return
    }
    const timer = setTimeout(finish, TASK_CLOSE_FALLBACK_MS)
    return () => { clearTimeout(timer) }
  }, [closing, onCloseEnd])

  return (
    <section
      ref={rootRef}
      className={css.taskPanel}
      data-state={closing ? 'closed' : 'open'}
      // 不用 role="dialog"：导航条仍可点，这不是模态对话；aria-modal 也会谎报语义。
      role="region"
      aria-label={title}
      aria-hidden={closing ? true : undefined}
      tabIndex={-1}
      onAnimationEnd={(event) => {
        if (!closing || event.target !== event.currentTarget) return
        if (closeDoneRef.current) return
        closeDoneRef.current = true
        onCloseEnd?.()
      }}
      onKeyDown={(event) => {
        if (closing || !escToClose || event.key !== 'Escape') return
        // 吞掉：外层可能是 Radix 弹窗，冒泡会把它一起关掉（与 Select/MoreMenu 同一条纪律）
        event.stopPropagation()
        event.preventDefault()
        onBack()
      }}
    >
      <header className={css.taskHead}>
        <Button size="sm" onClick={onBack}>{backLabel}</Button>
        <span className={css.taskTitle}>{title}</span>
        <span className={css.statusSpacer} />
        {trailing}
      </header>
      <div
        ref={bodyRef}
        key={resetKey}
        className={bodySwitchRef.current.switched ? `${css.taskBody} ${css.taskBodyEnter}` : css.taskBody}
      >
        {children}
      </div>
    </section>
  )
}
