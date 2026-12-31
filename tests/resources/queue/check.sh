#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled" WVL_STDLIB="$PWD/stdlib"
d=tests/resources/queue
protocol=stdlib/resources/pool_protocol.rs.wvl
pool=stdlib/resources/pool.rs.wvl
"$wvl" format --check "$d"
test "$("$wvl" exec LiveQueue.main "$protocol" "$pool" "$d/main.rs.wvl")" = 42
"$wvl" spec fmt --check "$d/queue.lawspec"
"$wvl" spec check "$d/queue.lawspec"
"$wvl" spec generate "$d/queue.lawspec" --target wavelet -o "$work/model.rs.wvl"
sample() {
    "$wvl" spec test "$d/queue.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$protocol" --bindings "$1" --count 512 --seed "$2"
}
sample "$pool" 42
sample "$pool" 7331
"$wvl" web ResourcePool "$protocol" "$pool" -o "$work/live.mjs"
sed 's/Stamps_empty()/Stamps_put(Stamps_empty(), 0, -9223372036854775806)/' \
    "$pool" > "$work/near.rs.wvl"
"$wvl" web ResourcePool "$protocol" "$work/near.rs.wvl" -o "$work/near.mjs"
node "$d/schedules.mjs" "$work/live.mjs" "$work/near.mjs"
node "$d/progress.mjs" "$work/live.mjs"
node "$d/scan.mjs" "$work/live.mjs"
mutant() {
    sed "$1" "$pool" > "$work/broken.rs.wvl"
    if sample "$work/broken.rs.wvl" 42 >"$work/log" 2>&1; then
        echo 'Accepted broken queue' >&2
        exit 1
    fi
    grep -F "failed law $2" "$work/log" || { cat "$work/log"; exit 1; }
}
mutant 's/Requests_get(xs, 0)/Requests_get(xs, Requests_len(xs) - 1)/' \
    'A full queue never lets a newcomer'
mutant 's/let kept = without(xs, id,/let kept = without(xs, -1,/' 'Withdrawing the first waiter'
mutant 's/note(next, "full")/note(s, "full")/' 'A full refusal consumes'
mutant 's/assign(next, available(next, 0))/assign(next, if State_capacity(s) == 3 \&\& stamp(s, 0) == -1 \&\& stamp(s, 2) == -1 {2} else {available(next, 0)})/' \
    'The lowest reusable slot wins'
