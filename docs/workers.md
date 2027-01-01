# Node worker threads

From a Wavelet checkout with Node 26 and the rebuilt compiler, build the
host and its [delivery policy](../stdlib/resources/delivery_gate.rs.wvl)
side by side in an empty directory.

```sh
out=$(mktemp -d)
wvl run stdlib/node/workers.rs.wvl > "$out/workers.mjs"
wvl web DeliveryGate stdlib/resources/delivery_gate.rs.wvl -o "$out/gate.mjs"
wvl web ResourcePool stdlib/resources/pool_protocol.rs.wvl \
    stdlib/resources/pool.rs.wvl -o "$out/pool.mjs"
```

The [host](../stdlib/node/workers.rs.wvl) exports `runWorker(entry, payload)`.
Give it a trusted local worker file URL and a structured-cloneable input.
It returns a promise. The following worker doubles one number.

```js
// double.mjs
import {parentPort, workerData} from 'node:worker_threads'
parentPort.postMessage({result: workerData * 2})
```

```js
// main.mjs beside double.mjs and the generated modules
import {runWorker} from './workers.mjs'
const answer = await runWorker(new URL('./double.mjs', import.meta.url), 21)
console.log(answer)
```

Send one message with just the `result` field, after successful cleanup.
The listener closes over its own route. A message cannot select a slot,
supply a generation or signal termination. The host requires a valid
acknowledgement, no failure and Node's exit event with code zero.
A missing, malformed or repeated result, a worker error and a nonzero
exit all reject the promise. If construction throws before a worker
starts, the promise rejects directly. A sent result alone cannot release
a worker that still has open handles.

## Bound outstanding work

```js
import {openWorkerPool} from './workers.mjs'
const entry = new URL('./double.mjs', import.meta.url)
const queue = await openWorkerPool(entry, {capacity:2, limit:8})
try {
    console.log(await Promise.all([queue.submit(3), queue.submit(5)]))
} finally {
    await queue.close()
}
```

The host runs a new thread per grant. The [Wavelet pool](../stdlib/resources/pool.rs.wvl)
supplies admission, waiting order, generation checks and shutdown. Capacity
is 1 to 256 and the waiting limit is 0 to 256. Defaults are 1 and 0. A
full queue rejects the new submission. The host snapshots each input with
`structuredClone`. Shared buffers still share memory. The owner, one-use
tasks and routing keys stay in the supervisor. `snapshot()` returns the
held count, waiting count and stopped flag from the last dispatch.

An unconfirmed job permanently retires its slot. Healthy slots keep
serving in arrival order. Losing the final slot closes the pool and
rejects pending work. Calling `close()` also rejects waiting work and
waits for the active workers to exit. Repeated calls return the same
promise.

Worker code runs with Node privileges. Only use trusted entries. This is
a thread lifetime protocol on one host. It does not isolate untrusted
code, join descendants, establish durable side effects or survive a crash
of the supervising process.

Run the worker checks and the separate solver checks from this checkout.

```sh
bash tests/resources/workers/check.sh "$WVL"
bash tests/resources/pool/proof/check.sh "$WVL"
```

The first suite runs real threads. The second checks the same compiled
delivery policy with Z3 and exercises a separate test supervisor with
simulated notices. See the [assumptions](../tests/resources/pool/proof/README.md).
