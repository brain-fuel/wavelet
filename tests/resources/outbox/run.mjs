import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'

const sender = new DatabaseSync('sender.db', {timeout: 0})
const receiver = new DatabaseSync('receiver.db', {timeout: 0})
const live = new Set()
const rows = (db, sql) => db.prepare(sql).all().map(row => Object.values(row))
const effects = () => rows(receiver, 'SELECT * FROM effects ORDER BY stream,id')
const pending = () => rows(sender,
  'SELECT stream,id,amount FROM jobs WHERE done=0 ORDER BY stream,id')

function site(name, generation = 0, point = '-') {
  const proc = fork('./site.mjs', [name, point, String(generation)], {
    serialization: 'advanced'
  })
  const joined = once(proc, 'close')
  const api = {
    async send(...command) {
      const reply = once(proc, 'message', {signal: AbortSignal.timeout(15000)})
      proc.send(command)
      const [value] = await Promise.race([reply, joined.then(() => {
        throw Error(name + ' exited before reply')
      })])
      return value
    },
    async kill() {
      proc.kill('SIGKILL')
      assert.deepEqual(await joined, [null, 'SIGKILL'])
      live.delete(api)
    },
    async stop() {
      proc.send(['stop'])
      assert.deepEqual(await joined, [0, null])
      live.delete(api)
    }
  }
  live.add(api)
  return api
}

const busy = db => assert.throws(() => db.exec('BEGIN IMMEDIATE'), {errcode: 5})
async function deliver(dest, request, expected) {
  const {status, receipt} = await dest.send('deliver', ...request)
  assert.equal(status, expected)
  assert.deepEqual(receipt, ['applied', 'replay'].includes(expected) ? request : [])
  return receipt
}

try {
  sender.exec(`
    CREATE TABLE sender(generation INTEGER NOT NULL) STRICT;
    INSERT INTO sender VALUES (1);
    CREATE TABLE jobs(stream INTEGER, id INTEGER, amount INTEGER NOT NULL
      CHECK(amount>0), done INTEGER DEFAULT 0, PRIMARY KEY(stream,id)) STRICT;
    INSERT INTO jobs(stream,id,amount) VALUES (1,1,10),(1,2,20),(2,1,10);`)
  receiver.exec(`
    CREATE TABLE floors(stream INTEGER PRIMARY KEY, base INTEGER NOT NULL) STRICT;
    INSERT INTO floors VALUES (1,0),(2,0);
    CREATE TABLE receipts(stream INTEGER,id INTEGER,amount INTEGER NOT NULL
      CHECK(amount>0), PRIMARY KEY(stream,id)) STRICT;
    CREATE TABLE effects(stream INTEGER,id INTEGER,amount INTEGER) STRICT;`)

  const old = site('sender', 1)
  const request = await old.send('read', 1n, 1n)
  const dest = site('receiver')
  for (const point of ['during', 'before']) {
    const crash = site('receiver', 0, point)
    assert.equal(await crash.send('deliver', ...request), point)
    busy(receiver)
    assert.deepEqual(effects(), [])
    await deliver(dest, request, 'busy')
    await crash.kill()
    assert.deepEqual(effects(), [])
  }
  const silent = site('receiver', 0, 'after')
  assert.equal(await silent.send('deliver', ...request), 'after')
  assert.deepEqual(effects(), [[1, 1, 10]])
  assert.equal(pending().length, 3)
  await silent.kill()
  const receipt = await deliver(dest, request, 'replay')
  await deliver(dest, [1n, 1n, 11n], 'refused')
  await deliver(dest, [1n, 3n, 0n], 'refused')
  const interrupted = site('sender', 1, 'before')
  assert.equal(await interrupted.send('ack', 1n, 1n, ...receipt), 'before')
  busy(sender)
  assert.equal(await old.send('ack', 1n, 1n, ...receipt), 'busy')
  await interrupted.kill()
  assert.equal(pending().length, 3)
  sender.exec('UPDATE sender SET generation=2')
  assert.equal(await old.send('ack', 1n, 1n, ...receipt), 'refused')
  await old.stop()
  const next = site('sender', 2)
  const retry = await next.send('read', 1n, 1n)
  assert.deepEqual(retry, request)
  const confirmed = await deliver(dest, retry, 'replay')
  for (const [s,i,a] of [[2n,1n,10n],[1n,2n,10n],[1n,1n,11n]]) {
    assert.equal(await next.send('ack', 1n, 1n, s, i, a), 'refused')
  }
  assert.equal(await next.send('ack', 1n, 1n, ...confirmed), 'acknowledged')
  assert.equal(await next.send('ack', 1n, 1n, ...confirmed), 'refused')
  const second = await next.send('read', 1n, 2n)
  const other = site('receiver')
  const results = await Promise.all([dest, other].map(d => d.send('deliver', ...second)))
  assert.equal(results.filter(r => r.status === 'applied').length, 1)
  assert.ok(results.every(r => ['busy','replay','applied'].includes(r.status)))
  await other.stop()
  // Sender vanishes after the remote commit and before it handles any receipt.
  await next.kill()
  assert.deepEqual(pending(), [[1, 2, 20], [2, 1, 10]])
  sender.exec('UPDATE sender SET generation=3')
  const final = site('sender', 3)
  for (const [s,i,status] of [[1n,2n,'replay'],[2n,1n,'applied']]) {
    const result = await deliver(dest, await final.send('read', s, i), status)
    assert.equal(await final.send('ack', s, i, ...result), 'acknowledged')
  }
  assert.deepEqual(pending(), [])
  assert.deepEqual(effects(), [[1,1,10], [1,2,20], [2,1,10]])
  assert.deepEqual(rows(receiver,'SELECT * FROM receipts ORDER BY stream,id'), effects())
  console.log('Two-store delivery passed five crash windows and three unique effects')
  for (const db of [sender,receiver]) {
    assert.deepEqual(rows(db,'PRAGMA integrity_check'), [['ok']])
  }
  await final.stop()
  await dest.stop()
} finally {
  await Promise.allSettled([...live].map(site => site.kill()))
  sender.close()
  receiver.close()
}
