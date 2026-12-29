# docs/evidence/ — AGENTS.md 的经验 / 证据库

> 定位：只放核心判据与事故的实测证据（真机成因、量化数据、复现锚点） ｜ 真源：对应测试与源码 ｜ 最后核对：2026-12-29

| 域文件 | 收录内容 | 对应 `AGENTS.md` / 域规则 |
| --- | --- | --- |
| `git-and-release.md` | git 同步 origin / 删文件前 git status / 禁用 checkout -- / LF↔CRLF / CI 矩阵与 TEMP 口径 | 通用 |
| `pr-flow.md` | PR 流程周期复盘：合入 / CI 卡点、macOS runner 容量、门禁覆盖的量化证据与复现命令 | 通用 |
| `profiles-and-instances.md` | profile 语义 / desktop 独占 / 复制档案 relink / 隔离实例 bundles / `!!js` | Profile / 插件数据 |
| `foreign-import.md` | 外部来源迁移取证与本机实测形态 | 会话 / 导入导出 / 外部来源 |
| `sessions-import-export.md` | 会话日志字节改写 / 可见性 / 子代理父子 / 排序 / 前缀映射 / 体检落点 | 会话 / 导入导出 |
| `sessions-repair-diagnostics.md` | v0 打包行 / 检测口径 / 复核门 / 合成行 / codec 锚点链 | 会话 / 导入导出 |
| `security-and-credentials.md` | 凭据计划项 / 加密载荷 / 磁盘清理 / DCA1 / SAFE MODE / Secret 默认不导出 | 安全不变量 |
| `sync-channel.md` | 同步分区逐分区放行 / 会话管理语义 / 只读端点与活动面板实测 | 同步（`src/sync/`） |
| `recovery-console.md` | CLI 与救急台同门 / 救援模式 / 离线救急台 token 边界 / 环境锁残留 | 备份 / 恢复 / 回滚点 |
| `dsh-go-native-plugin.md` | dsh-Go 原生插件兼容与协议缺口取证 | 架构与路由、UI |
| `sync-v2-audit-engine.md` | Sync 2.0 引擎只读审计（R-01..R-14） | 同步（`src/sync/v2/`） |
| `sync-v2-audit-ui.md` | Sync 2.0 界面只读审计与 UI 判据 | UI、同步（`src/client/sync/`） |
| `activity-ui-wiring.md` | 活动记录 `RunsCenter` 接线取证 | UI、架构与路由 |
| `three-pages-cross-flow.md` | 三页交叉一致性验收取证 | UI |

> 注：未被引用的 14 份历史 UI/局部审计文件已于 2026-12-27 从工作树移除，需要时从 git 历史检索。

## 约定

1. **只写证据**：事故经过、量化数字、复现与复核脚本；规则写回 `AGENTS.md` 或 `docs/architecture/*-rules.md`。
2. **格式对齐**：新增或改写证据文档统一参照 `docs/_template/doc.md`。
3. 文件名 kebab-case，一个域一个文件。
