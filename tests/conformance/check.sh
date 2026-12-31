#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled" WVL_STDLIB="$here/../../stdlib"
unit="$here/portable.lawspec"
bindings="$here/bindings.rs.wvl"
"$wvl" spec check "$unit"
"$wvl" spec generate "$unit" --target wavelet -o "$work/library.rs.wvl"
"$wvl" spec emit "$unit" --view inventory
for t in js browser; do
    for seed in 42 7331; do
        "$wvl" spec test "$unit" --target "$t" --count 512 --seed "$seed" \
            --bindings "$bindings"
    done
done
reject() {
    sed "$1" "$bindings" > "$work/mutant.rs.wvl"
    if "$wvl" spec test "$unit" --count 64 --bindings "$work/mutant.rs.wvl" \
        >"$work/report" 2>&1; then
        echo "Missed defect in $2" >&2
        exit 1
    fi
    grep -F "failed law $2" "$work/report" || { cat "$work/report"; exit 1; }
}
reject 's@    x / d@    x * d@' 'Signed division'
reject 's/clamp(Plan(42, 1, low, high), x)/low/' 'Bounds preserve'
reject 's/    r - d/    r + d/' 'Euclidean'
reject 's/x + 1, 0/x, 0/' 'Replay requires'
reject 's/^    text_len(s)$/    byte_len(utf8(s))/' 'Scalar boundaries'
sed 's/prelude.at 0 \[x\]/prelude.at 1 [x]/' "$unit" > "$work/offset.lawspec"
if "$wvl" spec test "$work/offset.lawspec" --bindings "$bindings" > "$work/report" 2>&1; then
    exit 1
fi
grep -F 'failed law A present zero' "$work/report"
unit="$here/library.lawspec"
bindings="$here/library.rs.wvl"
"$wvl" spec check "$unit"
"$wvl" spec generate "$unit" --target wavelet -o "$work/encoding.rs.wvl"
for t in js browser; do
    for seed in 42 7331; do
        "$wvl" spec test "$unit" --target "$t" --count 512 --seed "$seed" \
            --bindings "$bindings" \
            --bindings "$WVL_STDLIB/encoding/byte_view.rs.wvl" \
            --bindings "$WVL_STDLIB/encoding/json_stream.rs.wvl" \
            --bindings "$WVL_STDLIB/encoding/json_write.rs.wvl"
    done
done
reject 's/i16le(view/u16le(view/' 'Two octets'
reject 's/window(view(utf8(s)), 0, n)/view(utf8(s))/' 'An incomplete UTF-8'
reject 's/quote(s)/s/' 'JSON strings'
reject 's/isNumber(t) && done(next(t))/isNumber(t)/' 'JSON numbers'
reject 's/Integer_value(x) == n/Integer_value(x) != n/' 'JSON decimal'
