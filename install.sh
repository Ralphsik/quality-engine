#!/usr/bin/env bash
set -euo pipefail

if [ -z "${HOME:-}" ] || [ ! -d "$HOME" ]; then
  echo "Error: HOME directory is not set or does not exist." >&2
  exit 2
fi

SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_NAME="quality-engine"
SKILLS=(
  "knowledge-graph"
  "skill-advisor"
  "coding-discipline"
  "app-audit"
  "fix-evaluator"
  "audit-automation"
)
CLI_SCRIPTS=(
  "skills/app-audit/scripts/ast/data-writes.mjs"
  "skills/app-audit/scripts/ast/duplicates.mjs"
  "skills/app-audit/scripts/ast/import-graph.mjs"
  "skills/app-audit/scripts/ast/inventory.mjs"
  "skills/app-audit/scripts/ast/verify-links.mjs"
  "skills/knowledge-graph/scripts/qe_knowledge.mjs"
  "skills/knowledge-graph/scripts/mcp_server.mjs"
  "skills/audit-automation/scripts/quick_gate.mjs"
  "skills/audit-automation/scripts/generate_automation_config.mjs"
  "skills/fix-evaluator/scripts/extract_audit_items.mjs"
  "skills/skill-advisor/scripts/detect_stack.mjs"
)

INSTALL_ANTIGRAVITY=false
INSTALL_CLAUDE=false
INSTALL_AGENTS=false
UNINSTALL=false
EXPLICIT_TARGET=false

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
  --uninstall     Remove installed Quality Engine plugin & symlinks (scoped if target flags given)
  -h, --help      Show this help
EOF
}

chmod_cli_scripts() {
  local base_dir="$1"
  for rel in "${CLI_SCRIPTS[@]}"; do
    [ -f "${base_dir}/${rel}" ] && chmod +x "${base_dir}/${rel}" || true
  done
}

is_qe_symlink() {
  local dst="$1"
  [ -L "$dst" ] || return 1
  local target
  target="$(readlink "$dst" 2>/dev/null || true)"
  case "$target" in
    *"${PLUGIN_NAME}/skills/"*|*"${SCRIPT_DIR}/skills/"*) return 0 ;;
    *) return 1 ;;
  esac
}

safe_link_skill() {
  local src="$1"
  local dst="$2"
  if [ -L "$dst" ]; then
    if is_qe_symlink "$dst"; then
      rm -f "$dst"
    else
      local backup="${dst}.bak.$(date +%Y%m%d%H%M%S).$$"
      mv "$dst" "$backup"
      echo "⚠️  Existing external symlink preserved at ${backup}" >&2
    fi
  elif [ -e "$dst" ]; then
    local backup="${dst}.bak.$(date +%Y%m%d%H%M%S).$$"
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
      EXPLICIT_TARGET=true
      ;;
    --antigravity) INSTALL_ANTIGRAVITY=true; EXPLICIT_TARGET=true ;;
    --claude) INSTALL_CLAUDE=true; EXPLICIT_TARGET=true ;;
    --agents) INSTALL_AGENTS=true; EXPLICIT_TARGET=true ;;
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
  if [ "$EXPLICIT_TARGET" = false ]; then
    INSTALL_ANTIGRAVITY=true
    INSTALL_CLAUDE=true
    INSTALL_AGENTS=true
  fi
  if [ "$INSTALL_ANTIGRAVITY" = true ] && [ -d "$ANTIGRAVITY_DIR" ]; then
    CANON_AGY="$(cd -P "$ANTIGRAVITY_DIR" && pwd)"
    if [ "$CANON_AGY" = "$SCRIPT_DIR" ]; then
      echo "⚠️  Refusing to delete active source directory (${SCRIPT_DIR})." >&2
    else
      rm -rf "$ANTIGRAVITY_DIR"
    fi
  fi
  for s in "${SKILLS[@]}"; do
    if [ "$INSTALL_CLAUDE" = true ] && is_qe_symlink "${CLAUDE_SKILLS_DIR}/${s}"; then
      rm -f "${CLAUDE_SKILLS_DIR}/${s}"
    fi
    if [ "$INSTALL_AGENTS" = true ] && is_qe_symlink "${AGENTS_SKILLS_DIR}/${s}"; then
      rm -f "${AGENTS_SKILLS_DIR}/${s}"
    fi
  done
  echo "Uninstalled ${PLUGIN_NAME} from selected targets."
  exit 0
fi

if [ "$INSTALL_ANTIGRAVITY" = true ]; then
  mkdir -p "${HOME}/.gemini/config/plugins"
  CANON_AGY=""
  [ -d "$ANTIGRAVITY_DIR" ] && CANON_AGY="$(cd -P "$ANTIGRAVITY_DIR" && pwd)" || true
  if [ "$CANON_AGY" = "$SCRIPT_DIR" ]; then
    chmod_cli_scripts "${ANTIGRAVITY_DIR}"
    echo "✅ Antigravity plugin already running in place at ${ANTIGRAVITY_DIR}"
  else
    rm -rf "$ANTIGRAVITY_DIR"
    mkdir -p "$ANTIGRAVITY_DIR"
    cp "${SCRIPT_DIR}/plugin.json" "${SCRIPT_DIR}/README.md" "${SCRIPT_DIR}/LICENSE" "${SCRIPT_DIR}/package.json" "${ANTIGRAVITY_DIR}/"
    [ -f "${SCRIPT_DIR}/NOTICE" ] && cp "${SCRIPT_DIR}/NOTICE" "${ANTIGRAVITY_DIR}/" || true
    cp -R "${SCRIPT_DIR}/assets" "${SCRIPT_DIR}/rules" "${SCRIPT_DIR}/skills" "${ANTIGRAVITY_DIR}/"
    chmod_cli_scripts "${ANTIGRAVITY_DIR}"
    echo "✅ Installed Antigravity plugin into ${ANTIGRAVITY_DIR}"
  fi
fi

if [ "$INSTALL_CLAUDE" = true ]; then
  chmod_cli_scripts "${SCRIPT_DIR}"
  mkdir -p "$CLAUDE_SKILLS_DIR"
  for s in "${SKILLS[@]}"; do
    safe_link_skill "${SCRIPT_DIR}/skills/${s}" "${CLAUDE_SKILLS_DIR}/${s}"
  done
  echo "✅ Linked 6 skills into ${CLAUDE_SKILLS_DIR}"
  echo "ℹ️  Note: Global engineering rules live at ${SCRIPT_DIR}/rules/AGENTS.md — reference or copy them into your CLAUDE.md if desired."
fi

if [ "$INSTALL_AGENTS" = true ]; then
  chmod_cli_scripts "${SCRIPT_DIR}"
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
