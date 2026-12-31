// Test-only asynchronous adapter. Wavelet alone chooses who gets a slot.
// JS stores unresolved promises by id, with no host-side scheduling policy.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {Worker} from 'node:worker_threads'

const work = mkdtempSync(join(tmpdir(), 'wavelet-race-'))
const workers = []
const lost = Symbol('no acknowledgement')

function connection() {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
    workerData: join(work, 'probe.sqlite')
  })
  workers.push(worker)
  let pending, exited = false
  worker.on('message', answer => {
    pending.resolve(answer)
    pending = undefined
  })
  worker.on('error', error => pending?.reject(error))
  worker.on('exit', code => {
    exited = true
    if (code === 0) pending?.resolve(lost)
    else pending?.reject(Error('worker exit ' + code))
  })
  return (op, id) => {
    assert.ok(!pending && !exited, 'concurrent or retired connection use')
    pending = Promise.withResolvers()
    worker.postMessage({op, id})
    return pending.promise
  }
}

async function run(pool) {
  const db = [connection(), connection()]
  await db[0]('init')
  let owner = pool.openQueue(42n, 2n, 2n)
  let last, durable
  const pending = new Map()
  const active = new Map()
  const dispatches = []
  const started = []

  function step(op, ...args) {
    pool.inspectQueue(op(owner, ...args), (next, event) => {
      owner = next
      last = {
        status: pool.Dispatch_status(event),
        id: Number(pool.Dispatch_id(event)),
        held: Number(pool.Dispatch_held(event)),
        waiting: Number(pool.Dispatch_waiting(event)),
        stopped: pool.Dispatch_stopped(event)
      }
      if (last.status === 'granted') {
        const ticket = pool.Dispatch_ticket(event)
        const slot = Number(pool.slotOf(ticket))
        assert.ok(!active.has(slot), 'double use of a live connection')
        assert.ok(pending.has(last.id), 'unexpected or cancelled grant')
        active.set(slot, last.id)
        dispatches.push(last.id)
        pending.get(last.id)({ticket, slot, call: db[slot]})
        pending.delete(last.id)
      }
      return 0n
    })
    assert.equal(last.held, active.size)
    return last.status
  }

  function request(id, mode = 'write') {
    const controller = new AbortController()
    const {signal} = controller
    const admission = Promise.withResolvers()
    const granted = Promise.withResolvers()
    const staged = Promise.withResolvers()
    const gate = Promise.withResolvers()
    pending.set(id, admission.resolve)
    const status = step(pool.submit, BigInt(id))
    if (status !== 'granted' && status !== 'queued') {
      pending.delete(id)
      admission.resolve(status)
    }
    assert.equal(last.waiting, pending.size)
    function abort() {
      if (step(pool.cancel, BigInt(id)) === 'cancelled') {
        assert.ok(pending.delete(id))
        admission.resolve('cancelled')
      }
      assert.equal(last.waiting, pending.size)
    }
    signal.addEventListener('abort', abort, {once: true})
    const done = admission.promise.then(async lease => {
      if (typeof lease === 'string') return lease
      const {call, slot, ticket} = lease
      granted.resolve(slot)
      if (mode === 'pause') await gate.promise
      let result = 'cancelled before use'
      if (!signal.aborted) {
        const readOnly = mode === 'read'
        started.push(id)
        const rows = await call(readOnly ? 'rows' : 'stage', id)
        const peek = () => {
          assert.equal(active.get(slot), id, 'expired holder')
          return call('rows')
        }
        staged.resolve({
          ticket, slot, generation: pool.generation(ticket), rows, peek
        })
        await gate.promise
        result = 'returned'
        if (!readOnly) {
          const op = signal.aborted ? 'rollback' :
            mode === 'uncertain' ? 'disconnect' : 'commit'
          const reply = await call(op)
          if (reply !== lost) durable = reply
          result = reply === lost ? 'retired' : op
        }
      }
      assert.equal(active.get(slot), id)
      active.delete(slot)
      step(pool.settle, ticket, result === 'retired')
      assert.equal(last.waiting, pending.size)
      return result
    }).finally(() => signal.removeEventListener('abort', abort))
    // Propagate errors to a caller waiting at either side of the barrier.
    done.catch(staged.reject)
    return {
      done, granted: granted.promise, ready: staged.promise,
      release: gate.resolve, abort: () => controller.abort()
    }
  }

  const first = request(1)
  const a = await first.ready
  assert.deepEqual(a.rows, [1])
  const healthy = request(2, 'read')
  const b = await healthy.ready
  assert.notEqual(b.slot, a.slot)
  assert.deepEqual(b.rows, [])

  const before = request(3)
  const after = request(4)
  assert.equal(await request(5).done, 'full')
  before.abort()
  assert.equal(await before.done, 'cancelled')
  const uncertain = request(6, 'uncertain')
  assert.equal(last.waiting, 2)

  first.release()
  assert.equal(await first.done, 'commit')
  assert.deepEqual(dispatches, [1, 2, 4])
  const c = await after.ready
  assert.equal(c.slot, a.slot)
  assert.ok(c.generation > a.generation)
  assert.deepEqual(c.rows, [1, 4])
  // A late completion cannot retire the replacement holder.
  assert.equal(step(pool.settle, a.ticket, true), 'stale')
  assert.equal(last.waiting, 1)
  after.abort()
  assert.equal(last.status, 'absent')
  assert.equal(last.held, 2)
  assert.deepEqual(await b.peek(), [1])
  after.release()
  assert.equal(await after.done, 'rollback')

  const d = await uncertain.ready
  assert.equal(d.slot, a.slot)
  assert.ok(d.generation > c.generation)
  assert.deepEqual(d.rows, [1, 6])
  const paused = request(7, 'pause')
  const survivor = request(8)
  uncertain.release()
  assert.equal(await uncertain.done, 'retired')
  assert.equal(last.status, 'retired')
  assert.equal(last.stopped, false)
  assert.equal(last.waiting, 2)
  assert.deepEqual(await b.peek(), [1, 6])

  healthy.release()
  assert.equal(await healthy.done, 'returned')
  assert.equal(await paused.granted, b.slot)
  assert.throws(b.peek, /expired holder/)
  paused.abort()
  assert.equal(last.status, 'absent')
  assert.equal(last.held, 1)
  assert.equal(last.waiting, 1)
  paused.release()
  assert.equal(await paused.done, 'cancelled before use')
  const e = await survivor.ready
  assert.equal(e.slot, b.slot)
  assert.ok(e.generation > b.generation)
  assert.deepEqual(e.rows, [1, 6, 8])
  const queued = request(9)
  assert.equal(last.waiting, 1)
  // Release schedules the continuation. Stop arrives before it resumes.
  survivor.release()
  assert.equal(step(pool.stopQueue), 'draining')
  assert.equal(last.stopped, true)
  assert.equal(last.waiting, 0)
  for (const resolve of pending.values()) resolve('closed')
  pending.clear()
  assert.equal(await queued.done, 'closed')
  assert.equal(await request(10).done, 'closed')
  assert.equal(await survivor.done, 'commit')
  assert.deepEqual(dispatches, [1, 2, 4, 6, 7, 8])
  assert.deepEqual(started, [1, 2, 4, 6, 8])
  assert.equal(step(pool.stopQueue), 'closed')
  const report = pool.finishQueue(owner)
  assert.equal(pool.Dispatch_held(report), 0n)
  assert.equal(pool.Dispatch_waiting(report), 0n)
  assert.equal(pool.Dispatch_stopped(report), true)
  assert.deepEqual(durable, [1, 6, 8])
  assert.equal(await db[b.slot]('close'), 'closed')
}

let timer
try {
  const output = join(work, 'pool.mjs')
  execFileSync(process.argv[2], [
    'web', 'ResourcePool', 'stdlib/resources/pool_protocol.rs.wvl',
    'stdlib/resources/pool.rs.wvl', '-o', output
  ], {stdio: 'inherit'})
  const pool = await import(pathToFileURL(output))
  await Promise.race([run(pool), new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('queue did not drain')), 15000)
  })])
  console.log('Async SQLite queue handoff, cancellation and shutdown passed')
} finally {
  clearTimeout(timer)
  await Promise.all(workers.map(worker => worker.terminate()))
  rmSync(work, {recursive: true})
}
