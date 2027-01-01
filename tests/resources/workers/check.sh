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
node "$d/lifetime.mjs" "$tmp/workers.mjs"
"$wvl" web ResourcePool stdlib/resources/pool_protocol.rs.wvl \
    stdlib/resources/pool.rs.wvl -o "$tmp/pool.mjs"
node "$d/queue.mjs" "$tmp/workers.mjs"
