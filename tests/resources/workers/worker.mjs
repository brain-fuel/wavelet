import {parentPort, workerData, threadId} from 'node:worker_threads'
const {mode, value, signal} = workerData
const result = {result:{value, threadId}}
if (mode === 'silent') process.exit(0)
if (mode === 'other') parentPort.postMessage({kind:'join', slot:0, generation:1})
else parentPort.postMessage(result)
if (mode === 'duplicate') parentPort.postMessage(result)
if (mode === 'throw') throw Error('failure after result')
if (mode === 'bad-exit') process.exit(19)
if (mode === 'wait') {
  Atomics.store(signal,0,1)
  Atomics.notify(signal,0)
  Atomics.wait(signal,1,0,5000)
  Atomics.store(signal,0,2)
}
if (mode === 'stall') {
  // The acknowledgement is sent, but this thread remains alive.
  // The fallback timer bounds the test even on a broken adapter.
  Atomics.store(signal,0,1)
  Atomics.notify(signal,0)
  setTimeout(() => Atomics.store(signal,0,2),5000)
}
