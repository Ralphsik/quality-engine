#!/usr/bin/env node
// Copyright 2026 Quality Engine Contributors. Licensed under Apache-2.0.
// Zero-dependency stdio MCP server exposing Graphify + OntoSource + Ontosphere tools.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeBlastRadius,
  explainEntity,
  findShortestPath,
  queryGraph,
} from './graph_builder.mjs';
import { buildAndReasonOntology, modifyOntologyAxiom, runEbrAlignment } from './ontology_engine.mjs';
import { ensureKnowledgeBase } from './qe_knowledge.mjs';
import { RdfDataset, readProvenance } from './rdf_store.mjs';
import { verifyAndPersistOntology } from './shacl_repair_engine.mjs';

const SERVER_INFO = { name: 'quality-engine-knowledge-graph', version: '2.1.0' };
const PROTOCOL_VERSION = '2024-11-05';
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

const rootProp = { type: 'string', description: 'Optional repository root path (must stay within server root).' };

export const MCP_TOOLS = [
  {
    name: 'ensure_knowledge_base',
    description: 'Create or incrementally update the structural graph, OWL/SHACL ontology, brief, and canonical hash.',
    inputSchema: {
      type: 'object',
      properties: { root: rootProp, force: { type: 'boolean' }, strictOntology: { type: 'boolean' } },
    },
  },
  {
    name: 'get_first_line_brief',
    description: 'Return the compact FIRST_LINE_BRIEF.md (< 1,200 tokens) summarizing status, blockers, repairs, and hubs.',
    inputSchema: { type: 'object', properties: { root: rootProp, force: { type: 'boolean' } } },
  },
  {
    name: 'query_subgraph',
    description: 'Query nodes, edges, and prioritized file:line locations matching text in the knowledge graph.',
    inputSchema: {
      type: 'object',
      properties: { root: rootProp, query: { type: 'string' }, maxNodes: { type: 'number' } },
      required: ['query'],
    },
  },
  {
    name: 'trace_path',
    description: 'Find the shortest dependency or data-flow path between two entities in the knowledge graph.',
    inputSchema: {
      type: 'object',
      properties: { root: rootProp, from: { type: 'string' }, to: { type: 'string' } },
      required: ['from', 'to'],
    },
  },
  {
    name: 'explain_entity',
    description: 'Inspect an entity with incoming/outgoing edges, community, touched collections, and covering tests.',
    inputSchema: {
      type: 'object',
      properties: { root: rootProp, target: { type: 'string' } },
      required: ['target'],
    },
  },
  {
    name: 'compute_blast_radius',
    description: 'Compute impacted files, collections, communities, and endpoints from changed target files.',
    inputSchema: {
      type: 'object',
      properties: {
        root: rootProp,
        files: { type: 'array', items: { type: 'string' } },
        maxDepth: { type: 'number' },
      },
      required: ['files'],
    },
  },
  {
    name: 'inspect_tbox_abox',
    description: 'Inspect T-Box/A-Box statistics, reasoning stats, semantic drift, and serialized ontology paths.',
    inputSchema: { type: 'object', properties: { root: rootProp } },
  },
  {
    name: 'generate_ontology',
    description: 'Regenerate and persist the RDF/OWL ontology, SHACL report, canonical N-Quads, and ONTO_REPORT.md.',
    inputSchema: {
      type: 'object',
      properties: { root: rootProp, force: { type: 'boolean' }, strictOntology: { type: 'boolean' } },
    },
  },
  {
    name: 'modify_ontology_axiom',
    description: 'Add or remove a custom ontology axiom persisted in ontology/custom-axioms.json.',
    inputSchema: {
      type: 'object',
      properties: {
        root: rootProp,
        op: { type: 'string', enum: ['add', 'remove'] },
        subject: { type: 'string' },
        predicate: { type: 'string' },
        object: { type: 'string' },
      },
      required: ['op', 'subject', 'predicate', 'object'],
    },
  },
  {
    name: 'run_owl_reasoning',
    description: 'Run OWL 2 RL forward-chaining reasoning and consistency checking over the codebase ontology.',
    inputSchema: { type: 'object', properties: { root: rootProp, force: { type: 'boolean' } } },
  },
  {
    name: 'run_ebr_alignment',
    description: 'Run local deterministic concept-to-code/collection alignment and report semantic drift.',
    inputSchema: { type: 'object', properties: { root: rootProp, threshold: { type: 'number' } } },
  },
  {
    name: 'validate_shacl',
    description: 'Validate post-reasoning W3C SHACL shapes and report active/silent shapes, violations, and warnings.',
    inputSchema: { type: 'object', properties: { root: rootProp, strictOntology: { type: 'boolean' } } },
  },
  {
    name: 'suggest_verified_repairs',
    description: 'Return ranked reasoner-verified repairs prioritizing guard-preserving fixes (guardCost=0).',
    inputSchema: { type: 'object', properties: { root: rootProp } },
  },
  {
    name: 'canonicalize_graph',
    description: 'Return the deterministic canonical N-Quads SHA-256 hash, quad count, and output file paths.',
    inputSchema: { type: 'object', properties: { root: rootProp } },
  },
  {
    name: 'get_provenance_log',
    description: 'Read recent W3C PROV-O activity records from ontology/prov-log.jsonl.',
    inputSchema: { type: 'object', properties: { root: rootProp, limit: { type: 'number' } } },
  },
];

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function resolveRoot(args, defaultRoot) {
  const base = path.resolve(defaultRoot);
  const resolved = args?.root ? path.resolve(base, String(args.root)) : base;
  const rel = path.relative(base, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path traversal rejected: root "${args.root}" escapes allowed root "${base}"`);
  }
  if (fs.existsSync(base) && fs.existsSync(resolved)) {
    const realRel = path.relative(fs.realpathSync(base), fs.realpathSync(resolved));
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      throw new Error(`Symlink escape rejected: root "${args.root}" resolves outside "${base}"`);
    }
  }
  return resolved;
}

function readProfile(targetRoot) {
  const p = path.join(targetRoot, '.quality-engine.json');
  if (!fs.existsSync(p)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return isPlainObject(parsed) ? parsed : {};
  } catch (err) {
    process.stderr.write(`[mcp_server] Failed to parse .quality-engine.json: ${err.message}\n`);
    return {};
  }
}

function rerunOntology(targetRoot, args) {
  const kb = ensureKnowledgeBase(targetRoot, { force: Boolean(args.force) });
  const profile = readProfile(targetRoot);
  const ontoRes = buildAndReasonOntology(kb.graph, { root: targetRoot, ontoDir: kb.paths.ontoDir, profile });
  const strict = args.strictOntology ?? (profile.strictOntology === true);
  return verifyAndPersistOntology(ontoRes, {
    ontoDir: kb.paths.ontoDir,
    hasRulesFile: Boolean(kb.graph.hasRulesFile),
    strictOntology: strict,
  });
}

const TOOL_HANDLERS = {
  ensure_knowledge_base: (r, a) => {
    const kb = ensureKnowledgeBase(r, { force: Boolean(a.force), strictOntology: a.strictOntology });
    return { ok: kb.ok, cacheStatus: kb.cacheStatus, changedFiles: kb.changedFiles, knowledgeDir: kb.knowledgeDir,
      canonicalHash: kb.canonicalHash, graphSummary: kb.graphSummary, ontologyReport: kb.ontologyReport, firstLineBrief: kb.firstLineBrief, paths: kb.paths };
  },
  get_first_line_brief: (r, a) => ensureKnowledgeBase(r, { force: Boolean(a.force) }).firstLineBrief,
  query_subgraph: (r, a) => queryGraph(ensureKnowledgeBase(r).graph, String(a.query || ''), { maxNodes: a.maxNodes || 15 }),
  trace_path: (r, a) => findShortestPath(ensureKnowledgeBase(r).graph, String(a.from || ''), String(a.to || '')),
  explain_entity: (r, a) => explainEntity(ensureKnowledgeBase(r).graph, String(a.target || '')),
  compute_blast_radius: (r, a) => computeBlastRadius(ensureKnowledgeBase(r).graph, Array.isArray(a.files) ? a.files : [], { maxDepth: a.maxDepth || 2 }),
  inspect_tbox_abox: (r) => {
    const kb = ensureKnowledgeBase(r);
    const rep = kb.ontologyReport || {};
    return { canonicalHash: kb.canonicalHash, tboxStats: rep.tboxStats, aboxStats: rep.aboxStats,
      reasoningStats: rep.reasoningStats, semanticDrift: rep.semanticDrift, ontologyTtl: kb.paths.ontologyTtl, ontologyJsonLd: kb.paths.ontologyJsonLd };
  },
  generate_ontology: (r, a) => rerunOntology(r, a),
  modify_ontology_axiom: (r, a) => modifyOntologyAxiom(ensureKnowledgeBase(r).paths.ontoDir, {
    op: a.op, subject: a.subject, predicate: a.predicate, object: a.object,
  }),
  run_owl_reasoning: (r, a) => {
    const rep = rerunOntology(r, a);
    return { ok: rep.ok, canonicalHash: rep.canonicalHash, owlConsistency: rep.owlConsistency, reasoningStats: rep.reasoningStats };
  },
  run_ebr_alignment: (r, a) => {
    const kb = ensureKnowledgeBase(r);
    if (a.threshold === undefined) {
      return { canonicalHash: kb.canonicalHash, semanticDrift: kb.ontologyReport?.semanticDrift || {} };
    }
    const threshold = Number(a.threshold);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      throw new Error('Invalid threshold: expected a number between 0 and 1');
    }
    const semanticDrift = runEbrAlignment(kb.graph, new RdfDataset(), { threshold });
    return { canonicalHash: kb.canonicalHash, semanticDrift };
  },
  validate_shacl: (r, a) => {
    const kb = ensureKnowledgeBase(r, { strictOntology: a.strictOntology });
    return { ok: kb.ok, canonicalHash: kb.canonicalHash, owlConsistency: kb.ontologyReport?.owlConsistency, shacl: kb.ontologyReport?.shacl };
  },
  suggest_verified_repairs: (r) => {
    const kb = ensureKnowledgeBase(r);
    return { canonicalHash: kb.canonicalHash, repairs: kb.ontologyReport?.repairs || [] };
  },
  canonicalize_graph: (r) => {
    const kb = ensureKnowledgeBase(r);
    return { canonicalHash: kb.canonicalHash, quadCount: kb.ontologyReport?.quadCount, canonicalNq: kb.paths.canonicalNq, canonicalSha: kb.paths.canonicalSha };
  },
  get_provenance_log: (r, a) => {
    const kb = ensureKnowledgeBase(r);
    return { ontoDir: kb.paths.ontoDir, entries: readProvenance(kb.paths.ontoDir, Number(a.limit) || 50) };
  },
};

function invokeTool(name, args, defaultRoot) {
  const fn = TOOL_HANDLERS[name];
  return fn ? fn(resolveRoot(args, defaultRoot), args) : undefined;
}

function handleToolsCall(id, params, defaultRoot) {
  if (!isPlainObject(params)) {
    return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: expected object' } };
  }
  const toolName = params.name;
  const known = MCP_TOOLS.some((t) => t.name === toolName);
  if (!known) {
    return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } };
  }
  if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
    return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: arguments must be a plain object' } };
  }
  try {
    const payload = invokeTool(toolName, params.arguments || {}, defaultRoot);
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: false } };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: String(err?.message || err) }], isError: true },
    };
  }
}

export function handleMcpRequest(request, { root = process.cwd() } = {}) {
  if (!isPlainObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return { jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = request;
  const isNotification = !Object.hasOwn(request, 'id') || id === undefined;
  if (isNotification) return null;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  if (method === 'tools/call') return handleToolsCall(id, params, root);
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

function writeFrame(msg, framed) {
  const json = JSON.stringify(msg);
  if (framed) {
    const body = Buffer.from(json, 'utf8');
    process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
    process.stdout.write(body);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function tryExtractFrame(buf) {
  const ascii = buf.toString('utf8', 0, Math.min(buf.length, 64));
  if (/^content-length:/i.test(ascii.trimStart())) {
    let sepIdx = buf.indexOf('\r\n\r\n');
    let sepLen = 4;
    if (sepIdx === -1) { sepIdx = buf.indexOf('\n\n'); sepLen = 2; }
    if (sepIdx === -1) return null;
    const header = buf.toString('utf8', 0, sepIdx);
    const match = /content-length:\s*(\d+)/i.exec(header);
    if (!match) return { error: 'Missing Content-Length header', rest: buf.subarray(sepIdx + sepLen), framed: true };
    const len = Number(match[1]);
    if (!Number.isSafeInteger(len) || len > MAX_BUFFER_BYTES) {
      return { error: `Content-Length exceeds maximum allowed size (${MAX_BUFFER_BYTES} bytes)`, rest: Buffer.alloc(0), framed: true };
    }
    const bodyStart = sepIdx + sepLen;
    if (buf.length < bodyStart + len) return null;
    return { body: buf.toString('utf8', bodyStart, bodyStart + len), rest: buf.subarray(bodyStart + len), framed: true };
  }
  const nlIdx = buf.indexOf('\n');
  if (nlIdx === -1) return null;
  if (nlIdx > MAX_BUFFER_BYTES) {
    return { error: `Message exceeds maximum allowed size (${MAX_BUFFER_BYTES} bytes)`, rest: buf.subarray(nlIdx + 1), framed: false };
  }
  return { body: buf.toString('utf8', 0, nlIdx).trim(), rest: buf.subarray(nlIdx + 1), framed: false };
}

function startStdioServer(defaultRoot) {
  let buffer = Buffer.alloc(0);
  const processBuffer = () => {
    while (buffer.length > 0) {
      const frame = tryExtractFrame(buffer);
      if (!frame) break;
      buffer = frame.rest;
      if (frame.error) {
        writeFrame({ jsonrpc: '2.0', id: null, error: { code: -32700, message: frame.error } }, frame.framed);
        continue;
      }
      if (!frame.body) continue;
      let req;
      try {
        req = JSON.parse(frame.body);
      } catch (err) {
        writeFrame({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err.message}` } }, frame.framed);
        continue;
      }
      const res = handleMcpRequest(req, { root: defaultRoot });
      if (res !== null) writeFrame(res, frame.framed);
    }
  };
  process.stdin.on('data', (chunk) => {
    if (buffer.length + chunk.length > MAX_BUFFER_BYTES) {
      buffer = Buffer.alloc(0);
      writeFrame({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Stdin buffer exceeds maximum size (${MAX_BUFFER_BYTES} bytes)` } }, false);
      return;
    }
    buffer = Buffer.concat([buffer, chunk]);
    processBuffer();
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
  catch (err) { void err; return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); }
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const rootIdx = args.indexOf('--root');
  const defaultRoot = rootIdx !== -1 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : process.cwd();
  startStdioServer(defaultRoot);
}
