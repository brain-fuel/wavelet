#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export WVL_REFERENCE="$tmp/disabled" WVL_STDLIB="$PWD/stdlib"
pool=(stdlib/resources/pool_protocol.rs.wvl stdlib/resources/pool.rs.wvl)
d=tests/resources/tasks
test "$("$wvl" exec TaskChecks.main "${pool[@]}" "$d/main.rs.wvl")" = 42
reject() {
    cat > "$tmp/bad.rs.wvl" <<WVL
module Bad
import ResourcePool (Owner,Task,Lease,complete,settle,claimTask)
export main
$2
fn main()->Int {42}
WVL
    if "$wvl" web Bad "${pool[@]}" "$tmp/bad.rs.wvl" -o "$tmp/bad.mjs" \
        > "$tmp/log" 2>&1; then
        echo "Expected rejection for $1" >&2
        exit 1
    fi
    grep -F "$1" "$tmp/log" || { cat "$tmp/log"; exit 1; }
    test ! -e "$tmp/bad.mjs"
}
reject 'duplicate linear use' 'fn twice(o:Owner,t:Task)->Owner {
    complete(complete(o,t,true),t,true)
}'
reject 'unconsumed linear values' 'fn forget(o:Owner,t:Task)->Owner {o}'
reject 'branches consume different linear values' 'fn leak(o:Owner,t:Task,ok:Bool)->Owner {
    if ok { complete(o,t,true) } else { o }
}'
reject 'expected' 'fn alias(o:Owner,t:Lease)->Owner {complete(o,t,true)}'
reject 'expected' 'fn copy(o:Owner,t:Task)->Owner {settle(o,t,false)}'
reject 'borrowed, mutable or linear field' 'struct Store { saved:Task }'
reject 'unknown value' 'fn forge()->Task {Task(7)}'
echo 'Task completion and ownership rejections passed'
"$wvl" spec fmt --check "$d/completion.lawspec"
sample() {
    "$wvl" spec test "$d/completion.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$1" --count 512 --seed 42
}
sample "${pool[0]}"
sed 's/assigned == task/true/' "${pool[0]}" > "$tmp/loose.rs.wvl"
if sample "$tmp/loose.rs.wvl" > "$tmp/log" 2>&1; then
    echo 'Accepted a copied receipt after task assignment' >&2
    exit 1
fi
grep -F 'failed law Only the holder' "$tmp/log"
"$wvl" web ResourcePool "${pool[@]}" -o "$tmp/pool.mjs"
node "$d/boundary.mjs" "$tmp/pool.mjs"
