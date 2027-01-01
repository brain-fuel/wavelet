# Node worker threads

From a Wavelet checkout with Node 26 and the rebuilt compiler, build the
host and its [delivery policy](../stdlib/resources/delivery_gate.rs.wvl)
side by side in an empty directory.

```sh
out=$(mktemp -d)
wvl run stdlib/node/workers.rs.wvl > "$out/workers.mjs"
wvl web WorkerGrants stdlib/resources/worker_grants.rs.wvl -o "$out/grants.mjs"
wvl web DeliveryGate stdlib/resources/delivery_gate.rs.wvl -o "$out/gate.mjs"
wvl web ResourcePool stdlib/resources/pool_protocol.rs.wvl \
    stdlib/resources/pool.rs.wvl -o "$out/pool.mjs"
```

## Run a Wavelet task

The task module exports one `run(input)` function. Compile the
[example](../tests/resources/workers/task.rs.wvl) and emit its entry
point beside the host. This worker doubles a signed integer.

```sh
wvl web Double tests/resources/workers/task.rs.wvl -o "$out/task.mjs"
wvl exec NodeWorkers.workerEntry stdlib/node/workers.rs.wvl > "$out/task-entry.mjs"
```

The [host](../stdlib/node/workers.rs.wvl) exports `runWorker(entry, payload)`.
Give it a trusted local worker file URL and structured-cloneable input.
It returns a promise. In the web representation, a Wavelet `Int` is
a JavaScript `BigInt`. Run the following as `main.mjs` in that directory.

```js
import {runWorker} from './workers.mjs'
const entry = new URL('./task-entry.mjs', import.meta.url)
console.log(await runWorker(entry, 21n))
```

The generated entry imports `run` from `./task.mjs`, supplies
`workerData` and sends the result through `parentPort`. A custom
Node worker may also implement this protocol.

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
const entry = new URL('./task-entry.mjs', import.meta.url)
const queue = await openWorkerPool(entry, {capacity:2, limit:8})
try {
    console.log(await Promise.all([queue.submit(3n), queue.submit(5n)]))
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

## Cancellation and deadlines

Both `runWorker(entry, payload, options)` and `queue.submit(payload, options)`
accept an optional AbortSignal and timeout in milliseconds.

```js
const controller = new AbortController()
const task = queue.submit(21n, {signal:controller.signal, timeoutMs:5000})
```

Call `controller.abort()` to cancel. Handle the rejected promise.
Cancellation yields `AbortError` and timeout yields `TimeoutError` unless
an earlier worker failure has already supplied the rejection. A timeout
is a positive integer up to 2,147,483,647. Zero or omission disables it.
A queued job's clock starts at grant. It covers startup, execution and
the interval between a result and the parent's observation of exit.
The host uses monotonic ticks for `claimUntil` and `completeAt`.

| State at cancellation | Action |
| --- | --- |
| Before submission | Reject without allocating a request number. |
| In the queue | Remove the waiter through Wavelet's cancellation operation. |
| Granted before launch | Skip thread creation and complete the unused task. An expired deadline can still retire it. |
| Running or awaiting exit | Request termination, keep the slot occupied until exit, then retire it. |
| Exit already observed | Preserve the outcome. |

A timeout requests termination. It cannot guarantee a prompt exit from
blocking native code. The host cannot release a slot without termination
evidence once a worker starts. To bound shutdown, configure deadlines or
retain controllers for active submissions. A failed or cancelled job may
already have caused external effects. Reconcile them before any retry.

## Limits and checks

Worker code runs with Node privileges. Only use trusted entries. This is
a thread lifetime protocol on one host. It does not isolate untrusted
code, join descendants, establish durable side effects or survive a crash
of the supervising process.

Run the worker checks and the separate solver checks from this checkout.

```sh
bash tests/resources/workers/check.sh "$WVL"
bash tests/resources/pool/proof/check.sh "$WVL"
```

The first suite runs real threads, including a worker that replies and
then stalls, concurrent openings with identical labels and cancellation
before and after grant. Mutations must detect premature completion,
return of a failed slot and unnecessary retirement after cancellation
before startup. The second suite checks the same compiled
delivery policy with Z3 and exercises a separate test supervisor with
simulated notices. See the [assumptions](../tests/resources/pool/proof/README.md).
