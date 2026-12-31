// Sharp case for the dispatch bound. No access to the internal queue.
// Position 255 plus 256 usable slots permits at most 511 completions.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const p = await import(pathToFileURL(process.argv[2]))
let owner = p.openQueue(1n, 256n, 256n)
const tickets = []
function event(op, ...args) {
  let result
  p.inspectQueue(op(owner, ...args), (next, e) => {
    owner = next
    result = e
    return 0n
  })
  return result
}
for (let id = 1n; id <= 512n; id++) {
  const e = event(p.submit, id)
  assert.equal(p.Dispatch_status(e), id <= 256n ? 'granted' : 'queued')
  if (id <= 256n) tickets.push(p.Dispatch_ticket(e))
}
let completed = 0
for (const t of tickets.slice(1)) {
  const e = event(p.settle, t, true)
  completed++
  assert.equal(p.Dispatch_status(e), 'retired')
  assert.equal(p.Dispatch_waiting(e), 256n)
  assert.equal(p.Dispatch_held(e), BigInt(256 - completed))
}
let t = tickets[0]
for (let id = 257n; id <= 512n; id++) {
  const e = event(p.settle, t, false)
  completed++
  assert.equal(p.Dispatch_status(e), 'granted')
  assert.equal(p.Dispatch_id(e), id)
  t = p.Dispatch_ticket(e)
  // Arrival and a replayed receipt must not delay the tracked waiter.
  assert.equal(p.Dispatch_status(event(p.submit, id + 256n)), 'queued')
  assert.equal(p.Dispatch_status(event(p.settle, tickets[0], false)), 'stale')
}
assert.equal(completed, 511)
assert.equal(p.Dispatch_waiting(event(p.stopQueue)), 0n)
assert.equal(p.Dispatch_held(event(p.settle, t, false)), 0n)
assert.equal(p.Dispatch_stopped(p.finishQueue(owner)), true)
console.log('Tail waiter granted at completion 511 with 255 retirements')
