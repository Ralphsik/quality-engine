// Clean-room Apache-2.0 OWL 2 RL forward-chaining reasoner and local EBR TF-IDF aligner.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { atomicWriteFileSync } from './path_guard.mjs';
import { RdfDataset, NAMED_GRAPHS, isLiteralTerm, assertValidAxiomTerms } from './rdf_store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TBOX_PATH = path.resolve(HERE, '../references/core-tbox.json');
const SAFE_LOCAL_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const VEC_DIM = 512;

export function loadCoreTBox() {
  return JSON.parse(fs.readFileSync(TBOX_PATH, 'utf8'));
}

export function toProjectIri(rawId) {
  const s = String(rawId || 'unknown');
  const clean = s.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || 'entity';
  if (SAFE_LOCAL_RE.test(clean) && clean === s.replace(':', '_')) return `proj:${clean}`;
  return `proj:${clean.slice(0, 48)}_${crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 8)}`;
}

function loadCustomAxioms(ontoDir) {
  if (!ontoDir) return [];
  const filePath = path.join(ontoDir, 'custom-axioms.json');
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((ax) => {
      try {
        assertValidAxiomTerms(ax || {});
        return true;
      } catch (err) {
        console.warn(`[ontology_engine] skipping invalid custom axiom: ${err.message}`);
        return false;
      }
    });
  } catch (err) {
    console.warn(`[ontology_engine] failed reading custom-axioms.json: ${err.message}`);
    return [];
  }
}

export function modifyOntologyAxiom(ontoDir, { op = 'add', subject, predicate, object } = {}) {
  if (!['add', 'remove'].includes(op)) throw new Error(`Invalid axiom op: ${op}`);
  if (!subject || !predicate || object === undefined || object === null || object === '') {
    throw new Error('Axiom requires non-empty subject, predicate, and object');
  }
  const objStr = String(object);
  assertValidAxiomTerms({ subject, predicate, object: objStr });
  fs.mkdirSync(ontoDir, { recursive: true });
  const filePath = path.join(ontoDir, 'custom-axioms.json');
  const key = (a) => `${a.subject}\0${a.predicate}\0${a.object}`;
  const targetKey = key({ subject, predicate, object: objStr });
  const next = loadCustomAxioms(ontoDir).filter((a) => key(a) !== targetKey);
  if (op === 'add') next.push({ subject, predicate, object: objStr, addedAt: new Date().toISOString() });
  atomicWriteFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { ok: true, op, count: next.length, axioms: next, path: filePath };
}

function populateTBox(dataset, tbox, customAxioms = []) {
  const g = NAMED_GRAPHS.TBOX;
  for (const cls of tbox.classes || []) {
    dataset.addQuad(cls.id, 'rdf:type', 'owl:Class', g);
    if (cls.label) dataset.addQuad(cls.id, 'rdfs:label', cls.label, g);
    for (const sup of cls.subClassOf || []) dataset.addQuad(cls.id, 'rdfs:subClassOf', sup, g);
    for (const eq of cls.equivalentClass || []) dataset.addQuad(cls.id, 'owl:equivalentClass', eq, g);
  }
  for (const p of tbox.properties || []) {
    dataset.addQuad(p.id, 'rdf:type', 'owl:ObjectProperty', g);
    if (p.domain) dataset.addQuad(p.id, 'rdfs:domain', p.domain, g);
    if (p.range) dataset.addQuad(p.id, 'rdfs:range', p.range, g);
    if (p.inverseOf) dataset.addQuad(p.id, 'owl:inverseOf', p.inverseOf, g);
    if (p.transitive) dataset.addQuad(p.id, 'rdf:type', 'owl:TransitiveProperty', g);
    if (p.symmetric) dataset.addQuad(p.id, 'rdf:type', 'owl:SymmetricProperty', g);
    for (const sp of p.subPropertyOf || []) dataset.addQuad(p.id, 'rdfs:subPropertyOf', sp, g);
  }
  for (const dp of tbox.datatypeProperties || []) dataset.addQuad(dp, 'rdf:type', 'owl:DatatypeProperty', g);
  for (const [a, b] of tbox.disjointWith || []) dataset.addQuad(a, 'owl:disjointWith', b, g);
  for (const [a, b] of tbox.equivalentClasses || []) dataset.addQuad(a, 'owl:equivalentClass', b, g);
  for (const r of tbox.propertyRestrictions || []) {
    dataset.addQuad(r.id, 'rdf:type', 'owl:Restriction', g);
    dataset.addQuad(r.id, 'owl:onProperty', r.onProperty, g);
    if (r.someValuesFrom) dataset.addQuad(r.id, 'owl:someValuesFrom', r.someValuesFrom, g);
    if (r.hasValue !== undefined) dataset.addQuad(r.id, 'owl:hasValue', String(r.hasValue), g);
    dataset.addQuad(r.id, 'qe:inferredClass', r.inferredClass, g);
  }
  for (const ax of customAxioms) dataset.addQuad(ax.subject, ax.predicate, ax.object, g, { rule: 'custom-axiom' });
}

