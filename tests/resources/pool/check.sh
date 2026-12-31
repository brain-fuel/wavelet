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
test "$("$wvl" run "$d/token.rs.wvl")" = 42
test "$("$wvl" exec Incarnation.main "$pool" "$d/incarnation.rs.wvl")" = 42
"$wvl" web Incarnation "$pool" "$d/incarnation.rs.wvl" -o "$work/live.mjs"
node --input-type=module - "$work/live.mjs" <<'JS'
const pool = await import(process.argv[2])
for (let i = 0; i < 512; i++) {
    if (pool.main() !== 42n) throw Error('pool identity changed')
}
JS
# A regression to caller-assigned labels would accept a foreign lease.
sed 's/Live(y), x == y/Live(y), true/' "$pool" > "$work/reused.rs.wvl"
test "$("$wvl" exec Incarnation.main "$work/reused.rs.wvl" "$d/incarnation.rs.wvl")" = 0
for target in ts go beam jvm clr wasm arm64-macos x86_64-linux; do
    if "$wvl" build --target "$target" "$d/token.rs.wvl" -o "$work/token" >"$work/log" 2>&1; then
        echo "Unexpectedly lowered ResourceId for $target" >&2
        exit 1
    fi
    grep -Fq 'unsupported signature' "$work/log"
    test ! -e "$work/token"
done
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
reject ambient "undeclared effects"
reject cast "expected ResourceId"
reject premature "requires failed"
sed 's/if n == g/if n > 0/' "$pool" > "$work/mutant.rs.wvl"
if sample "$work/mutant.rs.wvl" > "$work/log" 2>&1; then
    echo "Generation mutant passed" >&2
    exit 1
fi
grep -F 'failed law An old generation cannot release the replacement holder' "$work/log"
