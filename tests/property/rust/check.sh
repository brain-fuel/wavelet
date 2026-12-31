#!/bin/sh
# Set WVL_CHECK to additionally exercise a compiled, passing Wavelet law.
set -eu
base=$(cd "$(dirname "$0")/../../.." && pwd)
wvl=${WVL:-wvl}
source=$base/tools/property/rust.rs.wvl
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/src"
"$wvl" run --entry RustHegel.manifest "$source" > "$work/Cargo.toml"
"$wvl" run --entry RustHegel.main "$source" > "$work/src/main.rs"
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-"$work/target"}
cargo build --quiet --manifest-path "$work/Cargo.toml"
runner=$CARGO_TARGET_DIR/debug/wavelet-hegel
if [ -n "${WVL_CHECK:-}" ]; then
    "$runner"
fi

export WVL_CHECK="$work/check case"
export WVL_SEED=42 WVL_COUNT=32
cat > "$WVL_CHECK" <<'CHECK'
#!/bin/sh
test "$WVL_CASE" -ge -2147483648 && test "$WVL_CASE" -le 2147483647 || exit 3
echo "$WVL_CASE" >> "$TRACE"
case "$SCENARIO" in
    positive) test "$WVL_CASE" -ge 0 || exit 2 ;;
    threshold) test "$WVL_CASE" -lt 7 || exit 1 ;;
    discard) exit 2 ;;
    broken) exit 4 ;;
    *) exit 3 ;;
esac
CHECK
chmod +x "$WVL_CHECK"

run() {
    export SCENARIO=$1 TRACE=$work/$1.log
    : > "$TRACE"
    status=0
    "$runner" > "$work/out" 2>&1 || status=$?
    if [ "$status" != "$2" ]; then
        cat "$work/out" >&2
        exit 1
    fi
    grep '^hegel ' "$work/out"
    if [ "$status" != 1 ]; then
        if grep -q 'hegel falsified' "$work/out"; then exit 1; fi
    fi
}

run positive 0
grep -Eq 'passed=32 discarded=[1-9][0-9]* seed=42' "$work/out"
cp "$TRACE" "$work/initial"
run positive 0
cmp "$TRACE" "$work/initial"
run threshold 1
grep -q 'hegel falsified seed=42 WVL_CASE=7$' "$work/out"
grep -qx 7 "$TRACE"
# Ensure the counterexample was reduced from a larger failing value.
awk '$1 > 7 { found = 1 } END { exit !found }' "$TRACE"
run discard 3
test -s "$TRACE"
run broken 3
test "$(wc -l < "$TRACE")" -eq 1
export WVL_COUNT=0
run positive 3
grep -q WVL_COUNT "$work/out"
test ! -s "$TRACE"
export WVL_COUNT=32 WVL_SEED=oops
run positive 3
grep -q WVL_SEED "$work/out"
test ! -s "$TRACE"
export WVL_SEED=42 WVL_CHECK="$work/missing.mjs"
run positive 3
grep -q 'no checker' "$work/out"
test ! -s "$TRACE"
