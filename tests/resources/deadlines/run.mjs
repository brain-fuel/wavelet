// Test supervisor. SQLite children share only an isolated temporary cwd.
// All deadlines and observations use the same monotonic nanosecond clock.
import assert from 'node:assert/strict'
import {execFileSync, fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'

const work = mkdtempSync(join(tmpdir(), 'wvl-deadlines-'))
const db = new DatabaseSync(join(work, 'scratch.db'), {timeout: 0})
const workers = []
const now = process.hrtime.bigint
const ms = 1_000_000n

function worker() {
  const child = fork(new URL('../failure/worker.mjs', import.meta.url),
    [], {cwd: work})
  const closed = once(child, 'close')
  workers.push({child, closed})
  return {
    child, closed,
    async send(op, id) {
      const reply = once(child, 'message')
      child.send({op, id})
      const [answer] = await reply
      return answer
    }
  }
}

function queue(pool, capacity) {
  let owner = pool.openQueue(42n, capacity, 2n)
  function step(op, ...args) {
    let event
    pool.inspectQueue(op(owner, ...args), (next, row) => {
      owner = next
      event = row
      return 0n
    })
    return event
  }
  function claim(event, id, budget = 30000n) {
    assert.equal(pool.Dispatch_status(event), 'granted')
    assert.equal(pool.Dispatch_id(event), id)
    const ticket = pool.Dispatch_ticket(event)
    const issued = now()
    const deadline = issued + budget * ms
    let task
    pool.claimUntil(owner, deadline, (next, assigned) => {
      owner = next
      task = assigned
      return 0n
    })
    const check = at => step(pool.checkDeadline, ticket, at)
    assert.equal(pool.Dispatch_status(check(issued)), 'pending')
    return {
      ticket, deadline, check,
      complete: clean => step(pool.completeAt, task, clean, now())
    }
  }
  return {
    claim,
    submit: id => step(pool.submit, id),
    stop: () => step(pool.stopQueue),
    finish: () => pool.finishQueue(owner)
  }
}

function state(pool, event, status, held, waiting, stopped = false) {
  assert.deepEqual([
    pool.Dispatch_status(event), pool.Dispatch_held(event),
    pool.Dispatch_waiting(event), pool.Dispatch_stopped(event)
  ], [status, held, waiting, stopped])
}

// A timer may wake early. An actual clock sample decides expiration.
async function timer(lease) {
  let remaining
  do {
    remaining = lease.deadline - now()
    await delay(Math.max(1, Math.ceil(Number(remaining) / Number(ms))))
  } while (now() < lease.deadline)
  return lease.check(now())
}

async function stalledWorker(pool) {
  const q = queue(pool, 2n)
  const children = [worker(), worker()]
  await Promise.all(children.map(w => w.send('read')))
  const blocked = q.claim(q.submit(1n), 1n, 50n)
  const neighbor = q.claim(q.submit(2n), 2n)
  const wedged = children[Number(pool.slotOf(blocked.ticket))]
  const healthy = children[Number(pool.slotOf(neighbor.ticket))]
  assert.notEqual(wedged, healthy)
  assert.deepEqual(await wedged.send('suspend', 1), {suspended: [1]})
  state(pool, q.submit(3n), 'queued', 2n, 1n)
  state(pool, q.submit(4n), 'queued', 2n, 2n)
  state(pool, await timer(blocked), 'expired', 2n, 2n)
  assert.equal(wedged.child.exitCode, null)
  assert.equal(wedged.child.signalCode, null)
  assert.deepEqual(await healthy.send('read'), [])
  assert.throws(() => db.exec('BEGIN IMMEDIATE'), {
    code: 'ERR_SQLITE_ERROR', errcode: 5
  })
  state(pool, blocked.check(now()), 'expired', 2n, 2n)

  // Expiry alone cannot transfer a connection still holding a write lock.
  assert.ok(wedged.child.kill('SIGKILL'))
  assert.deepEqual(await wedged.closed, [null, 'SIGKILL'])
  state(pool, blocked.complete(false), 'retired', 1n, 2n)
  assert.deepEqual(await healthy.send('commit', 2), [2])

  // A short holder returns unused. Its outstanding timer must not expire
  // the next generation, even though it runs against the exact same slot.
  const brief = q.claim(neighbor.complete(true), 3n, 100n)
  const delayed = timer(brief)
  const next = q.claim(brief.complete(true), 4n)
  assert.equal(pool.slotOf(next.ticket), pool.slotOf(brief.ticket))
  assert.ok(pool.generation(next.ticket) > pool.generation(brief.ticket))
  state(pool, await delayed, 'stale', 1n, 0n)
  state(pool, next.check(now()), 'pending', 1n, 0n)
  state(pool, q.submit(5n), 'queued', 1n, 1n)
  state(pool, q.stop(), 'draining', 1n, 0n, true)
  assert.deepEqual(await healthy.send('commit', 4), [2, 4])
  state(pool, next.complete(true), 'returned', 0n, 0n, true)
  healthy.child.send({op: 'close'})
  assert.deepEqual(await healthy.closed, [0, null])
  q.stop()
  state(pool, q.finish(), 'closed', 0n, 0n, true)
}

function stalledSupervisor(pool) {
  const q = queue(pool, 1n)
  const late = q.claim(q.submit(6n), 6n, 20n)
  state(pool, q.submit(7n), 'queued', 1n, 1n)
  let fired = false
  const due = Math.max(1, Math.ceil(Number(late.deadline - now()) / Number(ms)))
  const alarm = setTimeout(() => {
    fired = true
    late.check(now())
  }, due)
  const resumeAt = now() + BigInt(due + 1) * ms
  try {
    // The synchronous pipe blocks this event loop while the child commits.
    // If it returns early, keep this turn occupied through the deadline.
    const file = fileURLToPath(new URL('./late.mjs', import.meta.url))
    const ack = execFileSync(process.execPath, [file], {
      cwd: work, input: 'commit 6', encoding: 'utf8', timeout: 5000
    })
    const gate = new Int32Array(new SharedArrayBuffer(4))
    while (now() < resumeAt) {
      Atomics.wait(gate, 0, 0, Number(resumeAt - now()) / Number(ms))
    }
    assert.ok(now() >= late.deadline)
    assert.equal(ack, 'committed 6')
    assert.equal(fired, false)
    // No checkDeadline notification has run since the initial pending check.
    state(pool, late.complete(true), 'retired', 0n, 0n, true)
  } finally {
    clearTimeout(alarm)
  }
  state(pool, q.submit(8n), 'closed', 0n, 0n, true)
  state(pool, q.finish(), 'closed', 0n, 0n, true)
}

let watchdog
try {
  const output = join(work, 'pool.mjs')
  execFileSync(process.argv[2], [
    'web', 'ResourcePool', 'stdlib/resources/pool_protocol.rs.wvl',
    'stdlib/resources/pool.rs.wvl', '-o', output
  ], {stdio: 'inherit'})
  const pool = await import(pathToFileURL(output))
  // Deliberately allow duplicate IDs so a replay is observable.
  db.exec('CREATE TABLE entries (id INTEGER NOT NULL)')
  await Promise.race([stalledWorker(pool), new Promise((_, reject) => {
    watchdog = setTimeout(() => reject(Error('worker timeout')), 15000)
  })])
  stalledSupervisor(pool)
  const entries = db.prepare('SELECT id FROM entries ORDER BY rowid').all()
  assert.deepEqual(entries.map(row => row.id), [2, 4, 6])
  console.log('SQLite deadline, join, stale timer and late commit passed')
} finally {
  clearTimeout(watchdog)
  for (const {child} of workers) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
  }
  await Promise.all(workers.map(w => w.closed))
  db.close()
  rmSync(work, {recursive: true})
}
