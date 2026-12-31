import assert from 'node:assert/strict'
import {execFileSync, fork} from 'node:child_process'
import {once} from 'node:events'
import {copyFileSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

const work = mkdtempSync(join(tmpdir(), 'wvl-restart-'))
const src = 'tests/resources/restart/'
const db = new DatabaseSync(join(work, 'scratch.db'), {timeout: 0})
const actors = []

function spawn(role) {
  const child = fork(join(work, 'actor.mjs'), [role], {
    cwd: work, serialization: 'advanced'
  })
  const joined = once(child, 'close')
  actors.push({child, joined})
  async function exchange(command) {
    const reply = once(child, 'message')
    if (command !== undefined) child.send(command)
    const [answer] = await Promise.race([
      reply, joined.then(() => { throw Error(role + ' stopped before reply') })
    ])
    return answer
  }
  return {child, joined, exchange}
}

function verify(epoch, balance, rows) {
  const account = db.prepare('SELECT epoch, balance FROM account').get()
  assert.deepEqual([account.epoch, account.balance], [epoch, balance])
  for (const table of ['effects', 'receipts']) {
    const sql = 'SELECT id, amount, epoch FROM ' + table + ' ORDER BY id'
    const actual = db.prepare(sql).all().map(r => [r.id, r.amount, r.epoch])
    assert.deepEqual(actual, rows)
  }
}

async function exercise() {
  const first = spawn('supervisor')
  const grant = await first.exchange()
  assert.deepEqual(grant, {epoch: 1n, id: 3n, amount: 30n})
  const worker = spawn('worker')
  assert.equal(await worker.exchange(grant), 'paused')
  assert.equal(await first.exchange('fault'), 'fault window')
  verify(1, 10, [[1, 10, 1]])
  assert.throws(() => db.exec('BEGIN IMMEDIATE'), {
    code: 'ERR_SQLITE_ERROR', errcode: 5
  })
  assert.ok(first.child.kill('SIGKILL'))
  assert.deepEqual(await first.joined, [null, 'SIGKILL'])

  const next = spawn('supervisor')
  assert.equal((await next.exchange()).epoch, 2n)
  // The old worker's job has no receipt. Only the epoch bars its write.
  assert.equal(await worker.exchange('resume'), 'fenced')
  assert.deepEqual(await worker.joined, [0, null])
  verify(2, 10, [[1, 10, 1]])
  assert.deepEqual(await next.exchange('recover'),
    ['recorded', 'committed', 'committed'])
  assert.deepEqual(await next.joined, [0, null])
  const expected = [[1, 10, 1], [2, 20, 2], [3, 30, 2]]
  verify(2, 60, expected)

  const again = spawn('supervisor')
  assert.equal((await again.exchange()).epoch, 3n)
  assert.deepEqual(await again.exchange('recover'),
    ['recorded', 'recorded', 'recorded'])
  assert.deepEqual(await again.joined, [0, null])
  verify(3, 60, expected)
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
}

let timer
try {
  const pkg = join(work, 'node_modules/restart-fixture')
  mkdirSync(pkg, {recursive: true})
  copyFileSync(src + 'store.mjs', join(pkg, 'store.mjs'))
  copyFileSync(src + 'actor.mjs', join(work, 'actor.mjs'))
  execFileSync(process.argv[2], [
    'web', 'Restart', 'stdlib/resources/pool_protocol.rs.wvl',
    'stdlib/resources/pool.rs.wvl', src + 'store.rs.wvl',
    src + 'restart.rs.wvl', '-o', join(work, 'restart.mjs')
  ], {stdio: 'inherit'})
  db.exec(`
    CREATE TABLE account (epoch INTEGER, balance INTEGER) STRICT;
    INSERT INTO account VALUES (0, 0);
    CREATE TABLE intents (
      id INTEGER PRIMARY KEY, amount INTEGER NOT NULL CHECK(amount>0)
    ) STRICT;
    INSERT INTO intents VALUES (1,10), (2,20), (3,30);
    CREATE TABLE receipts (
      id INTEGER PRIMARY KEY, amount INTEGER NOT NULL CHECK(amount>0),
      epoch INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE effects (id INTEGER, amount INTEGER, epoch INTEGER);
  `)
  await Promise.race([exercise(), new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('supervisor timeout')), 15000)
  })])
  console.log('SQLite supervisor recovery, fencing and reconciliation passed')
} finally {
  clearTimeout(timer)
  for (const {child} of actors) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
  }
  await Promise.all(actors.map(actor => actor.joined))
  db.close()
  rmSync(work, {recursive: true})
}
