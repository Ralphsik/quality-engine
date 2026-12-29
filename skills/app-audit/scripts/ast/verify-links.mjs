#!/usr/bin/env node
// Validate Markdown files: file link targets, line ranges (#L12 or #L12-L20), internal anchors (GitHub slugs),
// and optional heading style rules (no emojis in headings, '---' separator before each ## section after the first).
// Usage: node verify-links.mjs file.md [other.md...] [--no-style]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, readText, isMain, fail } from './lib.mjs';

const LINK = /\]\(([^)\s]+)\)/g;
const HEADING = /^(#{1,6})\s+(.+?)\s*$/;
const EMOJI = /\p{Extended_Pictographic}/u;

/** GitHub-compatible anchor slug: lowercase, strip punctuation, spaces -> hyphens. */
export function githubSlug(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/ /g, '-');
}

export function verifyMarkdown(file, { style = true, root = null } = {}) {
  const raw = readText(file);
  if (raw === null) return { file, fileLinks: 0, anchors: 0, errors: [`unreadable file: ${file}`], warnings: [] };
  const withoutFences = raw.replace(/```[\s\S]*?```/g, '');
  const headings = parseHeadings(withoutFences);
  const report = { file, fileLinks: 0, anchors: 0, errors: [], warnings: [] };
  const linkText = withoutFences.replace(/``[^\n]*?``/g, '').replace(/`[^`\n]*`/g, '');
  for (const [, target] of linkText.matchAll(LINK)) checkLink(report, file, target, headings.slugs, root);
  if (style) checkStyle(report, withoutFences.split('\n'), headings.list);
  return report;
}

function parseHeadings(text) {
  const list = [];
  const slugs = new Set();
  const seen = new Map();
  text.split('\n').forEach((line, index) => {
    const match = line.match(HEADING);
    if (!match) return;
    const base = githubSlug(match[2]);
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    slugs.add(count ? `${base}-${count}` : base);
    list.push({ level: match[1].length, text: match[2], index });
  });
  return { list, slugs };
}

function safeDecode(str) {
  try {
    return decodeURIComponent(str);
  } catch (err) {
    void err;
    return str;
  }
}

function checkLink(report, file, target, slugs, root = null) {
  if (/^(https?:|mailto:|customization:)/.test(target)) return;
  if (target.startsWith('#')) {
    report.anchors += 1;
    if (!slugs.has(safeDecode(target.slice(1)))) report.errors.push(`missing anchor: ${target}`);
    return;
  }
  report.fileLinks += 1;
  const [rawPath, fragment] = target.split('#');
  const decoded = safeDecode(rawPath);
  if (root && decoded.startsWith('file://')) {
    report.errors.push(`disallowed file:// link outside repo: ${target}`);
    return;
  }
  let abs;
  try {
    abs = decoded.startsWith('file://') ? fileURLToPath(decoded) : path.resolve(path.dirname(file), decoded);
  } catch (err) {
    void err;
    report.errors.push(`invalid link path: ${target}`);
    return;
  }
  if (root) {
    const absRoot = path.resolve(root);
    const rel = path.relative(absRoot, abs);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      report.errors.push(`link escapes repository root: ${target}`);
      return;
    }
    if (fs.existsSync(abs) && fs.existsSync(absRoot)) {
      const realRel = path.relative(fs.realpathSync(absRoot), fs.realpathSync(abs));
      if (realRel === '..' || realRel.startsWith(`..${path.sep}`) || path.isAbsolute(realRel)) {
        report.errors.push(`symlink link escapes repository root: ${target}`);
        return;
      }
    }
  }
  if (!fs.existsSync(abs)) {
    report.errors.push(`missing target: ${target}`);
    return;
  }
  const lineRef = fragment?.match(/^L(\d+)(?:-L(\d+))?$/);
  if (!lineRef || fs.statSync(abs).isDirectory()) return;
  const total = (readText(abs) || '').split('\n').length;
  const last = Number(lineRef[2] || lineRef[1]);
  if (last > total) report.errors.push(`line out of range: ${target} (${total} lines)`);
}

function checkStyle(report, lines, headings) {
  for (const h of headings) if (EMOJI.test(h.text)) report.errors.push(`emoji in heading: "${h.text}"`);
  const sections = headings.filter((h) => h.level === 2);
  for (const h of sections.slice(1)) {
    let i = h.index - 1;
    while (i >= 0 && !lines[i].trim()) i -= 1;
    if (lines[i]?.trim() !== '---') report.warnings.push(`missing "---" before "## ${h.text}"`);
  }
}

function print(report) {
  const status = report.errors.length ? '❌' : '✅';
  console.log(`${status} ${report.file}: ${report.fileLinks} file links, ${report.anchors} internal anchors, `
    + `${report.errors.length} error(s), ${report.warnings.length} warning(s)`);
  for (const e of report.errors) console.log(`  - error: ${e}`);
  for (const w of report.warnings) console.log(`  - warning: ${w}`);
}

if (isMain(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2), { 'no-style': { type: 'boolean', default: false } });
  if (!options._.length) fail('specify at least one Markdown file');
  const reports = options._.map((f) => verifyMarkdown(path.resolve(f), { style: !options['no-style'] }));
  reports.forEach(print);
  process.exitCode = reports.some((r) => r.errors.length) ? 1 : 0;
}
