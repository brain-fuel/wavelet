import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'

const sender = new DatabaseSync('sender.db', {timeout: 0})
const receiver = new DatabaseSync('receiver.db', {timeout: 0})
const live = new Set()
const rows = (db, sql) => db.prepare(sql).all().map(row => Object.values(row))
const effects = () => rows(receiver, 'SELECT * FROM effects ORDER BY stream,id')
const accounts = () => rows(sender,
  'SELECT stream,head,balance FROM accounts ORDER BY stream')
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
    CREATE TABLE floors(stream INTEGER PRIMARY KEY, base INTEGER NOT NULL) STRICT;
    INSERT INTO floors VALUES (1,0),(2,0);
    CREATE TABLE sender(generation INTEGER NOT NULL) STRICT;
    INSERT INTO sender VALUES (1);
    CREATE TABLE accounts(stream INTEGER PRIMARY KEY,
      head INTEGER NOT NULL CHECK(head>=0),
      balance INTEGER NOT NULL CHECK(balance>=0)) STRICT;
    INSERT INTO accounts VALUES (1,0,150),(2,0,10);
    CREATE TABLE jobs(stream INTEGER, id INTEGER, amount INTEGER NOT NULL
      CHECK(amount>0), done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)),
      PRIMARY KEY(stream,id)) STRICT;
    CREATE TRIGGER immutable BEFORE UPDATE OF stream,id,amount ON jobs
      BEGIN SELECT RAISE(ABORT,'immutable job'); END;`)
  receiver.exec(`
    CREATE TABLE floors(stream INTEGER PRIMARY KEY, base INTEGER NOT NULL) STRICT;
    INSERT INTO floors VALUES (1,0),(2,0);
    CREATE TABLE receipts(stream INTEGER,id INTEGER,amount INTEGER NOT NULL
      CHECK(amount>0), PRIMARY KEY(stream,id)) STRICT;
    CREATE TABLE effects(stream INTEGER,id INTEGER,amount INTEGER) STRICT;`)

  const old = site('sender', 1)
  const first = [1n, 1n, 10n]
  for (const args of [[1n,2n,10n],[1n,1n,0n],[3n,1n,1n],[1n,1n,151n]]) {
    assert.equal(await old.send('admit', ...args), 'refused')
  }
  sender.exec(`CREATE TRIGGER blocked BEFORE INSERT ON jobs
    BEGIN SELECT RAISE(IGNORE); END;`)
  assert.equal(await old.send('admit', ...first), 'refused')
  sender.exec('DROP TRIGGER blocked')
  assert.deepEqual(accounts(), [[1,0,150],[2,0,10]])
  assert.deepEqual(pending(), [])
  // No other connection can observe the debit or send an uncommitted job.
  const conflict = [1n, 1n, 11n]
  for (const point of ['debit', 'before']) {
    const crash = site('sender', 1, point)
    assert.equal(await crash.send('admit', ...first), point)
    busy(sender)
    assert.deepEqual(await old.send('read', 1n, 1n), [1n,1n,0n])
    assert.deepEqual(accounts(), [[1,0,150],[2,0,10]])
    assert.deepEqual(pending(), [])
    for (const args of [first, conflict]) {
      assert.equal(await old.send('admit', ...args), 'busy')
    }
    await crash.kill()
    assert.deepEqual(accounts(), [[1,0,150],[2,0,10]])
    assert.deepEqual(pending(), [])
  }
  const lostAdmission = site('sender', 1, 'after')
  assert.equal(await lostAdmission.send('admit', ...first), 'after')
  assert.deepEqual(accounts(), [[1,1,140],[2,0,10]])
  assert.deepEqual(pending(), [[1,1,10]])
  assert.equal(await old.send('admit', ...conflict), 'refused')
  await lostAdmission.kill()
  const competitor = site('sender', 1)
  assert.equal(await competitor.send('admit', ...first), 'existing')
  assert.equal(await competitor.send('admit', ...conflict), 'refused')
  const secondJob = [1n,2n,20n]
  const race = await Promise.all([old,competitor].map(
    client => client.send('admit', ...secondJob)))
  assert.equal(race.filter(status => status === 'admitted').length, 1)
  assert.ok(race.every(status => ['busy','existing','admitted'].includes(status)))
  for (const client of [old,competitor]) {
    assert.equal(await client.send('admit', ...secondJob), 'existing')
  }
  await competitor.stop()
  assert.equal(await old.send('admit', 2n, 1n, 10n), 'admitted')
  assert.equal(await old.send('admit', 2n, 1n, 10n), 'existing')
  assert.throws(() => sender.exec('UPDATE jobs SET amount=42'), /immutable job/)
  assert.deepEqual(accounts(), [[1,2,120],[2,1,0]])
  assert.deepEqual(pending(), [[1,1,10],[1,2,20],[2,1,10]])
  console.log('Source debit and job admission passed three crashes and a race')
  const request = await old.send('read', 1n, 1n)
  assert.deepEqual(request, first)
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
  await deliver(dest, [3n, 1n, 10n], 'refused')
  const interrupted = site('sender', 1, 'before')
  assert.equal(await interrupted.send('ack', 1n, 1n, ...receipt), 'before')
  busy(sender)
  assert.equal(await old.send('ack', 1n, 1n, ...receipt), 'busy')
  await interrupted.kill()
  assert.equal(pending().length, 3)
  sender.exec('UPDATE sender SET generation=2')
  assert.equal(await old.send('ack', 1n, 1n, ...receipt), 'refused')
  assert.equal(await old.send('admit', ...first), 'refused')
  assert.equal(await old.send('admit', 1n, 3n, 30n), 'refused')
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
  // Complete job 4 before job 3. A missing receipt or local acknowledgement
  // must keep the cutoff behind the gap, even with later rows present.
  assert.equal(await final.send('admit', 1n, 3n, 30n), 'admitted')
  assert.equal(await final.send('admit', 1n, 4n, 40n), 'admitted')
  assert.deepEqual(accounts(), [[1,4,50],[2,1,0]])
  const fourth = await deliver(dest, await final.send('read', 1n, 4n), 'applied')
  assert.equal(await final.send('ack', 1n, 4n, ...fourth), 'acknowledged')
  const third = await deliver(dest, await final.send('read', 1n, 3n), 'applied')
  assert.equal(await final.send('release', 1n, 4n), 'gap')
  const stale = site('sender', 2)
  assert.equal(await stale.send('release', 1n, 2n), 'refused')
  await stale.stop()
  const forgotten = site('sender', 3, 'after')
  assert.equal(await forgotten.send('release', 1n, 2n), 'after')
  await forgotten.kill()
  const firstCut = await final.send('cutoff', 1n)
  assert.deepEqual(firstCut, [1n, 2n])
  assert.deepEqual(rows(sender,'SELECT id FROM jobs WHERE stream=1 ORDER BY id'), [[3],[4]])
  await deliver(dest, request, 'replay')
  const pruning = site('receiver', 0, 'before')
  assert.equal(await pruning.send('collect', ...firstCut), 'before')
  await deliver(dest, request, 'busy')
  await pruning.kill()
  await deliver(dest, request, 'replay')
  assert.equal(await dest.send('collect', ...firstCut), 'retired')
  await deliver(dest, request, 'refused')
  await deliver(dest, [2n, 1n, 10n], 'replay')
  assert.deepEqual(rows(receiver, 'SELECT stream,id FROM receipts ORDER BY stream,id'),
    [[1,3],[1,4],[2,1]])
  assert.equal(await final.send('ack', 1n, 3n, ...third), 'acknowledged')
  assert.equal(await final.send('release', 1n, 4n), 'retired')
  const cut = await final.send('cutoff', 1n)
  assert.deepEqual(cut, [1n,4n])
  assert.equal(await dest.send('collect', 1n, 5n), 'gap')
  const lost = site('receiver', 0, 'after')
  assert.equal(await lost.send('collect', ...cut), 'after')
  await lost.kill()
  assert.equal(await dest.send('collect', ...firstCut), 'obsolete')
  assert.equal(await dest.send('collect', ...cut), 'obsolete')
  for (const payload of [request,second,third,fourth]) {
    await deliver(dest, payload, 'refused')
  }
  assert.deepEqual(effects(), [[1,1,10],[1,2,20],[1,3,30],[1,4,40],[2,1,10]])
  for (const db of [sender,receiver]) {
    assert.deepEqual(rows(db,'SELECT * FROM floors ORDER BY stream'), [[1,4],[2,0]])
  }
  assert.deepEqual(rows(receiver,'SELECT * FROM receipts'), [[2,1,10]])
  console.log('Two-store cleanup passed three more crashes, a gap and four late retries')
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
