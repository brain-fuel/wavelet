#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp *.lawspec "$tmp/"
"$wvl" spec fmt --check "$tmp"
"$wvl" spec test "$tmp/interval.lawspec" --seed 42 --count 512
"$wvl" spec test "$tmp/envelopes.lawspec" --seed 7331 --count 512
"$wvl" spec test "$tmp/envelopes.lawspec" --target browser --count 64
"$wvl" spec generate "$tmp/envelopes.lawspec" --target wavelet \
    -o "$tmp/model.rs.wvl"
test "$("$wvl" exec EnvelopeChecks.main envelopes.rs.wvl "$tmp/model.rs.wvl")" = 42

reject() {
    sed "$1" interval.lawspec > "$tmp/reject.lawspec"
    if "$wvl" spec test "$tmp/reject.lawspec" --seed 42 --count 32 \
        > "$tmp/reason" 2>&1; then
        echo "Unexpected acceptance of $1" >&2
        exit 1
    fi
    grep -F "$2" "$tmp/reason" || { cat "$tmp/reason"; exit 1; }
}
reject 's/ordered first p/p.value/' 'expected Bool'
reject 's/ordered first p/later = p/' 'unsupported expression later'
reject 's/ordered first p/true false/' 'expected a Boolean field predicate'
reject 's/(p of type/(first of type/' 'shadows an earlier field'
reject 's/ordered first p/false/' 'no eligible inputs'
reject 's/first.value <= span.last/first.value < span.last/' 'failed law'
reject '/^type Interval/i\
outside of type Point -> Bool
s/ordered first p/outside p/' 'unsupported expression outside'
echo 'Dependent record field checks passed'
./named.sh "$wvl"
./sampling.sh "$wvl"
./engines.sh "$wvl" js browser
