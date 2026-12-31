#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
wvl=${1:-wvl}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
pool=stdlib/resources/pool.rs.wvl
d=tests/resources/pool
"$wvl" format --check "$pool" "$d"
"$wvl" spec check "$d/pool.lawspec"
"$wvl" spec generate "$d/pool.lawspec" --target wavelet -o "$work/model.rs.wvl"
test "$("$wvl" exec PoolSmoke.main "$pool" "$d/main.rs.wvl")" = 42
test "$("$wvl" run "$d/token.rs.wvl")" = 42
test "$("$wvl" exec Incarnation.main "$pool" "$d/incarnation.rs.wvl")" = 42
"$wvl" web Incarnation "$pool" "$d/incarnation.rs.wvl" -o "$work/live.mjs"
node --input-type=module - "$work/live.mjs" <<'JS'
const pool = await import(process.argv[2])
for (let i = 0; i < 512; i++) {
    if (pool.main() !== 42n) throw Error('pool identity changed')
}
JS
# A regression to caller-assigned labels would accept a foreign lease.
sed 's/Live(y), x == y/Live(y), true/' "$pool" > "$work/reused.rs.wvl"
test "$("$wvl" exec Incarnation.main "$work/reused.rs.wvl" "$d/incarnation.rs.wvl")" = 0
# Hosted identities are opaque. Both the declaration and the operation
# must pass the checker before any target source may be written.
reject_hosted() {
    local target=$1 expected=$2
    shift 2
    if "$wvl" build --target "$target" "$@" -o "$work/token" >"$work/log" 2>&1; then
        echo "Unexpectedly accepted $* on $target" >&2
        exit 1
    fi
    grep -Fq "$expected" "$work/log" || { cat "$work/log" >&2; exit 1; }
    test ! -e "$work/token"
}
for target in ts go beam jvm clr wasm; do
    test "$("$wvl" run --target "$target" "$d/token.rs.wvl")" = 42
    test "$("$wvl" run --target "$target" "$d/identity.rs.wvl")" = 42
    reject_hosted "$target" "expected ResourceId" "$d/invalid/cast.rs.wvl"
    reject_hosted "$target" "expected an exported nullary entry" \
        --entry IdentityTrace.allocate "$d/identity.rs.wvl"
    printf 'module Unmarked\nexport main\nfn main() -> Bool { fresh_resource() == fresh_resource() }\n' > "$work/op.rs.wvl"
    reject_hosted "$target" "undeclared effects" "$work/op.rs.wvl"
    for op in '<' '<=' '>' '>=' '+' '-' '*' '/' '%'; do
        case "$op" in
            '<'|'<='|'>'|'>=') result=Bool ;;
            *) result=Int ;;
        esac
        printf 'module BadOp\nexport main\nfn main() -> %s needs { State } { fresh_resource() %s fresh_resource() }\n' \
            "$result" "$op" > "$work/op.rs.wvl"
        reject_hosted "$target" "expected Int" "$work/op.rs.wvl"
    done
    printf 'module Expose\nexport main\nfn main() -> Unit needs { State, Console } { print(fresh_resource()) }\n' > "$work/op.rs.wvl"
    reject_hosted "$target" "expected Int" "$work/op.rs.wvl"
done
# With Console imported, the private addition helper moves by one index.
cat > "$work/console.rs.wvl" <<'EOF'
module IdentityIO
export main
fn main() -> Int needs { State, Console } {
    let one = fresh_resource();
    let output = print(31);
    if one == fresh_resource() { 0 } else { 42 }
}
EOF
test "$("$wvl" run --target wasm "$work/console.rs.wvl")" = $'31\n42'
"$wvl" build --target wasm "$d/token.rs.wvl" -o "$work/token.wasm"
node --input-type=module - "$work/token.wasm" <<'JS'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const bytes = readFileSync(process.argv[2])
const program = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(program), [])
assert.deepEqual(WebAssembly.Module.exports(program),
    [{name: 'Token.main', kind: 'function'}])
const entry = module => new WebAssembly.Instance(module).exports['Token.main']
const main = entry(program)
for (let i = 0; i < 512; i++) assert.equal(main(), 42n)

// Change only this fixture's global initializer to MAX_I64 - 2. Token.main
// draws twice. A second call must trap before writing a wrapped value.
const init = Buffer.from([6, 6, 1, 126, 1, 66, 0, 11])
const offset = bytes.indexOf(init)
assert.ok(offset >= 8)
assert.equal(offset, bytes.lastIndexOf(init))
const value = [0xfd, ...Array(8).fill(0xff), 0] // signed LEB128
const near = Buffer.from([6, 5 + value.length, 1, 126, 1, 66, ...value, 11])
const testModule = new WebAssembly.Module(Buffer.concat([
    bytes.subarray(0, offset), near, bytes.subarray(offset + init.length)
]))
const first = entry(testModule)
assert.equal(first(), 42n)
assert.throws(first, WebAssembly.RuntimeError)
assert.throws(first, WebAssembly.RuntimeError)
assert.equal(entry(testModule)(), 42n)
JS
for target in arm64-macos x86_64-linux; do
    if "$wvl" build --target "$target" "$d/token.rs.wvl" -o "$work/token" >"$work/log" 2>&1; then
        echo "Unexpectedly lowered ResourceId for $target" >&2
        exit 1
    fi
    grep -Fq 'unsupported signature' "$work/log"
    test ! -e "$work/token"
done
sample() {
    "$wvl" spec test "$d/pool.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$1" --count 512 --seed 42
}
sample "$pool"
reject() {
    local input="$d/invalid/$1.rs.wvl"
    local module
    module=$(awk 'NR==1 {print $2}' "$input")
    if "$wvl" exec "$module.main" "$pool" "$input" > "$work/log" 2>&1; then
        echo "Unexpectedly accepted $input" >&2
        exit 1
    fi
    grep -F "$2" "$work/log"
}
reject duplicate "duplicate linear use"
reject alias "duplicate linear use"
reject abandoned "unconsumed linear values"
reject unwrapped "invalid consume"
reject forged "unknown value"
reject ambient "undeclared effects"
reject cast "expected ResourceId"
reject premature "requires failed"
sed 's/if n == g/if n > 0/' "$pool" > "$work/mutant.rs.wvl"
if sample "$work/mutant.rs.wvl" > "$work/log" 2>&1; then
    echo "Generation mutant passed" >&2
    exit 1
fi
grep -F 'failed law An old generation cannot release the replacement holder' "$work/log"
