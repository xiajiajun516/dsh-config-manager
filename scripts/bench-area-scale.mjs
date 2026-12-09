#!/usr/bin/env node
/**
 * P2-11 / F4-16：插件数据区域规模压测探针（先实测 P50/P95/P99 与堆增量，再定上限常量）。
 *
 * 运行：node scripts/bench-area-scale.mjs
 */
import { performance } from 'node:perf_hooks';
import {
  areasForSection,
  convergeOwners,
  parentDeductions,
  parseDeclaredAreas,
} from '../src/core/plugin-data-registry.ts';

function buildManifest(pkgName, count) {
  const dataDirs = [];
  let currentGroup = null;
  for (let i = 0; i < count; i += 1) {
    if (i % 5 === 0) {
      currentGroup = { path: `.${pkgName}/g-${i}`, id: `g-${i}`, role: 'config' };
      dataDirs.push(currentGroup);
    } else if (currentGroup !== null) {
      if (currentGroup.children === undefined) currentGroup.children = [];
      currentGroup.children.push({ path: `sub-${i}`, role: i % 5 === 4 ? 'cache' : 'assets' });
    }
  }
  return { name: pkgName, dsh: { dataDirs } };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function measureScale(totalAreas, perPkg = 20, iterations = 12) {
  const pkgCount = Math.max(1, Math.ceil(totalAreas / perPkg));
  const manifests = [];
  for (let p = 0; p < pkgCount; p += 1) {
    const n = p === pkgCount - 1 ? totalAreas - p * perPkg : perPkg;
    manifests.push([`pkg-${p}`, buildManifest(`pkg-${p}`, Math.max(1, n))]);
  }

  // 预热
  for (let w = 0; w < 2; w += 1) {
    const sources = manifests.map(([name, m]) => parseDeclaredAreas(name, m).source).filter(Boolean);
    const converged = convergeOwners(sources);
    parentDeductions(converged.kept);
    areasForSection(converged.kept, 'pluginData');
  }

  const samples = [];
  const memBefore = process.memoryUsage().heapUsed;
  for (let it = 0; it < iterations; it += 1) {
    const t0 = performance.now();
    const sources = manifests.map(([name, m]) => parseDeclaredAreas(name, m).source).filter(Boolean);
    const converged = convergeOwners(sources);
    parentDeductions(converged.kept);
    areasForSection(converged.kept, 'pluginData');
    samples.push(performance.now() - t0);
  }
  const memDeltaKiB = Math.round((process.memoryUsage().heapUsed - memBefore) / 1024);
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    totalAreas,
    p50Ms: Number(percentile(sorted, 0.5).toFixed(2)),
    p95Ms: Number(percentile(sorted, 0.95).toFixed(2)),
    p99Ms: Number(percentile(sorted, 0.99).toFixed(2)),
    memDeltaKiB,
  };
}

const scales = [10, 50, 100, 200, 500, 1000];
const rows = scales.map((n) => measureScale(n));
process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
