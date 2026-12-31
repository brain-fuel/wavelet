#!/usr/bin/env node
// The Wavelet package contains the application and its matching compiler.
// Keep the compiler's stack setting on Windows and Unix.
const { spawnSync } = require('node:child_process')
const { join, dirname } = require('node:path')
const cli = require.resolve('@goforgedev/wavelet/wvl.cjs')
const args = process.argv.slice(2)
const project = join(dirname(cli), 'source/compiler/lawspec')
const command = args[0] === 'project' ?
  ['project', project, ...args.slice(1)] : ['spec', ...args]
if (args[0] === '--version') {
  console.log('LawSpec ' + require('./package.json').version)
} else {
  const r = spawnSync(process.execPath, ['--stack-size=4000', cli, ...command], { stdio: 'inherit' })
  if (r.error) throw r.error
  process.exitCode = r.status ?? 1
}
