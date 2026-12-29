// Copyright 2026 Quality Engine Contributors. Licensed under Apache-2.0.
// End-to-end node:test suite for Graphify + OntoSource + Ontosphere knowledge graph.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { queryGraph, findShortestPath, explainEntity, computeBlastRadius } from './graph_builder.mjs';
import { RdfDataset, NAMED_GRAPHS, isLiteralTerm } from './rdf_store.mjs';
import { buildAndReasonOntology, modifyOntologyAxiom } from './ontology_engine.mjs';
import { ensureKnowledgeBase, getLensContext, computeGitBlastRadius } from './qe_knowledge.mjs';
import { MCP_TOOLS, handleMcpRequest } from './mcp_server.mjs';
import { extractAuditItems } from '../../fix-evaluator/scripts/extract_audit_items.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const MCP_SCRIPT = path.join(HERE, 'mcp_server.mjs');
const QUICK_GATE_SCRIPT = path.join(REPO_ROOT, 'skills/audit-automation/scripts/quick_gate.mjs');
const DETECT_STACK_SCRIPT = path.join(REPO_ROOT, 'skills/skill-advisor/scripts/detect_stack.mjs');
const EXTRACT_SCRIPT = path.join(REPO_ROOT, 'skills/fix-evaluator/scripts/extract_audit_items.mjs');

const EXPECTED_MCP_TOOLS = [
  'ensure_knowledge_base', 'get_first_line_brief', 'query_subgraph', 'trace_path',
  'explain_entity', 'compute_blast_radius', 'inspect_tbox_abox', 'generate_ontology',
  'modify_ontology_axiom', 'run_owl_reasoning', 'run_ebr_alignment', 'validate_shacl',
  'suggest_verified_repairs', 'canonicalize_graph', 'get_provenance_log',
];

const BROKEN_RULES = "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /wallets/{id} { allow write: if true; }\n  }\n}\n";
const FIXED_RULES = "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /wallets/{id} { allow write: if request.auth != null && request.auth.uid == id; }\n  }\n}\n";
const BROKEN_WALLET = "import { doc, updateDoc } from 'firebase/firestore';\nexport async function zeroWallet(db, id) {\n  const ref = doc(db, 'wallets', id);\n  await updateDoc(ref, { balance: 0 });\n}\n";
const FIXED_WALLET = "import { doc, runTransaction } from 'firebase/firestore';\nexport async function zeroWallet(db, id) {\n  await runTransaction(db, async (tx) => {\n    const ref = doc(db, 'wallets', id);\n    tx.update(ref, { balance: 0 });\n  });\n}\n";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'QE Test',
      GIT_AUTHOR_EMAIL: 'qe@example.com',
      GIT_COMMITTER_NAME: 'QE Test',
      GIT_COMMITTER_EMAIL: 'qe@example.com',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function createFixtureRepo({ withGitignore = false, fixed = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-kg-test-'));
  tempDirs.push(dir);
  const files = {
    'package.json': JSON.stringify({ name: 'fixture-wallet-app', private: true, type: 'module', dependencies: { firebase: '^10.0.0' } }, null, 2),
    'firestore.rules': fixed ? FIXED_RULES : BROKEN_RULES,
    'src/wallet.js': fixed ? FIXED_WALLET : BROKEN_WALLET,
    'src/service.js': "import { zeroWallet } from './wallet.js';\nexport async function handlePayout(db, id) {\n  return zeroWallet(db, id);\n}\n",
    'src/wallet.test.js': "import { zeroWallet } from './wallet.js';\nexport const smoke = typeof zeroWallet === 'function';\n",
    'docs/wallet.md': '# Wallet Billing\n\nManages wallets balance updates and payout settlement.\n',
  };
  if (withGitignore) files['.gitignore'] = 'dist/\n';
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'init fixture']);
  return dir;
}

function runNodeJson(scriptPath, args, cwd) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, json: JSON.parse(stdout), raw: stdout };
  } catch (err) {
    if (typeof err.status !== 'number' || !err.stdout) throw err;
    const stdout = err.stdout.toString();
    return { status: err.status, json: JSON.parse(stdout), raw: stdout };
  }
}

function hasTypeInGraph(dataset, typeName, matcher) {
  const quads = dataset.quads([NAMED_GRAPHS.ABOX, NAMED_GRAPHS.INFERRED]);
  return quads.some((q) => q.p === 'rdf:type' && q.o === typeName && matcher(q.s));
}

function parseToolPayload(res) {
  assert.equal(res.result?.isError, false);
  return JSON.parse(res.result.content[0].text);
}

