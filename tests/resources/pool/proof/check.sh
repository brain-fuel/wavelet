#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../../.." && pwd)
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export WVL_REFERENCE="$tmp/disabled"
command -v z3 >/dev/null
cd "$tmp"
npm install --prefix "$tmp" --ignore-scripts --no-audit --no-fund --no-save acorn@8.15.0
cp "$here/check.cjs" "$here/collections.cjs" "$here/frames.cjs" .
src="$root/stdlib/resources/pool_protocol.rs.wvl"
"$wvl" web PoolProtocol "$src" -o original.mjs
node check.cjs original.mjs
sed 's/if stamp == generation/if stamp > 0/' "$src" > mutant.rs.wvl
"$wvl" web PoolProtocol mutant.rs.wvl -o mutant.mjs
if node check.cjs mutant.mjs >log 2>&1; then
    echo 'Accepted stale receipt mutation' >&2
    exit 1
fi
grep -F 'counterexample: stale' log || { cat log >&2; exit 1; }
# Replay the solver's stale generation witness on both compiled artifacts.
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import * as good from './original.mjs'
import * as bad from './mutant.mjs'
const row = readFileSync('log','utf8').split('counterexample: stale ')[1]
const values = Object.fromEntries([...row.matchAll(/\((\w+) (\d+|true|false)\)/g)]
    .map(([, key, value]) => [key, value]))
assert(['true','false'].includes(values.returning))
const args = [true, BigInt(values.c), BigInt(values.i), BigInt(values.n),
    BigInt(values.g), values.returning === 'true']
assert.equal(good.receiptDecision(...args), good.stale())
assert.notEqual(bad.receiptDecision(...args), bad.stale())
JS

reject() {
    if node check.cjs "$1" > log 2>&1; then
        echo "Unexpectedly accepted $1" >&2
        exit 1
    fi
    grep -Fq "$2" log || { cat log >&2; exit 1; }
}
# Ensure the new obligations reject weakened task and admission checks.
sed 's/assigned == task/true/' "$src" > loose.rs.wvl
"$wvl" web PoolProtocol loose.rs.wvl -o loose.mjs
reject loose.mjs 'counterexample: only matching ownership completes'
sed 's/request > latest/request >= latest/' "$src" > duplicate.rs.wvl
"$wvl" web PoolProtocol duplicate.rs.wvl -o duplicate.mjs
reject duplicate.mjs 'counterexample: admission preserves withdrawal'
sed 's/nextRetired(afterReturn, returned(), 9223372036854775807)/afterReturn/' \
    "$src" > missing.rs.wvl
"$wvl" web PoolProtocol missing.rs.wvl -o missing.mjs
reject missing.mjs 'counterexample: quarantine preserves slot counts'
sed 's/deadline > 0/deadline > 1/g' "$src" > late.rs.wvl
"$wvl" web PoolProtocol late.rs.wvl -o late.mjs
reject late.mjs 'counterexample: only clean on-time completion'
"$wvl" web ResourcePool "$src" "$root/stdlib/resources/pool.rs.wvl" -o queue.mjs
node collections.cjs queue.mjs
sed 's/if free > 0 /if free >= 0 /' "$src" > oversubscribe.rs.wvl
"$wvl" web PoolProtocol oversubscribe.rs.wvl -o oversubscribe.mjs
reject oversubscribe.mjs 'counterexample: arrival preserves saturation'
# Preserve the scalar decisions but discard the updated high water mark.
sed 's/note(next, "full")/note(s, "full")/' \
    "$root/stdlib/resources/pool.rs.wvl" > replay.rs.wvl
"$wvl" web ResourcePool "$src" replay.rs.wvl -o replay.mjs
if node collections.cjs replay.mjs >log 2>&1; then exit 1; fi
grep -Fq 'admit $result' log || { cat log >&2; exit 1; }
collection_mutant() {
    sed "$1" queue.mjs > broken.mjs
    if node collections.cjs broken.mjs >log 2>&1; then
        echo 'Accepted a broken collection update' >&2
        exit 1
    fi
    grep -Fq "$2" log || { cat log >&2; exit 1; }
}
collection_mutant 's/\[\.\.\.xs,v\]/[v,...xs]/g' 'counterexample: stable filter order'
collection_mutant 's/new Map(xs).set(k,v)/xs.set(k,v)/g' 'ERR_ASSERTION'
sed 's/Requests_get(xs, 0)/Requests_get(xs, Requests_len(xs) - 1)/' \
    "$root/stdlib/resources/pool.rs.wvl" > lifo.rs.wvl
