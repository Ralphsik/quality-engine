---
name: knowledge-graph
description: Use at the start of any audit, fix evaluation, architectural change, or codebase query to ensure the Graphify structural graph and OntoSource/Ontosphere formal OWL+SHACL ontology exist and query them first to minimize token usage.
---

# Knowledge Graph & Formal Ontology (`knowledge-graph`)

Clean-room, zero-dependency (Apache-2.0, Node.js >= 18 ESM) pipeline combining:
1. **Graphify** (`scripts/graph_builder.mjs`): structural AST/doc/rules graph, Label Propagation communities, hub/cycle detection, and offline `graph.html`.
2. **OntoSource / RDF** (`scripts/rdf_store.mjs`): named-graph RDF dataset (`urn:qe:tbox`, `urn:qe:abox`, `urn:qe:inferred`, `urn:qe:shapes`, `urn:qe:prov`), Turtle & JSON-LD serialization, canonical N-Quads SHA-256 hashing, and W3C PROV-O logging.
3. **Ontosphere OWL 2 RL** (`scripts/ontology_engine.mjs`): forward-chaining inference over `references/core-tbox.json`, semantic drift alignment, and custom axiom overrides.
4. **SHACL & Verified Repairs** (`scripts/shacl_repair_engine.mjs`): post-reasoning validation over `references/pillar-shapes.json` with **"Silence is not conformance"** tracking and reasoner-verified repair ranking.

## Step 1: Ensure Knowledge Base (Fast Cache)

Run before broad file reads, audits, or Speed 2/3 changes. Existing `.gitignore` files are never created or modified.

```bash
node "<skill-dir>/scripts/qe_knowledge.mjs" ensure --root . --brief
```

- **Cache hit (< 50 ms):** Matches `.quality-engine.json` (`knowledgeDir`, default `graphify-out`) fingerprint (`manifest.json` `treeDigest`) and returns `FIRST_LINE_BRIEF.md` (< 1,200 tokens).
- **Incremental update:** Re-parses only modified/added files when source files change; pass `--force` to rebuild from scratch or `--strict` to fail on `sh:Warning` as well.
- **Outputs:** `graphify-out/{manifest.json, graph.json, GRAPH_REPORT.md, graph.html, FIRST_LINE_BRIEF.md}` and `graphify-out/ontology/{ontology.ttl, ontology.jsonld, shapes.ttl, canonical.nq, canonical.sha256, reasoning-report.json, ONTO_REPORT.md, prov-log.jsonl}`.

Optional `.quality-engine.json` keys: `knowledgeDir`, `strictOntology`, `financialCollections`, `sensitiveCollections`.

## Step 2: Token-Saving Queries

Use targeted queries instead of dumping the whole repo into context (all support `--root <dir>`, `--json`, `--brief`, `--force`):

| Command | Purpose |
| :--- | :--- |
| `qe_knowledge.mjs lens-context --lens <name> --brief` | Compact subgraph, OWL clashes, SHACL findings, and priority `file:line` for one of the 8 audit lenses |
| `qe_knowledge.mjs query "<text>" --json` | Relevant nodes, edges, and `filesToInspect` |
| `qe_knowledge.mjs path <from> <to> --json` | Shortest dependency or collection write path |
| `qe_knowledge.mjs explain <target> --json` | Incoming/outgoing edges, community, touched collections, covering tests |
| `qe_knowledge.mjs blast-radius [<files...>] [--base <sha>] [--head <sha>] --json` | Impacted files, collections, communities, endpoints, and intersecting SHACL findings |

## Step 3: Formal OWL Reasoning, SHACL & Verified Repairs

| Command | Purpose |
| :--- | :--- |
| `qe_knowledge.mjs reason --json` | OWL 2 RL consistency, unsatisfiable classes, clashes, and semantic drift |
| `qe_knowledge.mjs validate-shacl --json` | Post-reasoning SHACL violations, warnings, and per-shape `focusNodeCount` / `silent` status (exits `1` on NO-GO) |
| `qe_knowledge.mjs repairs --json` | Reasoner-verified repairs ranked with safe fixes (`guardCost: 0`, `destroysGuard: false`, `verifiedConsistent: true`) first |
| `qe_knowledge.mjs canonicalize --json` | Deterministic canonical N-Quads SHA-256 hash and artifact paths |

Shapes are evaluated **after** OWL reasoning. A shape with `focusNodeCount === 0` is flagged `silent: true` because silence is not conformance.

## Optional Stdio MCP Server

`scripts/mcp_server.mjs` exposes 15 tools over JSON-RPC 2.0 (supports both newline-delimited and `Content-Length:` stdio framing):

```json
{
  "mcpServers": {
    "quality-engine-knowledge": {
      "command": "node",
      "args": ["<skill-dir>/scripts/mcp_server.mjs", "--root", "."]
    }
  }
}
```

Tools: `ensure_knowledge_base`, `get_first_line_brief`, `query_subgraph`, `trace_path`, `explain_entity`, `compute_blast_radius`, `inspect_tbox_abox`, `generate_ontology`, `modify_ontology_axiom`, `run_owl_reasoning`, `run_ebr_alignment`, `validate_shacl`, `suggest_verified_repairs`, `canonicalize_graph`, `get_provenance_log`.
