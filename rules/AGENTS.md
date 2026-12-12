# Quality Engine — Global Discipline & Audit Routing

These rules apply across workspaces whenever the `quality-engine` plugin is enabled.

## 1. Adaptive 3-Speed Coding Discipline

Before writing implementation code, classify the task into one of three speeds (full details in `coding-discipline`):

1. **Speed 1 — Micro-change** (1 file, copy, typo, config, zero logic risk): edit directly, then verify with the relevant build/test command (`verification-before-completion`).
2. **Speed 2 — Bounded Bugfix or Refactor** (2–3 files, clear scope): isolate root cause (`systematic-debugging`) or write an `egm-lite` checklist, write a failing test first (`test-driven-development`), implement minimal fix, then verify.
3. **Speed 3 — New Feature, Architecture, Auth, Security, or Financial Flow** (multi-module or high blast radius):
   - **Upstream Spec (EGM)**: clarify and draft an autonomous spec (`egm-brainstorm` / `egm-draft`), run zero-memory Goldfish review (`egm-review` or isolated Goldfish subagents), and resolve trade-offs with the user (`egm-resolve`) before coding.
   - **Disciplined Execution (Superpowers)**: isolate work (`using-git-worktrees`), follow strict TDD (`test-driven-development`), dispatch fresh task/review subagents (`subagent-driven-development` / `requesting-code-review`), and finish only after running real verification commands (`verification-before-completion`).

## 2. Skill & Domain Routing

| Need | Primary Skill | Notes |
| :--- | :--- | :--- |
| Discover missing skills for a project's stack | `skill-advisor` | Proactive stack scan + user approval before any install |
| Daily coding, features, bugfixes, refactors | `coding-discipline` | Combines EGM + Superpowers + specialist triggers |
| Audit an existing app or prepare Go/No-Go launch | `app-audit` | AST scripts + modular lenses + 3-pass Goldfish counter-review |
| Verify whether reported audit fixes actually hold | `fix-evaluator` | Claim-vs-code + regression/drift check + tests/build |
| Automate deterministic gates or scheduled audits | `audit-automation` | 100% opt-in (CI, git pre-push, or Antigravity cron) |

## 3. Non-Negotiable Verification Gate

- Never claim a task, fix, or audit is passing without executing the verification command after the final edit and observing its real output.
- Separate **factual defects** (verified on disk) from **product trade-offs** (requiring human decision).
