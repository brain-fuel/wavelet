#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
spec() {
    if [[ -n ${LAWSPEC:-} ]]; then
        "$LAWSPEC" "$@"
    else
        "$wvl" spec "$@"
    fi
}
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
demo="$work/demo.lawspec"
src="$root/tests/lawspec/formatting/demo.lawspec"
spec fmt --stdout "$src" > "$work/canonical"
for verb in check test emit generate; do
    cp "$src" "$demo"
    spec "$verb" "$demo" > "$work/output"
    cmp "$demo" "$work/canonical"
    if grep -q 'Wavelet formatted' "$work/output"; then exit 1; fi
done
cp -R "$root/tests/lawspec/project" "$work/graph"
for f in "$work/graph/"*.lawspec; do printf '\n\n' >> "$f"; done
spec graph "$work/graph" | grep '2 units, 1 import'
spec fmt --check "$work/graph"
printf '\n\n' >> "$work/graph/events.lawspec"
spec test "$work/graph/application.lawspec" --units "$work/graph"
spec fmt --check "$work/graph"
cp "$root/tests/lawspec/units/counter.rs.wvl" "$work/impl.rs.wvl"
cp "$root/tests/lawspec/units/counter.lawspec" "$demo"
printf '\n\n' >> "$work/impl.rs.wvl"
spec test "$demo" --bindings "$work/impl.rs.wvl" --count 32
"$wvl" format --check "$work/impl.rs.wvl"
spec fmt --check "$demo"
# A malformed peer must stop the batch, including Wavelet bindings.
printf '\n\n' >> "$work/graph/application.lawspec"
cp "$work/graph/application.lawspec" "$work/before"
printf 'unit invalid end unit\n' > "$work/graph/bad.lawspec"
if spec graph "$work/graph" >"$work/report" 2>&1; then exit 1; fi
grep -q 'bad.lawspec' "$work/report"
cmp "$work/before" "$work/graph/application.lawspec"
cp "$src" "$demo"
printf 'fn broken( {\n' > "$work/bad.rs.wvl"
if spec test "$demo" --bindings "$work/bad.rs.wvl" >"$work/report" 2>&1; then
    exit 1
fi
grep -q 'bad.rs.wvl' "$work/report"
cmp "$src" "$demo"
cp "$root/examples/lawspec/model.rs.wvl" "$work/model.rs.wvl"
printf '\n\n' >> "$work/model.rs.wvl"
spec suite "$work/model.rs.wvl" > "$work/suite.json"
"$wvl" format --check "$work/model.rs.wvl"
node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$work/suite.json"
echo 'Automatic LawSpec formatting passed'
