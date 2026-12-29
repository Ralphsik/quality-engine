# Quality Engine

**Unified AI agent plugin & skills suite (v2.1.0)** combining a clean-room **Graphify + OntoSource + Ontosphere Knowledge Graph & Formal OWL/SHACL first-line gate**, **Google Elephant-Goldfish Model (EGM)**, **Superpowers**, AST-based codebase diagnostics, **Go/No-Go pre-production auditing**, **post-fix verification**, **opt-in audit automation**, and **stack-aware skill recommendations**.

Zero external npm dependencies (Apache-2.0, Node.js >= 18 ESM). Compatible with **Antigravity**, **Claude Code**, **Gemini CLI**, **Codex**, and `npx skills add Ralphsik/quality-engine` (install the full 6-skill suite together; individual skill scripts share cross-skill utilities).

---

## Included Skills (6 Skills, Zero Overlap)

| Skill | Purpose | Key Capabilities |
| :--- | :--- | :--- |
| **`knowledge-graph`** | First-line structural graph & formal OWL/SHACL gate | Auto-creates/refreshes `graphify-out/` without editing app code (`qe_knowledge.mjs`), JS/TS/Vue/Svelte + polyglot (`.py/.sh/.java/.c/.cpp/.go/.rs`) extraction, static XSS/SQLi/upload/LLM security signals (`security_signals.mjs`), Label Propagation communities, RDF/OWL 2 RL inference, post-reasoning SHACL Core (11 shapes + `INCONCLUSIVE` guard) + reasoner-verified repairs, RDFC-1.0 canonical SHA-256, PROV-O log, and 15-tool stdio MCP server (`mcp_server.mjs`) |
| **`skill-advisor`** | Recommend skills for any app you build | Scans manifests (`detect_stack.mjs`) + lazy knowledge-graph summary, deduplicates local skills, queries Google Skills, Marketplace & `skills.sh` ($\ge 1\,000$ installs), waits for approval |
| **`coding-discipline`** | Daily engineering standard & discipline | Step 0 graph/blast-radius pre-check + adaptive 3-speed protocol (**EGM** + **Superpowers**) + **5 Engineering Pillars** (validation, clean architecture/atomicity, performance, WCAG AA a11y, hygiene/TDD ≥ 80%) + 26 stack reference guides (`common`, `react`, `react-native`, `typescript`) |
| **`app-audit`** | Audit existing apps & Go/No-Go pre-prod | Phase 0 formal graph/OWL/SHACL gate + per-lens compact `lens-context` subgraphs, 8 progressive lenses (including 14-point attacker-first security & financial checks), 3-pass Goldfish counter-review (`audit_orchestrator.py`), formal GO gate (0 P0, 0 SHACL `sh:Violation`, 0 OWL clash) |
| **`fix-evaluator`** | Verify whether fixes actually hold | Blast-radius subgraph + SHACL/OWL regression check (`owlClashes` + `allShaclViolations`) + zero-memory Goldfish Claim-vs-Code & Regression/Drift review (`evaluate_fixes_workflow.py`) + opt-in test/build verification |
| **`audit-automation`** | Opt-in continuous quality gates | Fast `< 30 s` deterministic CLI gate (`quick_gate.mjs` covering tracked + untracked files, OWL/SHACL, secrets + client-exposed env vars, links, hygiene, no-shell `customTests`) + opt-in generator for GitHub Actions, Git `pre-push`, Git `post-commit`, or Antigravity Cron |

---

## v2.1.0 Architecture: 4-Stage Clean-Room Pipeline

```text
Stage 1: Structural AST & Polyglot Graph (Graphify-inspired, graph_builder.mjs + lang_extractors.mjs + security_signals.mjs)
   └─ Extracts JS/TS/Vue/Svelte + Python/Shell/Java/Go/Rust/C/C++ modules, symbols, endpoints, collections, rules, docs & security sinks
   └─ Label Propagation communities, hubs, cycles, dead code & accessible offline graph.html

Stage 2: RDF 1.1 / OWL 2 RL Ontology & EBR Alignment (OntoSource-inspired, rdf_store.mjs + ontology_engine.mjs)
   └─ Maps graph into urn:qe:abox + core-tbox.json (urn:qe:tbox)
   └─ Local char-3-gram + token TF-IDF alignment + fixed-point OWL 2 RL inference into urn:qe:inferred with file:line justifications

Stage 3: Post-Reasoning SHACL Core & Verified Repairs (Ontosphere-inspired, shacl_repair_engine.mjs)
   └─ Checks owl:disjointWith clashes and T-Box unsatisfiable classes
   └─ Runs 11 SHACL shapes AFTER reasoning ("Silence is not conformance" -> INCONCLUSIVE when 0 shapes match)
   └─ Ranks guard-preserving repairs (guardCost: 0) verified on cloned reasoned graphs

Stage 4: Canonical Integrity, Provenance & First-Line Brief (qe_knowledge.mjs)
   └─ Atomic writes + schemaVersion/metaDigest cache validation + Canonical N-Quads SHA-256 + W3C PROV-O log
   └─ Concise FIRST_LINE_BRIEF.md (< 1,200 tokens) read BEFORE broad repo scanning
```

