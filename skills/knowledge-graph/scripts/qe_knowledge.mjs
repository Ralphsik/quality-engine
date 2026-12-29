#!/usr/bin/env node
// Copyright 2026 Quality Engine Contributors. Licensed under Apache-2.0.
// Unified Graphify + OntoSource + Ontosphere first-line CLI and module API.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOrUpdateGraph, computeBlastRadius, computeRepoFingerprint, explainEntity, findShortestPath, queryGraph } from './graph_builder.mjs';
import { buildAndReasonOntology, modifyOntologyAxiom } from './ontology_engine.mjs';
import { SCHEMA_VERSION, assertRealpathWithinRoot, atomicWriteFileSync, computeOntologyMetaDigest } from './path_guard.mjs';
import { readProvenance } from './rdf_store.mjs';
import { verifyAndPersistOntology } from './shacl_repair_engine.mjs';

const BRIEF_CHAR_CAP = 4400;
const LENS_BRIEF_CHAR_CAP = 2400;
const SAFE_GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/~^@-]*$/;

const LENS_SPECS = {
  'security-rbac': { re: /auth|rbac|role|perm|rule|guard|token|hmac|secret|kyc|admin|security|session|uid|public|idor|otp|xss|sql|upload|prompt|llm|injection/i, kinds: ['entrypoint', 'route'], shapes: ['SensitiveCollectionGuardShape', 'BoundaryValidationShape', 'InjectionSafetyShape', 'UploadValidationShape', 'PromptInjectionGuardShape'], nodeTypes: ['security_rule', 'collection'] },
  'financial-transactions': { re: /wallet|payment|transaction|payout|ledger|refund|billing|balance|escrow|money|price|amount|fee|transfer|credit|debit|promo|coupon|quantity|cart|checkout/i, kinds: [], shapes: ['FinancialAtomicityShape', 'ServerFinancialAtomicityShape', 'SensitiveCollectionGuardShape'], nodeTypes: ['collection'] },
  'cloud-cost-perf': { re: /listener|snapshot|interval|query|cache|batch|cron|function|trigger|worker|perf|cost|index|storage|cloud/i, kinds: [], shapes: ['RealtimeCleanupShape', 'PackageCycleShape'], nodeTypes: ['package'] },
  'routes-navigation': { re: /route|nav|page|screen|layout|link|redirect|router|path|tab|menu|modal|deep/i, kinds: ['route'], shapes: ['CleanArchitectureUIShape', 'BoundaryValidationShape'], nodeTypes: [] },
  'seo-legal-compliance': { re: /seo|meta|sitemap|robots|privacy|terms|legal|consent|gdpr|compliance|policy|cookie|head|og:|manifest|license|notice/i, kinds: [], shapes: ['BoundaryValidationShape'], nodeTypes: ['doc_concept'] },
  'ux-a11y-offline': { re: /a11y|aria|label|focus|keyboard|offline|service.?worker|error|loading|empty|toast|dialog|form|ux|accessib|i18n/i, kinds: ['ui-component'], shapes: ['CleanArchitectureUIShape', 'RealtimeCleanupShape'], nodeTypes: [] },
  'architecture-shared-hygiene': { re: /shared|util|lib|core|index|helper|cycle|dead|dup|config|types|schema|model|architecture|contract/i, kinds: ['config'], shapes: ['PackageCycleShape', 'CleanArchitectureUIShape', 'CriticalHubTestShape'], nodeTypes: ['package'] },
  'mobile-release-readiness': { re: /mobile|android|ios|expo|capacitor|cordova|app\.json|plist|gradle|splash|icon|permission|push|notif|native|release|store/i, kinds: [], shapes: ['BoundaryValidationShape', 'RealtimeCleanupShape', 'CriticalHubTestShape'], nodeTypes: [] },
};

function readJsonFile(filePath, warnLabel = null) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (warnLabel) process.stderr.write(`[qe_knowledge] Failed to parse ${warnLabel}: ${err.message}\n`);
    return null;
  }
}

export function assertValidGitRef(ref, label = 'ref') {
  if (typeof ref !== 'string' || !SAFE_GIT_REF_RE.test(ref) || ref.includes('..') || ref.startsWith('-')) {
    throw new Error(`Invalid git ${label}: "${ref}"`);
  }
  return ref;
}

