#!/usr/bin/env node
// Opt-in automation generator. Prints configuration to stdout by default (--dry-run);
// writes files ONLY when `--apply` is explicitly passed by the user.
// Usage: node generate_automation_config.mjs --target <github-actions|git-pre-push|git-post-commit|antigravity-cron> [--cron "0 8 * * 1"] [--tz "UTC"] [--apply]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const getArg = (flag, fallback) => {
  const exact = args.find((a) => a.startsWith(`${flag}=`));
  if (exact) return exact.slice(flag.length + 1);
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
};

const target = getArg('--target', 'github-actions');
const cronExpr = getArg('--cron', '0 8 * * 1');
const tz = getArg('--tz', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
const root = path.resolve(getArg('--root', process.cwd()));

let outFile = null;
let content = '';

if (target === 'github-actions') {
  outFile = path.join(root, '.github/workflows/quality-engine-gate.yml');
  content = `name: Quality Engine Gate

on:
  pull_request:
  push:
    branches: [main]

jobs:
  quick-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - name: Run Quality Engine Quick Gate
        run: |
          git clone --depth 1 https://github.com/Ralphsik/quality-engine.git /tmp/quality-engine
          node /tmp/quality-engine/skills/audit-automation/scripts/quick_gate.mjs . --run-custom-tests --json
`;
} else if (target === 'git-pre-push') {
  outFile = path.join(root, '.git/hooks/pre-push');
  content = `#!/usr/bin/env bash
set -euo pipefail
GATE_SCRIPT="\${HOME}/.gemini/config/plugins/quality-engine/skills/audit-automation/scripts/quick_gate.mjs"
if [ -f "\$GATE_SCRIPT" ]; then
  node "\$GATE_SCRIPT" . --run-custom-tests
fi
`;
} else if (target === 'git-post-commit') {
  outFile = path.join(root, '.git/hooks/post-commit');
  content = `#!/usr/bin/env bash
set -euo pipefail
QE_KNOWLEDGE="\${HOME}/.gemini/config/plugins/quality-engine/skills/knowledge-graph/scripts/qe_knowledge.mjs"
if [ -f "\$QE_KNOWLEDGE" ]; then
  node "\$QE_KNOWLEDGE" ensure --root . --brief
fi
`;
} else if (target === 'antigravity-cron') {
  const slug = path.basename(root).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  outFile = path.join(process.env.HOME || '~', `.gemini/config/sidecars/quality-audit-${slug}/sidecar.json`);
  content = JSON.stringify(
    {
      builtin: 'schedule',
      args: [
        `CRON_TZ=${tz} ${cronExpr}`,
        'agentapi',
        'new-conversation',
        '--',
        `Run app-audit (mode="architecture", skip_goldfish=false) on ${root} and report any new P0/P1 findings.`,
      ],
    },
    null,
    2
  );
} else {
  console.error(`Unknown --target "${target}". Expected: github-actions | git-pre-push | git-post-commit | antigravity-cron`);
  process.exit(2);
}

if (!apply) {
  console.log(`# DRY RUN (pass --apply to write ${outFile})\n`);
  console.log(content);
  process.exit(0);
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, content, 'utf8');
if (target === 'git-pre-push' || target === 'git-post-commit') fs.chmodSync(outFile, 0o755);
console.log(`✅ Wrote opt-in automation config to ${outFile}`);
