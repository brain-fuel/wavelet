// Test-only adapter. The harness supplies two handles to its temporary file.
// No SQL strings, paths or connection objects cross the Wavelet boundary.
import assert from 'node:assert/strict'

let db, peer, serial = 0n, active = 0n
export const events = []
export const fault = {dropAck: false, refuseRollback: false, cancel: null}

export function attach(primary, competitor) {
  db = primary
  peer = competitor
}

function check(id) {
  assert.ok(id > 0n && id === active && db.isTransaction)
}

export function startWrite() {
  if (!db.isOpen) return -1n
  assert.equal(active, 0n)
  try {
    db.exec('BEGIN IMMEDIATE')
  } catch (error) {
    if (error.code !== 'ERR_SQLITE_ERROR' || error.errcode !== 5) throw error
    assert.equal(db.isTransaction, false)
    events.push('SQLITE_BUSY')
    return 0n
  }
  active = ++serial
  events.push('open')
  return active
}

export function releasePeer() {
  if (!peer.isTransaction) return false
  peer.exec('ROLLBACK')
  events.push('peer released')
  return true
}

const count = conn => conn.prepare('SELECT count(*) AS n FROM changes').get().n
export function stageRow(id) {
  check(id)
  db.exec("INSERT INTO changes VALUES ('worker')")
  // The staged row is live and invisible to the independent connection.
  assert.equal(count(db), count(peer) + 1)
  events.push('staged')
  fault.cancel?.abort()
  return true
}

export function cancelled(id) {
  check(id)
  return fault.cancel?.signal.aborted ?? false
}

export function undoWrite(id) {
  check(id)
  if (fault.refuseRollback) {
    events.push('rollback denied')
    return false
  }
  db.exec('ROLLBACK')
  active = 0n
  events.push('rollback')
  return !db.isTransaction
}

export function commitWrite(id) {
  check(id)
  db.exec('COMMIT')
  events.push('commit')
  // The only injected delivery fault. SQLite really committed, but the
  // Wavelet caller does not receive positive confirmation.
  if (fault.dropAck) return false
  active = 0n
  return true
}

export function retireWrite(id) {
  assert.equal(id, active)
  assert.equal(db.isTransaction, fault.refuseRollback)
  db.close()
  active = 0n
  events.push('retired')
  return !db.isOpen
}

// A trap skips the rest of the compiled Wavelet callback. The host owns
// emergency cleanup at the boundary, including when a contract throws.
export function invoke(action) {
  assert.equal(active, 0n)
  try {
    return action()
  } finally {
    if (active && db.isOpen && db.isTransaction) {
      db.exec('ROLLBACK')
      active = 0n
      events.push('unwind')
    }
  }
}