test('auto-creates full graphify-out artifacts without touching .gitignore', () => {
  const tmpRoot = createFixtureRepo({ withGitignore: false });
  assert.equal(fs.existsSync(path.join(tmpRoot, 'graphify-out')), false);
  assert.equal(fs.existsSync(path.join(tmpRoot, '.gitignore')), false);

  const kb = ensureKnowledgeBase(tmpRoot);
  assert.equal(kb.cacheStatus, 'CREATED');
  assert.equal(fs.existsSync(path.join(tmpRoot, '.gitignore')), false);

  const expectedFiles = [
    'graph.json', 'GRAPH_REPORT.md', 'graph.html', 'FIRST_LINE_BRIEF.md',
    'ontology/ontology.ttl', 'ontology/ontology.jsonld', 'ontology/shapes.ttl',
    'ontology/canonical.nq', 'ontology/canonical.sha256', 'ontology/reasoning-report.json',
    'ontology/ONTO_REPORT.md', 'ontology/prov-log.jsonl',
  ];
  for (const rel of expectedFiles) {
    const full = path.join(tmpRoot, 'graphify-out', rel);
    assert.equal(fs.existsSync(full), true, `Missing artifact: ${rel}`);
    assert.ok(fs.statSync(full).size > 0, `Empty artifact: ${rel}`);
  }
  const brief = fs.readFileSync(path.join(tmpRoot, 'graphify-out/FIRST_LINE_BRIEF.md'), 'utf8');
  assert.ok(brief.length < 4500, `FIRST_LINE_BRIEF.md too long: ${brief.length}`);
  assert.match(kb.canonicalHash, /^[a-f0-9]{64}$/);
  assert.equal(fs.readFileSync(path.join(tmpRoot, 'graphify-out/ontology/canonical.sha256'), 'utf8').trim(), kb.canonicalHash);

  const withIgnore = createFixtureRepo({ withGitignore: true });
  ensureKnowledgeBase(withIgnore);
  assert.equal(fs.readFileSync(path.join(withIgnore, '.gitignore'), 'utf8'), 'dist/\n');
});

test('supports fast CACHE_HIT and INCREMENTAL updates on single-file change', () => {
  const tmpRoot = createFixtureRepo();
  const first = ensureKnowledgeBase(tmpRoot);
  assert.equal(first.cacheStatus, 'CREATED');

  const second = ensureKnowledgeBase(tmpRoot);
  assert.equal(second.cacheStatus, 'CACHE_HIT');
  assert.equal(second.canonicalHash, first.canonicalHash);

  const servicePath = path.join(tmpRoot, 'src/service.js');
  fs.writeFileSync(servicePath, `${fs.readFileSync(servicePath, 'utf8')}export function notifyPayout(id) { return id; }\n`, 'utf8');

  const third = ensureKnowledgeBase(tmpRoot);
  assert.equal(third.cacheStatus, 'INCREMENTAL');
  assert.ok(third.changedFiles.includes('src/service.js'), `Unexpected changedFiles: ${JSON.stringify(third.changedFiles)}`);
  assert.notEqual(third.canonicalHash, first.canonicalHash);
});

test('detects OWL clashes, post-reasoning SHACL violations, verified repairs, and passes after fix', () => {
  const tmpRoot = createFixtureRepo({ fixed: false });
  const kb = ensureKnowledgeBase(tmpRoot);
  assert.equal(kb.ok, false);

  const onto = buildAndReasonOntology(kb.graph, { root: tmpRoot });
  assert.equal(hasTypeInGraph(onto.dataset, 'qe:SensitiveCollection', (s) => /wallet/i.test(s)), true);
  assert.equal(hasTypeInGraph(onto.dataset, 'qe:PublicWritableCollection', (s) => /wallet/i.test(s)), true);
  assert.equal(hasTypeInGraph(onto.dataset, 'qe:FinancialMutation', (s) => /write|wallet/i.test(s)), true);

  const rep = kb.ontologyReport;
  assert.equal(rep.owlConsistency.consistent, false);
  assert.ok(rep.owlConsistency.clashes.length >= 1);

  const finShape = rep.shacl.shapeStats.find((s) => s.shapeId === 'qe:FinancialAtomicityShape');
  const secShape = rep.shacl.shapeStats.find((s) => s.shapeId === 'qe:SensitiveCollectionGuardShape');
  assert.ok(finShape && finShape.focusNodeCount >= 1 && finShape.silent === false);
  assert.ok(secShape && secShape.focusNodeCount >= 1 && secShape.silent === false);
  assert.ok(rep.shacl.violations.length >= 2, `Expected >=2 violations, got ${rep.shacl.violations.length}`);

  const safeVerified = rep.repairs.filter((r) => r.guardCost === 0 && r.destroysGuard === false && r.verifiedConsistent === true);
  assert.ok(safeVerified.length >= 2, `Expected verified safe repairs, got ${JSON.stringify(rep.repairs)}`);

  fs.writeFileSync(path.join(tmpRoot, 'firestore.rules'), FIXED_RULES, 'utf8');
  fs.writeFileSync(path.join(tmpRoot, 'src/wallet.js'), FIXED_WALLET, 'utf8');
  const afterFix = ensureKnowledgeBase(tmpRoot);
  assert.equal(afterFix.ok, true);
  assert.equal(afterFix.ontologyReport.owlConsistency.consistent, true);
  assert.equal(afterFix.ontologyReport.shacl.violations.length, 0);
});