function buildSourceIndex(dataset) {
  const src = new Map();
  for (const q of dataset.quads([NAMED_GRAPHS.ABOX])) {
    if (q.p !== 'qe:sourceFile' && q.p !== 'qe:sourceLine') continue;
    const entry = src.get(q.s) || { file: '', line: 1 };
    if (q.p === 'qe:sourceFile') entry.file = q.o;
    else entry.line = Number(q.o) || 1;
    src.set(q.s, entry);
  }
  return src;
}

function collectSchema(quads) {
  const put = (m, k, v) => (m.has(k) ? m.get(k) : m.set(k, new Set()).get(k)).add(v);
  const s = {
    subClass: new Map(), subProp: new Map(), domain: new Map(), range: new Map(),
    equiv: new Map(), inverse: new Map(), transitive: new Set(), symmetric: new Set(), restRaw: new Map(), restrictions: [],
  };
  for (const q of quads) {
    if (q.p === 'rdfs:subClassOf') put(s.subClass, q.s, q.o);
    else if (q.p === 'rdfs:subPropertyOf') put(s.subProp, q.s, q.o);
    else if (q.p === 'rdfs:domain') put(s.domain, q.s, q.o);
    else if (q.p === 'rdfs:range') put(s.range, q.s, q.o);
    else if (q.p === 'owl:equivalentClass') { put(s.equiv, q.s, q.o); put(s.equiv, q.o, q.s); }
    else if (q.p === 'owl:inverseOf') { put(s.inverse, q.s, q.o); put(s.inverse, q.o, q.s); }
    else if (q.p === 'rdf:type' && q.o === 'owl:TransitiveProperty') s.transitive.add(q.s);
    else if (q.p === 'rdf:type' && q.o === 'owl:SymmetricProperty') s.symmetric.add(q.s);
    else if (['owl:onProperty', 'owl:someValuesFrom', 'owl:hasValue', 'qe:inferredClass'].includes(q.p)) {
      const r = s.restRaw.get(q.s) || { id: q.s };
      r[q.p] = q.o;
      s.restRaw.set(q.s, r);
    }
  }
  for (const r of s.restRaw.values()) if (r['owl:onProperty'] && r['qe:inferredClass']) s.restrictions.push(r);
  return s;
}

function addInferred(dataset, srcIdx, hits, rule, s, p, o, justification) {
  const info = srcIdx.get(s) || srcIdx.get(o) || { file: '', line: 1 };
  const added = dataset.addQuad(s, p, o, NAMED_GRAPHS.INFERRED, { rule, justification, file: info.file, line: info.line });
  if (added) hits[rule] = (hits[rule] || 0) + 1;
  return added ? 1 : 0;
}

function applyTransitive(dataset, adj, srcIdx, hits) {
  let added = 0;
  for (const [key, targets] of adj.entries()) {
    const [prop, from] = key.split('\0');
    for (const mid of targets) {
      for (const to of adj.get(`${prop}\0${mid}`) || []) {
        if (from !== to) added += addInferred(dataset, srcIdx, hits, 'transitive', from, prop, to, `${from} ${prop} ${mid} ${prop} ${to}`);
      }
    }
  }
  return added;
}

