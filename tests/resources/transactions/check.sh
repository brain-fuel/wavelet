#!/usr/bin/env bash
# Test-only SQLite adapter. Never connect to a supplied or application DB.
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$PWD/.disabled"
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
    'web', 'Transactions', src + 'host.rs.wvl', src + 'transactions.rs.wvl',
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
  console.log('SQLite commit, cancellation, locks, trap and retirement passed')
} finally {
  if (peer?.isOpen) peer.close()
  if (db?.isOpen) db.close()
  rmSync(work, {recursive: true})
}
NODE