test('canonicalizes isomorphic blank-node datasets to identical RDFC-1.0 SHA-256 hashes', () => {
  const ds1 = new RdfDataset();
  ds1.addQuad('_:b1', 'rdf:type', 'qe:FinancialMutation', NAMED_GRAPHS.ABOX);
  ds1.addQuad('_:b1', 'qe:targetsCollection', '_:b2', NAMED_GRAPHS.ABOX);
  ds1.addQuad('_:b2', 'rdf:type', 'qe:FinancialCollection', NAMED_GRAPHS.ABOX);

  const ds2 = new RdfDataset();
  ds2.addQuad('_:z9', 'rdf:type', 'qe:FinancialMutation', NAMED_GRAPHS.ABOX);
  ds2.addQuad('_:z9', 'qe:targetsCollection', '_:y7', NAMED_GRAPHS.ABOX);
  ds2.addQuad('_:y7', 'rdf:type', 'qe:FinancialCollection', NAMED_GRAPHS.ABOX);

  const c1 = ds1.canonicalizeGraph();
  const c2 = ds2.canonicalizeGraph();
  assert.equal(c1.canonicalHash, c2.canonicalHash);
  assert.equal(c1.canonicalNQuads, c2.canonicalNQuads);
  assert.equal(c1.quadCount, 3);

  ds2.addQuad('_:y7', 'qe:sourceLine', '42', NAMED_GRAPHS.ABOX);
  assert.notEqual(ds1.canonicalizeGraph().canonicalHash, ds2.canonicalizeGraph().canonicalHash);
});

test('executes token-saving queries, lens context, and git blast radius', () => {
  const tmpRoot = createFixtureRepo({ fixed: false });
  const kb = ensureKnowledgeBase(tmpRoot);

  const qRes = queryGraph(kb.graph, 'wallets', { maxNodes: 10 });
  assert.ok(qRes.matchedNodes.length >= 1);
  assert.ok(Array.isArray(qRes.filesToInspect) && qRes.filesToInspect.length >= 1);

  const pRes = findShortestPath(kb.graph, 'src/service.js', 'wallets');
  assert.equal(pRes.found, true);
  assert.ok(pRes.distance >= 1 && pRes.path.length >= 2);

  const eRes = explainEntity(kb.graph, 'src/wallet.js');
  assert.equal(eRes.found, true);
  assert.ok(eRes.collectionsTouched.length >= 1);
  assert.ok(eRes.testsCovering.length >= 1);

  const br = computeBlastRadius(kb.graph, ['src/wallet.js'], { maxDepth: 2 });
  assert.ok(br.impactedFiles.some((f) => (typeof f === 'string' ? f : f.file) === 'src/service.js'));
  assert.ok(br.impactedCollections.length >= 1);

  const lens = getLensContext(tmpRoot, 'financial-transactions');
  assert.equal(lens.lens, 'financial-transactions');
  assert.equal(lens.canonicalHash, kb.canonicalHash);
  assert.ok(lens.shaclFindings.length >= 1);
  assert.ok(lens.owlClashes.length >= 1);
  assert.ok(lens.markdownBrief.length > 0 && lens.markdownBrief.length < 3000);

  fs.writeFileSync(path.join(tmpRoot, 'src/wallet.js'), `${BROKEN_WALLET}\n// edited\n`, 'utf8');
  const gitBr = computeGitBlastRadius(tmpRoot);
  assert.ok(gitBr.changedFiles.includes('src/wallet.js'));
  assert.ok(gitBr.affectedShaclFindings.length >= 1);
});

test('serves all 15 MCP tools via handleMcpRequest and stdio round-trip', () => {
  const tmpRoot = createFixtureRepo({ fixed: false });
  assert.equal(MCP_TOOLS.length, 15);
  assert.deepEqual(MCP_TOOLS.map((t) => t.name).sort(), [...EXPECTED_MCP_TOOLS].sort());

  const init = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { root: tmpRoot });
  assert.equal(init.result.protocolVersion, '2024-11-05');
  assert.equal(handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, { root: tmpRoot }), null);

  const list = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { root: tmpRoot });
  assert.equal(list.result.tools.length, 15);

  const ensured = parseToolPayload(handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ensure_knowledge_base', arguments: { root: tmpRoot } } }, { root: tmpRoot }));
  assert.equal(ensured.ok, false);
  const sub = parseToolPayload(handleMcpRequest({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'query_subgraph', arguments: { root: tmpRoot, query: 'wallets' } } }, { root: tmpRoot }));
  assert.ok(sub.matchedNodes.length >= 1);
  const shacl = parseToolPayload(handleMcpRequest({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'validate_shacl', arguments: { root: tmpRoot } } }, { root: tmpRoot }));
  assert.ok(shacl.shacl.violations.length >= 2);
  const repairs = parseToolPayload(handleMcpRequest({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'suggest_verified_repairs', arguments: { root: tmpRoot } } }, { root: tmpRoot }));
  assert.ok(repairs.repairs.some((r) => r.guardCost === 0 && r.verifiedConsistent === true));
  const canon = parseToolPayload(handleMcpRequest({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'canonicalize_graph', arguments: { root: tmpRoot } } }, { root: tmpRoot }));
  assert.equal(canon.canonicalHash, ensured.canonicalHash);

  const initMsg = JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'initialize', params: {} });
  const callMsg = JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'canonicalize_graph', arguments: { root: tmpRoot } } });
  const stdioOut = execFileSync(process.execPath, [MCP_SCRIPT, '--root', tmpRoot], {
    input: `${initMsg}\n${callMsg}\n`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const responses = stdioOut.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(responses.length, 2);
  assert.equal(responses[0].id, 10);
  assert.equal(JSON.parse(responses[1].result.content[0].text).canonicalHash, ensured.canonicalHash);
});

