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

# Borrowed scalars may be read or forwarded, never captured or returned.
body consumeBorrow 'consume(borrow(42))'
body readRaw 'read(42)'
body borrowOwner 'read(borrow(reserve(42)))'
body borrowTicket 'let r=borrow(ticket());42'
fixture borrowInput 'type Ref=borrow Int
fn main(r:Ref)->Int{read(r)}'
fixture keyInput 'type Ref=borrow ResourceId
fn main(r:Ref)->Int{42}'
fixture escape 'type Ref=borrow Int
fn escape(r:Ref)->Ref{r}
fn main()->Int{read(escape(borrow(42)))}'
fixture keyEscape 'type Ref=borrow ResourceId
fn escape(r:Ref)->Ref{r}
fn main()->Int{42}'
fixture capture 'type Ref=borrow Int
type Reader=fn(Int)->Int
fn add(r:Ref,n:Int)->Int{read(r)+n}
fn stash(r:Ref)->Reader{add(r)}
fn main()->Int{42}'
fixture borrowField 'type Ref=borrow Int
struct Box{r:Ref}
fn main()->Int{42}'
fixture borrowCollection 'type Ref=borrow ResourceId
type Refs=Vec<Ref>
fn main()->Int{42}'
fixture rawView 'type Ref=borrow Int
fn inspect(r:Ref)->Int{read(r)}
fn main()->Int{inspect(42)}'
fixture viewMismatch 'type Ref=borrow Int
fn inspect(r:Ref)->Int{read(r)}
fn main()->Int needs {State}{inspect(borrow(fresh_resource()))}'

# Nominal and ownership checks must precede representation changes.
fixture ownerUse 'struct Stamp{value:Int}
type Owned=linear Stamp
fn main()->Int{let r=linear(Stamp(21));Stamp_value(consume(r))+Stamp_value(consume(r))}'
fixture ownerLoss 'struct Stamp{value:Int}
fn main()->Int{let r=linear(Stamp(42));42}'
fixture nominal 'struct A{v:Int}
struct B{v:Int}
fn main()->Int{A_v(B(42))}'
fixture fieldAccess 'struct A{v:Int}
fn main()->Int{A_v(linear(A(42)))}'
fixture keyRaw 'struct A{v:ResourceId}
fn main()->Int{let key=A(42);42}'
fixture recordOutput 'struct A{v:Int}
fn main()->A{A(42)}'
fixture linearRecord 'struct A{v:Int}
type Owned=linear A
fn main()->Owned{linear(A(42))}'
fixture updateRaw 'struct A{v:Int}
struct B{member:A}
fn main()->Int{A_v(B_member(with_B_member(B(A(0)),42)))}'
fixture updateIdentity 'struct A{v:ResourceId}
fn main()->Int needs {State}{let x=with_A_v(A(fresh_resource()),42);42}'
fixture updateMoved 'struct A{v:Int}
struct B{member:A}
fn main()->Int{let p=linear(B(A(2)));let v=with_B_member(consume(p),A(42));A_v(B_member(consume(p)))}'
fixture updateDropped 'struct A{v:Int}
struct B{member:A}
fn main()->Int{let p=linear(B(A(2)));let v=linear(with_B_member(consume(p),A(42)));42}'
fixture nestedStruct 'struct A{v:Int, other:Int}
struct B{a:A}
fn nested(r:B)->Int{A_v(B_a(r))}
fn main()->Int{nested(B(A(42,1)))}'
fixture cyclic 'struct A{other:B}
struct B{other:A}
fn unused(a:A)->Int{42}
fn main()->Int{42}'
fixture updateMismatch 'struct A{v:Int}
struct B{v:Int}
struct C{a:A}
fn main()->Int{A_v(C_a(with_C_a(C(A(2)),B(42))))}'
fixture updateEntry 'struct A{v:Int}
struct B{a:A}
fn main()->B{with_B_a(B(A(1)),A(42))}'
fixture variant 'enum V{Just(value:Int)}
fn get(v:V)->Int{42}
fn main()->Int{get(Just(42))}'
fixture ownerEscape 'struct A{v:Int}
type View=borrow A
fn leak(v:View)->View{v}
fn main()->Int{42}'

