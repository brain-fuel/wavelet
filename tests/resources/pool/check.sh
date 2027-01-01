#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
wvl=${1:-wvl}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
pool=stdlib/resources/pool.rs.wvl
protocol=stdlib/resources/pool_protocol.rs.wvl
d=tests/resources/pool
"$wvl" format --check "$pool" "$protocol" "$d"
"$wvl" spec check "$d/pool.lawspec"
"$wvl" spec generate "$d/pool.lawspec" --target wavelet -o "$work/model.rs.wvl"
test "$("$wvl" exec PoolSmoke.main "$protocol" "$pool" "$d/main.rs.wvl")" = 42
test "$("$wvl" exec Incarnation.main "$protocol" "$pool" "$d/incarnation.rs.wvl")" = 42
"$wvl" web Incarnation "$protocol" "$pool" "$d/incarnation.rs.wvl" -o "$work/live.mjs"
node --input-type=module - "$work/live.mjs" <<'JS'
const pool = await import(process.argv[2])
for (let i = 0; i < 512; i++) {
    if (pool.main() !== 42n) throw Error('pool identity changed')
}
JS
# A regression to caller-assigned labels would accept a foreign lease.
sed 's/a == b/true/' "$protocol" > "$work/reused.rs.wvl"
test "$("$wvl" exec Incarnation.main "$work/reused.rs.wvl" "$pool" "$d/incarnation.rs.wvl")" = 0
# Seed only a temporary map so the final usable generation is reachable.
sed 's/Stamps_empty()/Stamps_put(Stamps_empty(), 0, -9223372036854775806)/' \
    "$pool" > "$work/near.rs.wvl"
test "$("$wvl" exec PoolExhaustion.main "$protocol" "$work/near.rs.wvl" \
    "$d/exhaustion.rs.wvl")" = 42
bash tests/resources/workers/check.sh "$wvl"
# Use the same positive and negative programs for every scalar target.
bash "$d/identities.sh" "$wvl"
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
sample() {
    "$wvl" spec test "$d/pool.lawspec" --bindings "$d/bindings.rs.wvl" \
        --bindings "$1" --bindings "$pool" --count 512 --seed 42
}
sample "$protocol"
reject() {
    local input="$d/invalid/$1.rs.wvl"
    local module
    module=$(awk 'NR==1 {print $2}' "$input")
    if "$wvl" exec "$module.main" "$protocol" "$pool" "$input" > "$work/log" 2>&1; then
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
sed 's/if stamp == generation/if stamp > 0/' "$protocol" > "$work/mutant.rs.wvl"
if sample "$work/mutant.rs.wvl" > "$work/log" 2>&1; then
    echo "Generation mutant passed" >&2
    exit 1
fi
grep -F 'failed law An old generation cannot release the replacement holder' "$work/log"
