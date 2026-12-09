/**
 * Drawer —— 右滑抽屉面板（2026-12-09）。
 *
 * 为什么是 `Modal` 的薄壳而不是第二套实现：抽屉要的东西（focus trap、Esc、遮罩点击关闭、
 * 焦点还原、aria-modal、Portal 到插件根节点）与居中弹窗**逐条相同**，差别只有定位与尺寸。
 * 自己再写一遍 Radix 装配 = 那五条无障碍行为必然从某一条开始漂移（`Select` 的教训：
 * 自绘要多扛三件，缺一不可）。
 *
 * 与「居中弹窗」的分工（判据）：
 *   - **居中弹窗** = 必须打断当前动作才能继续的事（确认、危险操作、一次性决策）。
 *   - **抽屉** = 从当前页面「拉出一层看细节 / 改一处」，关掉就回到原处、不丢上下文
 *     （如某行的详情、某通道的配置）。它不抢整屏居中焦点，因此可以反复开关。
 *
 * `closeLabel` 必填且为已翻译文案（UI-17：关闭按钮的 aria-label 不得硬编码中文）——
 * 这里靠类型强制，与 `Modal.Header` 同一条约束。
 */
import type { ReactNode } from 'react'
import { Modal } from '../primitives/Modal.tsx'

export interface DrawerProps {
  /** 是否打开（受控） */
  open: boolean
  /** 关闭回调（Esc / 遮罩点击 / 关闭按钮） */
  onClose: () => void
  /** 抽屉标题（同时是 accessible name） */
  title: string
  /** 已翻译的关闭文案（各字典 common.close；不得硬编码） */
  closeLabel: string
  /** 正文 */
  children: ReactNode
  /** 底部动作区（可选；常规场景抽屉不用底栏，动作贴在正文末尾） */
  footer?: ReactNode
  /** busy 时禁用一切关闭途径（防执行中误关） */
  busy?: boolean
  /** 正文限高内滚（默认开：抽屉内容常超一屏） */
  scroll?: boolean
}

/** 右滑抽屉（Modal 的 drawer 定位变体）。 */
export function Drawer({ open, onClose, title, closeLabel, children, footer, busy, scroll = true }: DrawerProps) {
  return (
    <Modal open={open} onClose={onClose} title={title} busy={busy} placement="drawer">
      <Modal.Header title={title} onClose={onClose} closeLabel={closeLabel} closeDisabled={busy} />
      <Modal.Body scroll={scroll}>{children}</Modal.Body>
      {footer !== undefined && <Modal.Footer>{footer}</Modal.Footer>}
    </Modal>
  )
}
