/**
 * 插件视图模型的出口（`src/ui/plugin/` 的唯一入口）。
 *
 * 为什么把这两个纯函数收进子目录：`check-layout` 的棘轮对 `src/ui` 平铺文件数只许降不许增
 * （`scripts/check-layout.mjs` 的 `LEGACY_FLAT` 里 `ui: 119`）。插件相关的视图模型是一族
 * （计数口径 + 保留项原因），按职责切一刀比给棘轮加数更符合守卫生效的本意。
 *
 * 两者都是零 I/O、零 React 的纯函数：组件只做装配，判定与文案选择留在这里可单测。
 */
export {
  DEFAULT_PLUGIN_SELF_NAME,
  PLUGIN_SECTION,
  PLUGINS_EXCLUDES_SELF_KEY,
  pluginCountView,
  type PluginCountAttribution,
  type PluginCountInput,
  type PluginCountNoteKey,
  type PluginCountView,
} from './count-view.ts'
export {
  buildPluginKeptView,
  PLUGIN_KEPT_REASON_KEYS,
  PLUGIN_KEPT_TEXT,
  type PluginKeptInput,
  type PluginKeptReasonTextKey,
  type PluginKeptRow,
  type PluginKeptRowReason,
  type PluginKeptTextKey,
  type PluginKeptTranslate,
  type PluginKeptView,
} from './kept-view.ts'
