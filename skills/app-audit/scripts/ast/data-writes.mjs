#!/usr/bin/env node
// Inventory of client-side database/storage writes grouped by collection/table.
// Useful before hardening Firestore rules, Supabase RLS, or backend API boundaries.
// Usage: node data-writes.mjs [--root .] [--dir src]... [--collection orders] [--include-server]
import path from 'node:path';
import { parseArgs, resolveRoot, gitFiles, readText, isMain, fail, SOURCE_FILE, EXCLUDED_DIR, TEST_FILE } from './lib.mjs';

const WRITE_CALL = /\b(?:updateDoc|setDoc|addDoc|deleteDoc)\s*\(|\b(?:batch|transaction|tx)\.(?:set|update|delete)\s*\(|\.(?:update|set|add|insert|upsert|delete)\s*\(\s*\{|\.delete\s*\(\s*\)/;
const COLLECTION_HINTS = [
  /\bcollection\s*\(\s*[\w.()]+\s*,\s*['"]([\w-]+)['"]/, // collection(db, 'x')
  /\bdoc\s*\(\s*[\w.()]+\s*,\s*['"]([\w-]+)['"]/, // doc(db, 'x', id)
  /\.collection\s*\(\s*['"]([\w-]+)['"]/, // firestore().collection('x')
  /\.from\s*\(\s*['"]([\w-]+)['"]/, // supabase.from('x')
];
const SERVER_CODE = /(^|\/)(functions|server|api|scripts)\//;
const LOOKBEHIND = 10;

export function findClientWrites(root, { dirs = [], collection = null, includeServer = false } = {}) {
  const files = gitFiles(root, { untracked: true }).filter((f) => SOURCE_FILE.test(f) && !EXCLUDED_DIR.test(f)
    && !TEST_FILE.test(f) && (includeServer || !SERVER_CODE.test(f))
    && (!dirs.length || dirs.some((d) => f.startsWith(`${d.replace(/\/$/, '')}/`))));
  const writes = files.flatMap((file) => scanFile(root, file));
  return collection ? writes.filter((w) => w.collection === collection) : writes;
}

function scanFile(root, file) {
  const lines = (readText(path.join(root, file)) || '').split('\n');
  const found = [];
  lines.forEach((text, i) => {
    if (!WRITE_CALL.test(text) || /^\s*(\/\/|\*|import\b)/.test(text)) return;
    found.push({ file, line: i + 1, collection: nearestCollection(lines, i), code: text.trim().slice(0, 140) });
  });
  return found;
}

function nearestCollection(lines, index) {
  for (let i = index; i >= Math.max(0, index - LOOKBEHIND); i -= 1) {
    for (const hint of COLLECTION_HINTS) {
      const match = lines[i].match(hint);
      if (match) return match[1];
    }
  }
  return '(collection not detected)';
}

function print(writes) {
  const groups = new Map();
  for (const w of writes) groups.set(w.collection, [...(groups.get(w.collection) || []), w]);
  console.log(`## Client-Side Data Writes (${writes.length})\n`);
  for (const [name, group] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`### ${name} (${group.length})\n`);
    for (const w of group) console.log(`- \`${w.file}:${w.line}\` — \`${w.code.replace(/`/g, "'")}\``);
    console.log('');
  }
  if (!writes.length) console.log('No client-side writes detected ✅');
}

if (isMain(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2), {
      root: { type: 'string', default: '.' },
      dir: { type: 'list' },
      collection: { type: 'string', default: null },
      'include-server': { type: 'boolean', default: false },
    });
    print(findClientWrites(resolveRoot(options.root), {
      dirs: options.dir, collection: options.collection, includeServer: options['include-server'],
    }));
  } catch (err) {
    fail(err.message);
  }
}
