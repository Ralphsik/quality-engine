#!/usr/bin/env node
// Identical tracked files by MD5 content digest.
// Usage: node duplicates.mjs [--root .] [--exclude <regex>] [--all]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, resolveRoot, gitFiles, isMain, fail } from './lib.mjs';

/** Generated Android resources, lockfiles, and graph outputs: expected duplicates. */
export const DEFAULT_EXCLUDE = '/res/(mipmap|drawable|values)|(^|/)package-lock\\.json$|(^|/)graphify-out/';

export function findDuplicates(root, { exclude = DEFAULT_EXCLUDE, all = false } = {}) {
  let pattern = null;
  try {
    pattern = all ? null : new RegExp(exclude);
  } catch {
    fail(`--exclude: invalid regular expression "${exclude}"`);
  }
  const byHash = new Map();
  for (const rel of gitFiles(root)) {
    if (pattern?.test(rel)) continue;
    const hash = hashFile(path.join(root, rel));
    if (hash) byHash.set(hash, [...(byHash.get(hash) || []), rel]);
  }
  return [...byHash.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort())
    .sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

function hashFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return null;
    return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function print(groups, all) {
  const scope = all ? 'all files' : 'excluding Android resources, lockfiles, and graph outputs';
  console.log(`## Identical Files (MD5) — ${groups.length} groups (${scope})\n`);
  for (const group of groups) console.log(`- **${group.length}x** ${group.map((f) => `\`${f}\``).join(' · ')}`);
  if (!groups.length) console.log('None ✅');
}

if (isMain(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2), {
      root: { type: 'string', default: '.' },
      exclude: { type: 'string', default: DEFAULT_EXCLUDE },
      all: { type: 'boolean', default: false },
    });
    print(findDuplicates(resolveRoot(options.root), { exclude: options.exclude, all: options.all }), options.all);
  } catch (err) {
    fail(err.message);
  }
}
