# Reprise de contexte — quality-engine

## 1. Identité & Emplacements en ligne
- **Dépôt(s) GitHub** : `https://github.com/Ralphsik/quality-engine` (public)
- **Dossier Google Drive** : `03_DEVELOPPEMENT_et_INFORMATIQUE/Projets/quality-engine`
- **Version courante** : `2.1.0` (Apache-2.0, Node.js >= 18 ESM, 0 dépendance npm externe)
- **Environnement cible** : Antigravity Remote Agents (travail 100 % en ligne)

---

## 2. Synthèse Architecture v2.1.0 (6 Skills)

| Skill | Rôle | Point d'entrée |
| :--- | :--- | :--- |
| **`knowledge-graph`** | Pipeline clean-room 4 étapes (Graphify + OntoSource + Ontosphere) : graphe AST + polyglotte (`.py/.sh/.java/.go/.rs/.c/.cpp`) + `.vue`/`.svelte`, signaux sécurité statiques (`security_signals.mjs`), communautés, ontologie RDF/OWL 2 RL + EBR, 11 shapes SHACL (`INCONCLUSIVE` si 0 shape active) + réparations vérifiées, écritures atomiques, N-Quads canoniques SHA-256 + PROV-O + MCP 15 outils | `skills/knowledge-graph/scripts/qe_knowledge.mjs` & `mcp_server.mjs` |
| **`skill-advisor`** | Détection de stack (`detect_stack.mjs`) enrichie par `knowledgeGraph` en import dynamique gracieux + recommandation sans doublon | `skills/skill-advisor/scripts/detect_stack.mjs` |
| **`coding-discipline`** | Step 0 graphe/blast-radius + protocole 3 vitesses (EGM + Superpowers) + 5 Piliers + 26 guides (0 lien cassé) | `skills/coding-discipline/SKILL.md` |
| **`app-audit`** | Phase 0 porte formelle graphe/OWL/SHACL + `lens-context` compact par lens + 8 lenses (incluant 14 failles attaquantes sécurité/finance) + Goldfish 3 passes (GO = 0 P0, 0 `sh:Violation`, 0 clash OWL) | `skills/app-audit/scripts/audit_orchestrator.py` |
| **`fix-evaluator`** | `blast-radius` git (incluant `owlClashes` & `allShaclViolations`) + 2 Goldfish sans mémoire (`evaluate_fixes_workflow.py`, fail-closed) + `customTests` opt-in sans shell | `skills/fix-evaluator/scripts/evaluate_fixes_workflow.py` |
| **`audit-automation`** | `quick_gate.mjs` (suivi + non-suivi, OWL/SHACL, secrets + env publics client + allowlist, liens `skills/**/*.md`, hygiène, `customTests` sans shell) + générateur opt-in CI / `pre-push` / `post-commit` / cron multi-runtime | `skills/audit-automation/scripts/quick_gate.mjs` |

---

## 3. Pipeline Clean-Room & Options `.quality-engine.json`
- **Cache généré** : `graphify-out/` (invalidé automatiquement sur `schemaVersion` + `metaDigest` T-Box/SHACL/profil ; jamais ajouté automatiquement au `.gitignore` des dépôts audités).
- **Commandes** : `npm run knowledge`, `npm test`, `npm run gate`, `./install.sh --all`.
- **Options `.quality-engine.json`** : `knowledgeDir`, `financialCollections`, `sensitiveCollections`, `strictOntology`, `strictHygiene`, `treatScriptsAsLibrary`, `secretScanAllowlist`, `maxFileLines`, `liveProbe`, `customTests`, `rules`.
- **Documentation complète** : voir [README.md](README.md), [LICENSE](LICENSE) et [NOTICE](NOTICE).

---

## 4. Derniers jalons Git
- **`v2.1.0` (durcissement pré-release & 14 vérifications attaquantes)** : remédiation complète des 7 P0 + P1 de l'auto-audit `preprod` v2.1.0 (symlinks `isMain`/confinement realpath, invalidation cache `metaDigest`, filtrage `getLensContext`, clashs OWL dans `blast-radius`, `security_signals.mjs` sans ReDoS ni faux positifs JSON-LD/SQL statique, hooks multi-runtime, 0 lien Markdown cassé, `NOTICE`).
- **`258804e`** : fusion PR #1 (`fix/quality-engine-v2-audit`) — multi-langage, `INCONCLUSIVE`, 14 failles attaquantes et 3 nouvelles shapes SHACL.
- **`aa1cb88`** : auto-audit `v2.0.0` (remédié dans `v2.1.0`) + vague d'audits/remédiations (13 PRs + 15 secrets purgés sur Google Drive).
- **`fa47b0b`** : `v2.0.0` intégration clean-room Graphify + OntoSource + Ontosphere.

---

## 5. Reprise & Prochaines étapes
1. Lire ce fichier `CONTEXT_HANDOFF.md` en début de session Remote sur **quality-engine**.
2. Exécuter `npm run knowledge` puis lire `graphify-out/FIRST_LINE_BRIEF.md` avant tout scan large.
3. Respecter la règle de conversation unique : format titre `quality-engine — <Titre automatique>`.