function loadKnowledgeConfig(root) {
  const absRoot = path.resolve(root);
  const raw = readJsonFile(path.join(absRoot, '.quality-engine.json'), '.quality-engine.json');
  const profile = raw && typeof raw === 'object' ? raw : {};
  const knowledgeDirRel = typeof profile.knowledgeDir === 'string' && profile.knowledgeDir.trim()
    ? profile.knowledgeDir.trim().replace(/\\/g, '/').replace(/\/+$/, '') : 'graphify-out';
  let knowledgeDir;
  try {
    knowledgeDir = assertRealpathWithinRoot(absRoot, knowledgeDirRel, { allowEqual: false, label: 'knowledgeDir' });
  } catch (err) {
    throw new Error(`Invalid knowledgeDir "${knowledgeDirRel}": ${err.message}`);
  }
  const rel = path.relative(absRoot, knowledgeDir);
  return { profile, knowledgeDirRel: rel.split(path.sep).join('/'), knowledgeDir, strictOntology: profile.strictOntology === true };
}

function buildPaths(knowledgeDir) {
  const ontoDir = path.join(knowledgeDir, 'ontology');
  return {
    knowledgeDir, ontoDir,
    manifestJson: path.join(knowledgeDir, 'manifest.json'),
    graphJson: path.join(knowledgeDir, 'graph.json'),
    graphReport: path.join(knowledgeDir, 'GRAPH_REPORT.md'),
    graphHtml: path.join(knowledgeDir, 'graph.html'),
    firstLineBrief: path.join(knowledgeDir, 'FIRST_LINE_BRIEF.md'),
    ontologyTtl: path.join(ontoDir, 'ontology.ttl'),
    ontologyJsonLd: path.join(ontoDir, 'ontology.jsonld'),
    shapesTtl: path.join(ontoDir, 'shapes.ttl'),
    canonicalNq: path.join(ontoDir, 'canonical.nq'),
    canonicalSha: path.join(ontoDir, 'canonical.sha256'),
    reasoningReport: path.join(ontoDir, 'reasoning-report.json'),
    ontoReport: path.join(ontoDir, 'ONTO_REPORT.md'),
    provLog: path.join(ontoDir, 'prov-log.jsonl'),
  };
}

function capText(text, maxChars) {
  if (text.length <= maxChars) return text;
  const cut = text.lastIndexOf('\n', maxChars - 24);
  return `${text.slice(0, cut > 200 ? cut : maxChars - 24)}\n...(truncated)\n`;
}

function fmtLoc(item) {
  if (!item?.file) return item?.focusNode || item?.subject || 'unknown';
  return item.line ? `${item.file}:${item.line}` : item.file;
}

function fmtJustification(item) {
  if (item?.message) return item.message;
  if (Array.isArray(item?.justification)) return item.justification.filter(Boolean).join('; ');
  return item?.justification || '';
}

function fmtShape(item) {
  return item?.shapeId || item?.shape || item?.sourceShape || '';
}

function summarizeReportCounts(graph, report) {
  const gs = graph?.stats || {};
  const shapeStats = Array.isArray(report?.shacl?.shapeStats) ? report.shacl.shapeStats : [];
  const active = shapeStats.filter((s) => !s.silent && (s.focusNodeCount ?? 0) > 0).length;
  return {
    nodes: gs.nodes ?? gs.nodeCount ?? graph?.nodes?.length ?? 0,
    edges: gs.edges ?? gs.edgeCount ?? graph?.edges?.length ?? 0,
    communities: gs.communities ?? gs.communityCount ?? graph?.communities?.length ?? 0,
    hubs: graph?.hubs?.length ?? gs.hubs ?? 0,
    active,
    silent: shapeStats.length - active,
  };
}

