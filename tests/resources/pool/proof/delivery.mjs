// Execute compiled Wavelet callers. Only a private test copy exports M.
// Proxies retain the generated arities, including partial applications.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {exercise, observed: table} = await import(pathToFileURL(process.argv[2]))
const original = process.argv[3] && await import(pathToFileURL(process.argv[3]))
const get = (name, value) => table['ResourcePool.'+name](value)
const replace = (name, apply) => {
    const key = 'ResourcePool.'+name
    table[key] = new Proxy(table[key], {apply})
}

// The caller fills a one-slot queue, cancels one request and completes
// twice. Explicit observations reseal the same state and are included.
function oracle(withdraw, now, clean) {
    const kept = [2n,3n].filter(id => id !== withdraw)
    const [next,...rest] = kept
    const released = clean && now >= 3n && now < 7n
    const events = []
    function event(status,id,pending,held=1n,stopped=false) {
        events.push({status,id,pending,held,stopped})
    }
    event('ready',0n,[],0n)
    event('granted',1n,[])
    event('granted',1n,[])
    event('assigned',1n,[])
    event('queued',2n,[2n])
    event('queued',3n,[2n,3n])
    event('full',4n,[2n,3n])
    event('invalid',4n,[2n,3n])
    event(kept.length === 1 ? 'cancelled' : 'absent',withdraw,kept)
    event('assigned',0n,kept)
    event('granted',next,rest)
    event('granted',next,rest)
    event('assigned',next,rest)
    // A timer preserves the current ID. Settlement clears it.
    event('stale',next,rest)
    event('stale',0n,rest)
    event('pending',0n,rest)
    event('draining',0n,[],1n,true)
    event('closed',5n,[],1n,true)
    event(released ? 'returned' : 'retired',0n,[],0n,true)
    event(released ? 'returned' : 'retired',0n,[],0n,true)
    return {events, result: released ? 41n : 42n}
}

const issued = new WeakSet()
const totals = {runs:0,owner:0,task:0,listener:0,worker:0}
let run
function trace(kind, value, verify) {
    assert.equal(run[kind],undefined,kind+' overlap')
    assert(!issued.has(value),kind+' reissued')
    issued.add(value)
    const handle = new Proxy(value,{
        apply(target,receiver,args) {
            assert.equal(run[kind],handle,kind+' resumed twice or out of order')
            assert.equal(args.length,1)
            run[kind] = undefined
            totals[kind]++
            const result = Reflect.apply(target,receiver,args)
            verify(result)
            return result
        }
    })
    run[kind] = handle
    return handle
}
replace('seal',(seal,self,args) => {
    const [state] = args
    const q = get('State_queue',state)
    const r = get('State_last',state)
    const actual = {
        status:get('Report_status',r), id:get('Queue_current',q),
        pending:get('Queue_pending',q), held:get('Report_held',r),
        stopped:get('Report_stopped',r)
    }
    const expected = run.events[run.index++]
    assert.deepEqual(actual,expected,'owner event '+run.index+' expected '+expected?.status)
    run.current = actual
    return trace('owner',Reflect.apply(seal,self,args),s => assert.equal(s,state))
})

function checkView(report) {
    const {status,id,pending,held,stopped} = run.current
    assert.equal(get('Dispatch_status',report),status)
    assert.equal(get('Dispatch_id',report),id)
    assert.equal(get('Dispatch_held',report),held)
    assert.equal(get('Dispatch_waiting',report),BigInt(pending.length))
    assert.equal(get('Dispatch_stopped',report),stopped)
}

function callback(name,kind) {
    replace(name,(operation,self,args) => {
        let calls = 0, active = true
        const state = args[0]
        const next = args.at(-1)
        args[args.length-1] = new Proxy(next,{
            apply(fn,receiver,pair) {
                assert(active,kind+' delivered late')
                assert.equal(++calls,1,kind+' delivered more than once')
                assert.equal(pair.length,2)
                assert.equal(pair[0],run.owner,kind+' did not receive the current owner')
                totals[kind]++
                if (kind === 'listener') checkView(pair[1])
                else {
                    const generation = ++run.generation
                    pair[1] = trace('task',pair[1],proof => {
                        assert.equal(get('Proof_pool',proof),get('State_id',state))
                        assert.equal(get('Proof_slot',proof),0n)
                        assert.equal(get('Proof_generation',proof),generation)
                    })
                }
                const result = Reflect.apply(fn,receiver,pair)
                assert.equal(run.owner,undefined,kind+' abandoned owner')
                assert.equal(run.task,undefined,kind+' abandoned task')
                return result
            }
        })
        const result = Reflect.apply(operation,self,args)
        active = false
        assert.equal(calls,1,kind+' not delivered')
        assert.equal(result,run.result,kind+' lost callback result')
        return result
    })
}
callback('inspectQueue','listener')
callback('delegate','worker')

for (const withdraw of [2n,3n,1n,4n,0n,-1n]) {
    for (const clock of [2n,3n,6n,7n,8n]) {
        for (const clean of [true,false]) {
            run = {...oracle(withdraw,clock,clean),generation:0n,index:0}
            assert.equal(exercise(withdraw,clock,clean),run.result)
            assert.equal(run.index,run.events.length)
            assert.equal(run.generation,2n)
            if (original) assert.equal(original.exercise(withdraw,clock,clean),run.result)
            totals.runs++
        }
    }
}
assert.deepEqual(totals,{runs:60,owner:1200,task:120,listener:180,worker:120})
console.log('Nested Wavelet callback execution',totals)
