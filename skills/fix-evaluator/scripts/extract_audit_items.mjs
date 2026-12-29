#!/usr/bin/env node
// Extract P0/P1/P2 findings and referenced file paths from an audit report or plan,
// plus optional git diff summary for a commit range (e.g. HEAD~5..HEAD).
// Usage: node extract_audit_items.mjs [--report path/to/audit.md] [--base SHA] [--head SHA] [--root .] [--json]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SAFE_GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/~^@-]*$/;

export function assertValidGitRef(ref, label = 'ref') {
  if (typeof ref !== 'string' || !SAFE_GIT_REF_RE.test(ref) || ref.includes('..') || ref.startsWith('-')) {
    throw new Error(`Invalid git ${label}: "${ref}"`);
  }
  return ref;
}

export function parsePorcelainStatus(output) {
  const trimmed = String(output || '').trimEnd();
  if (!trimmed) return [];
  return trimmed
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const raw = line.slice(3);
      return (raw.includes(' -> ') ? raw.split(' -> ').pop() : raw).trim();
    })
    .filter(Boolean);
}

function argVal(args, flag, fallback = null) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

export function extractAuditItems({ root = process.cwd(), reportPath = null, baseSha = null, headSha = 'HEAD' } = {}) {
  const absRoot = path.resolve(root);
  if (baseSha) assertValidGitRef(baseSha, 'baseSha');
  assertValidGitRef(headSha, 'headSha');

  const result = {
    root: absRoot,
    reportPath: reportPath ? path.resolve(absRoot, reportPath) : null,
    items: [],
    referencedFiles: [],
    changedFiles: [],
    diffStat: '',
  };

  if (result.reportPath && fs.existsSync(result.reportPath)) {
    const md = fs.readFileSync(result.reportPath, 'utf8');
    const lines = md.split('\n');
    const itemPattern = /(?:^|\s)(P[0-2]|CRITICAL|HIGH|BLOQUANT)\b/i;
    const filePattern = /`([A-Za-z0-9_./-]+\.[A-Za-z0-9]+(?::\d+(?:-\d+)?)?)`/g;
    const refs = new Set();

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (itemPattern.test(line) && !line.startsWith('#')) {
        result.items.push({ line: i + 1, text: line.slice(0, 240) });
      }
      for (const m of line.matchAll(filePattern)) refs.add(m[1].split(':')[0]);
    }
    result.referencedFiles = [...refs].sort();
  }

  const gitOpts = { cwd: absRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
  try {
    if (baseSha) {
      const range = `${baseSha}..${headSha}`;
      result.diffStat = execFileSync('git', ['diff', '--stat', range, '--'], gitOpts).trim();
      const names = execFileSync('git', ['diff', '--name-only', '-z', range, '--'], gitOpts);
      result.changedFiles = names ? [...new Set(names.split('\0').filter(Boolean))] : [];
    } else {
      const status = execFileSync('git', ['status', '--porcelain', '-z'], gitOpts);
      const entries = status.split('\0').filter(Boolean);
      const files = [];
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry.length < 4) continue;
        const xy = entry.slice(0, 2);
        const file = entry.slice(3);
        if (file) files.push(file);
        if ((xy.includes('R') || xy.includes('C')) && entries[i + 1]) i += 1;
      }
      result.changedFiles = [...new Set(files)];
    }
  } catch (err) {
    result.gitWarning = err.message;
  }
  return result;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch (err) {
    void err;
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  try {
    const result = extractAuditItems({
      root: argVal(args, '--root', process.cwd()),
      reportPath: argVal(args, '--report'),
      baseSha: argVal(args, '--base'),
      headSha: argVal(args, '--head', 'HEAD'),
    });
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log('## Fix Evaluation Context\n');
      console.log(`- **Extracted Audit Items**: ${result.items.length}`);
      console.log(`- **Referenced Files**: ${result.referencedFiles.length}`);
      console.log(`- **Changed Files**: ${result.changedFiles.length}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(2);
  }
}
