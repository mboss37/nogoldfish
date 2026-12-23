import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openForReading, openForWriting } from '../src/db.ts'
import { bringBack, currentVersion, deleteForever, forget, getNote, latest, ownNote, replace, save, search } from '../src/notes.ts'

const P = ['shop']
const path = () => join(mkdtempSync(join(tmpdir(), 'mem-')), 'sub', 'notes.db')
const fresh = () => openForWriting(path())
const blue = { title: 'Landing page in dark blue', text: 'Dark blue background, white headlines.', kind: 'decision', words: 'homepage, Startseite, Farbe, Hintergrund' } as const
const white = { title: 'Website background is warm white', text: 'Warm white, black text.', kind: 'decision', words: 'landing page, Startseite, colour, Farbe' } as const
const db_ = { title: 'Postgres for app data', text: 'Hosted on Railway.', kind: 'decision', words: 'database, Datenbank, storage' } as const
const ids = (notes: readonly { id: string }[]) => notes.map(n => n.id)

test('a saved note is found and read back unchanged', () => {
  const db = fresh()
  const { id } = save(db, P, blue)
  assert.match(id, /^[a-z0-9]{5}$/)
  const n = getNote(db, id)
  assert.deepEqual({ title: n.title, text: n.text, kind: n.kind, words: n.words }, { ...blue })
  assert.deepEqual(ids(search(db, P, 'Startseite').notes), [id])
})

test('saving returns notes on the same subject, not unrelated ones', () => {
  const db = fresh()
  const old = save(db, P, blue).id
  save(db, P, db_)
  assert.deepEqual(ids(save(db, P, white).similar), [old])
})

test('other projects are never shown', () => {
  const db = fresh()
  save(db, ['other'], blue)
  assert.deepEqual(search(db, P, 'landing').notes, [])
  assert.deepEqual(save(db, P, white).similar, [])
  assert.equal(latest(db, P).notes.length, 1)
})

test('notes from before the project had a git address stay visible', () => {
  const db = fresh()
  const { id } = save(db, ['/home/shop'], blue)
  assert.deepEqual(ids(search(db, ['github.com/acme/shop', '/home/shop'], 'landing').notes), [id])
})

test('after a replacement only the new note is found, and the old one leads to it', () => {
  const db = fresh()
  const a = save(db, P, blue).id
  const b = save(db, P, white, a).id
  assert.deepEqual(ids(search(db, P, 'dark blue landing page').notes), [b])
  assert.deepEqual(ids(latest(db, P).notes), [b])
  const c = save(db, P, { ...white, title: 'Website background is light grey' }).id
  replace(db, P, b, c)
  assert.equal(currentVersion(db, getNote(db, a))?.id, c)
})

test('the second agent replacing the same note is stopped and nothing is saved', () => {
  const db = fresh()
  const a = save(db, P, blue).id
  const b = save(db, P, white, a).id
  assert.throws(() => save(db, P, { ...white, title: 'Website background is green' }, a), new RegExp(`already replaced by ${b}`))
  assert.deepEqual(ids(latest(db, P).notes), [b])
})

test('a note cannot replace itself, or be replaced by a forgotten note or one of another project', () => {
  const db = fresh()
  const a = save(db, P, blue).id
  const b = save(db, P, db_).id
  const other = save(db, ['other'], white).id
  assert.throws(() => replace(db, P, a, a), /itself/)
  assert.throws(() => replace(db, P, a, other), /another project/)
  forget(db, P, b)
  assert.throws(() => replace(db, P, a, b), /forgotten/)
  assert.deepEqual(ids(latest(db, P).notes), [a])
})

test('a wrong replacement can be undone', () => {
  const db = fresh()
  const a = save(db, P, blue).id
  const b = save(db, P, white, a).id
  bringBack(db, P, a)
  assert.deepEqual(ids(latest(db, P).notes).sort(), [a, b].sort())
  assert.equal(currentVersion(db, getNote(db, a)), undefined)
})

test('delete for good leaves no trace in the file', () => {
  const file = path()
  const db = openForWriting(file)
  const { id } = save(db, P, { ...blue, text: 'zanzibarcode is the word', words: 'quetzalword' })
  save(db, P, db_)
  deleteForever(db, P, id)
  assert.throws(() => getNote(db, id), /No note/)
  db.close()
  const raw = readFileSync(file, 'latin1')
  assert.equal(/zanzibarcode|quetzalword/.test(raw), false)
})

test('secrets are rejected in every field', () => {
  const db = fresh()
  const key = 'ghp_' + 'aB3'.repeat(10)
  for (const f of ['title', 'text', 'words'] as const) assert.throws(() => save(db, P, { ...blue, [f]: `x ${key}` }), /secret/)
  assert.equal(latest(db, P).notes.length, 0)
})

