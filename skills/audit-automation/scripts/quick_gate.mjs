#!/usr/bin/env node
// Fast (<30s) deterministic quality gate with zero LLM calls.
// Checks: AST unresolved/gitignored imports, package cycles, Markdown links, large tracked binaries (>10MB),
// obvious hardcoded secret patterns, and optional `.quality-engine.json` customTests.
// Usage: node quick_gate.mjs [projectDir] [--json] [--run-custom-tests]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { verifyMarkdown } from '../../app-audit/scripts/ast/verify-links.mjs';
import { ensureKnowledgeBase } from '../../knowledge-graph/scripts/qe_knowledge.mjs';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const runCustomTests = args.includes('--run-custom-tests');
const targetArg = args.find((a) => !a.startsWith('--')) || process.cwd();
const root = path.resolve(targetArg);

if (!fs.existsSync(root)) {
  console.error(`Directory not found: ${root}`);
  process.exit(2);
}

const isGit = fs.existsSync(path.join(root, '.git'));
const profilePath = path.join(root, '.quality-engine.json');
let profile = {};
if (fs.existsSync(profilePath)) {
  try {
    profile = JSON.parse(fs.readFileSync(profilePath, 'utf8')) || {};
  } catch (err) {
    profile = { _parseError: err.message };
  }
}
const maxFileLines = Number(profile.maxFileLines) > 0 ? Number(profile.maxFileLines) : 800;
const strictHygiene = profile.strictHygiene === true;
const strictOntology = profile.strictOntology === true;

const result = {
  root,
  ok: true,
  checks: {
    knowledgeOntology: {
      ran: false,
      ok: true,
      cacheStatus: 'SKIPPED',
      canonicalHash: null,
      owlConsistent: true,
      shaclViolations: [],
      shaclWarnings: [],
      strict: strictOntology,
    },
    astGraph: { ran: false, ok: true, unresolvedCount: 0, packageCycles: 0 },
    markdownLinks: { ran: false, ok: true, filesChecked: 0, errors: [] },
    largeBinaries: { ran: false, ok: true, files: [] },
    secretScan: { ran: false, ok: true, hits: [] },
    codeHygiene: { ran: false, ok: true, strict: strictHygiene, maxFileLines, oversizedFiles: [], emptyCatchFiles: [] },
    customTests: { ran: false, ok: true, results: [] },
  },
};

