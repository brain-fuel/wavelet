import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
const {openWorkerPool} = await import(pathToFileURL(process.argv[2]))
const entry = new URL('./worker.mjs', import.meta.url)
const open = (capacity,limit) => openWorkerPool(entry,{capacity,limit})
const blocked = value => ({
    mode:'wait',value,signal:new Int32Array(new SharedArrayBuffer(8))
})
async function ready({signal}) {
    await Atomics.waitAsync(signal,0,0,4000).value
    assert.equal(Atomics.load(signal,0),1,'thread never started')
}
function release({signal}) {
    Atomics.store(signal,1,1)
    Atomics.notify(signal,1)
}
function state(q,held,waiting,stopped=false) {
    assert.deepEqual(q.snapshot(),{held,waiting,stopped})
}

// Hold a real worker after it sends its reply. No admission or handoff
// may reuse the slot until Node observes the exit.
const q = await open(1,2)
const first = blocked(1), second = blocked(2)
const third = {value:3}
const a = q.submit(first)
const b = q.submit(second)
const c = q.submit(third)
third.value = 99
try {
    await ready(first)
    await assert.rejects(q.submit({value:4}),/queue full/)
    await delay(20)
    state(q,1,2)
    assert.equal(Atomics.load(second.signal,0),0,'premature handoff')
    release(first)
    assert.equal((await a).value,1)
    await ready(second)
    state(q,1,1)
} finally {
    release(first)
    release(second)
}
assert.equal((await b).value,2)
assert.equal((await c).value,3)
state(q,0,0)
await q.close()
state(q,0,0,true)

// One connection is lost while its peer is still working. The queued
// successor waits for the healthy peer. Losing that slot closes admission.
const pair = await open(2,1)
const healthy = blocked(10)
const held = pair.submit(healthy)
const crash = assert.rejects(pair.submit({mode:'throw'}),/failure after result/)
const survivor = pair.submit({value:11})
try {
    await ready(healthy)
    await crash
    state(pair,1,1)
} finally {
    release(healthy)
}
assert.equal((await held).value,10)
assert.equal((await survivor).value,11)
const last = assert.rejects(pair.submit({mode:'bad-exit'}),/worker exit 19/)
const abandoned = assert.rejects(pair.submit({value:12}),/pool closed/)
await Promise.all([last,abandoned])
state(pair,0,0,true)
await assert.rejects(pair.submit({value:13}),/pool closed/)
await pair.close()

// Closing clears the waiters while the holder is draining.
const drain = await open(1,1)
const job = blocked(20)
const pending = drain.submit(job)
await ready(job)
const refused = assert.rejects(drain.submit({value:21}),/pool closed/)
const closing = drain.close()
assert.equal(drain.close(),closing)
state(drain,1,0,true)
release(job)
assert.equal((await pending).value,20)
await Promise.all([closing,refused])
state(drain,0,0,true)
console.log('Compiled pool FIFO handoff, capacity loss and draining passed')

for (const [capacity,limit] of [[0,1],[257,0],[1,-1],[1,257]]) {
    await assert.rejects(open(capacity,limit),/requires/)
}
const empty = await open(1,0)
await assert.rejects(empty.submit({value:() => 1}), {name:'DataCloneError'})
state(empty,0,0)
const one = empty.submit({value:1})
await assert.rejects(empty.submit({value:2}),/queue full/)
assert.equal((await one).value,1)
await empty.close()
