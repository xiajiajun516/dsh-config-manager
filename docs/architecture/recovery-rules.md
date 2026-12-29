# 备份 / 恢复 / 回滚点：硬判据

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-27
>
> 由 `AGENTS.md` 同节**逐字迁出**（2026-12-08，为腾 AGENTS.md 字节预算）；判据语义与证据指针随条原样保留，未改一字。
> 改规则 = 改这里；改完同步 `AGENTS.md` 那行的条数 + `docs/architecture/README.md` 与 `docs/index.md` 索引。
> 分工：当前实现的形状（怎么改、边界在哪）→ `docs/architecture/recovery.md`；真机证据与量化数据 → `docs/evidence/recovery-console.md`。

## 13 条

- **恢复崩溃后可续跑，但只在逐项可证时**（`judgeRestoreResume`：同快照 + 盘面只等于 beforeFp/afterFp + 不跨入口 + 不重建 WAL；否则 423）。
- **救急台与 CLI 同一道写入门**（SAFE MODE → 环境锁 → DSH 未运行）：离线救急台（`dcm web`）一次性 token → HttpOnly cookie、其余 403，读路径只读、写路径同门，判定不许重写；`sessions doctor --json` 的 `ok` 须 `blocking === 0`；`sessions repair` 读不到会话根 exit 1。
- **残留锁自动回收只认结构性可证**：只走 `reclaimProvableStaleLock()` → `recoverStaleLock({ require: 'provable' })`（owner 确证死亡 / PID 复用）；corrupt 残留、心跳长过期启发式与 `UNKNOWN_STATE`/`RECOVERY_REQUIRED` 仍只走显式回收（成因与判据 → `docs/evidence/recovery-console.md`）。
- **不自建第二条恢复通道**（灾备快照线已下线）；`BOOT_CRITICAL_RELS`/`profileCriticalRels` 在 `core/boot-paths.ts`，不得连带删 `boot-safety.ts`。
- **救援模式与 `reconcileBundles` 冲突**：`enterRescueMode` 须同时 `stripDependencies`（退出逐字节还原）；救援激活期 `reconcileBundles` 停手；崩溃残留只放行可自证形状（仅 `backup-schedule`）。
- **回滚点 = 工作区 + 会话两态**（`core/rollback-point.ts`；`core/import-rollback.ts` 是导入补偿引擎，勿混用）：按回合自动留点、只覆盖记录在案路径、校验失败整体回滚；工作区态 = 该回合开始前（`turn/start`）；旧 `checkpoints/` 不读、不自动清理，仅用户经「环境 › 空间」显式整块删除（独立通道）。
- **回滚点采集**：台账一条一写 + 内容寻址载荷；自动留点缺省关闭，关闭即解绑 `session/event`；子代理绝不自动留点；回退前先落盘（暂存建不出 = 零写入失败）。
- **捕获**：覆盖率须 100%；不走 temp+fsync+rename；绝不碰 `.asar` 段（宿主当容器 ⇒ 闪退）；在飞闸门只接 `captureInFlightBytes`。
- **删除集只有一份规划、拒删按分子树**：`planCreatedRemovals`（预览 = 执行）判据是能证明「留点时不存在」，名单截断不算；忽略目录/读不出目录/未走查子树只让自己不删，范围说不清才全局 fail-closed。
- **回退只能「fork + 归档」**：就地截断对运行中的 DSH 无效；fork 必走 `sessionController.fork`（落盘 + 归位），绝不直接 `SessionStore.fork`；归位 cwd 多源 + 重试 + 失败写诊断。
- **客户端读回滚点要收尾后有界重试**：留点在收尾之后，即时查询可能是空（暂态）；窗口关且为空才能说「没有回滚点」，每次挂载只跑一轮。
- **救援点（guard）不占自动点预算、用户不可删**，但有自己的两道上限（每会话 20 → 全局 50，超出淘汰最旧），不得写成「无上限」。
- **目标侧真实路径围栏两侧须同一坐标系**：home 尚不存在时也走「最近存在祖先 + 剩余段」投影，不得拿未解析字符串当基准，否则 macOS `/var→/private/var`、Windows 8.3/junction 会把合法恢复误判 `parent-escape`（`restore.test.ts` R-09）。