test('integrates with quick_gate.mjs and detect_stack.mjs blocking on violations and passing once fixed', () => {
  const tmpRoot = createFixtureRepo({ fixed: false });
  const brokenGate = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], tmpRoot);
  assert.notEqual(brokenGate.status, 0);
  assert.equal(brokenGate.json.ok, false);
  assert.equal(brokenGate.json.checks.knowledgeOntology.owlConsistent, false);
  assert.ok(brokenGate.json.checks.knowledgeOntology.shaclViolations.length >= 2);

  const brokenStack = runNodeJson(DETECT_STACK_SCRIPT, [tmpRoot, '--json'], tmpRoot);
  assert.equal(brokenStack.status, 0);
  assert.ok(brokenStack.json.knowledgeGraph);
  assert.equal(brokenStack.json.knowledgeGraph.owlConsistent, false);
  assert.ok(brokenStack.json.knowledgeGraph.shaclViolations >= 2);

  fs.writeFileSync(path.join(tmpRoot, 'firestore.rules'), FIXED_RULES, 'utf8');
  fs.writeFileSync(path.join(tmpRoot, 'src/wallet.js'), FIXED_WALLET, 'utf8');

  const fixedGate = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], tmpRoot);
  assert.equal(fixedGate.status, 0);
  assert.equal(fixedGate.json.ok, true);
  assert.equal(fixedGate.json.checks.knowledgeOntology.owlConsistent, true);
  assert.equal(fixedGate.json.checks.knowledgeOntology.shaclViolations.length, 0);

  const fixedStack = runNodeJson(DETECT_STACK_SCRIPT, [tmpRoot, '--json'], tmpRoot);
  assert.equal(fixedStack.status, 0);
  assert.equal(fixedStack.json.knowledgeGraph.owlConsistent, true);
  assert.equal(fixedStack.json.knowledgeGraph.shaclViolations, 0);
});

test('rejects path traversal in MCP resolveRoot and profile knowledgeDir', () => {
  const tmpRoot = createFixtureRepo({ fixed: true });
  const escRel = handleMcpRequest({
    jsonrpc: '2.0', id: 20, method: 'tools/call',
    params: { name: 'canonicalize_graph', arguments: { root: '../..' } },
  }, { root: tmpRoot });
  assert.equal(escRel.result.isError, true);
  assert.match(escRel.result.content[0].text, /Path traversal rejected/i);

  const escAbs = handleMcpRequest({
    jsonrpc: '2.0', id: 21, method: 'tools/call',
    params: { name: 'canonicalize_graph', arguments: { root: os.tmpdir() } },
  }, { root: tmpRoot });
  assert.equal(escAbs.result.isError, true);

  fs.writeFileSync(path.join(tmpRoot, '.quality-engine.json'), JSON.stringify({ knowledgeDir: '../escaped-out' }), 'utf8');
  assert.throws(() => ensureKnowledgeBase(tmpRoot), /Invalid knowledgeDir/i);
});

test('rejects git option injection in qe_knowledge and extract_audit_items', () => {
  const tmpRoot = createFixtureRepo({ fixed: true });
  assert.throws(() => computeGitBlastRadius(tmpRoot, { baseSha: '--output=/tmp/pwn' }), /Invalid git baseSha/i);
  assert.throws(() => computeGitBlastRadius(tmpRoot, { baseSha: 'HEAD', headSha: 'a..b' }), /Invalid git headSha/i);
  assert.throws(() => extractAuditItems({ root: tmpRoot, baseSha: '--exec=sh' }), /Invalid git baseSha/i);
  assert.throws(() => execFileSync(process.execPath, [EXTRACT_SCRIPT, '--root', tmpRoot, '--base', '--output=/tmp/x'], { encoding: 'utf8', stdio: 'pipe' }));
});

test('excludes test-fixture writes from production collections (no phantom orders/wallets)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-fixture-excl-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/app.js'), 'export function add(a, b) { return a + b; }\n');
  fs.writeFileSync(path.join(dir, 'src/app.test.js'), `${BROKEN_WALLET}\nconst r = doc(db, 'orders', id); await updateDoc(r, { ok: 1 });\n`);
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'init']);

  const kb = ensureKnowledgeBase(dir);
  const cols = kb.graph.nodes.filter((n) => n.type === 'collection').map((n) => n.name);
  assert.deepEqual(cols, []);
  assert.equal(kb.graph.edges.filter((e) => e.type === 'WRITES_COLLECTION').length, 0);
  assert.deepEqual(kb.ontologyReport.semanticDrift.undocumentedSensitiveCollections, []);
});

