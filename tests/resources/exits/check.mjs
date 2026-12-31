import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
        realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const work = realpathSync(mkdtempSync(join(tmpdir(), 'wvl-exits-')))
const compiler = process.argv[2]
const observer = join(import.meta.dirname, 'observe.cjs')
const policy = {
  version: 1, maxTransfer: 1,
  readers: {input: 'input', published: 'out'}, writers: {out: 'out'},
  directories: {tree: 'tree'},
  programs: {move: {
    executable: process.execPath, prefix: ['-e', 'process.exit(23)'], allow: [[]]
  }}
}

function build(entry) {
  const r = spawnSync(compiler, [
    'build', '--target', 'js', '--entry', 'Exits.' + entry,
    'exits.rs.wvl', '-o', entry + '.cjs'
  ], {cwd: work, encoding: 'utf8'})
  if (r.error) throw r.error
  assert.equal(r.status, 0, r.stderr)
}

function run(name, entry, {
  grants = policy, input = 'abc', existing, output, result, error,
  opened, closed, automatic, peak, reads = 0, writes = 0, launched = 0
}) {
  const cwd = join(work, name)
  mkdirSync(cwd)
  mkdirSync(join(cwd, 'tree'))
  writeFileSync(join(cwd, 'input'), input)
  writeFileSync(join(cwd, 'tree/part'), 'Z')
  writeFileSync(join(cwd, 'tree/next'), 'Y')
  writeFileSync(join(cwd, 'grants.json'), JSON.stringify(grants))
  const out = join(cwd, 'out')
  if (existing !== undefined) writeFileSync(out, existing)
  const r = spawnSync(process.execPath, [
    '--require', observer, join(work, entry + '.cjs'),
    '--grants', 'grants.json', '--audit-grants'
  ], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe']})
  if (r.error) throw r.error
  const code = error ? 1 : 0
  assert.equal(r.status, code, name + ': ' + r.stderr)
  assert.equal(r.stdout, error ? '' : result + '\n', name)
  const lines = r.stderr.trimEnd().split('\n')
  if (error) {
    assert.match(lines[0], /^Wavelet: /, name)
    assert.match(lines.shift(), error, name)
  }
  assert.equal(lines.length, 1, name)
  assert.deepEqual(JSON.parse(lines[0]), {
    schema: 'wavelet.grants.audit.1', opened: opened.length, closed: closed.length,
    automatic, reads, writes, launched, active: 0
  }, name)
  const {peak: observed, ...audit} = JSON.parse(r.output[3])
  assert.deepEqual(audit, {code, opened, closed, live: 0}, name)
  if (peak !== undefined) assert.equal(observed, peak, name)
  assert.equal(existsSync(out) ? readFileSync(out, 'utf8') : undefined, output, name)
}

try {
  copyFileSync(join(import.meta.dirname, 'exits.rs.wvl'), join(work, 'exits.rs.wvl'))
  for (const entry of ['main', 'child', 'post', 'decode', 'rejected', 'revoked', 'overlap',
    'repeated', 'consumeHandoff', 'releaseCaller', 'scopedPost', 'expired',
    'cancelled', 'publish', 'timeout', 'discardSources'])
    build(entry)

  // Closed indices refer to successful opens. An explicit middle close must
  // leave the remaining streams for reverse-order cleanup, exactly once.
  run('return', 'main', {
    opened: ['input', 'part', 'out'], closed: [1, 2, 0], automatic: 2,
    reads: 6, writes: 4, result: 4, output: 'Zabc'
  })
  run('postcondition', 'post', {
    opened: ['input', 'out'], closed: [1, 0], automatic: 2,
    reads: 4, writes: 3, error: /ensures failed/, output: 'abc'
  })
  run('revoke-directory', 'revoked', {
    opened: ['input', 'part', 'next'], closed: [1, 2, 0], automatic: 1,
    reads: 4, result: 3
  })
  run('same-authority', 'overlap', {
    opened: ['input', 'input'], closed: [1, 0], automatic: 2,
    error: /overlapping grant arguments/
  })
  const two = {opened: ['input', 'part'], closed: [1, 0], automatic: 2}
  run('outside-tree', 'rejected', {...two, error: /source outside directory grant/})
  run('exclusive', 'main', {
    ...two, existing: 'untouched', output: 'untouched', error: /EEXIST/
  })
  run('missing-writer', 'main', {
    ...two, grants: {...policy, writers: {}}, error: /permission denied for writers grant out/
  })
  const one = {opened: ['input'], closed: [0], automatic: 1, reads: 4}
  run('empty-input', 'decode', {...one, reads: 1, input: '', result: 0})
  run('malformed', 'decode', {
    ...one, reads: 2, input: Buffer.from([0xc3]), error: /invalid UTF-8/
  })
  run('child-exit', 'child', {...one, result: 23, launched: 1})
  run('missing-child', 'child', {
    ...one, launched: 1, error: /child failed to run \(ENOENT\)/,
    grants: {...policy, programs: {move: {executable: './missing', allow: [[]]}}}
  })
  run('denied-child', 'child', {
    ...one, error: /argument vector denied/,
    grants: {...policy, programs: {move: {...policy.programs.move, allow: [['other']]}}}
  })
  run('bad-policy', 'main', {
    opened: [], closed: [], automatic: 0,
    grants: {...policy, maxTransfer: 0}, error: /invalid maxTransfer/
  })
  const scoped = {opened: ['input'], closed: [0], peak: 1, automatic: 0}
  run('repeat', 'repeated', {
    opened: Array(96).fill('input'), closed: Array.from({length:96}, (_, i) => i),
    automatic: 0, peak: 1, reads: 96, result: 96
  })
  run('handoff', 'consumeHandoff', {
    opened: ['input','input','input'], closed: [1, 2, 0], peak: 2,
    automatic: 1, reads: 5, result: 4
  })
  run('explicit', 'releaseCaller', {...scoped, result: 42})
  run('post-fails-before-transfer', 'scopedPost', {
    ...scoped, error: /ensures failed/
  })
  run('deadline', 'expired', {...scoped, result: -1})
  run('cancel', 'cancelled', {...scoped, reads: 1, result: -2})
  run('write-read', 'publish', {
    opened: ['out','out'], closed: [0,1], peak: 1, automatic: 1,
    reads: 3, writes: 2, result: 4, output: 'ok'
  })
  run('nested-revoke', 'discardSources', {
    opened: ['part','next'], closed: [0,1], peak: 2, automatic: 0, result: 42
  })
  run('actual-child-timeout', 'timeout', {
    grants: {...policy, programs: {wait: {executable: process.execPath,
      prefix: ['-e', 'setTimeout(() => {}, 30000)'], allow: [[]]}}},
    opened: ['input', 'out'], closed: [1,0], automatic: 0, peak: 2,
    output: '', reads: 4, launched: 1, error: /ETIMEDOUT/
  })
  console.log('Stream cleanup, OS descriptors, authority and exit audits passed')
} finally {
  rmSync(work, {recursive: true})
}