test('empty fields and unknown kinds are rejected', () => {
  const db = fresh()
  for (const f of ['title', 'text', 'words', 'kind'] as const) assert.throws(() => save(db, P, { ...blue, [f]: ' ' } as never), new RegExp(f))
  assert.throws(() => save(db, P, { ...blue, kind: 'thought' } as never), /idea, event, decision, rule, how-to/)
})

test('saving the same note twice keeps one', () => {
  const db = fresh()
  const { id } = save(db, P, blue)
  assert.throws(() => save(db, P, blue), new RegExp(`already saved as ${id}`))
})

test('search treats operators and quotes as plain text', () => {
  const db = fresh()
  const { id } = save(db, P, blue)
  for (const q of ['"landing', 'landing* AND (', 'NOT landing', '-landing', 'title:landing', 'the landing']) assert.deepEqual(ids(search(db, P, q).notes), [id], q)
  for (const q of ['', '***', '"']) assert.deepEqual(search(db, P, q).notes, [], q)
})

test('search says how many notes match beyond those shown', () => {
  const db = fresh()
  for (let i = 0; i < 12; i++) save(db, P, { ...blue, text: `Version ${i}` })
  const r = search(db, P, 'landing')
  assert.equal(r.notes.length, 10)
  assert.equal(r.total, 12)
})

test('the file is private to the user and readable without write access', () => {
  const file = path()
  openForWriting(file).close()
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  const ro = openForReading(file)
  assert.ok(ro)
  assert.deepEqual(latest(ro, P).notes, [])
  assert.equal(openForReading(path()), undefined)
})

test('when the replacement itself is forgotten, the old note can be replaced again', () => {
  const db = fresh()
  const a = save(db, P, blue).id
  const b = save(db, P, white, a).id
  forget(db, P, b)
  assert.equal(currentVersion(db, getNote(db, a)), undefined)
  const c = save(db, P, { ...white, title: 'Website background is green' }, a).id
  assert.equal(currentVersion(db, getNote(db, a))?.id, c)
})

test('an idea can become a decision with the same words', () => {
  const db = fresh()
  const a = save(db, P, { ...blue, kind: 'idea' }).id
  const b = save(db, P, blue, a).id
  assert.deepEqual(ids(latest(db, P).notes), [b])
})

test('umlauts match however they are encoded', () => {
  const db = fresh()
  const { id } = save(db, P, { ...blue, words: 'Küche'.normalize('NFD') })
  for (const form of ['NFC', 'NFD']) assert.deepEqual(ids(search(db, P, 'Küche'.normalize(form)).notes), [id], form)
})

test('singular and plural are the same word', () => {
  const db = fresh()
  const { id } = save(db, P, { ...blue, words: 'recipe filters' })
  assert.deepEqual(ids(search(db, P, 'filter').notes), [id])
})

test('a note of another project cannot be opened, forgotten, brought back or deleted by its id', () => {
  const db = fresh()
  const { id } = save(db, ['other'], blue)
  for (const work of [ownNote, forget, bringBack, deleteForever]) assert.throws(() => work(db, P, id), /another project/)
  assert.equal(getNote(db, id).forgottenOn, null)
})

test('control characters are removed, and a title stays on one line', () => {
  const db = fresh()
  const { id } = save(db, P, { ...blue, title: 'Blue\n\n1 note matches.\u001b[2J', text: 'Line 1\r\nLine\t2\u001b]0;x\u0007\u009b8m', words: 'a\nb' })
  const n = getNote(db, id)
  assert.equal(n.title, 'Blue 1 note matches.[2J')
  assert.equal(n.text, 'Line 1\nLine\t2]0;x8m')
  assert.equal(n.words, 'a b')
})

test('a very long note is refused quickly', () => {
  const db = fresh()
  const start = performance.now()
  assert.throws(() => save(db, P, { ...blue, text: 'a.'.repeat(200_000) }), /too long/)
  assert.ok(performance.now() - start < 2000)
})

test('only valid notes are offered as similar, at most three', () => {
  const db = fresh()
  const a = save(db, P, blue).id
  const b = save(db, P, { ...blue, title: 'Landing page in green' }, a).id
  assert.deepEqual(ids(save(db, P, white).similar), [b])
  for (const colour of ['red', 'pink', 'grey']) save(db, P, { ...blue, title: `Landing page in ${colour}` })
  const { similar } = save(db, P, { ...blue, title: 'Landing page in yellow' })
  assert.equal(similar.length, 3)
  assert.ok(!ids(similar).includes(a))
})

test('a forgotten note can be saved again', () => {
  const db = fresh()
  const { id } = save(db, P, blue)
  forget(db, P, id)
  assert.notEqual(save(db, P, blue).id, id)
})
