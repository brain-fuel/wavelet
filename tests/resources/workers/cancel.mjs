import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
const {openWorkerPool,runWorker} = await import(pathToFileURL(process.argv[2]))
const entry = new URL('./worker.mjs',import.meta.url)
const open = () => openWorkerPool(entry,{limit:1})
const aborted = {name:'AbortError'}
const stalled = mode => ({
    mode,value:7,signal:new Int32Array(new SharedArrayBuffer(8))
})
function assertState(q,held,waiting,stopped=false) {
    assert.deepEqual(q.snapshot(),{held,waiting,stopped})
}
async function ready({signal}) {
    await Atomics.waitAsync(signal,0,0,4000).value
    assert.equal(Atomics.load(signal,0),1,'missing worker acknowledgement')
}
function detached(controller) {
    assert.equal(getEventListeners(controller.signal,'abort').length,0)
}

// Same-turn cancellation after a grant prevents launch. Neither this
// nor an already aborted submission should consume a worker slot.
const q = await open()
const before = new AbortController()
const skipped = stalled('stall')
const unstarted = assert.rejects(q.submit(skipped,before),aborted)
const fresh = q.submit({value:8})
before.abort()
await unstarted
await assert.rejects(q.submit(skipped,before),aborted)
assert.equal((await fresh).value,8)
assert.equal(Atomics.load(skipped.signal,0),0)
detached(before)
assertState(q,0,0)

// Cancel an actual waiter, admit a replacement and keep it queued
// longer than its own execution timeout before granting it.
const current = stalled('wait')
const held = q.submit(current)
await ready(current)
const waiter = new AbortController()
const cancelled = assert.rejects(q.submit(skipped,waiter),aborted)
assertState(q,1,1)
waiter.abort()
await cancelled
detached(waiter)
assertState(q,1,0)
const replacement = q.submit({value:9},{timeoutMs:500})
try {
    await delay(550)
    assertState(q,1,1)
    assert.equal(Atomics.load(skipped.signal,0),0)
} finally {
    Atomics.store(current.signal,1,1)
    Atomics.notify(current.signal,1)
}
await held
assert.equal((await replacement).value,9)
await q.close()

// An acknowledged worker can still be running. A cancellation after
// shutdown must keep its grant until Node confirms termination.
const closing = await open()
const active = new AbortController()
const blocked = stalled('stall')
const stopped = assert.rejects(closing.submit(blocked,active),aborted)
await ready(blocked)
const drained = closing.close()
active.abort()
active.abort()
assertState(closing,1,0,true)
await Promise.all([drained,stopped])
assertState(closing,0,0,true)
assert.equal(Atomics.load(blocked.signal,0),1,'stalled thread ran to completion')
detached(active)

// Suppress ordinary abort listeners. The host's cleanup listener must
// still terminate its own worker. It must leave another opening intact.
const left = await open(), right = await open()
const controller = new AbortController()
controller.signal.addEventListener('abort',e => e.stopImmediatePropagation(),{once:true})
const a = stalled('stall'), b = stalled('wait')
const lost = assert.rejects(left.submit(a,controller),aborted)
const waiting = assert.rejects(left.submit({value:10}),/pool closed/)
const peer = right.submit(b)
try {
    await Promise.all([ready(a),ready(b)])
    controller.abort()
    await Promise.all([lost,waiting])
    assertState(left,0,0,true)
    assertState(right,1,0)
} finally {
    Atomics.store(b.signal,1,1)
    Atomics.notify(b.signal,1)
}
detached(controller)
assert.equal((await peer).value,7)
await Promise.all([left.close(),right.close()])

const timed = await open()
const stall = stalled('stall')
const timeout = assert.rejects(timed.submit(stall,{timeoutMs:1000}),{name:'TimeoutError'})
const refused = assert.rejects(timed.submit({value:11}),/pool closed/)
await ready(stall)
assertState(timed,1,1)
await Promise.all([timeout,refused])
assertState(timed,0,0,true)
assert.equal(Atomics.load(stall.signal,0),1)
await timed.close()

for (const timeoutMs of [-1,1.2,2147483648]) {
    await assert.rejects(runWorker(entry,{}, {timeoutMs}),/invalid worker timeout/)
}
await assert.rejects(runWorker(entry,{},before),aborted)
const solo = new AbortController()
const soloData = stalled('stall')
const alone = assert.rejects(runWorker(entry,soloData,solo),aborted)
await ready(soloData)
solo.abort()
await alone
detached(solo)
console.log('Queued and prelaunch cancellation, live termination, isolated openings and timeout passed')

// Delaying the creating turn past the deadline prevents thread launch.
const slow = await open()
const expired = stalled('wait')
const noStart = assert.rejects(slow.submit(expired,{timeoutMs:1}),{name:'TimeoutError'})
Atomics.wait(expired.signal,0,0,10)
await noStart
assert.equal(Atomics.load(expired.signal,0),0)
assertState(slow,0,0,true)
await slow.close()
