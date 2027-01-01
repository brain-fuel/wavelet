import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'

const file = pathToFileURL(process.argv[2])
const {createSource,runWorker,openWorkerPool} = await import(file)
const entry = new URL('read/task-entry.mjs',file)
const source = new URL('read.rs.wvl',import.meta.url)
const expected = await readFile(source,'utf8')
const token = createSource(expected)
const denied = 'reply:(unavailable)'
const options = text => ({sources:new Map([['file',createSource(text)]])})
const granted = {sources:new Map([['file',token]])}
assert.equal(await runWorker(entry,'file',granted),'reply:'+expected)
assert.equal(await runWorker(entry,'file'),denied)
assert.equal(await runWorker(entry,source.pathname,granted),denied)
assert.equal(await runWorker(entry,'file',options('')),'reply:')
assert.equal(await runWorker(entry,'private',options('secret')),denied)

const queue = await openWorkerPool(entry,{capacity:2,limit:4})
try {
  const jobs = [
    queue.submit('file',options('🌿')),
    queue.submit('file',options('λόγος')),
    queue.submit('file',granted),
    queue.submit('file'),
    queue.submit('file',options('restored'))
  ]
  // The queued third grant is snapshotted but still revocable.
  token.revoke()
  assert.deepEqual(await Promise.all(jobs),[
    'reply:🌿','reply:λόγος',denied,denied,'reply:restored'
  ])
  await assert.rejects(queue.submit('file',granted),/invalid source grant/)
  await assert.rejects(queue.submit('file',{sources:new Map([['file',{}]])}),
    /invalid source grant/)
  assert.deepEqual(queue.snapshot(),{held:0,waiting:0,stopped:false})
} finally {
  await queue.close()
}
console.log('Compiled Wavelet worker read, concurrent isolation and refusal passed')
