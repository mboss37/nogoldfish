import { beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { openForWriting } from '../src/db.ts'
import { recordUse, tidy } from '../src/lifetime.ts'
import { bringBack, forget, getNote, KINDS, latest, replace, save, type Kind } from '../src/notes.ts'

const P = ['shop']
const DAY = 86_400_000
const START = Date.parse('2026-01-01T12:00:00Z')

const fresh = () => openForWriting(join(mkdtempSync(join(tmpdir(), 'mem-')), 'notes.db'))
const goTo = (day: number) => mock.timers.setTime(START + day * DAY)
const add = (db: DatabaseSync, title: string, kind: Kind = 'idea', replaces?: string, keys = P) =>
  save(db, keys, { title, text: `Text of ${title}`, kind, words: 'w' }, replaces).id
const isValid = (db: DatabaseSync, id: string, keys = P) => latest(db, keys).notes.some(n => n.id === id)
const exists = (db: DatabaseSync, id: string) => {
  try { return Boolean(getNote(db, id)) } catch { return false }
}
/** The project is in use on every day, without touching any note. */
const work = (db: DatabaseSync, from: number, to: number, keys = P) => {
  for (let d = from; d <= to; d++) { goTo(d); tidy(db, keys) }
}
const open = (db: DatabaseSync, day: number, id: string) => { goTo(day); tidy(db, P); recordUse(db, id) }

beforeEach(() => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['Date'], now: START })
})

test('ideas and events fade after 90 days, everything else stays', () => {
  const db = fresh()
  const ids = KINDS.map(k => [k, add(db, k, k)] as const)
  work(db, 0, 89)
  assert.ok(ids.every(([, id]) => isValid(db, id)))
  work(db, 90, 90)
  assert.deepEqual(ids.filter(([, id]) => isValid(db, id)).map(([k]) => k), ['decision', 'rule', 'how-to'])
  work(db, 91, 1000)
  assert.equal(latest(db, P).total, 3)
})

test('opening starts the 90 days again', () => {
  const db = fresh()
  const id = add(db, 'a')
  work(db, 0, 79)
  open(db, 80, id)
  work(db, 81, 169)
  assert.ok(isValid(db, id))
  work(db, 170, 170)
  assert.ok(!isValid(db, id))
})

test('opened on 3 different days: stays for a year after the last use', () => {
  const db = fresh()
  const id = add(db, 'a')
  for (const d of [1, 2, 3]) open(db, d, id)
  work(db, 4, 367)
  assert.ok(isValid(db, id))
  work(db, 368, 368)
  assert.ok(!isValid(db, id))
})

test('opening often on one day, or on the day of saving, does not make it long-term', () => {
  const db = fresh()
  const id = add(db, 'a')
  for (const d of [0, 0, 1, 1, 1, 2]) open(db, d, id)
  work(db, 3, 92)
  assert.ok(!isValid(db, id))
})

test('a faded note can be brought back for 30 days and starts again, then it is deleted', () => {
  const db = fresh()
  const [a, b] = [add(db, 'a'), add(db, 'b')]
  work(db, 0, 119)
  assert.ok(exists(db, a) && !isValid(db, a))
  bringBack(db, P, a)
  work(db, 120, 121)
  assert.ok(isValid(db, a))
  assert.ok(!exists(db, b))
  work(db, 122, 208)
  assert.ok(isValid(db, a))
  work(db, 209, 209)
  assert.ok(!isValid(db, a))
})

test('a replaced or forgotten note is deleted after 30 days, its replacement stays', () => {
  const db = fresh()
  const [a, c] = [add(db, 'a', 'decision'), add(db, 'c', 'decision')]
  const b = add(db, 'b', 'decision', a)
  forget(db, P, c)
  work(db, 0, 29)
  assert.ok(exists(db, a) && exists(db, c))
  work(db, 30, 30)
  assert.ok(!exists(db, a) && !exists(db, c) && isValid(db, b))
})

test('a replacement keeps the rank of the note it replaces', () => {
  const db = fresh()
  const used = add(db, 'used')
  for (const d of [1, 2, 3]) open(db, d, used)
  const after = add(db, 'x', 'idea', used)
  const plain = add(db, 'z', 'idea', add(db, 'other idea'))
  work(db, 4, 93)
  assert.ok(!isValid(db, plain))
  assert.ok(isValid(db, after))
  work(db, 94, 368)
  assert.ok(!isValid(db, after))
})

test('a long break does not count, a short one does', () => {
  const db = fresh()
  const [idea, gone] = [add(db, 'idea'), add(db, 'gone')]
  work(db, 0, 49)
  forget(db, P, gone)
  work(db, 50, 60)
  work(db, 260, 260)
  assert.ok(isValid(db, idea) && exists(db, gone))
  work(db, 261, 288)
  assert.ok(isValid(db, idea))
  work(db, 289, 289)
  assert.ok(!isValid(db, idea))

  goTo(0)
  const other = fresh()
  const id = add(other, 'idea')
  work(other, 0, 70)
  work(other, 100, 100)
  assert.ok(!isValid(other, id))
})

test('working in one project never ages another', () => {
  const db = fresh()
  tidy(db, ['other'])
  const id = add(db, 'a', 'idea', undefined, ['other'])
  work(db, 0, 300)
  work(db, 301, 301, ['other'])
  assert.ok(isValid(db, id, ['other']))
})

