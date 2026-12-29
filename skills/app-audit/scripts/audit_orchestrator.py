"""
Unified 360° & Pre-Production Audit Orchestrator (Antigravity `run_workflow`).

Phases:
0. Knowledge Graph & Formal OWL/SHACL Gate (`qe_knowledge.mjs ensure`).
1. Read-only deterministic collection: optional `.quality-engine.json` liveProbe/customTests
   + compact AST probe summaries (architecture mode adds duplicates/dataWrites).
2. Parallel domain audits using progressive-disclosure lenses (`references/lenses/`) fed with
   `firstLineBrief` + per-lens compact subgraph/SHACL context (`lens-context`) to minimize tokens.
3. EGM Goldfish Protocol (3 parallel zero-memory counter-reviewers: Fact Verifier,
   Cross-Domain Edge-Case Critic, Cold-Read Readiness & Human Trade-off Separator).
4. Elephant consolidation: objective GO / NO-GO report requiring 0 confirmed P0 blockers,
   0 critical SHACL `sh:Violation`, and 0 OWL inconsistency for Verdict = GO.
"""

import json
import pathlib
import shlex
import subprocess

REPO_ROOT = (pathlib.Path(WORKSPACES[0]) if WORKSPACES else pathlib.Path.cwd()).resolve()
SKILL_DIR = pathlib.Path(__file__).resolve().parent.parent
SKILL_PARENT = SKILL_DIR.parent
KNOWLEDGE_SCRIPT = SKILL_PARENT / "knowledge-graph" / "scripts" / "qe_knowledge.mjs"
AST_DIR = SKILL_DIR / "scripts" / "ast"
LENSES_DIR = (SKILL_DIR / "references" / "lenses").resolve()
TEMPLATE_PATH = SKILL_DIR / "references" / "report-template.md"


def resolve_within_root(raw_path, root=REPO_ROOT):
    dest = pathlib.Path(raw_path)
    if not dest.is_absolute():
        dest = root / dest
    resolved = dest.resolve()
    try:
        resolved.relative_to(root.resolve())
    except ValueError as exc:
        raise ValueError(f"Path escapes allowed root: {raw_path}") from exc
    return resolved


def load_profile(root=REPO_ROOT):
    profile_path = root / ".quality-engine.json"
    if not profile_path.exists():
        return {}
    try:
        parsed = json.loads(profile_path.read_text(encoding="utf-8"))
        return parsed if isinstance(parsed, dict) else {}
    except Exception as exc:
        return {"_parseError": str(exc)}


cfg = args if isinstance(args, dict) else {}
mode = cfg.get("mode", "preprod")
requested_lenses = cfg.get("lenses") or []
skip_goldfish = bool(cfg.get("skip_goldfish", False))
run_live_probe = cfg.get("run_live_probe") is True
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
ALLOWED_LENSES = set(MODE_LENSES["preprod"])


def validate_requested_lenses(lenses):
    if not isinstance(lenses, list):
        raise ValueError("lenses must be a list of allowed lens names")
    validated = []
    for lens in lenses:
        if not isinstance(lens, str) or lens not in ALLOWED_LENSES:
            raise ValueError(f"Unsupported or invalid lens name: {lens!r}")
        validated.append(lens)
    return validated


active_lenses = (
    validate_requested_lenses(requested_lenses)
    if mode == "targeted" and requested_lenses
    else MODE_LENSES.get(mode, MODE_LENSES["preprod"])
)


def run_cmd(cmd_list, timeout_sec=120, max_stdout=12000):
    try:
        proc = subprocess.run(
            cmd_list,
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=timeout_sec,
        )
        stdout = proc.stdout if max_stdout is None else proc.stdout[:max_stdout]
        return {
            "cmd": " ".join(cmd_list),
            "code": proc.returncode,
            "stdout": stdout,
            "stderr": proc.stderr[:2000],
        }
    except subprocess.TimeoutExpired:
        return {"cmd": " ".join(cmd_list), "code": -1, "stdout": "", "stderr": f"Timed out after {timeout_sec}s"}
    except Exception as exc:
        return {"cmd": " ".join(cmd_list), "code": -1, "stdout": "", "stderr": str(exc)}


def parse_json_output(raw_result):
    raw_text = (raw_result.get("stdout") or "").strip()
    if not raw_text:
        return {"parseError": raw_result.get("stderr") or "empty stdout"}
    try:
        return json.loads(raw_text)
    except Exception as exc:
        return {"parseError": str(exc)}