# Multi-field records remain outside the scalar ABI.
fixture borrowed 'struct Pair{key:Int, other:Int}
type Ref=borrow Pair
fn get(r:Ref)->Int {Pair_key(read(r))}
fn main()->Int {get(borrow(Pair(42,1)))}'
fixture once 'type Once=once fn(Int)->Int
fn use(f:Once)->Int { invoke(f,42) }
fn main()->Int {42}'
fixture record 'struct Pair {key:Int, other:Int}
type Owner=linear Pair
fn take(p:Owner)->Int {Pair_key(consume(p))}
fn main()->Int {take(linear(Pair(42,1)))}'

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
    answer=$("$compiler" run --target "$target" --entry BorrowTrace.main \
        "$base/../../../stdlib/resources/pool_protocol.rs.wvl" \
        "$base/transfer.rs.wvl" "$base/receipt.rs.wvl" "$base/borrow.rs.wvl")
    if [[ "$answer" != 42 ]]; then
        echo "$target borrow returned $answer" >&2
        exit 1
    fi
    answer=$("$compiler" run --target "$target" --entry RecordTrace.main \
        "$base/wrappers.rs.wvl" "$base/records.rs.wvl")
    if [[ "$answer" != 42 ]]; then
        echo "$target record transfer returned $answer" >&2
        exit 1
    fi
    trace=("$base/wrappers.rs.wvl" "$base/updates.rs.wvl")
    printf '11\n22\n33\n42\n42\n' >"$work/expected"
    "$compiler" run --target "$target" --entry UpdateTrace.main \
        "${trace[@]}" >"$work/out"
    diff -u "$work/expected" "$work/out"
    # The receiver must run first, even though only the replacement is kept.
    if "$compiler" run --target "$target" --entry UpdateTrace.receiverFault \
        "${trace[@]}" >"$work/out" 2>"$work/err"; then
        echo "$target discarded the failing receiver" >&2
        exit 1
    fi
    trapPattern='Wavelet[ _]trap|division by zero|divide by zero|/ by zero'
    if grep -Fxq 66 "$work/out" "$work/err" || ! grep -Eiq \
        "$trapPattern|badarith|DivideByZero" "$work/out" "$work/err"; then
        cat "$work/out" "$work/err" >&2
        exit 1
    fi
    for id in duplicate moved twice sameCall ownerUse updateMoved; do
        reject "$id" 'duplicate linear use'
    done
    for id in abandoned lostTicket dropped ownerLoss updateDropped; do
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
    reject consumeBorrow 'invalid consume'
    reject readRaw 'invalid read'
    reject borrowOwner 'invalid capability'
    reject borrowTicket 'invalid capability'
    reject escape 'invalid or cyclic signature escape'
    reject keyEscape 'invalid or cyclic signature escape'
    reject capture 'escaping borrow or mutable capture'
    reject borrowField 'invalid or cyclic signature Box_r'
    reject borrowCollection 'invalid collection element'
    reject rawView ': expected'
    reject viewMismatch ': expected'
    reject updateRaw 'expected Reject.A'
    reject updateMismatch 'expected Reject.A'
    reject updateIdentity 'expected ResourceId'
    reject nominal 'expected Reject.A'
    reject fieldAccess 'expected Reject.A'
    reject keyRaw 'expected ResourceId'
    reject ownerEscape 'invalid or cyclic signature leak'
    for id in output tokenOutput input tokenInput borrowInput keyInput \
        recordOutput linearRecord updateEntry; do
        reject "$id" 'expected an exported nullary entry'
    done
    if [[ "$target" != js ]]; then
        for id in borrowed once record nestedStruct cyclic variant; do
            reject "$id" 'unsupported signature'
        done
    fi
    echo "$target linear transfer, scalar views, record updates and rejection checks passed"
done
