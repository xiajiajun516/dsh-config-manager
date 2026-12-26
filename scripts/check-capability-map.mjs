#!/usr/bin/env node
// 校验 docs/architecture/capability-map.yaml：
// 1. YAML 可解析且每项含 id/paths/exports；
// 2. 声明的每个文件路径真实存在；
// 3. 声明的每个导出符号在对应文件中真实存在。
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';

export function checkCapabilityMap(root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const mapRel = 'docs/architecture/capability-map.yaml';
  const mapPath = join(root, mapRel);
  const errors = [];

  if (!existsSync(mapPath)) {
    return { count: 0, errors: [`缺少基础能力地图：${mapRel}`] };
  }

  let parsed;
  try {
    parsed = loadYaml(readFileSync(mapPath, 'utf8'));
  } catch (err) {
    return { count: 0, errors: [`${mapRel} YAML 解析失败：${err instanceof Error ? err.message : String(err)}`] };
  }

  const caps = parsed && typeof parsed === 'object' ? parsed.capabilities : null;
  if (!Array.isArray(caps) || caps.length === 0) {
    return { count: 0, errors: [`${mapRel} 缺少非空的 capabilities 列表`] };
  }

  const seenIds = new Set();
  for (const cap of caps) {
    const id = cap?.id;
    if (!id || typeof id !== 'string') {
      errors.push(`${mapRel} 存在缺少 id 的条目`);
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`${mapRel} 存在重复的 capability id：${id}`);
    }
    seenIds.add(id);

    const paths = Array.isArray(cap.paths) ? cap.paths : [];
    const exportsList = Array.isArray(cap.exports) ? cap.exports : [];
    if (paths.length === 0) {
      errors.push(`${mapRel} [${id}] 缺少 paths`);
      continue;
    }

    const fileContents = [];
    for (const rel of paths) {
      const abs = join(root, rel);
      if (!existsSync(abs)) {
        errors.push(`${mapRel} [${id}] 指向不存在的文件：${rel}`);
      } else {
        fileContents.push(readFileSync(abs, 'utf8'));
      }
    }

    const combined = fileContents.join('\n');
    for (const sym of exportsList) {
      const esc = String(sym).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const exportRe = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class|type|interface|enum)\\s+${esc}\\b`);
      if (!exportRe.test(combined)) {
        errors.push(`${mapRel} [${id}] 声明的导出符号 \`${sym}\` 未在 ${paths.join(', ')} 中找到`);
      }
    }
  }

  return { count: caps.length, errors };
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const res = checkCapabilityMap();
  for (const e of res.errors) console.error('error ' + e);
  console.log(`check-capability-map: ${res.count} capabilities; ${res.errors.length ? `${res.errors.length} error` : 'OK'}`);
  process.exit(res.errors.length ? 1 : 0);
}
