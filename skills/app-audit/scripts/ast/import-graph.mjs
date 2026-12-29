#!/usr/bin/env node
// Monorepo import graph analyzer:
// - dead files (0 production importers) & cascade-dead files (unreachable from entrypoints);
// - unresolved imports, including gitignored targets that break clean clones;
// - file-level and package-level circular dependencies, cross-package edges, and import hubs.
// Usage: node import-graph.mjs [--root .] [--package name=dir]... [--entry file]... [--limit 300] [--include-tests] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs, resolveRoot, gitFiles, readText, isIgnoredByGit, markdownTable, isMain, fail,
  SOURCE_FILE, EXCLUDED_DIR, TEST_FILE,
} from './lib.mjs';

const SUFFIXES = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.web.tsx', '.web.js', '.native.js',
  '/index.js', '/index.jsx', '/index.ts', '/index.tsx'];
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+|\b(?:jest|vi)\.mock\(\s*)['"]([^'"\n]+)['"]/g;
const CONFIG_FILE = /(^|\/)[^/]*\.config\.[cm]?[jt]s$|(^|\/)\.?(babel|metro|jest|vitest|vite|eslint|postcss|tailwind|playwright|prettier)[^/]*\.[cm]?[jt]s$/;
const ASSET_SPEC = /\.(css|scss|json|png|jpe?g|gif|webp|svg|ttf|woff2?|mp3|mp4|html|md)$/i;
const ALWAYS_ROOT = /(^|\/)(scripts|bin|public)\//;
const ENTRY_NAMES = ['index', 'App', 'src/main', 'src/index'];
const ENTRY_EXTS = ['.js', '.jsx', '.ts', '.tsx'];

export function analyzeImports(root, { packages = [], entries = [], includeTests = false } = {}) {
  const files = gitFiles(root, { untracked: true })
    .filter((f) => SOURCE_FILE.test(f) && !EXCLUDED_DIR.test(f) && !f.endsWith('.d.ts'));
  const fileSet = new Set(files);
  const workspaces = loadWorkspaces(root);
  const graph = buildGraph(root, files, makeResolver(fileSet, aliasMap(workspaces)));
  const labelOf = makeLabeler(workspaces, packages.map(parsePackage(root)));
  const starts = new Set([...detectEntries(root, workspaces, fileSet), ...entries, ...files.filter(isRoot)]);
  return {
    files: files.length,
    entries: [...starts].filter((f) => fileSet.has(f) && !isRoot(f)).sort(),
    ...deadFiles(files, graph.edges, starts, labelOf),
    unresolved: diagnoseAll(root, graph.unresolved.filter((u) => includeTests || !TEST_FILE.test(u.from))),
    fileCycles: stronglyConnected(files.filter(isProd), (f) => [...graph.edges.get(f)].filter(isProd)),
    ...packageView(files, graph, labelOf),
    hubs: hubs(files, graph.edges),
  };
}

function isProd(file) {
  return !TEST_FILE.test(file);
}

function isRoot(file) {
  return CONFIG_FILE.test(file) || ALWAYS_ROOT.test(file);
}

function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function loadWorkspaces(root) {
  const rootPkg = readJson(path.join(root, 'package.json')) || {};
  const patterns = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : rootPkg.workspaces?.packages || [];
  return patterns.flatMap((p) => expandPattern(root, p.replace(/\/$/, '')))
    .map((dir) => ({ dir, pkg: readJson(path.join(root, dir, 'package.json')) || {} }));
}

function expandPattern(root, pattern) {
  const hasPkg = (dir) => fs.existsSync(path.join(root, dir, 'package.json'));
  if (!pattern.endsWith('/*')) return hasPkg(pattern) ? [pattern] : [];
  const base = pattern.slice(0, -2);
  if (!fs.existsSync(path.join(root, base))) return [];
  return fs.readdirSync(path.join(root, base)).map((d) => `${base}/${d}`).filter(hasPkg);
}

function aliasMap(workspaces) {
  const map = {};
  for (const { dir, pkg } of workspaces) {
    if (pkg.name) map[pkg.name] = { dir, exportsMap: typeof pkg.exports === 'object' ? pkg.exports : null, main: pkg.main };
  }
  return map;
}

function makeResolver(fileSet, aliases) {
  const names = Object.keys(aliases).sort((a, b) => b.length - a.length);
  const firstExisting = (base) => SUFFIXES.map((s) => path.posix.normalize(base + s)).find((p) => fileSet.has(p));
  return (spec, from) => {
    if (spec.startsWith('.')) {
      const base = path.posix.join(path.posix.dirname(from), spec);
      return { kind: 'relative', base, target: firstExisting(base) };
    }
    const name = names.find((n) => spec === n || spec.startsWith(`${n}/`));
    if (!name) return null;
    const base = aliasBase(aliases[name], spec, name);
    return { kind: 'alias', base, target: firstExisting(base) };
  };
}