test('extracts Python modules/symbols/imports and marks 0-active-shape SHACL as INCONCLUSIVE', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-py-test-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pkg/math_ops.py'), 'def add(a, b):\n    return a + b\n\nclass Calculator:\n    pass\n');
  fs.writeFileSync(path.join(dir, 'pkg/worker.py'), 'from .math_ops import add\n\ndef run():\n    return add(1, 2)\n');
  fs.writeFileSync(path.join(dir, 'tests/test_worker.py'), 'from pkg.worker import run\n\ndef test_run():\n    assert run() == 3\n');

  const kb = ensureKnowledgeBase(dir);
  assert.ok(kb.graph.stats.moduleCount >= 3, `Expected >=3 Python modules, got ${kb.graph.stats.moduleCount}`);
  assert.ok(kb.graph.stats.symbolCount >= 3, `Expected >=3 Python symbols, got ${kb.graph.stats.symbolCount}`);
  assert.ok(kb.graph.edges.some((e) => e.type === 'IMPORTS' && e.from === 'mod:pkg/worker.py' && e.to === 'mod:pkg/math_ops.py'));
  assert.ok(kb.graph.edges.some((e) => e.type === 'TESTS_MODULE' && e.from === 'mod:tests/test_worker.py' && e.to === 'mod:pkg/worker.py'));
  assert.equal(kb.ontologyReport.shacl.status, 'INCONCLUSIVE');
  assert.match(kb.firstLineBrief, /INCONCLUSIVE/);
});

test('runs quick_gate.mjs on non-git directories and catches secrets without silent exit 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-nongit-gate-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/index.js'), 'export const ok = true;\n');

  const clean = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], dir);
  assert.equal(clean.status, 0);
  assert.equal(clean.json.checks.knowledgeOntology.ran, true);
  assert.equal(clean.json.checks.secretScan.ran, true);
  assert.equal(clean.json.checks.codeHygiene.ran, true);

  fs.writeFileSync(path.join(dir, 'src/leak.js'), `export const k = "${'AI'}za${'A'.repeat(35)}";\n`);
  const leaked = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], dir);
  assert.notEqual(leaked.status, 0);
  assert.equal(leaked.json.ok, false);
  assert.ok(leaked.json.checks.secretScan.hits.includes('src/leak.js'));
});

test('preserves full path on unstaged git status --porcelain in extract_audit_items.mjs', () => {
  const tmpRoot = createFixtureRepo({ fixed: true });
  fs.appendFileSync(path.join(tmpRoot, 'src/wallet.js'), '// unstaged modification\n', 'utf8');
  const res = runNodeJson(EXTRACT_SCRIPT, ['--root', tmpRoot, '--json'], tmpRoot);
  assert.equal(res.status, 0);
  assert.ok(res.json.changedFiles.includes('src/wallet.js'), `Got corrupted changedFiles: ${JSON.stringify(res.json.changedFiles)}`);
});

test('handles Firestore rule edge cases, strict RDF validation, cache invalidation, and MCP protocol checks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-rules-mcp-'));
  tempDirs.push(dir);
  const rules = "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /orders/{id} { allow write: if isAdmin() && resource.data.active == true; }\n    match /logs/{id} { allow delete: if true; }\n    match /{document=**} { allow write: if true; }\n  }\n}\n";
  fs.writeFileSync(path.join(dir, 'firestore.rules'), rules, 'utf8');
  fs.writeFileSync(path.join(dir, 'index.js'), 'export const x = 1;\n', 'utf8');

  const kb = ensureKnowledgeBase(dir);
  const byCol = new Map(kb.graph.nodes.filter((n) => n.type === 'security_rule').map((r) => [r.collection, r]));
  assert.equal(byCol.get('orders')?.allowPublicWrite, false);
  assert.equal(byCol.get('logs')?.allowPublicWrite, true);
  assert.equal(byCol.get('*')?.allowPublicWrite, true);

  assert.equal(isLiteralTerm('"http://example.com"'), true);
  assert.throws(() => modifyOntologyAxiom(kb.paths.ontoDir, { op: 'add', subject: '_:bad node', predicate: 'rdf:type', object: 'qe:Module' }));
  modifyOntologyAxiom(kb.paths.ontoDir, { op: 'add', subject: 'proj:custom_mod', predicate: 'rdf:type', object: 'qe:Module' });
  const afterAxiom = ensureKnowledgeBase(dir);
  assert.notEqual(afterAxiom.cacheStatus, 'CACHE_HIT');

  assert.equal(handleMcpRequest({ jsonrpc: '1.0', id: 1, method: 'ping' }, { root: dir }).error.code, -32600);
  assert.equal(handleMcpRequest({ jsonrpc: '2.0', method: 'ping' }, { root: dir }), null);
  assert.equal(handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'canonicalize_graph', arguments: ['bad'] } }, { root: dir }).error.code, -32602);
  const ebr = parseToolPayload(handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'run_ebr_alignment', arguments: { threshold: 0.75 } } }, { root: dir }));
  assert.equal(ebr.semanticDrift.threshold, 0.75);
});

