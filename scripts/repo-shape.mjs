#!/usr/bin/env node
// 仓库形状守卫（纯函数 + 只读 CLI）：
// 把 AGENTS.md 里原本靠文字约束、实际可机检的三条写成代码——
//   1. 根目录整洁：仓库根只放对外文档与协作规范，其余进 docs/
//   2. 依赖红线：运行时依赖只有 js-yaml；测试只用 node:test，不引测试框架
//   3. 测试同目录：src/** 的 *.test.ts 必须与实现同目录，且只 import node:test
// 判据不写在文档里：失败时的 message 自己就是说明，文档只需指向本脚本。
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 根目录允许出现的条目（新增前先问：这是对外文档/协作规范，还是应该进 docs/？） */
export const ROOT_ALLOWLIST = [
  '.dependency-cruiser-known-violations.json',
  '.dependency-cruiser.cjs',
  '.gitattributes',
  '.gitignore',
  '.markdownlint-cli2.jsonc',
  '.plugin-scanner.toml',
  'AGENTS.md',
  'CHANGELOG.md',
  'DESIGN.md',
  'DEVELOPERS.md',
  'LICENSE',
  'PROJECT-CARDS.md',
  'README.md',
  'README.zh-CN.md',
  'SECURITY.md',
  'build-env.mjs',
  'cordis.patch.yml',
  'icon.svg',
  'knip.json',
  'package-lock.json',
  'package.json',
  'playwright.config.ts',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'screenshots.json',
  'tsconfig.build.json',
  'tsconfig.json',
  'tsconfig.tests.json',
  'tsdown.config.ts',
];

/** 运行时依赖白名单：只加不换，加一条必须在 .dependency-cruiser.cjs 里同步分层规则 */
export const RUNTIME_DEP_ALLOWLIST = ['js-yaml'];

/** 禁止出现的测试/断言框架依赖（测试一律 node:test + node:assert） */
export const FORBIDDEN_DEV_DEPS = ['jest', 'vitest', 'mocha', 'ava', 'tap', 'chai', 'sinon', 'jasmine'];

/**
 * `docs/architecture/` 的性质是「当前实现长什么样」。审计、派工、交接、基线复核稿是**一次性快照**，
 * 放进去会让「改这块代码该读它」的读者读到历史判定（2026-12-12 实际发生过一次）。
 * 存量清单是棘轮：只许减不许增，新文件命中即为违规。
 */
export const ARCHIVE_LIKE_BASELINE = [
  'p0-remediation-ledger.md',
  'p0-remediation-phase1b-dispatch.md',
  'p0-remediation-plan-review.md',
  'p0-remediation-plan.md',
  'data-dirs-v3-migration-plan.md',
];

const ARCHIVE_LIKE_PATTERN = /(audit|handoff|dispatch|preflight|-plan-review|ledger|migration-plan)/i;

export function evaluateArchitecturePurity(files, baseline = ARCHIVE_LIKE_BASELINE) {
  const base = new Set(baseline);
  return files
    .filter((f) => ARCHIVE_LIKE_PATTERN.test(f) && !base.has(f))
    .map(
      (f) =>
        `docs/architecture/${f} 是审计/派工/交接类一次性快照：放进「当前实现」分区会误导读者；改放 docs/audits/（存量清单在 scripts/repo-shape.mjs）`,
    );
}

export function evaluateRootEntries(entries, allow = ROOT_ALLOWLIST) {
  const allowSet = new Set(allow);
  return entries
    .filter((e) => !allowSet.has(e))
    .map((e) => `仓库根出现未登记条目 ${e}：对外文档与协作规范留根，其余进 docs/（允许清单在 scripts/repo-shape.mjs）`);
}

export function evaluateRuntimeDeps(deps = {}, allow = RUNTIME_DEP_ALLOWLIST) {
  const allowSet = new Set(allow);
  const errors = [];
  for (const name of Object.keys(deps)) {
    if (!allowSet.has(name)) {
      errors.push(`运行时依赖 ${name} 不在白名单 [${allow.join(', ')}]：新增运行时依赖要先改 scripts/repo-shape.mjs 与分层规则`);
    }
  }
  return errors;
}

export function evaluateForbiddenTestDeps(deps = {}) {
  return Object.keys(deps)
    .filter((name) => FORBIDDEN_DEV_DEPS.includes(name))
    .map((name) => `devDependencies 出现测试框架 ${name}：本仓测试零依赖，只用 node:test + node:assert`);
}

/** 单文件判据：测试文件必须只从 node:test 取测试 API */
export function evaluateTestImports(relPath, text) {
  const errors = [];
  if (/\bfrom ['"](vitest|@jest\/globals|mocha|chai|sinon|ava|tap)['"]/.test(text)) {
    errors.push(`${relPath}：测试文件只许 node:test + node:assert，禁引第三方测试/断言库`);
  }
  if (!/\bfrom ['"]node:test['"]/.test(text) && !/\bimport ['"]node:test['"]/.test(text)) {
    errors.push(`${relPath}：测试文件必须从 node:test 取 test/describe`);
  }
  return errors;
}

export function listTestFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) listTestFiles(abs, out);
    else if (/\.test\.tsx?$/.test(entry.name)) out.push(abs);
  }
  return out;
}

/** 只统计 git 跟踪的根条目：构建产物、本地临时文件不算「仓库形状」 */
export function listTrackedRootEntries(root = ROOT) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return [...new Set(out.split('\0').filter((p) => p && !p.includes('/')).map((p) => p.trim()).filter(Boolean))];
}

export function checkRepoShape(root = ROOT) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const errors = [];
  const trackedRoot = listTrackedRootEntries(root);
  errors.push(...evaluateRootEntries(trackedRoot));
  errors.push(...evaluateRuntimeDeps(pkg.dependencies ?? {}));
  errors.push(...evaluateForbiddenTestDeps(pkg.devDependencies ?? {}));
  errors.push(
    ...evaluateArchitecturePurity(
      readdirSync(join(root, 'docs/architecture')).filter((n) => n.endsWith('.md')),
    ),
  );
  for (const abs of listTestFiles(join(root, 'src'))) {
    const rel = posix.join(...abs.slice(root.length + 1).split(/[\\/]/));
    errors.push(...evaluateTestImports(rel, readFileSync(abs, 'utf8')));
  }
  return { errors, trackedRoot };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const r = checkRepoShape();
  for (const e of r.errors) console.error('error ' + e);
  console.log(`repo-shape: 根条目 ${r.trackedRoot.length} / 允许 ${ROOT_ALLOWLIST.length}；` + (r.errors.length ? `${r.errors.length} error` : 'OK'));
  process.exit(r.errors.length ? 1 : 0);
}
