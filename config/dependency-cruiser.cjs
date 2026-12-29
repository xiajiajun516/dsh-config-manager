/**
 * 架构依赖护栏（dependency-cruiser）。
 *
 * 为什么存在：分层依赖方向原先靠 `tests/architecture-boundaries.test.ts` 用正则解析
 * import 自行判定（2026-08 引入）。自研解析器看不见「A → B → C → A」这类组合环，
 * 也无法表达解析后的真实模块图。这里改用 dependency-cruiser 的模块图：同一份规则
 * 同时覆盖「方向」与「循环」，且由工具保证 TS 路径解析。
 *
 * 规则来源：AGENTS.md「架构与路由」节 + `docs/architecture/core.md`。
 * 修改任何一条规则前先改 AGENTS.md 的判据行，再改本文件；两者不一致时以本文件为准，
 * 并在同一轮把 AGENTS.md 改回来。
 *
 * 已知例外：`core/model-tools.ts`（host 侧模型工具桥，与 src/index.ts 同类）与
 * `market/view.ts`（只取 i18n 文案字典）。例外必须在此显式列出并写明理由，
 * 不得用宽前缀放行整层。
 *
 * 关于 `dependencyTypesNot: ['core']`：swc 解析器把 node 内置模块记成裸名
 * （`path` / `fs/promises`）而不是 `node:path`，仅靠 pathNot 会把所有内置 import
 * 判成违规。`dependencyTypes` 仍正确标为 `core`，因此每条「允许 node 内置」的规则
 * 都用它放行，而不是在正则里枚举 30 多个内置模块名。
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        '禁止运行时循环依赖。循环让「谁依赖谁」失去方向，也是分层规则被绕过的常见通道（A→B→C→A 每一条边都合法）；新增环直接失败。',
      from: {},
      to: { circular: true },
    },
    {
      name: 'core-layer',
      severity: 'error',
      comment:
        'core 只允许 node 内置 + core 自身 + schema/utils/security/migrations + js-yaml。' +
        '与 DSH 运行时解耦：宿主能力一律经 core/types.ts 的接口（ConfigAdapter / HostContext）。',
      from: { path: '^src/core/', pathNot: '^src/core/model-tools\\.ts$' },
      to: {
        pathNot: '^(src/core/|src/schema/|src/utils/|src/security/|src/migrations/|js-yaml$)',
        dependencyTypesNot: ['core'],
      },
    },
    {
      name: 'migrations-layer',
      severity: 'error',
      comment:
        '迁移链是纯函数式格式转换：只依赖 node 内置 + 自身 + schema/utils，禁止依赖 core（core 可以消费迁移链，反向不行）。',
      from: { path: '^src/migrations/' },
      to: {
        pathNot: '^(src/migrations/|src/schema/|src/utils/)',
        dependencyTypesNot: ['core'],
      },
    },
    {
      name: 'ui-no-framework-no-client',
      severity: 'error',
      comment: 'src/ui 是框架无关的纯函数层：禁止 react/react-dom 与浏览器半 src/client。',
      from: { path: '^src/ui/' },
      to: { path: '^(react|react-dom|src/client/)' },
    },
    {
      name: 'client-no-node',
      severity: 'error',
      comment:
        'src/client 是浏览器半：禁止 node 内置与 node 专属裸包（fs/path/os/crypto 等）。' +
        '需要路径/加密能力时用浏览器等价实现或经宿主 API。',
      from: { path: '^src/client/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'client-common-no-feature',
      severity: 'error',
      comment: 'src/client/common/** 是通用层，禁止反向依赖任何业务域目录或壳层目录。',
      from: { path: '^src/client/common/' },
      to: {
        path: '^src/client/(about|chat|environment|export|history|home|import|library|market|recovery|rollback|shell|sync)/',
      },
    },
    {
      name: 'impl-layers-no-ui-no-react',
      severity: 'error',
      comment:
        '实现层（adapters / sync / market / foreign）只依赖 core/schema/security/utils，' +
        '禁止 react/react-dom、浏览器半 src/client 与纯函数层 src/ui（唯一例外见 market/view.ts）。',
      from: {
        path: '^src/(adapters|sync|market|foreign)/',
        pathNot: '^src/market/view\\.ts$',
      },
      to: { path: '^(react|react-dom|src/client/|src/ui/)' },
    },
    {
      name: 'impl-layers-no-routes',
      severity: 'error',
      comment:
        '实现层（adapters / sync / market / foreign）不得依赖 src/routes —— 路由是上层装配，' +
        '下层依赖上层会破坏「adapters 可独立测试」的边界，并埋下循环依赖。' +
        '需要共享的纯函数要下沉到 utils/core，routes 侧改 re-export 保持调用方不变。',
      from: { path: '^src/(adapters|sync|market|foreign)/' },
      to: { path: '^src/routes/' },
    },
    {
      name: 'dsh-package-placement',
      severity: 'error',
      comment:
        '@deepseek-ai/* 只允许出现在 host 入口 src/index.ts、浏览器半 src/client/，' +
        '以及 routes/route-support.ts 的凭据品牌 shim（跨 DSH 版本兼容）。' +
        '新增放行必须在此声明「文件 → 包」并写明理由。',
      from: {
        pathNot:
          '^(src/index\\.ts$|src/client/|src/routes/route-support\\.ts$|src/core/model-tools\\.ts$)',
      },
      to: { path: '^@deepseek-ai/' },
    },
    {
      name: 'outside-sync-uses-barrels',
      severity: 'error',
      comment:
        'src/sync 之外的业务模块（client/ui 浏览器层除外）必须经目录 index.ts 引用 src/sync 内部实现，' +
        '避免调用方绑定内部文件路径；src/sync 内部跨目录导入仍允许直连（barrel 聚合会成环，见 docs/architecture/sync-rules.md）。',
      from: { path: '^src/', pathNot: '^src/(sync/|client/|ui/)' },
      to: { path: '^src/sync/', pathNot: '^src/sync/.*index\\.ts$' },
    },
    {
      name: 'browser-no-sync-barrels',
      severity: 'error',
      comment:
        'src/client/** 与 src/ui/** 是浏览器运行时可达层：禁止 import 任何 src/sync barrel（根 barrel 聚合了服务端专用模块，' +
        '会把 js-yaml 等带进 lib/client.js）；浏览器安全模块请直接 import 具体文件（见 browser-no-server-sync-modules 白名单）。',
      from: { path: '^src/(client|ui)/' },
      to: { path: '^src/sync/.*index\\.ts$' },
    },
    {
      name: 'browser-no-server-sync-modules',
      severity: 'error',
      comment:
        '浏览器层对 src/sync 的值导入只允许 4 个浏览器安全模块（view-types / contracts / baseline/staleness / retention-policy）；' +
        '其余模块只允许 import type（类型导入编译期擦除，不进 bundle）。新增安全模块必须同步改白名单并说明理由。',
      from: { path: '^src/(client|ui)/' },
      to: {
        path: '^src/sync/',
        pathNot: '^src/sync/(view-types\\.ts|contracts\\.ts|baseline/staleness\\.ts|retention-policy\\.ts)$',
        dependencyTypesNot: ['type-only'],
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // 测试文件不进模块图：它们用 node:test 且与实现同目录，纳入后会把「client 不碰 node」
    // 变成必然违规。架构规则的守护对象是发布产物里的模块，不是测试夹具。
    exclude: { path: '^(lib|dist|outputs|\\.tmp|node_modules)|\\.test\\.tsx?$' },
    // TS 7.0 不在 dependency-cruiser 支持的 typescript 编译器区间内（它支持 <7.0 或 >=7.1），
    // 本仓库的 typescript 是 7.0.2（latest）。用 swc 解析同一批 .ts/.tsx，规则与模块图不变。
    parser: 'swc',
    tsConfig: { fileName: 'tsconfig.json' },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
}
