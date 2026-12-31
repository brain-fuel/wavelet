#!/usr/bin/env bash
# Closing one cursor leaves its siblings open. Revocation affects all
# cursors sharing a grant, including those created after the helper returns.
set -euo pipefail
wvl=$(command -v "${1:-${WVL:-wvl}}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
base=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cd "$work"
mkdir tree
printf x >tree/one
printf yz >tree/two
cat >grants.json <<'JSON'
{"version":1,"readers":{"one":"tree/one","two":"tree/two"},
 "directories":{"tree":"tree"},
 "writers":{"first":"out1","second":"out2"}}
JSON

failed=0
rejected=0
executed=0
check() {
    local name=$1 expected=$2 output=$1.cjs actual
    shift 2
    if "$wvl" build --target js --entry Probe.main "$name.rs.wvl" "$@" \
        -o "$output" >build.out 2>build.err; then
        if [[ $expected == closed || $expected == revoked || $expected == inconsistent ]]; then
            echo "$name accepted, expected compile-time $expected error" >&2
        elif actual=$(node "$output" --grants grants.json) && \
            [[ $actual == "$expected" ]]; then
            ((executed+=1))
            return
        else
            echo "$name expected $expected, got $actual" >&2
        fi
    elif [[ -e $output ]]; then
        echo "$name left a compiled artifact after rejection" >&2
    elif [[ $expected == closed || $expected == revoked || $expected == inconsistent ]] && \
        grep -Eq "[[:space:]]$expected([[:space:]]|$)" build.err; then
        ((rejected+=1))
        return
    else
        echo "$name unexpected compiler failure" >&2
        cat build.err >&2
    fi
    ((failed+=1))
}

reader() {
    # Restrict substitution to the call and final read in main, preserving
    # the full set of helpers in each otherwise identical program.
    sed -e "s|let done = stop(a);|let done = $2;|" \
        -e "s|read_all_bytes(b)|read_all_bytes($3)|" \
        "$base/readers.rs.wvl" > "$1.rs.wvl"
    check "$1" "$4"
}
reader direct-close         'close_reader(a)'  a closed
reader direct-revoke        'revoke_reader(a)' b revoked
reader close-self           'stop(a)'          a closed
reader revoke-self          'ban(a)'           a revoked
reader close-other-cursor   'stop(a)'          b 1
reader revoke-other-cursor  'ban(a)'           b revoked
reader close-other-grant    'stop(a)'          c 2
reader revoke-other-grant   'ban(a)'           c 2
reader close-chain          'chain(a)'         a closed
reader close-select-second  'second(c, a)'     a closed
reader preserve-first       'second(c, a)'     c 2
reader close-branches       'both(true, a)'    a closed
reader return-bytes         'count(c)'         a 1
reader reacquire-revoked    'ban(a)'  'reader("one")' revoked
reader reacquire-closed     'stop(a)' 'reader("one")' 1
reader close-forward        'later(a)'         a closed

reader close-recursive     'recur(a, 2)'       a closed
reader close-moved         'moved(a)'          a closed
reader invoke-helper       'invoke(stop, a)'   a closed
reader invoke-primitive    'invoke(close_reader, a)' a closed
reader invoke-independent  'invoke(stop, a)'   b 1
reader alias-helper        'stop; let used = done(a)' a closed
reader alias-primitive     'close_reader; let used = done(a)' a closed
reader alias-count         'count; let used = done(b)' a 1
reader choose-same         'if true {stop} else {close_reader}; let used = done(a)' a closed
reader via-callback        'dispatch(ban, a)' b revoked
reader callback-other      'dispatch(stop, a)' c 2
reader literal-right       'fixed()' b revoked
reader require-literal     'ban(a); let again = fixed()' c revoked
reader argument-expired    'laterArg(a, stop(a))' c closed
reader argument-ok         'laterArg(a, stop(b))' c 2

# A branch may use a private grant. A possible revocation on either
# branch forbids later use, while distinct held handles must still agree.
reader maybe-held          'maybe(false)' b revoked
reader maybe-reopen        'maybe(true)' 'reader("one")' revoked
reader maybe-unrelated     'maybe(true)' c 2
reader mixed-end           'if true {stop(a)} else {ban(a)}' c inconsistent
reader mixed-cursor        'if true {stop(a)} else {stop(b)}' c inconsistent

# The caller is supplied before the unit that declares dispose.
cat > helper.rs.wvl <<'WVL'
module Helper
grants
export dispose
fn dispose(r: Reader) -> Unit needs { Streams } { close_reader(r) }
WVL
sed -e 's/^grants$/grants\
import Helper (dispose)/' -e 's/let done = stop(a);/let done = dispose(b);/' \
    "$base/readers.rs.wvl" > imported.rs.wvl
check imported closed helper.rs.wvl
sed 's/dispose(b)/dispose(a)/' imported.rs.wvl > separate.rs.wvl
check separate 1 helper.rs.wvl

# Other grant classes use the same helper-call effect propagation.
extra() {
    { printf 'module Probe\ngrants\nexport main\n'; cat; } > "$1.rs.wvl"
    check "$1" "$2"
}
extra writer-close closed <<'WVL'
fn finish(w: Writer) -> Unit needs { Streams } { close_writer(w) }
fn main() -> Int needs { Streams }
{
    let output = writer("first");
    let finished = finish(output);
    write_all(output, utf8("x"))
}
WVL
extra writer-revoke revoked <<'WVL'
fn withdraw(w: Writer) -> Unit needs { Streams } { revoke_writer(w) }
fn main() -> Int needs { Streams }
{
    let output = writer("first");
    let finished = withdraw(output);
    write_all(output, utf8("x"))
}
WVL
extra writer-independent 2 <<'WVL'
fn withdraw(w: Writer) -> Unit needs { Streams } { revoke_writer(w) }
fn main() -> Int needs { Streams }
{
    let first = writer("first");
    let second = writer("second");
    let finished = withdraw(first);
    write_all(second, utf8("ok"))
}
WVL
extra directory-child revoked <<'WVL'
fn withdraw(d: Directory) -> Unit needs { Files } { revoke_directory(d) }
fn main() -> Int needs { Files, Streams }
{
    let tree = directory("tree");
    let child = open_source(tree, "one");
    let done = withdraw(tree);
    byte_len(read_all_bytes(child))
}
WVL
extra tool-revoke revoked <<'WVL'
fn withdraw(t: Tool) -> Unit needs { Process } { revoke_tool(t) }
fn main() -> Int needs { Process }
{
    let first = tool("copy");
    let second = tool("copy");
    let done = withdraw(first);
    let again = revoke_tool(second);
    42
}
WVL

echo "Grant helpers: $rejected rejected, $executed executed, $failed failed"
test "$failed" = 0
test "$rejected" = 30
test "$executed" = 13
test "$(cat out2)" = ok
