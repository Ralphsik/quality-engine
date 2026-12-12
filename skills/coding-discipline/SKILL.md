---
name: coding-discipline
description: Use when planning, designing, implementing, refactoring, or debugging any code change so EGM zero-memory spec review, Superpowers TDD/verification, and domain specialists work together without overlap.
---

# Unified Coding Discipline (EGM + Superpowers + Specialists)

Harmonizes **Google Elephant-Goldfish Model (EGM)** upstream design rigor with **Superpowers** execution discipline and domain specialists, using an **Adaptive 3-Speed Protocol** that avoids ceremony on trivial edits while protecting complex changes.

## Step 1 — Classify Change Speed

| Speed | When to Apply | Required Protocol |
| :--- | :--- | :--- |
| **Speed 1 — Micro-edit** | 1 file, copy/typo/comment/simple config, zero logic or security risk | Edit directly → run relevant build/lint/test → report observed result (`verification-before-completion`). |
| **Speed 2 — Bugfix / Bounded Refactor** | 2–3 files, clear root cause or bounded refactor | 1. Bug: run `systematic-debugging` (root cause first). Refactor: write short `egm-lite` checklist.<br>2. Write failing test first (`test-driven-development`).<br>3. Implement minimal fix → verify all affected tests pass. |
| **Speed 3 — Feature / Architecture / Security / Money** | Multi-module feature, auth/RBAC, payments, database rules, or high blast radius | **Phase A (EGM Upstream)** → **Phase B (Human Trade-Off Sign-Off)** → **Phase C (Superpowers Execution)**. |

## Step 2 — Speed 3 Full Loop (EGM → Superpowers)

### Phase A — Elephant Draft + Zero-Memory Goldfish Review
1. **Brainstorm & Draft (Elephant)**: Use `egm-brainstorm` + `egm-draft` (or `brainstorming` + `writing-plans`) to produce a self-contained design/plan document.
2. **Goldfish Counter-Review (Zero Chat History)**: Run `/egm review` (spawning `egm-comprehension`, `egm-codebase-details`, `egm-design`, `egm-implementation-readiness`) OR dispatch fresh subagents that receive **only** the design doc and repository paths — never conversation history.

### Phase B — Human-in-the-Loop Trade-Off Resolution
- Use `egm-resolve` (or ask focused questions) to separate **factual code mismatches** (fix immediately) from **product trade-offs** (user decides).

### Phase C — Superpowers Disciplined Execution
1. Isolate branch when appropriate (`using-git-worktrees`).
2. Follow strict RED-GREEN-REFACTOR (`test-driven-development`).
3. Execute independent tasks via fresh implementer + reviewer subagents (`subagent-driven-development` + `requesting-code-review`).
4. Never announce completion until post-edit verification commands have been run and observed (`verification-before-completion`).

## Step 3 — Automatic Domain Specialist Routing

Whenever a change touches these areas (and the corresponding skill/subagent is installed), delegate or consult automatically:
- **Firestore Security Rules (`firestore.rules`)**: Delegate authoring to `firestore-rules-author`; audit with `firebase-security-rules-auditor`.
- **Web HTML/CSS & Client DOM**: Consult `modern-web-guidance` before implementing.
- **Accessibility / Core Web Vitals / Auth Cookies / Memory Leaks**: Run `a11y-debugging`, `debug-optimize-lcp`, `cookie-debugging`, or `memory-leak-debugging`.
- **New Stack Layer Added**: Trigger `skill-advisor` to check if an official skill exists.
