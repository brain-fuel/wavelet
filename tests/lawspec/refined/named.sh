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