test('a clock that jumps back changes nothing', () => {
  const db = fresh()
  const id = add(db, 'a')
  work(db, 0, 10)
  goTo(-400)
  tidy(db, P)
  work(db, 11, 80)
  assert.ok(isValid(db, id))
})

test('notes written while the clock was wrong get their full time once it is right again', () => {
  for (const wrong of [-2000, 20000]) {
    const db = fresh()
    const old = add(db, 'old', 'decision')
    work(db, 0, 10)
    goTo(wrong)
    tidy(db, P)
    const idea = add(db, 'idea')
    forget(db, P, old)
    work(db, 11, 39)
    assert.ok(isValid(db, idea) && exists(db, old), `clock at ${wrong}`)
    work(db, 40, 102)
    assert.ok(!isValid(db, idea) && !exists(db, old), `clock at ${wrong}`)
  }
})

test('what stays is never replaced by something that fades', () => {
  for (const kind of ['decision', 'rule', 'how-to'] as const) {
    for (const fading of ['idea', 'event'] as const) {
      const db = fresh()
      const old = add(db, 'old', kind)
      assert.throws(() => add(db, 'new', fading, old), new RegExp(`${fading} fades.*--kind ${kind} --replaces ${old}`))
      assert.deepEqual(latest(db, P).notes.map(n => n.id), [old])
      const saved = add(db, 'saved before', fading)
      assert.throws(() => replace(db, P, old, saved), /fades.*forget that note first/)
      assert.ok(isValid(db, old) && isValid(db, saved))
    }
  }
})

test('naming an old idea as the replacement counts as use', () => {
  const db = fresh()
  const b = add(db, 'b')
  work(db, 0, 88)
  const a = add(db, 'a')
  goTo(89)
  tidy(db, P)
  replace(db, P, a, b)
  work(db, 90, 178)
  assert.ok(isValid(db, b))
  work(db, 179, 179)
  assert.ok(!isValid(db, b))
})

test('exactly 30 idle days are not yet a long break, 31 are', () => {
  for (const [back, valid] of [[101, false], [102, true]] as const) {
    const db = fresh()
    const id = add(db, 'idea')
    work(db, 0, 70)
    work(db, back, back)
    assert.equal(isValid(db, id), valid)
    goTo(0)
  }
})

test('a year of use with a four-month pause: untouched ideas are gone, no decision is lost', () => {
  const db = fresh()
  const working = (d: number) => d < 100 || d >= 220
  const decisions: string[] = []
  const untouched: string[] = []
  const favourite = add(db, 'favourite')
  let current = add(db, 'plan 0', 'decision')
  for (let d = 0; d <= 365; d++) {
    if (!working(d)) continue
    goTo(d)
    tidy(db, P)
    if (d % 7 === 0) decisions.push(add(db, `decision ${d}`, 'decision'))
    if (d % 5 === 0 && d < 270) untouched.push(add(db, `idea ${d}`))
    if (d % 40 === 0) recordUse(db, favourite)
    if (d % 50 === 0 && d > 0) current = add(db, `plan ${d}`, 'decision', current)
    if (d === 220) assert.ok(isValidAll(db, untouched.slice(3)), 'the pause itself must not cost anything')
  }
  const valid = new Set((db.prepare('SELECT id FROM notes WHERE forgotten_on IS NULL').all() as { id: string }[]).map(r => r.id))
  assert.deepEqual(untouched.filter(id => valid.has(id)), [])
  assert.deepEqual(decisions.filter(id => !valid.has(id)), [])
  assert.ok(valid.has(favourite) && valid.has(current))
  assert.equal(valid.size, decisions.length + 2)
})

const isValidAll = (db: DatabaseSync, ids: readonly string[]) => ids.every(id => !getNote(db, id).forgottenOn)

test('notes from before the git address move to the address, also when both names were used today', () => {
  const db = fresh()
  const early = add(db, 'early', 'decision', undefined, ['/shop'])
  tidy(db, ['/shop'])
  tidy(db, P)
  tidy(db, ['shop', '/shop'])
  assert.ok(isValid(db, early, P))
  assert.ok(!isValid(db, early, ['/shop']))
})

test('notes that move to the address keep their remaining time after a long break', () => {
  const db = fresh()
  const id = add(db, 'early', 'idea', undefined, ['/shop'])
  work(db, 0, 10, ['/shop'])
  work(db, 200, 200, ['shop', '/shop'])
  assert.ok(isValid(db, id))
  work(db, 201, 278)
  assert.ok(isValid(db, id))
  work(db, 279, 279)
  assert.ok(!isValid(db, id))
})

test('without a git address notes stay with the folder', () => {
  const db = fresh()
  const id = add(db, 'early', 'decision', undefined, ['/shop'])
  tidy(db, ['/shop'])
  assert.ok(isValid(db, id, ['/shop']))
})

test('notes under an earlier git address stay there, so naming a wrong one can be undone', () => {
  const db = fresh()
  const [earlier, local] = [add(db, 'earlier', 'decision', undefined, ['old']), add(db, 'local', 'decision', undefined, ['/shop'])]
  tidy(db, ['shop', 'old', '/shop'])
  assert.ok(isValid(db, earlier, ['old']) && !isValid(db, earlier, P))
  assert.ok(isValid(db, local, P))
})
