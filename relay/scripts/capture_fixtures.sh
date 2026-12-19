#!/usr/bin/env bash
# Regenerates tests/fixtures/modelpin-<version>/ from that Modelpin, offline (BUILD_BRIEF 8.4).
#
# Every case starts from a fresh `modelpin init --demo` and uses the `fake` provider, except the
# setup failure (a real provider with no key) and watch (offline by design). Every provider key is
# unset first, so nothing can reach a paid API. The fixtures are Modelpin's own output: never edit
# them by hand; rerun this script instead.
#
# Usage, from relay/: bash scripts/capture_fixtures.sh [VERSION [MODELPIN]]
#   VERSION   the Modelpin version to record (default 0.5.3, the dev extra's pin)
#   MODELPIN  that version's modelpin command (default: $MODELPIN_BIN, else relay/.venv's)
# For example: bash scripts/capture_fixtures.sh 0.5.8 /path/to/venv-058/bin/modelpin
set -euo pipefail

relay_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
wanted="${1:-0.5.3}"
[[ "$wanted" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "VERSION must look like 0.5.3, found: $wanted" >&2; exit 2; }
out="$relay_dir/tests/fixtures/modelpin-$wanted"

if [ -x "$relay_dir/.venv/Scripts/modelpin" ]; then bin="$relay_dir/.venv/Scripts"; else bin="$relay_dir/.venv/bin"; fi
modelpin="${2:-${MODELPIN_BIN:-$bin/modelpin}}"
# The small JSON edits below run on the Python beside that modelpin when there is one.
if [ -x "$(dirname "$modelpin")/python" ]; then python="$(dirname "$modelpin")/python"; else python="$bin/python"; fi
[ -x "$modelpin" ] || { echo "No modelpin at $modelpin. Run: pip install -e '.[dev]', or pass MODELPIN" >&2; exit 1; }
version="$("$modelpin" version)"
[ "$version" = "modelpin $wanted" ] || { echo "Expected modelpin $wanted, found: $version" >&2; exit 1; }

# No key may reach a paid API, and output files are UTF-8 on every OS.
unset OPENAI_API_KEY ANTHROPIC_API_KEY GEMINI_API_KEY GOOGLE_API_KEY GROQ_API_KEY OPENROUTER_API_KEY \
  TOGETHER_API_KEY CEREBRAS_API_KEY GOOGLE_CLOUD_PROJECT GOOGLE_APPLICATION_CREDENTIALS \
  GOOGLE_GENAI_USE_VERTEXAI ANTHROPIC_VERTEX_PROJECT_ID
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8 COLUMNS=120 NO_COLOR=1

work="$(mktemp -d "${TMPDIR:-/tmp}/modelpin-fixtures.XXXXXX")"
cleanup() { case "$work" in */modelpin-fixtures.*) rm -rf -- "$work" ;; esac; }
trap cleanup EXIT

case "$out" in
  */relay/tests/fixtures/modelpin-[0-9]*.[0-9]*.[0-9]*) [ -d "$out" ] && rm -rf -- "$out" ;;
  *) echo "Unexpected fixture path: $out" >&2; exit 1 ;;
esac
mkdir -p "$out"

# A fresh copy of Modelpin's offline demo for one case; prints its folder.
fresh_demo() {
  local dir="$work/$1"
  mkdir -p "$dir"
  (cd "$dir" && "$modelpin" init --demo . >/dev/null)
  printf '%s' "$dir/modelpin-demo"
}

# Records one Modelpin command: exit code, stdout, stderr, the inputs and the store it wrote.
record() {
  local name="$1" dir="$2"; shift 2
  local dest="$out/$name" code=0
  mkdir -p "$dest/input"
  (cd "$dir" && "$modelpin" "$@" >"$dest/stdout.txt" 2>"$dest/stderr.txt") || code=$?
  printf '%s\n' "$code" >"$dest/exit_code.txt"
  printf 'modelpin %s\n' "$*" >"$dest/command.txt"
  cp "$dir/modelpin.yaml" "$dest/input/"
  [ -d "$dir/scenarios" ] && cp -r "$dir/scenarios" "$dest/input/"
  if [ -d "$dir/.modelpin" ]; then
    cp -r "$dir/.modelpin" "$dest/store"
    # Modelpin's own .gitignore ignores everything but baselines; keep it under another name so git
    # tracks the whole fixture.
    [ -f "$dest/store/.gitignore" ] && mv "$dest/store/.gitignore" "$dest/store/dot-gitignore"
  fi
  printf '%-16s exit %s\n' "$name" "$code"
}