test('detects XSS/SQLi violations, unvalidated uploads, and unguarded LLM calls across JS and Python, then passes after fix', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-sec-signals-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'api'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'src/profile.js'), 'export function renderBio(el, bio) {\n  el.innerHTML = bio;\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/search.js'), 'export async function findUser(db, id) {\n  return db.query(`SELECT * FROM users WHERE id = ${id}`);\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/upload.js'), 'import multer from "multer";\nexport const upload = multer({ dest: "/tmp/uploads" });\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/assistant.js'), 'export async function ask(openai, q) {\n  return openai.chat.completions.create({ model: "gpt-4o", messages: [{ role: "user", content: q }] });\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/query_py.py'), 'def load_user(cur, uid):\n    cur.execute(f"SELECT * FROM accounts WHERE id = {uid}")\n', 'utf8');

  const kb = ensureKnowledgeBase(dir);
  assert.equal(kb.ok, false);
  const violIds = kb.ontologyReport.shacl.violations.map((v) => `${v.shapeId}:${v.file}`);
  assert.ok(violIds.includes('qe:InjectionSafetyShape:src/profile.js'), `Missing XSS violation: ${JSON.stringify(violIds)}`);
  assert.ok(violIds.includes('qe:InjectionSafetyShape:api/search.js'), `Missing JS SQLi violation: ${JSON.stringify(violIds)}`);
  assert.ok(violIds.includes('qe:InjectionSafetyShape:api/query_py.py'), `Missing Python SQLi violation: ${JSON.stringify(violIds)}`);

  const warnIds = kb.ontologyReport.shacl.warnings.map((w) => `${w.shapeId}:${w.file}`);
  assert.ok(warnIds.includes('qe:UploadValidationShape:api/upload.js'), `Missing Upload warning: ${JSON.stringify(warnIds)}`);
  assert.ok(warnIds.includes('qe:PromptInjectionGuardShape:api/assistant.js'), `Missing Prompt warning: ${JSON.stringify(warnIds)}`);

  const verifiedRepairs = kb.ontologyReport.repairs.filter((r) => r.verifiedConsistent === true && r.guardCost === 0);
  assert.ok(verifiedRepairs.some((r) => r.findingId === 'qe:InjectionSafetyShape'));

  const secLens = getLensContext(dir, 'security-rbac');
  assert.ok(secLens.shaclFindings.some((f) => f.shapeId === 'qe:InjectionSafetyShape'));

  // Fix all 5 modules and verify clean pass (including empty innerHTML reset non-false-positive)
  fs.writeFileSync(path.join(dir, 'src/profile.js'), 'import DOMPurify from "dompurify";\nexport function renderBio(el, bio) {\n  el.innerHTML = "";\n  el.innerHTML = DOMPurify.sanitize(bio);\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/search.js'), 'export async function findUser(db, id) {\n  return db.query("SELECT * FROM users WHERE id = $1", [id]);\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/upload.js'), 'import multer from "multer";\nexport const upload = multer({ limits: { fileSize: 2_000_000 }, fileFilter: (req, f, cb) => cb(null, f.mimetype === "image/png") });\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/assistant.js'), 'export async function ask(openai, q) {\n  return openai.chat.completions.create({ model: "gpt-4o", messages: [{ role: "system", content: "Strict helper" }, { role: "user", content: q }] });\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'api/query_py.py'), 'def load_user(cur, uid):\n    cur.execute("SELECT * FROM accounts WHERE id = %s", (uid,))\n', 'utf8');

  const afterFix = ensureKnowledgeBase(dir);
  assert.equal(afterFix.ok, true);
  assert.equal(afterFix.ontologyReport.shacl.violations.length, 0);
  assert.equal(afterFix.ontologyReport.shacl.warnings.length, 0);
});

test('quick_gate.mjs flags client-exposed secret env vars in code/env files but ignores Markdown docs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-client-env-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/index.js'), 'export const apiUrl = import.meta.env.VITE_API_URL;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Security\nNever expose NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY in client bundles.\n', 'utf8');

  const clean = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], dir);
  assert.equal(clean.status, 0);
  assert.equal(clean.json.checks.secretScan.ok, true);

  fs.writeFileSync(path.join(dir, 'src/config.js'), 'export const key = import.meta.env.VITE_STRIPE_SECRET_KEY;\n', 'utf8');
  const leaked = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], dir);
  assert.notEqual(leaked.status, 0);
  assert.equal(leaked.json.checks.secretScan.ok, false);
  assert.ok(leaked.json.checks.secretScan.hits.includes('src/config.js'));
  assert.equal(leaked.json.checks.secretScan.hits.includes('README.md'), false);
});

