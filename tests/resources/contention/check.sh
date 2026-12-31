#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$PWD/.disabled"

node - "$wvl" <<'NODE'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {join} = require('node:path')
const {spawnSync} = require('node:child_process')
const compiler = process.argv[2]
const temp = join(require('node:os').tmpdir(), 'wvl-live-')
const work = fs.realpathSync(fs.mkdtempSync(temp))
const move = "const fs=require('node:fs');" +
             "fs.renameSync('tree/live','tree/new');" +
             "fs.writeFileSync('tree/live','replacement')"
const policy = {
  version: 1, directories: {tree: 'tree'},
  writers: {out: 'tree/live', marker: 'marker'},
  readers: {byName: 'tree/live', other: 'tree/live', moved: 'tree/new'},
  programs: {move: {
    executable: process.execPath, prefix: ['-e', move], allow: [[]]
  }}
}

function check(entry, want, opened, reads, writes, launched = 0) {
  const cwd = join(work, entry)
  fs.mkdirSync(join(cwd, 'tree'), {recursive: true})
  fs.writeFileSync(join(cwd, 'policy'), JSON.stringify(policy))
  if (entry === 'cursors') fs.writeFileSync(join(cwd, 'tree/live'), 'abc')
  const build = spawnSync(compiler, [
    'build', '--target', 'js', '--entry', 'FilesTest.' + entry,
    '../files.rs.wvl', '-o', 'app.cjs'
  ], {cwd, encoding: 'utf8'})
  if (build.error) throw build.error
  assert.equal(build.status, 0, entry + ': ' + build.stderr)

  const r = spawnSync(process.execPath, [
    'app.cjs', '--grants', 'policy', '--audit-grants'
  ], {cwd, encoding: 'utf8'})
  if (r.error) throw r.error
  const denied = want === null
  const lines = r.stderr.trimEnd().split('\n')
  assert.equal(r.status, denied ? 1 : 0, entry + ': ' + r.stderr)
  assert.equal(r.stdout, denied ? '' : want + '\n', entry)
  if (denied) {
    assert.equal(lines.shift(), 'Wavelet: conflicting live file access', entry)
  }
  assert.equal(lines.length, 1, entry)
  const {automatic, ...stats} = JSON.parse(lines[0])
  assert.ok(Number.isInteger(automatic), entry)
  assert.ok(automatic >= 0 && automatic <= opened, entry)
  assert.deepEqual(stats, {
    schema: 'wavelet.grants.audit.1', opened, closed: opened,
    reads, writes, launched, active: 0}, entry)
  assert.equal(fs.existsSync(join(cwd, 'marker')), false, entry)
  const read = p => fs.readFileSync(join(cwd, 'tree', p), 'utf8')
  assert.equal(read('live'), launched ? 'replacement' : 'abc', entry)
  if (launched) assert.equal(read('new'), denied ? 'abc' : 'abcd', entry)
}

try {
  fs.copyFileSync('tests/resources/contention/files.rs.wvl',
                  join(work, 'files.rs.wvl'))
  check('named', null, 2, 0, 1)
  check('source', null, 2, 0, 1)
  // A trusted child renames the open file and replaces its old pathname.
  // Contention follows the original file even under a different name.
  check('moved', null, 2, 0, 1, 1)
  check('replaced', 'replacement', 2, 2, 2, 1)
  check('afterClose', 'abc', 2, 2, 1)
  check('afterRevoke', 'abc', 2, 2, 1)
  check('cursors', 291, 3, 3, 0)
  console.log('Physical file contention and independent cursors passed')
} finally {
  fs.rmSync(work, {recursive: true})
}
NODE
