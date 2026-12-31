// The harness owns every process. Only a supervisor can advance the epoch.
import assert from 'node:assert/strict'
import * as app from './restart.mjs'
import {close, currentEpoch, takeover} from 'restart-fixture/store.mjs'

if (process.argv[2] === 'worker') {
  let grant
  process.on('message', command => {
    if (command === 'resume') {
      const {epoch, id, amount} = grant
      process.send(app.reconcile(epoch, id, amount, false))
      close()
      process.disconnect()
    } else {
      grant = command
      assert.equal(grant.epoch, currentEpoch())
      process.send('paused')
    }
  })
} else {
  const {epoch, jobs} = takeover()
  let owner = app.start()
  for (const job of jobs) {
    app.claim(owner, job.id, (next, task) => {
      owner = next
      job.task = task
      return 0n
    })
  }
  const {id, amount} = jobs[2]
  process.send({epoch, id, amount})
  process.on('message', command => {
    if (command === 'fault') {
      const [first, second] = jobs
      assert.equal(app.reconcile(epoch, first.id, first.amount, false),
        'committed')
      assert.equal(app.reconcile(epoch, second.id, second.amount, true),
        'staged')
      // Test barrier only. Neither operation has acknowledged completion.
      process.send('fault window')
      return
    }
    assert.equal(command, 'recover')
    assert.equal(app.reconcile(epoch, jobs[0].id, 999n, false), 'conflict')
    const results = jobs.map(({id, amount, task}) => {
      let status = 'unknown'
      try {
        status = app.reconcile(epoch, id, amount, false)
        return status
      } finally {
        owner = app.retireOrReturn(owner, task, status)
      }
    })
    assert.equal(app.finish(owner), true)
    close()
    process.send(results)
    process.disconnect()
  })
}