baseline() { (cd "$1" && "$modelpin" baseline --fixtures traces.json >/dev/null 2>&1); }

# Changes one scenario file in place with a small Python edit.
edit_scenario() {
  "$python" - "$1" "$2" <<'PY'
import json, sys
path, change = sys.argv[1], sys.argv[2]
s = json.load(open(path, encoding="utf-8"))
if change == "match-superset":
    s["match"] = "superset"
elif change == "edit-message":
    s["input"]["messages"][-1]["content"] += " Thanks."
else:
    raise SystemExit(f"unknown change {change}")
open(path, "w", encoding="utf-8", newline="\n").write(json.dumps(s, indent=2) + "\n")
PY
}

# 1. Regression: demo-model-v2 changes two scenarios (exit 1).
d="$(fresh_demo regression)"; baseline "$d"
cp "$d/traces.json" "$out/demo-traces.json"   # the fake provider's input, shared by every demo case
record regression "$d" check --to demo-model-v2 --fixtures traces.json

# 2. Clean: the baseline model against itself (exit 0).
d="$(fresh_demo clean)"; baseline "$d"
record clean "$d" check --to demo-model-v1 --fixtures traces.json

# 3. Match override: refund_request declares "match": "superset" after the baseline (observed).
d="$(fresh_demo match-override)"; baseline "$d"
edit_scenario "$d/scenarios/refund_request.json" match-superset
record match-override "$d" check --to demo-model-v2 --fixtures traces.json

# 4. Edited scenarios: both scenarios that regress are edited after the baseline, so neither is
#    compared and the run exits 0 on what is left (Appendix A.2).
d="$(fresh_demo edited-scenario)"; baseline "$d"
edit_scenario "$d/scenarios/refund_request.json" edit-message
edit_scenario "$d/scenarios/angry_customer.json" edit-message
record edited-scenario "$d" check --to demo-model-v2 --fixtures traces.json

# 5. No baseline: nothing can be compared (exit 3).
d="$(fresh_demo no-baseline)"
record no-baseline "$d" check --to demo-model-v2 --fixtures traces.json

# 6. Missing trace: the fake provider has no trace for demo-model-v3 (exit 3).
d="$(fresh_demo missing-trace)"; baseline "$d"
record missing-trace "$d" check --to demo-model-v3 --fixtures traces.json

# 7. Usage error: --to is missing (exit 2, the CLI framework's code).
d="$(fresh_demo usage-error)"; baseline "$d"
record usage-error "$d" check --fixtures traces.json

# 8. Setup failure: a real provider with no key (exit 4).
d="$(fresh_demo setup-failure)"; baseline "$d"
record setup-failure "$d" check --to demo-model-v2 --provider openai

# 9. Watch: real registry ids with a real provider declared; offline (observed).
d="$work/watch"; mkdir -p "$d/scenarios"
cat >"$d/modelpin.yaml" <<'YAML'
models:
  - gpt-5.4-nano-2026-03-17
  - claude-sonnet-4-5-20250929
  - gpt-6-luna
scenarios_dir: scenarios
providers:
  - openai
runs: 5
YAML
record watch "$d" watch --json

# Modelpin writes CRLF on Windows and LF elsewhere. Line endings only: make every text file LF, so a
# rerun on any OS gives the same bytes (git stores these files with LF too, see .gitattributes).
"$python" - "$out" <<'PY'
import sys
from pathlib import Path
for path in Path(sys.argv[1]).rglob("*"):
    if path.is_file():
        data = path.read_bytes()
        if b"\r\n" in data:
            path.write_bytes(data.replace(b"\r\n", b"\n"))
PY

"$python" - "$out" "$version" <<'PY'
import json, platform, sys
from datetime import datetime, timezone
from pathlib import Path
out, version = Path(sys.argv[1]), sys.argv[2]
cases = {}
for case in sorted(p for p in out.iterdir() if p.is_dir()):
    cases[case.name] = {
        "command": (case / "command.txt").read_text(encoding="utf-8").strip(),
        "exit_code": int((case / "exit_code.txt").read_text(encoding="utf-8")),
    }
manifest = {
    "modelpin": version,
    "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platform": platform.system(),
    "python": platform.python_version(),
    "generator": "relay/scripts/capture_fixtures.sh",
    "cases": cases,
}
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")
PY