function applyTripleRules(dataset, schema, quads, srcIdx, hits) {
  let added = 0;
  const typesOf = new Map();
  const adj = new Map();
  for (const q of quads) {
    if (q.p === 'rdf:type') {
      (typesOf.has(q.s) ? typesOf.get(q.s) : typesOf.set(q.s, new Set()).get(q.s)).add(q.o);
      for (const sup of schema.subClass.get(q.o) || []) added += addInferred(dataset, srcIdx, hits, 'subClassOf', q.s, 'rdf:type', sup, `${q.s} a ${q.o}, ${q.o} subClassOf ${sup}`);
      for (const eq of schema.equiv.get(q.o) || []) added += addInferred(dataset, srcIdx, hits, 'equivalentClass', q.s, 'rdf:type', eq, `${q.s} a ${q.o}, ${q.o} equivalentClass ${eq}`);
    } else if (q.p === 'rdfs:subClassOf') {
      for (const sup2 of schema.subClass.get(q.o) || []) if (q.s !== sup2) added += addInferred(dataset, srcIdx, hits, 'subClassOf', q.s, 'rdfs:subClassOf', sup2, `${q.s} subClassOf ${q.o} subClassOf ${sup2}`);
    } else if (q.p === 'owl:equivalentClass' && q.s !== q.o) {
      added += addInferred(dataset, srcIdx, hits, 'equivalentClass', q.s, 'rdfs:subClassOf', q.o, `${q.s} equivalentClass ${q.o}`);
      added += addInferred(dataset, srcIdx, hits, 'equivalentClass', q.o, 'rdfs:subClassOf', q.s, `${q.o} equivalentClass ${q.s}`);
    }
    for (const sp of schema.subProp.get(q.p) || []) added += addInferred(dataset, srcIdx, hits, 'subPropertyOf', q.s, sp, q.o, `${q.s} ${q.p} ${q.o}, ${q.p} subPropertyOf ${sp}`);
    for (const dom of schema.domain.get(q.p) || []) added += addInferred(dataset, srcIdx, hits, 'domain', q.s, 'rdf:type', dom, `${q.s} ${q.p} ${q.o}, domain ${dom}`);
    if (isLiteralTerm(q.o)) continue;
    for (const rng of schema.range.get(q.p) || []) added += addInferred(dataset, srcIdx, hits, 'range', q.o, 'rdf:type', rng, `${q.s} ${q.p} ${q.o}, range ${rng}`);
    for (const inv of schema.inverse.get(q.p) || []) added += addInferred(dataset, srcIdx, hits, 'inverseOf', q.o, inv, q.s, `${q.s} ${q.p} ${q.o}, ${q.p} inverseOf ${inv}`);
    if (schema.symmetric.has(q.p)) added += addInferred(dataset, srcIdx, hits, 'symmetric', q.o, q.p, q.s, `${q.s} ${q.p} ${q.o}, SymmetricProperty ${q.p}`);
    if (schema.transitive.has(q.p)) (adj.has(`${q.p}\0${q.s}`) ? adj.get(`${q.p}\0${q.s}`) : adj.set(`${q.p}\0${q.s}`, []).get(`${q.p}\0${q.s}`)).push(q.o);
  }
  return { added: added + applyTransitive(dataset, adj, srcIdx, hits), typesOf };
}

function applyRestrictions(dataset, schema, quads, typesOf, srcIdx, hits) {
  let added = 0;
  for (const q of quads) {
    for (const r of schema.restrictions) {
      if (q.p !== r['owl:onProperty']) continue;
      if (r['owl:hasValue'] !== undefined && q.o === r['owl:hasValue']) {
        added += addInferred(dataset, srcIdx, hits, 'hasValue', q.s, 'rdf:type', r['qe:inferredClass'], `${q.s} ${q.p} "${q.o}" -> ${r['qe:inferredClass']}`);
      }
      if (r['owl:someValuesFrom'] && typesOf.get(q.o)?.has(r['owl:someValuesFrom'])) {
        added += addInferred(dataset, srcIdx, hits, 'someValuesFrom', q.s, 'rdf:type', r['qe:inferredClass'], `${q.s} ${q.p} ${q.o} (a ${r['owl:someValuesFrom']}) -> ${r['qe:inferredClass']}`);
      }
    }
  }
  return added;
}

