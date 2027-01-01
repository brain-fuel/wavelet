#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
base=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cd "$work"
reject() {
    local expected=$1
    shift
    if "$@" >log 2>&1; then echo "expected $expected" >&2; exit 1; fi
    grep -Fq "$expected" log || { cat log; exit 1; }
}
cp "$base/flag.rs.wvl" .
sed 's/!denied/denied/' flag.rs.wvl >bad.rs.wvl
why='proof failed for left=false, right=true'
for view in rs py ml ex logo lisp law; do
    "$wvl" convert flag.rs.wvl --to "$view" -o "good-$view" >log
    "$wvl" convert bad.rs.wvl --to "$view" -o "bad-$view" >log
    grep -q proves "good-$view/flag.$view.wvl"
    test "$("$wvl" run "good-$view")" = 42
    reject "$why" "$wvl" run "bad-$view"
    "$wvl" convert "good-$view" --to rs -o "back-$view" >log
    cmp back-rs/flag.rs.wvl "back-$view/flag.rs.wvl"
done
reject "$why" "$wvl" web CheckedFlag bad.rs.wvl -o bad.mjs
test ! -e bad.mjs
"$wvl" web CheckedFlag flag.rs.wvl -o flag.mjs
node --input-type=module <<'JS'
import {pick} from './flag.mjs'
import assert from 'node:assert/strict'
assert.throws(() => pick(false,false),/requires failed/)
for (const [x,y] of [[true,true],[true,false],[false,true]]) {
  assert.equal(pick(x,y),x && !y)
}
JS
probe() {
    printf 'module Check\nexport main\nfn main()->Int{42}\n%s\n' "$1" >probe.rs.wvl
    reject "$2" "$wvl" run probe.rs.wvl
}
probe 'fn empty(x:Bool)->Bool requires{x && !x} proves{result} {x}' 'proof requires a nonempty domain'
probe 'fn nope(x:Bool)->Bool proves{result==x} proves{result!=x} {x}' 'proof failed for x=false'
probe 'fn rec(x:Bool)->Bool proves{true} {if true{x}else{rec(x)}}' 'unsupported proof fragment'
probe 'fn wrong(x:Bool)->Bool proves{42} {x}' 'expected Bool'
probe 'fn many(a:Bool,b:Bool,c:Bool,d:Bool,e:Bool,f:Bool,g:Bool,h:Bool,i:Bool)->Bool proves{true}{a}' 'proof domain exceeds 256 cases'
echo 'Static Boolean postconditions passed in seven views'
cp "$base/bounds.rs.wvl" .
test "$("$wvl" run bounds.rs.wvl)" = 42
probe 'fn open(x:Int)->Int requires{x<=1} proves{true}{x}' 'proof needs lower and upper Int bounds'
probe 'fn vacuous(x:Int)->Int requires{x>0 && x<1} proves{false}{x}' 'proof requires a nonempty domain'
probe 'fn wide(x:Int)->Int requires{x>=0 && x<=256} proves{true}{x}' 'proof domain exceeds 256 cases'
probe 'fn either(x:Int)->Int requires{x>=0 || x<2} proves{true}{x}' 'proof needs lower and upper Int bounds'
probe 'fn mistake(x:Int)->Int requires{x>=-2 && x<=3} proves{result>=0}{x}' 'proof failed for x=-2'
probe 'fn badMath()->Int proves{result==0}{let n=1000000000*2; 0}' 'proof evaluator limit'
probe 'fn unbounded()->Int proves{true}{1000000001}' 'unsupported proof fragment'
probe 'fn half()->Int proves{true}{2/2}' 'unsupported proof fragment'
probe 'fn mixed(b:Bool,x:Int)->Int requires{x>=-1 && x<=1} proves{result>=0}{if b{x*x}else{x}}' 'proof failed for b=false, x=-1'
probe 'fn limit(x:Int)->Int requires{x>=0 && x<256} proves{result<255}{x}' 'proof failed for x=255'
echo 'Bounded integer and joint input checks passed'
