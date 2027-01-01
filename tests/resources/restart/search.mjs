import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'

const {completedThrough} = await import(pathToFileURL(process.argv[2]))
const max = (1n << 63n) - 1n
let tested = 0
function verify(base, size, last, count) {
  const limit = base + size > max ? max : base + size
  const probes = new Set()
  const actual = completedThrough(base, size, (origin, id) => {
    assert.equal(origin, base)
    assert.ok(id > base && id <= limit)
    assert.ok(!probes.has(id))
    probes.add(id)
    return count(id)
  })
  assert.equal(actual, last)
  const width = limit - base
  assert.ok(probes.size <= (width === 0n ? 0 : width.toString(2).length))
  ++tested
}

// Compare with a linear walk. Higher complete rows cannot hide an earlier gap.
for (let width = 0; width <= 10; ++width) {
  const size = BigInt(width)
  for (let mask = 0; mask < 2 ** width; ++mask) {
    const counts = [0n]
    for (let i = 0; i < width; ++i) {
      counts.push(counts[i] + BigInt((mask >> i) & 1))
    }
    let run = 0
    while (mask & (1 << run)) ++run
    for (const [base, capacity] of [[0n, size], [max - size, max]]) {
      verify(base, capacity, base + BigInt(run), id => counts[Number(id-base)])
    }
  }
}
for (const last of [0n, 1n, max / 2n, max - 1n, max]) {
  verify(0n, max, last, id => id > last ? id - 1n : id)
}
assert.equal(tested, 4099)
assert.throws(() => completedThrough(-1n, 1n, () => 0n), /requires failed/)
assert.throws(() => completedThrough(0n, -1n, () => 0n), /requires failed/)
console.log(tested, 'prefix searches passed with bounded probes')
