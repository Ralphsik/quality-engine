#!/usr/bin/env node
// Repository inventory: tracked files and line counts by extension and root folder, plus oversized source files.
// Usage: node inventory.mjs [--root .] [--min-lines 500]
import path from 'node:path';
import { parseArgs, resolveRoot, gitFiles, readText, countLines, markdownTable, formatNumber, isMain, fail } from './lib.mjs';

const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|svg|woff2?|ttf|otf|eot|mp3|mp4|webm|mov|wav|pdf|zip|gz|tgz|apk|aab|jar|keystore|jks|so|dylib|bin|pak|dat|db|sqlite)$/i;
const LOCKFILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Podfile\.lock)$/;
const CODE = /\.(js|jsx|ts|tsx|mjs|cjs|rules|kt|java|swift|py|go|rs|sh|css)$/;
const LENGTH_CHECKED = /\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|rules)$/;

export function inventory(root, { minLines = 500 } = {}) {
  const files = gitFiles(root);
  const result = { tracked: files.length, textFiles: 0, lines: 0, codeFiles: 0, codeLines: 0, byExt: {}, byDir: {}, large: [] };
  for (const rel of files) addFile(result, root, rel, minLines);
  result.large.sort((a, b) => b.lines - a.lines);
  return result;
}

function addFile(result, root, rel, minLines) {
  if (BINARY.test(rel) || LOCKFILE.test(rel)) return;
  const text = readText(path.join(root, rel));
  if (text === null) return;
  const lines = countLines(text);
  result.textFiles += 1;
  result.lines += lines;
  bump(result.byDir, rel.includes('/') ? `${rel.split('/')[0]}/` : '(root)', lines);
  bump(result.byExt, path.extname(rel).toLowerCase() || '(no ext)', lines);
  if (CODE.test(rel)) {
    result.codeFiles += 1;
    result.codeLines += lines;
  }
  if (LENGTH_CHECKED.test(rel) && lines > minLines) result.large.push({ file: rel, lines });
}

function bump(map, key, lines) {
  const entry = map[key] || (map[key] = { files: 0, lines: 0 });
  entry.files += 1;
  entry.lines += lines;
}

function rowsOf(map, limit) {
  return Object.entries(map)
    .sort((a, b) => b[1].lines - a[1].lines)
    .slice(0, limit)
    .map(([key, v]) => [`**\`${key}\`**`, formatNumber(v.files), formatNumber(v.lines)]);
}

function print(result, minLines) {
  console.log('## Repository Inventory\n');
  console.log(`- **Tracked files**: ${formatNumber(result.tracked)} (${formatNumber(result.textFiles)} text files)`);
  console.log(`- **Lines** (text, excluding lockfiles): ${formatNumber(result.lines)}`);
  console.log(`- **Source code**: ${formatNumber(result.codeLines)} lines across ${formatNumber(result.codeFiles)} files\n`);
  console.log('### By Extension\n');
  console.log(markdownTable(['Extension', 'Files', 'Lines'], rowsOf(result.byExt, 25), ['l', 'r', 'r']));
  console.log('\n### By Top-Level Directory\n');
  console.log(markdownTable(['Directory', 'Files', 'Lines'], rowsOf(result.byDir, 60), ['l', 'r', 'r']));
  console.log(`\n### Source Files Over ${minLines} Lines (${result.large.length})\n`);
  const rows = result.large.map(({ file, lines }) => [formatNumber(lines), file]);
  console.log(rows.length ? markdownTable(['Lines', 'File'], rows, ['r', 'l']) : 'None ✅');
}

if (isMain(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2), {
      root: { type: 'string', default: '.' },
      'min-lines': { type: 'number', default: 500 },
    });
    print(inventory(resolveRoot(options.root), { minLines: options['min-lines'] }), options['min-lines']);
  } catch (err) {
    fail(err.message);
  }
}