"$wvl" web ResourcePool "$src" lifo.rs.wvl -o lifo.mjs
if node collections.cjs lifo.mjs >log 2>&1; then exit 1; fi
grep -Fq 'counterexample: handoff chooses the head' log || { cat log >&2; exit 1; }
# Break reachability and the stamp view separately in the actual source.
scan_mutant() {
    sed "$1" "$root/stdlib/resources/pool.rs.wvl" > scan.rs.wvl
    "$wvl" web ResourcePool "$src" scan.rs.wvl -o "$3.mjs"
    if node collections.cjs "$3.mjs" >log 2>&1; then exit 1; fi
    grep -Fq "$2" log || { cat log >&2; exit 1; }
}
scan_mutant 's/available(s, i + 1)/available(s, i + 2)/' 'available $result' stride
scan_mutant 's/Stamps_get(xs, slot)/Stamps_get(xs, 0)/' 'stamp $result' lookup
# Preserve the decisions while corrupting a previously untouched field.
scan_mutant 's/Report(status, Report_held(r), Report_stopped(r), blank())/Report(status, 0, Report_stopped(r), blank())/' \
    'counterexample: submit closed' forgotten
scan_mutant 's/let held = Report_held(State_last(s));/let held = 0;/' \
    'counterexample: stop draining' drained
scan_mutant 's/event(prior, 0, pending(prior))/event(prior, Queue_latest(State_queue(prior)), pending(prior))/' \
    'counterexample: completion refused' rejected
scan_mutant 's/Queue_current(State_queue(s))/Queue_latest(State_queue(s))/' \
    'counterexample: submit closed' misreported
scan_mutant 's/next(note(state, "assigned"), task)/next(note(s, "assigned"), task)/' \
    'counterexample: claimTask assignment' unassigned
# Compatible field types let the checker translate the wrong update and
# require a solver counterexample rather than just rejecting syntax.
collection_mutant '/with_Queue_latest.*slice/s/y\[2\]/y[1]/' \
    'counterexample: submit full'
collection_mutant '/with_State_retired.*slice/s/y\[3\]/y[2]/' \
    'counterexample: completion retired'
collection_mutant '/with_Claim_observed.*slice/s/y\[3\]/y[2]/' \
    'counterexample: deadline expired'
collection_mutant '/Dispatch_held.*x=>x/s/x\[4\]/x[3]/' \
    'counterexample: submit closed'
# Hidden discarded resumes leave every return value unchanged. One
# additional guarded resume on a reachable branch must still fail.
again='applyWavelet(M["ResourcePool.Resume"],[])'
collection_mutant '/ResourcePool.cancel.*=>{/,/^};/s/const v_status=/const v_dup=(v_id<0n?v_owner('"$again"'):v_s);const v_status=/' \
    'counterexample: cancel absent'
repeat_task='/ResourcePool.completeAt.*=>{/,/^};/s/const \$result=/const v_dup=(!v_clean?v_task('"$again"'):v_proof);const $result=/'
collection_mutant "$repeat_task" 'counterexample: completion refused wrongPool'
# The same extra reference on an unreachable branch is harmless.
sed "${repeat_task/!v_clean/false}" queue.mjs > unreachable.mjs
node collections.cjs unreachable.mjs > log
grep -Fq 'verified deadline pending' log
# Execute the real nested caller. Only this temporary instrumented copy
# exports the internal function table needed by the test observer.
cp "$here/delivery.rs.wvl" .
"$wvl" web QueueDelivery "$src" "$root/stdlib/resources/pool.rs.wvl" \
    delivery.rs.wvl -o caller.mjs
cp caller.mjs traced.mjs
printf '\nexport { M as observed }\n' >>traced.mjs
node "$here/delivery.mjs" traced.mjs caller.mjs
delivery_mutant() {
    sed "$1" traced.mjs > altered.mjs
    if node "$here/delivery.mjs" altered.mjs >log 2>&1; then
        echo "Accepted callback mutation $1" >&2
        exit 1
    fi
    grep -Fq "$2" log || { cat log >&2; exit 1; }
}
delivery_mutant '/ResourcePool.inspectQueue.*=>{/,/^};/s/^return \$result;/v_next();return $result;/' \
    'listener delivered more than once'