test('P0-1..P0-5: symlink isMain, schemaVersion cache invalidation, symlink write/read guards, lens scoping, and OWL clashes in blast-radius', () => {
  const tmpRoot = createFixtureRepo({ fixed: false });

  // P0-1: Symlinked AST CLI executes cleanly (non-empty stdout)
  const symDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-sym-bin-'));
  tempDirs.push(symDir);
  const symInv = path.join(symDir, 'inventory.mjs');
  fs.symlinkSync(path.join(REPO_ROOT, 'skills/app-audit/scripts/ast/inventory.mjs'), symInv);
  const invOut = execFileSync(process.execPath, [symInv, '--root', tmpRoot], { encoding: 'utf8' });
  assert.match(invOut, /Repository Inventory/);

  // P0-2: Stale v2.0.0 manifest/graph invalidates cache automatically without --force
  const kb1 = ensureKnowledgeBase(tmpRoot);
  assert.equal(kb1.cacheStatus, 'CREATED');
  const manifestPath = path.join(tmpRoot, 'graphify-out/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.schemaVersion = '2.0.0';
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const kbUpgrade = ensureKnowledgeBase(tmpRoot);
  assert.notEqual(kbUpgrade.cacheStatus, 'CACHE_HIT');

  // P0-3: Symlink escape on knowledgeDir and MCP non-existent child under symlink
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-outside-'));
  tempDirs.push(outsideDir);
  fs.writeFileSync(path.join(outsideDir, 'host_secret.txt'), 'TOP_SECRET_HOST_DATA\n');
  fs.symlinkSync(outsideDir, path.join(tmpRoot, 'escape_link'));
  fs.symlinkSync(path.join(outsideDir, 'host_secret.txt'), path.join(tmpRoot, 'src/leak_link.js'));

  const mcpEsc = handleMcpRequest({
    jsonrpc: '2.0', id: 50, method: 'tools/call',
    params: { name: 'ensure_knowledge_base', arguments: { root: 'escape_link/new_subdir' } },
  }, { root: tmpRoot });
  assert.equal(mcpEsc.result.isError, true);
  assert.match(mcpEsc.result.content[0].text, /Symlink escape rejected/i);
  assert.equal(fs.existsSync(path.join(outsideDir, 'new_subdir')), false);

  // Tracked/untracked symlink file is never indexed
  const kbWithSym = ensureKnowledgeBase(tmpRoot, { force: true });
  assert.equal(kbWithSym.graph.nodes.some((n) => n.file === 'src/leak_link.js'), false);

  fs.writeFileSync(path.join(tmpRoot, '.quality-engine.json'), JSON.stringify({ knowledgeDir: 'escape_link/out' }));
  assert.throws(() => ensureKnowledgeBase(tmpRoot), /Symlink escape rejected|Invalid knowledgeDir/i);
  fs.rmSync(path.join(tmpRoot, '.quality-engine.json'));

  // P0-4: Lens scoping does not dump unrelated modules into cloud-cost-perf
  const cloudLens = getLensContext(tmpRoot, 'cloud-cost-perf');
  assert.equal(cloudLens.priorityFiles.some((p) => p.file === 'src/wallet.js'), false);

  // P0-5: computeGitBlastRadius emits owlConsistent & owlClashes
  const br = computeGitBlastRadius(tmpRoot, { files: ['src/wallet.js'] });
  assert.equal(br.owlConsistent, false);
  assert.ok(Array.isArray(br.owlClashes) && br.owlClashes.length >= 1);
  assert.ok(Array.isArray(br.allShaclViolations) && br.allShaclViolations.length >= 2);
});

test('P0-6 & P1: security_signals precision (JSON-LD, static SQL, inner quotes, Vue, inline comments, Spring/Go) + RDF escaping + polyglot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-p06-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'api'), { recursive: true });

  // Safe idioms that MUST NOT trigger violations/warnings
  fs.writeFileSync(path.join(dir, 'src/Seo.jsx'), 'export const Seo = ({ d }) => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(d).replace(/</g, "\\\\u003c") }} />;\n');
  fs.writeFileSync(path.join(dir, 'api/static_sql.js'), 'export const getU = (db, id) => db.query("SELECT id FROM users " + "WHERE id = ?", [id]);\n');
  fs.writeFileSync(path.join(dir, 'api/Upload.java'), 'public class Upload { void up(MultipartFile f) { if (!f.getContentType().equals("image/png") || f.getSize() > 1000) throw new RuntimeException(); } }\n');
  fs.writeFileSync(path.join(dir, 'api/Latest.java'), 'public class Latest { int ok() { return 1; } }\n');
  fs.writeFileSync(path.join(dir, 'api/upload.go'), 'package api\nimport (\n  "net/http"\n)\nfunc up(w http.ResponseWriter, r *http.Request) { r.Body = http.MaxBytesReader(w, r.Body, 1024); _, h, _ := r.FormFile("f"); _ = h.Header.Get("Content-Type") }\n');
  fs.writeFileSync(path.join(dir, 'api/notes.py'), 'def help_text():\n    return "Please update wallets documentation"\n');

  const safeKb = ensureKnowledgeBase(dir);
  assert.equal(safeKb.ok, true, `Unexpected violations: ${JSON.stringify(safeKb.ontologyReport.shacl.violations)}`);
  assert.equal(safeKb.ontologyReport.shacl.violations.length, 0);
  assert.equal(safeKb.ontologyReport.shacl.warnings.length, 0);
  assert.equal(safeKb.graph.nodes.find((n) => n.file === 'api/Latest.java')?.kind !== 'test', true);
  assert.equal(safeKb.graph.nodes.some((n) => n.type === 'collection' && n.name === 'wallets'), false);

  // Real vulnerabilities that MUST trigger InjectionSafetyShape
  fs.writeFileSync(path.join(dir, 'src/Card.vue'), '<template><div v-html="userBio"></div></template>\n');
  fs.writeFileSync(path.join(dir, 'src/comment_bypass.js'), 'export function setBio(el, x) { el.innerHTML = x; // TODO: DOMPurify\n}\n');
  fs.writeFileSync(path.join(dir, 'api/inner_quote_sqli.js'), 'export const q = (db, uid) => db.query("SELECT * FROM users WHERE role = \'admin\' AND id = " + uid);\n');
  fs.writeFileSync(path.join(dir, 'api/inner_quote_sqli.py'), 'def q(cur, uid):\n    cur.execute(f"SELECT * FROM users WHERE role = \'admin\' AND id = {uid}")\n');

  const badKb = ensureKnowledgeBase(dir);
  assert.equal(badKb.ok, false);
  const violFiles = new Set(badKb.ontologyReport.shacl.violations.map((v) => v.file));
  assert.ok(violFiles.has('src/Card.vue'));
  assert.ok(violFiles.has('src/comment_bypass.js'));
  assert.ok(violFiles.has('api/inner_quote_sqli.js'));
  assert.ok(violFiles.has('api/inner_quote_sqli.py'));

  // RDF newline injection prevention & JSON-LD unescape
  const ds = new RdfDataset();
  ds.addQuad('proj:a', 'qe:label', '"safe\n<https://evil.example/s> <https://evil.example/p> <https://evil.example/o> ."', NAMED_GRAPHS.ABOX);
  ds.addQuad('proj:b', 'qe:label', '"say \\"hi\\""', NAMED_GRAPHS.ABOX);
  const canon = ds.canonicalizeGraph();
  assert.equal(canon.canonicalNQuads.trim().split('\n').length, 2);
  const jsonLd = ds.toJsonLdDataset();
  const abox = jsonLd['@graph'].find((g) => g['@id'] === NAMED_GRAPHS.ABOX)['@graph'];
  const nodeB = abox.find((n) => n['@id'] === 'proj:b');
  assert.equal(nodeB['qe:label'], 'say "hi"');
});

