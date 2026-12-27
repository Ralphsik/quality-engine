#!/usr/bin/env node
// Opt-in automation generator. Prints configuration to stdout by default (--dry-run);
// writes files ONLY when `--apply` is explicitly passed by the user.
// Usage: node generate_automation_config.mjs --target <github-actions|git-pre-push|git-post-commit|antigravity-cron>
//        [--ref v2.1.0] [--include-custom-tests] [--force] [--cron "0 8 * * 1"] [--tz "UTC"] [--apply]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SAFE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

function getArg(args, flag, fallback) {
  const exact = args.find((a) => a.startsWith(`${flag}=`));
  if (exact) return exact.slice(flag.length + 1);
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

function resolveHooksDir(root) {
  try {
    const rel = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (rel) return path.resolve(root, rel);
  } catch (err) {
    void err;
  }
  return path.join(root, '.git', 'hooks');
}

function buildGithubActions(root, ref, includeCustomTests) {
  if (!SAFE_REF_RE.test(ref) || ref.includes('..')) {
    throw new Error(`Invalid --ref value: "${ref}"`);
  }
  const customFlag = includeCustomTests ? ' --run-custom-tests' : '';
  return {
    outFile: path.join(root, '.github/workflows/quality-engine-gate.yml'),
    content: `name: Quality Engine Gate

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
          git clone --depth 1 --branch ${ref} https://github.com/Ralphsik/quality-engine.git "$RUNNER_TEMP/quality-engine"
          node "$RUNNER_TEMP/quality-engine/skills/audit-automation/scripts/quick_gate.mjs" .${customFlag} --json
`,
  };
}

function buildGitHook(root, target, includeCustomTests) {
  const hooksDir = resolveHooksDir(root);
  if (target === 'git-pre-push') {
    return {
      outFile: path.join(hooksDir, 'pre-push'),
      executable: true,
      content: `#!/usr/bin/env bash
set -euo pipefail
GATE_SCRIPT="\${HOME}/.gemini/config/plugins/quality-engine/skills/audit-automation/scripts/quick_gate.mjs"
if [ -f "\$GATE_SCRIPT" ]; then
  node "\$GATE_SCRIPT" .${includeCustomTests ? ' --run-custom-tests' : ''}
fi
`,
    };
  }
  return {
    outFile: path.join(hooksDir, 'post-commit'),
    executable: true,
    content: `#!/usr/bin/env bash
set -euo pipefail
QE_KNOWLEDGE="\${HOME}/.gemini/config/plugins/quality-engine/skills/knowledge-graph/scripts/qe_knowledge.mjs"
if [ -f "\$QE_KNOWLEDGE" ]; then
  node "\$QE_KNOWLEDGE" ensure --root . --brief
fi
`,
  };
}

function buildAntigravityCron(root, cronExpr, tz) {
  const slug = path.basename(root).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  return {
    outFile: path.join(os.homedir(), `.gemini/config/sidecars/quality-audit-${slug}/sidecar.json`),
    content: JSON.stringify(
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
      2,
    ),
  };
}

function buildConfig(target, { root, ref, includeCustomTests, cronExpr, tz }) {
  if (target === 'github-actions') return buildGithubActions(root, ref, includeCustomTests);
  if (target === 'git-pre-push' || target === 'git-post-commit') return buildGitHook(root, target, includeCustomTests);
  if (target === 'antigravity-cron') return buildAntigravityCron(root, cronExpr, tz);
  throw new Error(`Unknown --target "${target}". Expected: github-actions | git-pre-push | git-post-commit | antigravity-cron`);
}

function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const force = args.includes('--force');
  const includeCustomTests = args.includes('--include-custom-tests');
  const target = getArg(args, '--target', 'github-actions');
  const ref = getArg(args, '--ref', 'v2.1.0');
  const cronExpr = getArg(args, '--cron', '0 8 * * 1');
  const tz = getArg(args, '--tz', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const root = path.resolve(getArg(args, '--root', process.cwd()));

  let generated;
  try {
    generated = buildConfig(target, { root, ref, includeCustomTests, cronExpr, tz });
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }

  if (!apply) {
    console.log(`# DRY RUN (pass --apply to write ${generated.outFile})\n`);
    console.log(generated.content);
    process.exit(0);
  }

  if (fs.existsSync(generated.outFile) && !force) {
    console.error(`Refusing to overwrite existing file: ${generated.outFile} (pass --force to overwrite or merge manually)`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(generated.outFile), { recursive: true });
  fs.writeFileSync(generated.outFile, generated.content, 'utf8');
  if (generated.executable) fs.chmodSync(generated.outFile, 0o755);
  console.log(`✅ Wrote opt-in automation config to ${generated.outFile}`);
}

main();
