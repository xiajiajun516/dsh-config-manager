/**
 * 调用方边界护栏（tests/ + scripts/）。
 *
 * 主配置 config/dependency-cruiser.cjs 只扫 src，且有意排除测试文件
 * （见 docs/architecture/architecture-guardrails.md §3.1）。
 * 但 tests/ 与 scripts/ 也是 src/sync 的调用方，必须经目录 index.ts 引用内部实现；
 * 这里用独立的最小配置只跑这一条边界规则，不把分层/客户端规则套到测试夹具上。
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'outside-sync-uses-barrels',
      severity: 'error',
      comment:
        'src/sync 之外的调用方（tests/、scripts/）必须经目录 index.ts 引用内部实现，' +
        '避免绑定内部文件路径；src/sync 内部跨目录导入不在本规则范围。',
      from: { path: '^(tests|scripts)/' },
      to: { path: '^src/sync/', pathNot: '^src/sync/.*index\\.ts$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    parser: 'swc',
    tsConfig: { fileName: 'tsconfig.json' },
    // scripts/run-tests.d.mts 是声明文件，swc 解析器不接；边界规则不关心声明文件
    exclude: { path: '^(lib|dist|outputs|\\.tmp|node_modules)|\\.d\\.(m|c)?ts$' },
  },
}
