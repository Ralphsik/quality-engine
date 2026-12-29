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

chmod_cli_scripts() {
  local base_dir="$1"
  chmod +x "${base_dir}/skills/app-audit/scripts/ast/"*.mjs 2>/dev/null || true
  chmod +x "${base_dir}/skills/knowledge-graph/scripts/"*.mjs 2>/dev/null || true
  chmod +x "${base_dir}/skills/audit-automation/scripts/"*.mjs 2>/dev/null || true
  chmod +x "${base_dir}/skills/fix-evaluator/scripts/"*.mjs 2>/dev/null || true
  chmod +x "${base_dir}/skills/skill-advisor/scripts/"*.mjs 2>/dev/null || true
}

safe_link_skill() {
  local src="$1"
  local dst="$2"
  if [ -L "$dst" ]; then
    rm -f "$dst"
  elif [ -e "$dst" ]; then
    local backup="${dst}.bak.$(date +%Y%m%d%H%M%S)"
    mv "$dst" "$backup"
    echo "⚠️  Existing non-symlink path preserved at ${backup}" >&2
  fi
  ln -s "$src" "$dst"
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
    [ -L "${CLAUDE_SKILLS_DIR}/${s}" ] && rm -f "${CLAUDE_SKILLS_DIR}/${s}" || true
    [ -L "${AGENTS_SKILLS_DIR}/${s}" ] && rm -f "${AGENTS_SKILLS_DIR}/${s}" || true
  done
  echo "Uninstalled ${PLUGIN_NAME} from Antigravity, Claude Code, and ~/.agents/skills."
  exit 0
fi

chmod_cli_scripts "${SCRIPT_DIR}"

if [ "$INSTALL_ANTIGRAVITY" = true ]; then
  mkdir -p "${HOME}/.gemini/config/plugins"
  rm -rf "$ANTIGRAVITY_DIR"
  mkdir -p "$ANTIGRAVITY_DIR"
  cp "${SCRIPT_DIR}/plugin.json" "${SCRIPT_DIR}/README.md" "${SCRIPT_DIR}/LICENSE" "${SCRIPT_DIR}/package.json" "${ANTIGRAVITY_DIR}/"
  cp -R "${SCRIPT_DIR}/assets" "${SCRIPT_DIR}/rules" "${SCRIPT_DIR}/skills" "${ANTIGRAVITY_DIR}/"
  chmod_cli_scripts "${ANTIGRAVITY_DIR}"
  echo "✅ Installed Antigravity plugin into ${ANTIGRAVITY_DIR}"
fi

if [ "$INSTALL_CLAUDE" = true ]; then
  mkdir -p "$CLAUDE_SKILLS_DIR"
  for s in "${SKILLS[@]}"; do
    safe_link_skill "${SCRIPT_DIR}/skills/${s}" "${CLAUDE_SKILLS_DIR}/${s}"
  done
  echo "✅ Linked 6 skills into ${CLAUDE_SKILLS_DIR}"
  echo "ℹ️  Note: Global engineering rules live at ${SCRIPT_DIR}/rules/AGENTS.md — reference or copy them into your CLAUDE.md if desired."
fi

if [ "$INSTALL_AGENTS" = true ]; then
  mkdir -p "$AGENTS_SKILLS_DIR"
  for s in "${SKILLS[@]}"; do
    safe_link_skill "${SCRIPT_DIR}/skills/${s}" "${AGENTS_SKILLS_DIR}/${s}"
  done
  echo "✅ Linked 6 skills into ${AGENTS_SKILLS_DIR}"
  echo "ℹ️  Note: Global engineering rules live at ${SCRIPT_DIR}/rules/AGENTS.md — reference or copy them into your AGENTS.md if desired."
fi

echo ""
echo "Done. Optional next steps (100% opt-in):"
echo "  - Build knowledge base: node \"${SCRIPT_DIR}/skills/knowledge-graph/scripts/qe_knowledge.mjs\" ensure --root . --brief"
echo "  - Run stack advisor:    node \"${SCRIPT_DIR}/skills/skill-advisor/scripts/detect_stack.mjs\" ."
echo "  - Run fast gate:        node \"${SCRIPT_DIR}/skills/audit-automation/scripts/quick_gate.mjs\" ."
