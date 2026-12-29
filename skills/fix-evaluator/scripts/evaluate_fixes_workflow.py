"""
Independent Fix Evaluator (Antigravity `run_workflow`).

Combines Knowledge Graph blast-radius + formal OWL/SHACL verification,
Goldfish zero-memory verification (`egm-drift-report` + `receiving-code-review`),
and deterministic test execution to verify whether reported fixes actually hold.
"""

import json
import pathlib
import shlex
import subprocess

REPO_ROOT = (pathlib.Path(WORKSPACES[0]) if WORKSPACES else pathlib.Path.cwd()).resolve()
SKILL_DIR = pathlib.Path(__file__).resolve().parent.parent
SKILL_PARENT = SKILL_DIR.parent
EXTRACT_SCRIPT = SKILL_DIR / "scripts" / "extract_audit_items.mjs"
KNOWLEDGE_SCRIPT = SKILL_PARENT / "knowledge-graph" / "scripts" / "qe_knowledge.mjs"


def resolve_within_root(raw_path, root=REPO_ROOT):
    dest = pathlib.Path(raw_path)
    if not dest.is_absolute():
        dest = root / dest
    resolved = dest.resolve()
    try:
        resolved.relative_to(root.resolve())
    except ValueError as exc:
        raise ValueError(f"Path escapes repository root: {raw_path}") from exc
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
report_path = cfg.get("report_path", "")
base_sha = cfg.get("base_sha") or ""
head_sha = cfg.get("head_sha") or "HEAD"
model_tier = cfg.get("model", "inherit")
output_path = cfg.get("output_path")
run_custom_tests = cfg.get("run_custom_tests") is True

phase("Phase 1 — Extract Audit Items, Blast-Radius Graph/SHACL & Project Gates")

profile = load_profile(REPO_ROOT)
if isinstance(profile.get("knowledgeDir"), str) and profile["knowledgeDir"].strip():
    safe_know = resolve_within_root(profile["knowledgeDir"], REPO_ROOT)
    if safe_know == REPO_ROOT:
        raise ValueError("Invalid knowledgeDir: must be a subdirectory inside repository root")

cmd = ["node", str(EXTRACT_SCRIPT), "--root", str(REPO_ROOT), "--json"]
if report_path:
    safe_report = resolve_within_root(report_path, REPO_ROOT)
    cmd.extend(["--report", str(safe_report)])
if base_sha:
    cmd.extend(["--base", base_sha, "--head", head_sha])

try:
    extract_proc = subprocess.run(cmd, cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=180)
    if extract_proc.returncode != 0:
        context_json = json.dumps({
            "ok": False,
            "exitCode": extract_proc.returncode,
            "error": "extract_audit_items failed",
            "stderr": extract_proc.stderr[:2000],
        })
    else:
        context_json = extract_proc.stdout.strip() or json.dumps({"ok": False, "error": "extract_audit_items returned empty stdout"})
except subprocess.TimeoutExpired:
    context_json = json.dumps({"ok": False, "error": "extract_audit_items timed out after 180s"})
except Exception as exc:
    context_json = json.dumps({"ok": False, "error": str(exc)})

blast_cmd = ["node", str(KNOWLEDGE_SCRIPT), "blast-radius", "--root", str(REPO_ROOT)]
if base_sha:
    blast_cmd.extend(["--base", base_sha, "--head", head_sha])
blast_cmd.append("--json")

try:
    blast_proc = subprocess.run(blast_cmd, cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=180)
    blast_raw = blast_proc.stdout.strip()
    if blast_proc.returncode != 0:
        blast_data = {
            "ok": False,
            "exitCode": blast_proc.returncode,
            "error": "qe_knowledge blast-radius failed",
            "stderr": blast_proc.stderr[:2000],
        }
    elif not blast_raw:
        blast_data = {"ok": False, "error": "qe_knowledge blast-radius returned empty stdout", "stderr": blast_proc.stderr[:1000]}
    else:
        try:
            blast_data = json.loads(blast_raw)
        except Exception as exc:
            blast_data = {"ok": False, "parseError": str(exc), "stderr": blast_proc.stderr[:1000]}
except subprocess.TimeoutExpired:
    blast_data = {"ok": False, "error": "blast-radius timed out after 180s"}
except Exception as exc:
    blast_data = {"ok": False, "error": str(exc)}
blast_json = json.dumps(blast_data, ensure_ascii=False, indent=2)