export function runOwlReasoning(dataset) {
  const srcIdx = buildSourceIndex(dataset);
  const ruleHits = {};
  let iterations = 0;
  let converged = false;
  while (iterations < 25) {
    iterations += 1;
    const quads = dataset.quads([NAMED_GRAPHS.TBOX, NAMED_GRAPHS.ABOX, NAMED_GRAPHS.INFERRED]);
    const schema = collectSchema(quads);
    const { added: a1, typesOf } = applyTripleRules(dataset, schema, quads, srcIdx, ruleHits);
    if (a1 + applyRestrictions(dataset, schema, quads, typesOf, srcIdx, ruleHits) === 0) { converged = true; break; }
  }
  const inferredTriples = dataset.quads([NAMED_GRAPHS.INFERRED]);
  return { iterations, converged, inferredCount: inferredTriples.length, inferredTriples, ruleHits };
}

function fnv1a(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function buildTfIdfVectors(items) {
  const df = new Float64Array(VEC_DIM);
  const raw = items.map((text) => {
    const words = String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
    const v = new Float64Array(VEC_DIM);
    const seen = new Set();
    for (const w of words) {
      const stem = w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
      const idx = fnv1a(`t:${stem}`) % VEC_DIM;
      v[idx] += 2;
      seen.add(idx);
      for (let i = 0; i <= stem.length - 3; i++) {
        const gi = fnv1a(`g:${stem.slice(i, i + 3)}`) % VEC_DIM;
        v[gi] += 1;
        seen.add(gi);
      }
    }
    for (const idx of seen) df[idx] += 1;
    return v;
  });
  const n = items.length || 1;
  return raw.map((v) => {
    let norm = 0;
    for (let i = 0; i < VEC_DIM; i++) {
      if (v[i] !== 0) { v[i] *= Math.log((n + 1) / (df[i] + 1)) + 1; norm += v[i] * v[i]; }
    }
    const d = Math.sqrt(norm) || 1;
    for (let i = 0; i < VEC_DIM; i++) v[i] /= d;
    return v;
  });
}

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < VEC_DIM; i++) dot += a[i] * b[i];
  return dot;
}

export function runEbrAlignment(graph, dataset, { threshold = 0.38 } = {}) {
  const nodes = graph?.nodes || [];
  const concepts = nodes.filter((n) => n.type === 'doc_concept');
  const targets = nodes.filter((n) => n.type === 'module' || n.type === 'collection');
  const vecs = buildTfIdfVectors([
    ...concepts.map((c) => `${c.title || c.label} ${(c.keywords || []).join(' ')}`),
    ...targets.map((t) => `${t.label || t.name} ${t.file || ''}`),
  ]);
  const alignments = [];
  const unmappedConcepts = [];
  const documented = new Set((graph?.edges || []).filter((e) => e.type === 'DOCUMENTS').map((e) => e.to));
  for (let i = 0; i < concepts.length; i++) {
    const scored = targets.map((t, j) => ({ t, sim: Number(cosine(vecs[i], vecs[concepts.length + j]).toFixed(4)) }))
      .filter((x) => x.sim >= threshold).sort((a, b) => b.sim - a.sim).slice(0, 3);
    if (scored.length === 0) unmappedConcepts.push({ id: concepts[i].id, label: concepts[i].label, file: concepts[i].file, line: concepts[i].line || 1 });
    for (const m of scored) {
      documented.add(m.t.id);
      dataset.addQuad(toProjectIri(concepts[i].id), 'qe:alignsWithConcept', toProjectIri(m.t.id), NAMED_GRAPHS.INFERRED, {
        rule: 'ebr-tfidf-cosine', justification: `cosine=${m.sim} >= ${threshold}`, file: concepts[i].file || '', line: concepts[i].line || 1,
      });
      alignments.push({ conceptId: concepts[i].id, conceptLabel: concepts[i].label, targetId: m.t.id, targetLabel: m.t.label, similarity: m.sim });
    }
  }
  const undocumentedSensitiveCollections = targets
    .filter((t) => t.type === 'collection' && (t.isSensitive || t.isFinancial) && !documented.has(t.id))
    .map((t) => ({ id: t.id, name: t.name || t.label, isFinancial: Boolean(t.isFinancial), file: t.ruleFile || '', line: t.ruleLine || 1 }));
  return { threshold, alignments, unmappedConcepts, undocumentedSensitiveCollections };
}

