#!/usr/bin/env bash
set -euo pipefail
wvl=$1
d=tests/resources/outbox
res=stdlib/resources
policy=$res/outbox_admission.rs.wvl
"$wvl" format --check "$policy"
"$wvl" spec fmt --check "$d/admission.lawspec"
sample() {
    "$wvl" spec test "$d/admission.lawspec" --bindings "$d/admission.rs.wvl" \
        --bindings "$res/receipts.rs.wvl" --bindings "$res/outbox.rs.wvl" \
        --bindings "$1" "${@:2}"
}
sample "$policy" --seed 218 --count 512
sample "$policy" --target browser --seed 42 --count 64
