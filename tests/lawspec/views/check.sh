#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
root=$(cd "$(dirname "$0")/../../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled" WVL_STDLIB="$root/stdlib"
src="$root/tests/lawspec/views/forms.rs.wvl"
unit="$root/tests/lawspec/units/named.lawspec"
reject() {
    if "$wvl" spec test "$1" --count 16 > "$work/result" 2>&1; then
        echo "Unexpected pass for $1" >&2
        exit 1
    fi
    grep -F "$2" "$work/result" || { cat "$work/result"; exit 1; }
}
sed 's/!x/false/' "$src" > "$work/bad.rs.wvl"
sed 's/by cases x/by cases y/' "$src" > "$work/tactic.rs.wvl"
reject "$work/tactic.rs.wvl" 'Boolean parameter'
for d in rs py ml logo ex lisp law; do
    echo "Checking $d"
    dir="$work/$d"
    "$wvl" convert "$src" --to "$d" -o "$dir"
    input="$dir/forms.$d.wvl"
    "$wvl" spec check "$input" | grep '2 laws, 1 quantified'
    "$wvl" spec emit "$input" --view unit > "$dir/model.lawspec"
    cmp "$work/rs/model.lawspec" "$dir/model.lawspec"
    "$wvl" spec test "$input" --count 512 --seed 7331
    mkdir "$dir/units"
    cp "$input" "$dir/units/forms.$d.lawspec"
    "$wvl" spec graph "$dir/units" | grep properties
    cat > "$dir/units/app.lawspec" <<'LAW'
unit app
import properties (flip)
law "|The imported function flips true| is
  definition: flip true = false end definition
end law
end unit
LAW
    "$wvl" spec test "$dir/units/app.lawspec" --units "$dir/units" --count 8
    "$wvl" spec test "$dir/units/forms.$d.lawspec" --units "$dir/units" --count 8
    "$wvl" convert "$work/bad.rs.wvl" --to "$d" -o "$dir/wrong"
    reject "$dir/wrong/bad.$d.wvl" 'failed law double_flip'
    "$wvl" spec emit "$unit" --view "$d" -o "$dir/program.$d.wvl"
    "$wvl" spec generate "$unit" --view "$d" -o "$dir/library.$d.wvl"
    "$wvl" convert "$dir/program.$d.wvl" --to rs -o "$dir/returned"
    "$wvl" convert "$dir/library.$d.wvl" --to rs -o "$dir/importable"
    cmp "$work/rs/returned/program.rs.wvl" "$dir/returned/program.rs.wvl"
    cmp "$work/rs/importable/library.rs.wvl" "$dir/importable/library.rs.wvl"
    test "$("$wvl" run "$dir/returned/program.rs.wvl")" = 0
done
"$wvl" spec build "$src" -o "$work/check.cjs"
test "$(node "$work/check.cjs")" = 0
"$wvl" spec test "$work/law/forms.law.wvl" --target browser --count 64
echo "Seven input views, seven projections, mixed units and false laws checked"
