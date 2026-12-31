#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
compiler=$1
shift
if (($# == 0)); then
    set -- js ts go beam jvm clr wasm arm64-macos x86_64-linux
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cp -R "$base/scalar" "$base/text" "$work/"
scalar="$work/scalar/edges.rs.wvl"
text="$work/text/runes.rs.wvl"
chars="$work/text/scalars.rs.wvl"
count=0
fail() {
    printf 'FAILED %s %s\n' "$target" "$1" >&2
    cat "$work/out" "$work/err" >&2
    exit 1
}
expect() {
    printf '%s\n' "$3" >"$work/expected"
    "$compiler" run --target "$target" --entry "$2" "$1" \
        >"$work/out" 2>"$work/err" || fail "$2"
    cmp "$work/expected" "$work/out" || fail "$2"
    count=$((count + 1))
}
reject() {
    if "$compiler" run --target "$target" --entry "$2" "$1" \
        >"$work/out" 2>"$work/err"; then
        fail "$2"
    fi
    # Compiler errors, missing SDKs and unrelated tool failures cannot pass.
    grep -Eiq "$3" "$work/out" "$work/err" || fail "$2"
    count=$((count + 1))
}
trapPattern='Wavelet[ _]trap|Wavelet: unreachable'
overflow="$trapPattern|integer overflow|arithmetic operation resulted in an overflow"
overflow="$overflow|long overflow|divide result unrepresentable"
zero="$trapPattern|division by zero|divide by zero|remainder by zero"
zero="$zero|/ by zero|badarith|DivideByZero"
for target do
    expect "$scalar" Edges.main $'5\n7\n4\n3\n6\n2\n42'
    expect "$scalar" Edges.truth true
    expect "$scalar" Edges.silent 123
    reject "$scalar" Edges.quotient "$overflow"
    reject "$scalar" Edges.overflow "$overflow"
    reject "$scalar" Edges.trapped "$zero"
    reject "$scalar" Edges.badPost "$trapPattern|ensures failed"
    case "$target" in
        js|ts|go|beam|jvm|clr)
            expect "$text" Runes.main 42
            expect "$text" Runes.greet 'Ωé🐢'
            for e in under over reversed; do
                reject "$text" "Runes.$e" "$trapPattern|out of range"
            done
            expect "$chars" Scalars.main 42
            expect "$chars" Scalars.last '🐢'
            reject "$chars" Scalars.bounds "$trapPattern|index out of range"
            reject "$chars" Scalars.surrogate "$trapPattern|invalid Unicode scalar"
            reject "$chars" Scalars.wrapped "$trapPattern|character out of range"
            ;;
        *)
            path="$work/unsupported-$target"
            if "$compiler" build --target "$target" "$text" -o "$path" \
                >"$work/out" 2>"$work/err"; then
                fail Runes.main
            fi
            grep -q 'Runes.wrap: unsupported signature' "$work/err" || fail Runes.main
            test ! -e "$path" || fail Runes.main
            count=$((count + 1))
            ;;
    esac
    printf '%s passed (%s cumulative)\n' "$target" "$count"
done
