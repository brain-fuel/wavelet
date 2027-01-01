import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
const {runWorker} = await import(pathToFileURL(process.argv[2]))
const entry = new URL('./worker.mjs', import.meta.url)
const start = (mode,value,signal) => runWorker(entry,{mode,value,signal})
const results = await Promise.all([start('normal',1),start('normal',2)])
assert.deepEqual(results.map(x => x.value),[1,2])
assert.notEqual(results[0].threadId,results[1].threadId)
for (const [mode,error] of [
  ['silent', /without a result/], ['other', /invalid or duplicate/],
  ['duplicate', /invalid or duplicate/], ['throw', /failure after result/],
  ['bad-exit', /worker exit 19/]
]) await assert.rejects(start(mode),error)

const signal = new Int32Array(new SharedArrayBuffer(8))
let completed = false
const pending = start('wait',21,signal).then(r => { completed = true; return r })
try {
  const ready = Atomics.waitAsync(signal,0,0,4000)
  await ready.value
  assert.equal(Atomics.load(signal,0),1)
  await delay(25)
  assert.equal(completed,false,'message mistaken for join')
} finally {
  Atomics.store(signal,1,1)
  Atomics.notify(signal,1)
}
assert.equal((await pending).value,21)
assert.equal(Atomics.load(signal,0),2)
console.log('Thread routing, duplicate, throw, exit status and join barrier passed')
