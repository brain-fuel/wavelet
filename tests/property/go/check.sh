#!/usr/bin/env bash
set -euo pipefail
compiler=$1
checker=${2:-${WVL_CHECK:-}}
base=$(cd "$(dirname "$0")/../../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GOWORK=off WVL_REFERENCE="$work/disabled"
cp "$base/tools/property/go.rs.wvl" "$work/"
emit() {
    "$compiler" run --entry "GoProperty.$1" "$work/go.rs.wvl" > "$work/$2"
}
emit manifest go.mod
emit sums go.sum
emit main property_test.go
emit fuzz fuzz_test.go
cd "$work"
test -z "$(gofmt -l .)"
cat > fixture <<'CHECK'
#!/bin/sh
case "$SCENARIO" in
    shrink) if [ "$WVL_CASE" -ge 17 ]; then exit 1; fi ;;
    discard) if [ "$WVL_CASE" -lt 0 ]; then exit 2; fi ;;
    vacuous) exit 2 ;;
    broken) exit 9 ;;
    *) exit 3 ;;
esac
exit 0
CHECK
chmod +x fixture
export WVL_CHECK="$work/fixture" WVL_COUNT=100 WVL_SEED=42
check() {
    go test -mod=readonly -count=1 -v "$@" .
}
reject() {
    if SCENARIO="$1" check -run '^TestWavelet$' > output 2>&1; then
        cat output >&2
        exit 1
    fi
    grep -F "$2" output || { cat output >&2; exit 1; }
}
SCENARIO=discard check
reject shrink 'Wavelet falsified WVL_CASE=17'
grep -F 'reproduction blob:' output
reject vacuous FilterTooMuch
reject broken 'checker infrastructure error'
if grep -q 'Wavelet falsified' output; then exit 1; fi
if [[ -n "$checker" ]]; then
    export WVL_CHECK="$checker"
    check
    check -parallel=1 -run '^$' -fuzz '^FuzzWavelet$' -fuzztime=16x
fi
