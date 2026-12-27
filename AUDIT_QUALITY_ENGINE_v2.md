# Audit Report: quality-engine (Full v2.0.0 — Preprod + Architecture + Goldfish)

> **Status**: Executed on 2026-12-27 at `fa47b0b` (`main`), mode `preprod` + `architecture`  
> **Verdict**: **NO-GO** — Moteur v2.0.0 sain sur ses tests unitaires (`17/17`) et son gate formel (`GO` sur soi-même), mais **6 bloqueurs P0 factuels confirmés** par la revue domaine + contre-revue Goldfish (exécution shell non sécurisée depuis `.quality-engine.json`, traversées de chemins `root`/`knowledgeDir`/`output_path`, injection d'options Git, graphes vides silencieux hors JS/TS, skip total hors-Git dans `quick_gate.mjs`, et Phase 0 fail-open dans `audit_orchestrator.py`).  
> **Results**: **6 P0 blockers** · **8 P1 major** · **9 P2 moderate** · **1 dérive sémantique confirmée (`orders`, `wallets` issus des fixtures de test)** · **5 arbitrages humains**

## Goal
1. Évaluer la maturité production et la robustesse sécurité/architecture de **Quality Engine v2.0.0** sur preuves directes (`path:line`).
2. Éliminer tout biais de confirmation par contre-revue **Goldfish** sans mémoire (EGM) en plus du gate formel graphe + OWL + SHACL.

---

## 0. First-Line Formal Gate (Graph, OWL & SHACL)

| Metric | Value |
| :--- | :--- |
| **Gate Status** | **GO** (`CACHE_HIT` / `INCREMENTAL`, `owl=consistent`, `0` `sh:Violation`, `0` `sh:Warning`) |
| **Canonical SHA-256** | `8ad578638d17d9fc4cf91160b4d416ed292675f1755850cc6762f1e8af4c2f83` |
| **Graph & Inventory** | `462` nœuds, `434` arêtes, `266` communautés, `9` hubs, `0` cycle package, `0` fichier mort ; `75` fichiers suivis (`4 425` lignes de code sur `21` fichiers, `0` fichier `> 500L`, `0` `catch` vide, `0` doublon MD5) |
| **SHACL Coverage** | `3` shapes actives / `4` silencieuses (normal pour un plugin CLI sans UI React ni `firestore.rules`) |
| **Semantic Drift Signal** | Collections sensibles non documentées signalées : `orders`, `wallets` (cause racine confirmée en P1.1 : fuite de fixtures de tests unitaires) |

---

## 1. Executive Verdict & Compliant Foundations

- **Verdict global** : **NO-GO** pour une diffusion grand public sur des dépôts tiers non fiables tant que les 6 P0 ci-dessous ne sont pas corrigés.
- **Fondations conformes vérifiées** :
  - **Zéro dépendance npm & parité manifestes** : `package.json`, `plugin.json`, `.plugin/plugin.json` et `.claude-plugin/plugin.json` alignés sur `2.0.0`, Apache-2.0, 6 skills, 8 lenses et 26 guides présents sur disque.
  - **Visualiseur `graph.html` résistant au XSS** : `skills/knowledge-graph/scripts/graph_builder.mjs:327-336` échappe `<` en `\u003c` et rend exclusivement via `document.createElementNS` / `textContent` (aucun `innerHTML`).
  - **Cache non intrusif** : `qe_knowledge.mjs` ne modifie jamais le `.gitignore` ni le code source du projet audité ; `.gitignore:1` ignore proprement `graphify-out/` dans `quality-engine`.
  - **Tests & liens** : `npm test` (`17/17` passés) et `verify-links.mjs` (`0` erreur) verts.

---

## 2. Confirmed Findings by Domain

### P0 — Release Blockers (6)

1. **Exécution arbitraire de commandes depuis `.quality-engine.json` et clone CI non épinglé**
   - `skills/fix-evaluator/scripts/evaluate_fixes_workflow.py:53-62` : exécute inconditionnellement chaque commande de `profile.get("customTests", [])` via `subprocess.run(test_cmd, shell=True)` sans validation ni opt-in.
   - `skills/audit-automation/scripts/quick_gate.mjs:171-183` : exécute `profile.customTests` via `execFileSync('bash', ['-lc', cmd])` sans validation de type/trust.
   - `skills/audit-automation/scripts/generate_automation_config.mjs:29-46` : le workflow GitHub Actions généré se déclenche sur `pull_request:`, clone un `HEAD` flottant non épinglé dans `/tmp/quality-engine` et lance `quick_gate.mjs . --run-custom-tests` (une PR malveillante modifiant `.quality-engine.json` obtient une RCE en CI).
   - `skills/app-audit/scripts/audit_orchestrator.py:152-153` : lance `profile["liveProbe"]` automatiquement en mode `preprod` (contredisant le strict read-only) avec `.split()` au lieu de `shlex.split()`.
2. **Traversée de chemins (`Path Traversal`) sur `root`, `knowledgeDir`, `output_path` et `lenses`**
   - `skills/knowledge-graph/scripts/mcp_server.mjs:137-139` : `resolveRoot` résout `args.root` sans vérifier le confinement dans `defaultRoot`.
   - `skills/knowledge-graph/scripts/qe_knowledge.mjs:40-42` et `skills/knowledge-graph/scripts/graph_builder.mjs:337-358` : `profile.knowledgeDir` n'est pas confiné à l'intérieur de `absRoot` avant écriture.
   - `skills/app-audit/scripts/audit_orchestrator.py:103,178,319-324` et `skills/fix-evaluator/scripts/evaluate_fixes_workflow.py:128-133` : `lenses`, `knowledgeDir` et `output_path` acceptent `..` ou des chemins absolus sans allowlist ni vérification de confinement.
3. **Injection d'options Git via `baseSha` / `headSha` non validés**
   - `skills/knowledge-graph/scripts/qe_knowledge.mjs:267-268` et `skills/fix-evaluator/scripts/extract_audit_items.mjs:50-53` passent `${baseSha}..${headSha}` directement à `git diff` sans rejeter les arguments commençant par `-` (ex. `--output=...`).
4. **Dépôts multi-langages (Python, Go, Rust, Java, Dart, etc.) produisant silencieusement un graphe vide et un faux `GO`**
   - `skills/knowledge-graph/scripts/graph_builder.mjs:193` filtre l'extraction sur `SOURCE_FILE` (`skills/app-audit/scripts/ast/lib.mjs:7`, JS/TS uniquement), ignorant Python/Go/Rust/etc.
   - `skills/knowledge-graph/scripts/shacl_repair_engine.mjs:171` renvoie `conforms: true` même quand `activeShapes === 0` (`7/7` shapes silencieuses), émettant un faux `GO`.
5. **Bypass silencieux (`exit 0`) de `quick_gate.mjs` hors dépôt Git ou en sous-dossier monorepo**
   - `skills/audit-automation/scripts/quick_gate.mjs:23,60-169,205` conditionne l'ensemble des vérifications à `fs.existsSync(path.join(root, '.git'))` ; sans `.git` à la racine passée, aucun contrôle ne tourne et le gate renvoie `PASS`.
   - `skills/app-audit/scripts/ast/lib.mjs:59-61` appelle `process.exit(2)` si `git` échoue, ce qui tue les appelants persistants comme `mcp_server.mjs`.
6. **Phase 0 fail-open et crashs JSON/timeout dans les orchestrateurs Python**
   - `skills/app-audit/scripts/audit_orchestrator.py:107-111,296` : si `qe_knowledge.mjs ensure` échoue ou renvoie un JSON invalide, `formal_gate_blocked` vaut `False` (fail-open).
   - `skills/app-audit/scripts/audit_orchestrator.py:93` et `skills/fix-evaluator/scripts/evaluate_fixes_workflow.py:34,42,51` : `json.loads` sans `try/except` et appels `subprocess.run` sans gestion complète de timeout.

### P1 — Major Risks (8)

1. **Fuite de chaînes de fixtures de test dans la détection de collections sensibles (`orders`, `wallets`)** : `skills/knowledge-graph/scripts/graph_builder.mjs:136,193,227,249` scanne les fichiers de test (`audit-tools.test.mjs:32`, `knowledge-graph.test.mjs:31-32`) et retombe sur `ex.writes` quand `findClientWrites` exclut les tests — risque de faux `NO-GO` sur tout projet dont les tests ne sont pas sous `scripts/`.
2. **Explosion de complexité `O(F x Q x I)` dans `shacl_repair_engine.mjs`** : `skills/knowledge-graph/scripts/shacl_repair_engine.mjs:175-186,233-241` clone tout le dataset et relance un raisonnement OWL complet pour **chaque** violation et chaque warning (`sh:Warning`), dépassant le budget `< 30 s` sur de gros dépôts.
3. **Cache obsolète après `modify-axiom` / bascule `strictOntology` + paramètre `threshold` ignoré en MCP** : `skills/knowledge-graph/scripts/qe_knowledge.mjs:156-160,169-172` et `skills/knowledge-graph/scripts/mcp_server.mjs:111-114,190-193`.
4. **Incohérences domaine/portée T-Box vs A-Box faussant les inférences OWL** : `skills/knowledge-graph/references/core-tbox.json:36,45,48` vs `skills/knowledge-graph/scripts/graph_builder.mjs:241-247,307` (modules Zod inférés en `qe:Entrypoint`, collections documentées et symboles appelés inférés en `qe:Module`).
5. **Injection de sérialisation RDF/Turtle/N-Quads** : `skills/knowledge-graph/scripts/rdf_store.mjs:48-50,79,92` et `ontology_engine.mjs:37-51` n'appliquent pas de grammaire stricte sur les blank nodes, IRIs et types littéraux fournis via `modify_ontology_axiom`.
6. **Buffer stdin non borné et validation JSON-RPC incomplète dans `mcp_server.mjs`** : `skills/knowledge-graph/scripts/mcp_server.mjs:217-244,270-288,313-316` (pas de plafond `Content-Length`, pas de vérification `jsonrpc === '2.0'` ni suppression de réponse sur notification).
7. **Corruption de chemins dans `extract_audit_items.mjs` sur `git status --porcelain`** : `skills/fix-evaluator/scripts/extract_audit_items.mjs:56-57` (`.trim()` supprime l'espace initial d'un fichier non indexé, tronquant le premier caractère du chemin lors du `.slice(3)`).
8. **Packaging multi-runtime & hooks destructifs** : `install.sh:79-80,87,96` (`rm -rf` destructif sur dossiers préexistants, `rules/AGENTS.md` omis pour `--claude`/`--agents`, 4 scripts CLI sans `+x`, couplage inter-skills cassant l'installation unitaire `npx skills add ...@skill`) et `skills/audit-automation/scripts/generate_automation_config.mjs:48-60` (écrase `.git/hooks/*`, casse en git worktree, chemin Antigravity codé en dur).

### P2 — Moderate / Polish (9)

- `skills/knowledge-graph/scripts/graph_builder.mjs:142` : faux positifs `allowPublicWrite` quand une règle Firestore combine un helper (`isAdmin()`) et un booléen `true`.
- `skills/knowledge-graph/scripts/graph_builder.mjs:152,160,162` : règles wildcard `{document=**}` et verbe `allow delete` non couverts.
- `skills/knowledge-graph/scripts/ontology_engine.mjs:363` et `graph_builder.mjs:104-112` : écritures serveur non-atomiques classées atomiques par défaut, et `isInsideTx` vulnérable aux accolades fermées précédant l'écriture.
- `skills/knowledge-graph/scripts/graph_builder.mjs:71,74` : `BoundaryValidationShape` trop bruyant sur `index.ts` / `App.tsx` / pages statiques.
- `skills/knowledge-graph/scripts/rdf_store.mjs:52-58,106-108,155` : `isLiteralTerm` sur littéraux `http:`/`qe:`, séparateur `|` dans `quadKey`, budget canonisation plafonné à 64 états.
- `skills/app-audit/scripts/ast/lib.mjs:8,73` : `EXCLUDED_DIR` code en dur `graphify-out/` (ignore `profile.knowledgeDir`) et `git check-ignore` sans `--`.
- `skills/audit-automation/scripts/quick_gate.mjs:89,131-135,144` : `unresolvedImports` non affiché/non bloquant, scan secrets lisant des binaires non listés, `EMPTY_CATCH_RE` sur texte brut non dépouillé des commentaires.
- `skills/knowledge-graph/references/pillar-shapes.json:9-114` : numérotation des Piliers divergente par rapport à `rules/AGENTS.md:28-32`.
- `package.json:4` et `plugin.json:1-20` : `"private": false` sans champ `"files"`, et champ `"license": "Apache-2.0"` absent de `plugin.json` racine.

---

## 3. Goldfish Counter-Review (EGM)

- **Faux positifs écartés** : l'alerte `Undocumented sensitive collections: orders, wallets` sur `quality-engine` ne traduit pas une faille de données dans le plugin, mais bien un bug de filtrage des fichiers de test dans `graph_builder.mjs` (reclassé en P1.1).
- **Angles morts inter-domaines ajoutés** : silence complet sur dépôts Python/Go/Rust (`activeShapes === 0` retournant `GO`), fail-open Phase 0, et complexité `O(F x Q x I)` sur grands dépôts.
- **Human Product Trade-Offs (décisions attendues)** :
  1. **Exécution des commandes `.quality-engine.json` (`customTests` / `liveProbe`)** : exiger un flag explicite `--trust-repo-commands` partout ou restreindre par liste blanche ?
  2. **Distribution modulaire vs bundle complet** : imposer l'installation du plugin complet ou découpler les imports inter-skills pour `npx skills add ...@<skill>` ?
  3. **Verdict sur `activeShapes === 0` (dépôts non-JS/TS)** : retourner `INCONCLUSIVE` / `WARN` ou ajouter des extracteurs Python/Go/Rust en `v2.1.0` ?
  4. **Emplacement par défaut de `graphify-out/`** : conserver dans le dépôt audité (comportement actuel) ou proposer un cache XDG externe pour garder `git status` vierge ?
  5. **Profondeur de simulation des réparations** : limiter `simulateSafeRepair` aux seuls bloqueurs (`OWL_CLASH` + `sh:Violation`) afin de garantir `< 30 s` dans `quick_gate.mjs` ?

---

## 4. Prioritized Remediation Roadmap & Verification

| Check | Command / Source | Result |
| :--- | :--- | :---: |
| **Formal Graph, OWL & SHACL Gate** | `qe_knowledge.mjs ensure` (`sha256=8ad578638d17`) | ✅ (auto-audit) |
| **AST & Quick Gate** | `quick_gate.mjs .` + `inventory.mjs` + `duplicates.mjs` | ✅ |
| **Unit Tests** | `npm test` (`17/17` pass) | ✅ |
| **Domain Security & Goldfish Counter-Review** | 2 subagents indépendants (`path:line`) | ❌ (6 P0 confirmés) |

**Priorité immédiate recommandée (`v2.0.1` / `v2.1.0`) :**
1. Durcir les frontières de sécurité (P0.1–P0.3 : opt-in commandes, confinement `root`/`knowledgeDir`/`output_path`/`lenses`, validation `baseSha`/`headSha`, pin CI).
2. Corriger les faux `GO` et faux positifs moteur (P0.4–P0.6 + P1.1–P1.4 : gestion non-Git & multi-langages, fail-closed Phase 0, exclusion `TEST_FILE` dans `scanWrites`, borne `simulateSafeRepair`, alignement T-Box/A-Box).
3. Finaliser le durcissement MCP/RDF et l'installeur multi-runtime (P1.5–P1.8).
