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
