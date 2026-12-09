/**
 * SearchInput —— 带图标的搜索框（2026-12-09）。
 *
 * 为什么抽出来：`ContentPicker` / `HistoryPanel` / `LibraryPanel` 三处各自手写
 * `<input type="search">` + 图标 + 类名，三处的盒模型已经开始不一致（有的带 `.input`，
 * 有的自带 `.historySearchInput`）。搜索框是高频控件，宽高差 1px 并排就看得出来。
 *
 * 复用判据：`.searchRow` / `.searchRowInput` 与历史页的 `.historySearch` / `.historySearchInput`
 * **并联同一组规则**（`.historySearch, .searchRow { … }`）—— 一套 28px 高的描边盒，
 * 图标在框内、输入框无边框。不新建第二套搜索框视觉，也不让新页面去借用「历史页」的类名。
 *
 * 清空用浏览器原生的 `type="search"` ✕（WebKit/Chromium 自带，无需自绘按钮）：
 * 自绘清空按钮会多一个 tab 停靠点，而且它在「键盘正在输入」时并不比原生好用。
 */
import type { ChangeEvent } from 'react'
import { Icon } from '../primitives/Icon.tsx'
import css from '../../config-manager.module.css'

export interface SearchInputProps {
  /** 受控值 */
  value: string
  /** 变更回调 */
  onChange: (value: string) => void
  /** 占位提示（已翻译） */
  placeholder?: string
  /** 无障碍名（必填：占位文案不能当标签 —— 输入后占位消失，读屏就没了名字） */
  label: string
  disabled?: boolean
}

/** 搜索框（放大镜 + 原生 search 输入框）。 */
export function SearchInput({ value, onChange, placeholder, label, disabled }: SearchInputProps) {
  return (
    <label className={css.searchRow}>
      <Icon name="inspect" size={12} />
      <input
        className={css.searchRowInput}
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        disabled={disabled === true}
        onChange={(event: ChangeEvent<HTMLInputElement>) => { onChange(event.target.value) }}
      />
    </label>
  )
}
