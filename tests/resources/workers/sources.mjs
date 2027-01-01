import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {isMainThread, parentPort, workerData} from 'node:worker_threads'

if (!isMainThread) {
  const {input} = workerData
  const {read} = await import(input.adapter)
  parentPort.postMessage({result:input.names.map(name => read(name, null))})
} else {
  const file = pathToFileURL(process.argv[2])
  const {createSource, runWorker} = await import(file)
  const entry = new URL(import.meta.url)
  const adapter = new URL('source.mjs', file).href
  const tokens = new Map([
    ['title', createSource('Éxodo 🌊')],
    ['empty', createSource('')],
    ['last', createSource('α'.repeat(32768))]
  ])
  const run = (names,sources=tokens) =>
    runWorker(entry, {adapter,names}, {sources,timeoutMs:5000})
  assert.deepEqual(await run(['title','empty','/etc/passwd','title','last']),
    ['Éxodo 🌊','',null,'Éxodo 🌊','α'.repeat(32768)])
  assert.deepEqual(await run(['title'], new Map()), [null])
  assert.throws(() => createSource(3), /well-formed/)
  assert.throws(() => createSource('\uD800'), /well-formed/)
  assert.throws(() => createSource('α'.repeat(32769)), /too large/)
  await assert.rejects(run([], new Map([['title',{}]])), /invalid source/)
  await assert.rejects(run([], new Map([['x/y',tokens.get('title')]])),
    /invalid source/)
  const pending = run(['title','empty'])
  assert(tokens.get('title').revoke())
  assert(!tokens.get('title').revoke())
  await assert.rejects(run(['title']), /invalid source/)
  tokens.clear()
  assert.deepEqual(await pending, [null,''])
  console.log('Real worker source snapshots, UTF-8 bounds and revocation passed')
}
