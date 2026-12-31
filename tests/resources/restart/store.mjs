// Test-only SQLite adapter loaded from a disposable fixture package.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'

assert.ok(process.send)
const db = new DatabaseSync('scratch.db', {timeout: 0})
function query(sql) {
  const statement = db.prepare(sql)
  statement.setReadBigInts(true)
  return statement
}

export function beginWrite() {
  db.exec('BEGIN IMMEDIATE')
  return db.isTransaction
}
export function currentEpoch() {
  return query('SELECT epoch FROM account').get().epoch
}
export function intent(id) {
  return query('SELECT amount FROM intents WHERE id=?').get(id)?.amount ?? 0n
}
export function receipt(id) {
  return query('SELECT amount FROM receipts WHERE id=?').get(id)?.amount ?? 0n
}
export function addOnce(epoch, id, amount) {
  assert.ok(db.isTransaction)
  const change = db.prepare(
    'UPDATE account SET balance=balance+? WHERE epoch=?'
  ).run(amount, epoch)
  assert.equal(change.changes, 1)
  db.prepare('INSERT INTO effects VALUES (?,?,?)').run(id, amount, epoch)
  db.prepare('INSERT INTO receipts VALUES (?,?,?)').run(id, amount, epoch)
  return true
}
export function commitWrite() {
  db.exec('COMMIT')
  return !db.isTransaction
}
export function discardWrite() {
  db.exec('ROLLBACK')
  return !db.isTransaction
}

// The durable generation and work list are acquired in one write transaction.
export function takeover() {
  beginWrite()
  const epoch = query('UPDATE account SET epoch=epoch+1 RETURNING epoch')
    .get().epoch
  const jobs = query('SELECT id,amount FROM intents ORDER BY id').all()
  commitWrite()
  return {epoch, jobs}
}
export function close() {
  assert.equal(db.isTransaction, false)
  db.close()
}