function formatFirstLineBrief({ ok, cacheStatus, graph, report }) {
  const c = summarizeReportCounts(graph, report);
  const owl = report?.owlConsistency || { consistent: true, unsatisfiableClasses: [], clashes: [] };
  const shaclStatus = report?.shacl?.status || (ok ? 'CONFORMANT' : 'NON_CONFORMANT');
  const violations = Array.isArray(report?.shacl?.violations) ? report.shacl.violations : [];
  const warnings = Array.isArray(report?.shacl?.warnings) ? report.shacl.warnings : [];
  const repairs = Array.isArray(report?.repairs) ? report.repairs : [];
  const drift = report?.semanticDrift || {};
  const statusLabel = !ok ? 'NO-GO ❌' : (shaclStatus === 'INCONCLUSIVE' ? 'INCONCLUSIVE ⚠️ (0 active SHACL shapes)' : 'GO ✅');
  const lines = [
    '# Quality Engine First-Line Brief', '',
    `- **Status:** ${statusLabel} | **Cache:** ${cacheStatus}`,
    `- **Canonical SHA-256:** \`${report?.canonicalHash || 'n/a'}\``,
    `- **Graph:** ${c.nodes} nodes, ${c.edges} edges, ${c.communities} communities, ${c.hubs} hubs, ${(graph?.packageCycles || []).length} pkg cycles, ${(graph?.deadFiles || []).length} dead files`,
    `- **Ontology:** OWL ${owl.consistent ? 'consistent' : 'inconsistent'} (${(owl.unsatisfiableClasses || []).length} unsat, ${(owl.clashes || []).length} clashes) | SHACL ${shaclStatus} (${violations.length} violations, ${warnings.length} warnings) | Shapes ${c.active} active / ${c.silent} silent`,
  ];
  if (shaclStatus === 'INCONCLUSIVE') {
    lines.push('- **Note:** SHACL coverage is `INCONCLUSIVE` because 0 shapes matched focus nodes on this codebase; do not treat as blind conformance.');
  }
  const blockers = [
    ...(owl.clashes || []).map((x) => `OWL: ${fmtLoc(x)} — ${fmtJustification(x) || 'disjointness clash'}`),
    ...violations.map((v) => `SHACL: ${fmtLoc(v)} — ${fmtShape(v) || 'violation'}: ${v.message || v.detail || ''}`),
  ];
  if (blockers.length) lines.push('', '## Blocking Violations & OWL Clashes', ...blockers.slice(0, 8).map((b) => `- ${b.trim()}`));
  const safeRepairs = repairs.filter((r) => !r.destroysGuard && r.guardCost === 0);
  if (safeRepairs.length) {
    lines.push('', '## Verified Repairs', ...safeRepairs.slice(0, 6).map((r) => `- [${r.verifiedConsistent ? 'verified' : 'candidate'}, cost=${r.guardCost}] ${fmtLoc(r)}: ${r.action}`));
  }
  const topHubs = (graph?.hubs || []).slice(0, 5).map((h) => (typeof h === 'string' ? h : (h.file || h.label || h.id)));
  const topComms = (graph?.communities || []).slice(0, 5).map((cm) => `${cm.label || cm.id}(${(cm.nodeIds || []).length})`);
  if (topHubs.length || topComms.length) {
    lines.push('', '## Top Hubs & Communities');
    if (topHubs.length) lines.push(`- **Hubs:** ${topHubs.join(', ')}`);
    if (topComms.length) lines.push(`- **Communities:** ${topComms.join(', ')}`);
  }
  const undoc = Array.isArray(drift.undocumentedSensitiveCollections) ? drift.undocumentedSensitiveCollections : [];
  const unmapped = Array.isArray(drift.unmappedConcepts) ? drift.unmappedConcepts : [];
  if (undoc.length || unmapped.length) {
    lines.push('', '## Semantic Drift');
    if (undoc.length) lines.push(`- **Undocumented sensitive collections:** ${undoc.slice(0, 6).map((x) => (typeof x === 'string' ? x : x.name || x.label || x.id)).join(', ')}`);
    if (unmapped.length) lines.push(`- **Unmapped concepts:** ${unmapped.slice(0, 6).map((x) => (typeof x === 'string' ? x : x.label || x.title || x.id)).join(', ')}`);
  }
  lines.push('', '## Drilldown', '- Use `query`, `path`, `explain`, `blast-radius`, or `lens-context --lens <name>` before scanning the repo.');
  return capText(`${lines.join('\n')}\n`, BRIEF_CHAR_CAP);
}

