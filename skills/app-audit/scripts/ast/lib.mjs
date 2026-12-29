// Shared utilities for app-audit AST scripts (Node >= 18, zero external dependencies).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SOURCE_FILE = /\.(js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;
export const EXCLUDED_DIR = /(^|\/)(node_modules|android|ios|graphify-out|dist|build|coverage|\.next|\.nuxt|\.svelte-kit)\//;
export const TEST_FILE = /(^|\/)(__tests__|e2e|tests)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)((jest|vitest|test)[.-]setup|setupTests)\.[cm]?[jt]sx?$/;

export function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(2);
}

/** Parse `--key value` options according to `spec` ({ key: { type: 'string'|'number'|'boolean'|'list', default } }). */
export function parseArgs(argv, spec) {
  const options = { _: [] };
  for (const [key, def] of Object.entries(spec)) options[key] = def.type === 'list' ? [] : def.default;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      options._.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const def = spec[key];
    if (!def) fail(`unknown option ${arg}`);
    if (def.type === 'boolean') {
      options[key] = true;
      continue;
    }
    i += 1;
    if (argv[i] === undefined) fail(`missing value for ${arg}`);
    options[key] = coerce(def.type, argv[i], arg, options[key]);
  }
  return options;
}

function coerce(type, value, arg, current) {
  if (type === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) fail(`${arg} expects a non-negative number`);
    return n;
  }
  if (type === 'list') return [...current, value];
  return value;
}

export function resolveRoot(root) {
  const abs = path.resolve(root || process.cwd());
  if (!fs.existsSync(abs)) fail(`directory not found: ${abs}`);
  return abs;
}

export function git(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (err) {
    throw new Error(`"git ${args.join(' ')}" failed in ${root} (git repository required): ${err.message}`);
  }
}

/** Tracked git files, plus untracked non-ignored files if `untracked` is true. */
export function gitFiles(root, { untracked = false } = {}) {
  const tracked = git(root, ['ls-files', '-z']).split('\0');
  const others = untracked ? git(root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0') : [];
  return [...new Set([...tracked, ...others])].filter(Boolean);
}

export function isIgnoredByGit(root, relPath) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', relPath], { cwd: root, stdio: 'ignore' });
    return true;
  } catch (err) {
    void err;
    return false;
  }
}

export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    void err;
    return null;
  }
}

/** Line count matching `wc -l`. */
export function countLines(text) {
  return (text.match(/\n/g) || []).length;
}

/** Markdown table helper; `aligns`: 'l' | 'r' | 'c' per column. */
export function markdownTable(headers, rows, aligns = []) {
  const line = (cells) => `| ${cells.join(' | ')} |`;
  const rule = headers.map((_, i) => ({ r: '---:', c: ':---:' })[aligns[i]] || ':---');
  return [line(headers), line(rule), ...rows.map(line)].join('\n');
}

export function formatNumber(n) {
  return n.toLocaleString('en-US');
}

/** True when module is executed directly as CLI entrypoint (symlink-safe). */
export function isMain(importMetaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(importMetaUrl));
  } catch (err) {
    void err;
    return importMetaUrl === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}
