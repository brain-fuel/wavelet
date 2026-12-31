#!/usr/bin/env bash
# Test actual CLI writes, stream purity and compile-after-format.
set -euo pipefail
wvl=${1:-wvl}
case "$wvl" in /*) ;; *) wvl=$(command -v "$wvl");; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export WVL_REFERENCE="$tmp/disabled"
cd "$tmp"
printf 'fn main()->Int{42}\n' > answer.rs.wvl
cp answer.rs.wvl original
if "$wvl" format --check answer.rs.wvl; then exit 1; fi
cmp original answer.rs.wvl
test "$("$wvl" run answer.rs.wvl)" = 42
grep -Fx 'fn main() -> Int' answer.rs.wvl
cp original answer.rs.wvl
"$wvl" build --target js answer.rs.wvl -o answer.cjs
test "$(node answer.cjs)" = 42
"$wvl" format --check answer.rs.wvl
text=$(printf '🌊λ 0123456789%.0s' {1..30})
printf '\357\273\277fn main()->Text{"%s"} // %s\r\n' "$text" "$text" > long.rs.wvl
test "$("$wvl" run long.rs.wvl)" = "$text"
node -e '
  const s=require("node:fs").readFileSync("long.rs.wvl","utf8")
  if(!s.startsWith("\ufeff")||!s.includes("\\\r\n|")||/(?<!\r)\n/.test(s))
    throw Error("missing BOM or changed line endings")
'
mkdir source
mv long.rs.wvl source
for view in rs py ml ex logo lisp law; do
  "$wvl" convert source --to "$view" -o "$view"
  "$wvl" format --check "$view"
  node -e '
    const s=require("node:fs").readFileSync(process.argv[1],"utf8")
    if(s.split(/\r?\n/).some(line=>Array.from(line).length>80))
      throw Error("over 80 columns")
  ' "$view/long.$view.wvl"
  "$wvl" convert "$view" --to rs -o "back-$view"
  test "$("$wvl" run "back-$view/long.rs.wvl")" = "$text"
done
printf 'fn main( -> Int{1}' > invalid.rs.wvl
cp invalid.rs.wvl original
if "$wvl" build --target js invalid.rs.wvl -o bad.cjs; then exit 1; fi
test ! -e bad.cjs
cmp original invalid.rs.wvl
