#!/usr/bin/env node
// 反向守卫：禁止把「已经由代码/测试钉住的事实」写回指令文档。
//
// 由来（2026-12-12 审计）：AGENTS.md 与 docs/architecture/*-rules.md 里大量条目是
// 对已有断言的复述（路由条数、工具个数、依赖清单、白名单…）。复述只会漂移：
// 代码改了、测试红了、文档还写着旧数。这类内容一律删，判据留在机制里。
//
// 本脚本就是那个「失败模式」的固化：一旦有人把复述写回，CI 直接红，
// 并把「该去哪个机制看」写进报错。
//
// 用法：node scripts/check-prose-duplication.mjs [--json]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 被扫描的「指令层」文档：agent 必读、体量直接吃上下文的那种 */
const RULE_TARGETS = [
  'AGENTS.md',
  ...['client-ui', 'profiles-and-packaging', 'recovery', 'sessions-import-export', 'sync', 'testing'].map(
    (n) => `docs/architecture/${n}-rules.md`,
  ),
];

/** 技能同样是「指令层」：它们进 agent 的上下文，也一样会写成第二份真相 */
function discoveredSkillTargets(root = ROOT) {
  const dir = join(root, '.dsh/skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => !n.startsWith('.'))
    .map((n) => `.dsh/skills/${n}/SKILL.md`)
    .filter((rel) => existsSync(join(root, rel)));
}

export const PROSE_TARGETS = [...RULE_TARGETS, ...discoveredSkillTargets()];

/**
 * 每条规则 = 一段「不该出现的复述」+ 它真正的家。
 * pattern 只匹配**陈述性复述**；带 `pointer` 味道的写法（「见 xxx.test.ts」）不会被误伤。
 */
export const RULES = [
  {
    id: 'route-count',
    pattern: /(\d{1,3}\s*条[^\n]{0,20}路由|路由[^\n]{0,20}\b\d{1,3}\s*条|(合计|共)\s*\d{1,3}\s*条)/,
    mechanism: 'tests/route/route-parity.test.ts + tests/route/route-fence.test.ts',
    why: '路由条数与「钉住 / 拆出」的分布由测试快照逐条钉住，写进文档只会漂移',
  },
  {
    id: 'model-tool-count',
    pattern: /\b\d+\s*个(模型)?工具|工具面[^\n]{0,8}\d+\s*个/,
    mechanism: 'src/core/model-tools.test.ts',
    why: '工具个数由注册测试断言，文档写数字等于第二份真相',
  },
  {
    id: 'runtime-deps',
    pattern: /运行时依赖(仅|只有)\s*`?js-yaml/,
    mechanism: 'scripts/repo-shape.mjs（RUNTIME_DEP_ALLOWLIST）',
    why: '运行时依赖白名单是代码里的数组，失败信息自己会说该改哪',
  },
  {
    id: 'root-clean',
    pattern: /根目录(只放|只允许|整洁)/,
    mechanism: 'scripts/repo-shape.mjs（ROOT_ALLOWLIST）',
    why: '根条目由 git 跟踪清单比对，不需要口头约定',
  },
  {
    id: 'persist-whitelist',
    pattern: /toPersistedState\(\)[^\n]{0,20}白名单/,
    mechanism: 'src/client/run-store.test.ts',
    why: '落盘白名单是默认拒绝的代码路径，测试覆盖「新字段不放行即不落盘」',
  },
  {
    id: 'container-kind',
    pattern: /备份形态单一来源/,
    mechanism: 'src/security/container-kind.test.ts',
    why: '形态判定只有 container-kind.ts 一处，测试钉住 zip/encrypted 两态',
  },
  {
    id: 'secret-case',
    pattern: /bearer[^\n]{0,24}大小写不敏感/,
    mechanism: 'src/security/secret-scanner.test.ts（大小写边界回归护栏）',
    why: '大小写口径是正则的标志位，测试逐条钉住；文字说明改不动正则',
  },
  {
    id: 'ts-import-shape',
    pattern: /import[^\n]{0,10}均带\s*`?\.ts|强制\s*`?import type`?/,
    mechanism: 'tsconfig.json（NodeNext + verbatimModuleSyntax + allowImportingTsExtensions）',
    why: '扩展名与 type-only import 由编译器强制，越界即 typecheck 红',
  },
  {
    id: 'client-no-node',
    pattern: /client[^\n]{0,16}禁\s*import\s*Node\s*模块/,
    mechanism: 'config/dependency-cruiser.cjs（client-no-node）',
    why: '跨端依赖方向由 dependency-cruiser 的 client-no-node 规则裁决',
  },
  {
    id: 'route-kit',
    pattern: /路由(统一|只)(许)?经\s*`?endpoint\(\)`?/,
    mechanism: 'tests/route/route-fence.test.ts',
    why: '「每条宿主路由都出自 kit」是测试断言，不是君子协定',
  },
];

export function scanText(relPath, text, rules = RULES) {
  const errors = [];
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  lines.forEach((line, i) => {
    for (const rule of rules) {
      if (rule.pattern.test(line)) {
        errors.push(
          `${relPath}:${i + 1} 复述了机制已拥有的结论（${rule.id}）：${rule.why}；判据在 ${rule.mechanism}，删除这行文字`,
        );
      }
    }
  });
  return errors;
}

export function checkProseDuplication(root = ROOT, targets = PROSE_TARGETS) {
  const errors = [];
  const scanned = [];
  for (const rel of targets) {
    let text;
    try {
      text = readFileSync(join(root, rel), 'utf8');
    } catch {
      errors.push(`${rel} 不存在：PROSE_TARGETS 里的文件被删了要同步本脚本`);
      continue;
    }
    scanned.push(rel);
    errors.push(...scanText(rel, text));
  }
  // 域规则文档必须被 AGENTS.md 收录，否则它既不在必读表里也不会被扫到
  const archDir = join(root, 'docs/architecture');
  for (const f of readdirSync(archDir).filter((n) => n.endsWith('-rules.md'))) {
    if (!targets.includes(`docs/architecture/${f}`)) {
      errors.push(`docs/architecture/${f} 未进 PROSE_TARGETS：新域规则文档必须同时登记到扫描表`);
    }
  }
  errors.push(...checkSectionRefs(root));
  errors.push(...checkArchLineRefs(root).errors);
  return { errors, scanned };
}

/** 活架构文档中 `file:line` 引用总数上限（棘轮只许下调，不许上调）。 */
export const MAX_ARCH_LINE_REFS = 300;
const ARCH_LINE_REF_RE = /\b[A-Za-z0-9_./-]+\.(?:ts|tsx|mjs|cjs):\d+(?:[-–]\d+)?\b/g;

/**
 * 活架构文档（`docs/architecture/**`、`DEVELOPERS.md`、`DESIGN.md`、`AGENTS.md`）
 * 禁止新增 `file:line` 引用（行号只在写下那一刻准，应改用 `file` + 符号名）。
 */
export function checkArchLineRefs(root = ROOT, ceiling = MAX_ARCH_LINE_REFS) {
  const targets = [];
  const archDir = join(root, 'docs/architecture');
  if (existsSync(archDir)) {
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const abs = join(dir, e.name);
        if (e.isDirectory()) walk(abs);
        else if (e.name.endsWith('.md')) targets.push(abs);
      }
    };
    walk(archDir);
  }
  for (const name of ['DEVELOPERS.md', 'DESIGN.md', 'AGENTS.md']) {
    const abs = join(root, name);
    if (existsSync(abs)) targets.push(abs);
  }
  let count = 0;
  for (const abs of targets) {
    const text = readFileSync(abs, 'utf8');
    const matches = text.match(ARCH_LINE_REF_RE);
    if (matches) count += matches.length;
  }
  const errors = [];
  if (count > ceiling) {
    errors.push(
      `活架构文档 file:line 引用数为 ${count}，超过棘轮上限 ${ceiling}：请改用「文件路径 + 符号名」并下调 MAX_ARCH_LINE_REFS（scripts/check-prose-duplication.mjs）`,
    );
  }
  return { count, errors };
}

