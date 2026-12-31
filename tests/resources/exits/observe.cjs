// Loaded only in the disposable process running a saved JS artifact.
// Observe real opens and closes independently of the grant counters.
const fs = require('node:fs')
const path = require('node:path')
const open = fs.openSync
const close = fs.closeSync
const live = new Map()
let peak = 0
const opened = []
const closed = []
const names = new Set(['input', 'part', 'next', 'out'])

fs.openSync = function(file, ...args) {
  const fd = open(file, ...args)
  const name = path.basename(file)
  if (names.has(name)) {
    live.set(fd, opened.length)
    opened.push(name)
    peak = Math.max(peak, live.size)
  }
  return fd
}
fs.closeSync = function(fd) {
  close(fd)
  if (!live.has(fd)) return
  // A delete from the registry alone cannot make an OS descriptor invalid.
  try {
    fs.fstatSync(fd)
    throw Error('descriptor survived close')
  } catch (error) {
    if (error.code !== 'EBADF') throw error
  }
  closed.push(live.get(fd))
  live.delete(fd)
}
process.once('exit', code => {
  // Runs before the OS tears down the process, including on a caught error.
  fs.writeSync(3, JSON.stringify({code, opened, closed, live: live.size, peak}))
})
