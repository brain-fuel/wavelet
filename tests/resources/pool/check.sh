#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
wvl=${1:-wvl}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
pool=stdlib/resources/pool.rs.wvl
d=tests/resources/pool
"$wvl" format --check "$pool" "$d"
"$wvl" spec check "$d/pool.lawspec"
"$wvl" spec generate "$d/pool.lawspec" --target wavelet -o "$work/model.rs.wvl"
test "$("$wvl" exec PoolSmoke.main "$pool" "$d/main.rs.wvl")" = 42
sample() {
    "$wvl" spec test "$d/pool.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$1" --count 512 --seed 42
}
sample "$pool"
reject() {
    local input="$d/invalid/$1.rs.wvl"
    local module
    module=$(awk 'NR==1 {print $2}' "$input")
    if "$wvl" exec "$module.main" "$pool" "$input" > "$work/log" 2>&1; then
        echo "Unexpectedly accepted $input" >&2
        exit 1
    fi
    grep -F "$2" "$work/log"
}
reject duplicate "duplicate linear use"
reject alias "duplicate linear use"
reject abandoned "unconsumed linear values"
reject unwrapped "invalid consume"
reject forged "unknown value"
sed 's/if n == g/if n > 0/' "$pool" > "$work/mutant.rs.wvl"
if sample "$work/mutant.rs.wvl" > "$work/log" 2>&1; then
    echo "Generation mutant passed" >&2
    exit 1
fi
grep -F 'failed law An old generation cannot release the replacement holder' "$work/log"