if (isGit) {
  const kb = ensureKnowledgeBase(root, { strictOntology });
  const owlConsistent = Boolean(kb.ontologyReport?.owlConsistency?.consistent);
  const shaclViolations = Array.isArray(kb.ontologyReport?.shacl?.violations)
    ? kb.ontologyReport.shacl.violations
    : [];
  const shaclWarnings = Array.isArray(kb.ontologyReport?.shacl?.warnings)
    ? kb.ontologyReport.shacl.warnings
    : [];
  const ontoOk = owlConsistent && shaclViolations.length === 0 && (!strictOntology || shaclWarnings.length === 0);
  result.checks.knowledgeOntology = {
    ran: true,
    ok: ontoOk,
    cacheStatus: kb.cacheStatus,
    canonicalHash: kb.canonicalHash,
    owlConsistent,
    shaclViolations,
    shaclWarnings,
    strict: strictOntology,
  };
  if (!result.checks.knowledgeOntology.ok) result.ok = false;

  const packageCycles = Array.isArray(kb.graph?.packageCycles) ? kb.graph.packageCycles : [];
  const unresolvedImports = Array.isArray(kb.graph?.unresolvedImports) ? kb.graph.unresolvedImports : [];
  const moduleCount = kb.graph?.stats?.modules
    ?? kb.graph?.stats?.files
    ?? (Array.isArray(kb.graph?.nodes) ? kb.graph.nodes.filter((n) => n.type === 'module').length : 0);
  result.checks.astGraph = {
    ran: true,
    ok: packageCycles.length === 0,
    files: moduleCount,
    unresolvedCount: unresolvedImports.length,
    packageCycles: packageCycles.length,
  };
  if (!result.checks.astGraph.ok) result.ok = false;

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);

  // Markdown link integrity on top-level & .agents docs
  const mdFiles = tracked.filter((f) => f.endsWith('.md') && !f.includes('node_modules/') && (f.split('/').length <= 2 || f.startsWith('.agents/')));
  const linkErrors = [];
  for (const rel of mdFiles.slice(0, 40)) {
    const rep = verifyMarkdown(path.join(root, rel), { style: false });
    if (rep.errors.length) linkErrors.push({ file: rel, errors: rep.errors });
  }
  result.checks.markdownLinks = {
    ran: true,
    ok: linkErrors.length === 0,
    filesChecked: Math.min(mdFiles.length, 40),
    errors: linkErrors,
  };
  if (!result.checks.markdownLinks.ok) result.ok = false;

  // Large binaries > 10 MB
  const largeBins = [];
  for (const rel of tracked) {
    const abs = path.join(root, rel);
    try {
      const st = fs.statSync(abs);
      if (st.isFile() && st.size > 10 * 1024 * 1024) largeBins.push({ file: rel, sizeMB: Number((st.size / 1048576).toFixed(2)) });
    } catch {
      // ignore missing working tree file
    }
  }
  result.checks.largeBinaries = { ran: true, ok: largeBins.length === 0, files: largeBins };
  if (!result.checks.largeBinaries.ok) result.ok = false;

  // Obvious secret literal patterns (excluding test/fixture/doc files)
  const SECRET_RE = new RegExp(`(?:${'AI'}za[0-9A-Za-z_-]{35}|${'sk'}-[A-Za-z0-9]{24,}|${'ghp'}_[A-Za-z0-9]{30,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)`);
  const secretHits = [];
  for (const rel of tracked) {
    if (/\.(png|jpg|jpeg|webp|woff2?|ttf|pdf|mp4|wav|lock)$/.test(rel)) continue;
    if (/(^|\/)(__tests__|tests|fixtures)\//.test(rel) || rel.endsWith('.test.js') || rel.endsWith('.test.mjs')) continue;
    try {
      const txt = fs.readFileSync(path.join(root, rel), 'utf8');
      if (SECRET_RE.test(txt)) secretHits.push(rel);
    } catch {
      // ignore binary
    }
  }
  result.checks.secretScan = { ran: true, ok: secretHits.length === 0, hits: secretHits };
  if (!result.checks.secretScan.ok) result.ok = false;

  // Code hygiene warnings: oversized source files (> maxFileLines) & empty catch blocks
  const EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/;
  const oversizedFiles = [];
  const emptyCatchFiles = [];
  for (const rel of tracked) {
    if (!/\.(js|jsx|ts|tsx|mjs|cjs)$/.test(rel)) continue;
    if (/(^|\/)(__tests__|tests|fixtures|dist|build|node_modules)\//.test(rel) || /\.(test|spec)\.(js|jsx|ts|tsx|mjs)$/.test(rel)) continue;
    try {
      const txt = fs.readFileSync(path.join(root, rel), 'utf8');
      const lines = txt.split('\n').length;
      if (lines > maxFileLines) oversizedFiles.push({ file: rel, lines });
      if (EMPTY_CATCH_RE.test(txt)) emptyCatchFiles.push(rel);
    } catch {
      // ignore unreadable file
    }
  }
  const hygieneClean = oversizedFiles.length === 0 && emptyCatchFiles.length === 0;
  result.checks.codeHygiene = {
    ran: true,
    ok: strictHygiene ? hygieneClean : true,
    strict: strictHygiene,
    maxFileLines,
    oversizedFiles,
    emptyCatchFiles,
  };
  if (strictHygiene && !hygieneClean) result.ok = false;
}

if (runCustomTests && Array.isArray(profile.customTests) && profile.customTests.length > 0) {
  const customResults = [];
  for (const cmd of profile.customTests) {
    try {
      execFileSync('bash', ['-lc', cmd], { cwd: root, stdio: 'pipe', timeout: 120000 });
      customResults.push({ cmd, ok: true });
    } catch (err) {
      customResults.push({ cmd, ok: false, status: err.status ?? 1 });
      result.ok = false;
    }
  }
  result.checks.customTests = { ran: true, ok: customResults.every((r) => r.ok), results: customResults };
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const ko = result.checks.knowledgeOntology;
  console.log(`## Quality Engine Quick Gate (${result.ok ? 'PASS ✅' : 'FAIL ❌'})\n`);
  console.log(`- **Knowledge & Ontology Gate** (${strictOntology ? 'strict' : 'standard'}): ${ko.ran ? `${ko.ok ? 'PASS' : 'FAIL'} (cache=${ko.cacheStatus}, sha256=${String(ko.canonicalHash || '').slice(0, 12)}, owl=${ko.owlConsistent ? 'consistent' : 'INCONSISTENT'}, violations=${ko.shaclViolations.length}, warnings=${ko.shaclWarnings.length})` : 'skipped (non-git)'}`);
  if (ko.shaclWarnings.length > 0) {
    console.log(`- **SHACL Warnings** (${strictOntology ? 'blocking' : 'non-blocking'}): ${ko.shaclWarnings.length}`);
    for (const w of ko.shaclWarnings.slice(0, 10)) {
      const loc = w.file ? `${w.file}${w.line ? `:${w.line}` : ''}` : (w.focusNode || '');
      console.log(`  - [${w.shapeId || w.shape || w.sourceShape || 'SHACL'}] ${w.message || ''}${loc ? ` (${loc})` : ''}`);
    }
  }
  console.log(`- **AST Package Cycles**: ${result.checks.astGraph.packageCycles}`);
  console.log(`- **Markdown Link Errors**: ${result.checks.markdownLinks.errors.length}`);
  console.log(`- **Tracked Binaries > 10MB**: ${result.checks.largeBinaries.files.length}`);
  console.log(`- **Secret Pattern Hits**: ${result.checks.secretScan.hits.length}`);
  console.log(`- **Code Hygiene Warnings** (${strictHygiene ? 'strict' : 'non-blocking'}): ${result.checks.codeHygiene.oversizedFiles.length} file(s) > ${maxFileLines}L, ${result.checks.codeHygiene.emptyCatchFiles.length} empty catch(es)`);
}

process.exit(result.ok ? 0 : 1);
