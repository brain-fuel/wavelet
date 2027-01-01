#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$PWD/.disabled"
d=tests/resources/restart
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
command -v z3 >/dev/null
cp "$d/proof.cjs" "$tmp"
cp stdlib/resources/{receipts,receipt_search}.rs.wvl "$tmp/"
cd "$tmp"
npm install --ignore-scripts --prefix "$tmp" --no-save --no-fund --no-audit acorn@8.15.0
compile() {
    rm -f "$tmp/search.mjs"
    "$wvl" web ReceiptSearch "$1" "$2" -o search.mjs
}
compile receipts.rs.wvl receipt_search.rs.wvl
node proof.cjs search.mjs
reject() {
    sed "$1" receipt_search.rs.wvl > mutant.rs.wvl
    compile receipts.rs.wvl mutant.rs.wvl
    if node proof.cjs search.mjs > log 2>&1; then exit 1; fi
    grep -F "Error: counterexample: $2" log || { cat log; exit 1; }
}
reject 's/high - (high - low) \/ 2/(high + low) \/ 2/' 'search singleton'
reject 's/count(base, probe)/count(low, probe)/' 'search advances'
reject 's/search(base, probe, high/search(base, low, high/' 'search advances'
reject 's/probe - 1/probe/' 'search retreats'
sed 's/capacity > top - base/capacity > top/' receipts.rs.wvl > mutant.rs.wvl
compile mutant.rs.wvl receipt_search.rs.wvl
if node proof.cjs search.mjs >log 2>&1; then exit 1; fi
grep -F 'Error: counterexample: saturating receipt limit' log
echo 'Receipt search counterexample controls passed'
# Absence of a solver result can never count as evidence.
printf '#!/bin/sh\ncat >/dev/null\nprintf "sat\\nunknown\\n"\n' > z3
chmod +x z3
if PATH="$tmp:$PATH" node proof.cjs search.mjs > log 2>&1; then exit 1; fi
grep -q 'inconsistent or unknown' log
echo 'Unknown solver response rejected'
