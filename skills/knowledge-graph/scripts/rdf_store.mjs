// Clean-room Apache-2.0 W3C RDF 1.1 dataset, canonical N-Quads SHA-256, and PROV-O logger.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const NAMED_GRAPHS = Object.freeze({
  TBOX: 'urn:qe:tbox',
  ABOX: 'urn:qe:abox',
  INFERRED: 'urn:qe:inferred',
  SHAPES: 'urn:qe:shapes',
  PROV: 'urn:qe:prov',
});

export const PREFIXES = Object.freeze({
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  sh: 'http://www.w3.org/ns/shacl#',
  prov: 'http://www.w3.org/ns/prov#',
  qe: 'https://quality-engine.dev/ontology#',
  proj: 'https://quality-engine.dev/project#',
});

const PREFIX_ENTRIES = Object.entries(PREFIXES);
const BLANK_NODE_RE = /^_:[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const CURIE_RE = /^([a-z][a-z0-9_-]*):([A-Za-z0-9_./#-]+)$/i;
const FULL_IRI_RE = /^(https?|urn):[^\s<>"{}|\\^`\x00-\x20]+$/i;
const QUOTED_LITERAL_RE = /^"((?:\\.|[^"\\\r\n])*)"(?:\^\^([^\s]+)|@([a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*))?$/;
const PN_LOCAL_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function escapeLiteral(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function codeUnitSort(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isBlankNode(term) {
  return typeof term === 'string' && BLANK_NODE_RE.test(term);
}

export function isValidIriOrCurie(term) {
  if (typeof term !== 'string' || !term) return false;
  if (FULL_IRI_RE.test(term)) return true;
  const curie = term.match(CURIE_RE);
  return Boolean(curie && Object.hasOwn(PREFIXES, curie[1]));
}

export function assertValidAxiomTerms({ subject, predicate, object }) {
  if (typeof subject !== 'string' || (!isBlankNode(subject) && !isValidIriOrCurie(subject))) {
    throw new Error(`Invalid RDF subject term: ${JSON.stringify(subject)}`);
  }
  if (typeof predicate !== 'string' || !isValidIriOrCurie(predicate)) {
    throw new Error(`Invalid RDF predicate term: ${JSON.stringify(predicate)}`);
  }
  if (typeof object !== 'string' || object.length === 0 || object.includes('\0')) {
    throw new Error('Invalid RDF object term: expected non-empty string without NUL');
  }
  if (object.startsWith('_:') && !isBlankNode(object)) {
    throw new Error(`Invalid RDF blank node object: ${JSON.stringify(object)}`);
  }
  const lit = object.match(QUOTED_LITERAL_RE);
  if (lit && lit[2] && !isValidIriOrCurie(lit[2])) {
    throw new Error(`Invalid RDF literal datatype: ${JSON.stringify(lit[2])}`);
  }
}

export function isLiteralTerm(term) {
  if (typeof term !== 'string') return false;
  if (QUOTED_LITERAL_RE.test(term)) return true;
  if (isBlankNode(term) || FULL_IRI_RE.test(term)) return false;
  const curie = term.match(CURIE_RE);
  if (curie && Object.hasOwn(PREFIXES, curie[1])) return false;
  return true;
}

export function expandTerm(term) {
  const s = String(term);
  if (isBlankNode(s) || FULL_IRI_RE.test(s)) return s;
  const m = s.match(CURIE_RE);
  if (m && Object.hasOwn(PREFIXES, m[1])) return `${PREFIXES[m[1]]}${m[2]}`;
  return s;
}

export function compactTerm(term) {
  const s = String(term);
  if (isBlankNode(s) || s.startsWith('"')) return s;
  for (const [prefix, ns] of PREFIX_ENTRIES) {
    if (s.startsWith(ns)) return `${prefix}:${s.slice(ns.length)}`;
  }
  return s;
}

function formatNQuadTerm(term) {
  const s = String(term);
  if (isBlankNode(s)) return s;
  const lit = s.match(QUOTED_LITERAL_RE);
  if (lit) {
    if (lit[2] && isValidIriOrCurie(lit[2])) return `"${lit[1]}"^^<${expandTerm(lit[2])}>`;
    if (lit[3]) return `"${lit[1]}"@${lit[3]}`;
    if (!lit[2]) return `"${lit[1]}"`;
    return `"${escapeLiteral(s)}"`;
  }
  if (!isLiteralTerm(s)) return `<${expandTerm(s)}>`;
  return `"${escapeLiteral(s)}"`;
}

function formatTurtleTerm(term) {
  const s = String(term);
  if (isBlankNode(s)) return s;
  const lit = s.match(QUOTED_LITERAL_RE);
  if (lit) {
    if (lit[2] && isValidIriOrCurie(lit[2])) return `"${lit[1]}"^^${formatTurtleTerm(lit[2])}`;
    if (lit[3]) return `"${lit[1]}"@${lit[3]}`;
    if (!lit[2]) return `"${lit[1]}"`;
    return `"${escapeLiteral(s)}"`;
  }
  if (isLiteralTerm(s)) return `"${escapeLiteral(s)}"`;
  const compact = compactTerm(s);
  const m = compact.match(CURIE_RE);
  if (m && Object.hasOwn(PREFIXES, m[1]) && PN_LOCAL_RE.test(m[2])) return compact;
  return `<${expandTerm(s)}>`;
}

function quadKey(s, p, o, g) {
  return `${s}\0${p}\0${o}\0${g}`;
}

function normalizeGraphFilter(graphs) {
  if (!graphs) return null;
  if (graphs instanceof Set) return graphs;
  return new Set(Array.isArray(graphs) ? graphs : [graphs]);
}

function incidentSignature(node, quads, sigMap) {
  const parts = [];
  for (const q of quads) {
    if (q.s !== node && q.p !== node && q.o !== node && q.g !== node) continue;
    const tok = (t) => (t === node ? '_:SELF' : isBlankNode(t) ? (sigMap.get(t) || '_:BN') : t);
    parts.push(`${tok(q.s)} ${tok(q.p)} ${tok(q.o)} ${tok(q.g)}`);
  }
  parts.sort(codeUnitSort);
  return sha256(parts.join('\n'));
}

function refineSignatures(bnodes, fQuads, fixed = new Map()) {
  let sigs = new Map();
  for (const b of bnodes) {
    sigs.set(b, fixed.has(b) ? `FIX:${fixed.get(b)}` : incidentSignature(b, fQuads, new Map()));
  }
  let prevDistinct = new Set(sigs.values()).size;
  for (let round = 0; round < bnodes.length + 2; round++) {
    const next = new Map();
    for (const b of bnodes) {
      next.set(b, fixed.has(b) ? `FIX:${fixed.get(b)}` : incidentSignature(b, fQuads, sigs));
    }
    const distinct = new Set(next.values()).size;
    sigs = next;
    if (distinct === bnodes.length || (round > 0 && distinct <= prevDistinct)) break;
    prevDistinct = distinct;
  }
  return sigs;
}

function renderWithMapping(fQuads, mapping) {
  const mapTerm = (t) => (isBlankNode(t) ? mapping.get(t) || t : t);
  const lines = fQuads.map((q) => `${mapTerm(q.s)} ${mapTerm(q.p)} ${mapTerm(q.o)} ${mapTerm(q.g)} .`);
  lines.sort(codeUnitSort);
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

function resolveCanonicalNQuads(fQuads, bnodes) {
  if (bnodes.length === 0) return renderWithMapping(fQuads, new Map());
  const budget = { states: 0, limit: 64 };
  function assign(fixed) {
    budget.states += 1;
    const sigs = refineSignatures(bnodes, fQuads, fixed);
    const groups = new Map();
    for (const b of bnodes) {
      if (fixed.has(b)) continue;
      const k = sigs.get(b);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(b);
    }
    if (groups.size === 0) return renderWithMapping(fQuads, fixed);
    const keys = [...groups.keys()].sort(codeUnitSort);
    const uniqueKeys = keys.filter((k) => groups.get(k).length === 1);
    if (uniqueKeys.length > 0) {
      const next = new Map(fixed);
      for (const k of uniqueKeys) next.set(groups.get(k)[0], `_:c14n${next.size}`);
      return assign(next);
    }
    const target = groups.get(keys[0]);
    let best = null;
    for (const candidate of target) {
      const next = new Map(fixed);
      next.set(candidate, `_:c14n${next.size}`);
      const rendered = assign(next);
      if (best === null || codeUnitSort(rendered, best) < 0) best = rendered;
      if (budget.states >= budget.limit) break;
    }
    return best;
  }
  return assign(new Map());
}

function unescapeLiteral(value) {
  return String(value).replace(/\\([\\nrt"])/g, (_, ch) => ({ '\\': '\\', n: '\n', r: '\r', t: '\t', '"': '"' }[ch] ?? ch));
}

function formatJsonLdObject(obj) {
  if (isBlankNode(obj)) return { '@id': obj };
  const lit = String(obj).match(QUOTED_LITERAL_RE);
  if (lit) {
    const raw = unescapeLiteral(lit[1]);
    if (lit[2]) return { '@value': raw, '@type': expandTerm(lit[2]) };
    if (lit[3]) return { '@value': raw, '@language': lit[3] };
    return raw;
  }
  if (!isLiteralTerm(obj)) return { '@id': compactTerm(obj) };
  return String(obj);
}

export class RdfDataset {
  constructor() {
    this._quads = new Map();
  }

  get size() {
    return this._quads.size;
  }

  addQuad(s, p, o, g = NAMED_GRAPHS.ABOX, meta = null) {
    const ns = compactTerm(s);
    const np = compactTerm(p);
    const no = compactTerm(o);
    const ng = expandTerm(g);
    if (!isBlankNode(ns) && !isValidIriOrCurie(ns)) throw new Error(`Invalid RDF subject: ${JSON.stringify(s)}`);
    if (!isValidIriOrCurie(np)) throw new Error(`Invalid RDF predicate: ${JSON.stringify(p)}`);
    if (!isValidIriOrCurie(ng)) throw new Error(`Invalid RDF graph IRI: ${JSON.stringify(g)}`);
    const key = quadKey(ns, np, no, ng);
    const existing = this._quads.get(key);
    if (existing) {
      if (!existing.meta && meta) existing.meta = { ...meta };
      return false;
    }
    this._quads.set(key, { s: ns, p: np, o: no, g: ng, meta: meta ? { ...meta } : null });
    return true;
  }

  removeQuad(s = null, p = null, o = null, g = null) {
    const ns = s === null ? null : compactTerm(s);
    const np = p === null ? null : compactTerm(p);
    const no = o === null ? null : compactTerm(o);
    const ng = g === null ? null : expandTerm(g);
    let removed = 0;
    for (const [key, q] of this._quads.entries()) {
      if (ns !== null && q.s !== ns) continue;
      if (np !== null && q.p !== np) continue;
      if (no !== null && q.o !== no) continue;
      if (ng !== null && q.g !== ng) continue;
      this._quads.delete(key);
      removed += 1;
    }
    return removed;
  }

  match(s = null, p = null, o = null, g = null) {
    const ns = s === null ? null : compactTerm(s);
    const np = p === null ? null : compactTerm(p);
    const no = o === null ? null : compactTerm(o);
    const ng = g === null ? null : expandTerm(g);
    const out = [];
    for (const q of this._quads.values()) {
      if (ns !== null && q.s !== ns) continue;
      if (np !== null && q.p !== np) continue;
      if (no !== null && q.o !== no) continue;
      if (ng !== null && q.g !== ng) continue;
      out.push(q);
    }
    return out;
  }

  quads(graphs = null) {
    const filter = normalizeGraphFilter(graphs);
    if (!filter) return [...this._quads.values()];
    const expanded = new Set([...filter].map(expandTerm));
    return [...this._quads.values()].filter((q) => expanded.has(q.g));
  }

  clone() {
    const copy = new RdfDataset();
    for (const [key, q] of this._quads.entries()) {
      copy._quads.set(key, { s: q.s, p: q.p, o: q.o, g: q.g, meta: q.meta ? { ...q.meta } : null });
    }
    return copy;
  }

  toTurtle(graphs = null) {
    const lines = PREFIX_ENTRIES.map(([k, v]) => `@prefix ${k}: <${v}> .`);
    const list = this.quads(graphs);
    const byGraph = new Map();
    for (const q of list) {
      if (!byGraph.has(q.g)) byGraph.set(q.g, new Map());
      const bySubj = byGraph.get(q.g);
      if (!bySubj.has(q.s)) bySubj.set(q.s, []);
      bySubj.get(q.s).push(q);
    }
    for (const graphIri of [...byGraph.keys()].sort(codeUnitSort)) {
      lines.push('', `# Graph: <${graphIri}>`);
      const bySubj = byGraph.get(graphIri);
      for (const subj of [...bySubj.keys()].sort(codeUnitSort)) {
        const items = bySubj.get(subj).sort((a, b) => codeUnitSort(`${a.p} ${a.o}`, `${b.p} ${b.o}`));
        const pairs = items.map((q) => `  ${q.p === 'rdf:type' ? 'a' : formatTurtleTerm(q.p)} ${formatTurtleTerm(q.o)}`);
        lines.push(`${formatTurtleTerm(subj)}\n${pairs.join(' ;\n')} .`);
      }
    }
    return `${lines.join('\n')}\n`;
  }

  toJsonLdDataset() {
    const byGraph = new Map();
    for (const q of this._quads.values()) {
      if (!byGraph.has(q.g)) byGraph.set(q.g, new Map());
      const nodes = byGraph.get(q.g);
      if (!nodes.has(q.s)) nodes.set(q.s, { '@id': compactTerm(q.s) });
      const node = nodes.get(q.s);
      if (q.p === 'rdf:type') {
        const types = Array.isArray(node['@type']) ? node['@type'] : node['@type'] ? [node['@type']] : [];
        if (!types.includes(q.o)) types.push(q.o);
        node['@type'] = types;
      } else {
        const val = formatJsonLdObject(q.o);
        if (!Object.hasOwn(node, q.p)) node[q.p] = val;
        else if (Array.isArray(node[q.p])) node[q.p].push(val);
        else node[q.p] = [node[q.p], val];
      }
    }
    const namedGraphs = [...byGraph.keys()].sort(codeUnitSort).map((g) => ({
      '@id': g,
      '@graph': [...byGraph.get(g).values()].sort((a, b) => codeUnitSort(a['@id'], b['@id'])),
    }));
    return { '@context': { ...PREFIXES }, '@graph': namedGraphs };
  }

  canonicalizeGraph(graphs = null) {
    const list = this.quads(graphs);
    const fQuads = list.map((q) => ({
      s: formatNQuadTerm(q.s),
      p: formatNQuadTerm(q.p),
      o: formatNQuadTerm(q.o),
      g: `<${expandTerm(q.g)}>`,
    }));
    const bnodeSet = new Set();
    for (const q of fQuads) {
      if (isBlankNode(q.s)) bnodeSet.add(q.s);
      if (isBlankNode(q.p)) bnodeSet.add(q.p);
      if (isBlankNode(q.o)) bnodeSet.add(q.o);
    }
    const bnodes = [...bnodeSet].sort(codeUnitSort);
    const canonicalNQuads = resolveCanonicalNQuads(fQuads, bnodes);
    return { canonicalNQuads, canonicalHash: sha256(canonicalNQuads), quadCount: fQuads.length };
  }
}

export function appendProvenance(ontoDir, activity = {}) {
  fs.mkdirSync(ontoDir, { recursive: true });
  const logPath = path.join(ontoDir, 'prov-log.jsonl');
  const record = {
    '@type': 'prov:Activity',
    id: activity.id || `prov:act-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: activity.timestamp || new Date().toISOString(),
    ...activity,
  };
  fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`, 'utf8');
  return record;
}

export function readProvenance(ontoDir, limit = 50) {
  const logPath = path.join(ontoDir, 'prov-log.jsonl');
  if (!fs.existsSync(logPath)) return [];
  const raw = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
  const items = [];
  for (const line of raw) {
    try {
      items.push(JSON.parse(line));
    } catch (err) {
      console.warn(`[rdf_store] skipping malformed provenance entry: ${err.message}`);
    }
  }
  return limit > 0 ? items.slice(-limit) : items;
}
