#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_NAME="quality-engine"
SKILLS=(
  "knowledge-graph"
  "skill-advisor"
  "coding-discipline"
  "app-audit"
  "fix-evaluator"
  "audit-automation"
)

INSTALL_ANTIGRAVITY=false
INSTALL_CLAUDE=false
INSTALL_AGENTS=false
UNINSTALL=false

usage() {
  cat <<EOF
Usage: ./install.sh [OPTIONS]

Non-destructive multi-runtime installer for Quality Engine.
Never modifies cron jobs, git hooks, or IDE config.json automatically.

Options:
  --all           Install for Antigravity, Claude Code, and ~/.agents/skills (default)
  --antigravity   Install plugin bundle into ~/.gemini/config/plugins/quality-engine
  --claude        Symlink skills into ~/.claude/skills/
  --agents        Symlink skills into ~/.agents/skills/ (Gemini CLI, Codex, Copilot CLI)
  --uninstall     Remove installed Quality Engine plugin & symlinks
  -h, --help      Show this help
EOF
}

if [ $# -eq 0 ]; then
  INSTALL_ANTIGRAVITY=true
  INSTALL_CLAUDE=true
  INSTALL_AGENTS=true
fi

while [ $# -gt 0 ]; do
  case "$1" in
    --all)
      INSTALL_ANTIGRAVITY=true
      INSTALL_CLAUDE=true
      INSTALL_AGENTS=true
      ;;
    --antigravity) INSTALL_ANTIGRAVITY=true ;;
    --claude) INSTALL_CLAUDE=true ;;
    --agents) INSTALL_AGENTS=true ;;
    --uninstall) UNINSTALL=true ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

ANTIGRAVITY_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_NAME}"
CLAUDE_SKILLS_DIR="${HOME}/.claude/skills"
AGENTS_SKILLS_DIR="${HOME}/.agents/skills"

if [ "$UNINSTALL" = true ]; then
  rm -rf "$ANTIGRAVITY_DIR"
  for s in "${SKILLS[@]}"; do
    rm -f "${CLAUDE_SKILLS_DIR}/${s}" "${AGENTS_SKILLS_DIR}/${s}"
  done
  echo "Uninstalled ${PLUGIN_NAME} from Antigravity, Claude Code, and ~/.agents/skills."
  exit 0
fi

if [ "$INSTALL_ANTIGRAVITY" = true ]; then
  mkdir -p "${HOME}/.gemini/config/plugins"
  rm -rf "$ANTIGRAVITY_DIR"
  mkdir -p "$ANTIGRAVITY_DIR"
  cp "${SCRIPT_DIR}/plugin.json" "${SCRIPT_DIR}/README.md" "${SCRIPT_DIR}/LICENSE" "${SCRIPT_DIR}/package.json" "${ANTIGRAVITY_DIR}/"
  cp -R "${SCRIPT_DIR}/assets" "${SCRIPT_DIR}/rules" "${SCRIPT_DIR}/skills" "${ANTIGRAVITY_DIR}/"
  chmod +x "${ANTIGRAVITY_DIR}/skills/app-audit/scripts/ast/"*.mjs 2>/dev/null || true
  chmod +x "${ANTIGRAVITY_DIR}/skills/knowledge-graph/scripts/"*.mjs 2>/dev/null || true
  echo "✅ Installed Antigravity plugin into ${ANTIGRAVITY_DIR}"
fi

if [ "$INSTALL_CLAUDE" = true ]; then
  mkdir -p "$CLAUDE_SKILLS_DIR"
  for s in "${SKILLS[@]}"; do
    rm -rf "${CLAUDE_SKILLS_DIR}/${s}"
    ln -s "${SCRIPT_DIR}/skills/${s}" "${CLAUDE_SKILLS_DIR}/${s}"
  done
  echo "✅ Linked 6 skills into ${CLAUDE_SKILLS_DIR}"
fi

if [ "$INSTALL_AGENTS" = true ]; then
  mkdir -p "$AGENTS_SKILLS_DIR"
  for s in "${SKILLS[@]}"; do
    rm -rf "${AGENTS_SKILLS_DIR}/${s}"
    ln -s "${SCRIPT_DIR}/skills/${s}" "${AGENTS_SKILLS_DIR}/${s}"
  done
  echo "✅ Linked 6 skills into ${AGENTS_SKILLS_DIR}"
fi

echo ""
echo "Done. Optional next steps (100% opt-in):"
echo "  - Build knowledge base: node \"${SCRIPT_DIR}/skills/knowledge-graph/scripts/qe_knowledge.mjs\" ensure --root . --brief"
echo "  - Run stack advisor:    node \"${SCRIPT_DIR}/skills/skill-advisor/scripts/detect_stack.mjs\" ."
echo "  - Run fast gate:        node \"${SCRIPT_DIR}/skills/audit-automation/scripts/quick_gate.mjs\" ."
