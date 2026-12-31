#!/bin/sh
# Supply WVL_OLD to also verify that the earlier compiler allowed each alias.
set -eu
base=$(cd "$(dirname "$0")" && pwd)
wvl=${WVL:-wvl}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
rejected() {
    if [ -n "${WVL_OLD:-}" ]; then
        test "$("$WVL_OLD" run "$1")" = 42
    fi
    if "$wvl" run "$1" >"$work/out" 2>&1; then
        echo "accepted alias of $2" >&2
        exit 1
    fi
    if ! grep -Fq "cannot alias transient resource $2" "$work/out"; then
        cat "$work/out" >&2
        exit 1
    fi
}
test "$("$wvl" run "$base/allowed.rs.wvl")" = 42
test "$("$wvl" run "$base/conditional.rs.wvl")" = 42
rejected "$base/stack.rs.wvl" Stack
rejected "$base/buffer.py.wvl" Buffer
rejected "$base/grant.rs.wvl" @grant.Directory
for resource in Stack Buffer Arena WriteLease Checkpoint ExprId \
    Directory Reader Writer Tool Arguments Child; do
    case "$resource" in
        Directory|Reader|Writer|Tool|Arguments|Child) name="@grant.$resource" ;;
        *) name=$resource ;;
    esac
    cat > "$work/parameter.rs.wvl" <<WVL
module ParameterAlias
grants
export main

fn inspect(item: $resource) -> Int
{
    let duplicate = (item);
    42
}

fn main() -> Int
{
    42
}
WVL
    rejected "$work/parameter.rs.wvl" "$name"
done
test "$("$wvl" run "$base/transfer.rs.wvl")" = 42
transferred() {
    if [ -n "${WVL_BEFORE_TRANSFER:-}" ]; then
        test "$("$WVL_BEFORE_TRANSFER" run "$base/$1.rs.wvl")" = 42
    fi
    if "$wvl" run "$base/$1.rs.wvl" >"$work/out" 2>&1; then
        echo "accepted reuse after transfer in $1" >&2
        exit 1
    fi
    grep -Fq "use of transferred resource $2" "$work/out" || {
        cat "$work/out" >&2
        exit 1
    }
}
transferred indirect s
transferred from-branch b
transferred from-reader r
echo 'Resource alias and transfer checks passed.'