const KIND_CLASS = {
  'ui-component': 'qe:UIComponent', hook: 'qe:HeadlessHook', service: 'qe:DomainService',
  shared: 'qe:SharedModule', entrypoint: 'qe:Entrypoint', route: 'qe:Entrypoint', test: 'qe:TestSuite',
};

function mapModuleNode(ds, n, iri, ctx) {
  const g = NAMED_GRAPHS.ABOX;
  ds.addQuad(iri, 'rdf:type', 'qe:Module', g);
  if (KIND_CLASS[n.kind]) ds.addQuad(iri, 'rdf:type', KIND_CLASS[n.kind], g);
  ds.addQuad(iri, 'qe:sourceFile', n.file || '', g);
  ds.addQuad(iri, 'qe:sourceLine', '1', g);
  if (n.kind === 'entrypoint' || n.kind === 'route') {
    ds.addQuad(iri, 'qe:hasSchemaValidation', n.hasSchemaValidation ? 'true' : 'false', g);
    ds.addQuad(iri, 'qe:hasAuthGuard', n.hasAuthGuard ? 'true' : 'false', g);
  }
  if ((n.realtimeListeners || 0) > 0) {
    ds.addQuad(iri, 'rdf:type', 'qe:RealtimeSubscriber', g);
    ds.addQuad(iri, 'qe:missingCleanup', (n.cleanupDisposers || 0) === 0 ? 'true' : 'false', g);
  }
  const excludedKinds = ctx.treatScriptsAsLibrary ? ['test', 'config'] : ['test', 'config', 'script'];
  if ((ctx.hubSet.has(n.id) || ctx.hubSet.has(n.file)) && !excludedKinds.includes(n.kind)) {
    ds.addQuad(iri, 'rdf:type', 'qe:CriticalModule', g);
    ds.addQuad(iri, 'qe:hasTestCoverage', ctx.testedMods.has(n.id) ? 'true' : 'false', g);
  }
  if (n.hasUnsanitizedXssSink || n.hasUnsafeSqlConcat) {
    ds.addQuad(iri, 'rdf:type', 'qe:InjectionSinkModule', g);
    ds.addQuad(iri, 'qe:hasUnsanitizedXssSink', n.hasUnsanitizedXssSink ? 'true' : 'false', g);
    ds.addQuad(iri, 'qe:hasUnsafeSqlConcat', n.hasUnsafeSqlConcat ? 'true' : 'false', g);
  }
  if (n.isFileUploadHandler) {
    ds.addQuad(iri, 'rdf:type', 'qe:FileUploadHandler', g);
    ds.addQuad(iri, 'qe:hasUploadValidation', n.hasUploadValidation ? 'true' : 'false', g);
  }
  if (n.isAiPromptModule) {
    ds.addQuad(iri, 'rdf:type', 'qe:AiPromptModule', g);
    ds.addQuad(iri, 'qe:hasPromptBoundaryGuard', n.hasPromptBoundaryGuard ? 'true' : 'false', g);
  }
}