function computeCustomAxiomsDigest(ontoDir) {
  const customPath = path.join(ontoDir, 'custom-axioms.json');
  if (!fs.existsSync(customPath)) return 'none';
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(customPath)).digest('hex');
  } catch (err) {
    void err;
    return 'error';
  }
}

function tryReadCache(paths, treeDigest, metaDigest, customAxiomsDigest, effStrict) {
  const required = [
    paths.manifestJson, paths.graphJson, paths.graphReport, paths.graphHtml,
    paths.firstLineBrief, paths.ontologyTtl, paths.ontologyJsonLd, paths.shapesTtl,
    paths.canonicalNq, paths.canonicalSha, paths.reasoningReport, paths.ontoReport,
  ];
  if (!required.every((p) => fs.existsSync(p))) return null;
  const manifest = readJsonFile(paths.manifestJson);
  if (!manifest || manifest.schemaVersion !== SCHEMA_VERSION) return null;
  if (manifest.treeDigest !== treeDigest || manifest.metaDigest !== metaDigest) return null;
  if ((manifest.customAxiomsDigest ?? 'none') !== customAxiomsDigest) return null;
  if (Boolean(manifest.strictOntology) !== Boolean(effStrict)) return null;
  const graph = readJsonFile(paths.graphJson);
  const ontologyReport = readJsonFile(paths.reasoningReport);
  if (!graph || !ontologyReport) return null;
  if (ontologyReport.strict !== undefined && Boolean(ontologyReport.strict) !== Boolean(effStrict)) return null;
  const firstLineBrief = fs.readFileSync(paths.firstLineBrief, 'utf8');
  if (!firstLineBrief.trim()) return null;
  return {
    ok: Boolean(ontologyReport.ok), cacheStatus: 'CACHE_HIT', changedFiles: [], knowledgeDir: paths.knowledgeDir,
    canonicalHash: ontologyReport.canonicalHash, graph, graphSummary: graph.stats,
    ontologyReport, firstLineBrief, paths,
  };
}

export function ensureKnowledgeBase(root = process.cwd(), { force = false, strictOntology } = {}) {
  const absRoot = path.resolve(root);
  const cfg = loadKnowledgeConfig(absRoot);
  const paths = buildPaths(cfg.knowledgeDir);
  const effStrict = Boolean(strictOntology ?? cfg.strictOntology);
  const fp = computeRepoFingerprint(absRoot, cfg.knowledgeDirRel);
  const metaDigest = computeOntologyMetaDigest(cfg.profile);
  const customAxiomsDigest = computeCustomAxiomsDigest(paths.ontoDir);
  if (!force) {
    const cached = tryReadCache(paths, fp.treeDigest, metaDigest, customAxiomsDigest, effStrict);
    if (cached) return cached;
  }
  fs.mkdirSync(cfg.knowledgeDir, { recursive: true });
  const graphRes = buildOrUpdateGraph(absRoot, {
    knowledgeDir: cfg.knowledgeDir, force, profile: cfg.profile, fingerprint: fp, metaDigest,
  });
  const ontoRes = buildAndReasonOntology(graphRes.graph, { root: absRoot, ontoDir: paths.ontoDir, profile: cfg.profile });
  const ontologyReport = verifyAndPersistOntology(ontoRes, {
    ontoDir: paths.ontoDir, hasRulesFile: Boolean(graphRes.graph.hasRulesFile), strictOntology: effStrict,
  });
  const cacheStatus = graphRes.status === 'CACHE_HIT' ? 'CREATED' : graphRes.status;
  const firstLineBrief = formatFirstLineBrief({ ok: ontologyReport.ok, cacheStatus, graph: graphRes.graph, report: ontologyReport });
  atomicWriteFileSync(paths.firstLineBrief, firstLineBrief, 'utf8');
  atomicWriteFileSync(paths.manifestJson, `${JSON.stringify({
    schemaVersion: SCHEMA_VERSION, treeDigest: fp.treeDigest, metaDigest, customAxiomsDigest, strictOntology: effStrict,
    headSha: fp.headSha, canonicalHash: ontologyReport.canonicalHash, updatedAt: new Date().toISOString(),
  }, null, 2)}\n`, 'utf8');
  return {
    ok: Boolean(ontologyReport.ok), cacheStatus, changedFiles: graphRes.changedFiles || [],
    knowledgeDir: cfg.knowledgeDir, canonicalHash: ontologyReport.canonicalHash,
    graph: graphRes.graph, graphSummary: graphRes.graph.stats, ontologyReport, firstLineBrief, paths,
  };
}

