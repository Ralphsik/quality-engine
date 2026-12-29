---
name: app-audit
description: Use when auditing an existing application's architecture, dead code, security, financial integrity, cloud costs, SEO, UX/a11y, mobile release readiness, or running a Go/No-Go pre-production gate.
---

# Unified 360° & Pre-Production Audit (`app-audit`)

Consolidates a **Phase 0 Knowledge Graph & Formal OWL/SHACL gate (`knowledge-graph`)**, structural AST diagnostics, domain lenses fed with compact per-lens subgraphs, optional project-specific probes (`.quality-engine.json`), and a **3-pass zero-memory Goldfish counter-review (EGM)** into one audit workflow that never modifies application source code.

## Strict Rules

- **Absolute Read-Only on App Source**: Never modify application source code, never alter `.gitignore`, never write to production databases, and never create fake/test accounts. Step 0 writes/reuses only the isolated `graphify-out/` cache (or custom `knowledgeDir`).
- **Zero PII & Zero Secrets**: Never print emails, phone numbers, tokens, or secret values.
- **Direct Evidence Only**: Every finding must cite an exact verified `path:line` or observed command output.

## Step 0 — Knowledge Graph & Formal OWL/SHACL Gate (Automatic in `audit_orchestrator.py`)

Before auditing domain lenses, run:

```bash
node "<skill-dir>/../knowledge-graph/scripts/qe_knowledge.mjs" ensure --root . --brief
```

This auto-creates or incrementally refreshes `graphify-out/` (structural graph, communities, RDF/OWL 2 RL inference, post-reasoning SHACL validation, reasoner-verified repairs, and canonical SHA-256 hash) without touching application source code. Each Phase 2 lens receives `FIRST_LINE_BRIEF.md` plus its compact `lens-context` subgraph/SHACL output instead of full raw AST dumps to minimize token usage.

## Supported Modes

| Mode | Scope | Lenses Loaded |
| :--- | :--- | :--- |
| **`preprod`** (default) | Full Go/No-Go release gate (Phase 0 graph/OWL/SHACL + optional `liveProbe` + 14-point security/money/infra/legal/mobile) | All 8 lenses + `.quality-engine.json` `liveProbe` (when `run_live_probe: true`) |
| **`architecture`** | Existing app structural & quality audit (dead code, cycles, duplicates, shared consistency, UX/a11y, repo hygiene) | `architecture-shared-hygiene`, `routes-navigation`, `ux-a11y-offline`, `cloud-cost-perf` + duplicates/dataWrites probes |
| **`targeted`** | Deep-dive into 1–2 specific areas requested by the user | Only the requested `references/lenses/<name>.md` |

## Execution (Preferred: `run_workflow`)

Run `scripts/audit_orchestrator.py` with `run_workflow`:
- `ScriptPath`: `<skill-dir>/scripts/audit_orchestrator.py`
- `Description`: `"Unified app-audit (Phase 0 OWL/SHACL gate + lens-scoped parallel audits + Goldfish 3-pass counter-review)"`
- `Args` (optional):
  - `mode`: `"preprod"` | `"architecture"` | `"targeted"`
  - `lenses`: list of lens filenames without `.md` (for `targeted`)
  - `skip_goldfish`: `false` (set `true` for a lighter fast pass)
  - `run_live_probe`: `false` (set `true` to execute `.quality-engine.json` `liveProbe` without shell)
  - `output_path`: optional Markdown output path

## Manual Fallback (when `run_workflow` is unavailable)

0. Ensure the knowledge graph and formal ontology exist (reuses `graphify-out/` cache automatically):
   - `node "<skill-dir>/../knowledge-graph/scripts/qe_knowledge.mjs" ensure --root . --brief`
   - Read `graphify-out/FIRST_LINE_BRIEF.md`.
1. Pull compact per-lens context (instead of dumping raw AST stdout):
   - `node "<skill-dir>/../knowledge-graph/scripts/qe_knowledge.mjs" lens-context --root . --lens <name> --json`
   - Run supplemental AST scripts only when needed (`duplicates.mjs`, `data-writes.mjs`).
2. If `.quality-engine.json` exists at repo root, run its `liveProbe` and `customTests`.
3. Read only the relevant lenses in `references/lenses/` and audit in parallel (`research` subagents).
4. Dispatch 3 fresh zero-memory Goldfish reviewers (`research` subagents with zero chat history):
   - Fact Verifier (confirm P0/P1 on disk, reject false positives);
   - Cross-Domain Edge-Case Critic (find boundary bugs & regressions);
   - Cold-Read Readiness & Human Trade-Off Separator.
5. Consolidate using `references/report-template.md`. Verdict is **GO** only when **0 confirmed P0 blockers**, **0 critical SHACL `sh:Violation`**, and **0 OWL inconsistency** remain.
