---
name: app-audit
description: Use when auditing an existing application's architecture, dead code, security, financial integrity, cloud costs, SEO, UX/a11y, mobile release readiness, or running a Go/No-Go pre-production gate.
---

# Unified 360° & Pre-Production Audit (`app-audit`)

Consolidates structural AST codebase analysis, domain lenses, optional project-specific probes (`.quality-engine.json`), and a **3-pass zero-memory Goldfish counter-review (EGM)** into one read-only audit workflow.

## Strict Rules

- **Absolute Read-Only**: Never modify application source code, never write to production databases, and never create fake/test accounts.
- **Zero PII & Zero Secrets**: Never print emails, phone numbers, tokens, or secret values.
- **Direct Evidence Only**: Every finding must cite an exact verified `path:line` or observed command output.

## Supported Modes

| Mode | Scope | Lenses Loaded |
| :--- | :--- | :--- |
| **`preprod`** (default) | Full Go/No-Go release gate (code + live probes + security/money/infra/legal/mobile) | All 8 lenses + `.quality-engine.json` `liveProbe` & `customTests` |
| **`architecture`** | Existing app structural & quality audit (dead code, cycles, duplicates, shared consistency, UX/a11y, repo hygiene) | `architecture-shared-hygiene`, `routes-navigation`, `ux-a11y-offline`, `cloud-cost-perf` + full AST suite |
| **`targeted`** | Deep-dive into 1–2 specific areas requested by the user | Only the requested `references/lenses/<name>.md` |

## Execution (Preferred: `run_workflow`)

Run `scripts/audit_orchestrator.py` with `run_workflow`:
- `ScriptPath`: `<skill-dir>/scripts/audit_orchestrator.py`
- `Description`: `"Unified app-audit (AST + parallel domain lenses + Goldfish 3-pass counter-review)"`
- `Args` (optional):
  - `mode`: `"preprod"` | `"architecture"` | `"targeted"`
  - `lenses`: list of lens filenames without `.md` (for `targeted`)
  - `skip_goldfish`: `false` (set `true` for a lighter fast pass)
  - `output_path`: optional Markdown output path

## Manual Fallback (when `run_workflow` is unavailable)

1. Run the AST scripts in `scripts/ast/`:
   - `node "<skill-dir>/scripts/ast/inventory.mjs" --root .`
   - `node "<skill-dir>/scripts/ast/import-graph.mjs" --root .`
   - `node "<skill-dir>/scripts/ast/duplicates.mjs" --root .`
   - `node "<skill-dir>/scripts/ast/data-writes.mjs" --root .`
2. If `.quality-engine.json` exists at repo root, run its `liveProbe` and `customTests`.
3. Read only the relevant lenses in `references/lenses/` and audit in parallel (`research` subagents).
4. Dispatch 3 fresh zero-memory Goldfish reviewers (`research` subagents with zero chat history):
   - Fact Verifier (confirm P0/P1 on disk, reject false positives);
   - Cross-Domain Edge-Case Critic (find boundary bugs & regressions);
   - Cold-Read Readiness & Human Trade-Off Separator.
5. Consolidate using `references/report-template.md`. Verdict is **GO** only when **0 confirmed P0 blockers** remain.
