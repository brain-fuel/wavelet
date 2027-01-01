#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
d=tests/resources/outbox
mkdir -p "$work/node_modules/outbox-fixture"
cp "$d/store.mjs" "$work/node_modules/outbox-fixture/"
cp "$d/"{run,site}.mjs "$work/"
"$1" web DeliverySession stdlib/resources/{receipts,outbox,outbox_admission}.rs.wvl \
    "$d/port.rs.wvl" "${2:-$d/session.rs.wvl}" -o "$work/session.mjs"
(cd "$work"; node run.mjs)
