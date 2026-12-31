#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
compiler=$(command -v "$1")
case "$compiler" in /*) ;; *) compiler="$PWD/$compiler";; esac
shift
if (( $# == 0 )); then
    set -- js ts go beam jvm clr wasm arm64-macos x86_64-linux
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
"$compiler" format --check "$base"

# Negative fixtures share the same imported helpers as the successful trace.
# Keep all output paths private, including any source auto-formatting.
fixture() {
    local id=$1
    cat > "$work/$id.rs.wvl" <<END
module Reject
import Transfer (
    Ticket, Amount, reserve, handoff, redeem, ticket, pass, identify
)
export main
$2
END
}
body() {
    fixture "$1" "fn main() -> Int needs { State } { $2 }"
}
body duplicate 'let x=reserve(21); redeem(x)+redeem(x)'
body moved 'let x=reserve(21); let y=x; redeem(y)+redeem(x)'
body abandoned 'let unused=handoff(reserve(42),false); 42'
body lostTicket 'let unused=pass(ticket(),1); 42'
body twice 'let x=ticket(); if identify(x)==identify(x) {42} else {0}'
body branch 'let x=reserve(1); if true {redeem(x)} else {0}'
body short 'let x=ticket(); if false && identify(x)==fresh_resource() {42} else {0}'
body consumeRaw 'consume(42)'
body compareOwners 'if ticket()==ticket() {42} else {0}'
body useAmount 'reserve(40)+2'
body wrongType 'redeem(ticket())'
body rawToken 'let x=fresh_resource(); if identify(x)==x {42} else {0}'
fixture dropped 'fn skip(unused:Ticket)->Int{42}
fn main()->Int needs {State} {skip(ticket())}'
fixture sameCall 'fn pair(a:Amount,b:Amount)->Int{redeem(a)+redeem(b)}
fn main()->Int{let owner=reserve(21);pair(owner,owner)}'
fixture missingEffect 'fn main()->Int {
    let t=ticket(); if identify(t)==fresh_resource(){42}else{0}
}'
fixture field 'struct Box { amount: Amount } fn main()->Int {42}'
fixture nested 'type Wrapped = linear Amount
fn main()->Int {42}'
fixture output 'fn main()->Amount {reserve(42)}'
fixture tokenOutput 'fn main()->Ticket needs {State} {ticket()}'
fixture input 'fn main(x:Amount)->Int { redeem(x) }'
fixture tokenInput 'fn main(x:Ticket)->Int {let id=identify(x);42}'

# A scalar signature must not silently become a borrow, function or record.
fixture borrowed 'type Ref=borrow Int
fn get(r:Ref)->Int { read(r) }
fn main()->Int {get(borrow(42))}'
fixture once 'type Once=once fn(Int)->Int
fn use(f:Once)->Int { invoke(f,42) }
fn main()->Int {42}'
fixture record 'struct Pair {key:Int}
type Owner=linear Pair
fn take(p:Owner)->Int {Pair_key(consume(p))}
fn main()->Int {take(linear(Pair(42)))}'

reject() {
    local id=$1 expected=$2
    if "$compiler" build --target "$target" --entry Reject.main \
        "$base/transfer.rs.wvl" "$work/$id.rs.wvl" -o "$work/bad" >"$work/log" 2>&1; then
        echo "$target accepted $id" >&2
        exit 1
    fi
    grep -Fq "$expected" "$work/log" || { cat "$work/log" >&2; exit 1; }
    test ! -e "$work/bad"
}
for target do
    answer=$("$compiler" run --target "$target" --entry MoveTrace.main \
        "$base/transfer.rs.wvl" "$base/main.rs.wvl")
    if [[ "$answer" != 42 ]]; then
        echo "$target transfer returned $answer" >&2
        exit 1
    fi
    for id in duplicate moved twice sameCall; do
        reject "$id" 'duplicate linear use'
    done
    for id in abandoned lostTicket dropped; do
        reject "$id" 'unconsumed linear values'
    done
    reject branch 'branches consume different linear values'
    reject short 'short circuit consumes linear value'
    reject consumeRaw 'invalid consume'
    reject compareOwners 'unsupported equality'
    reject useAmount 'expected Int'
    reject wrongType ': expected'
    reject rawToken ': expected'
    reject missingEffect 'undeclared effects'
    reject field 'borrowed, mutable or linear field'
    reject nested 'invalid or cyclic type alias'
    for id in output tokenOutput input tokenInput; do
        reject "$id" 'expected an exported nullary entry'
    done
    if [[ "$target" != js ]]; then
        for id in borrowed once record; do
            reject "$id" 'unsupported signature'
        done
    fi
    echo "$target linear handoff and rejection checks passed"
done
