#!/usr/bin/env node
// Fast (<30s) deterministic quality gate with zero LLM calls.
// Checks: Knowledge/OWL/SHACL gate, AST cycles, Markdown links, large binaries (>10MB),
// hardcoded secret patterns, code hygiene, and opt-in `.quality-engine.json` customTests.
// Works on git repositories, monorepo subdirectories, and non-git directories.
// Usage: node quick_gate.mjs [projectDir] [--json] [--run-custom-tests]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { verifyMarkdown } from '../../app-audit/scripts/ast/verify-links.mjs';
import { ensureKnowledgeBase } from '../../knowledge-graph/scripts/qe_knowledge.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage']);
const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|pdf|mp3|mp4|wav|zip|gz|tgz|jar|apk|aab|so|dylib|bin|sqlite|lock)$/i;
const SECRET_RE = new RegExp(`(?:${'AI'}za[0-9A-Za-z_-]{35}|${'sk'}_(?:live|test)_[A-Za-z0-9]{16,}|${'sk'}-[A-Za-z0-9]{24,}|${'ghp'}_[A-Za-z0-9]{30,}|${'xox'}[baprs]-[A-Za-z0-9-]{16,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)`);
const CLIENT_ENV_PREFIXES = ['VI' + 'TE', 'NEXT_' + 'PUBLIC', 'REACT_' + 'APP', 'EXPO_' + 'PUBLIC', 'NUXT_' + 'PUBLIC'].join('|');
const CLIENT_ENV_SECRETS = ['SEC' + 'RET', 'SERVICE_' + 'KEY', 'SERVICE_' + 'ROLE', 'PRIVATE_' + 'KEY', 'DB_' + 'PASSWORD', 'DATABASE_' + 'URL', 'ADMIN_' + 'KEY', 'MASTER_' + 'KEY'].join('|');
const CLIENT_ENV_SECRET_RE = new RegExp(`\\b(?:${CLIENT_ENV_PREFIXES})_[A-Z0-9_]*(?:${CLIENT_ENV_SECRETS})[A-Z0-9_]*\\b`);
const EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/;
const CODE_HYGIENE_RE = /\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|java)$/;

