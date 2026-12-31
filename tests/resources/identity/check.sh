#!/usr/bin/env bash
# Compare statically known authorities and dynamically resolved grant objects.
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
base=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cp "$base"/*.rs.wvl "$work/"
cd "$work"
mkdir tree other
printf x > tree/x
printf xy > tree/y
printf abc > other/a
cat >grants.json <<'JSON'
{"version":1,"directories":{"tree":"tree","other":"other"},
 "readers":{"one":"tree/x","two":"tree/y"},"writers":{"marker":"created"}}
JSON

reject() {
    local want=$1
    shift
    if "$@" >out 2>err; then echo "accepted $*"; exit 1; fi
    grep -Fq "$want" err || { cat err >&2; exit 1; }
}
invalid() {
    local msg=$1
    cat >probe.rs.wvl <<WVL
module Probe
grants
export main
$2
fn main() -> Int {42}
WVL
    if [[ -n ${WVL_PRIOR:-} ]]; then
        test "$("$WVL_PRIOR" run probe.rs.wvl)" = 42
    fi
    reject "$msg" "$wvl" build --target js probe.rs.wvl -o refused.cjs
    test ! -e refused.cjs
}
overlap='overlapping resource arguments'
stale='use of closed or revoked resource'
join='inconsistent resource lifetime across paths'
reject "$overlap" "$wvl" build --target js literal.rs.wvl -o refused.cjs
reject "$stale" "$wvl" build --target js parent.rs.wvl -o refused.cjs
test ! -e refused.cjs
for resource in Reader Writer Directory Tool; do
    case $resource in
        Reader) acquire=reader; effect=Streams ;;
        Writer) acquire=writer; effect=Streams ;;
        Directory) acquire=directory; effect=Files ;;
        Tool) acquire=tool; effect=Process ;;
    esac
    invalid "$overlap" "
fn pair(x: $resource, y: $resource) -> Int {42}
fn probe() -> Int needs {$effect} {
    let a = $acquire(\"key\");
    let prefix = text_concat(\"k\",\"e\");
    let alias = prefix;
    pair(a,$acquire(text_concat(alias,\"y\")))
}"
    invalid "$stale" "
fn probe() -> Unit needs {$effect} {
    let a = $acquire(text_concat(\"k\",text_concat(\"e\",\"y\")));
    let b = $acquire(\"key\");
    let done = revoke_$acquire(a);
    revoke_$acquire(b)
}"
    invalid 'reacquisition of revoked grant' "
fn probe() -> $resource needs {$effect} {
    let a = $acquire(\"key\");
    let done = revoke_$acquire(a);
    $acquire(text_concat(\"\",\"key\"))
}"
    invalid "$overlap" "
fn pair(x: $resource, y: $resource) -> Int {42}
fn pass(x: $resource) -> $resource {x}
fn probe() -> Int needs {$effect} {
    let a = $acquire(\"key\");
    let b = $acquire(\"key\");
    pair(pass(a), b)
}"
    invalid "$stale" "
fn probe() -> Unit needs {$effect} {
    let a = $acquire(\"key\");
    let b = $acquire(\"key\");
    let done = revoke_$acquire(a);
    revoke_$acquire(b)
}"
    invalid 'reacquisition of revoked grant' "
fn probe() -> $resource needs {$effect} {
    let a = $acquire(\"key\");
    let done = revoke_$acquire(a);
    $acquire(\"key\")
}"
done
for stream in reader writer; do
    invalid "$stale" "
fn probe() -> Unit needs {Streams} {
    let a = $stream(\"key\");
    let done = close_$stream(a);
    close_$stream(a)
}"
done
invalid "$join" 'fn use(a: Reader,b: Reader,flag: Bool)->Unit needs {Streams} {
    if flag {close_reader(a)} else {close_reader(b)}
}'
invalid "$join" 'enum Flag { On, Off }
fn use(a: Reader,b: Reader,flag: Flag)->Unit needs {Streams} {
    cases(flag, On(), close_reader(a), Off(), close_reader(b))
}'
invalid "$stale" 'fn use(a: Reader,flag: Bool)->Unit needs {Streams} {
    let closed = if flag {close_reader(a)} else {close_reader(a)};
    close_reader(a)
}'
for entry in same different named distinct independent inherited sequential balanced; do
    "$wvl" build --target js --entry "Dynamic.$entry" dynamic.rs.wvl -o "$entry.cjs"
done
run() { node "$1.cjs" --grants grants.json; }
for entry in same named inherited; do
    reject 'overlapping grant arguments' run "$entry"
    test ! -e created
done
test "$(run different)" = 3
test "$(cat created)" = ran
test "$(run distinct)" = 3
test "$(run sequential)" = 1
test "$(run balanced)" = 42
test "$(node independent.cjs --grants grants.json --audit-grants 2>stats)" = 3
node -e 'const stats = JSON.parse(require("node:fs").readFileSync("stats","utf8"))
if (stats.opened !== 2 || stats.closed !== 2 || stats.automatic || stats.active)
    throw Error("unexpected stream lifetime")'
echo 'Grant identity, branch lifetimes and runtime overlap checks passed'
