// Check a fresh live owner on every trace. The oracle keeps a list of
// customers and concrete occupied slots, independent of signed stamps.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const p = await import(pathToFileURL(process.argv[2]))
const near = await import(pathToFileURL(process.argv[3]))

function observe(owner, api = p) {
  let next, event
  api.inspectQueue(owner, (n, e) => {
    next = n
    event = {
      status: api.Dispatch_status(e),
      id: Number(api.Dispatch_id(e)),
      held: Number(api.Dispatch_held(e)),
      waiting: Number(api.Dispatch_waiting(e)),
      stopped: api.Dispatch_stopped(e),
      ticket: api.Dispatch_ticket(e)
    }
    return 0n
  })
  return {next, event}
}

let operations = 0
function check(capacity, limit, trace) {
  let owner = p.openQueue(7n, BigInt(capacity), BigInt(limit))
  let id = 0, stopped = false
  const waiting = []
  const slots = Array.from({length: capacity}, () =>
    ({holder: null, retired: false, generation: 0n}))
  function act(command) {
    const busy = slots.filter(s => s.holder)
    let status, granted, request = 0
    if (command === 'ask') {
      request = ++id
      owner = p.submit(owner, BigInt(id))
      if (stopped) status = 'closed'
      else if ((granted = slots.find(s => !s.holder && !s.retired))) {
        assert.equal(waiting.length, 0)
        status = 'granted'
      } else if (waiting.length < limit) {
        waiting.push(id)
        status = 'queued'
      } else status = 'full'
    } else if (command === 'cancel' || command === 'tail') {
      request = command === 'tail' ? id : (waiting[0] ?? id)
      owner = p.cancel(owner, BigInt(request))
      const i = waiting.indexOf(request)
      if (i < 0) status = 'absent'
      else {
        waiting.splice(i, 1)
        status = 'cancelled'
      }
    } else if (command === 'stop') {
      stopped = true
      waiting.length = 0
      status = busy.length ? 'draining' : 'closed'
      owner = p.stopQueue(owner)
    } else {
      const slot = command === 'right' ? busy.at(-1) : busy[0]
      if (!slot) return
      const retire = command === 'retire'
      owner = p.settle(owner, slot.holder, retire)
      slot.holder = null
      if (retire) {
        slot.retired = true
        status = 'retired'
        if (slots.every(s => s.retired)) {
          stopped = true
          waiting.length = 0
        }
      } else if (waiting.length) {
        granted = slot
        request = waiting.shift()
        status = 'granted'
      } else status = 'returned'
    }

    const {next, event} = observe(owner)
    owner = next
    if (granted) {
      assert.equal(p.slotOf(event.ticket), BigInt(slots.indexOf(granted)))
      assert.equal(p.generation(event.ticket), ++granted.generation)
      granted.holder = event.ticket
    }
    assert.equal(event.id, request)
    assert.equal(event.status, status)
    assert.equal(event.held, slots.filter(s => s.holder).length)
    assert.equal(event.waiting, waiting.length)
    assert.equal(event.stopped, stopped)
    operations++
  }
  for (const step of trace) act(step)
  act('stop')
  while (slots.some(s => s.holder)) act('return')
  assert.equal(p.Dispatch_held(p.finishQueue(owner)), 0n)
}

let traces = 0
function enumerate(trace, depth) {
  if (!depth) {
    try {
      check(2, 2, trace)
      traces++
    } catch (e) {
      console.error(trace)
      throw e
    }
    return
  }
  for (const action of ['ask','return','right','cancel','tail','retire','stop'])
    enumerate([...trace, action], depth - 1)
}
enumerate(['ask','ask','ask'], 5)
check(1, 0, ['ask','ask','return','ask'])
check(256, 256, [...Array(513).fill('ask'), 'cancel','tail','ask','ask',
  ...Array(256).fill('return')])
console.log(traces, 'schedule suffixes and two boundary cases passed,',
  operations, 'transitions')

const start = () => p.openQueue(7n, 1n, 1n)
const first = () => observe(p.submit(start(), 1n))
for (const [capacity, limit] of [[0, 1], [257, 1], [1, -1], [1, 257]])
  assert.throws(() => p.openQueue(1n, BigInt(capacity), BigInt(limit)), /requires/)
assert.throws(() => p.finishQueue(first().next), /requires/)
assert.throws(() => p.checkout(start(), 0n), /requires/)
assert.throws(() => p.submit(p.openPool(7n, 1n), 1n), /requires/)
const a = first()
const b = first()
assert.throws(() => p.release(first().next, b.event.ticket), /requires/)
const foreign = observe(p.settle(a.next, b.event.ticket, true))
assert.equal(foreign.event.status, 'wrongPool')
assert.equal(foreign.event.held, 1)
const done = p.settle(foreign.next, a.event.ticket, false)
assert.equal(p.Dispatch_status(p.finishQueue(
  p.settle(done, a.event.ticket, true))), 'returnedAlready')
p.finishQueue(p.settle(b.next, b.event.ticket, false))
const last = observe(near.submit(near.openQueue(7n, 1n, 1n), 1n), near)
assert.equal(near.generation(last.event.ticket), (1n << 63n) - 1n)
const full = near.submit(last.next, 2n)
const end = near.finishQueue(near.settle(full, last.event.ticket, true))
assert.equal(near.Dispatch_status(end), 'retired')
assert.equal(near.Dispatch_stopped(end), true)
assert.equal(near.Dispatch_waiting(end), 0n)
console.log('Live queue boundaries, receipt isolation and exhaustion passed')