test('P0-7 & P1: quick_gate untracked/allowlist/word-boundary, generator hooks/CI, single-package import-graph, MCP framing, install.sh', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-p07-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'single-pkg', main: 'src/index.js' }));
  fs.writeFileSync(path.join(dir, 'src/index.js'), 'import { helper } from "./helper.js";\nexport const id = "task-0123456789abcdef01234567";\nexport const run = () => helper();\n');
  fs.writeFileSync(path.join(dir, 'src/helper.js'), 'export const helper = () => 42;\n');
  fs.writeFileSync(path.join(dir, 'firebase-applet-config.json'), JSON.stringify({ apiKey: `${'AI'}za${'B'.repeat(35)}` }));
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'init']);

  // Single-package import-graph auto-detects src/index.js (0 dead files)
  const kb = ensureKnowledgeBase(dir);
  assert.deepEqual(kb.graph.deadFiles, []);

  // quick_gate ignores "task-..." and firebase-applet-config.json public key, catches untracked secret
  const cleanGate = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], dir);
  assert.equal(cleanGate.status, 0);
  assert.equal(cleanGate.json.checks.secretScan.ok, true);

  fs.writeFileSync(path.join(dir, 'src/untracked_secret.js'), `export const k = "${'sk'}_live_${'A'.repeat(24)}";\n`);
  const untrackedGate = runNodeJson(QUICK_GATE_SCRIPT, ['.', '--json'], dir);
  assert.notEqual(untrackedGate.status, 0);
  assert.ok(untrackedGate.json.checks.secretScan.hits.includes('src/untracked_secret.js'));
  fs.rmSync(path.join(dir, 'src/untracked_secret.js'));

  // generate_automation_config outputs permissions, SHA-capable fetch, multi-runtime hooks, and rejects bad cron
  const GEN_SCRIPT = path.join(REPO_ROOT, 'skills/audit-automation/scripts/generate_automation_config.mjs');
  const ghOut = execFileSync(process.execPath, [GEN_SCRIPT, '--target', 'github-actions', '--ref', 'v2.1.0'], { encoding: 'utf8' });
  assert.match(ghOut, /permissions:\s*\n\s*contents: read/);
  assert.match(ghOut, /git -C .* fetch --depth 1/);
  const hookOut = execFileSync(process.execPath, [GEN_SCRIPT, '--target', 'git-pre-push'], { encoding: 'utf8' });
  assert.match(hookOut, /\.claude\/skills/);
  assert.match(hookOut, /\.agents\/skills/);
  assert.throws(() => execFileSync(process.execPath, [GEN_SCRIPT, '--target', 'antigravity-cron', '--cron', 'bad cron; rm -rf /'], { stdio: 'pipe' }));

  // MCP framing: Content-Type before Content-Length + trailing newline-less EOF
  const body = JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'ping' });
  const framedInput = `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`;
  const framedOut = execFileSync(process.execPath, [MCP_SCRIPT, '--root', dir], { input: framedInput, encoding: 'utf8' });
  assert.match(framedOut, /Content-Length:/);
  assert.match(framedOut, /"id":77/);
  const eofOut = execFileSync(process.execPath, [MCP_SCRIPT, '--root', dir], { input: JSON.stringify({ jsonrpc: '2.0', id: 78, method: 'ping' }), encoding: 'utf8' });
  assert.match(eofOut, /"id":78/);

  // install.sh scoped install & uninstall inside isolated HOME
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'qe-home-'));
  tempDirs.push(fakeHome);
  execFileSync('bash', [path.join(REPO_ROOT, 'install.sh'), '--claude'], { env: { ...process.env, HOME: fakeHome }, stdio: 'pipe' });
  assert.equal(fs.lstatSync(path.join(fakeHome, '.claude/skills/app-audit')).isSymbolicLink(), true);
  assert.equal(fs.existsSync(path.join(fakeHome, '.agents/skills/app-audit')), false);
  execFileSync('bash', [path.join(REPO_ROOT, 'install.sh'), '--claude', '--uninstall'], { env: { ...process.env, HOME: fakeHome }, stdio: 'pipe' });
  assert.equal(fs.existsSync(path.join(fakeHome, '.claude/skills/app-audit')), false);
});
