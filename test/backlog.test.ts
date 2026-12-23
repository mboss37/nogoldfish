import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

test('the backlog holds open rows only, in at most 200 lines', () => {
  const lines = readFileSync(join(import.meta.dirname, '..', 'BACKLOG.md'), 'utf8').trimEnd().split('\n')
  assert.ok(lines.length <= 200)
  assert.deepEqual(lines.filter(l => /\|\s*(done|closed|dropped)\s*\|\s*$/i.test(l)), [])
})