delivery_mutant '/ResourcePool.delegate.*=>{/,/^};/s/^const \$result=.*/const $result=0n;/' \
    'worker not delivered'
delivery_mutant '/ResourcePool.delegate.*=>{/,/^};/s/^return \$result;/return 0n;/' \
    'worker lost callback result'
delivery_mutant '/ResourcePool.cancel.*=>{/,/^};/s/^const v_kept=.*/const v_kept=v_xs;/' \
    'owner event 9 expected cancelled'
delivery_mutant 's/v_stamp===v_generation/v_stamp>0n/' \
    'owner event 14 expected stale'
delivery_mutant '/ResourcePool.cancel.*=>{/,/^};/s/^const v_status=/v_owner(0);const v_status=/' \
    'owner resumed twice or out of order'
delivery_mutant '/ResourcePool.completeAt.*=>{/,/^};/s/^const \$result=/v_task(0);const $result=/' \
    'task resumed twice or out of order'
# Discharge the emitted delivery policy, then exercise it at the
# asynchronous host boundary with a real compiled ResourcePool.
cp "$root/stdlib/resources/delivery_gate.rs.wvl" gate.rs.wvl
cp "$here/gate.cjs" "$here/host.mjs" "$here/supervisor.mjs" .
"$wvl" web DeliveryGate gate.rs.wvl -o gate.mjs
node check.cjs gate.mjs --notifications
node host.mjs queue.mjs gate.mjs
host_reject() {
    if node host.mjs queue.mjs "$1" >log 2>&1; then
        echo "Accepted host fault $2" >&2
        exit 1
    fi
    grep -Fq "$2" log || { cat log >&2; exit 1; }
}
gate_mutant() {
    rm -f policy.mjs
    sed "$1" gate.rs.wvl > policy.rs.wvl
    "$wvl" web DeliveryGate policy.rs.wvl -o policy.mjs
    if node check.cjs policy.mjs --notifications >log 2>&1; then
        echo "Accepted notification mutation $1" >&2
        exit 1
    fi
    grep -Fq "counterexample: $2" log || { cat log >&2; exit 1; }
    host_reject policy.mjs "$3"
}
gate_mutant 's/issued != generation/false/' \
    'foreign or stale notice is inert' 'stale generation accepted'
gate_mutant 's/!sameOpening/false/' \
    'foreign or stale notice is inert' 'foreign opening accepted'
gate_mutant 's/prior != uncertain()/true/' \
    'missing or failed acknowledgement latches' 'incorrect cleanup decision'
gate_mutant 's/prior >= reusable()/false/' \
    'joined worker ignores every later notice' 'ownership changed during delivery'
host_mutant() {
    sed "$1" "$here/supervisor.mjs" > supervisor.mjs
    host_reject gate.mjs "$2"
}
host_mutant 's/job.started || job.phase/job.phase/' 'duplicate or foreign worker'
host_mutant 's/(job.running && notice === gate.joined())/false/' 'early external join accepted'
host_mutant 's/if (joined) notify/if (true) notify/' 'unconfirmed join released worker'
host_mutant 's/observed \&\& gate.clean(after)/gate.clean(after)/' 'observer failure did not retire'
host_mutant 's/job.phase = after/if (!gate.deliver(before,after)) job.phase = after/' \
    'ownership changed during delivery'
# Exercise failure modes independently of the pool's expected answer.
sed '/^    requires$/,/^    }$/d' "$src" > unconstrained.rs.wvl
"$wvl" web PoolProtocol unconstrained.rs.wvl -o unconstrained.mjs
reject unconstrained.mjs 'admissionDecision contract count'
sed 's/retired + 1/retired * 2/' "$src" > unknown-op.rs.wvl
"$wvl" web PoolProtocol unknown-op.rs.wvl -o unknown-op.mjs
reject unknown-op.mjs 'unsupported operator'
printf '#!/bin/sh\ncat >/dev/null\nprintf "sat\\nunknown\\n"\n' > z3
chmod +x z3
PATH="$tmp:$PATH" reject original.mjs 'inconsistent, unknown or incomplete'
echo 'Counterexample replay and rejection controls passed'
