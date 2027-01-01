# Node worker threads

From a Wavelet checkout with Node 26 and the rebuilt compiler, build the
host and its [delivery policy](../stdlib/resources/delivery_gate.rs.wvl)
side by side in an empty directory.

```sh
out=$(mktemp -d)
wvl run stdlib/node/workers.rs.wvl > "$out/workers.mjs"
wvl web DeliveryGate stdlib/resources/delivery_gate.rs.wvl -o "$out/gate.mjs"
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
