// Test fixture. Each worker owns exactly one SQLite connection.
import {parentPort, workerData} from 'node:worker_threads'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'

const db = new DatabaseSync(workerData, {timeout: 0})
const rows = () => db.prepare('SELECT id FROM jobs ORDER BY id').all()
  .map(row => row.id)

parentPort.on('message', ({op, id}) => {
  switch (op) {
    case 'init':
      db.exec('CREATE TABLE jobs (id INTEGER PRIMARY KEY)')
      break
    case 'stage':
      assert.equal(db.isTransaction, false)
      db.exec('BEGIN IMMEDIATE')
      db.prepare('INSERT INTO jobs VALUES (?)').run(id)
      break
    case 'rollback':
      db.exec('ROLLBACK')
      break
    case 'commit':
      db.exec('COMMIT')
      break
    case 'disconnect':
      // Deliberately lose the acknowledgement after a real durable write.
      db.exec('COMMIT')
      db.close()
      parentPort.close()
      return
    case 'rows':
      break
    case 'close':
      assert.equal(db.isTransaction, false)
      db.close()
      parentPort.postMessage('closed')
      parentPort.close()
      return
    default:
      throw Error('unrecognized database operation')
  }
  parentPort.postMessage(rows())
})
