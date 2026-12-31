#!/usr/bin/env bash
set -euo pipefail
compiler=$1
shift
if (($# == 0)); then
    set -- js ts go beam jvm clr wasm arm64-macos x86_64-linux
fi
base=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cp -R "$base"/{valid,shadow,badname,return,effect} "$work/"

# Independent answers in source order. Each choice leaves a division by zero
# unevaluated. The parameter hides a global function only inside local().
{
    printf '%s\n' 9 6 21 22 91
    # Truth table rows FF, FT, TF, TT with bits for !a, &&, || and !=.
    printf '%s\n' 8 11 3 6
    # Two short-circuit guards, Boolean precedence, arithmetic and grouping.
    printf '%s\n' 2 3 1 53 10
} > "$work/expected"

reject() {
    local fixture=$1 reason=$2
    local path="$work/$fixture/main.rs.wvl" artifact="$work/$fixture/output"
    if "$compiler" build --target "$target" "$path" -o "$artifact" \
        >"$work/out" 2>"$work/err"; then
        echo "$target accepted $fixture" >&2
        exit 1
    fi
    if [[ -e "$artifact" ]] || ! grep -Fq "$fixture/main.rs.wvl:$reason" "$work/err"; then
        echo "$target failed to reject $fixture for $reason" >&2
        cat "$work/out" "$work/err" >&2
        exit 1
    fi
}

for target do
    "$compiler" run --target "$target" "$work/valid/run.rs.wvl" >"$work/actual"
    diff -u "$work/expected" "$work/actual"
    reject shadow '8:5: shadowed'
    reject badname '8:5: unknown value'
    reject return '8:5: expected Int'
    reject effect '8:13: undeclared effects'
    echo "$target semantics passed"
done