function mapOtherNode(ds, n, iri, ctx) {
  const g = NAMED_GRAPHS.ABOX;
  if (n.type === 'symbol' && n.symbolKind === 'endpoint') {
    const parent = ctx.modByFile.get(n.file);
    ds.addQuad(iri, 'rdf:type', /webhook/i.test(`${n.label} ${n.file}`) ? 'qe:WebhookEndpoint' : 'qe:CallableEndpoint', g);
    ds.addQuad(iri, 'qe:sourceFile', n.file || '', g);
    ds.addQuad(iri, 'qe:sourceLine', String(n.line || 1), g);
    ds.addQuad(iri, 'qe:hasSchemaValidation', (n.hasSchemaValidation ?? parent?.hasSchemaValidation) ? 'true' : 'false', g);
    ds.addQuad(iri, 'qe:hasAuthGuard', (n.hasAuthGuard ?? parent?.hasAuthGuard) ? 'true' : 'false', g);
  } else if (n.type === 'collection') {
    ds.addQuad(iri, 'rdf:type', 'qe:DataCollection', g);
    if (n.isFinancial) ds.addQuad(iri, 'rdf:type', 'qe:FinancialCollection', g);
    else if (n.isSensitive) ds.addQuad(iri, 'rdf:type', 'qe:SensitiveCollection', g);
    if (n.isSqlTable) ds.addQuad(iri, 'qe:isSqlTable', 'true', g);
    if (n.publicWrite) ds.addQuad(iri, 'qe:guardedByPublicWriteRule', 'true', g);
    if (n.ruleFile) ds.addQuad(iri, 'qe:sourceFile', n.ruleFile, g);
    if (n.ruleLine) ds.addQuad(iri, 'qe:sourceLine', String(n.ruleLine), g);
  } else if (n.type === 'security_rule') {
    ds.addQuad(iri, 'rdf:type', 'qe:SecurityRule', g);
    ds.addQuad(iri, 'qe:sourceFile', n.file || '', g);
    ds.addQuad(iri, 'qe:sourceLine', String(n.line || 1), g);
    ds.addQuad(iri, 'qe:allowPublicWrite', n.allowPublicWrite ? 'true' : 'false', g);
    ds.addQuad(iri, 'qe:allowPublicRead', n.allowPublicRead ? 'true' : 'false', g);
    if (n.expression) ds.addQuad(iri, 'qe:expression', n.expression, g);
    const col = ctx.colByName.get(n.collection);
    if (col) {
      const colIri = toProjectIri(col.id);
      ds.addQuad(iri, 'qe:guardsCollection', colIri, g);
      if (n.allowPublicWrite) ds.addQuad(colIri, 'qe:guardedByPublicWriteRule', 'true', g);
    }
  } else if (n.type === 'doc_concept') {
    ds.addQuad(iri, 'rdf:type', 'qe:DomainConcept', g);
    ds.addQuad(iri, 'qe:sourceFile', n.file || '', g);
    ds.addQuad(iri, 'qe:sourceLine', String(n.line || 1), g);
  } else if (n.type === 'package') {
    ds.addQuad(iri, 'rdf:type', 'qe:Package', g);
    ds.addQuad(iri, 'qe:inPackageCycle', (n.inCycle || ctx.cyclePkgs.has(n.id) || ctx.cyclePkgs.has(n.label)) ? 'true' : 'false', g);
  }
}

const EDGE_PRED = {
  IMPORTS: 'qe:imports', DEFINES: 'qe:definesSymbol', CALLS: 'qe:calls', TESTS_MODULE: 'qe:testsModule',
  GUARDS_COLLECTION: 'qe:guardsCollection', VALIDATES_INPUT: 'qe:validatesInput', DOCUMENTS: 'qe:documents', PACKAGE_DEPENDS_ON: 'qe:dependsOnPackage',
};