function getLensSpec(lensName) {
  if (LENS_SPECS[lensName]) return LENS_SPECS[lensName];
  const tokens = String(lensName || '').split(/[^a-z0-9]+/i).filter((t) => t.length > 2);
  return { re: new RegExp(tokens.length ? tokens.join('|') : '.*', 'i'), kinds: [], shapes: [], nodeTypes: [] };
}

function matchesText(item, re) {
  const just = Array.isArray(item?.justification) ? item.justification.join(' ') : item?.justification;
  return re.test([item?.id, item?.label, item?.file, item?.name, item?.title, item?.focusNode,
    item?.subject, item?.message, just, fmtShape(item)].filter(Boolean).join(' '));
}

function matchesNodeForLens(node, lensName, spec) {
  if (spec.nodeTypes.includes(node.type) || spec.kinds.includes(node.kind)) return true;
  if (lensName === 'financial-transactions' && node.isFinancial) return true;
  if (lensName === 'security-rbac' && (node.isSensitive || node.publicWrite || node.hasRule || node.hasUnsanitizedXssSink || node.hasUnsafeSqlConcat || node.isFileUploadHandler || node.isAiPromptModule)) return true;
  if ((lensName === 'cloud-cost-perf' || lensName === 'ux-a11y-offline') && (node.realtimeListeners || 0) > (node.cleanupDisposers || 0)) return true;
  if (lensName === 'architecture-shared-hygiene' && node.inCycle) return true;
  return matchesText(node, spec.re);
}

function buildPriorityFiles(owlClashes, shaclFindings, nodes) {
  const seen = new Set();
  const out = [];
  const push = (file, line, reason) => {
    if (!file || seen.has(file) || out.length >= 20) return;
    seen.add(file);
    out.push({ file, line: line || 1, reason });
  };
  for (const c of owlClashes) push(c.file, c.line, `OWL clash: ${fmtJustification(c) || 'inconsistency'}`);
  for (const f of shaclFindings) push(f.file, f.line, `${f.severity || 'SHACL'}: ${fmtShape(f) || f.message}`);
  for (const n of nodes) if (n.file) push(n.file, n.line, `${n.kind || n.type}: ${n.label || n.id}`);
  return out;
}

function formatLensBrief(lensName, canonicalHash, communities, clashes, findings, priorityFiles) {
  const lines = [
    `# Lens Context: ${lensName}`,
    `- **Canonical SHA-256:** \`${canonicalHash || 'n/a'}\``,
    `- **Communities:** ${communities.length} | **OWL Clashes:** ${clashes.length} | **SHACL Findings:** ${findings.length}`,
  ];
  if (clashes.length) lines.push('', '## OWL Clashes', ...clashes.slice(0, 5).map((c) => `- ${fmtLoc(c)}: ${fmtJustification(c) || 'inconsistency'}`));
  if (findings.length) lines.push('', '## SHACL Findings', ...findings.slice(0, 8).map((f) => `- [${f.severity || 'Finding'}] ${fmtLoc(f)}: ${fmtShape(f) ? `${fmtShape(f)} — ` : ''}${f.message || ''}`));
  if (priorityFiles.length) lines.push('', '## Priority Files', ...priorityFiles.slice(0, 10).map((p) => `- \`${p.file}:${p.line}\` — ${p.reason}`));
  return capText(`${lines.join('\n')}\n`, LENS_BRIEF_CHAR_CAP);
}

