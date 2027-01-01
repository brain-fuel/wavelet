#!/bin/sh
# Requires an implementation of the seven named_ranges adapters.
# Copy both inputs so automatic formatting cannot change a checkout.
set -eu
wvl=${1:?pass the Wavelet executable}
atlas=${2:?pass a local Atlas git checkout containing 4a292bae7}
bindings=${3:?pass a self-contained named_ranges Bindings module}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
file="$tmp/named_ranges.lawspec"
git -C "$atlas" show 4a292bae7:lawspec/rust/laws/named_ranges.lawspec > "$file"
cp "$bindings" "$tmp/bindings.rs.wvl"
"$wvl" spec check "$file" > "$tmp/report"
grep -F '14 laws, 6 quantified, 7 external functions' "$tmp/report"

run() {
    "$wvl" spec test "$1" --bindings "$tmp/bindings.rs.wvl" --target "$engine" \
        --seed "$2" --count "$3" > "$tmp/log" 2>&1
}

reject() {
    sed "$1" "$file" > "$tmp/mutant.lawspec"
    if run "$tmp/mutant.lawspec" 42 128; then
        echo "unexpected acceptance of $1" >&2
        exit 1
    fi
    grep -iF "$2" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
}

for engine in js browser; do
    for seed in 42 7331 1 2 3; do
        run "$file" "$seed" 512 || { cat "$tmp/log" >&2; exit 1; }
        grep -F "$engine seed=$seed count=512 passed" "$tmp/log"
    done
    reject 's/<= prelude.length eras/> prelude.length eras/' \
        'failed law a window draws every era'
    reject 's/(eras :: List NamedSpan)/(eras :: List NamedSpan where false)/' \
        'no eligible inputs for a window draws every era'
    reject 's/"Ptolemaic Egypt", "Roman Egypt"/"Ptolemaic Egypt", "wrong"/' \
        "oldest first / Egypt's three eras"
done