test_results = []
if run_custom_tests and isinstance(profile.get("customTests"), list):
    for test_cmd in profile["customTests"]:
        if isinstance(test_cmd, list) and test_cmd and all(isinstance(t, str) and t for t in test_cmd):
            argv = test_cmd
        elif isinstance(test_cmd, str) and test_cmd.strip():
            try:
                argv = shlex.split(test_cmd)
            except ValueError as exc:
                test_results.append({"cmd": test_cmd, "code": -1, "tail": f"Invalid customTest quoting: {exc}"})
                continue
        else:
            test_results.append({"cmd": test_cmd, "code": -1, "tail": "Invalid customTest: expected non-empty string or argv list"})
            continue
        try:
            proc = subprocess.run(
                argv,
                shell=False,
                cwd=str(REPO_ROOT),
                capture_output=True,
                text=True,
                timeout=180,
            )
            test_results.append({"cmd": test_cmd, "code": proc.returncode, "tail": (proc.stdout + "\n" + proc.stderr)[-1500:]})
        except subprocess.TimeoutExpired:
            test_results.append({"cmd": test_cmd, "code": -1, "tail": "Command timed out after 180s"})
        except Exception as exc:
            test_results.append({"cmd": test_cmd, "code": -1, "tail": str(exc)})

phase("Phase 2 — Zero-Memory Goldfish Fix Verification")

VERIFIER_SCHEMA = {
    "type": "object",
    "properties": {
        "role": {"type": "string"},
        "resolved": {"type": "array", "items": {"type": "string"}},
        "partial_or_workaround": {"type": "array", "items": {"type": "string"}},
        "open_or_missing": {"type": "array", "items": {"type": "string"}},
        "regressions_detected": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["role", "resolved", "partial_or_workaround", "open_or_missing", "regressions_detected"],
}

VERIFIERS = [
    (
        "Goldfish Claim-vs-Code Verifier",
        "Inspect every extracted audit item, affected SHACL finding, and modified file directly on disk. Verify root-cause fixes (never trust summaries, guard deletions, or empty try/catch silencers).",
    ),
    (
        "Goldfish Regression & Spec-Drift Hunter",
        "Inspect the blast-radius subgraph, diff, and touched boundaries (DB rules, transactions, API schemas, client/server parity, OWL/SHACL constraints) for regressions, skipped assertions, or spec drift.",
    ),
]

results = await parallel(
    VERIFIERS,
    lambda v: agent(
        prompt=(
            f"You are a stateless Goldfish verifier (zero prior chat history): {v[0]}.\n"
            f"Mission: {v[1]}\n\n"
            f"=== AUDIT & DIFF CONTEXT ===\n{context_json}\n\n"
            f"=== BLAST-RADIUS SUBGRAPH & SHACL/OWL FINDINGS ===\n{blast_json}\n\n"
            f"=== EXECUTED TEST RESULTS ===\n{json.dumps(test_results, ensure_ascii=False, indent=2)}\n\n"
            "Read-only. Cite exact `path:line` evidence for every item."
        ),
        schema=VERIFIER_SCHEMA,
        role=v[0],
        type_name="research",
        model=model_tier,
    ),
)

phase("Phase 3 — Compile Fix Closure Matrix & Verdict")

final_eval = await agent(
    prompt=(
        "Compile a strict Fix Verification Report in Markdown:\n"
        "- Matrix classifying every item as `RESOLVED`, `PARTIAL / WORKAROUND`, `REGRESSION`, or `OPEN` with `path:line` proof.\n"
        "- Summary of knowledge-graph blast radius, canonical SHA-256 hash, affected SHACL/OWL findings, and executed tests/gates.\n"
        "- Updated objective Go / No-Go verdict (GO ONLY when 0 OPEN/REGRESSION P0 blockers, 0 new SHACL `sh:Violation`, AND 0 OWL clashes remain).\n\n"
        f"=== BLAST-RADIUS & SHACL/OWL GATE ===\n{blast_json}\n\n"
        f"=== VERIFIER RESULTS ===\n{json.dumps(results, ensure_ascii=False, indent=2)}\n\n"
        f"=== TEST RESULTS ===\n{json.dumps(test_results, ensure_ascii=False, indent=2)}\n"
    ),
    schema={"type": "string"},
    role="Fix Evaluation Controller",
    type_name="self",
    model=model_tier,
)

if output_path:
    dest = resolve_within_root(output_path, REPO_ROOT)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(final_eval, encoding="utf-8")

print(final_eval)
