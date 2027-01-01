// The harness owns every child. Workers receive no command to take over.
import assert from 'node:assert/strict'
import * as app from './restart.mjs'
import {close, currentEpoch, snapshot} from 'restart-fixture/store.mjs'

function replyAndStop(result) {
  close()
  process.send(result)
  process.disconnect()
}

if (process.argv[2] === 'client') {
  const epoch = BigInt(process.argv[3])
  process.on('message', command => {
    if (command === 'close') return replyAndStop('closed')
    const {op, id, amount, base, pause = false} = command
    if (op === 'ready') {
      const result = app.pruneReady(epoch, base)
      if (!command.dropReply) process.send(result)
    } else if (op === 'prune') process.send(app.prune(epoch, base, id, pause))
    else {
      assert.equal(op, 'write')
      process.send(app.reconcile(epoch, id, amount, pause))
    }
  })
  process.send('ready')
} else if (process.argv[2] === 'worker') {
  let grant
  process.on('message', command => {
    if (command === 'resume') {
      const {epoch, id, amount} = grant
      replyAndStop(app.reconcile(epoch, id, amount, false))
    } else {
      grant = command
      assert.equal(grant.epoch, currentEpoch())
      process.send('paused')
    }
  })
} else {
  const expected = BigInt(process.argv[3])
  let epoch, owner, jobs, reserved = false

  function publish() {
    jobs = snapshot(app.windowSize())
    epoch = app.publish(expected)
    assert.equal(epoch, expected + 1n)
    reserved = false
    owner = app.start()
    for (const job of jobs) {
      app.claim(owner, job.id, (next, task) => {
        owner = next
        job.task = task
        return 0n
      })
    }
    if (jobs.length < 3) return {epoch, count: jobs.length}
    const {id, amount} = jobs[2]
    return {epoch, id, amount}
  }

  function perform(job) {
    let status = 'unknown'
    try {
      status = app.reconcile(epoch, job.id, job.amount, false)
      return status
    } finally {
      owner = app.retireOrReturn(owner, job.task, status)
      delete job.task
    }
  }

  process.on('message', command => {
    if (command === 'reserve') {
      assert.ok(!owner && !reserved)
      const status = app.reserve(expected)
      reserved = status === 'reserved'
      process.send(status)
    } else if (command === 'publish') {
      process.send(reserved ? publish() : 'inactive')
    } else if (command === 'withdraw') {
      assert.ok(!owner && !reserved)
      replyAndStop('withdrawn')
    } else if (!owner) {
      process.send('inactive')
    } else if (command === 'fault') {
      const [first, second] = jobs
      assert.equal(app.reconcile(epoch, first.id, first.amount, false),
        'committed')
      assert.equal(app.reconcile(epoch, second.id, second.amount, true),
        'staged')
      // Test barrier only. Neither operation has acknowledged completion.
      process.send('fault window')
    } else if (command === 'second') {
      process.send(perform(jobs[1]))
    } else if (command === 'mismatch') {
      process.send(app.reconcile(epoch, jobs[0].id, 999n, false))
    } else {
      assert.equal(command, 'recover')
      const results = jobs.filter(job => job.task).map(perform)
      assert.equal(app.finish(owner), true)
      replyAndStop(results)
    }
  })
  process.send('ready')
}