function mapGraphToABox(dataset, graph, profile = {}) {
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const iriMap = new Map();
  const ctx = {
    hubSet: new Set((graph?.hubs || []).map((h) => (typeof h === 'string' ? h : h.id || h.file))),
    testedMods: new Set(edges.filter((e) => e.type === 'TESTS_MODULE').map((e) => e.to)),
    cyclePkgs: new Set((graph?.packageCycles || []).flat()),
    modByFile: new Map(nodes.filter((n) => n.type === 'module').map((n) => [n.file, n])),
    colByName: new Map(nodes.filter((n) => n.type === 'collection').map((n) => [n.name || n.label, n])),
    treatScriptsAsLibrary: Boolean(profile.treatScriptsAsLibrary),
  };
  for (const n of nodes) {
    const iri = toProjectIri(n.id);
    iriMap.set(n.id, iri);
    if (n.label) dataset.addQuad(iri, 'qe:label', n.label, NAMED_GRAPHS.ABOX);
    if (n.type === 'module') mapModuleNode(dataset, n, iri, ctx);
    else mapOtherNode(dataset, n, iri, ctx);
  }
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  let wIdx = 0;
  for (const e of edges) {
    const fromIri = iriMap.get(e.from) || toProjectIri(e.from);
    const toIri = iriMap.get(e.to) || toProjectIri(e.to);
    if (e.type === 'WRITES_COLLECTION') {
      const wIri = toProjectIri(`write:${++wIdx}:${e.file || ''}:${e.line || 0}:${e.to}`);
      dataset.addQuad(wIri, 'rdf:type', 'qe:DatabaseWrite', NAMED_GRAPHS.ABOX);
      const writeClass = e.atomic
        ? 'qe:AtomicTransactionWrite'
        : (e.inServerCode ? 'qe:UnbatchedServerWrite' : 'qe:NonAtomicWrite');
      dataset.addQuad(wIri, 'rdf:type', writeClass, NAMED_GRAPHS.ABOX);
      dataset.addQuad(wIri, 'qe:targetsCollection', toIri, NAMED_GRAPHS.ABOX);
      dataset.addQuad(wIri, 'qe:performedBy', fromIri, NAMED_GRAPHS.ABOX);
      dataset.addQuad(wIri, 'qe:sourceFile', e.file || '', NAMED_GRAPHS.ABOX);
      dataset.addQuad(wIri, 'qe:sourceLine', String(e.line || 1), NAMED_GRAPHS.ABOX);
      dataset.addQuad(wIri, 'qe:isAtomic', e.atomic ? 'true' : 'false', NAMED_GRAPHS.ABOX);
      dataset.addQuad(wIri, 'qe:inServerCode', e.inServerCode ? 'true' : 'false', NAMED_GRAPHS.ABOX);
      if (nodeById.get(e.from)?.kind === 'ui-component' && !e.inServerCode) dataset.addQuad(fromIri, 'qe:performsDirectWrite', 'true', NAMED_GRAPHS.ABOX);
    } else if (EDGE_PRED[e.type]) dataset.addQuad(fromIri, EDGE_PRED[e.type], toIri, NAMED_GRAPHS.ABOX);
  }
}

export function buildAndReasonOntology(graph, { root, ontoDir = null, profile = {}, customAxioms = [] } = {}) {
  const dataset = new RdfDataset();
  const tbox = loadCoreTBox();
  const allCustom = [...loadCustomAxioms(ontoDir), ...customAxioms];
  populateTBox(dataset, tbox, allCustom);
  mapGraphToABox(dataset, graph, profile);
  const tboxStats = { classes: (tbox.classes || []).length, properties: (tbox.properties || []).length, disjointPairs: (tbox.disjointWith || []).length, restrictions: (tbox.propertyRestrictions || []).length, customAxioms: allCustom.length, triples: dataset.quads([NAMED_GRAPHS.TBOX]).length };
  const aboxStats = { triples: dataset.quads([NAMED_GRAPHS.ABOX]).length, nodes: (graph?.nodes || []).length, edges: (graph?.edges || []).length, root: root || graph?.root || '' };
  const semanticDrift = runEbrAlignment(graph, dataset, { threshold: profile.ebrThreshold ?? 0.38 });
  const reasoningStats = runOwlReasoning(dataset);
  return { dataset, tboxStats, aboxStats, reasoningStats, inferredTriples: reasoningStats.inferredTriples, semanticDrift };
}
