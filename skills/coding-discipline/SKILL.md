---
name: coding-discipline
description: Use when planning, designing, implementing, refactoring, or debugging any code change so Quality Engine's 5 Engineering Pillars, EGM zero-memory spec review, Superpowers TDD/verification, and domain specialists work together without overlap.
---

# Unified Coding Discipline (`coding-discipline`)

Harmonizes **Quality Engine's 5 Engineering Pillars**, **Google Elephant-Goldfish Model (EGM)** upstream design rigor, **Superpowers** execution discipline, and domain specialists using an **Adaptive 3-Speed Protocol** that avoids ceremony on trivial edits while protecting complex changes.

## Step 0 — First-Line Graph & Blast-Radius Pre-Check (Speed 2 & 3)

Before broad codebase scanning or editing on **Speed 2** or **Speed 3** tasks:
1. Run `node "<skill-dir>/../knowledge-graph/scripts/qe_knowledge.mjs" ensure --root . --brief` (auto-creates or incrementally refreshes `graphify-out/` without modifying app source code or `.gitignore`).
2. Read `graphify-out/FIRST_LINE_BRIEF.md` (< 1,200 tokens) to see OWL consistency, SHACL violations/warnings, top hubs, and verified repair hints.
3. Run `query "<topic>"`, `explain <target>`, or `blast-radius <files...>` before opening raw files broadly.

## Step 1 — Classify Change Speed

| Speed | When to Apply | Required Protocol |
| :--- | :--- | :--- |
| **Speed 1 — Micro-edit** | 1 file, copy/typo/comment/simple config, zero logic or security risk | Edit directly obeying the 5 Engineering Pillars → run relevant build/lint/test → report observed result (`verification-before-completion`). |
| **Speed 2 — Bugfix / Bounded Refactor** | 2–3 files, clear root cause or bounded refactor | 1. Bug: run `systematic-debugging` (root cause first). Refactor: write short `egm-lite` checklist.<br>2. Write failing test first (`test-driven-development`).<br>3. Implement minimal fix obeying the 5 Engineering Pillars → verify all affected tests pass. |
| **Speed 3 — Feature / Architecture / Security / Money** | Multi-module feature, auth/RBAC, payments, database rules, or high blast radius | **Phase A (EGM Upstream)** → **Phase B (Human Trade-Off Sign-Off)** → **Phase C (Superpowers Execution + 5 Pillars)**. |

## Step 2 — The 5 Engineering Pillars (Mandatory Across All Speeds)

1. **Strict Input Validation & Type Safety**: Validate every external input/API/RPC payload with strict schemas (e.g. Zod); return typed errors; reject permissive `any` and silent overwrites; validate client-side for UX and server-side for integrity.
2. **Clean Architecture & Atomicity**: Separate declarative UI (`components/`, `screens/`) from headless hooks and business services (`shared/`); maintain a single source of truth across Web and Mobile; wrap financial and inventory writes in atomic transactions (`runTransaction`).
3. **Performance & Render Hygiene**: Batch independent reads (`Promise.all`, `getAll`), compute derived state during render (never sync manually in `useEffect`), clean up all listeners/timers, cap real-time subscriptions, and code-split heavy routes/modals.
4. **Accessibility (WCAG AA) & Mobile Ergonomics**: Touch targets $\ge 44 \times 44\text{ pt}$ (iOS) / $\ge 48 \times 48\text{ dp}$ (Android), explicit `accessibilityRole`/`accessibilityLabel`/`aria-label`, no clipped prices/text under font scaling, live regions for errors/toasts.
5. **Code Hygiene & Testability**: Functions < 50 lines, cohesive files < 600–800 lines, TDD with $\ge 80\%$ test coverage on domain logic, zero empty `catch` blocks, zero secret leaks.

### Stack Reference Guides (Load on Demand)

Load only the guide(s) matching the files you are editing in `references/`:

- **All projects (`references/common/`)**: `coding-style.md`, `patterns.md`, `security.md`, `performance.md`, `testing.md`, `code-review.md`, `development-workflow.md`, `git-workflow.md`
- **React Web (`references/react/`)**: `coding-style.md`, `hooks.md`, `patterns.md`, `security.md`, `testing.md`
- **React Native (`references/react-native/`)**: `accessibility.md`, `coding-style.md`, `hooks.md`, `patterns.md`, `performance.md`, `production-readiness.md`, `security.md`, `testing.md`
- **TypeScript (`references/typescript/`)**: `coding-style.md`, `hooks.md`, `patterns.md`, `security.md`, `testing.md`

## Step 3 — Speed 3 Full Loop (EGM → Superpowers)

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

## Step 4 — Automatic Domain Specialist Routing

Whenever a change touches these areas (and the corresponding skill/subagent is installed), delegate or consult automatically:
- **Firestore Security Rules (`firestore.rules`)**: Delegate authoring to `firestore-rules-author`; audit with `firebase-security-rules-auditor`.
- **Web HTML/CSS & Client DOM**: Consult `modern-web-guidance` before implementing.
- **Accessibility / Core Web Vitals / Auth Cookies / Memory Leaks**: Run `a11y-debugging`, `debug-optimize-lcp`, `cookie-debugging`, or `memory-leak-debugging`.
- **New Stack Layer Added**: Trigger `skill-advisor` to check if an official skill exists.
