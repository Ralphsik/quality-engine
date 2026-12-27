# Quality Engine — Global Engineering Standard & Audit Routing

These rules apply across workspaces whenever the `quality-engine` plugin is enabled.

## 0. Mandatory First-Line Gate: Knowledge Graph & Ontology (Token Minimization)

Before broad repository scanning on any **audit**, **fix evaluation**, or **Speed 2/3 task**:

1. Run `node <plugin>/skills/knowledge-graph/scripts/qe_knowledge.mjs ensure --root . --brief` (auto-creates or incrementally refreshes `graphify-out/` without modifying application source code or `.gitignore`).
2. Read `graphify-out/FIRST_LINE_BRIEF.md` (< 1,200 tokens) to inspect status, canonical SHA-256 hash, communities/hubs, OWL consistency, SHACL violations/warnings, and reasoner-verified repairs.
3. Use targeted graph queries (`query "<text>"`, `explain <target>`, `path <from> <to>`, `blast-radius`) BEFORE reading dozens of raw files or running full-repo grep scans.
4. Keep `graphify-out/` out of commits (respect `.quality-engine.json` `knowledgeDir` if customized).

## 1. Adaptive 3-Speed Coding Discipline

Before writing implementation code, classify the task into one of three speeds (full details in `coding-discipline`):

1. **Speed 1 — Micro-change** (1 file, copy, typo, config, zero logic risk): edit directly following the 5 Engineering Pillars below, then verify with the relevant build/test command (`verification-before-completion`).
2. **Speed 2 — Bounded Bugfix or Refactor** (2–3 files, clear scope): isolate root cause (`systematic-debugging`) or write an `egm-lite` checklist, write a failing test first (`test-driven-development`), implement minimal fix, then verify.
3. **Speed 3 — New Feature, Architecture, Auth, Security, or Financial Flow** (multi-module or high blast radius):
   - **Upstream Spec (EGM)**: clarify and draft an autonomous spec (`egm-brainstorm` / `egm-draft`), run zero-memory Goldfish review (`egm-review` or isolated Goldfish subagents), and resolve trade-offs with the user (`egm-resolve`) before coding.
   - **Disciplined Execution (Superpowers)**: isolate work (`using-git-worktrees`), follow strict TDD (`test-driven-development`), dispatch fresh task/review subagents (`subagent-driven-development` / `requesting-code-review`), and finish only after running real verification commands (`verification-before-completion`).

## 2. Mandatory Quality Engine Engineering Pillars

Every code change, review, and audit enforces these 5 pillars (domain references in `skills/coding-discipline/references/{common,react,react-native,typescript}/`):

1. **Strict Input Validation & Type Safety**: Validate every user input, API payload, and RPC/callable with strict schemas (e.g. Zod); reject invalid payloads with typed errors; avoid permissive `any` and silent fallbacks.
2. **Clean Architecture & Atomicity**: Keep business logic in headless hooks and shared core services (`shared/`) and keep UI components purely declarative; maintain a single source of truth across Web and Mobile; execute financial and inventory mutations inside atomic transactions.
3. **Performance & Render Hygiene**: Eliminate async waterfalls (`Promise.all`, batch reads), derive state during render instead of syncing in `useEffect`, clean up every listener/subscription/timer, and apply route/heavy-chunk code-splitting.
4. **Accessibility (WCAG AA) & Ergonomics**: Enforce minimum touch targets ($\ge 44 \times 44\text{ pt}$ iOS / $\ge 48 \times 48\text{ dp}$ Android), explicit roles and labels on all interactive controls, anti-truncation under font scaling, and live-region status announcements.
5. **Code Hygiene & Testability**: Keep functions under ~50 lines and files under ~600–800 lines, target $\ge 80\%$ test coverage on domain logic via TDD, forbid empty silent `catch` blocks, and never leak secrets or auth artifacts.

Every plan, code review, or task completion summary should note in one line how Quality Engine standards were satisfied (or why an exception applies).

## 3. Skill & Domain Routing

| Need | Primary Skill | Notes |
| :--- | :--- | :--- |
| First-line structural graph, OWL 2 RL reasoning, SHACL & blast radius | `knowledge-graph` | Clean-room Graphify + OntoSource + Ontosphere pipeline (`qe_knowledge.mjs` + 15-tool stdio MCP server) |
| Discover missing skills for a project's stack | `skill-advisor` | Proactive stack scan + user approval before any install |
| Daily coding, features, bugfixes, refactors | `coding-discipline` | 3-Speed protocol (EGM + Superpowers) + 5 Engineering Pillars + stack references |
| Audit an existing app or prepare Go/No-Go launch | `app-audit` | Phase 0 graph/OWL/SHACL gate + lens-scoped subgraphs + 8 modular lenses + 3-pass Goldfish review |
| Verify whether reported audit fixes actually hold | `fix-evaluator` | Blast-radius subgraph + SHACL/OWL regression check + Claim-vs-Code Goldfish review + tests/build |
| Automate deterministic gates or scheduled audits | `audit-automation` | 100% opt-in (CI, git pre-push, git post-commit, or Antigravity cron) + `quick_gate.mjs` |

## 4. Non-Negotiable Verification Gate

- Never claim a task, fix, or audit is passing without executing the verification command after the final edit and observing its real output.
- Separate **factual defects** (verified on disk) from **product trade-offs** (requiring human decision).
