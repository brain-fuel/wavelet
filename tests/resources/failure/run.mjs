// Test-only orchestrator. Each child owns its connection. The compiled
// Wavelet queue owns admission, handoff, retirement and shutdown.
import assert from 'node:assert/strict'
import {fork, execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {pathToFileURL} from 'node:url'

const work = mkdtempSync(join(tmpdir(), 'wvl-failure-'))
const children = []
const lost = Symbol('no acknowledgement')

function worker() {
  const child = fork(new URL('./worker.mjs', import.meta.url), [], {cwd: work})
  const suspended = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const notices = []
  let pending, dead = false

  child.on('message', value => {
    if (value.suspended) return suspended.resolve(value.suspended)
    pending.resolve(value)
    pending = undefined
  })
  // Exit and close can both report a lost connection. Only the first
  // notification may deliver failure to the in-flight operation.
  function disconnect(event, code, signal) {
    notices.push([event, code, signal])
    if (dead) return
    dead = true
    pending?.resolve(lost)
    pending = undefined
  }
  child.on('exit', (...args) => disconnect('exit', ...args))
  child.on('close', (...args) => {
    disconnect('close', ...args)
    closed.resolve(notices)
  })
  children.push({child, closed: closed.promise})
  return {
    suspended: suspended.promise,
    kill: () => child.kill('SIGKILL'),
    closed: closed.promise,
    call(op, id) {
      assert.ok(!pending && !dead, 'lost or busy worker')
      pending = Promise.withResolvers()
      child.send({op, id})
      return pending.promise
    },
    async close() {
      assert.ok(!pending && !dead)
      child.send({op: 'close'})
      await closed.promise
      assert.equal(child.exitCode, 0)
    }
  }
}

function queue(pool, capacity) {
  let owner = pool.openQueue(42n, BigInt(capacity), 2n)
  const workers = Array.from({length: capacity}, worker)
  const pending = new Map()
  const active = new Set()
  const completed = []
  let stopped

  function step(op, ...args) {
    let status
    pool.inspectQueue(op(owner, ...args), (next, event) => {
      owner = next
      status = pool.Dispatch_status(event)
      if (status === 'granted') {
        const ticket = pool.Dispatch_ticket(event)
        const slot = Number(pool.slotOf(ticket))
        const id = Number(pool.Dispatch_id(event))
        assert.ok(!active.has(slot) && pending.has(id))
        pool.claimTask(owner, (claimed, task) => {
          owner = claimed
          active.add(slot)
          pending.get(id)({slot, ticket, task})
          pending.delete(id)
          return 0n
        })
      }
      stopped = pool.Dispatch_stopped(event)
      if (stopped) {
        for (const deliver of pending.values()) deliver(null)
        pending.clear()
      }
      assert.equal(pool.Dispatch_held(event), BigInt(active.size))
      assert.equal(pool.Dispatch_waiting(event), BigInt(pending.size))
      return 0n
    })
    return status
  }

  async function submit(id, operation) {
    const request = Promise.withResolvers()
    pending.set(id, request.resolve)
    step(pool.submit, BigInt(id))
    const grant = await request.promise
    if (!grant) return 'closed'
    const {slot, ticket, task} = grant
    let clean = false
    try {
      // Once claimed, even an authentic receipt lacks completion authority.
      assert.equal(step(pool.settle, ticket, false), 'assigned')
      assert.equal(step(pool.settle, ticket, true), 'assigned')
      const outcome = await operation(workers[slot])
      clean = outcome === 'committed'
      return outcome
    } finally {
      assert.ok(active.delete(slot))
      completed.push([id, clean])
      step(pool.complete, task, clean)
    }
  }

  async function finish(expected) {
    assert.ok(stopped)
    const report = pool.finishQueue(owner)
    assert.equal(pool.Dispatch_held(report), 0n)
    assert.equal(pool.Dispatch_waiting(report), 0n)
    assert.ok(pool.Dispatch_stopped(report))
    assert.deepEqual(completed, expected)
    await Promise.all(workers.map(w => w.closed))
  }
  return {submit, finish, workers, stop: () => step(pool.stopQueue)}
}

async function exercise(pool) {
  // A duplicate retry would leave a duplicate row. No uniqueness constraint
  // or conflict handler can hide a replay.
  const db = new DatabaseSync(join(work, 'scratch.db'))
  try {
    db.exec('CREATE TABLE entries (id INTEGER NOT NULL)')
  } finally {
    db.close()
  }
  const q = queue(pool, 2)
  const crash = q.submit(1, w => w.call('suspend', 1))
  const [bad, peer] = q.workers
  assert.deepEqual(await Promise.race([bad.suspended, crash]), [1])
  const resume = Promise.withResolvers()
  const held = Promise.withResolvers()
  const healthy = q.submit(2, async w => {
    held.resolve(await w.call('read'))
    await resume.promise
    assert.deepEqual(await w.call('commit', 2), [2])
    return 'committed'
  })
  assert.deepEqual(await Promise.race([held.promise, healthy]), [])
  const poisoned = assert.rejects(q.submit(3, async w => {
    assert.equal(w, peer)
    assert.deepEqual(await w.call('refuseRollback', 3), {denied: [2, 3]})
    await w.close()
    throw Error('rollback denied')
  }), /rollback denied/)
  const never = () => assert.fail('request ran after pool failure')
  const waiting = q.submit(4, never)
  assert.ok(bad.kill())
  assert.equal(await crash, lost)
  assert.deepEqual(await bad.closed, [
    ['exit', null, 'SIGKILL'], ['close', null, 'SIGKILL']
  ])
  resume.resolve()
  assert.equal(await healthy, 'committed')
  await poisoned
  assert.equal(await waiting, 'closed')
  assert.equal(await q.submit(5, never), 'closed')
  await q.finish([[1, false], [2, true], [3, false]])

  // Reopen under the same label. Lose a real COMMIT acknowledgement and
  // stop with two requests pending. The outcome is unknown to the driver.
  const second = queue(pool, 1)
  const unknown = second.submit(6, async w => {
    assert.deepEqual(await w.call('read'), [2])
    return w.call('loseAck', 6)
  })
  const a = second.submit(7, never)
  const b = second.submit(8, never)
  const results = await Promise.all([unknown, a, b])
  assert.deepEqual(results, [lost, 'closed', 'closed'])
  assert.deepEqual(await second.workers[0].closed, [
    ['exit', 23, null], ['close', 23, null]
  ])
  await second.finish([[6, false]])

  const fresh = queue(pool, 1)
  assert.equal(await fresh.submit(9, async w => {
    assert.deepEqual(await w.call('read'), [2, 6])
    assert.deepEqual(await w.call('commit', 9), [2, 6, 9])
    return 'committed'
  }), 'committed')
  fresh.stop()
  await fresh.workers[0].close()
  await fresh.finish([[9, true]])

  const check = new DatabaseSync(join(work, 'scratch.db'), {readOnly: true})
  try {
    const rows = check.prepare('SELECT id FROM entries ORDER BY rowid').all()
    assert.deepEqual(rows.map(row => row.id), [2, 6, 9])
    assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check,
      'ok')
  } finally {
    check.close()
  }
}

let timer
try {
  const module = join(work, 'pool.mjs')
  execFileSync(process.argv[2], [
    'web', 'ResourcePool', 'stdlib/resources/pool_protocol.rs.wvl',
    'stdlib/resources/pool.rs.wvl', '-o', module
  ], {stdio: 'inherit'})
  const pool = await import(pathToFileURL(module))
  await Promise.race([exercise(pool), new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('unresolved task')), 15000)
  })])
  console.log('SQLite worker loss, failed rollback and recovery passed')
} finally {
  clearTimeout(timer)
  for (const {child} of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
  }
  await Promise.all(children.map(w => w.closed))
  rmSync(work, {recursive: true})
}