function aliasBase({ dir, exportsMap, main }, spec, name) {
  const sub = spec === name ? '.' : `./${spec.slice(name.length + 1)}`;
  const entry = exportsMap?.[sub];
  const target = typeof entry === 'string' ? entry : entry?.import || entry?.default || entry?.require;
  return path.posix.join(dir, target || (sub === '.' ? main || './index.js' : sub));
}

function buildGraph(root, files, resolve) {
  const edges = new Map(files.map((f) => [f, new Set()]));
  const viaAlias = new Set();
  const unresolved = [];
  for (const from of files) {
    const text = stripComments(readText(path.join(root, from)) || '');
    for (const match of text.matchAll(SPECIFIER)) {
      const res = resolve(match[1], from);
      if (!res) continue;
      if (!res.target) {
        if (!isExistingAsset(root, match[1], res.base)) unresolved.push({ from, spec: match[1], base: res.base });
      } else if (res.target !== from) {
        edges.get(from).add(res.target);
        if (res.kind === 'alias') viaAlias.add(`${from}\0${res.target}`);
      }
    }
  }
  return { edges, viaAlias, unresolved };
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function isExistingAsset(root, spec, base) {
  return ASSET_SPEC.test(spec) && fs.existsSync(path.join(root, base)) && !isIgnoredByGit(root, base);
}

function parsePackage(root) {
  return (value) => {
    const [label, dir] = value.split('=');
    if (!label || !dir) fail(`--package expects name=dir (got "${value}")`);
    if (!fs.existsSync(path.join(root, dir))) fail(`--package: directory not found "${dir}"`);
    return { label, dir: dir.replace(/\/$/, '') };
  };
}

function makeLabeler(workspaces, extras) {
  const all = [...extras, ...workspaces.map((w) => ({ label: w.dir, dir: w.dir }))]
    .sort((a, b) => b.dir.length - a.dir.length);
  return (file) => all.find((p) => file.startsWith(`${p.dir}/`))?.label || '(root)';
}

function detectEntries(root, workspaces, fileSet) {
  const found = new Set();
  const add = (p) => {
    const norm = path.posix.normalize(String(p || '').replace(/^\.\//, ''));
    if (fileSet.has(norm)) found.add(norm);
  };
  const targets = workspaces.length > 0
    ? workspaces
    : [{ dir: '.', pkg: readJson(path.join(root, 'package.json')) || {} }];
  for (const { dir, pkg } of targets) {
    const joinDir = (sub) => (dir === '.' ? sub : path.posix.join(dir, sub));
    if (typeof pkg.main === 'string' && !pkg.exports) add(joinDir(pkg.main));
    if (typeof pkg.module === 'string' && !pkg.exports) add(joinDir(pkg.module));
    if (typeof pkg.bin === 'string') add(joinDir(pkg.bin));
    else if (pkg.bin && typeof pkg.bin === 'object') for (const v of Object.values(pkg.bin)) if (typeof v === 'string') add(joinDir(v));
    for (const name of ENTRY_NAMES) for (const ext of ENTRY_EXTS) add(joinDir(`${name}${ext}`));
    const html = readText(path.join(root, dir === '.' ? '' : dir, 'index.html')) || '';
    for (const m of html.matchAll(/<script[^>]+src=["']\/?([^"']+)["']/g)) add(joinDir(m[1]));
  }
  return found;
}

function reachableFrom(starts, edges) {
  const seen = new Set();
  const stack = [...starts].filter((f) => edges.has(f) && isProd(f));
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const next of edges.get(file)) if (!seen.has(next)) stack.push(next);
  }
  return seen;
}

function deadFiles(files, edges, starts, labelOf) {
  const prodImporters = new Map(files.map((f) => [f, 0]));
  const testImporters = new Map(files.map((f) => [f, 0]));
  for (const [from, targets] of edges) {
    const counter = isProd(from) ? prodImporters : testImporters;
    for (const t of targets) counter.set(t, counter.get(t) + 1);
  }
  const reached = reachableFrom(starts, edges);
  const candidates = files.filter((f) => isProd(f) && !starts.has(f));
  const dead = candidates.filter((f) => prodImporters.get(f) === 0);
  const cascade = candidates.filter((f) => prodImporters.get(f) > 0 && !reached.has(f));
  const tag = (f) => ({ file: f, package: labelOf(f), testOnly: testImporters.get(f) > 0 });
  return { dead: dead.map(tag), cascade: cascade.map(tag) };
}

function diagnoseAll(root, unresolved) {
  return unresolved.map((u) => ({ ...u, diagnosis: diagnose(root, u.base) }));
}

function diagnose(root, base) {
  const onDisk = [...SUFFIXES, '.json'].map((s) => path.posix.normalize(base + s))
    .find((p) => fs.existsSync(path.join(root, p)) && fs.statSync(path.join(root, p)).isFile());
  if (!onDisk) return 'not found';
  if (isIgnoredByGit(root, onDisk)) return `gitignored (${onDisk})`;
  if (!SOURCE_FILE.test(onDisk)) return `resolves to non-source file (${onDisk})`;
  return `outside graph (${onDisk})`;
}

/** Strongly connected components of size > 1 (Tarjan's algorithm). */
export function stronglyConnected(nodes, neighbors) {
  let counter = 0;
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  const visit = (v) => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of neighbors(v)) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) !== index.get(v)) return;
    const component = [];
    let w;
    do {
      w = stack.pop();
      onStack.delete(w);
      component.push(w);
    } while (w !== v);
    if (component.length > 1) cycles.push(component.sort());
  };
  for (const v of nodes) if (!index.has(v)) visit(v);
  return cycles;
}

