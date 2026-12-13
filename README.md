# Quality Engine

**Unified AI agent plugin & skills suite** combining **Google Elephant-Goldfish Model (EGM)**, **Superpowers**, AST-based codebase diagnostics, **Go/No-Go pre-production auditing**, **post-fix verification**, **opt-in audit automation**, and **stack-aware skill recommendations**.

Compatible with **Antigravity**, **Claude Code**, **Gemini CLI**, **Codex**, and `npx skills add Ralphsik/quality-engine`.

---

## Included Skills (5 Pillars, Zero Overlap)

| Skill | Purpose | Key Capabilities |
| :--- | :--- | :--- |
| **`skill-advisor`** | Recommend skills for any app you build | Scans manifests (`detect_stack.mjs`), deduplicates local skills, queries Google Skills, Marketplace & `skills.sh` ($\ge 1\,000$ installs), waits for approval |
| **`coding-discipline`** | Daily engineering standard & discipline | Adaptive 3-speed protocol (**EGM** + **Superpowers**) + **5 Engineering Pillars** (validation, clean architecture/atomicity, performance, WCAG AA a11y, hygiene/TDD ≥ 80%) + 26 stack reference guides (`common`, `react`, `react-native`, `typescript`) |
| **`app-audit`** | Audit existing apps & Go/No-Go pre-prod | AST graph (`import-graph.mjs`, `duplicates.mjs`, `data-writes.mjs`, `inventory.mjs`), 8 progressive lenses enforcing all 5 Engineering Pillars, 3-pass Goldfish counter-review (`audit_orchestrator.py`) |
| **`fix-evaluator`** | Verify whether fixes actually hold | Zero-memory Goldfish Claim-vs-Code & Regression/Drift review across all 5 Pillars (`evaluate_fixes_workflow.py`) + test/build verification |
| **`audit-automation`** | Opt-in continuous quality gates | Fast `< 30 s` deterministic CLI gate (`quick_gate.mjs`, incl. non-blocking code hygiene warnings) + opt-in generator for GitHub Actions, Git `pre-push`, or Antigravity Cron |

---

## Installation

### Option 1 — Multi-runtime local installer (recommended)

```bash
git clone https://github.com/Ralphsik/quality-engine.git
cd quality-engine
./install.sh --all   # or --antigravity / --claude / --agents
```

`install.sh` is **non-destructive and 100% opt-in**: it never installs cron jobs, git hooks, or CI workflows automatically.

### Option 2 — Skills CLI

```bash
npx skills add Ralphsik/quality-engine -g
```

### Recommended Companion Plugins

- **Elephant-Goldfish Model (`egm`)**: `google/elephant-goldfish-model` (provides `/egm`, `egm-brainstorm`, `egm-draft`, `egm-review`, `egm-resolve`, `egm-lite`, `egm-drift-report`).
- **Superpowers**: `obra/superpowers` (provides `brainstorming`, `test-driven-development`, `subagent-driven-development`, `systematic-debugging`, `verification-before-completion`).

---

## Optional Project Profile (`.quality-engine.json`)

Any repository can optionally define `.quality-engine.json` at its root so `app-audit`, `fix-evaluator`, and `quick_gate.mjs` automatically include project-specific live probes, custom checks, and rule references:

```json
{
  "projectId": "my-app-prod",
  "siteUrl": "https://example.com",
  "liveProbe": "node scripts/live_check.cjs",
  "customTests": [
    "npm test"
  ],
  "rules": [
    ".agents/rules/security.md"
  ]
}
```

---

## License

Apache License 2.0 — see [LICENSE](LICENSE).