function walkFiles(root, ignorePrefix, dir = '', out = []) {
  const fullDir = path.join(root, dir);
  let entries = [];
  try {
    entries = fs.readdirSync(fullDir, { withFileTypes: true });
  } catch (err) {
    process.stderr.write(`[quick_gate] unreadable directory ${dir || '.'}: ${err.message}\n`);
    return out;
  }
  for (const ent of entries) {
    const rel = dir ? `${dir}/${ent.name}` : ent.name;
    if (rel === ignorePrefix || rel.startsWith(`${ignorePrefix}/`)) continue;
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walkFiles(root, ignorePrefix, rel, out);
    } else if (ent.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

function listProjectFiles(root, knowledgeDirRel) {
  const ignore = String(knowledgeDirRel || 'graphify-out').replace(/\\/g, '/').replace(/\/+$/, '');
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const tracked = out.split('\0').filter((f) => f && f !== ignore && !f.startsWith(`${ignore}/`));
    if (tracked.length > 0) return tracked;
  } catch (err) {
    void err;
  }
  return walkFiles(root, ignore);
}

function loadProfile(root) {
  const profilePath = path.join(root, '.quality-engine.json');
  if (!fs.existsSync(profilePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    return { _parseError: err.message };
  }
}

function runKnowledgeAndAstCheck(root, strictOntology) {
  const kb = ensureKnowledgeBase(root, { strictOntology });
  const owlConsistent = Boolean(kb.ontologyReport?.owlConsistency?.consistent);
  const shaclViolations = Array.isArray(kb.ontologyReport?.shacl?.violations) ? kb.ontologyReport.shacl.violations : [];
  const shaclWarnings = Array.isArray(kb.ontologyReport?.shacl?.warnings) ? kb.ontologyReport.shacl.warnings : [];
  const shaclStatus = kb.ontologyReport?.shacl?.status || 'CONFORMANT';
  const ontoOk = owlConsistent && shaclViolations.length === 0 && (!strictOntology || shaclWarnings.length === 0);
  const packageCycles = Array.isArray(kb.graph?.packageCycles) ? kb.graph.packageCycles : [];
  const unresolvedImports = Array.isArray(kb.graph?.unresolvedImports) ? kb.graph.unresolvedImports : [];
  const moduleCount = kb.graph?.stats?.moduleCount
    ?? kb.graph?.stats?.modules
    ?? (Array.isArray(kb.graph?.nodes) ? kb.graph.nodes.filter((n) => n.type === 'module').length : 0);
  return {
    knowledgeOntology: {
      ran: true, ok: ontoOk, cacheStatus: kb.cacheStatus, canonicalHash: kb.canonicalHash,
      owlConsistent, shaclStatus, shaclViolations, shaclWarnings, strict: strictOntology,
    },
    astGraph: {
      ran: true, ok: packageCycles.length === 0, files: moduleCount,
      unresolvedCount: unresolvedImports.length, packageCycles: packageCycles.length,
    },
  };
}

function runMarkdownCheck(root, files) {
  const mdFiles = files.filter((f) => f.endsWith('.md') && !f.includes('node_modules/') && (f.split('/').length <= 2 || f.startsWith('.agents/')));
  const errors = [];
  for (const rel of mdFiles.slice(0, 40)) {
    const rep = verifyMarkdown(path.join(root, rel), { style: false });
    if (rep.errors.length) errors.push({ file: rel, errors: rep.errors });
  }
  return { ran: true, ok: errors.length === 0, filesChecked: Math.min(mdFiles.length, 40), errors };
}

function runBinaryAndSecretCheck(root, files) {
  const largeBins = [];
  const secretHits = [];
  for (const rel of files) {
    const abs = path.join(root, rel);
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      if (st.size > 10 * 1024 * 1024) largeBins.push({ file: rel, sizeMB: Number((st.size / 1048576).toFixed(2)) });
      if (st.size > 2 * 1024 * 1024 || BINARY_EXT_RE.test(rel)) continue;
      if (/(^|\/)(__tests__|tests|fixtures)\//.test(rel) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel)) continue;
      const txt = fs.readFileSync(abs, 'utf8');
      if (!txt.includes('\0')) {
        const isDoc = /\.(?:md|txt|rst)$/i.test(rel);
        if (SECRET_RE.test(txt) || (!isDoc && CLIENT_ENV_SECRET_RE.test(txt))) secretHits.push(rel);
      }
    } catch (err) {
      void err;
    }
  }
  return {
    largeBinaries: { ran: true, ok: largeBins.length === 0, files: largeBins },
    secretScan: { ran: true, ok: secretHits.length === 0, hits: secretHits },
  };
}

function runHygieneCheck(root, files, maxFileLines, strictHygiene) {
  const oversizedFiles = [];
  const emptyCatchFiles = [];
  for (const rel of files) {
    if (!CODE_HYGIENE_RE.test(rel)) continue;
    if (/(^|\/)(__tests__|tests|fixtures|dist|build|node_modules)\//.test(rel) || /\.(test|spec)\.(js|jsx|ts|tsx|mjs)$/.test(rel)) continue;
    try {
      const txt = fs.readFileSync(path.join(root, rel), 'utf8');
      const lines = txt.split('\n').length;
      if (lines > maxFileLines) oversizedFiles.push({ file: rel, lines });
      const stripped = txt.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      if (/\.(js|jsx|ts|tsx|mjs|cjs|java)$/.test(rel) && EMPTY_CATCH_RE.test(stripped)) emptyCatchFiles.push(rel);
    } catch (err) {
      void err;
    }
  }
  const clean = oversizedFiles.length === 0 && emptyCatchFiles.length === 0;
  return { ran: true, ok: strictHygiene ? clean : true, strict: strictHygiene, maxFileLines, oversizedFiles, emptyCatchFiles };
}

function runCustomTestsCheck(root, profile, runCustomTests) {
  if (!runCustomTests || !Array.isArray(profile.customTests) || profile.customTests.length === 0) {
    return { ran: false, ok: true, results: [] };
  }
  const results = [];
  for (const cmd of profile.customTests) {
    if (typeof cmd !== 'string' || !cmd.trim()) {
      results.push({ cmd, ok: false, status: 2, error: 'Invalid customTest command: expected non-empty string' });
      continue;
    }
    try {
      execFileSync('bash', ['-lc', cmd], { cwd: root, stdio: 'pipe', timeout: 120000 });
      results.push({ cmd, ok: true });
    } catch (err) {
      results.push({ cmd, ok: false, status: err.status ?? 1 });
    }
  }
  return { ran: true, ok: results.every((r) => r.ok), results };
}

function printHumanSummary(result, strictOntology, strictHygiene, maxFileLines) {
  const ko = result.checks.knowledgeOntology;
  console.log(`## Quality Engine Quick Gate (${result.ok ? 'PASS ✅' : 'FAIL ❌'})\n`);
  console.log(`- **Knowledge & Ontology Gate** (${strictOntology ? 'strict' : 'standard'}): ${ko.ok ? 'PASS' : 'FAIL'} (cache=${ko.cacheStatus}, sha256=${String(ko.canonicalHash || '').slice(0, 12)}, owl=${ko.owlConsistent ? 'consistent' : 'INCONSISTENT'}, shacl=${ko.shaclStatus}, violations=${ko.shaclViolations.length}, warnings=${ko.shaclWarnings.length})`);
  if (ko.shaclWarnings.length > 0) {
    console.log(`- **SHACL Warnings** (${strictOntology ? 'blocking' : 'non-blocking'}): ${ko.shaclWarnings.length}`);
    for (const w of ko.shaclWarnings.slice(0, 10)) {
      const loc = w.file ? `${w.file}${w.line ? `:${w.line}` : ''}` : (w.focusNode || '');
      console.log(`  - [${w.shapeId || w.shape || w.sourceShape || 'SHACL'}] ${w.message || ''}${loc ? ` (${loc})` : ''}`);
    }
  }
  console.log(`- **AST Package Cycles**: ${result.checks.astGraph.packageCycles} (unresolved imports: ${result.checks.astGraph.unresolvedCount})`);
  console.log(`- **Markdown Link Errors**: ${result.checks.markdownLinks.errors.length}`);
  console.log(`- **Large Binaries > 10MB**: ${result.checks.largeBinaries.files.length}`);
  console.log(`- **Secret Pattern Hits**: ${result.checks.secretScan.hits.length}`);
  console.log(`- **Code Hygiene Warnings** (${strictHygiene ? 'strict' : 'non-blocking'}): ${result.checks.codeHygiene.oversizedFiles.length} file(s) > ${maxFileLines}L, ${result.checks.codeHygiene.emptyCatchFiles.length} empty catch(es)`);
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const runCustomTests = args.includes('--run-custom-tests');
  const targetArg = args.find((a) => !a.startsWith('--')) || process.cwd();
  const root = path.resolve(targetArg);
  if (!fs.existsSync(root)) {
    console.error(`Directory not found: ${root}`);
    process.exit(2);
  }
  const profile = loadProfile(root);
  const maxFileLines = Number(profile.maxFileLines) > 0 ? Number(profile.maxFileLines) : 800;
  const strictHygiene = profile.strictHygiene === true;
  const strictOntology = profile.strictOntology === true;
  const knowledgeDirRel = typeof profile.knowledgeDir === 'string' && profile.knowledgeDir.trim() ? profile.knowledgeDir.trim() : 'graphify-out';
  const files = listProjectFiles(root, knowledgeDirRel);

  const { knowledgeOntology, astGraph } = runKnowledgeAndAstCheck(root, strictOntology);
  const markdownLinks = runMarkdownCheck(root, files);
  const { largeBinaries, secretScan } = runBinaryAndSecretCheck(root, files);
  const codeHygiene = runHygieneCheck(root, files, maxFileLines, strictHygiene);
  const customTests = runCustomTestsCheck(root, profile, runCustomTests);

  const checks = { knowledgeOntology, astGraph, markdownLinks, largeBinaries, secretScan, codeHygiene, customTests };
  const ok = Object.values(checks).every((c) => c.ok);
  const result = { root, ok, checks };

  if (asJson) console.log(JSON.stringify(result, null, 2));
  else printHumanSummary(result, strictOntology, strictHygiene, maxFileLines);
  process.exit(ok ? 0 : 1);
}

main();
