import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openForWriting } from '../src/db.ts'
import { forget, save, type NewNote } from '../src/notes.ts'

// Invented by two different models: one wrote the notes, the other the changes without seeing the notes' "other words".
interface Fixture {
  readonly notes: readonly (NewNote & { readonly id: number })[]
  readonly changes: readonly (NewNote & { readonly replaces: number | null })[]
}

const PASS_MARK = 0.9

for (const name of ['recipes', 'bike-repair']) {
  test(`a changed idea finds the old note in at least 9 of 10 cases: ${name}`, t => {
    const { notes, changes } = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8')) as Fixture
    const db = openForWriting(join(mkdtempSync(join(tmpdir(), 'mem-')), 'notes.db'))
    const ids = new Map(notes.map(n => [n.id, save(db, ['p'], n).id]))
    const real = changes.filter(c => c.replaces !== null)
    const missed = real.filter(c => {
      const { id, similar } = save(db, ['p'], c)
      forget(db, ['p'], id)
      return !similar.some(s => s.id === ids.get(c.replaces!))
    })
    t.diagnostic(`found ${real.length - missed.length} of ${real.length}; missed: ${missed.map(m => m.title).join('; ') || 'none'}`)
    assert.ok(1 - missed.length / real.length >= PASS_MARK, missed.map(m => m.title).join('\n'))
  })
}
