#!/bin/sh
# Supply WVL_CHECK and WVL_SHRINK for the compiled passing and x < 7 laws.
set -eu
base=$(cd "$(dirname "$0")/../../.." && pwd)
wvl=${WVL:-wvl}
source=$base/tools/property/python.rs.wvl
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
"$wvl" run --entry PythonHegel.manifest "$source" > "$work/requirements.txt"
"$wvl" run --entry PythonHegel.main "$source" > "$work/runner.py"
if [ -z "${PYTHON:-}" ] && command -v uv >/dev/null 2>&1; then
    uv venv --quiet --python '>=3.11' "$work/env"
    PYTHON=$work/env/bin/python
    uv pip install --quiet --python "$PYTHON" -r "$work/requirements.txt"
fi
python=${PYTHON:-python3}
"$python" - "$work/requirements.txt" <<'PY'
from importlib.metadata import version
from pathlib import Path
import sys
expected = Path(sys.argv[1]).read_text().strip()
assert expected == "hegeltest==" + version("hegeltest")
PY

run() {
    status=0
    "$python" "$work/runner.py" > "$work/out" 2>&1 || status=$?
    cat "$work/out"
    test "$status" = "$1"
    grep -q "$2" "$work/out"
}

export WVL_SEED=42 WVL_COUNT=100
if [ -n "${WVL_CHECK:-}" ]; then
    run 0 'hegel passed=100'
fi
if [ -n "${WVL_SHRINK:-}" ]; then
    export WVL_CHECK=$WVL_SHRINK
    run 1 'hegel falsified seed=42 WVL_CASE=7$'
fi

export WVL_CHECK="$work/check case" TRACE=$work/draws
cat > "$WVL_CHECK" <<'CHECK'
#!/bin/sh
echo "$WVL_CASE" >> "$TRACE"
test "$WVL_CASE" -ge -2147483648 && test "$WVL_CASE" -le 2147483647 || exit 3
case "$MODE" in
    filtered) test "$WVL_CASE" -ge 0 || exit 2 ;;
    failure) test "$WVL_CASE" -lt 7 || exit 1 ;;
    empty) exit 2 ;;
    error) exit 5 ;;
esac
CHECK
chmod +x "$WVL_CHECK"
export WVL_COUNT=32 MODE=filtered
run 0 'passed=32 discarded=[1-9]'
mv "$TRACE" "$work/first"
run 0 'passed=32 discarded=[1-9]'
cmp "$work/first" "$TRACE"
export MODE=failure
: > "$TRACE"
run 1 'WVL_CASE=7$'
awk '$1 > 7 { larger = 1 } $1 == 7 { shrunk = 1 }
     END { exit !(larger && shrunk) }' "$TRACE"
export MODE=empty
run 3 'hegel checker error'
export MODE=error
: > "$TRACE"
run 3 'checker exit 5'
test "$(wc -l < "$TRACE")" -eq 1
: > "$TRACE"
export WVL_COUNT=0
run 3 'WVL_COUNT'
export WVL_COUNT=10 WVL_SEED=bad
run 3 'WVL_SEED'
export WVL_SEED=42 WVL_CHECK=$work/missing.mjs
run 3 'no checker'
test ! -s "$TRACE"
