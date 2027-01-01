#!/bin/sh
set -eu
wvl=${1:-wvl}
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
source="$tmp/declarations.lawspec"
cp "$here/declarations.lawspec" "$source"
"$wvl" spec fmt --check "$source"
"$wvl" spec test "$source" --seed 42 --count 12

reject() {
    sed "$1" "$source" > "$tmp/bad.lawspec"
    if "$wvl" spec check "$tmp/bad.lawspec" > "$tmp/log" 2>&1; then
        echo "unexpected success for $1" >&2
        exit 1
    fi
    grep -F "$2" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
}

# Even unused predicates must be total, Bool, scoped and unambiguous.
reject 's/s.first <= s.last/s.first/' 'expected Bool, found Int32'
reject 's/s.first <= s.last/unknown s/' 'unsupported expression unknown'
reject 's/s.first <= s.last/true false/' 'expected a Boolean refinement'
reject 's/s.last/s.missing/' 'unknown field missing'
reject 's/refinement Years/refinement Year/' 'duplicate or reserved type'
reject 's/y :: Int32/y :: Year/' 'unknown type Year'
reject 's/y :: Int32/y :: List Int32/' 'expected a scalar or declared record'
reject 's/x of type Int32/x of type List Year/' 'unsupported use'
reject '/^refinement Years/i\
outside :: Span -> Bool
s/s.first <= s.last/outside s/' 'unsupported expression outside'

source="$tmp/years.lawspec"
cp "$here/years.lawspec" "$source"
cp "$here/years.rs.wvl" "$tmp/"
"$wvl" spec test "$source" --seed 42 --count 128
"$wvl" spec generate "$source" --target wavelet -o "$tmp/model.rs.wvl"
test "$("$wvl" exec RefinedChecks.main "$tmp/years.rs.wvl" \
    "$tmp/model.rs.wvl")" = 42

fails() {
    sed "$1" "$source" > "$tmp/bad.lawspec"
    if "$wvl" spec test "$tmp/bad.lawspec" --seed 42 --count 24 \
        > "$tmp/log" 2>&1; then
        echo "unexpected passing example for $1" >&2
        exit 1
    fi
    grep -F "$2" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
}

# A true body and true expectation cannot rescue an invalid example.
fails 's/y != 0 and y >= -4200 and y <= 200/y = y/;s/row 200/row 0/' \
    'failed law A year respects the era boundary / row 2: 0'
fails 's/first = -1/first = -4201/' \
    'failed law A period has valid years in order / crossing eras'
fails 's/y >= -4200 and y <= 200 and not (y = 0)/false/' \
    'no eligible inputs for A year respects the era boundary'
reject 's/items :: List Span/items :: List Year/' 'unsupported use'

source="$tmp/exact.lawspec"
cp "$here/exact.lawspec" "$source"
"$wvl" spec test "$source" --seed 42 --count 64
"$wvl" spec fmt --check "$source"
cmp "$source" "$here/exact.lawspec"
fails 's/18446744073709551615/18446744073709551614/' \
    'failed law Signed years widen before exact arithmetic / row 1:'
reject 's/(x :: Integer) -> Integer/(x :: UInt64) -> UInt64/' \
    'expected UInt64, found Int32'
reject 's/signed year\."/signed year./' 'invalid or unterminated token'
# Description-only multiline handling must not legalize split expression text.
reject '/^  x$/c\
  "split\
  value"' 'invalid or unterminated token'