export function getLensContext(root, lensName) {
  const kb = ensureKnowledgeBase(root);
  const spec = getLensSpec(lensName);
  const nodes = (kb.graph.nodes || []).filter((n) => matchesNodeForLens(n, lensName, spec));
  const nodeIds = new Set(nodes.map((n) => n.id));
  const files = new Set(nodes.map((n) => n.file).filter(Boolean));
  const cols = new Set(nodes.filter((n) => n.type === 'collection').map((n) => n.name || n.label));
  const relevantCommunities = (kb.graph.communities || []).filter(
    (c) => (c.nodeIds || []).some((id) => nodeIds.has(id)) || spec.re.test(`${c.label || ''} ${c.dominantKind || ''}`),
  );
  const matchF = (f) => spec.shapes.some((s) => String(fmtShape(f)).includes(s))
    || (f.file && files.has(f.file))
    || [...cols].some((col) => col && `${f.focusNode || ''} ${fmtJustification(f)}`.includes(col))
    || matchesText(f, spec.re);
  const owlClashes = (kb.ontologyReport?.owlConsistency?.clashes || []).filter(matchF);
  const shaclFindings = [...(kb.ontologyReport?.shacl?.violations || []), ...(kb.ontologyReport?.shacl?.warnings || [])].filter(matchF);
  const priorityFiles = buildPriorityFiles(owlClashes, shaclFindings, nodes);
  const markdownBrief = formatLensBrief(lensName, kb.canonicalHash, relevantCommunities, owlClashes, shaclFindings, priorityFiles);
  return { lens: lensName, canonicalHash: kb.canonicalHash, relevantCommunities, shaclFindings, owlClashes, priorityFiles, markdownBrief };
}