# ---------------------------------------------------------------------------
# Phase 0 : Knowledge Graph & Formal OWL/SHACL Gate
# ---------------------------------------------------------------------------
phase("Phase 0 — Knowledge Graph & Formal OWL/SHACL Gate")

profile = load_profile(REPO_ROOT)
raw_know_dir = profile.get("knowledgeDir", "graphify-out")
if not isinstance(raw_know_dir, str) or not raw_know_dir.strip():
    raw_know_dir = "graphify-out"
safe_knowledge_dir = resolve_within_root(raw_know_dir, REPO_ROOT)
if safe_knowledge_dir == REPO_ROOT:
    raise ValueError("Invalid knowledgeDir: must be a subdirectory inside repository root")

knowledge_raw = run_cmd(
    ["node", str(KNOWLEDGE_SCRIPT), "ensure", "--root", str(REPO_ROOT), "--json"],
    timeout_sec=180,
    max_stdout=None,
)
knowledge_proc_code = knowledge_raw.get("code", -1)
knowledge_data = parse_json_output(knowledge_raw)
first_line_brief = knowledge_data.get("firstLineBrief", "")
if not first_line_brief and knowledge_proc_code == 0:
    brief_path = safe_knowledge_dir / "FIRST_LINE_BRIEF.md"
    if brief_path.exists():
        try:
            first_line_brief = brief_path.read_text(encoding="utf-8")[:6000]
        except OSError:
            first_line_brief = ""

ontology_report = knowledge_data.get("ontologyReport") or {}
owl_consistency = ontology_report.get("owlConsistency") or {}
shacl_report = ontology_report.get("shacl") or {}
owl_consistent = (owl_consistency.get("consistent") is True) if "consistent" in owl_consistency else None
shacl_violations = shacl_report.get("violations") or []
shacl_warnings = shacl_report.get("warnings") or []
canonical_hash = knowledge_data.get("canonicalHash", "")

knowledge_summary = {
    "ok": knowledge_data.get("ok"),
    "procCode": knowledge_proc_code,
    "cacheStatus": knowledge_data.get("cacheStatus", "UNKNOWN"),
    "canonicalHash": canonical_hash,
    "graphSummary": knowledge_data.get("graphSummary") or {},
    "owlConsistency": owl_consistency,
    "shaclStatus": shacl_report.get("status", "UNKNOWN"),
    "shaclViolationCount": len(shacl_violations),
    "shaclWarningCount": len(shacl_warnings),
    "shaclViolations": shacl_violations[:30],
    "shaclWarnings": shacl_warnings[:30],
    "shaclShapeStats": shacl_report.get("shapeStats") or [],
    "repairs": (ontology_report.get("repairs") or [])[:20],
    "semanticDrift": ontology_report.get("semanticDrift") or {},
}
if knowledge_data.get("parseError"):
    knowledge_summary["error"] = knowledge_data["parseError"]

log(
    f"Phase 0 complete (code={knowledge_proc_code}, cache={knowledge_summary['cacheStatus']}, "
    f"owlConsistent={owl_consistent}, shaclViolations={len(shacl_violations)})."
)

# ---------------------------------------------------------------------------
# Phase 1 : Targeted Project Profile & Supplemental Probes (Read-Only)
# ---------------------------------------------------------------------------
phase("Phase 1 — Project Profile & Supplemental Probes")

probe_outputs = {
    "mode": mode,
    "profile": profile,
    "knowledgeGate": knowledge_summary,
}

if mode == "architecture":
    probe_outputs["duplicates"] = run_cmd(["node", str(AST_DIR / "duplicates.mjs"), "--root", str(REPO_ROOT)], max_stdout=4000)
    probe_outputs["dataWrites"] = run_cmd(["node", str(AST_DIR / "data-writes.mjs"), "--root", str(REPO_ROOT)], max_stdout=4000)

live_probe_cmd = profile.get("liveProbe")
if run_live_probe and isinstance(live_probe_cmd, str) and live_probe_cmd.strip() and mode == "preprod":
    try:
        probe_outputs["liveProbe"] = run_cmd(shlex.split(live_probe_cmd), timeout_sec=180, max_stdout=4000)
    except ValueError as exc:
        probe_outputs["liveProbe"] = {"cmd": live_probe_cmd, "code": -1, "stderr": f"Invalid liveProbe quoting: {exc}"}

probe_json = json.dumps(probe_outputs, ensure_ascii=False, indent=2)
log(f"Phase 1 complete (lenses: {', '.join(active_lenses)}).")

