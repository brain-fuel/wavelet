#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$root/names.rs.wvl" "$work/"
"$1" web M "$work/names.rs.wvl" -o "$work/names.mjs"
"$1" web bundle "$work/names.rs.wvl" -o "$work/bundle.mjs"
cd "$work"
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import * as single from './names.mjs'
import * as bundle from './bundle.mjs'
assert.deepEqual(Object.keys(bundle), ['M'])
assert.ok(Object.isFrozen(bundle.M))
const names = ['identity','len','word','Object','Math','Number','BigInt','Array','Map']
for (const api of [single, bundle.M]) {
  assert.deepEqual(Object.keys(api).sort(), [...names].sort())
  for (const [i,key] of names.entries()) {
    assert.equal(api[key](34n), 34n + BigInt(i))
  }
}
console.log('Web exports preserve nine names in single modules and bundles')
JS
