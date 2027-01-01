#!/bin/sh
# Check the scalar projection on all code targets, plus browser records.
set -eu
wvl=${1:?pass the Wavelet executable}
shift
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [ "$#" -eq 0 ]; then
    set -- js ts go beam jvm clr wasm arm64-macos x86_64-linux browser
fi
cp "$here/paired.lawspec" "$here/ordered.lawspec" "$tmp/"
sed 's/a < b/not (a = -1 and b = 2)/' "$tmp/paired.lawspec" > "$tmp/false.lawspec"
sed 's/b > a/b > a and b < a/' "$tmp/paired.lawspec" > "$tmp/empty.lawspec"

exercise() {
    if "$wvl" spec test "$tmp/$1.lawspec" --target "$target" --seed 42 \
        --count 12 > "$tmp/log" 2>&1; then
        result=0
    else
        result=$?
    fi
    if [ "$result" -ne "$2" ] || ! grep -iF "$3" "$tmp/log" > /dev/null; then
        cat "$tmp/log" >&2
        echo "unexpected result for $target $1" >&2
        exit 1
    fi
    echo "$target $1 $3"
}

for target do
    exercise paired 0 "$target seed=42 count=12 passed"
    exercise false 1 'failed law Narrow pairs preserve order'
    exercise empty 1 'no eligible inputs for Narrow pairs preserve order'
    if [ "$target" = browser ]; then
        exercise ordered 0 'browser seed=42 count=12 passed'
        sed 's/s.lo < s.hi/s.lo = s.hi/' "$tmp/ordered.lawspec" > "$tmp/nested.lawspec"
        exercise nested 1 'failed law Nested strict intervals'
    fi
done