---

## CLI Quick Commands

```bash
npm run knowledge   # Build or incrementally refresh graphify-out/ & print FIRST_LINE_BRIEF.md
npm test            # Run AST + knowledge-graph unit/integration test suites
npm run gate        # Run fast deterministic quick_gate.mjs (includes OWL/SHACL, secret & link checks)
```

---

## Installation

### Option 1 — Multi-runtime local installer (recommended)

```bash
git clone https://github.com/Ralphsik/quality-engine.git
cd quality-engine
./install.sh --all   # or --antigravity / --claude / --agents
```

`install.sh` is **non-destructive and 100% opt-in**: it never installs cron jobs, git hooks, or CI workflows automatically.

### Option 2 — Skills CLI (full suite)

```bash
npx skills add Ralphsik/quality-engine -g
```

> Note: Install the complete 6-skill suite together (standalone single-skill installs without sibling skills are not supported because scripts share AST and knowledge-graph helpers).

### Recommended Companion Plugins

- **Elephant-Goldfish Model (`egm`)**: `google/elephant-goldfish-model` (provides `/egm`, `egm-brainstorm`, `egm-draft`, `egm-review`, `egm-resolve`, `egm-lite`, `egm-drift-report`).
- **Superpowers**: `obra/superpowers` (provides `brainstorming`, `test-driven-development`, `subagent-driven-development`, `systematic-debugging`, `verification-before-completion`).

---

## Optional Stdio MCP Server Configuration

Expose all 15 knowledge-graph, OWL 2 RL, SHACL, repair, canonicalization, and provenance tools over stdio JSON-RPC 2.0 (supports newline-delimited and `Content-Length:` framed messages):

```json
{
  "mcpServers": {
    "quality-engine-knowledge": {
      "command": "node",
      "args": [
        "/path/to/quality-engine/skills/knowledge-graph/scripts/mcp_server.mjs"
      ]
    }
  }
}
```

---

## Optional Project Profile (`.quality-engine.json`)

Any repository can optionally define `.quality-engine.json` at its root so `knowledge-graph`, `app-audit`, `fix-evaluator`, and `quick_gate.mjs` automatically include project-specific settings:

```json
{
  "projectId": "my-app-prod",
  "siteUrl": "https://example.com",
  "knowledgeDir": "graphify-out",
  "financialCollections": ["escrow", "invoices"],
  "sensitiveCollections": ["auditLogs", "payoutAccounts"],
  "strictOntology": false,
  "strictHygiene": false,
  "treatScriptsAsLibrary": false,
  "secretScanAllowlist": ["firebase-applet-config.json"],
  "maxFileLines": 800,
  "liveProbe": "node scripts/live_check.cjs",
  "customTests": [
    "npm test"
  ],
  "rules": [
    ".agents/rules/security.md"
  ]
}
```

| Field | Default | Description |
| :--- | :--- | :--- |
| `knowledgeDir` | `"graphify-out"` | Relative directory storing cached graph, brief, ontology, SHACL reports, and provenance |
| `financialCollections` | `[]` | Extra collection names treated as `qe:FinancialCollection` (and therefore `qe:SensitiveCollection`) |
| `sensitiveCollections` | `[]` | Extra collection names treated as `qe:SensitiveCollection` for guard & disjointness checks |
| `strictOntology` | `false` | When `true`, SHACL `sh:Warning` findings also fail `ensureKnowledgeBase().ok` and `quick_gate.mjs` |
| `strictHygiene` | `false` | When `true`, oversized files and empty `catch` blocks fail `quick_gate.mjs` |
| `maxFileLines` | `800` | Line-count threshold used by `quick_gate.mjs` code hygiene scan |

---

## License

Apache License 2.0 — see [LICENSE](LICENSE).
