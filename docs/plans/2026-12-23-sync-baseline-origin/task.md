# 任务清单 — Sync v2 基线归属修复

- [x] T1 @同步实现：baseline schema v2 + origin 指纹（Git 仓库地址/生效分支/objectsRoot；WebDAV/S3 解析后位置；不含凭据），按 (group, origin) 存取；runtime/diff/eol/version-catalog/GC 全部走 origin-aware store；补 origin 隔离、切回原 origin、同 origin R-01 仍拒绝的真实本地仓库测试。接口：Consumes 现有 provider/位置解析与 `BaselineStore`；Produces `BaselineOrigin` 与 origin-aware `BaselineStore`。阻塞：无。进度：done（`baselineOriginFor` 统一 runtime/host-diff/namespace/reset；runtime 按当前 origin 读写；GC 扫描 origin+archive；真实 bare 仓库 origin 隔离/切回/分支一致性测试通过）
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 相关回归。
- [x] T2 @同步实现：旧 v1 baseline 识别为 unowned，不参与当前 origin diff/R-01，不删除；远端无 v2 清单时返回独立 `baseline-unowned` 结构化失败（不落 state-unreadable），远端有 v2 清单时按无 baseline 两方差异继续；补 corrupt 与 unowned 区分测试。接口：Consumes T1 的 origin-aware store；Produces unowned 判定与结构化错误。阻塞：T1。进度：done（`readUnowned`/`baselineStatusOf` 精确匹配；`/sync/v2/diff` 标准 failure `baseline-unowned`/`origin-unknown`；`SYNC_V2_UNAVAILABLE_REASONS` 已加入并让界面补映射；unowned+远端有 v2 不拦截、按无 baseline 继续）
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 相关回归。
- [x] T3 @同步实现：`POST /sync/v2/namespace` 新增 `baseline-reset-preview` / `baseline-reset-apply`（channel 缺省活动；planId 绑定 origin+旧文件身份+远端无 v2 清单；写门 `sync-v2-baseline-reset`；旧文件归档不删除；远端零改动；runtime 失效）；namespace view 增加 `initialized`；更新契约与测试。接口：Consumes T1/T2；Produces reset preview/apply 与 initialized 字段。阻塞：T2。进度：done（view 增 `initialized`/`baseline`；reset preview/apply + 路由写门/归档/`invalidateRuntime('baseline-reset')`；真实 bare 仓库测试与路由级测试通过）
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 路由/契约测试。
- [x] T4 @界面实现：客户端接入 `baseline-unowned` 与重置流程（preview→确认→apply，现有 Modal/Button 组件）；`remote-vanished` 独立文案；数据位置卡 `unified` 且 `initialized=false` 显示「统一 · 尚无 v2 数据」；中英文案、API/模型/组件测试。接口：Consumes T3 的 API/字段；Produces 文案映射、重置 UI、未初始化徽标。阻塞：T3（文案与模型可先按契约并行）。进度：done（界面审查独立复核 PASS：核心 155/155、宽面 241/241、真实页面探针 13/13，证据 `ui-evidence.md`）
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 相关测试。
- [x] T5 @同步审查 + @界面审查：独立复核；亲自跑相关测试、typecheck、check:all、build、bundle；尽可能跑全量 `npm test`（系统 TEMP，后台记录真实数字）；核对安全不变量（同 origin R-01、unowned 不猜、reset 只归档本机、远端零改动、GC 保留）；FAIL 打回修复至 PASS。接口：Consumes T1–T4；Produces PASS/FAIL 与证据。阻塞：T1–T4。进度：done（界面审查 PASS；同步审查最终复核 PASS：相关回归 205/205、最终全量 9656/9652/0/4（624.3s）、check:all/build/bundle 通过）
  - 步骤：读 diff → 跑验证 → 真实本地 bare 仓库 v1-only 场景复验 → 结论。
