import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {isMainThread,parentPort,workerData} from 'node:worker_threads'

if (!isMainThread) {
  const {read} = await import(workerData.input.adapter)
  parentPort.postMessage({result:read('title', null)})
} else {
  // In a private copy of the emitted supervisor, delay the actual listener
  // between receipt and authorization. No test ports exist in production.
  const file = pathToFileURL(process.argv[2])
  const {createSource,openWorkerPool} = await import(file)
  const entry = new URL(import.meta.url)
  const payload = {adapter:new URL('source.mjs',file).href}
  const open = () => openWorkerPool(entry,{limit:1})
  const sources = text => new Map([['title',createSource(text)]])
  const queue = await open()
  const mode = process.argv[3]
  let next
  function capture() {
    next = Promise.withResolvers()
    return next.promise
  }
  globalThis.capture = (msg,answer) => next.resolve({
    release() { answer(msg) },
    retry() {
      // Simulate a new message already queued for this exact old listener.
      const reply = new SharedArrayBuffer(65540)
      answer({...msg,reply,slot:0n,generation:2n})
      return Atomics.load(new Int32Array(reply),0)
    }
  })

  if (!mode || mode === 'reuse' || mode === 'ack') {
    const first = capture()
    const task = queue.submit(payload,{sources:sources('old')})
    const grants = sources('new')
    const successor = queue.submit(payload,{sources:grants})
    grants.set('title',createSource('tampered'))
    const handle = await first
    const second = capture()
    let status
    globalThis.ack = () => { status = handle.retry() }
    handle.release()
    assert.equal(await task,'old')
    globalThis.ack = undefined
    const replacement = await second
    const stale = handle.retry()
    replacement.release()
    assert.equal(await successor,'new')
    assert.equal(status,-1,'read after acknowledgement')
    assert.equal(stale,-1,'read from stale generation')
    assert.equal(handle.retry(),-1,'read after join')
  }

  if (!mode) {
    const peer = await open()
    const left = capture()
    const revoked = sources('secret')
    const a = queue.submit(payload,{sources:revoked})
    const request = await left
    const right = capture()
    const b = peer.submit(payload,{sources:sources('other')})
    const other = await right
    revoked.get('title').revoke()
    request.release()
    other.release()
    assert.deepEqual(await Promise.all([a,b]),[null,'other'])
    await peer.close()
  }

  if (!mode || mode === 'abort') {
    const controller = new AbortController()
    const started = capture()
    const task = queue.submit(payload,{
      sources:sources('private'), signal:controller.signal
    })
    const failed = assert.rejects(task,{name:'AbortError'})
    const active = await started
    controller.abort()
    const stale = active.retry()
    active.release()
    await failed
    assert.equal(stale,-1,'read after abort')
    assert(queue.snapshot().stopped)
  }
  await queue.close()

  if (!mode || mode === 'timeout') {
    const timed = await open()
    const started = capture()
    const task = timed.submit(payload,{sources:sources('expire'),timeoutMs:1000})
    const expired = assert.rejects(task,{name:'TimeoutError'})
    const late = await started
    // Hold the supervisor turn past expiry. The clock must guard reads
    // before Node can run even the first timer callback.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1010)
    const status = late.retry()
    late.release()
    await expired
    await timed.close()
    assert.equal(status,-1,'read after deadline')
  }
  console.log('Grant delivery at revocation, acknowledgement, reuse, abort and deadline passed')
}
