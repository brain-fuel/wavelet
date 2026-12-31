#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-${WVL:-wvl}}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
base=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cd "$work"
printf x >one
printf yz >two
printf unused >spare
cat >grants.json <<'JSON'
{"version":1,"readers":{"one":"one","two":"two","spare":"spare"}}
JSON
cp "$base/actions.rs.wvl" .
failed=0
probe() {
    local name=$1 expect=$2 action=$3 final=$4 actual
    cat > "$name.rs.wvl" <<WVL
module Probe
grants
import Actions (
    dispatch, relay, run, swap, observe, finish, ban, closeLast, elsewhere,
    examine, sendName, cancel, chain, partial, mapped, tagged
)
export main
${5:-}
fn main() -> Int needs { Streams }
{
    let a = reader("one");
    let b = reader("one");
    let c = reader("two");
    let done = $action;
    $final
}
WVL
    if "$wvl" build --target js --entry Probe.main "$name.rs.wvl" \
        actions.rs.wvl -o "$name.cjs" >log 2>&1; then
        if [[ $expect != [0-9]* ]]; then
            echo "$name accepted, expected $expect" >&2
        elif actual=$(node "$name.cjs" --grants grants.json) && \
            [[ $actual == "$expect" ]]; then
            return
        else
            echo "$name expected $expect, got $actual" >&2
        fi
    elif [[ $expect != [0-9]* && ! -e $name.cjs ]] && grep -Fq "$expect" log; then
        return
    else
        echo "$name unexpected compiler error" >&2
        cat log >&2
    fi
    ((failed+=1))
}
a='byte_len(read_all_bytes(a))'
b='byte_len(read_all_bytes(b))'
c='byte_len(read_all_bytes(c))'
stale='use of closed or revoked resource'

# A read advances just the chosen cursor. A close ends it. Revocation
# invalidates both cursors for the same authority, preserving the other one.
probe measure 1 'run(a,examine)' "done + $a"
probe observe 0 'dispatch(observe,a)' "$a"
probe close-self "$stale" 'dispatch(finish,a)' "$a"
probe close-other 1 'dispatch(finish,a)' "$b"
probe revoke-self "$stale" 'dispatch(ban,a)' "$a"
probe revoke-other "$stale" 'dispatch(ban,a)' "$b"
probe revoke-independent 2 'dispatch(ban,a)' "$c"
probe primitive-close 1 'dispatch(close_reader,a)' "$b"
probe primitive-revoke "$stale" 'dispatch(revoke_reader,a)' "$b"
probe twice 1 'dispatch(observe,a); let x=dispatch(finish,a)' "$b"

# Propagate aliases, argument permutations and recursive forwarding.
probe forwarded 0 'relay(a,observe)' "$a"
probe forwarded-close "$stale" 'relay(a,finish)' "$a"
probe recursive 1 'chain(finish,a,2)' "$b"
probe recursive-revoke "$stale" 'chain(ban,a,2)' "$b"
probe alias 1 'finish; let x=dispatch(done,a)' "$b"
probe choice 1 'dispatch(if true { finish } else { close_reader },a)' "$b"
probe mixed 'inconsistent resource lifetime' \
    'dispatch(if true { finish } else { observe },a)' "$b"
probe second 2 'swap(a,closeLast,c)' "$c"
probe first "$stale" 'swap(a,closeLast,c)' "$a"

probe transfer 1 'mapped(finish,a)' "$b"
probe transfer-revoked "$stale" 'mapped(ban,a)' "$b"
probe tagged 1 'tagged(a,2,partial)' "$b"
probe tagged-closed "$stale" 'tagged(a,2,partial)' "$a"

# Strictly local rights and literal name parameters also have effects.
probe private-stale "$stale" 'dispatch(elsewhere,a)' "$c"
probe private-independent 1 'dispatch(elsewhere,a)' "$a"
probe literal "$stale" 'sendName("one",cancel)' "$b"
probe named-independent 1 'sendName("two",cancel)' "$a"
probe requires 'reacquisition of revoked grant' \
    'cancel("spare"); let x=dispatch(observe,a)' "$b"

# Captured or abstract functions can still revoke an argument.
probe partial "$stale" 'dispatch(bind(partial,1),a)' "$b"
probe unresolved "$stale" '0' '42' '
type Action = fn(Reader) -> Unit needs Streams
fn invalid(f: Action,r: Reader) -> Int needs { Streams } {
    let done=dispatch(f,r);
    byte_len(read_all_bytes(r))
}'
test "$failed" = 0
echo 'Higher-order grant effects passed.'
