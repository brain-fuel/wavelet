// Test-only single-event-loop adapter. The host retains all raw owners
// and tasks. Workers receive opaque routing handles, never a task.
import assert from 'node:assert/strict'
const routes = new WeakMap()

export function supervisor(pool,gate,capacity = 1n) {
    const opening = Symbol()
    const active = new Map()
    const issued = new WeakSet()
    const completions = []
    let owner, outstanding = 0

    function once(raw,kind) {
        assert(!issued.has(raw),kind+' issued twice')
        issued.add(raw)
        let used = false
        outstanding++
        const handle = new Proxy(raw,{
            apply(target,self,args) {
                assert(!used,kind+' resumed twice')
                used = true
                outstanding--
                if (kind === 'owner') {
                    assert.equal(owner,handle,'outdated owner')
                    owner = undefined
                }
                return Reflect.apply(target,self,args)
            }
        })
        return handle
    }

    function accept(raw) {
        assert.equal(owner,undefined,'overlapping owners')
        owner = once(raw,'owner')
    }
    accept(pool.openQueue(17n,capacity,2n))

    function step(operation,...args) {
        accept(operation(owner,...args))
        let result
        pool.inspectQueue(owner,(next,event) => {
            assert(!result,'duplicate listener')
            accept(next)
            result = {
                status:pool.Dispatch_status(event),
                id:pool.Dispatch_id(event),
                held:pool.Dispatch_held(event),
                waiting:pool.Dispatch_waiting(event),
                stopped:pool.Dispatch_stopped(event)
            }
            if (result.status === 'granted') {
                const ticket = pool.Dispatch_ticket(event)
                const slot = pool.slotOf(ticket)
                const generation = pool.generation(ticket)
                assert(!active.has(slot),'concurrent worker in slot')
                pool.claimTask(owner,(claimed,task) => {
                    accept(claimed)
                    result.channel = Object.freeze({})
                    routes.set(result.channel,{opening,slot,generation})
                    active.set(slot,{generation,id:result.id,phase:gate.initial(),
                        channel:result.channel,started:false,running:false,
                        task:once(task,'task')})
                    return 0n
                })
                assert(result.channel,'worker not delivered')
            }
            assert.equal(result.held,BigInt(active.size),'live task count')
            return 0n
        })
        assert(result,'listener not delivered')
        return result
    }

    function notify(channel,notice,onJoin = () => {}) {
        const route = routes.get(channel)
        if (!route) return
        const job = active.get(route.slot)
        if (!job || (job.running && notice === gate.joined())) return
        const before = job.phase
        const after = gate.advance(before,route.opening === opening,
            job.generation,route.generation,notice)
        // Publish the terminal phase before a reentrant observer can
        // report another exit or close for the same worker.
        job.phase = after
        if (!gate.deliver(before,after)) return
        let observed = false
        let result
        try {
            onJoin()
            observed = true
        } finally {
            const clean = observed && gate.clean(after)
            assert.equal(active.get(route.slot),job,'ownership changed during delivery')
            active.delete(route.slot)
            completions.push([job.id,clean])
            result = step(pool.complete,job.task,clean)
        }
        return result
    }

    // A failed operation and a failed join have different meanings.
    // If the join fails we must still wait for real termination evidence.
    async function work(channel,operation,join) {
        const job = active.get(routes.get(channel)?.slot)
        if (!job || job.channel !== channel || job.started || job.phase !== gate.initial())
            throw Error('inactive worker')
        job.started = true
        job.running = true
        const errors = []
        try {
            await operation()
            notify(channel,gate.acknowledge())
        } catch (error) {
            notify(channel,gate.failure())
            errors.push(error)
        }
        let joined = false
        try {
            await join()
            joined = true
        } catch (error) {
            notify(channel,gate.failure())
            errors.push(error)
        } finally {
            job.running = false
        }
        if (joined) notify(channel,gate.joined())
        if (errors.length === 1) throw errors[0]
        if (errors.length === 2) throw new AggregateError(errors,'work and join failed')
    }

    function finish() {
        assert.equal(active.size,0,'outstanding worker')
        const last = pool.finishQueue(owner)
        assert.equal(pool.Dispatch_held(last),0n)
        assert.equal(pool.Dispatch_waiting(last),0n)
        assert(pool.Dispatch_stopped(last))
        assert.equal(outstanding,0,'unconsumed host handle')
        return completions
    }
    return {
        post: id => step(pool.submit,id),
        cancel: id => step(pool.cancel,id),
        stop: () => step(pool.stopQueue),
        notify,work,finish
    }
}
