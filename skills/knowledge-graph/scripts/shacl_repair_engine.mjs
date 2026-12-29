// Clean-room Apache-2.0 OWL consistency checker, post-reasoning W3C SHACL validator, and repair verifier.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFileSync } from './path_guard.mjs';
import { NAMED_GRAPHS, appendProvenance } from './rdf_store.mjs';
import { runOwlReasoning } from './ontology_engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHAPES_PATH = path.resolve(HERE, '../references/pillar-shapes.json');

export function loadPillarShapes() {
  return JSON.parse(fs.readFileSync(SHAPES_PATH, 'utf8'));
}

function populateShapesGraph(dataset, shapesDoc) {
  const g = NAMED_GRAPHS.SHAPES;
  dataset.removeQuad(null, null, null, g);
  for (const s of shapesDoc.shapes || []) {
    dataset.addQuad(s.id, 'rdf:type', 'sh:NodeShape', g);
    dataset.addQuad(s.id, 'sh:severity', s.severity, g);
    dataset.addQuad(s.id, 'qe:pillar', s.pillar, g);
    if (s.description) dataset.addQuad(s.id, 'rdfs:comment', s.description, g);
    for (const tc of s.targetClasses || []) dataset.addQuad(s.id, 'sh:targetClass', tc, g);
    for (let i = 0; i < (s.checks || []).length; i++) {
      const ch = s.checks[i];
      const bn = `_:shape_${s.id.replace(/[^A-Za-z0-9]/g, '_')}_${i}`;
      dataset.addQuad(s.id, 'sh:property', bn, g);
      dataset.addQuad(bn, 'sh:message', ch.message, g);
      if (ch.property) dataset.addQuad(bn, 'sh:path', ch.property, g);
      if (ch.class) dataset.addQuad(bn, 'sh:not', ch.class, g);
    }
  }
}

function buildUnionIndex(dataset) {
  const quads = dataset.quads([NAMED_GRAPHS.TBOX, NAMED_GRAPHS.ABOX, NAMED_GRAPHS.INFERRED]);
  const typesBySubj = new Map();
  const subjByType = new Map();
  const propsBySubj = new Map();
  const metaByKey = new Map();
  const subClasses = new Map();
  const disjointPairs = [];
  const seenDisjoint = new Set();
  for (const q of quads) {
    if (q.meta && q.g === NAMED_GRAPHS.INFERRED) metaByKey.set(`${q.s}\0${q.p}\0${q.o}`, q.meta);
    if (!propsBySubj.has(q.s)) propsBySubj.set(q.s, new Map());
    const pm = propsBySubj.get(q.s);
    if (!pm.has(q.p)) pm.set(q.p, new Set());
    pm.get(q.p).add(q.o);
    if (q.p === 'rdf:type') {
      if (!typesBySubj.has(q.s)) typesBySubj.set(q.s, new Set());
      typesBySubj.get(q.s).add(q.o);
      if (!subjByType.has(q.o)) subjByType.set(q.o, new Set());
      subjByType.get(q.o).add(q.s);
    } else if (q.p === 'rdfs:subClassOf') {
      if (!subClasses.has(q.s)) subClasses.set(q.s, new Set());
      subClasses.get(q.s).add(q.o);
    } else if (q.p === 'owl:disjointWith') {
      const pairKey = [q.s, q.o].sort().join('\0');
      if (!seenDisjoint.has(pairKey)) {
        seenDisjoint.add(pairKey);
        disjointPairs.push([q.s, q.o]);
      }
    }
  }
  return { typesBySubj, subjByType, propsBySubj, metaByKey, subClasses, disjointPairs };
}

function getSource(idx, subj) {
  const pm = idx.propsBySubj.get(subj);
  const first = (p) => pm?.get(p)?.values().next().value;
  return { file: first('qe:sourceFile') || '', line: Number(first('qe:sourceLine')) || 1, label: first('qe:label') || subj };
}

function getJustification(idx, s, p, o) {
  const meta = idx.metaByKey.get(`${s}\0${p}\0${o}`);
  if (meta?.justification) return meta.justification;
  return `${s} ${p} ${o}`;
}

