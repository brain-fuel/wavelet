#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
compiler=$1
shift
if (($# == 0)); then
    set -- wasm arm64-macos x86_64-linux
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
cp "$base"/char/points.rs.wvl "$work/"
input="$work/points.rs.wvl"
for target do
    test "$("$compiler" run --target "$target" "$input")" = 42
    for bad in negative high surrogate huge; do
        if "$compiler" run --target "$target" --entry "Points.$bad" "$input" \
            >"$work/out" 2>&1; then
            echo "$target accepted $bad" >&2
            exit 1
        fi
        grep -E 'Wavelet trap 4|Wavelet: unreachable' "$work/out" >/dev/null \
            || { cat "$work/out" >&2; exit 1; }
    done
    if "$compiler" build --target "$target" --entry Points.glyph "$input" \
        -o "$work/glyph" >"$work/out" 2>&1; then exit 1; fi
    grep -q 'Char entry output is unsupported' "$work/out"
    test ! -e "$work/glyph"
    if [[ $target == wasm ]]; then
        "$compiler" build --target wasm "$input" -o "$work/points.wasm"
        node - "$work/points.wasm" <<'NODE'
const assert = require('node:assert/strict')
const file = require('node:fs').readFileSync(process.argv[2])
const abi = new WebAssembly.Instance(new WebAssembly.Module(file)).exports
assert.deepEqual(Object.keys(abi), ['Points.main'])
assert.equal(abi['Points.main'](), 42n)
NODE
    fi
    echo "$target Char passed"
done
