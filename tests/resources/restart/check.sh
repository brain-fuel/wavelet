#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$PWD/.disabled"
d=tests/resources/restart
window=stdlib/resources/receipts.rs.wvl
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
"$wvl" format --check "$window" "$d"
"$wvl" spec fmt --check "$d/retention.lawspec"
sample() {
    "$wvl" spec test "$d/retention.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$1" --seed "$2" --count 512
}
sample "$window" 42
sample "$window" 7331
"$wvl" spec test "$d/retention.lawspec" --target browser \
    --bindings "$d/bindings.rs.wvl" --bindings "$window" --count 64
sed 's/row 2, 3, 6, false/row 2, 3, 6, true/' "$d/retention.lawspec" \
    > "$tmp/false.lawspec"
if "$wvl" spec test "$tmp/false.lawspec" --bindings "$d/bindings.rs.wvl" \
    --bindings "$window" --count 32 > "$tmp/reason" 2>&1; then exit 1; fi
grep -F 'failed law Only the next window of identifiers is writable / row 4: 2, 3, 6, true' "$tmp/reason"
reject() {
    sed "$1" "$window" > "$tmp/window.rs.wvl"
    if sample "$tmp/window.rs.wvl" 42 > "$tmp/reason" 2>&1; then
        echo "accepted mutation $1" >&2
        exit 1
    fi
    grep -F "failed law $2" "$tmp/reason"
}
reject 's/id > base/id >= base/' 'The retired prefix'
reject 's/completed == through - base/completed <= through - base/' 'Pruning checks'
reject 's/expected == base/expected >= base/' 'Pruning checks'
node tests/resources/restart/run.mjs "$wvl"
"$wvl" web ReceiptSearch "$window" stdlib/resources/receipt_search.rs.wvl \
    -o "$tmp/search.mjs"
node "$d/search.mjs" "$tmp/search.mjs"