function collectAncestors(subClasses, start) {
  const visited = new Set([start]);
  const stack = [start];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const sup of subClasses.get(cur) || []) {
      if (!visited.has(sup)) { visited.add(sup); stack.push(sup); }
    }
  }
  return visited;
}

function checkOwlConsistency(idx) {
  const clashes = [];
  for (const [a, b] of idx.disjointPairs) {
    const setA = idx.subjByType.get(a);
    const setB = idx.subjByType.get(b);
    if (!setA || !setB) continue;
    for (const subj of setA) {
      if (!setB.has(subj)) continue;
      const src = getSource(idx, subj);
      clashes.push({
        id: `clash:${a}:${b}:${subj}`, type: 'owl:disjointWith', subject: subj, label: src.label,
        classes: [a, b], message: `${src.label} violates owl:disjointWith (${a} vs ${b}).`,
        file: src.file, line: src.line,
        justification: [getJustification(idx, subj, 'rdf:type', a), getJustification(idx, subj, 'rdf:type', b)],
      });
    }
  }
  const unsatisfiableClasses = [];
  for (const cls of idx.subjByType.get('owl:Class') || []) {
    if (idx.typesBySubj.get(cls)?.has('owl:Restriction')) continue;
    const anc = collectAncestors(idx.subClasses, cls);
    for (const [a, b] of idx.disjointPairs) {
      if (anc.has(a) && anc.has(b)) {
        unsatisfiableClasses.push({ class: cls, conflictingAncestors: [a, b], message: `Class ${cls} inherits disjoint classes ${a} and ${b}.` });
      }
    }
  }
  return { consistent: clashes.length === 0 && unsatisfiableClasses.length === 0, unsatisfiableClasses, clashes };
}

function evaluateCheck(idx, shape, focusNode, check, hasRulesFile) {
  const types = idx.typesBySubj.get(focusNode) || new Set();
  const props = idx.propsBySubj.get(focusNode) || new Map();
  if (check.kind === 'forbiddenType' && types.has(check.class)) {
    return { path: 'rdf:type', value: check.class, justification: [getJustification(idx, focusNode, 'rdf:type', check.class)] };
  }
  if (check.kind === 'requirePropertyWhenHasRules' && hasRulesFile && !props.get('qe:isSqlTable')?.has('true') && !props.get(check.property)?.size) {
    return { path: check.property, value: null, justification: [`missing ${check.property} on ${focusNode}`] };
  }
  if (check.kind === 'propertyNotEquals' && props.get(check.property)?.has(check.value)) {
    return { path: check.property, value: check.value, justification: [getJustification(idx, focusNode, check.property, check.value)] };
  }
  return null;
}

function evaluateShacl(idx, shapesDoc, { hasRulesFile = false, strictOntology = false } = {}) {
  const violations = [];
  const warnings = [];
  const shapeStats = [];
  for (const shape of shapesDoc.shapes || []) {
    const focusSet = new Set();
    for (const tc of shape.targetClasses || []) {
      for (const node of idx.subjByType.get(tc) || []) focusSet.add(node);
    }
    const focusNodes = [...focusSet].sort();
    let count = 0;
    for (const node of focusNodes) {
      const src = getSource(idx, node);
      for (const check of shape.checks || []) {
        const hit = evaluateCheck(idx, shape, node, check, hasRulesFile);
        if (!hit) continue;
        count += 1;
        const finding = {
          shapeId: shape.id, severity: shape.severity, pillar: shape.pillar, focusNode: node,
          label: src.label, message: check.message, file: src.file, line: src.line,
          path: hit.path, value: hit.value, justification: hit.justification, repairHint: shape.repairHint,
        };
        if (shape.severity === 'sh:Violation') violations.push(finding);
        else warnings.push(finding);
      }
    }
    shapeStats.push({
      shapeId: shape.id, severity: shape.severity, pillar: shape.pillar, targetClasses: shape.targetClasses,
      focusNodeCount: focusNodes.length, silent: focusNodes.length === 0, violationCount: count, conforms: count === 0,
    });
  }
  const activeShapes = shapeStats.filter((s) => !s.silent).length;
  const silentShapes = shapeStats.length - activeShapes;
  const moduleCount = idx.subjByType.get('qe:Module')?.size || 0;
  const conforms = violations.length === 0 && (!strictOntology || warnings.length === 0);
  const status = !conforms ? 'NON_CONFORMANT' : (activeShapes === 0 && moduleCount > 0 ? 'INCONCLUSIVE' : 'CONFORMANT');
  return { conforms, status, moduleCount, violations, warnings, shapeStats, activeShapes, silentShapes };
}

