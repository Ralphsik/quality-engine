"""
Unified 360° & Pre-Production Audit Orchestrator (Antigravity `run_workflow`).

Phases:
1. Read-only deterministic collection: optional `.quality-engine.json` liveProbe/customTests
   + AST inventory & import-graph diagnostics.
2. Parallel domain audits using progressive-disclosure lenses (`references/lenses/`).
3. EGM Goldfish Protocol (3 parallel zero-memory counter-reviewers: Fact Verifier,
   Cross-Domain Edge-Case Critic, Cold-Read Readiness & Human Trade-off Separator).
4. Elephant consolidation: objective GO / NO-GO report separating confirmed blockers
   from false positives and human product trade-offs.
"""

import json
import pathlib
import subprocess

REPO_ROOT = pathlib.Path(WORKSPACES[0]) if WORKSPACES else pathlib.Path.cwd()
SKILL_DIR = pathlib.Path(__file__).resolve().parent.parent
AST_DIR = SKILL_DIR / "scripts" / "ast"
LENSES_DIR = SKILL_DIR / "references" / "lenses"
TEMPLATE_PATH = SKILL_DIR / "references" / "report-template.md"

cfg = args if isinstance(args, dict) else {}
mode = cfg.get("mode", "preprod")
requested_lenses = cfg.get("lenses") or []
skip_goldfish = bool(cfg.get("skip_goldfish", False))
model_tier = cfg.get("model", "inherit")
output_path = cfg.get("output_path")

MODE_LENSES = {
    "preprod": [
        "security-rbac",
        "financial-transactions",
        "cloud-cost-perf",
        "routes-navigation",
        "seo-legal-compliance",
        "ux-a11y-offline",
        "architecture-shared-hygiene",
        "mobile-release-readiness",
    ],
    "architecture": [
        "architecture-shared-hygiene",
        "routes-navigation",
        "ux-a11y-offline",
        "cloud-cost-perf",
    ],
}

active_lenses = requested_lenses if mode == "targeted" and requested_lenses else MODE_LENSES.get(mode, MODE_LENSES["preprod"])


def run_cmd(cmd_list, timeout_sec=120):
    try:
        proc = subprocess.run(
            cmd_list,
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=timeout_sec,
        )
        return {
            "cmd": " ".join(cmd_list),
            "code": proc.returncode,
            "stdout": proc.stdout[:12000],
            "stderr": proc.stderr[:2000],
        }
    except Exception as exc:
        return {"cmd": " ".join(cmd_list), "code": -1, "stdout": "", "stderr": str(exc)}


# ---------------------------------------------------------------------------
# Phase 1 : Deterministic AST & Project Profile Probes (Read-Only)
# ---------------------------------------------------------------------------
phase("Phase 1 — Deterministic AST & Project Probes")

profile_path = REPO_ROOT / ".quality-engine.json"
profile = json.loads(profile_path.read_text(encoding="utf-8")) if profile_path.exists() else {}

probe_outputs = {
    "mode": mode,
    "profile": profile,
    "inventory": run_cmd(["node", str(AST_DIR / "inventory.mjs"), "--root", str(REPO_ROOT)]),
    "importGraph": run_cmd(["node", str(AST_DIR / "import-graph.mjs"), "--root", str(REPO_ROOT), "--limit", "60"]),
}

if mode == "architecture":
    probe_outputs["duplicates"] = run_cmd(["node", str(AST_DIR / "duplicates.mjs"), "--root", str(REPO_ROOT)])
    probe_outputs["dataWrites"] = run_cmd(["node", str(AST_DIR / "data-writes.mjs"), "--root", str(REPO_ROOT)])

if profile.get("liveProbe") and mode == "preprod":
    probe_outputs["liveProbe"] = run_cmd(profile["liveProbe"].split(), timeout_sec=180)

probe_json = json.dumps(probe_outputs, ensure_ascii=False, indent=2)
log(f"Phase 1 complete (lenses: {', '.join(active_lenses)}).")

# ---------------------------------------------------------------------------
# Phase 2 : Parallel Domain Lens Audits
# ---------------------------------------------------------------------------
phase("Phase 2 — Parallel Domain Lens Audits")

