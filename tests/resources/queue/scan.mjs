// Reach physical slot layouts through public operations only. At most
// one owner survives each event, and every live opening is drained.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const p = await import(pathToFileURL(process.argv[2]))
let layouts = 0
function trace(capacity, used, pattern, sweep = false) {
  let owner = p.openQueue(17n, BigInt(capacity), 0n)
  let nextId = 1n
  const tickets = new Map()
  const retired = new Set()
  function step(op, ...args) {
    let result
    p.inspectQueue(op(owner, ...args), (o, e) => {
      owner = o
      result = e
      return 0n
    })
    assert.equal(p.Dispatch_waiting(result), 0n)
    assert.equal(p.Dispatch_stopped(result), retired.size === capacity)
    return result
  }
  function ask(index, generation) {
    const result = step(p.submit, nextId++)
    assert.equal(p.Dispatch_status(result), 'granted')
    const t = p.Dispatch_ticket(result)
    assert.equal(p.slotOf(t), BigInt(index))
    assert.equal(p.generation(t), generation)
    tickets.set(index, t)
    assert.equal(p.Dispatch_held(result), BigInt(tickets.size))
  }
  function give(index, discard) {
    const ticket = tickets.get(index)
    tickets.delete(index)
    if (discard) retired.add(index)
    const result = step(p.settle, ticket, discard)
    assert.equal(p.Dispatch_status(result), discard ? 'retired' : 'returned')
    assert.equal(p.Dispatch_held(result), BigInt(tickets.size))
  }
  for (let i = 0; i < used; i++) ask(i, 1n)
  if (sweep) {
    for (let i = 0; i < capacity; i++) {
      give(i, false)
      ask(i, 2n)
    }
  } else {
    // Three possibilities per previously used slot. The remaining
    // suffix has never been issued and therefore has no map entries.
    for (let i = 0; i < used; i++) {
      const choice = pattern % 3
      if (choice) give(i, choice === 2)
      pattern = Math.floor(pattern / 3)
    }
    const free = Array.from({length: capacity}, (_, i) => i)
      .filter(i => !tickets.has(i) && !retired.has(i))
    for (const i of free) ask(i, i < used ? 2n : 1n)
    layouts++
  }
  const full = step(p.submit, nextId++)
  assert.equal(p.Dispatch_status(full), retired.size === capacity ? 'closed' : 'full')
  assert.equal(p.Dispatch_held(full), BigInt(tickets.size))
  for (const i of [...tickets.keys()]) give(i, false)
  assert.equal(p.Dispatch_held(p.finishQueue(p.stopQueue(owner))), 0n)
}
for (let c = 1; c <= 6; c++) {
  for (let used = 0; used <= c; used++) {
    for (let pattern = 0; pattern < 3 ** used; pattern++) trace(c, used, pattern)
  }
}
trace(256, 256, 0, true)
console.log(layouts, 'slot layouts and 256 sole openings passed')