/**
 * 章节指针漂移守卫：文档里写 `AGENTS.md「某节」` 时，那一节必须真的存在。
 * 由来：`architecture-guardrails.md` 曾长期指向「架构与代码基线」改名前的「架构与路由」节，
 * 谁都读不到，也没人发现——这类漂移只能靠机检。
 */
export function checkSectionRefs(root = ROOT) {
  const agentsPath = join(root, 'AGENTS.md');
  if (!existsSyncRoot(agentsPath)) return [];
  const headings = new Set(
    readFileSync(agentsPath, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('## '))
      .map((l) => l.slice(3).trim()),
  );
  const errors = [];
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const abs = join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.name.endsWith('.md')) files.push(abs);
    }
  };
  walk(join(root, 'docs'));
  for (const abs of files) {
    const rel = abs.slice(root.length + 1).replace(/\\/g, '/');
    const text = readFileSync(abs, 'utf8');
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/AGENTS\.md[「"]([^」"]+)[」"]\s*节/g)) {
        if (!headings.has(m[1].trim())) {
          errors.push(
            `${rel}:${i + 1} 指向 AGENTS.md「${m[1]}」节，但该文件没有这一节（现有：${[...headings].join(' / ')}）`,
          );
        }
      }
    });
  }
  return errors;
}

function existsSyncRoot(p) {
  try {
    readFileSync(p);
    return true;
  } catch {
    return false;
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const r = checkProseDuplication();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    for (const e of r.errors) console.error('error ' + e);
    console.log(`prose-duplication: 扫 ${r.scanned.length} 份 / ${RULES.length} 条规则；` + (r.errors.length ? `${r.errors.length} error` : 'OK'));
  }
  process.exit(r.errors.length ? 1 : 0);
}