function packageView(files, graph, labelOf) {
  const pairs = new Map();
  const packageEdges = new Map();
  for (const from of files.filter(isProd)) {
    for (const to of graph.edges.get(from)) {
      const a = labelOf(from);
      const b = labelOf(to);
      if (a === b || !isProd(to)) continue;
      const key = `${a} -> ${b}`;
      const entry = pairs.get(key) || { from: a, to: b, total: 0, alias: 0 };
      entry.total += 1;
      if (graph.viaAlias.has(`${from}\0${to}`)) entry.alias += 1;
      pairs.set(key, entry);
      packageEdges.set(a, (packageEdges.get(a) || new Set()).add(b));
    }
  }
  const labels = [...new Set([...packageEdges.keys(), ...[...packageEdges.values()].flatMap((s) => [...s])])];
  return {
    packageEdges: [...pairs.values()].sort((x, y) => y.total - x.total),
    packageCycles: stronglyConnected(labels, (l) => [...(packageEdges.get(l) || [])]),
  };
}

function hubs(files, edges, limit = 15) {
  const counts = new Map();
  for (const from of files.filter(isProd)) for (const to of edges.get(from)) counts.set(to, (counts.get(to) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([file, importers]) => ({ file, importers }));
}

function listByPackage(items, limit) {
  const groups = new Map();
  for (const item of items) groups.set(item.package, [...(groups.get(item.package) || []), item]);
  const lines = [];
  for (const [label, group] of [...groups.entries()].sort()) {
    lines.push(`- **${label}** (${group.length}):`);
    for (const item of group.slice(0, limit)) lines.push(`  - \`${item.file}\`${item.testOnly ? ' (imported by tests only)' : ''}`);
  }
  return lines.join('\n') || 'None ✅';
}

function print(result, limit) {
  console.log(`## Import Graph (${result.files} source files)\n`);
  console.log(`- **Detected entrypoints**: ${result.entries.map((f) => `\`${f}\``).join(', ') || 'none (use --entry)'}\n`);
  console.log(`### A. Dead Files (${result.dead.length})\n\n${listByPackage(result.dead, limit)}\n`);
  console.log(`### B. Cascade Dead Files (${result.cascade.length})\n\n${listByPackage(result.cascade, limit)}\n`);
  const unresolved = result.unresolved.slice(0, limit).map((u) => `- \`${u.from}\` -> \`${u.spec}\`: ${u.diagnosis}`);
  console.log(`### C. Unresolved Imports (${result.unresolved.length})\n\n${unresolved.join('\n') || 'None ✅'}\n`);
  const cycles = result.fileCycles.map((c) => `- ${c.map((f) => `\`${f}\``).join(' <-> ')}`);
  console.log(`### D. File Cycles (${result.fileCycles.length})\n\n${cycles.join('\n') || 'None ✅'}\n`);
  const pkgCycles = result.packageCycles.map((c) => `- ${c.join(' <-> ')}`);
  console.log(`### E. Package Cycles (${result.packageCycles.length})\n\n${pkgCycles.join('\n') || 'None ✅'}\n`);
  const rows = result.packageEdges.map((e) => [`**${e.from} -> ${e.to}**`, e.total, e.alias, e.total - e.alias]);
  console.log(`### F. Package Edges\n\n${markdownTable(['From -> To', 'Total', 'Via Alias', 'Via Relative Path'], rows, ['l', 'r', 'r', 'r'])}\n`);
  const hubRows = result.hubs.map((h) => [`\`${h.file}\``, h.importers]);
  console.log(`### G. Most Imported Files\n\n${markdownTable(['File', 'Importers'], hubRows, ['l', 'r'])}`);
}

if (isMain(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2), {
      root: { type: 'string', default: '.' },
      package: { type: 'list' },
      entry: { type: 'list' },
      limit: { type: 'number', default: 300 },
      'include-tests': { type: 'boolean', default: false },
      json: { type: 'string', default: null },
    });
    const result = analyzeImports(resolveRoot(options.root), {
      packages: options.package, entries: options.entry, includeTests: options['include-tests'],
    });
    if (options.json) fs.writeFileSync(options.json, JSON.stringify(result, null, 2));
    print(result, options.limit);
  } catch (err) {
    fail(err.message);
  }
}
