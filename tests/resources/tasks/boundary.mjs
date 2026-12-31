// Deliberately violate the Wavelet one-use discipline at the JS boundary.
// The current owner must still reject replayed and foreign completions.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const p = await import(pathToFileURL(process.argv[2]))
function open() {
  return p.submit(p.openQueue(7n, 1n, 1n), 1n)
}
function inspect(owner, status, held, waiting) {
  let next
  p.inspectQueue(owner, (o, e) => {
    assert.equal(p.Dispatch_status(e), status)
    assert.equal(p.Dispatch_held(e), BigInt(held))
    assert.equal(p.Dispatch_waiting(e), BigInt(waiting))
    next = o
    return 0n
  })
  return next
}
function grant(o) {
  let owner, task
  p.claimTask(o, (s, t) => {
    owner = s
    task = t
    return 0n
  })
  return {owner, task}
}
assert.throws(() => grant(p.openQueue(7n, 1n, 1n)), /requires failed/)
assert.throws(() => grant(grant(open()).owner), /requires failed/)
const a = grant(open())
const b = grant(open())
const peer = inspect(p.complete(b.owner, a.task, false), 'wrongPool', 1, 0)
const waiting = inspect(p.submit(a.owner, 2n), 'queued', 1, 1)
const busy = inspect(p.complete(waiting, a.task, true), 'granted', 1, 0)
const replacement = grant(busy)
const next = inspect(p.complete(replacement.owner, a.task, false),
  'stale', 1, 0)
const done = inspect(p.complete(next, replacement.task, true), 'returned', 0, 0)
const replay = inspect(p.complete(done, replacement.task, false),
  'returnedAlready', 0, 0)
assert.equal(p.Dispatch_stopped(p.finishQueue(replay)), false)
const stopped = inspect(p.stopQueue(peer), 'draining', 1, 0)
const end = p.finishQueue(p.complete(stopped, b.task, false))
assert.equal(p.Dispatch_stopped(end), true)
assert.equal(p.Dispatch_held(end), 0n)
console.log('Task claim, duplicate completion and cross-pool replay checks passed')

function timed(o, deadline) {
  let task, owner, ticket
  p.inspectQueue(o, (s, e) => {
    ticket = p.Dispatch_ticket(e)
    return p.claimUntil(s, deadline, (q, t) => {
      owner = q
      task = t
      return 0n
    })
  })
  return {task, owner, ticket}
}
assert.throws(() => timed(open(), 0n), /requires failed/)
assert.throws(() => timed(open(), -1n), /requires failed/)
for (const [observations, time] of [
  [[], null], [[], 12n], [[], 13n], [[12n], 5n], [[9n, 8n], 11n],
  [[9n], 8n], [[12n, 11n], 11n], [[-1n], 11n]
]) {
  const item = timed(open(), 12n)
  let owner = p.submit(item.owner, 2n)
  let previous = 0n
  for (const tick of observations) {
    const late = tick >= 12n || tick < previous
    previous = late ? 12n : tick
    owner = inspect(p.checkDeadline(owner, item.ticket, tick),
      late ? 'expired' : 'pending', 1, 1)
  }
  const closed = time === null ? p.complete(owner, item.task, true)
    : p.completeAt(owner, item.task, true, time)
  const r = p.finishQueue(inspect(closed, 'retired', 0, 0))
  assert.equal(p.Dispatch_stopped(r), true)
}
const item = timed(open(), 10n)
const current = inspect(p.checkDeadline(item.owner, item.ticket, 9n),
  'pending', 1, 0)
const follow = p.completeAt(p.submit(current, 2n), item.task, true, 9n)
const newer = timed(inspect(follow, 'granted', 1, 0), 25n)
const stale = inspect(p.checkDeadline(newer.owner, item.ticket, 30n),
  'stale', 1, 0)
const drain = p.stopQueue(stale)
const final = inspect(p.checkDeadline(drain, newer.ticket, 25n), 'expired', 1, 0)
assert.equal(p.Dispatch_status(p.finishQueue(
  p.completeAt(final, newer.task, true, 26n))), 'retired')
console.log('Timed completion, stale timers, clock reversal and shutdown passed')
