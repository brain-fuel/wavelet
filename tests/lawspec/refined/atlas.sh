#!/bin/sh
set -eu
wvl=${1:?pass the Wavelet executable}
atlas=${2:?pass a local Atlas git checkout containing 4a292bae7}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
check() {
    dir=$1
    name=$2
    file="$tmp/$name.lawspec"
    git -C "$atlas" show "4a292bae7:lawspec/$dir/laws/$name.lawspec" > "$file"
    "$wvl" spec check "$file" > "$tmp/count"
    grep -F "$3 laws, $4 quantified, $5 external functions" "$tmp/count"
    "$wvl" spec fmt --check "$file"
    "$wvl" spec generate "$file" --target wavelet -o "$tmp/$name.rs.wvl"
    "$wvl" spec emit "$file" --view bindings > "$tmp/$name.bindings.rs.wvl"
    grep -F 'fn lawAccept0_' "$tmp/$name.rs.wvl"
    test "$(grep -c '^fn lawCase' "$tmp/$name.rs.wvl")" = "$3"
    test "$(grep -c '^fn bind_' "$tmp/$name.bindings.rs.wvl")" = "$5"
    if grep -E 'Data_(Year|AtlasYear|Years)([^A-Za-z]|$)' \
        "$tmp/$name.rs.wvl" "$tmp/$name.bindings.rs.wvl"; then
        echo 'refinement escaped as an unbound runtime type' >&2
        exit 1
    fi
}
check rust named_ranges 14 6 7
check rust served_records 12 3 3
check proposed proposed 18 13 18

# Also execute the pinned pure distance helper independently of the 18
# proposed adapters. Extract its carrier and refinement without edits.
here=$(cd "$(dirname "$0")" && pwd)
git -C "$atlas" show 4a292bae7:lawspec/proposed/laws/proposed.lawspec |
    sed -n '/^unit /p;/^refinement Year is/p;/^type TimeRange is/p;
        /^function yearsFrom /,/^end function/p;/^end unit/p' \
    > "$tmp/distance.lawspec"
cp "$here/distance.rs.wvl" "$tmp/"
cp "$here/../../../stdlib/lawspec/numbers.rs.wvl" "$tmp/"
"$wvl" spec generate "$tmp/distance.lawspec" --target wavelet \
    -o "$tmp/distance-model.rs.wvl"
test "$("$wvl" exec DistanceChecks.main "$tmp/distance.rs.wvl" \
    "$tmp/distance-model.rs.wvl" "$tmp/numbers.rs.wvl")" = 42
echo 'Pinned yearsFrom passed five distance checks'
