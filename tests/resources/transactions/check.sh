#!/usr/bin/env bash
# Test-only SQLite adapter. Never connect to a supplied or application DB.
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$PWD/.disabled"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
reject() {
    printf 'module Bad\nimport ScopedTransaction (View,stage)\nexport main\n%s\nfn main()->Int {42}\n' "$2" >"$tmp/bad.rs.wvl"
    if "$wvl" web Bad stdlib/resources/transaction.rs.wvl "$tmp/bad.rs.wvl" \
        -o "$tmp/bad.mjs" >"$tmp/log" 2>&1; then
        echo "expected rejection for $1" >&2
        exit 1
    fi
    grep -F "$1" "$tmp/log" || { cat "$tmp/log" >&2; exit 1; }
    test ! -e "$tmp/bad.mjs"
}
reject 'invalid or cyclic signature bad' 'fn bad(v: View)->View {v}'
reject 'invalid or cyclic signature Leak_view' 'struct Leak {view: View}'
reject 'escaping borrow or mutable capture' 'type Ret = fn(Int) -> Int
fn remember(v: View, n: Int)->Int {n}
fn bad(v: View) -> Ret {remember(v)}'
reject 'undeclared effects' 'fn bad(v: View)->Bool {stage(v)}'
reject 'unknown value' 'fn bad(v: View)->Int {Ticket_id(read(v))}'

node --input-type=module - "$wvl" <<'NODE'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {pathToFileURL} from 'node:url'

const work = mkdtempSync(join(tmpdir(), 'wvl-sqlite-'))
const file = join(work, 'probe.sqlite')
const src = 'tests/resources/transactions/'
const pkg = join(work, 'node_modules/transaction-probe')
const host = join(pkg, 'host.mjs')
const module = join(work, 'transactions.mjs')
let db, peer

try {
  mkdirSync(pkg, {recursive: true})
  copyFileSync(src + 'host.mjs', host)
  execFileSync(process.argv[2], [
    'web', 'Transactions', 'stdlib/resources/transaction.rs.wvl',
    'stdlib/resources/pool_protocol.rs.wvl', 'stdlib/resources/pool.rs.wvl',
    src + 'host.rs.wvl', src + 'transactions.rs.wvl',
    '-o', module
  ], {stdio: 'inherit'})
  const adapter = await import(pathToFileURL(host))
  const {invoke, events, fault} = adapter
  const app = await import(pathToFileURL(module))
  const {publish, publishOnce, refuse, crash} = app
  db = new DatabaseSync(file, {timeout: 0})
  db.exec('PRAGMA journal_mode=DELETE')
  db.exec('CREATE TABLE changes (source TEXT NOT NULL)')
  peer = new DatabaseSync(file, {timeout: 0})
  adapter.attach(db, peer)
  function confirm(rows, ...trace) {
    assert.ok(!db.isOpen || !db.isTransaction)
    assert.equal(peer.isTransaction, false)
    const actual = peer.prepare('SELECT source FROM changes').all()
    assert.deepEqual(actual.map(x => x.source), Array(rows).fill('worker'))
    assert.deepEqual(events.splice(0), trace)
  }

  assert.equal(invoke(publish), 'committed')
  confirm(1, 'open', 'staged', 'commit')
  assert.equal(invoke(refuse), 'refused')
  confirm(1, 'open', 'staged', 'rollback')
  fault.cancel = new AbortController()
  fault.cancel.abort()
  assert.equal(invoke(publish), 'cancelled')
  confirm(1, 'open', 'rollback')
  fault.cancel = new AbortController()
  assert.equal(invoke(publish), 'cancelled')
  confirm(1, 'open', 'staged', 'rollback')
  fault.cancel = null

  assert.throws(() => invoke(crash), /requires failed/)
  confirm(1, 'open', 'staged', 'unwind')
  // Both connections can now take a write lock. No sleeps or polling.
  peer.exec("BEGIN IMMEDIATE; INSERT INTO changes VALUES ('peer')")
  assert.equal(invoke(publishOnce), 'busy')
  assert.deepEqual(events.splice(0), ['SQLITE_BUSY'])
  assert.equal(peer.isTransaction, true)
  assert.equal(db.isTransaction, false)
  assert.equal(invoke(publish), 'busy then committed')
  confirm(2, 'SQLITE_BUSY', 'peer released', 'open', 'staged', 'commit')

  // An existing read transaction permits BEGIN IMMEDIATE and staging,
  // then blocks COMMIT. Do not replay the callback on this later BUSY.
  peer.exec('BEGIN')
  peer.prepare('SELECT * FROM changes').get()
  assert.throws(() => invoke(publish), {code: 'ERR_SQLITE_ERROR', errcode: 5})
  assert.equal(peer.isTransaction, true)
  peer.exec('ROLLBACK')
  confirm(2, 'open', 'staged', 'unwind')

  fault.dropAck = true
  assert.equal(invoke(publish), 'retired')
  confirm(3, 'open', 'staged', 'commit', 'retired')
  assert.equal(db.isOpen, false)
  assert.equal(invoke(publish), 'retired')
  confirm(3)

  db = new DatabaseSync(file, {timeout: 0})
  adapter.attach(db, peer)
  fault.dropAck = false
  fault.refuseRollback = true
  assert.equal(invoke(refuse), 'retired')
  assert.equal(db.isOpen, false)
  confirm(3, 'open', 'staged', 'rollback denied', 'retired')
  peer.exec('BEGIN IMMEDIATE; ROLLBACK')
  db = new DatabaseSync(file, {timeout: 0})
  adapter.attach(db, peer)
  fault.refuseRollback = false
  peer.exec('BEGIN IMMEDIATE')
  assert.equal(invoke(app.pooled), 42n)
  assert.deepEqual(events.splice(0), ['SQLITE_BUSY', 'SQLITE_BUSY'])
  peer.exec('ROLLBACK')
  fault.cancel = new AbortController()
  assert.equal(invoke(app.pooled), 42n)
  confirm(3, 'open', 'staged', 'rollback', 'open', 'rollback')
  fault.cancel = null
  assert.equal(invoke(app.pooled), 42n)
  confirm(4, 'open', 'staged', 'commit', 'open', 'staged', 'rollback')
  fault.dropAck = true
  assert.equal(invoke(app.pooled), 43n)
  confirm(5, 'open', 'staged', 'commit', 'retired')
  assert.equal(db.isOpen, false)
  console.log('SQLite commit, cancellation, locks, trap, retirement and pooled reuse passed')
} finally {
  if (peer?.isOpen) peer.close()
  if (db?.isOpen) db.close()
  rmSync(work, {recursive: true})
}
NODE
