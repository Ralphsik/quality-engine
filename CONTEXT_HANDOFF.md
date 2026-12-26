# Reprise de contexte — quality-engine

## 1. Identité & Emplacements en ligne
- **Dépôt(s) GitHub** : `https://github.com/Ralphsik/quality-engine` (public)
- **Environnement cible** : Antigravity Remote Agents (travail 100 % en ligne)

## 2. Aperçu du projet (README)
```markdown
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

```

## 3. Derniers commits Git
```text
bf4d6a2 feat(v1.1.0): integrate 5 engineering pillars, 26 stack guides, and code hygiene gate
f656b53 feat: initial release of quality-engine (unified coding discipline, 360° EGM audit, fix evaluator, opt-in automation & skill advisor)
```

## 4. Synthèse des conversations précédentes
Plugin et règles d'ingénierie Quality Engine prêts pour une utilisation directe dans les projets ou en session Remote.

## 5. Reprise & Prochaines étapes
1. Lire ce fichier `CONTEXT_HANDOFF.md` en début de session Remote sur **quality-engine**.
2. Poursuivre les travaux en cours sans recréer de doublon de conversation (format titre : `quality-engine — <Titre automatique>`).
