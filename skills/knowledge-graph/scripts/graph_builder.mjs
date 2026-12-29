// Clean-room structural knowledge graph builder & query engine (Apache-2.0, Node >= 18, zero deps).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gitFiles, readText, countLines, SOURCE_FILE, EXCLUDED_DIR, TEST_FILE } from '../../app-audit/scripts/ast/lib.mjs';
import { analyzeImports, stronglyConnected } from '../../app-audit/scripts/ast/import-graph.mjs';
import { findClientWrites } from '../../app-audit/scripts/ast/data-writes.mjs';
import { POLYGLOT_FILE, POLYGLOT_TEST_FILE, extractPolyglotSource, resolvePolyglotImport } from './lang_extractors.mjs';
import { SCHEMA_VERSION, assertRealpathWithinRoot, atomicWriteFileSync, isSafeRepoFile } from './path_guard.mjs';
import { extractSecuritySignals } from './security_signals.mjs';

const CODE_EXT = /\.(?:[cm]?[jt]sx?|py|sh|go|rs|java|kt|swift|dart|c|cpp|h|hpp|vue|svelte)$/;
const TRACKED_EXT = (f) => CODE_EXT.test(f) || /\.(?:rules|sql|md)$/i.test(f) || /(?:^|\/)(?:package|\.quality-engine)\.json$/.test(f);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage']);
const SERVER_RE = /(^|\/)(functions|server|api|scripts)\//;
const SPEC_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+|\b(?:jest|vi)\.mock\(\s*)['"]([^'"\n]+)['"]/g;
const SUFFIXES = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '/index.js', '/index.jsx', '/index.ts', '/index.tsx'];
const SCHEMA_RE = /\bz\.(?:object|string|number|array|enum|union|record)\b|\b(?:schema|validator|payloadSchema|bodySchema|querySchema|inputSchema)\.(?:safeParse|parse)\s*\(|\bJoi\.|\byup\.|\bajv\b|\bvalidate(?:Schema|Input|Payload|Request|Body)?\b/;
const AUTH_RE = /\b(?:verifyIdToken|requireRole|hasRole|requireAuth|isAuthenticated|verifySignature|verifyHmac|checkAuth|getAuth|req\.user|context\.auth|request\.auth)\b/i;
const TX_RE = /\brunTransaction\s*\(|\.\$?transaction\s*\(|\bwithTransaction\s*\(|\bBEGIN\b/;
const FIN_RE = /wallets?|payments?|transactions?|payouts?|ledger|refunds?|billing|promos?|promoCodes?|coupons?|escrows?|invoices?|balances?/i;
const SENS_RE = /users?|accounts?|kyc|admin|roles?|secrets?|tokens?|orders?|supportEscalations?|chatThreads?/i;
const WRITE_RE = /\b(?:updateDoc|setDoc|addDoc|deleteDoc)\s*\(|\b(?:batch|transaction|tx)\.(?:set|update|delete)\s*\(|\.(?:update|set|add|insert|upsert|delete)\s*\(\s*\{|\.delete\s*\(\s*\)/;
const COL_HINTS = [/\bcollection\s*\(\s*[\w.()]+\s*,\s*['"]([\w-]+)['"]/, /\bdoc\s*\(\s*[\w.()]+\s*,\s*['"]([\w-]+)['"]/, /\.collection\s*\(\s*['"]([\w-]+)['"]/, /\.from\s*\(\s*['"]([\w-]+)['"]/];
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'are', 'not', 'use', 'via', 'all', 'can', 'will', 'how', 'when', 'what', 'where', 'each', 'only', 'per', 'new', 'non', 'code', 'api', 'app', 'file']);
const ROLE_RE = /\b(admin|user|owner|moderator|operator|customer|driver|seller|buyer|merchant|agent|support|auditor|viewer|developer)\b/gi;
const KW_CALL = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'import', 'export', 'require', 'new', 'super', 'await', 'async', 'class', 'Math', 'Object', 'Array', 'JSON', 'Date', 'Map', 'Set', 'RegExp', 'Error', 'Promise', 'Number', 'String', 'Boolean', 'console', 'parseInt', 'parseFloat']);
const posix = (p) => p.split(path.sep).join('/').replace(/^\.\//, '');
const sha256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
function stripComments(t) {
  let out = '';
  let i = 0;
  let q = null;
  while (i < t.length) {
    const ch = t[i];
    const nx = t[i + 1];
    if (q) {
      out += ch;
      if (ch === '\\' && i + 1 < t.length) { out += nx; i += 2; continue; }
      if (ch === q) q = null;
      i += 1;
      continue;
    }
    if (ch === '/' && nx === '/') {
      while (i < t.length && t[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && nx === '*') {
      i += 2;
      while (i < t.length && !(t[i] === '*' && t[i + 1] === '/')) {
        if (t[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') q = ch;
    out += ch;
    i += 1;
  }
  return out;
}
const isGit = (r) => fs.existsSync(path.join(r, '.git'));
const isRules = (f) => /(^|\/)(?:firestore|storage)\.rules$/.test(f);
const isTestPath = (f) => TEST_FILE.test(f) || POLYGLOT_TEST_FILE.test(f);
const byFreq = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
function walkFiles(root, ignore, dir = '', out = []) {
  for (const ent of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${ent.name}` : ent.name;
    if (rel === ignore || rel.startsWith(`${ignore}/`)) continue;
    if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name)) walkFiles(root, ignore, rel, out); }
    else if (ent.isFile()) out.push(rel);
  }
  return out;
}
function listFiles(root, knowledgeDirRel) {
  const ignore = posix(knowledgeDirRel).replace(/\/$/, '');
  let raw = null;
  try {
    raw = gitFiles(root, { untracked: true });
  } catch (err) {
    void err;
    raw = walkFiles(root, ignore);
  }
  const skip = (f) => f === ignore || f.startsWith(`${ignore}/`) || /(^|\/)(\.git|node_modules|dist|build|coverage)\//.test(f);
  return [...new Set(raw.map(posix))].filter((f) => f && !skip(f) && TRACKED_EXT(f)).sort();
}
function readHeadSha(root) {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; }
  catch (err) { void err; return null; }
}
function readJsonSafe(file) {
  const txt = readText(file);
  if (!txt) return null;
  try { return JSON.parse(txt); } catch (err) { void err; return null; }
}
export function computeRepoFingerprint(root, knowledgeDirRel = 'graphify-out') {
  const absRoot = path.resolve(root); const fileDigests = {}; const lines = [];
  for (const rel of listFiles(absRoot, knowledgeDirRel)) {
    const abs = path.join(absRoot, rel);
    if (!isSafeRepoFile(absRoot, abs)) continue;
    let buf = null;
    try { buf = fs.readFileSync(abs); } catch (err) { void err; continue; }
    fileDigests[rel] = sha256(buf); lines.push(`${rel}:${fileDigests[rel]}`);
  }
  return { headSha: readHeadSha(absRoot), treeDigest: sha256(lines.join('\n')), fileDigests };
}
function classifyModule(rel, text) {
  if (TEST_FILE.test(rel)) return 'test';
  if (/(^|\/)scripts\//.test(rel)) return 'script';
  if (/\.config\.[cm]?[jt]s$|(babel|metro|jest|vitest|vite|eslint|postcss|tailwind|prettier)[^/]*\.[cm]?[jt]s$/.test(rel)) return 'config';
  if (/(^|\/)(hooks\/|use[A-Z])/.test(rel)) return 'hook';
  if (/(^|\/)(pages|routes)\/|(^|\/)route\.[cm]?[jt]sx?$|\/api\/.+\.[cm]?[jt]s$/.test(rel)) return 'route';
  if (/\.[jt]sx$/.test(rel) || /(^|\/)components\//.test(rel)) return 'ui-component';
  if (/(^|\/)(services|server|functions|controllers|repositories|domain)\//.test(rel)) return 'service';
  return /(^|\/)(index|main|App|server)\.[cm]?[jt]sx?$/.test(rel) || /\b(?:onCall|onRequest)\s*\(/.test(text) ? 'entrypoint' : 'shared';
}
function extractSymbols(rel, lines) {
  const syms = []; const seen = new Set();
  const push = (name, line, symbolKind) => { if (name && !seen.has(name)) { seen.add(name); syms.push({ name, line, symbolKind }); } };
  lines.forEach((txt, i) => {
    const ln = i + 1; let m;
    if ((m = txt.match(/(?:export\s+const\s+)?(\w+)\s*=\s*(?:[\w.]+\.)?(?:onCall|onRequest)\s*\(/))) push(m[1], ln, 'endpoint');
    else if ((m = txt.match(/\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]/i))) push(`${m[1].toUpperCase()} ${m[2]}`, ln, 'endpoint');
    else if ((m = txt.match(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(/))) push(`${m[1]} ${path.posix.basename(path.posix.dirname(rel)) || '/'}`, ln, 'endpoint');
    else if ((m = txt.match(/(?:export\s+)?(?:default\s+)?class\s+(\w+)/))) push(m[1], ln, 'class');
    else if ((m = txt.match(/(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)\s*\(/)) || (m = txt.match(/export\s+(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/))) {
      push(m[1], ln, /^use[A-Z]/.test(m[1]) ? 'hook' : (/^[A-Z]/.test(m[1]) && /\.[jt]sx$/.test(rel) ? 'component' : 'function'));
    }
  });
  return syms;
}
function extractExports(text) {
  const out = new Set([...text.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+(\w+)/g)].map((m) => m[1]));
  for (const m of text.matchAll(/export\s*\{([^}]+)\}/g)) for (const p of m[1].split(',')) { const n = p.trim().split(/\s+as\s+/).pop()?.trim(); if (n && /^\w+$/.test(n)) out.add(n); }
  return [...out];
}
function extractCalls(lines) {
  const calls = new Map();
  lines.forEach((txt, i) => {
    if (/^\s*(?:\/\/|\*|import\b|export\b|function\b|class\b)/.test(txt)) return;
    for (const m of txt.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) if (!KW_CALL.has(m[1]) && !calls.has(m[1])) calls.set(m[1], i + 1);
  });
  return [...calls.entries()].slice(0, 60).map(([name, line]) => ({ name, line }));
}
function isInsideTx(lines, idx) {
  if (/\b(?:transaction|tx)\.(?:set|update|delete)\s*\(/.test(lines[idx] || '')) return true;
  let depth = 0;
  for (let i = idx; i >= Math.max(0, idx - 25); i -= 1) {
    if (TX_RE.test(lines[i]) && depth >= 0) return true;
    depth += (lines[i].match(/\{/g) || []).length - (lines[i].match(/\}/g) || []).length;
  }
  return false;
}
function scanWrites(rel, lines) {
  if (TEST_FILE.test(rel)) return [];
  const writes = []; const inServerCode = SERVER_RE.test(rel);
  lines.forEach((txt, i) => {
    if (!WRITE_RE.test(txt) || /^\s*(\/\/|\*|import\b)/.test(txt)) return;
    let col = '';
    for (let j = i; j >= Math.max(0, i - 10) && !col; j -= 1) for (const re of COL_HINTS) { const m = lines[j].match(re); if (m) { col = m[1]; break; } }
    if (col) writes.push({ collection: col, line: i + 1, atomic: isInsideTx(lines, i), inServerCode, code: txt.trim().slice(0, 120) });
  });
  return writes;
}
function extractSource(rel, text) {
  const clean = stripComments(text); const lines = text.split('\n'); const rawImports = [];
  lines.forEach((txt, i) => { if (!/^\s*(?:\/\/|\*)/.test(txt)) for (const m of txt.matchAll(SPEC_RE)) rawImports.push({ spec: m[1], line: i + 1 }); });
  const fx = (clean.match(/useEffect\s*\([\s\S]{0,400}return\s*(?:\(\s*\)\s*=>|function\b)/g) || []).length;
  const module = {
    id: `mod:${rel}`, type: 'module', label: rel, file: rel, kind: classifyModule(rel, clean),
    lines: countLines(text) || (text ? 1 : 0), hasEmptyCatch: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(clean),
    exports: extractExports(clean), hasSchemaValidation: SCHEMA_RE.test(clean), hasAuthGuard: AUTH_RE.test(clean), hasTransaction: TX_RE.test(clean),
    realtimeListeners: (clean.match(/\b(?:onSnapshot|addEventListener|setInterval)\s*\(/g) || []).length,
    cleanupDisposers: (clean.match(/\b(?:unsubscribe|removeEventListener|clearInterval)\b/g) || []).length + fx,
    interactiveControls: (text.match(/<(?:button|input|select|textarea|TouchableOpacity|Pressable|TextInput)\b|\bon(?:Click|Press)=/g) || []).length,
    a11yLabels: (text.match(/\b(?:aria-label|aria-labelledby|accessibilityLabel|accessibilityRole|htmlFor|role)=|<label\b/g) || []).length,
    ...extractSecuritySignals(rel, clean, TEST_FILE.test(rel)),
  };
  const writes = TEST_FILE.test(rel) ? [] : scanWrites(rel, lines);
  return { kind: 'source', module, symbols: extractSymbols(rel, clean.split('\n')), rawImports, calls: extractCalls(lines), writes };
}
function isPublicRule(body, verbsRe) {
  for (const m of body.matchAll(/\ballow\s+([^:]+):\s*if\s+([^;}]+)/g)) {
    if (!verbsRe.test(m[1])) continue;
    let expr = m[2].trim();
    while (expr.startsWith('(') && expr.endsWith(')')) expr = expr.slice(1, -1).trim();
    const branches = expr.split('||').map((b) => b.trim().replace(/^\(+|\)+$/g, '').trim());
    if (branches.some((b) => b === 'true')) return { pub: true, expr: m[2].trim() };
  }
  return { pub: false, expr: '' };
}
function extractRules(rel, text) {
  const rules = []; const stack = [];
  text.split('\n').forEach((line, i) => {
    const clean = line.replace(/\/\/.*$/, ''); const mm = clean.match(/\bmatch\s+(\/(?:[^\s{]|\{[^}]*\})+)/);
    if (mm) {
      const segs = mm[1].split('/').filter((s) => s && !/^\{.*\}$/.test(s) && !/^(?:databases|documents|b|o)$/.test(s));
      const col = segs.pop() || (/\{[^}]*=\*\*\}/.test(mm[1]) ? '*' : '');
      stack.push({ col, line: i + 1, depth: 0, body: [], open: false });
    }
    if (!stack.length) return;
    const top = stack[stack.length - 1];
    const braceText = mm ? clean.slice(mm.index + mm[0].length) : clean;
    if (!top.open && braceText.includes('{')) top.open = true;
    top.body.push(braceText); top.depth += (braceText.match(/\{/g) || []).length - (braceText.match(/\}/g) || []).length;
    while (stack.length && stack[stack.length - 1].open && stack[stack.length - 1].depth <= 0) {
      const blk = stack.pop(); if (!blk.col) continue;
      const body = blk.body.join(' ');
      const wr = isPublicRule(body, /\b(?:write|create|update|delete)\b/); const rd = isPublicRule(body, /\b(?:read|get|list)\b/);
      const allows = (body.match(/\ballow\s+[^;}]+/g) || []).join('; ').trim().slice(0, 180);
      rules.push({ id: `rule:${rel}#${blk.col}`, type: 'security_rule', label: `${blk.col} rule`, file: rel, line: blk.line, collection: blk.col, allowPublicWrite: wr.pub, allowPublicRead: rd.pub, expression: allows || wr.expr || rd.expr });
    }
  });
  return { kind: 'rules', rules };
}
function extractMarkdown(rel, text) {
  const docs = []; const lines = text.split('\n'); const seen = new Set(); let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { fence = !fence; return; }
    const m = !fence && line.match(/^(#{1,3})\s+(.+?)\s*$/); if (!m) return;
    const title = m[2].replace(/[#`]/g, '').trim(); const ctx = [title, ...lines.slice(i + 1, i + 4)].join(' ');
    const keywords = [...new Set((ctx.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) || []).filter((w) => !STOP.has(w)))].slice(0, 12);
    const roles = [...new Set((ctx.match(ROLE_RE) || []).map((r) => r.toLowerCase()))];
    let slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `sec-${i + 1}`;
    if (seen.has(slug)) slug = `${slug}-${i + 1}`;
    seen.add(slug); docs.push({ id: `doc:${rel}#${slug}`, type: 'doc_concept', file: rel, line: i + 1, label: title, title, keywords, roles });
  });
  return { kind: 'markdown', docs };
}
function extractFile(root, rel) {
  const abs = path.join(root, rel);
  if (!isSafeRepoFile(root, abs)) return null;
  const text = readText(abs);
  if (text === null) return null;
  if (isRules(rel)) return extractRules(rel, text);
  if (/\.md$/i.test(rel)) return extractMarkdown(rel, text);
  if (/\.sql$/i.test(rel)) {
    const tables = [];
    text.split('\n').forEach((l, i) => { const m = l.match(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:\w+\.)?["`]?(\w+)["`]?/i); if (m) tables.push({ name: m[1], line: i + 1 }); });
    return { kind: 'sql', tables };
  }
  if (EXCLUDED_DIR.test(rel) || rel.endsWith('.d.ts')) return { kind: 'other' };
  if (SOURCE_FILE.test(rel) || /\.(?:vue|svelte)$/i.test(rel)) return extractSource(rel, text);
  if (POLYGLOT_FILE.test(rel)) return extractPolyglotSource(rel, text);
  return { kind: 'other' };
}
function loadAliases(root) {
  const pkg = readJsonSafe(path.join(root, 'package.json')) || {};
  const pats = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages || []; const map = {};
  for (const raw of pats) {
    const p = raw.replace(/\/$/, '');
    const dirs = p.endsWith('/*') && fs.existsSync(path.join(root, p.slice(0, -2))) ? fs.readdirSync(path.join(root, p.slice(0, -2))).map((d) => `${p.slice(0, -2)}/${d}`) : [p];
    for (const dir of dirs) { const wp = readJsonSafe(path.join(root, dir, 'package.json')); if (wp?.name) map[wp.name] = { dir, main: wp.main || 'index.js' }; }
  }
  return map;
}
function resolveImport(spec, from, fileSet, aliases) {
  let base = spec.startsWith('.') ? path.posix.join(path.posix.dirname(from), spec) : null;
  if (!base) {
    const hit = Object.keys(aliases).find((n) => spec === n || spec.startsWith(`${n}/`));
    if (hit) base = path.posix.join(aliases[hit].dir, spec === hit ? aliases[hit].main : spec.slice(hit.length + 1));
  }
  return base ? SUFFIXES.map((s) => path.posix.normalize(base + s)).find((p) => fileSet.has(p)) || null : null;
}
function makeCollections(extracts, profile) {
  const fin = new Set((profile.financialCollections || []).map((c) => c.toLowerCase()));
  const sens = new Set((profile.sensitiveCollections || []).map((c) => c.toLowerCase()));
  const cols = new Map();
  const ensure = (name) => {
    if (!cols.has(name)) {
      const isFinancial = FIN_RE.test(name) || fin.has(name.toLowerCase());
      cols.set(name, { id: `col:${name}`, type: 'collection', label: name, name, isFinancial, isSensitive: isFinancial || SENS_RE.test(name) || sens.has(name.toLowerCase()), isSqlTable: false, hasRule: false, publicWrite: false, ruleFile: null, ruleLine: null });
    }
    return cols.get(name);
  };
  for (const [rel, ex] of Object.entries(extracts)) {
    if (ex.kind === 'rules') for (const r of ex.rules) { const c = ensure(r.collection); c.hasRule = true; c.isSqlTable = false; c.ruleFile = r.file; c.ruleLine = r.line; if (r.allowPublicWrite) c.publicWrite = true; }
    else if (ex.kind === 'sql') for (const t of ex.tables) { const c = ensure(t.name); if (!c.hasRule) c.isSqlTable = true; }
    else if (ex.kind === 'source' && ex.module?.kind !== 'test' && !isTestPath(rel)) for (const w of ex.writes || []) ensure(w.collection);
  }
  return cols;
}
function addSourceEdges(rel, ex, ctx) {
  const { fileSet, aliases, symByName, edges, addEdge, importedMap, allWrites } = ctx; const imported = new Set();
  const isTest = ex.module?.kind === 'test' || isTestPath(rel);
  for (const imp of ex.rawImports) {
    const tgt = ex.polyglot ? resolvePolyglotImport(imp.spec, rel, fileSet) : resolveImport(imp.spec, rel, fileSet, aliases);
    if (!tgt || tgt === rel) continue;
    imported.add(tgt); addEdge({ from: `mod:${rel}`, to: `mod:${tgt}`, type: 'IMPORTS', confidence: 1, confidenceTag: 'EXTRACTED', file: rel, line: imp.line });
    if (isTest && !isTestPath(tgt)) addEdge({ from: `mod:${rel}`, to: `mod:${tgt}`, type: 'TESTS_MODULE', confidence: 0.95, confidenceTag: 'EXTRACTED', file: rel, line: imp.line });
  }
  importedMap.set(rel, imported);
  for (const s of ex.symbols) {
    addEdge({ from: `mod:${rel}`, to: `sym:${rel}#${s.name}`, type: 'DEFINES', confidence: 1, confidenceTag: 'EXTRACTED', file: rel, line: s.line });
    if (s.symbolKind === 'endpoint' && ex.module.hasSchemaValidation) addEdge({ from: `sym:${rel}#${s.name}`, to: `mod:${rel}`, type: 'VALIDATES_INPUT', confidence: 0.9, confidenceTag: 'EXTRACTED', file: rel, line: s.line });
  }
  if (ex.module.hasSchemaValidation && !ex.symbols.some((s) => s.symbolKind === 'endpoint')) addEdge({ from: `mod:${rel}`, to: `mod:${rel}`, type: 'VALIDATES_INPUT', confidence: 0.85, confidenceTag: 'EXTRACTED', file: rel, line: 1 });
  for (const c of ex.calls) {
    const ms = (symByName.get(c.name) || []).filter((s) => s.file === rel || imported.has(s.file)); if (!ms.length) continue;
    const same = ms.find((s) => s.file === rel);
    edges.push({ from: `mod:${rel}`, to: (same || ms[0]).id, type: 'CALLS', confidence: same ? 0.9 : (ms.length === 1 ? 0.75 : 0.4), confidenceTag: same ? 'EXTRACTED' : (ms.length === 1 ? 'INFERRED' : 'AMBIGUOUS'), file: rel, line: c.line });
  }
  if (isTest) return;
  const writes = (!ex.polyglot && allWrites) ? (allWrites.get(rel) || []) : (ex.writes || []);
  for (const w of writes) addEdge({ from: `mod:${rel}`, to: `col:${w.collection}`, type: 'WRITES_COLLECTION', confidence: 0.95, confidenceTag: 'EXTRACTED', file: rel, line: w.line, atomic: w.atomic, inServerCode: w.inServerCode, code: w.code });
}
function collectWriteMap(root, extracts) {
  if (!isGit(root)) return null;
  try {
    const map = new Map();
    for (const w of findClientWrites(root, { includeServer: true })) {
      if (!w.collection || w.collection.startsWith('(') || isTestPath(w.file)) continue;
      const entry = extracts[w.file]?.writes?.find((x) => x.line === w.line && x.collection === w.collection) || { collection: w.collection, line: w.line, atomic: /\b(?:transaction|tx)\.(?:set|update|delete)\s*\(/.test(w.code), inServerCode: SERVER_RE.test(w.file), code: w.code.slice(0, 120) };
      map.set(w.file, [...(map.get(w.file) || []), entry]);
    }
    return map;
  } catch (err) {
    void err;
    return null;
  }
}
function detectCommunities(nodes, edges) {
  const pIds = new Set(nodes.filter((n) => n.type !== 'symbol').map((n) => n.id));
  const adj = new Map([...pIds].map((id) => [id, []])); const wt = { EXTRACTED: 1, INFERRED: 0.6, AMBIGUOUS: 0.3 };
  for (const e of edges) if (pIds.has(e.from) && pIds.has(e.to) && e.from !== e.to) {
    adj.get(e.from).push([e.to, wt[e.confidenceTag] || 0.5]); adj.get(e.to).push([e.from, wt[e.confidenceTag] || 0.5]);
  }
  const ordered = [...pIds].sort(); const labels = new Map(ordered.map((id) => [id, id]));
  for (let i = 0; i < 10; i += 1) {
    let changed = false;
    for (const id of ordered) {
      const sc = new Map(); for (const [nb, w] of adj.get(id)) sc.set(labels.get(nb), (sc.get(labels.get(nb)) || 0) + w);
      const best = sc.size ? byFreq(sc)[0][0] : labels.get(id);
      if (best !== labels.get(id)) { labels.set(id, best); changed = true; }
    }
    if (!changed) break;
  }
  const groups = new Map();
  for (const n of nodes) { const k = labels.get(n.type === 'symbol' ? `mod:${n.file}` : n.id) || n.id; groups.set(k, [...(groups.get(k) || []), n]); }
  return [...groups.values()].sort((a, b) => b.length - a.length || a[0].id.localeCompare(b[0].id)).map((ms, idx) => {
    const fc = new Map(); const kc = new Map();
    for (const m of ms) { if (m.file) fc.set(m.file, (fc.get(m.file) || 0) + 1); const k = m.kind || m.type; kc.set(k, (kc.get(k) || 0) + 1); }
    const topFiles = byFreq(fc).slice(0, 5).map(([f]) => f); const dominantKind = byFreq(kc)[0]?.[0] || 'mixed';
    const stem = topFiles[0] ? path.posix.dirname(topFiles[0]) : ms[0].label;
    return { id: `comm-${idx + 1}`, label: `${stem === '.' ? path.posix.basename(topFiles[0] || ms[0].label) : stem} (${dominantKind})`, nodeIds: ms.map((m) => m.id).sort(), topFiles, dominantKind };
  });
}
function collectNodes(extracts, addEdge) {
  const nodes = []; const symByName = new Map(); const modFiles = [];
  for (const [rel, ex] of Object.entries(extracts).sort()) {
    if (ex.kind === 'source') {
      modFiles.push(rel); nodes.push(ex.module);
      for (const s of ex.symbols) { const sn = { id: `sym:${rel}#${s.name}`, type: 'symbol', label: s.name, file: rel, line: s.line, symbolKind: s.symbolKind }; nodes.push(sn); symByName.set(s.name, [...(symByName.get(s.name) || []), sn]); }
    } else if (ex.kind === 'rules') for (const r of ex.rules) { nodes.push(r); addEdge({ from: r.id, to: `col:${r.collection}`, type: 'GUARDS_COLLECTION', confidence: 1, confidenceTag: 'EXTRACTED', file: r.file, line: r.line }); }
    else if (ex.kind === 'markdown') nodes.push(...ex.docs);
  }
  return { nodes, symByName, modFiles };
}
function assembleGraph(root, fingerprint, extracts, profile) {
  const edges = []; const seen = new Set(); const importedMap = new Map();
  const addEdge = (e) => { const k = `${e.from}|${e.to}|${e.type}|${e.line || 0}`; if (!seen.has(k)) { seen.add(k); edges.push(e); } };
  const { nodes, symByName, modFiles } = collectNodes(extracts, addEdge);
  const cols = makeCollections(extracts, profile); nodes.push(...cols.values());
  const ctx = { fileSet: new Set(modFiles), aliases: loadAliases(root), symByName, edges, addEdge, importedMap, allWrites: collectWriteMap(root, extracts) };
  for (const rel of modFiles) addSourceEdges(rel, extracts[rel], ctx);
  for (const n of nodes.filter((x) => x.type === 'doc_concept')) {
    let lk = 0;
    for (const c of cols.keys()) if (lk < 3 && n.keywords.includes(c.toLowerCase())) { addEdge({ from: n.id, to: `col:${c}`, type: 'DOCUMENTS', confidence: 0.65, confidenceTag: 'INFERRED', file: n.file, line: n.line }); lk += 1; }
    for (const f of modFiles) if (lk < 3 && n.keywords.includes(path.posix.basename(f).replace(/\.[^.]+$/, '').toLowerCase())) { addEdge({ from: n.id, to: `mod:${f}`, type: 'DOCUMENTS', confidence: 0.6, confidenceTag: 'INFERRED', file: n.file, line: n.line }); lk += 1; }
  }
  let imp = null;
  if (isGit(root)) {
    try { imp = analyzeImports(root); } catch (err) { void err; imp = null; }
  }
  const packageCycles = imp?.packageCycles || [];
  const fileCycles = imp?.fileCycles || stronglyConnected(modFiles.filter((f) => !isTestPath(f)), (f) => [...(importedMap.get(f) || [])].filter((t) => !isTestPath(t)));
  const pkgSet = new Set();
  for (const pe of imp?.packageEdges || []) { pkgSet.add(pe.from); pkgSet.add(pe.to); addEdge({ from: `pkg:${pe.from}`, to: `pkg:${pe.to}`, type: 'PACKAGE_DEPENDS_ON', confidence: 1, confidenceTag: 'EXTRACTED', file: '', line: 0, total: pe.total, alias: pe.alias }); }
  for (const name of [...pkgSet].sort()) nodes.push({ id: `pkg:${name}`, type: 'package', label: name, inCycle: packageCycles.some((c) => c.includes(name)) });
  const communities = detectCommunities(nodes, edges); const conf = { EXTRACTED: 0, INFERRED: 0, AMBIGUOUS: 0 };
  for (const e of edges) conf[e.confidenceTag] = (conf[e.confidenceTag] || 0) + 1;
  const cnt = (t) => nodes.filter((n) => n.type === t).length;
  const stats = { nodeCount: nodes.length, edgeCount: edges.length, communityCount: communities.length, moduleCount: modFiles.length, symbolCount: cnt('symbol'), collectionCount: cols.size, ruleCount: cnt('security_rule'), docCount: cnt('doc_concept'), packageCount: pkgSet.size, cycleCount: fileCycles.length + packageCycles.length, deadFileCount: (imp?.dead || []).length, unresolvedCount: (imp?.unresolved || []).length, confidenceCounts: conf };
  return { schemaVersion: SCHEMA_VERSION, root, fingerprint, fileExtracts: extracts, nodes, edges, communities, hubs: imp?.hubs || [], packageCycles, fileCycles, deadFiles: imp?.dead || [], cascadeDeadFiles: imp?.cascade || [], unresolvedImports: imp?.unresolved || [], hasRulesFile: Object.keys(extracts).some(isRules), stats };
}
function renderReport(g) {
  const s = g.stats; const pub = g.nodes.filter((n) => n.type === 'security_rule' && n.allowPublicWrite);
  const hubs = g.hubs.length ? g.hubs.slice(0, 8).map((h) => `- \`${h.file}\` (${h.importers} importers)`) : ['- None'];
  return `${['# Knowledge Graph Report', '', `- Nodes: **${s.nodeCount}** (mod ${s.moduleCount}, sym ${s.symbolCount}, col ${s.collectionCount}, rule ${s.ruleCount}, doc ${s.docCount}, pkg ${s.packageCount})`, `- Edges: **${s.edgeCount}** (EXTRACTED ${s.confidenceCounts.EXTRACTED}, INFERRED ${s.confidenceCounts.INFERRED}, AMBIGUOUS ${s.confidenceCounts.AMBIGUOUS})`, `- Communities: **${s.communityCount}** | Cycles: file=${g.fileCycles.length}, pkg=${g.packageCycles.length} | Dead: ${s.deadFileCount} | Unresolved: ${s.unresolvedCount}`, '', '## Communities', ...g.communities.slice(0, 8).map((c) => `- **${c.id}** ${c.label}: ${c.nodeIds.length} nodes (${c.topFiles[0] || '-'})`), '', '## Hubs', ...hubs, ...(pub.length ? ['', '## Public-Write Rules', ...pub.slice(0, 6).map((r) => `- \`${r.file}:${r.line}\` collection \`${r.collection}\``)] : [])].join('\n').slice(0, 2200)}\n`;
}
function renderHtml(graph) {
  const cmap = Object.fromEntries(graph.communities.flatMap((c) => c.nodeIds.map((id) => [id, c.id])));
  const payload = JSON.stringify({ totalNodes: graph.nodes.length, totalEdges: graph.edges.length, nodes: graph.nodes.slice(0, 400).map((n) => ({ id: n.id, type: n.type, label: n.label, file: n.file || '', line: n.line || 0, comm: cmap[n.id] || 'comm-1' })), edges: graph.edges.slice(0, 900).map((e) => ({ from: e.from, to: e.to, type: e.type, tag: e.confidenceTag })), communities: graph.communities.map((c) => ({ id: c.id, label: c.label })) }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Quality Engine Graph</title><style>body{margin:0;font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0}header{display:flex;flex-wrap:wrap;gap:8px;padding:10px;background:#1e293b;align-items:center}input,select,button{background:#0f172a;color:#e2e8f0;border:1px solid #94a3b8;padding:8px 12px;min-height:44px;border-radius:6px;font-size:14px}button[aria-pressed="true"]{background:#0284c7;border-color:#e2e8f0;color:#fff}input:focus-visible,select:focus-visible,button:focus-visible,circle:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}#info{margin-left:auto;font-size:13px;color:#cbd5e1}svg{width:100vw;height:calc(100vh - 68px);display:block}</style></head><body><header><input id="q" aria-label="Search nodes" placeholder="Search..."><select id="c" aria-label="Filter by community"><option value="">All communities</option></select><button id="mAll" type="button" aria-pressed="true">All</button><button id="mAbox" type="button" aria-pressed="false">A-Box</button><button id="mTbox" type="button" aria-pressed="false">T-Box</button><span id="info" role="status" aria-live="polite"></span></header><svg id="svg" role="img" aria-label="Quality Engine knowledge graph" viewBox="0 0 1200 760"></svg><script>
const D=${payload},$=i=>document.getElementById(i),svg=$('svg'),COL={module:'#38bdf8',symbol:'#a78bfa',collection:'#34d399',security_rule:'#f87171',doc_concept:'#fbbf24',package:'#fb923c'};let mode='all';
D.communities.forEach(c=>{const o=document.createElement('option');o.value=c.id;o.textContent=c.id+' '+c.label;$('c').appendChild(o);});
const el=(t,a)=>{const n=document.createElementNS('http://www.w3.org/2000/svg',t);Object.entries(a).forEach(([k,v])=>n.setAttribute(k,v));return n;};
const setMode=m=>{mode=m;[['mAll','all'],['mAbox','abox'],['mTbox','tbox']].forEach(([id,v])=>$(id).setAttribute('aria-pressed',String(m===v)));draw();};
const draw=()=>{svg.textContent='';const q=$('q').value.toLowerCase(),cf=$('c').value,nm=new Map(D.nodes.map(x=>[x.id,x]));const base=mode==='tbox'?Object.keys(COL).map(t=>({id:'T:'+t,type:t,label:t+' ('+D.nodes.filter(x=>x.type===t).length+')',comm:'',file:'',line:0})):D.nodes.filter(n=>(mode!=='abox'||['module','symbol','collection','security_rule'].includes(n.type))&&(!q||n.label.toLowerCase().includes(q)||n.file.toLowerCase().includes(q))&&(!cf||n.comm===cf));const ids=new Set(base.map(n=>n.id)),pos={};base.forEach((n,i)=>{const a=2*Math.PI*i/Math.max(base.length,1),r=Math.min(310,120+base.length*2);pos[n.id]={x:600+r*Math.cos(a),y:380+r*Math.sin(a)};});const edges=mode==='tbox'?[...new Set(D.edges.map(e=>{const a=nm.get(e.from),b=nm.get(e.to);return a&&b?'T:'+a.type+'|T:'+b.type+'|'+e.tag:'';}).filter(Boolean))].map(s=>{const [from,to,tag]=s.split('|');return{from,to,tag};}):D.edges.filter(e=>ids.has(e.from)&&ids.has(e.to));edges.forEach(e=>{const a=pos[e.from],b=pos[e.to];if(!a||!b)return;const inf=e.tag!=='EXTRACTED';svg.appendChild(el('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:inf?'#fbbf24':'#94a3b8','stroke-width':inf?1.6:1,'stroke-dasharray':inf?'5,4':'',opacity:.75}));});base.forEach(n=>{const p=pos[n.id],g=el('g',{}),desc=n.id+' '+(n.file||'')+(n.line?':'+n.line:''),c=el('circle',{cx:p.x,cy:p.y,r:mode==='tbox'?18:6,fill:COL[n.type]||'#cbd5e1',tabindex:'0','aria-label':desc}),ti=el('title',{});ti.textContent=desc;c.appendChild(ti);c.onfocus=c.onclick=()=>{$('info').textContent=desc;};g.appendChild(c);if(base.length<80){const tx=el('text',{x:p.x+10,y:p.y+4,fill:'#e2e8f0','font-size':mode==='tbox'?12:10});tx.textContent=n.label.slice(0,26);g.appendChild(tx);}svg.appendChild(g);});const trunc=D.totalNodes>D.nodes.length?' (showing '+D.nodes.length+' of '+D.totalNodes+' nodes)':'';const lblHint=base.length>=80?' | filter to show labels':'';$('info').textContent=base.length+' nodes, '+edges.length+' edges'+trunc+lblHint;};
$('q').oninput=$('c').onchange=draw;$('mAll').onclick=()=>setMode('all');$('mAbox').onclick=()=>setMode('abox');$('mTbox').onclick=()=>setMode('tbox');draw();</script></body></html>\n`;
}
export function buildOrUpdateGraph(root, { knowledgeDir = path.join(root, 'graphify-out'), force = false, profile = {}, fingerprint = null, metaDigest = null } = {}) {
  const absRoot = path.resolve(root);
  let absKnow;
  try {
    absKnow = assertRealpathWithinRoot(absRoot, knowledgeDir, { allowEqual: false, label: 'knowledgeDir' });
  } catch (err) {
    throw new Error(`Invalid knowledgeDir "${knowledgeDir}": ${err.message}`);
  }
  const knowRel = posix(path.relative(absRoot, absKnow));
  const paths = { graphJson: path.join(absKnow, 'graph.json'), graphReport: path.join(absKnow, 'GRAPH_REPORT.md'), graphHtml: path.join(absKnow, 'graph.html') };
  const fp = fingerprint || computeRepoFingerprint(absRoot, knowRel);
  const existing = readJsonSafe(paths.graphJson);
  const schemaMatches = existing?.schemaVersion === SCHEMA_VERSION && (!metaDigest || existing?.metaDigest === metaDigest);
  if (!force && schemaMatches && fs.existsSync(paths.graphReport) && fs.existsSync(paths.graphHtml) && existing.fingerprint?.treeDigest === fp.treeDigest) {
    return { status: 'CACHE_HIT', changedFiles: [], graph: existing, paths };
  }
  const prevDigests = schemaMatches ? (existing?.fingerprint?.fileDigests || {}) : {};
  const prevExtracts = (!force && schemaMatches && existing?.fileExtracts) ? existing.fileExtracts : null;
  const changed = new Set();
  for (const [rel, dig] of Object.entries(fp.fileDigests)) if (!prevExtracts?.[rel] || prevDigests[rel] !== dig) changed.add(rel);
  for (const rel of Object.keys(prevDigests)) if (!fp.fileDigests[rel]) changed.add(rel);
  const extracts = {};
  for (const rel of Object.keys(fp.fileDigests).sort()) {
    const ex = (prevExtracts && !changed.has(rel)) ? prevExtracts[rel] : extractFile(absRoot, rel);
    if (ex) extracts[rel] = ex;
  }
  const graph = { ...assembleGraph(absRoot, fp, extracts, profile), ...(metaDigest ? { metaDigest } : {}) };
  fs.mkdirSync(absKnow, { recursive: true });
  atomicWriteFileSync(paths.graphJson, JSON.stringify(graph, null, 2));
  atomicWriteFileSync(paths.graphReport, renderReport(graph));
  atomicWriteFileSync(paths.graphHtml, renderHtml(graph));
  return { status: prevExtracts ? 'INCREMENTAL' : 'CREATED', changedFiles: [...changed].sort(), graph, paths };
}
function rankNodes(graph, text, limit = 15) {
  const q = String(text || '').trim().toLowerCase(); if (!q) return [];
  const tokens = q.split(/[^a-z0-9_./#-]+/).filter((t) => t.length >= 2);
  return graph.nodes.map((n) => {
    const fsArr = [n.id, n.label, n.file, n.name, n.title, n.kind, n.type, ...(n.keywords || []), ...(n.roles || [])].filter(Boolean).map((s) => String(s).toLowerCase());
    const joined = fsArr.join(' ');
    let s = (fsArr[0] === q || fsArr[1] === q || fsArr[2] === q) ? 100 : (joined.includes(q) ? 40 : 0);
    for (const t of tokens) s += fsArr.some((f) => f === t) ? 20 : (joined.includes(t) ? 8 : 0);
    return { n, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.n.id.localeCompare(b.n.id)).slice(0, limit).map((x) => x.n);
}
export function queryGraph(graph, queryText, { maxNodes = 15 } = {}) {
  const matchedNodes = rankNodes(graph, queryText, maxNodes); const ids = new Set(matchedNodes.map((n) => n.id));
  const edges = graph.edges.filter((e) => ids.has(e.from) || ids.has(e.to)).slice(0, maxNodes * 4);
  const files = new Map();
  for (const n of matchedNodes) if (n.file && !files.has(n.file)) files.set(n.file, { file: n.file, line: n.line || 1, reason: `matched ${n.type}: ${n.label}` });
  return { query: queryText, matchedNodes, edges, filesToInspect: [...files.values()] };
}
export function findShortestPath(graph, fromQuery, toQuery) {
  const src = rankNodes(graph, fromQuery, 1)[0]; const dst = rankNodes(graph, toQuery, 1)[0];
  if (!src || !dst) return { found: false, from: src?.id || fromQuery, to: dst?.id || toQuery, distance: -1, path: [] };
  if (src.id === dst.id) return { found: true, from: src.id, to: dst.id, distance: 0, path: [{ node: src, viaEdge: null, confidenceTag: 'EXTRACTED', file: src.file || '', line: src.line || 0 }] };
  const byId = new Map(graph.nodes.map((n) => [n.id, n])); const adj = new Map();
  for (const e of graph.edges) { adj.set(e.from, [...(adj.get(e.from) || []), { next: e.to, edge: e }]); adj.set(e.to, [...(adj.get(e.to) || []), { next: e.from, edge: e }]); }
  const prev = new Map([[src.id, null]]); const queue = [src.id];
  while (queue.length) {
    const cur = queue.shift(); if (cur === dst.id) break;
    for (const item of (adj.get(cur) || []).slice().sort((a, b) => a.next.localeCompare(b.next) || a.edge.type.localeCompare(b.edge.type))) {
      if (!prev.has(item.next)) { prev.set(item.next, { cur, edge: item.edge }); queue.push(item.next); }
    }
  }
  if (!prev.has(dst.id)) return { found: false, from: src.id, to: dst.id, distance: -1, path: [] };
  const pathOut = [];
  for (let cur = dst.id; cur; cur = prev.get(cur)?.cur || null) {
    const step = prev.get(cur); const n = byId.get(cur);
    pathOut.push({ node: n, viaEdge: step?.edge.type || null, confidenceTag: step?.edge.confidenceTag || 'EXTRACTED', file: step?.edge.file || n?.file || '', line: step?.edge.line || n?.line || 0 });
  }
  return { found: true, from: src.id, to: dst.id, distance: pathOut.length - 1, path: pathOut.reverse() };
}
export function explainEntity(graph, targetQuery) {
  const node = rankNodes(graph, targetQuery, 1)[0] || null;
  if (!node) return { found: false, node: null, incoming: [], outgoing: [], community: null, collectionsTouched: [], testsCovering: [] };
  const incoming = graph.edges.filter((e) => e.to === node.id); const outgoing = graph.edges.filter((e) => e.from === node.id);
  const community = graph.communities.find((c) => c.nodeIds.includes(node.id)) || null;
  const cols = new Set(node.type === 'collection' ? [node.name] : []);
  for (const e of [...incoming, ...outgoing]) if ((e.type === 'WRITES_COLLECTION' || e.type === 'GUARDS_COLLECTION') && e.to.startsWith('col:')) cols.add(e.to.slice(4));
  const testsCovering = [...new Set(graph.edges.filter((e) => e.type === 'TESTS_MODULE' && (e.to === node.id || e.to === `mod:${node.file}`)).map((e) => e.file))].sort();
  return { found: true, node, incoming, outgoing, community, collectionsTouched: [...cols].sort(), testsCovering };
}
export function computeBlastRadius(graph, targetFiles, { maxDepth = 2 } = {}) {
  const seedFiles = [...new Set((Array.isArray(targetFiles) ? targetFiles : [targetFiles]).map((f) => posix(String(f || ''))).filter(Boolean))].sort();
  const seedSet = new Set(seedFiles); const revAdj = new Map();
  for (const e of graph.edges) if ((e.type === 'IMPORTS' || e.type === 'TESTS_MODULE') && e.from.startsWith('mod:') && e.to.startsWith('mod:')) {
    const toF = e.to.slice(4); revAdj.set(toF, [...(revAdj.get(toF) || []), { file: e.from.slice(4), via: `${e.type}:${toF}` }]);
  }
  const seen = new Map(seedFiles.map((f) => [f, { hop: 0, via: 'seed' }])); const queue = seedFiles.map((file) => ({ file, hop: 0 }));
  while (queue.length) {
    const { file, hop } = queue.shift(); if (hop >= maxDepth) continue;
    for (const nb of revAdj.get(file) || []) if (!seen.has(nb.file)) { seen.set(nb.file, { hop: hop + 1, via: nb.via }); queue.push({ file: nb.file, hop: hop + 1 }); }
  }
  const allFiles = new Set(seen.keys());
  const impactedFiles = [...seen.entries()].filter(([f]) => !seedSet.has(f)).sort((a, b) => a[1].hop - b[1].hop || a[0].localeCompare(b[0])).map(([file, m]) => ({ file, hop: m.hop, via: m.via }));
  const impactedCollections = [...new Set(graph.edges.filter((e) => (e.type === 'WRITES_COLLECTION' || e.type === 'GUARDS_COLLECTION') && allFiles.has(e.file) && e.to.startsWith('col:')).map((e) => e.to.slice(4)))].sort();
  const touchedNodes = new Set(graph.nodes.filter((n) => allFiles.has(n.file)).map((n) => n.id));
  const impactedCommunities = graph.communities.filter((c) => c.nodeIds.some((id) => touchedNodes.has(id))).map((c) => c.id);
  const impactedEndpoints = [...new Set(graph.nodes.filter((n) => n.type === 'symbol' && n.symbolKind === 'endpoint' && allFiles.has(n.file)).map((n) => `${n.file}#${n.label}`))].sort();
  return { seedFiles, impactedFiles, impactedCollections, impactedCommunities, impactedEndpoints };
}
