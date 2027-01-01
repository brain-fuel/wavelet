#!/bin/sh
set -eu
wvl=${1:-wvl}
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
source="$tmp/narrow.lawspec"
cp "$here/narrow.lawspec" "$source"

check() {
    "$wvl" spec test "$source" --seed "$1" --count 12 > "$tmp/log" 2>&1 ||
        { cat "$tmp/log" >&2; exit 1; }
    grep -F "seed=$1 count=12 passed" "$tmp/log"
}

reject() {
    sed "$1" "$source" > "$tmp/bad.lawspec"
    if "$wvl" spec test "$tmp/bad.lawspec" --seed 42 --count 12 \
        > "$tmp/log" 2>&1; then
        echo "unexpected success for $1" >&2
        exit 1
    fi
    grep -F "$2" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
}

for seed in 42 7331 1 2 3; do check "$seed"; done
reject 's/valid window and prelude.all valid items/prelude.length items < 2/' \
    'failed law a nonempty collection'
reject 's/where prelude.length items >= 2/where false/' \
    'no eligible inputs for a nonempty collection'
reject 's/x >= -7 and x <= 7 and x != 0/false/; s/Window) =>/Bool) =>/; s/valid window and //' \
    'no eligible inputs for a nonempty collection'

source="$tmp/ordered.lawspec"
cp "$here/ordered.lawspec" "$source"
check 42
check 1
# Neither the independent pair nor the nested record admits equal fields.
# A discriminating false claim must fail on the unequal pair (-1, 2).
reject 's/a < b/not (a = -1 and b = 2)/' 'failed law Two bounded inputs'
reject 's/s.lo < s.hi/s.lo = s.hi/' 'failed law Nested strict intervals'
reject 's/b > a/b > a and b <= a/' 'no eligible inputs for Two bounded inputs'
reject 's/n > lo/n > lo and n < lo/' \
    'no eligible inputs for Nested strict intervals'
