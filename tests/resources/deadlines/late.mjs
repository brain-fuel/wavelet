// Test child. Read a single command from the supervisor's private pipe.
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'

assert.equal(readFileSync(0, 'utf8'), 'commit 6')
const db = new DatabaseSync('scratch.db', {timeout: 0})
db.exec('BEGIN IMMEDIATE; INSERT INTO entries VALUES (6); COMMIT')
db.close()
process.stdout.write('committed 6')
