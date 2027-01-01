import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {openWorkerPool} = await import(pathToFileURL(process.argv[2]))
const entry = new URL('./worker.mjs',import.meta.url)
const pool = await openWorkerPool(entry)
switch (process.argv[3]) {
    case 'early': {
        const signal = new Int32Array(new SharedArrayBuffer(8))
        const job = pool.submit({mode:'wait',signal})
        const ended = job.then(() => Atomics.load(signal,0))
        // The test worker always writes 2 immediately before normal exit.
        // Release only from the parent after allowing a reply to arrive.
        await Atomics.waitAsync(signal,0,0,4000).value
        assert.equal(Atomics.load(signal,0),1)
        const timer = setTimeout(() => {
            Atomics.store(signal,1,1)
            Atomics.notify(signal,1)
        },250)
        try {
            assert.equal(await ended,2,'message mistaken for termination')
        } finally {
            clearTimeout(timer)
            Atomics.store(signal,1,1)
            Atomics.notify(signal,1)
        }
        break
    }
    case 'failure':
        await assert.rejects(pool.submit({mode:'bad-exit'}),/worker exit 19/)
        assert(pool.snapshot().stopped,'failed worker returned to service')
        break
    case 'skip': {
        const ctrl = new AbortController()
        const refused = assert.rejects(pool.submit({},ctrl),{name:'AbortError'})
        ctrl.abort()
        await refused
        assert(!pool.snapshot().stopped,'prelaunch cancellation retired a slot')
        break
    }
    default: assert.fail('unknown worker mutant')
}
await pool.close()
