#!/bin/sh
# Optional source replay. Read the pinned Atlas tree without editing its files.
set -eu
wvl=${1:?pass the Wavelet executable}
atlas=${2:?pass a local Atlas git checkout containing 4a292bae7}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
file="$tmp/mentions.lawspec"
git -C "$atlas" show 4a292bae7:lawspec/rust/laws/mentions.lawspec > "$file"
"$wvl" spec check "$file" > "$tmp/count"
grep -F '32 laws, 8 quantified, 9 external functions' "$tmp/count"
"$wvl" spec fmt --check "$file"
"$wvl" spec generate "$file" --target wavelet -o "$tmp/model.rs.wvl"
"$wvl" spec emit "$file" --view inventory > "$tmp/inventory"
awk '$2 == "adapter" { n++ } END { exit n != 9 }' "$tmp/inventory"
grep -F 'bind_findNames' "$tmp/inventory"
test "$(grep -c '^fn lawCase' "$tmp/model.rs.wvl")" = 32
test "$(grep -c '^fn lawExample' "$tmp/model.rs.wvl")" = 21
# Mutation changes only the expected end of the Hebron row in the library.
sed 's/upto = 24/upto = 23/' "$file" > "$tmp/changed.lawspec"
"$wvl" spec generate "$tmp/changed.lawspec" --target wavelet \
    -o "$tmp/changed.rs.wvl"
grep -F 'Data_Found(18, 23, "x")' "$tmp/changed.rs.wvl"
sed 's/Data_Found(18, 23, "x")/Data_Found(18, 24, "x")/' \
    "$tmp/changed.rs.wvl" > "$tmp/restored.rs.wvl"
cmp "$tmp/model.rs.wvl" "$tmp/restored.rs.wvl"
