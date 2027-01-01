#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export WVL_REFERENCE="$tmp/disabled" WVL_STDLIB="$PWD/stdlib"
d=tests/resources/workers
"$wvl" format --check stdlib/node/workers.rs.wvl stdlib/resources/delivery_gate.rs.wvl
"$wvl" run stdlib/node/workers.rs.wvl >"$tmp/workers.mjs"
"$wvl" web DeliveryGate stdlib/resources/delivery_gate.rs.wvl -o "$tmp/gate.mjs"
policy=stdlib/resources/worker_grants.rs.wvl
"$wvl" format --check "$policy" "$d/bindings.rs.wvl"
"$wvl" spec fmt --check "$d/grants.lawspec"
"$wvl" spec check "$d/grants.lawspec"
"$wvl" spec test "$d/grants.lawspec" --bindings "$d/bindings.rs.wvl" \
    --bindings "$policy" --count 512 --seed 42
"$wvl" web WorkerGrants "$policy" -o "$tmp/grants.mjs"
"$wvl" exec NodeWorkers.workerSource stdlib/node/workers.rs.wvl >"$tmp/source.mjs"
node "$d/sources.mjs" "$tmp/workers.mjs"
node "$d/lifetime.mjs" "$tmp/workers.mjs"
"$wvl" web ResourcePool stdlib/resources/pool_protocol.rs.wvl \
    stdlib/resources/pool.rs.wvl -o "$tmp/pool.mjs"
# Interpose only the timing of an actual request, keeping authorization
# and the route captured in the supervisor listener intact.
sed -e 's/msg => answer(msg,jobs,route,grants)/msg => globalThis.capture(msg, m => answer(m,jobs,route,grants))/' \
    -e 's/notice(gate.acknowledge())/notice(gate.acknowledge()); globalThis.ack?.()/' \
    "$tmp/workers.mjs" >"$tmp/delayed.mjs"
node "$d/routes.mjs" "$tmp/delayed.mjs"
refuse() {
    sed "$2" "$tmp/delayed.mjs" >"$tmp/leak.mjs"
    if node "$d/routes.mjs" "$tmp/leak.mjs" "$1" >"$tmp/log" 2>&1; then
        echo "Worker grant mutant survived $1" >&2
        exit 1
    fi
    grep -Fq "$3" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
}
refuse reuse 's/current.generation, current.deadline/route.generation, current.deadline/' \
    'read from stale generation'
refuse ack 's/current.phase === gate.initial()/true/' 'read after acknowledgement'
refuse abort 's/current.phase === gate.initial() .*aborted,/true,/' 'read after abort'
refuse timeout 's/current.deadline, now()/0n, now()/' 'read after deadline'
echo 'Grant negative controls passed'
node "$d/queue.mjs" "$tmp/workers.mjs"
node "$d/cancel.mjs" "$tmp/workers.mjs"
reject() {
    node "$d/mutation.mjs" "$tmp/workers.mjs" "$1"
    sed "$2" "$tmp/workers.mjs" >"$tmp/mutant.mjs"
    if node "$d/mutation.mjs" "$tmp/mutant.mjs" "$1" >"$tmp/log" 2>&1; then
        echo "Worker mutant survived $1" >&2
        exit 1
    fi
    grep -Fq "$3" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
}
reject early 's/notice(gate.acknowledge())/notice(gate.acknowledge());notice(gate.joined())/' \
    'message mistaken for termination'
reject failure 's/job.task,clean,job.joinedAt/job.task,true,job.joinedAt/' \
    'failed worker returned to service'
reject skip 's/if (!job.started) job.skipped/if (false) job.skipped/' \
    'prelaunch cancellation retired a slot'
echo 'Worker negative controls passed'
"$wvl" web Double "$d/task.rs.wvl" -o "$tmp/task.mjs"
"$wvl" exec NodeWorkers.workerEntry stdlib/node/workers.rs.wvl > "$tmp/task-entry.mjs"
node --input-type=module - "$tmp" <<'JS'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const dir = pathToFileURL(process.argv[2]+'/')
const entry = new URL('task-entry.mjs',dir)
const {openWorkerPool} = await import(new URL('workers.mjs',dir))
const q = await openWorkerPool(entry,{limit:1})
assert.deepEqual(await Promise.all([q.submit(21n),q.submit(-1n)]),[42n,-2n])
await assert.rejects(q.submit(9223372036854775807n),/Int overflow/)
assert(q.snapshot().stopped)
await q.close()
console.log('Compiled Wavelet worker tasks, checked overflow and retirement passed')
JS

# A host-supplied file snapshot is a named input for a compiled Wavelet task.
data=stdlib/node/worker_data.rs.wvl
"$wvl" format --check "$data" "$d/read.rs.wvl"
mkdir -p "$tmp/read" "$tmp/node_modules/wavelet-node"
cp "$tmp/source.mjs" "$tmp/node_modules/wavelet-node/worker-data.mjs"
cp "$tmp/task-entry.mjs" "$tmp/read/"
if "$wvl" web ReadSource "$d/read.rs.wvl" -o "$tmp/invalid.mjs" >"$tmp/log" 2>&1; then
    echo 'Unexpected implicit worker authority' >&2
    exit 1
fi
test ! -e "$tmp/invalid.mjs"
grep -Fq 'unknown module' "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
"$wvl" web ReadSource "$data" "$d/read.rs.wvl" -o "$tmp/read/task.mjs"
node "$d/compiled.mjs" "$tmp/workers.mjs"
