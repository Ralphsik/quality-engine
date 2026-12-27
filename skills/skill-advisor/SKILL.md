---
name: skill-advisor
description: Use when starting work in a new or unfamiliar repository, adding a new framework/cloud/payment/testing layer, or when the user asks which skills or plugins fit the application being built.
---

# Stack-Aware Skill Advisor

Detects the application's actual technology stack from disk manifests and recommends high-signal, non-duplicated skills across your local environment, the official Google Skills catalog, the Antigravity Marketplace, and `skills.sh`.

## Core Rule: Recommend First, Install Only After Approval

Never install a plugin or external skill silently. Present the curated recommendation table with install counts/publishers and wait for the user's explicit confirmation before running `npx skills add` or emitting `<plugin-card>` installs.

## Step 1 — Detect the Application Stack

Run the deterministic stack detector from this skill's `scripts/` directory:

```bash
node "<skill-dir>/scripts/detect_stack.mjs" "<project-root>" --json
```

Review `languages`, `frameworks`, `cloudAndDb`, `testing`, `mediaAndUi`, `ciCd`, `knowledgeGraph` (`cacheStatus`, `canonicalHash`, `communities`, `owlConsistent`, `shaclViolations`), and `recommendedQueries`.

## Step 2 — Check Already-Installed Skills & Plugins (Zero Duplicates)

Before querying external catalogs:
1. Check skills and plugins already active in the current session (never recommend something already installed).
2. Always note built-in `quality-engine` coverage (`knowledge-graph`, `coding-discipline`, `app-audit`, `fix-evaluator`, `audit-automation`) so generic graph/ontology/audit/review skills are not duplicated.

## Step 3 — Query the 3 External Catalogs by Relevance

1. **Google / Firebase / GCP / Gemini / Android / Flutter** (`recommendedQueries.googleCatalog` non-empty):
   - Use `finding-google-skills` if installed, or fetch `https://raw.githubusercontent.com/google/skills/main/index.json` and match at most 3 exact skills.
2. **Antigravity Marketplace** (`recommendedQueries.marketplace`):
   - Call `search_marketplace` for capabilities not covered by installed tools.
3. **Open Ecosystem (`skills.sh` via `find-skills`)** (`recommendedQueries.skillsSh`):
   - Run `npx skills find "<query>"` for missing domain depth.
   - **Quality Gate**: Only recommend entries with **>= 1,000 installs** from reputable publishers (`vercel-labs`, `anthropics`, `google`, `microsoft`, `obra`, etc.).

## Step 4 — Present Curated Recommendations & Wait

Output a concise table grouped by **Already Active** vs **Recommended Additions** (Skill/Plugin, Source, Why it fits this app, Install method).

- For Marketplace plugins: render `<plugin-card catalog-id="<id>"></plugin-card>` on its own line after user asks to add it (or upfront if blocking the core task).
- For `skills.sh` skills: wait for user confirmation, then install with `npx skills add <owner/repo@skill> -g -y` (global) or project-local if requested.
