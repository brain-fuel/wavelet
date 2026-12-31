#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-${WVL:-wvl}}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
base=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cd "$work"
mkdir tree
printf x >tree/x
printf yz >tree/y
cat >grants.json <<'JSON'
{"version":1,"readers":{"one":"tree/x","two":"tree/y"},
 "directories":{"tree":"tree"},"writers":{"out":"out"}}
JSON
cp "$base/factory.rs.wvl" .
failed=0
probe() {
    local name=$1 want=$2 body=$3 form=${4:-import}
    local file=$1.rs.wvl out=$1.cjs actual
    local files=("$file")
    printf 'module Probe\ngrants\n' > "$file"
    if [[ $form == import ]]; then
        echo 'import Factory (one, other, pass, second, both, branch, root,
            openPart, source, siblings, output, command, recursive,
            byName, forwardName, banName, namedPart)' >> "$file"
        files+=(factory.rs.wvl)
    fi
    cat >> "$file" <<WVL
export main
fn main() -> Int needs { Files, Streams, Process }
{
    $body
}
WVL
    if [[ $form == local ]]; then
        sed -n '/^fn /,$p' factory.rs.wvl >> "$file"
    fi
    if [[ $form == unknown ]]; then
        sed '/^fn main/,$d' "$file" > temp
        cat >>temp <<'WVL'
type Open = fn(Text) -> Reader needs Streams
fn supply(f: Open) -> Reader needs { Streams } { invoke(f,"one") }
fn main() -> Int { 42 }
WVL
        mv temp "$file"
    fi
    if "$wvl" build --target js --entry Probe.main "${files[@]}" \
        -o "$out" > log 2>&1; then
        if [[ $want != [0-9]* ]]; then
            echo "$name compiled, expected $want" >&2
        elif actual=$(node "$out" --grants grants.json) && [[ $actual == "$want" ]]; then
            return
        else
            echo "$name expected $want, got $actual" >&2
        fi
    elif [[ $want != [0-9]* && ! -e $out ]] && grep -Fq "$want" log; then
        return
    else
        echo "$name unexpected compiler failure" >&2
        cat log >&2
    fi
    ((failed+=1))
}

expired='closed or revoked resource'
overlap='overlapping resource arguments'
moved='use of transferred resource'
# Same-module forward references and imported results, both direct and nested.
probe named "$expired" 'let a=one(); let b=reader("one"); let z=revoke_reader(a); byte_len(read_all_bytes(b))' local
probe sibling 1 'let a=one(); let b=one(); let z=close_reader(a); byte_len(read_all_bytes(b))'
probe sibling-ban "$expired" 'let a=one(); let b=one(); let z=revoke_reader(a); byte_len(read_all_bytes(b))'
probe nested "$overlap" 'both(pass(one()), reader("one"))'
probe branch "$overlap" 'both(branch(false), reader("one"))'
probe recur "$overlap" 'both(recursive(2), one())'
probe independent 3 'both(one(), reader("two"))'
probe alias "$overlap" 'let factory=one; both(factory(), one())'
probe invoke "$overlap" 'both(invoke(pass, one()), one())'
probe primitive "$overlap" 'both(invoke(reader, "one"), one())'
probe selected "$overlap" 'let f=if true { pass } else { pass }; both(f(one()), one())'

# A transfer consumes only the returned handle. A fresh allocation consumes none.
probe moved "$moved" 'let a=one(); let b=pass(a); byte_len(read_all_bytes(a))'
probe first 1 'let a=one(); let b=reader("two"); let c=second(a,b); byte_len(read_all_bytes(a))'
probe chose "$moved" 'let a=one(); let b=reader("two"); let c=second(a,b); byte_len(read_all_bytes(b))'
probe fresh 2 'let a=one(); let b=other(a); both(a,b)' local
probe stale-fresh "$expired" 'let a=one(); let b=other(a); let c=reader("two"); let z=revoke_reader(b); byte_len(read_all_bytes(c))'

# Source siblings can coexist, while a revoke on the directory reaches both.
probe siblings 3 'let d=root(); siblings(d)'
probe derived "$expired" 'let d=root(); let a=openPart(d,"x"); let z=revoke_directory(d); byte_len(read_all_bytes(a))'
probe inside "$expired" 'let a=source(); let z=revoke_directory(directory("tree")); byte_len(read_all_bytes(a))'
probe parent "$expired" 'let d=root(); let a=open_source(d,"x"); let z=revoke_directory(root()); byte_len(read_all_bytes(a))'
probe writer 'reacquisition of revoked grant' 'let a=output(); let z=revoke_writer(a); let b=writer("out"); 0'
probe tool "$expired" 'let a=command(); let b=tool("copy"); let z=revoke_tool(b); let u=revoke_tool(a); 0'
# Text formals are instantiated with the right literal at each call.
probe text "$overlap" 'both(one(), byName("one"))'
probe text-invoke "$overlap" 'both(invoke(byName, "one"), one())'
probe text-distinct 3 'both(byName("one"), byName("two"))'
probe text-revoke "$expired" 'let a=one(); let r=banName("one"); byte_len(read_all_bytes(a))'
probe text-reopen 'reacquisition of revoked grant' 'let r=banName("one"); let a=byName("one"); 0'
probe text-unrelated 1 'let r=banName("two"); byte_len(read_all_bytes(one()))'
probe text-forward "$overlap" 'both(one(),forwardName(reader("two"),"one"))' local
probe text-parent "$expired" 'let a=namedPart("tree"); let r=revoke_directory(root()); byte_len(read_all_bytes(a))'
probe unknown 'unresolved grant-returning callback' '42' unknown
test "$failed" = 0
echo 'Grant return checks passed.'
