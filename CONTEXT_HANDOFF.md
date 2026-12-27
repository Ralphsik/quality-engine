# Reprise de contexte — quality-engine

## 1. Identité & Emplacements en ligne
- **Dépôt(s) GitHub** : `https://github.com/Ralphsik/quality-engine` (public)
- **Dossier Google Drive** : `03_DEVELOPPEMENT_et_INFORMATIQUE/Projets/quality-engine`
- **Version courante** : `2.0.0` (Apache-2.0, Node.js >= 18 ESM, 0 dépendance npm externe)
- **Environnement cible** : Antigravity Remote Agents (travail 100 % en ligne)

---

## 2. Synthèse Architecture v2.0.0 (6 Skills)

| Skill | Rôle | Point d'entrée |
| :--- | :--- | :--- |
| **`knowledge-graph`** | Pipeline clean-room 4 étapes (Graphify + OntoSource + Ontosphere) : graphe AST + communautés, ontologie RDF/OWL 2 RL + alignement EBR, SHACL post-raisonnement + réparations vérifiées, N-Quads canoniques SHA-256 + PROV-O + MCP 15 outils | `skills/knowledge-graph/scripts/qe_knowledge.mjs` & `mcp_server.mjs` |
| **`skill-advisor`** | Détection de stack (`detect_stack.mjs`) enrichie par `knowledgeGraph` + recommandation sans doublon | `skills/skill-advisor/scripts/detect_stack.mjs` |
| **`coding-discipline`** | Step 0 graphe/blast-radius + protocole 3 vitesses (EGM + Superpowers) + 5 Piliers + 26 guides | `skills/coding-discipline/SKILL.md` |
| **`app-audit`** | Phase 0 porte formelle graphe/OWL/SHACL + `lens-context` compact par lens + 8 lenses + Goldfish 3 passes (GO = 0 P0, 0 `sh:Violation`, 0 clash OWL) | `skills/app-audit/scripts/audit_orchestrator.py` |
| **`fix-evaluator`** | `blast-radius` git + intersection SHACL/OWL + 2 Goldfish sans mémoire (GO = 0 P0 ouvert/régression, 0 nouvelle `sh:Violation`, 0 clash OWL) | `skills/fix-evaluator/scripts/evaluate_fixes_workflow.py` |
| **`audit-automation`** | `quick_gate.mjs` (Check #1 `knowledgeOntology` + réutilisation AST sans double scan, `shaclWarnings` non bloquants par défaut) + générateur opt-in CI / `pre-push` / `post-commit` / cron | `skills/audit-automation/scripts/quick_gate.mjs` |

---

## 3. Pipeline Clean-Room & Options `.quality-engine.json`
- **Cache généré** : `graphify-out/` (ignoré via `.gitignore` dans `quality-engine` uniquement ; jamais modifié automatiquement dans les dépôts audités).
- **Commandes** : `npm run knowledge`, `npm test`, `npm run gate`, `./install.sh --all`.
- **Options `.quality-engine.json`** : `knowledgeDir`, `financialCollections`, `sensitiveCollections`, `strictOntology`, `strictHygiene`, `maxFileLines`, `liveProbe`, `customTests`, `rules`.
- **Documentation complète** : voir [README.md](README.md) et [LICENSE](LICENSE).

---

## 4. Derniers commits Git
```text
v2.0.0 feat(v2.0.0): integrate clean-room Graphify + OntoSource + Ontosphere knowledge graph & OWL/SHACL gate
ebbc022 docs(handoff): add CONTEXT_HANDOFF.md and conversation-naming rule
bf4d6a2 feat(v1.1.0): integrate 5 engineering pillars, 26 stack guides, and code hygiene gate
f656b53 feat: initial release of quality-engine (unified coding discipline, 360° EGM audit, fix evaluator, opt-in automation & skill advisor)
```

---

## 5. Synthèse des conversations précédentes
Passage à Quality Engine `v2.0.0` avec porte formelle de première ligne (graphe structurel, raisonnement OWL 2 RL, SHACL Core post-raisonnement avec « Silence is not conformance », réparations vérifiées par le raisonneur, empreinte canonique SHA-256, journal PROV-O et serveur MCP stdio 15 outils).

---

## 6. Reprise & Prochaines étapes
1. Lire ce fichier `CONTEXT_HANDOFF.md` en début de session Remote sur **quality-engine**.
2. Exécuter `npm run knowledge` puis lire `graphify-out/FIRST_LINE_BRIEF.md` avant tout scan large.
3. Poursuivre les travaux en cours sans recréer de doublon de conversation (format titre : `quality-engine — <Titre automatique>`).
