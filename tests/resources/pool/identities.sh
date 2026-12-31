#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$base/../../.." && pwd)
compiler=$(command -v "$1")
case "$compiler" in /*) ;; *) compiler="$PWD/$compiler";; esac
shift
if (( $# == 0 )); then
    set -- js ts go beam jvm clr wasm arm64-macos x86_64-linux
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"

reject() {
    local expected=$1
    shift
    if "$compiler" build --target "$target" "$@" -o "$work/bad" \
        >"$work/log" 2>&1; then
        echo "$target accepted $*" >&2
        exit 1
    fi
    grep -Fq "$expected" "$work/log" || { cat "$work/log" >&2; exit 1; }
    test ! -e "$work/bad"
}
cat > "$work/last.rs.wvl" <<'WVL'
module Last
export main
fn main() -> Int needs { State }
{
    let token = fresh_resource();
    if token == token { 42 } else { 0 }
}
WVL
# An optional rebuild puts only the test compiler's counter next to its
# limit. The last available identity must succeed and the next must trap.
if [[ ${WVL_CHECK_BOUNDARY:-0} == 1 ]]; then
    mkdir "$work/near"
    cp -R "$root/compiler" "$root/stdlib" "$root/wavelet.rs.wvl" "$work/near/"
    (
        cd "$work/near"
        file=compiler/native/link.rs.wvl
        sed 's/_Atomic I last=0;/_Atomic I last=INT64_MAX-1;/' "$root/$file" \
            > "$file"
        grep -q 'last=INT64_MAX-1' "$file"
        WVL_STDLIB="$PWD/stdlib" "$compiler" rebuild -o "$work/limit"
    )
fi
for target do
    test "$("$compiler" run --target "$target" "$base/token.rs.wvl")" = 42
    test "$("$compiler" run --target "$target" "$base/identity.rs.wvl")" = 42
    test "$("$compiler" run --target "$target" --entry PoolTrace.main \
        "$root/stdlib/resources/pool_protocol.rs.wvl" "$base/protocol.rs.wvl")" = 42
    reject 'expected ResourceId' "$base/invalid/cast.rs.wvl"
    reject 'expected an exported nullary entry' \
        --entry IdentityTrace.allocate "$base/identity.rs.wvl"
    sed 's/ needs { State }//' "$work/last.rs.wvl" > "$work/no-state.rs.wvl"
    reject 'undeclared effects' "$work/no-state.rs.wvl"
    for op in '<' '<=' '>' '>=' '+' '-' '*' '/' '%'; do
        case "$op" in
            '<'|'<='|'>'|'>=') result=Bool ;;
            *) result=Int ;;
        esac
        cat > "$work/op.rs.wvl" <<WVL
module BadOp
export main
fn main() -> $result needs { State } { fresh_resource() $op fresh_resource() }
WVL
        reject 'expected Int' "$work/op.rs.wvl"
    done
    cat > "$work/print.rs.wvl" <<'WVL'
module Expose
export main
fn main() -> Unit needs { State, Console } { print(fresh_resource()) }
WVL
    reject 'expected Int' "$work/print.rs.wvl"
    if [[ -x "$work/limit" && ( $target == arm64-macos || $target == x86_64-linux ) ]]; then
        test "$("$work/limit" run --target "$target" "$work/last.rs.wvl")" = 42
        if "$work/limit" run --target "$target" "$base/token.rs.wvl" \
            >"$work/log" 2>&1; then
            echo "$target failed to trap on resource exhaustion" >&2
            exit 1
        fi
        grep -Fq 'Wavelet trap 5' "$work/log" || { cat "$work/log"; exit 1; }
    fi
    echo "$target ResourceId and pool protocol checks passed"
done
