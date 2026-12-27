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
import { RdfDataset, NAMED_GRAPHS } from './rdf_store.mjs';
import { buildAndReasonOntology } from './ontology_engine.mjs';
import { ensureKnowledgeBase, getLensContext, computeGitBlastRadius } from './qe_knowledge.mjs';
import { MCP_TOOLS, handleMcpRequest } from './mcp_server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');
const MCP_SCRIPT = path.join(HERE, 'mcp_server.mjs');
const QUICK_GATE_SCRIPT = path.join(REPO_ROOT, 'skills/audit-automation/scripts/quick_gate.mjs');
const DETECT_STACK_SCRIPT = path.join(REPO_ROOT, 'skills/skill-advisor/scripts/detect_stack.mjs');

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
