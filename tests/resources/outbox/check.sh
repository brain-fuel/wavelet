#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
d=tests/resources/outbox
res=stdlib/resources
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$tmp/disabled"
"$wvl" format --check "$d" "$res/outbox.rs.wvl"
"$wvl" spec fmt --check "$d/outbox.lawspec"
sample() {
    "$wvl" spec test "$d/outbox.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$res/receipts.rs.wvl" --bindings "$1" "${@:2}"
}
policy="$res/outbox.rs.wvl"
sample "$policy" --seed 42 --count 512
sample "$policy" --seed 7331 --count 512
sample "$policy" --target browser --seed 42 --count 64
reject() {
    sed "$1" "$policy" > "$tmp/bad.rs.wvl"
    if sample "$tmp/bad.rs.wvl" --seed 42 --count 512 >"$tmp/log" 2>&1; then
        echo "accepted mutation $1" >&2
        exit 1
    fi
    grep -F "failed law $2" "$tmp/log"
}
reject 's/prior == 0/prior >= 0/' 'Only a new key'
reject 's/prior == amount/prior > 0/' 'Retry returns'
reject 's/stream == confirmedStream/stream == stream/' 'No cross stream'
reject 's/id == confirmedId/id == id/' 'No cross stream'
reject 's/amount == confirmedAmount/amount == amount/' 'No cross stream'
bash "$d/sites.sh" "$wvl"
bash "$d/admission.sh" "$wvl" "$tmp"
rejectWriter() {
    sed "$1" "$d/session.rs.wvl" >"$tmp/bad.rs.wvl"
    if "$wvl" web DeliverySession "$res/"{receipts,outbox,outbox_admission}.rs.wvl \
        "$d/port.rs.wvl" "$tmp/bad.rs.wvl" -o "$tmp/reject.mjs" \
        > "$tmp/log" 2>&1; then
        echo "accepted writer mutation $1" >&2
        exit 1
    fi
    grep -F "$2" "$tmp/log"
    test ! -e "$tmp/reject.mjs"
}
rejectWriter 's/let held = consume(lock);/let held = true;/' \
    'unconsumed linear values'
rejectWriter 's/let held = consume(lock);/let held = consume(lock); let extra = consume(lock);/' \
    'duplicate linear use'