# ---------------------------------------------------------------------------
# Phase 2 : Parallel Domain Lens Audits (Compact Per-Lens Subgraph Context)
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
    lens_file = resolve_within_root(f"{name}.md", LENSES_DIR)
    if not lens_file.exists():
        continue
    lens_raw = run_cmd(
        ["node", str(KNOWLEDGE_SCRIPT), "lens-context", "--root", str(REPO_ROOT), "--lens", name, "--json"],
        timeout_sec=120,
        max_stdout=None,
    )
    lens_ctx = parse_json_output(lens_raw)
    compact_ctx = {
        "lens": lens_ctx.get("lens", name),
        "canonicalHash": lens_ctx.get("canonicalHash", canonical_hash),
        "priorityFiles": lens_ctx.get("priorityFiles") or [],
        "relevantCommunities": lens_ctx.get("relevantCommunities") or [],
        "owlClashes": lens_ctx.get("owlClashes") or [],
        "shaclFindings": lens_ctx.get("shaclFindings") or [],
        "markdownBrief": lens_ctx.get("markdownBrief", ""),
    }
    if lens_ctx.get("parseError"):
        compact_ctx["error"] = lens_ctx["parseError"]
    lens_tasks.append((name, lens_file.read_text(encoding="utf-8"), json.dumps(compact_ctx, ensure_ascii=False, indent=2)))

live_probe_note = ""
if "liveProbe" in probe_outputs:
    live_probe_note = f"\n\n=== LIVE PROBE ===\n{json.dumps(probe_outputs['liveProbe'], ensure_ascii=False, indent=2)}"

domain_results = await parallel(
    lens_tasks,
    lambda item: agent(
        prompt=(
            f"You are a senior auditor for lens `{item[0]}`.\n\n"
            f"=== FIRST-LINE BRIEF ===\n{first_line_brief}\n\n"
            f"=== LENS CHECKLIST ===\n{item[1]}\n\n"
            f"=== LENS SUBGRAPH & SHACL CONTEXT ===\n{item[2]}"
            f"{live_probe_note}\n\n"
            "STRICT RULES:\n"
            "- Read-only: never modify files or create accounts.\n"
            "- Inspect priority files and SHACL/OWL findings first before broad scanning.\n"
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
                f"=== FIRST-LINE BRIEF ===\n{first_line_brief}\n\n"
                f"=== KNOWLEDGE GATE & PROBES ===\n{probe_json}\n\n"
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

formal_gate_blocked = (
    (owl_consistent is not True)
    or (len(shacl_violations) > 0)
    or (knowledge_proc_code != 0)
    or (knowledge_data.get("ok") is False)
)
template_text = TEMPLATE_PATH.read_text(encoding="utf-8")
final_report = await agent(
    prompt=(
        "You are the final Audit Controller (Elephant role — synthesis & arbitration).\n"
        "1. Keep ONLY factually confirmed P0/P1 blockers (exclude rejected false positives, include Goldfish blind spots).\n"
        "2. Set Verdict = GO ONLY if ALL three hold: 0 confirmed P0 blockers, 0 critical SHACL `sh:Violation`, AND 0 OWL inconsistency (and Phase 0 succeeded with exit code 0); otherwise NO-GO.\n"
        f"   Observed formal gate status: procCode={knowledge_proc_code}, owlConsistent={owl_consistent}, shaclViolationCount={len(shacl_violations)}, "
        f"formalGateBlocked={formal_gate_blocked}, canonicalHash={canonical_hash}.\n"
        "3. Explicitly separate confirmed technical blockers from `human_tradeoffs`.\n"
        "4. Include the Formal Graph/OWL/SHACL Gate and Canonical SHA-256 rows from the template.\n\n"
        f"=== TEMPLATE ===\n{template_text}\n\n"
        f"=== FIRST-LINE BRIEF ===\n{first_line_brief}\n\n"
        f"=== KNOWLEDGE GATE & PROBES ===\n{probe_json}\n\n"
        f"=== DOMAIN RESULTS ===\n{json.dumps(domain_results, ensure_ascii=False, indent=2)}\n\n"
        f"=== GOLDFISH COUNTER-REVIEW ===\n{json.dumps(goldfish_results, ensure_ascii=False, indent=2)}\n"
    ),
    schema={"type": "string"},
    role="Audit Controller",
    type_name="self",
    model=model_tier,
)

if output_path:
    dest = resolve_within_root(output_path, REPO_ROOT)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(final_report, encoding="utf-8")

print(final_report)
