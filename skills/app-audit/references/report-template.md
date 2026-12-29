# Audit Report Template

- Never include raw secrets, credentials, or personal PII (emails, phone numbers, tokens).
- Every factual finding (`P0`–`P3`) must cite an exact verified `file:line` or observed command output.
- Separate **Confirmed Factual Blockers** from **Human Product Trade-offs**.

```markdown
# Audit Report: <Application> (<Mode>)

> **Status**: Executed on YYYY-MM-DD at `<sha>` (`<branch>`), mode `<mode>`  
> **Verdict**: **GO** / **NO-GO** — <one-sentence summary (GO requires 0 P0 blockers, 0 critical SHACL `sh:Violation`, 0 OWL inconsistency)>  
> **Results**: **<N> P0 blockers** · **<N> P1 major** · **<N> P2 moderate** · **<N> SHACL violations** · **<N> false positives rejected by Goldfish**  
> **Canonical SHA-256**: `<sha256>` (`<CACHE_HIT | INCREMENTAL | CREATED>`)

## Goal
1. Assess production readiness and architectural integrity using direct evidence and formal OWL/SHACL verification.
2. Eliminate confirmation bias via zero-memory Goldfish counter-review.

---

## 1. Executive Verdict & Compliant Foundations
- Verified strengths and justification for `GO` or `NO-GO`.

---

## 2. Confirmed Findings by Domain
- `P0` (Release Blockers, including OWL clashes and critical SHACL `sh:Violation`)
- `P1` (Major Risks & SHACL `sh:Warning`)
- `P2` / `P3` (Moderate / Polish)

---

## 3. Goldfish Counter-Review (EGM)
- **False Positives Rejected**: Raw claims disproven on disk (with reason).
- **Cross-Domain Blind Spots Added**: Issues found across client/server/rules/mobile boundaries.
- **Human Product Trade-Offs**: Decisions requiring human sign-off rather than automated fixes.

---

## 4. Prioritized Remediation Roadmap & Verification
| Check | Command / Source | Result |
| :--- | :--- | :---: |
| **Formal Graph/OWL/SHACL Gate** | `qe_knowledge.mjs ensure --root . --json` | ✅ / ⚠️ `INCONCLUSIVE` / ❌ |
| **Canonical SHA-256** | `graphify-out/ontology/canonical.sha256` | `<sha256>` |
| **AST & Graph Gate** | `qe_knowledge.mjs` (`packageCycles`, `unresolvedImports`) | ✅ / ❌ |
| **Project Live Probe / Tests** | `.quality-engine.json` / Test suites | ✅ / ❌ |
```
