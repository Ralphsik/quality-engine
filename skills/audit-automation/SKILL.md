---
name: audit-automation
description: Use when the user explicitly asks to automate quality checks, add a fast CI/pre-push gate, or schedule recurring background audits via cron.
---

# Opt-In Audit Automation (`audit-automation`)

Provides **two strictly opt-in automation levels** so every user keeps full freedom over when and how checks run (never installs hooks or cron jobs automatically on plugin install).

## Level 1 — Fast Deterministic Gate (< 30s, Zero LLM Cost)

Run `quick_gate.mjs` manually, in Git `pre-push`, or in GitHub Actions:

```bash
node "<skill-dir>/scripts/quick_gate.mjs" . --run-custom-tests --json
```

Checks:
- Circular package dependencies (`ast/import-graph.mjs`)
- Broken Markdown links (`ast/verify-links.mjs`)
- Tracked binaries `> 10 MB`
- Hardcoded secret patterns
- Custom project checks defined in `.quality-engine.json` (`customTests`)

## Level 2 — Opt-In Config Generator & Scheduled Audits

Preview any automation config with `--dry-run` (default) before writing with `--apply`:

```bash
# 1. GitHub Actions CI gate
node "<skill-dir>/scripts/generate_automation_config.mjs" --target github-actions

# 2. Local Git pre-push hook
node "<skill-dir>/scripts/generate_automation_config.mjs" --target git-pre-push

# 3. Antigravity Scheduled Sidecar Cron (or use /automation interactively)
node "<skill-dir>/scripts/generate_automation_config.mjs" --target antigravity-cron --cron "0 8 * * 1" --tz "UTC"
```

Pass `--apply` only after the user confirms the previewed target and schedule.
