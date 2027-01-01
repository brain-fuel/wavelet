import assert from 'node:assert/strict'
import {setImmediate as turn} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {supervisor} from './supervisor.mjs'
const pool = await import(pathToFileURL(process.argv[2]))
const gate = await import(pathToFileURL(process.argv[3]))
const create = capacity => supervisor(pool,gate,capacity)
const ack = gate.acknowledge(), failure = gate.failure(), join = gate.joined()

function clean(s,channel) {
    assert.equal(s.notify(channel,ack),undefined,'completion before join')
    return s.notify(channel,join)
}
function* orders(events) {
    if (!events.length) yield []
    for (const x of new Set(events)) {
        const rest = [...events]
        rest.splice(rest.indexOf(x),1)
        for (const tail of orders(rest)) yield [x,...tail]
    }
}

// The same label, slot and generation in a different live opening must
// never be sufficient. A channel for a previous generation also loses
// authority immediately, including on a synchronous handoff.
function routing() {
    const s = create(), t = create()
    const first = s.post(1n).channel
    const other = t.post(1n).channel
    assert.equal(s.notify(other,join),undefined,'foreign opening accepted')
    assert.equal(s.notify({},join),undefined,'unknown channel accepted')
    assert.equal(s.post(2n).status,'queued')
    const second = clean(s,first)
    assert.equal(second.id,2n)
    assert.equal(s.notify(first,join),undefined,'stale generation accepted')
    assert.equal(clean(s,second.channel).status,'returned')
    assert.equal(clean(t,other).status,'returned')
    s.stop()
    t.stop()
    assert.deepEqual(s.finish(),[[1n,true],[2n,true]])
    assert.deepEqual(t.finish(),[[1n,true]])
}

// This observer runs at the terminal boundary, while the old task still
// exists. Re-entry must not run a second observer or consume that task.
function observation() {
    const s = create()
    const worker = s.post(1n).channel
    s.post(2n)
    s.notify(worker,ack)
    const fault = Error('observer threw')
    assert.throws(() => s.notify(worker,join,() => {
        s.notify(worker,ack)
        s.notify(worker,join,() => assert.fail('reentrant completion'))
        throw fault
    }),e => e === fault)
    assert.equal(s.post(3n).status,'closed','observer failure did not retire')
    assert.deepEqual(s.finish(),[[1n,false]])
}

// Exercise synchronous throws, deferred rejection and loss of the
// initial join acknowledgement. The separate recovery event is needed
// only when the host could not establish termination on its first try.
async function failures() {
    for (const point of ['synchronous','asynchronous','join','both']) {
        const s = create()
        const worker = s.post(1n).channel
        const failedWork = Error('work failed')
        const failedJoin = Error('join failed')
        let unblock
        const barrier = new Promise(resolve => { unblock = resolve })
        const operation = point === 'synchronous' ?
            () => { throw failedWork } :
            async () => {
                await turn()
                if (point !== 'join') throw failedWork
            }
        const run = s.work(worker,operation,async () => {
            await barrier
            if (point === 'join' || point === 'both') throw failedJoin
        })
        const failed = assert.rejects(run,error => {
            if (point === 'both') {
                assert(error instanceof AggregateError)
                assert.deepEqual(error.errors,[failedWork,failedJoin])
                return true
            }
            return error === (point === 'join' ? failedJoin : failedWork)
        })
        await turn()
        assert.equal(s.post(2n).status,'queued','worker released before join')
        unblock()
        await failed
        if (point === 'join' || point === 'both') {
            assert.equal(s.stop().status,'draining','unconfirmed join released worker')
            assert.equal(s.notify(worker,join).status,'retired')
        }
        assert.equal(s.notify(worker,join),undefined)
        assert.deepEqual(s.finish(),[[1n,false]])
    }
}

async function admission() {
    const s = create(), other = create()
    const channel = s.post(1n).channel
    const peer = other.post(1n).channel
    let attempts = 0
    let unblock
    const barrier = new Promise(resolve => { unblock = resolve })
    const run = s.work(channel,() => barrier,() => turn())
    const unexpected = () => { attempts++ }
    const refuse = key => assert.rejects(
        s.work(key,unexpected,unexpected),/inactive worker/,'duplicate or foreign worker')
    await refuse(channel)
    await refuse(peer)
    assert.equal(s.notify(channel,join),undefined,'early external join accepted')
    assert.equal(s.post(2n).status,'queued')
    assert.equal(s.cancel(2n).status,'cancelled')
    unblock()
    await run
    const next = s.post(3n).channel
    await refuse(channel)
    assert.equal(attempts,0)
    await s.work(next,() => turn(),() => turn())
    await other.work(peer,() => turn(),() => turn())
    s.stop()
    other.stop()
    assert.deepEqual(s.finish(),[[1n,true],[3n,true]])
    assert.deepEqual(other.finish(),[[1n,true]])
}

// Each notification is separated by an event-loop turn. The oracle
// depends only on the prefix before the first confirmed join.
async function schedule(order) {
    const s = create(2n)
    const left = s.post(1n).channel
    const right = s.post(2n).channel
    assert.equal(s.post(3n).status,'queued')
    assert.equal(s.post(4n).status,'queued')
    assert.equal(s.post(5n).status,'full')
    assert.equal(s.post(5n).status,'invalid')
    assert.equal(s.cancel(3n).status,'cancelled')
    assert.equal(s.cancel(1n).status,'absent')
    const first = order.indexOf('join')
    const prefix = order.slice(0,first)
    const reuse = prefix.includes('ack') &&
        !prefix.includes('abort') && !prefix.includes('error')
    let replacement
    const controller = new AbortController()
    let abortResult = 'undelivered'
    controller.signal.addEventListener('abort',() => {
        abortResult = s.notify(left,failure)
    },{once:true})
    for (const [i,event] of order.entries()) {
        await turn()
        if (event === 'abort') {
            controller.abort()
            assert.equal(abortResult,undefined,'abort released worker')
            continue
        }
        const result = s.notify(left,{ack,error:failure,join}[event])
        if (i !== first) {
            assert.equal(result,undefined,'early or repeated completion')
            continue
        }
        assert.equal(result.status,reuse ? 'granted' : 'retired','incorrect cleanup decision')
        if (reuse) replacement = result
        else assert.equal(result.waiting,1n)
    }
    const other = clean(s,right)
    if (reuse) assert.equal(other.status,'returned')
    else replacement = other
    assert.equal(replacement.id,4n,'missing survivor')
    assert.equal(replacement.status,'granted')
    assert.equal(s.stop().status,'draining')
    assert.equal(clean(s,replacement.channel).status,'returned')
    assert.deepEqual(s.finish(),[[1n,reuse],[2n,true],[4n,true]])
    return Number(reuse)
}

routing()
observation()
await failures()
await admission()
let count = 0, reused = 0
for (const order of orders(['ack','ack','error','abort','join','join'])) {
    reused += await schedule(order)
    count++
}
assert.equal(count,180)
assert.equal(reused,30)
console.log('Host notification orders', {count,reused,retired:count-reused})