DOMAIN_SCHEMA = {
    "type": "object",
    "properties": {
        "lens": {"type": "string"},
        "verdict": {"type": "string", "enum": ["GO", "NO-GO"]},
        "p0": {"type": "array", "items": {"type": "string"}},
        "p1": {"type": "array", "items": {"type": "string"}},
        "p2": {"type": "array", "items": {"type": "string"}},
        "compliant": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["lens", "verdict", "p0", "p1", "p2", "compliant"],
}

lens_tasks = []
for name in active_lenses:
    lens_file = LENSES_DIR / f"{name}.md"
    if lens_file.exists():
        lens_tasks.append((name, lens_file.read_text(encoding="utf-8")))

domain_results = await parallel(
    lens_tasks,
    lambda item: agent(
        prompt=(
            f"You are a senior auditor for lens `{item[0]}`.\n\n"
            f"=== LENS CHECKLIST ===\n{item[1]}\n\n"
            f"=== PROJECT SIGNALS & AST PROBES ===\n{probe_json}\n\n"
            "STRICT RULES:\n"
            "- Read-only: never modify files or create accounts.\n"
            "- Zero PII, zero secrets.\n"
            "- Cite exact verified `path:line` for every P0/P1/P2 finding.\n"
            "- Return JSON matching the schema."
        ),
        schema=DOMAIN_SCHEMA,
        role=f"Auditor ({item[0]})",
        type_name="research",
        model=model_tier,
    ),
)

# ---------------------------------------------------------------------------
# Phase 3 : EGM Goldfish Zero-Memory Counter-Review
# ---------------------------------------------------------------------------
goldfish_results = []
if not skip_goldfish:
    phase("Phase 3 — Goldfish Zero-Memory Counter-Review (EGM)")

    GOLDFISH_SCHEMA = {
        "type": "object",
        "properties": {
            "pass_name": {"type": "string"},
            "confirmed_blockers": {"type": "array", "items": {"type": "string"}},
            "false_positives_rejected": {"type": "array", "items": {"type": "string"}},
            "blind_spots_found": {"type": "array", "items": {"type": "string"}},
            "readiness_gaps": {"type": "array", "items": {"type": "string"}},
            "human_tradeoffs": {"type": "array", "items": {"type": "string"}},
        },
        "required": [
            "pass_name",
            "confirmed_blockers",
            "false_positives_rejected",
            "blind_spots_found",
            "readiness_gaps",
            "human_tradeoffs",
        ],
    }

    raw_findings_str = json.dumps(domain_results, ensure_ascii=False, indent=2)
    GOLDFISH_PASSES = [
        (
            "Pass 1 — Fact & False-Positive Verifier",
            "Goldfish Fact Verifier",
            "Verify every reported P0 and P1 directly against files on disk. Put verified items in `confirmed_blockers` and disproven/already-fixed claims in `false_positives_rejected`.",
        ),
        (
            "Pass 2 — Cross-Domain Edge-Case & Regression Critic",
            "Goldfish Edge-Case Critic",
            "Check boundaries between client, backend, rules, and mobile/CI for missed regressions, race conditions, or over-engineering. Put verified new issues in `blind_spots_found`.",
        ),
        (
            "Pass 3 — Cold-Read Readiness & Human Trade-Off Separator",
            "Goldfish Readiness Reviewer",
            "Flag ambiguous findings lacking reproduction steps in `readiness_gaps`, and separate product/business decisions requiring human choice into `human_tradeoffs`.",
        ),
    ]

    goldfish_results = await parallel(
        GOLDFISH_PASSES,
        lambda item: agent(
            prompt=(
                f"You are a stateless Goldfish reviewer (zero prior chat history): {item[0]}.\n"
                f"Task: {item[2]}\n\n"
                f"=== PROBES ===\n{probe_json}\n\n"
                f"=== RAW FINDINGS ===\n{raw_findings_str}\n\n"
                "Read-only, zero PII, verify directly on disk before asserting."
            ),
            schema=GOLDFISH_SCHEMA,
            role=item[1],
            type_name="research",
            model=model_tier,
        ),
    )

# ---------------------------------------------------------------------------
# Phase 4 : Elephant Consolidation & Verdict
# ---------------------------------------------------------------------------
phase("Phase 4 — Elephant Consolidation & Verdict")

template_text = TEMPLATE_PATH.read_text(encoding="utf-8")
final_report = await agent(
    prompt=(
        "You are the final Audit Controller (Elephant role — synthesis & arbitration).\n"
        "1. Keep ONLY factually confirmed P0/P1 blockers (exclude rejected false positives, include Goldfish blind spots).\n"
        "2. Set Verdict = GO only if 0 confirmed P0 blockers remain; otherwise NO-GO.\n"
        "3. Explicitly separate confirmed technical blockers from `human_tradeoffs`.\n"
        "4. Format the output following the template below.\n\n"
        f"=== TEMPLATE ===\n{template_text}\n\n"
        f"=== PROBES ===\n{probe_json}\n\n"
        f"=== DOMAIN RESULTS ===\n{json.dumps(domain_results, ensure_ascii=False, indent=2)}\n\n"
        f"=== GOLDFISH COUNTER-REVIEW ===\n{json.dumps(goldfish_results, ensure_ascii=False, indent=2)}\n"
    ),
    schema={"type": "string"},
    role="Audit Controller",
    type_name="self",
    model=model_tier,
)

if output_path:
    dest = pathlib.Path(output_path)
    if not dest.is_absolute():
        dest = REPO_ROOT / dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(final_report, encoding="utf-8")

print(final_report)
