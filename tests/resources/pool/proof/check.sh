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
cp "$here/check.cjs" .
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
# Exercise failure modes independently of the pool's expected answer.
sed '/^    requires$/,/^    }$/d' "$src" > unconstrained.rs.wvl
"$wvl" web PoolProtocol unconstrained.rs.wvl -o unconstrained.mjs
reject unconstrained.mjs 'nextRetired contract count'
sed 's/retired + 1/retired * 2/' "$src" > unknown-op.rs.wvl
"$wvl" web PoolProtocol unknown-op.rs.wvl -o unknown-op.mjs
reject unknown-op.mjs 'unsupported operator'
printf '#!/bin/sh\ncat >/dev/null\nprintf "sat\\nunknown\\n"\n' > z3
chmod +x z3
PATH="$tmp:$PATH" reject original.mjs 'inconsistent, unknown or incomplete'
echo 'Counterexample replay and rejection controls passed'