const MAX_REPAIR_SIMULATIONS = 15;

function simulateSafeRepair(dataset, shapesDoc, opts, baseClashes, mutateFn, verifyResolvedFn) {
  const sim = dataset.clone();
  mutateFn(sim);
  sim.removeQuad(null, null, null, NAMED_GRAPHS.INFERRED);
  runOwlReasoning(sim);
  const simIdx = buildUnionIndex(sim);
  const simCons = checkOwlConsistency(simIdx);
  const simShacl = evaluateShacl(simIdx, shapesDoc, opts);
  return simCons.clashes.length <= baseClashes && verifyResolvedFn(simCons, simShacl);
}

function maybeSimulate(dataset, shapesDoc, opts, simCtx, mutateFn, verifyResolvedFn) {
  if (!simCtx.allowSim || simCtx.remaining <= 0) return false;
  simCtx.remaining -= 1;
  return simulateSafeRepair(dataset, shapesDoc, opts, simCtx.baseClashes, mutateFn, verifyResolvedFn);
}

function buildCandidatesForShape(dataset, shapesDoc, opts, f, simCtx) {
  const subj = f.focusNode || f.subject;
  const base = { findingId: f.shapeId || f.id, focusNode: subj, file: f.file, line: f.line, severity: f.severity || 'OWL_CLASH' };
  const isSec = f.shapeId === 'qe:SensitiveCollectionGuardShape' || f.classes?.includes('qe:PublicWritableCollection');
  if (isSec) {
    const safeOk = maybeSimulate(dataset, shapesDoc, opts, simCtx, (sim) => {
      sim.removeQuad(subj, 'qe:guardedByPublicWriteRule', 'true', NAMED_GRAPHS.ABOX);
      sim.removeQuad(subj, 'rdf:type', 'qe:PublicWritableCollection', NAMED_GRAPHS.ABOX);
      sim.addQuad(subj, 'qe:guardedByRule', 'proj:repair_auth_rule', NAMED_GRAPHS.ABOX);
    }, (c, sh) => !c.clashes.some((x) => x.subject === subj && x.classes.includes('qe:PublicWritableCollection'))
      && !sh.violations.some((v) => v.shapeId === 'qe:SensitiveCollectionGuardShape' && v.focusNode === subj));
    return [
      { ...base, action: `Restrict write rule for ${f.label} to authenticated owner/role and link qe:guardedByRule`, rationale: 'Preserves collection sensitivity while removing public write access.', guardCost: 0, destroysGuard: false, verifiedConsistent: safeOk },
      { ...base, action: `Remove qe:FinancialCollection/SensitiveCollection class from ${f.label}`, rationale: 'ANTI-PATTERN: disables security guard instead of fixing the rule.', guardCost: 100, destroysGuard: true, verifiedConsistent: false },
    ];
  }
  const isAtom = f.shapeId === 'qe:FinancialAtomicityShape' || f.classes?.includes('qe:NonAtomicWrite');
  if (isAtom) {
    const safeOk = maybeSimulate(dataset, shapesDoc, opts, simCtx, (sim) => {
      sim.removeQuad(subj, 'rdf:type', 'qe:NonAtomicWrite', NAMED_GRAPHS.ABOX);
      sim.addQuad(subj, 'rdf:type', 'qe:AtomicTransactionWrite', NAMED_GRAPHS.ABOX);
    }, (c, sh) => !c.clashes.some((x) => x.subject === subj && x.classes.includes('qe:NonAtomicWrite'))
      && !sh.violations.some((v) => v.shapeId === 'qe:FinancialAtomicityShape' && v.focusNode === subj));
    return [
      { ...base, action: `Wrap financial write at ${f.file || f.label}:${f.line} in runTransaction(...) or move to server handler`, rationale: 'Converts qe:NonAtomicWrite into qe:AtomicTransactionWrite preserving financial integrity.', guardCost: 0, destroysGuard: false, verifiedConsistent: safeOk },
      { ...base, action: `Untag ${f.label} as FinancialMutation / relax atomicity constraint`, rationale: 'ANTI-PATTERN: hides race-condition risk without enforcing atomicity.', guardCost: 100, destroysGuard: true, verifiedConsistent: false },
    ];
  }
  const simpleMap = {
    'qe:PackageCycleShape': { action: `Extract shared contract from package ${f.label} to break dependency cycle`, mutate: (s) => { s.removeQuad(subj, 'qe:inPackageCycle', 'true', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:inPackageCycle', 'false', NAMED_GRAPHS.ABOX); } },
    'qe:BoundaryValidationShape': { action: `Add schema validation and auth/HMAC guard to ${f.label}`, mutate: (s) => { s.removeQuad(subj, 'qe:hasSchemaValidation', 'false', NAMED_GRAPHS.ABOX); s.removeQuad(subj, 'qe:hasAuthGuard', 'false', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasSchemaValidation', 'true', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasAuthGuard', 'true', NAMED_GRAPHS.ABOX); } },
    'qe:CleanArchitectureUIShape': { action: `Move direct DB write out of UI component ${f.label} into a domain service or hook`, mutate: (s) => { s.removeQuad(subj, 'qe:performsDirectWrite', 'true', NAMED_GRAPHS.ABOX); } },
    'qe:RealtimeCleanupShape': { action: `Return listener unsubscribe/cleanup disposer from ${f.label}`, mutate: (s) => { s.removeQuad(subj, 'qe:missingCleanup', 'true', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:missingCleanup', 'false', NAMED_GRAPHS.ABOX); } },
    'qe:CriticalHubTestShape': { action: `Add unit/integration test coverage for critical hub ${f.label}`, mutate: (s) => { s.removeQuad(subj, 'qe:hasTestCoverage', 'false', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasTestCoverage', 'true', NAMED_GRAPHS.ABOX); } },
    'qe:InjectionSafetyShape': { action: `Replace raw HTML/SQL sink in ${f.label} with parameterized queries and sanitized/text-only rendering`, mutate: (s) => { s.removeQuad(subj, 'qe:hasUnsanitizedXssSink', 'true', NAMED_GRAPHS.ABOX); s.removeQuad(subj, 'qe:hasUnsafeSqlConcat', 'true', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasUnsanitizedXssSink', 'false', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasUnsafeSqlConcat', 'false', NAMED_GRAPHS.ABOX); } },
    'qe:UploadValidationShape': { action: `Add MIME/magic-byte allowlist, max size cap, and safe filename generation to upload handler ${f.label}`, mutate: (s) => { s.removeQuad(subj, 'qe:hasUploadValidation', 'false', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasUploadValidation', 'true', NAMED_GRAPHS.ABOX); } },
    'qe:PromptInjectionGuardShape': { action: `Add system-instruction separation, output schema validation, and server-side RBAC guards to AI module ${f.label}`, mutate: (s) => { s.removeQuad(subj, 'qe:hasPromptBoundaryGuard', 'false', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'qe:hasPromptBoundaryGuard', 'true', NAMED_GRAPHS.ABOX); } },
    'qe:ServerFinancialAtomicityShape': { action: `Wrap server-side financial write at ${f.file || f.label}:${f.line} in a database transaction (runTransaction / BEGIN...COMMIT) to prevent TOCTOU races`, mutate: (s) => { s.removeQuad(subj, 'rdf:type', 'qe:UnbatchedServerWrite', NAMED_GRAPHS.ABOX); s.addQuad(subj, 'rdf:type', 'qe:AtomicTransactionWrite', NAMED_GRAPHS.ABOX); } },
  };
  const entry = simpleMap[f.shapeId];
  if (!entry) return [];
  const safeOk = maybeSimulate(dataset, shapesDoc, opts, simCtx, entry.mutate, (_, sh) =>
    ![...sh.violations, ...sh.warnings].some((x) => x.shapeId === f.shapeId && x.focusNode === subj));
  return [{ ...base, action: entry.action, rationale: f.repairHint || 'Resolves SHACL finding while preserving guards.', guardCost: 0, destroysGuard: false, verifiedConsistent: safeOk }];
}

function generateRepairs(dataset, shapesDoc, opts, owlConsistency, shacl) {
  const seen = new Set();
  const seenWork = new Set();
  const repairs = [];
  const simCtx = { remaining: MAX_REPAIR_SIMULATIONS, baseClashes: owlConsistency.clashes.length, allowSim: true };
  const pushItems = (items, allowSim) => {
    simCtx.allowSim = allowSim;
    for (const item of items) {
      const subj = item.focusNode || item.subject || '';
      const workKey = `${subj}\0${item.shapeId || (item.classes || []).join(',')}`;
      if (seenWork.has(workKey)) continue;
      seenWork.add(workKey);
      for (const r of buildCandidatesForShape(dataset, shapesDoc, opts, item, simCtx)) {
        const key = `${r.focusNode}\0${r.action}`;
        if (seen.has(key)) continue;
        seen.add(key);
        repairs.push(r);
      }
    }
  };
  pushItems([...owlConsistency.clashes, ...shacl.violations], true);
  pushItems(shacl.warnings, Boolean(opts.strictOntology) || simCtx.remaining > 0);
  const sevRank = (s) => (s === 'OWL_CLASH' ? 0 : s === 'sh:Violation' ? 1 : 2);
  repairs.sort((a, b) => a.guardCost - b.guardCost || Number(b.verifiedConsistent) - Number(a.verifiedConsistent) || sevRank(a.severity) - sevRank(b.severity));
  return repairs;
}

export function validateOntologyAndShacl(dataset, { hasRulesFile = false, strictOntology = false } = {}) {
  const shapesDoc = loadPillarShapes();
  populateShapesGraph(dataset, shapesDoc);
  const idx = buildUnionIndex(dataset);
  const opts = { hasRulesFile, strictOntology };
  const owlConsistency = checkOwlConsistency(idx);
  const shacl = evaluateShacl(idx, shapesDoc, opts);
  const repairs = generateRepairs(dataset, shapesDoc, opts, owlConsistency, shacl);
  const ok = owlConsistency.consistent && shacl.violations.length === 0 && (!strictOntology || shacl.warnings.length === 0);
  return { ok, strict: Boolean(strictOntology), owlConsistency, shacl, repairs };
}

function renderOntoReport(summary) {
  const lines = [
    '# Ontology & SHACL Verification Report',
    '',
    `- Status: ${summary.ok ? (summary.shacl.status === 'INCONCLUSIVE' ? 'INCONCLUSIVE (0 active SHACL shapes)' : 'PASS') : 'FAIL'}`,
    `- Canonical SHA-256: \`${summary.canonicalHash}\``,
    `- Total Quads: ${summary.quadCount} (T-Box: ${summary.tboxStats.triples}, A-Box: ${summary.aboxStats.triples}, Inferred: ${summary.reasoningStats.inferredCount})`,
    `- OWL Consistent: ${summary.owlConsistency.consistent} (clashes: ${summary.owlConsistency.clashes.length}, unsatisfiable classes: ${summary.owlConsistency.unsatisfiableClasses.length})`,
    `- SHACL Status: ${summary.shacl.status} | Shapes: ${summary.shacl.activeShapes} active, ${summary.shacl.silentShapes} silent | Violations: ${summary.shacl.violations.length}, Warnings: ${summary.shacl.warnings.length}`,
    '',
    '## Shape Coverage',
    ...summary.shacl.shapeStats.map((s) => `- \`${s.shapeId}\` (${s.severity}): focusNodes=${s.focusNodeCount}, silent=${s.silent}, issues=${s.violationCount}`),
  ];
  if (summary.owlConsistency.clashes.length > 0) {
    lines.push('', '## OWL Disjointness Clashes');
    for (const c of summary.owlConsistency.clashes) lines.push(`- ${c.message} (${c.file || 'n/a'}:${c.line}) — ${c.justification.join(' ; ')}`);
  }
  if (summary.shacl.violations.length > 0) {
    lines.push('', '## SHACL Violations');
    for (const v of summary.shacl.violations) lines.push(`- \`${v.shapeId}\` at \`${v.file || v.label}:${v.line}\`: ${v.message}`);
  }
  const safeRepairs = summary.repairs.filter((r) => !r.destroysGuard && r.verifiedConsistent).slice(0, 8);
  if (safeRepairs.length > 0) {
    lines.push('', '## Reasoner-Verified Safe Repairs');
    for (const r of safeRepairs) lines.push(`- [guardCost=0, verified=true] ${r.action}`);
  }
  return `${lines.join('\n')}\n`;
}

export function verifyAndPersistOntology(ontologyResult, { ontoDir, hasRulesFile = false, strictOntology = false } = {}) {
  const { dataset, tboxStats, aboxStats, reasoningStats, semanticDrift } = ontologyResult;
  const { ok, strict, owlConsistency, shacl, repairs } = validateOntologyAndShacl(dataset, { hasRulesFile, strictOntology });
  const { canonicalNQuads, canonicalHash, quadCount } = dataset.canonicalizeGraph();
  fs.mkdirSync(ontoDir, { recursive: true });
  const paths = {
    ontologyTtl: path.join(ontoDir, 'ontology.ttl'),
    ontologyJsonLd: path.join(ontoDir, 'ontology.jsonld'),
    shapesTtl: path.join(ontoDir, 'shapes.ttl'),
    canonicalNq: path.join(ontoDir, 'canonical.nq'),
    canonicalSha256: path.join(ontoDir, 'canonical.sha256'),
    reasoningReport: path.join(ontoDir, 'reasoning-report.json'),
    ontoReport: path.join(ontoDir, 'ONTO_REPORT.md'),
    provLog: path.join(ontoDir, 'prov-log.jsonl'),
  };
  const report = {
    ok, strict, canonicalHash, quadCount, owlConsistency, shacl, repairs,
    reasoningStats: { iterations: reasoningStats.iterations, converged: reasoningStats.converged, inferredCount: reasoningStats.inferredCount, ruleHits: reasoningStats.ruleHits },
    tboxStats, aboxStats, semanticDrift, paths,
  };
  atomicWriteFileSync(paths.ontologyTtl, dataset.toTurtle([NAMED_GRAPHS.TBOX, NAMED_GRAPHS.ABOX, NAMED_GRAPHS.INFERRED]), 'utf8');
  atomicWriteFileSync(paths.ontologyJsonLd, `${JSON.stringify(dataset.toJsonLdDataset(), null, 2)}\n`, 'utf8');
  atomicWriteFileSync(paths.shapesTtl, dataset.toTurtle([NAMED_GRAPHS.SHAPES]), 'utf8');
  atomicWriteFileSync(paths.canonicalNq, canonicalNQuads, 'utf8');
  atomicWriteFileSync(paths.canonicalSha256, `${canonicalHash}\n`, 'utf8');
  atomicWriteFileSync(paths.reasoningReport, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  atomicWriteFileSync(paths.ontoReport, renderOntoReport(report), 'utf8');
  appendProvenance(ontoDir, {
    agent: 'ontosphere', activity: 'verifyAndPersistOntology', canonicalHash, quadCount,
    ok, owlConsistent: owlConsistency.consistent, violations: shacl.violations.length, warnings: shacl.warnings.length,
  });
  return report;
}
