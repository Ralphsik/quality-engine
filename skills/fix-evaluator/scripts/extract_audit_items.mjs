#!/usr/bin/env node
// Extract P0/P1/P2 findings and referenced file paths from an audit report or plan,
// plus optional git diff summary for a commit range (e.g. HEAD~5..HEAD).
// Usage: node extract_audit_items.mjs [--report path/to/audit.md] [--base SHA] [--head SHA] [--root .] [--json]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
function argVal(flag, fallback = null) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const root = path.resolve(argVal('--root', process.cwd()));
const reportPath = argVal('--report');
const baseSha = argVal('--base');
const headSha = argVal('--head', 'HEAD');

const result = {
  root,
  reportPath: reportPath ? path.resolve(root, reportPath) : null,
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
    for (const m of line.matchAll(filePattern)) {
      refs.add(m[1].split(':')[0]);
    }
  }
  result.referencedFiles = [...refs].sort();
}

try {
  const range = baseSha ? `${baseSha}..${headSha}` : 'HEAD';
  if (baseSha) {
    result.diffStat = execFileSync('git', ['diff', '--stat', range], { cwd: root, encoding: 'utf8' }).trim();
    const names = execFileSync('git', ['diff', '--name-only', range], { cwd: root, encoding: 'utf8' }).trim();
    result.changedFiles = names ? names.split('\n').filter(Boolean) : [];
  } else {
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim();
    result.changedFiles = status ? status.split('\n').map((l) => l.slice(3).trim()).filter(Boolean) : [];
  }
} catch {
  // Non-git or shallow repo fallback
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`## Fix Evaluation Context\n`);
  console.log(`- **Extracted Audit Items**: ${result.items.length}`);
  console.log(`- **Referenced Files**: ${result.referencedFiles.length}`);
  console.log(`- **Changed Files**: ${result.changedFiles.length}`);
}
