// Test-only child. The parent supplies an isolated temporary cwd.
import assert from 'node:assert/strict'
import {DatabaseSync, constants} from 'node:sqlite'

assert.ok(process.send)
const db = new DatabaseSync('scratch.db', {timeout: 0})
const rows = () => db.prepare('SELECT id FROM entries ORDER BY rowid').all()
  .map(r => r.id)

process.on('message', ({op, id}) => {
  if (op === 'close') {
    db.close()
    process.disconnect()
    return
  }
  if (op === 'read') {
    process.send(rows())
    return
  }
  db.exec('BEGIN IMMEDIATE')
  db.prepare('INSERT INTO entries VALUES (?)').run(id)
  if (op === 'suspend') {
    // Keep the write lock and the request open until the parent kills us.
    process.send({suspended: rows()})
    return
  }
  if (op === 'refuseRollback') {
    db.setAuthorizer((action, command) =>
      action === constants.SQLITE_TRANSACTION && command === 'ROLLBACK'
        ? constants.SQLITE_DENY : constants.SQLITE_OK)
    assert.throws(() => db.exec('ROLLBACK'), {
      code: 'ERR_SQLITE_ERROR', errcode: 23
    })
    assert.ok(db.isTransaction)
    process.send({denied: rows()})
    return
  }
  db.exec('COMMIT')
  if (op === 'loseAck') process.exit(23)
  assert.equal(op, 'commit')
  process.send(rows())
})
