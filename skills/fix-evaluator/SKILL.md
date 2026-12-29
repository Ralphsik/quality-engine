---
name: fix-evaluator
description: Use when fixes have been applied after an audit, PR review, or bug report and you need independent zero-memory verification that every blocker is resolved without regressions or spec drift.
---

# Independent Fix Evaluator (`fix-evaluator`)

Combines **Knowledge Graph blast-radius + formal OWL/SHACL validation (`knowledge-graph`)**, **EGM Goldfish zero-memory verification** (`egm-drift-report` principles), and **Superpowers rigorous review & verification** (`receiving-code-review` + `verification-before-completion`) so fixes are judged on disk evidence and formal invariants, not author claims.

## Execution (Preferred: `run_workflow`)

Run `scripts/evaluate_fixes_workflow.py` via `run_workflow`:
- `ScriptPath`: `<skill-dir>/scripts/evaluate_fixes_workflow.py`
- `Description`: `"Evaluate applied fixes against audit report/diff with blast-radius SHACL/OWL gate and zero-memory Goldfish verification"`
- `Args` (optional):
  - `report_path`: path to previous audit report or plan Markdown
  - `base_sha`: starting git SHA (e.g. `HEAD~5`)
  - `head_sha`: ending git SHA (default `HEAD`)
  - `run_custom_tests`: `false` (set `true` to execute `.quality-engine.json` `customTests` without shell)
  - `output_path`: optional Markdown report destination

## Manual Fallback

1. Extract items, touched files, and the impacted blast-radius subgraph with SHACL/OWL findings (automatically ensures `graphify-out/`):
   ```bash
   node "<skill-dir>/scripts/extract_audit_items.mjs" --root . --report "<audit.md>" --json
   node "<skill-dir>/../knowledge-graph/scripts/qe_knowledge.mjs" blast-radius --root . --base "<base>" --head "<head>" --json
   ```
2. Dispatch 2 fresh `research` subagents with zero session history:
   - **Claim-vs-Code Verifier**: confirms each P0/P1 root cause is genuinely fixed (flags guard deletions, empty `catch` blocks, mock-only passes, skipped assertions, missing schema validation, or secret leaks).
   - **Regression & Spec-Drift Hunter**: checks the blast-radius subgraph and touched boundaries (`firestore.rules`, atomic transactions, schemas, OWL/SHACL findings, Web/Mobile parity, WCAG AA a11y, async waterfalls, and file/function hygiene) for side effects against Quality Engine's 5 Engineering Pillars.
3. Run the real test suite and build commands after the final edit.
4. Classify each item strictly: `RESOLVED ✅`, `PARTIAL / WORKAROUND ⚠️`, `REGRESSION ❌`, or `OPEN ❌`. Verdict is **GO** only when **0 OPEN/REGRESSION P0 blockers**, **0 new SHACL `sh:Violation`**, and **0 OWL clashes** remain.
