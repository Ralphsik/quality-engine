// Clean-room lightweight multi-language structural extractors (Apache-2.0, Node >= 18, zero deps).
// Supports Python (.py), Shell (.sh), Java (.java), C/C++ (.c/.cpp/.h/.hpp), Go (.go), and Rust (.rs).
import path from 'node:path';
import { countLines } from '../../app-audit/scripts/ast/lib.mjs';
import { extractSecuritySignals } from './security_signals.mjs';

export const POLYGLOT_FILE = /\.(?:py|sh|java|c|cpp|h|hpp|go|rs)$/;
export const POLYGLOT_TEST_FILE = /(^|\/)(?:tests?|__tests__|spec)\/|(^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs)$|Test\.java$/;

const SERVER_RE = /(^|\/)(?:functions|server|api|scripts|cmd|handlers|controllers|services)\//;
const SCHEMA_RE = /\b(?:BaseModel|Field|validator|model_validator|marshmallow|Schema|ModelSerializer|ShouldBindJSON|@Valid|serde::Deserialize|validator::Validate|validate(?:Schema|Input|Payload|Request|Body)?)\b/;
const AUTH_RE = /\b(?:verify_token|verify_signature|hmac|login_required|PreAuthorize|require_role|has_role|current_user|IsAuthenticated|permission_classes|jwt\.decode)\b/i;
const TX_RE = /\b(?:transaction|atomic|BEGIN|commit|session\.begin)\b/i;
const PY_SQL_WRITE_RE = /\b(?:INSERT\s+INTO\s+["`]?([A-Za-z_][\w-]*)["`]?|UPDATE\s+["`]?([A-Za-z_][\w-]*)["`]?\s+SET\b|DELETE\s+FROM\s+["`]?([A-Za-z_][\w-]*)["`]?)/i;
const PY_FS_WRITE_RE = /\.collection\s*\(\s*['"]([\w-]+)['"]\s*\)[\s\S]{0,120}\.(?:set|update|delete|add)\s*\(/;

function stripLangComments(rel, text) {
  const isHash = /\.(?:py|sh)$/.test(rel);
  let out = '';
  let i = 0;
  let q = null;
  while (i < text.length) {
    const ch = text[i];
    const nx = text[i + 1];
    if (q) {
      out += ch;
      if (ch === '\\' && i + 1 < text.length) { out += nx; i += 2; continue; }
      if (q.length === 3) {
        if (text.slice(i, i + 3) === q) { out += text.slice(i + 1, i + 3); i += 3; q = null; continue; }
      } else if (ch === q) {
        q = null;
      }
      i += 1;
      continue;
    }
    if (isHash && ch === '#') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (!isHash && ch === '/' && nx === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (!isHash && ch === '/' && nx === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (isHash && (text.slice(i, i + 3) === '"""' || text.slice(i, i + 3) === "'''")) {
      q = text.slice(i, i + 3);
      out += q;
      i += 3;
      continue;
    }
    if (ch === "'" || ch === '"' || (!isHash && ch === '`')) q = ch;
    out += ch;
    i += 1;
  }
  return out;
}

function classifyPolyglot(rel, clean) {
  if (POLYGLOT_TEST_FILE.test(rel)) return 'test';
  if (/\.sh$/.test(rel) || /(^|\/)scripts\//.test(rel)) return 'script';
  if (/(^|\/)(?:routes|routers|endpoints|handlers|controllers)\//.test(rel)) return 'route';
  if (/@(?:app|router|bp)\.(?:route|get|post|put|patch|delete)\b|@(?:Get|Post|Put|Patch|Delete|Request)Mapping\b|http\.HandleFunc\b|#\[(?:get|post|put|patch|delete)\(/.test(clean)) return 'route';
  if (/(^|\/)(?:services|domain|repositories|models)\//.test(rel)) return 'service';
  if (/(^|\/)(?:main|app|server|wsgi|asgi)\.(?:py|go|rs|c|cpp)$/.test(rel) || /public\s+static\s+void\s+main\b|\bint\s+main\s*\(/.test(clean)) return 'entrypoint';
  return 'shared';
}

function extractPolyglotSymbols(rel, lines) {
  const syms = [];
  const seen = new Set();
  const push = (name, line, symbolKind) => { if (name && !seen.has(name)) { seen.add(name); syms.push({ name, line, symbolKind }); } };
  const ext = path.posix.extname(rel);
  lines.forEach((txt, i) => {
    const ln = i + 1; let m;
    if (ext === '.py') {
      if ((m = txt.match(/@(?:app|router|bp)\.(get|post|put|patch|delete|route)\s*\(\s*['"]([^'"]+)['"]/i))) push(`${m[1].toUpperCase()} ${m[2]}`, ln, 'endpoint');
      else if ((m = txt.match(/^\s*class\s+([A-Za-z_]\w*)/))) push(m[1], ln, 'class');
      else if ((m = txt.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/))) push(m[1], ln, 'function');
    } else if (ext === '.sh') {
      if ((m = txt.match(/^\s*(?:function\s+)?([A-Za-z_]\w*)\s*\(\s*\)\s*\{?/))) push(m[1], ln, 'function');
    } else if (ext === '.go') {
      if ((m = txt.match(/\bHandleFunc\s*\(\s*"([^"]+)"/))) push(`HTTP ${m[1]}`, ln, 'endpoint');
      else if ((m = txt.match(/^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/))) push(m[1], ln, 'class');
      else if ((m = txt.match(/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/))) push(m[1], ln, 'function');
    } else if (ext === '.rs') {
      if ((m = txt.match(/#\[(get|post|put|patch|delete)\s*\(\s*"([^"]+)"/i))) push(`${m[1].toUpperCase()} ${m[2]}`, ln, 'endpoint');
      else if ((m = txt.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/))) push(m[1], ln, 'class');
      else if ((m = txt.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*[<(]/))) push(m[1], ln, 'function');
    } else if (ext === '.java') {
      if ((m = txt.match(/@(Get|Post|Put|Patch|Delete|Request)Mapping\s*\(\s*(?:value\s*=\s*)?"([^"]+)"/i))) push(`${m[1].toUpperCase()} ${m[2]}`, ln, 'endpoint');
      else if ((m = txt.match(/\b(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/))) push(m[1], ln, 'class');
      else if ((m = txt.match(/^\s*(?:public|protected|private)\s+(?:static\s+)?[\w<>[\]]+\s+([a-zA-Z_]\w*)\s*\(/))) push(m[1], ln, 'function');
    } else {
      if ((m = txt.match(/^\s*(?:class|struct)\s+([A-Za-z_]\w*)/))) push(m[1], ln, 'class');
      else if ((m = txt.match(/^\s*(?:(?:static|inline|extern|virtual)\s+)*[A-Za-z_][\w:*&<>]*\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/))) {
        if (!['if', 'for', 'while', 'switch', 'catch'].includes(m[1])) push(m[1], ln, 'function');
      }
    }
  });
  return syms;
}

function extractPolyglotImports(rel, lines) {
  const rawImports = [];
  const ext = path.posix.extname(rel);
  let inGoImportBlock = false;
  lines.forEach((txt, i) => {
    const ln = i + 1; let m;
    if (ext === '.py') {
      if ((m = txt.match(/^\s*from\s+(\.+)\s+import\s+([A-Za-z0-9_,\s]+)/))) {
        for (const name of m[2].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter((n) => /^[A-Za-z_]\w*$/.test(n))) {
          rawImports.push({ spec: `py:${m[1]}${name}`, line: ln });
        }
      } else if ((m = txt.match(/^\s*from\s+(\.+[A-Za-z0-9_.]+|[A-Za-z_][A-Za-z0-9_.]*)\s+import\b/))) {
        rawImports.push({ spec: `py:${m[1]}`, line: ln });
      } else if ((m = txt.match(/^\s*import\s+([A-Za-z0-9_.,\s]+)/))) {
        for (const mod of m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter((n) => /^[A-Za-z_][A-Za-z0-9_.]*$/.test(n))) {
          rawImports.push({ spec: `py:${mod}`, line: ln });
        }
      }
    } else if (ext === '.sh') {
      if ((m = txt.match(/^\s*(?:source|\.)\s+["']?([^\s"';]+)["']?/))) rawImports.push({ spec: `sh:${m[1]}`, line: ln });
    } else if (ext === '.java') {
      if ((m = txt.match(/^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]+);/))) rawImports.push({ spec: `java:${m[1]}`, line: ln });
    } else if (ext === '.go') {
      if (/^\s*import\s*\(\s*$/.test(txt)) { inGoImportBlock = true; return; }
      if (inGoImportBlock) {
        if (/^\s*\)/.test(txt)) { inGoImportBlock = false; return; }
        if ((m = txt.match(/^\s*(?:[A-Za-z_.]\w*\s+)?"([^"]+)"/))) rawImports.push({ spec: `go:${m[1]}`, line: ln });
      } else if ((m = txt.match(/^\s*import\s+(?:[A-Za-z_.]\w*\s+)?"([^"]+)"/))) {
        rawImports.push({ spec: `go:${m[1]}`, line: ln });
      }
    } else if (ext === '.rs') {
      if ((m = txt.match(/^\s*(?:pub\s+)?mod\s+([A-Za-z_]\w*)\s*;/))) rawImports.push({ spec: `rs:self:${m[1]}`, line: ln });
      else if ((m = txt.match(/^\s*use\s+(crate|super|self)::([A-Za-z0-9_:]+)/))) rawImports.push({ spec: `rs:${m[1]}:${m[2].split('::')[0]}`, line: ln });
    } else if ((m = txt.match(/^\s*#\s*include\s+"([^"]+)"/))) {
      rawImports.push({ spec: `c:${m[1]}`, line: ln });
    }
  });
  return rawImports;
}

function scanPolyglotWrites(rel, lines) {
  if (POLYGLOT_TEST_FILE.test(rel)) return [];
  const writes = [];
  const inServerCode = SERVER_RE.test(rel);
  lines.forEach((txt, i) => {
    const sql = txt.match(PY_SQL_WRITE_RE);
    const sqlCol = sql && (sql[1] || sql[2] || sql[3]);
    if (sqlCol) {
      writes.push({ collection: sqlCol, line: i + 1, atomic: TX_RE.test(lines.slice(Math.max(0, i - 10), i + 1).join('\n')), inServerCode, code: txt.trim().slice(0, 120) });
      return;
    }
    const win = lines.slice(i, Math.min(lines.length, i + 4)).join(' ');
    const fsHit = txt.includes('.collection') ? win.match(PY_FS_WRITE_RE) : null;
    if (fsHit) {
      writes.push({ collection: fsHit[1], line: i + 1, atomic: TX_RE.test(lines.slice(Math.max(0, i - 10), i + 1).join('\n')), inServerCode, code: txt.trim().slice(0, 120) });
    }
  });
  return writes;
}

export function resolvePolyglotImport(spec, from, fileSet) {
  const idx = spec.indexOf(':');
  if (idx === -1) return null;
  const kind = spec.slice(0, idx);
  const val = spec.slice(idx + 1);
  const dir = path.posix.dirname(from);
  if (kind === 'py') {
    const dots = val.match(/^(\.+)(.*)$/);
    const baseDir = dots ? path.posix.normalize(path.posix.join(dir, '../'.repeat(dots[1].length - 1))) : null;
    const modPath = (dots ? dots[2] : val).replace(/\./g, '/');
    if (!modPath) return null;
    const cands = baseDir
      ? [`${baseDir}/${modPath}.py`, `${baseDir}/${modPath}/__init__.py`]
      : [`${modPath}.py`, `${modPath}/__init__.py`, path.posix.join(dir, `${modPath}.py`), `src/${modPath}.py`];
    return cands.map((p) => path.posix.normalize(p)).find((p) => fileSet.has(p)) || null;
  }
  if (kind === 'sh' || kind === 'c') {
    const clean = val.replace(/^\$\{?SCRIPT_DIR\}?\//, './');
    const relCand = path.posix.normalize(path.posix.join(dir, clean));
    return fileSet.has(relCand) ? relCand : (fileSet.has(path.posix.normalize(clean)) ? path.posix.normalize(clean) : null);
  }
  if (kind === 'java') {
    const suffix = `${val.replace(/\./g, '/')}.java`;
    for (const f of fileSet) if (f === suffix || f.endsWith(`/${suffix}`)) return f;
    return null;
  }
  if (kind === 'rs') {
    const sep = val.indexOf(':');
    const scope = sep !== -1 ? val.slice(0, sep) : 'self';
    const mod = sep !== -1 ? val.slice(sep + 1) : val;
    const base = scope === 'super' ? path.posix.dirname(dir) : (scope === 'crate' ? 'src' : dir);
    const cands = [path.posix.join(base, `${mod}.rs`), path.posix.join(base, `${mod}/mod.rs`), `src/${mod}.rs`, `src/${mod}/mod.rs`];
    return cands.map((p) => path.posix.normalize(p)).find((p) => fileSet.has(p)) || null;
  }
  if (kind === 'go') {
    const seg = val.split('/').filter(Boolean).pop();
    if (!seg) return null;
    for (const f of fileSet) {
      if (!f.endsWith('.go') || f === from) continue;
      const fDir = path.posix.dirname(f);
      if (fDir === seg || fDir.endsWith(`/${seg}`)) return f;
    }
    return null;
  }
  return null;
}

export function extractPolyglotSource(rel, text) {
  const clean = stripLangComments(rel, text);
  const lines = clean.split('\n');
  const isTest = POLYGLOT_TEST_FILE.test(rel);
  const hasEmptyCatch = /\.py$/.test(rel)
    ? /\bexcept\b[^\n]*:\s*\n\s*pass\b/.test(clean)
    : /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(clean);
  const symbols = extractPolyglotSymbols(rel, lines);
  const module = {
    id: `mod:${rel}`, type: 'module', label: rel, file: rel, kind: classifyPolyglot(rel, clean),
    lines: countLines(text) || (text ? 1 : 0), hasEmptyCatch,
    exports: symbols.map((s) => s.name),
    hasSchemaValidation: SCHEMA_RE.test(clean), hasAuthGuard: AUTH_RE.test(clean), hasTransaction: TX_RE.test(clean),
    realtimeListeners: 0, cleanupDisposers: 0, interactiveControls: 0, a11yLabels: 0,
    ...extractSecuritySignals(rel, clean, isTest),
  };
  return { kind: 'source', polyglot: true, module, symbols, rawImports: extractPolyglotImports(rel, lines), calls: [], writes: isTest ? [] : scanPolyglotWrites(rel, lines) };
}