function resolveGitChangedFiles(absRoot, files, baseSha, headSha) {
  const norm = (f) => f.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (Array.isArray(files) && files.length > 0) return [...new Set(files.map(norm).filter(Boolean))];
  if (baseSha) assertValidGitRef(baseSha, 'baseSha');
  assertValidGitRef(headSha, 'headSha');
  try {
    const args = baseSha
      ? ['diff', '--name-only', '-z', `${baseSha}..${headSha}`, '--']
      : ['status', '--porcelain', '-z'];
    const out = execFileSync('git', args, { cwd: absRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    const parts = out.split('\0').filter(Boolean);
    if (baseSha) return [...new Set(parts.map(norm).filter(Boolean))];
    const res = [];
    for (let i = 0; i < parts.length; i += 1) {
      const entry = parts[i];
      if (entry.length < 4) continue;
      const xy = entry.slice(0, 2);
      const file = norm(entry.slice(3));
      if (file) res.push(file);
      if ((xy.includes('R') || xy.includes('C')) && parts[i + 1]) i += 1;
    }
    return [...new Set(res)];
  } catch (err) {
    process.stderr.write(`[qe_knowledge] git diff/status unavailable: ${err.message}\n`);
    return [];
  }
}

export function computeGitBlastRadius(root, { files = [], baseSha = null, headSha = 'HEAD' } = {}) {
  const absRoot = path.resolve(root);
  const changedFiles = resolveGitChangedFiles(absRoot, files, baseSha, headSha);
  const res = ensureKnowledgeBase(absRoot);
  const blastRadius = computeBlastRadius(res.graph, changedFiles);
  const impactedFiles = new Set([...changedFiles, ...(blastRadius.impactedFiles || []).map((f) => (typeof f === 'string' ? f : f.file))]);
  const impactedCols = new Set((blastRadius.impactedCollections || []).map((c) => (typeof c === 'string' ? c : (c.name || c.id || '')).replace(/^col:/, '')));
  const allViolations = res.ontologyReport?.shacl?.violations || [];
  const allFindings = [...allViolations, ...(res.ontologyReport?.shacl?.warnings || [])];
  const affectedShaclFindings = allFindings.filter((f) => {
    if (f.file && impactedFiles.has(f.file)) return true;
    const hay = `${f.focusNode || ''} ${f.message || ''}`;
    return [...impactedCols].some((col) => col && hay.includes(col)) || [...impactedFiles].some((file) => file && hay.includes(file));
  });
  const owlClashes = res.ontologyReport?.owlConsistency?.clashes || [];
  const owlConsistent = Boolean(res.ontologyReport?.owlConsistency?.consistent ?? true);
  return {
    changedFiles, blastRadius, affectedShaclFindings, allShaclViolations: allViolations,
    owlConsistent, owlClashes, canonicalHash: res.canonicalHash, ok: res.ok,
  };
}

function parseCliArgs(argv) {
  const opts = { cmd: 'ensure', root: process.cwd(), json: false, brief: false, force: false, strict: undefined, lens: '', base: null, head: 'HEAD', positionals: [] };
  let i = argv[0] && !argv[0].startsWith('--') ? (opts.cmd = argv[0], 1) : 0;
  for (; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--brief') opts.brief = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--root' && argv[i + 1]) opts.root = argv[++i];
    else if (a === '--lens' && argv[i + 1]) opts.lens = argv[++i];
    else if (a === '--base' && argv[i + 1]) opts.base = argv[++i];
    else if (a === '--head' && argv[i + 1]) opts.head = argv[++i];
    else opts.positionals.push(a);
  }
  return opts;
}

function emitOutput(data, { json, brief, briefText }) {
  if (brief && briefText) process.stdout.write(briefText);
  else if (json || !briefText) process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  else process.stdout.write(briefText);
}

function runCli(argv) {
  try {
    const opts = parseCliArgs(argv);
    const absRoot = path.resolve(opts.root);
    if (!fs.existsSync(absRoot)) { process.stderr.write(`Directory not found: ${absRoot}\n`); process.exitCode = 2; return; }
    if (opts.cmd === 'lens-context') {
      const ctx = getLensContext(absRoot, opts.lens || 'architecture-shared-hygiene');
      return emitOutput(ctx, { json: opts.json, brief: opts.brief, briefText: ctx.markdownBrief });
    }
    if (opts.cmd === 'blast-radius') {
      return emitOutput(computeGitBlastRadius(absRoot, { files: opts.positionals, baseSha: opts.base, headSha: opts.head }), opts);
    }
    const kb = ensureKnowledgeBase(absRoot, { force: opts.force, strictOntology: opts.strict });
    const rep = kb.ontologyReport || {};
    const handlers = {
      ensure: () => emitOutput({ ok: kb.ok, cacheStatus: kb.cacheStatus, changedFiles: kb.changedFiles, knowledgeDir: kb.knowledgeDir,
        canonicalHash: kb.canonicalHash, graphSummary: kb.graphSummary, ontologyReport: rep, firstLineBrief: kb.firstLineBrief, paths: kb.paths },
      { json: opts.json, brief: opts.brief, briefText: kb.firstLineBrief }),
      query: () => emitOutput(queryGraph(kb.graph, opts.positionals.join(' ')), opts),
      path: () => emitOutput(findShortestPath(kb.graph, opts.positionals[0] || '', opts.positionals[1] || ''), opts),
      explain: () => emitOutput(explainEntity(kb.graph, opts.positionals.join(' ')), opts),
      reason: () => emitOutput({ ok: kb.ok, canonicalHash: kb.canonicalHash, owlConsistency: rep.owlConsistency, reasoningStats: rep.reasoningStats, semanticDrift: rep.semanticDrift }, opts),
      'validate-shacl': () => {
        emitOutput({ ok: kb.ok, canonicalHash: kb.canonicalHash, owlConsistency: rep.owlConsistency, shacl: rep.shacl }, opts);
        process.exitCode = kb.ok ? 0 : 1;
      },
      repairs: () => emitOutput({ canonicalHash: kb.canonicalHash, repairs: rep.repairs }, opts),
      canonicalize: () => emitOutput({ canonicalHash: kb.canonicalHash, quadCount: rep.quadCount, canonicalNq: kb.paths.canonicalNq, canonicalSha: kb.paths.canonicalSha }, opts),
      provenance: () => emitOutput(readProvenance(kb.paths.ontoDir), opts),
      'modify-axiom': () => {
        const [op, subject, predicate, object] = opts.positionals;
        emitOutput(modifyOntologyAxiom(kb.paths.ontoDir, { op, subject, predicate, object }), opts);
      },
    };
    if (!handlers[opts.cmd]) { process.stderr.write(`Unknown command: ${opts.cmd}\n`); process.exitCode = 2; return; }
    handlers[opts.cmd]();
  } catch (err) {
    process.stderr.write(`[qe_knowledge] ${err?.message || err}\n`);
    process.exitCode = 2;
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch (err) { return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); }
}

if (isMainModule()) runCli(process.argv.slice(2));
