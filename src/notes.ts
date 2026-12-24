import { randomInt } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './db.ts'
import { FADING_KINDS, today } from './lifetime.ts'
import { hasSecret } from './secrets.ts'

export const KINDS = ['idea', 'event', 'decision', 'rule', 'how-to'] as const
export type Kind = (typeof KINDS)[number]

export interface NewNote {
  readonly title: string
  readonly text: string
  readonly kind: Kind
  readonly words: string
}

export interface Note extends NewNote {
  readonly id: string
  readonly project: string
  readonly created: string
  readonly replacedBy: string | null
  readonly forgottenOn: string | null
}

export interface Found {
  readonly notes: readonly Note[]
  readonly total: number
}

export class UserError extends Error {}

const COLUMNS = 'n.id, n.project, n.kind, n.title, n.text, n.words, n.created, n.replaced_by AS replacedBy, n.forgotten_on AS forgottenOn'
const SHOWN = 10
const SIMILAR_SHOWN = 3
const LONGEST = 20_000
const STOP = new Set(('the a an and or not of to in on for with is are be we it its as at by from this that ' +
  'der die das und oder nicht ein eine einen einem einer von zu im am auf für mit ist sind wir es als bei aus den dem des wird werden').split(' '))

const marks = (values: readonly string[]): string => values.map(() => '?').join(', ')
const now = (): string => new Date().toISOString()

const wordsOf = (text: string): readonly string[] => [...new Set(text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]

const matchAny = (text: string): string | undefined => {
  const all = wordsOf(text)
  const useful = all.filter(w => w.length > 1 && !STOP.has(w))
  return (useful.length ? useful : all).map(w => `"${w}"`).join(' OR ') || undefined
}

const find = (db: DatabaseSync, id: string): Note | undefined =>
  db.prepare(`SELECT ${COLUMNS} FROM notes n WHERE id = ?`).get(id) as unknown as Note | undefined

export const getNote = (db: DatabaseSync, id: string): Note => {
  const note = find(db, id)
  if (!note) throw new UserError(`No note with the id ${id}.`)
  return note
}

export const ownNote = (db: DatabaseSync, keys: readonly string[], id: string): Note => {
  const note = getNote(db, id)
  if (!keys.includes(note.project)) throw new UserError(`${id} belongs to another project.`)
  return note
}

/** The valid note that took this one's place, if there is one. */
export const currentVersion = (db: DatabaseSync, note: Note): Note | undefined => {
  if (!note.replacedBy) return undefined
  const next = getNote(db, note.replacedBy)
  return next.forgottenOn ? currentVersion(db, next) : next
}

/** Control characters could fake output or hide text in a terminal. */
const cleanText = (value: string): string =>
  value.normalize('NFC').replace(/\r\n?/g, '\n').replace(/(?![\n\t])\p{Cc}/gu, '').trim()
const cleanLine = (value: string): string => cleanText(value).replace(/\s+/g, ' ')

const checked = (input: NewNote): NewNote => {
  if (`${input.title}${input.text}${input.words}`.length > LONGEST) {
    throw new UserError(`Not saved: the note is too long (more than ${LONGEST} characters). Save only what was decided and why.`)
  }
  const note = { kind: input.kind, title: cleanLine(input.title ?? ''), text: cleanText(input.text ?? ''), words: cleanLine(input.words ?? '') }
  for (const field of ['title', 'text', 'kind', 'words'] as const) {
    if (!note[field]) throw new UserError(`The ${field} is missing.`)
  }
  if (!KINDS.includes(note.kind)) throw new UserError(`Unknown kind "${note.kind}". Use one of: ${KINDS.join(', ')}.`)
  if (hasSecret([note.title, note.text, note.words].join('\n'))) {
    throw new UserError('Not saved: this looks like it contains a secret (key, token or password). Save it without the secret.')
  }
  return note
}

const newId = (db: DatabaseSync): string => {
  const id = Array.from({ length: 5 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('')
  return find(db, id) ? newId(db) : id
}

const linkReplacement = (db: DatabaseSync, keys: readonly string[], oldId: string, newId: string): void => {
  const [old, next] = [ownNote(db, keys, oldId), ownNote(db, keys, newId)]
  if (old.id === next.id) throw new UserError('A note cannot replace itself.')
  const current = currentVersion(db, old)
  if (current) throw new UserError(`${old.id} was already replaced by ${current.id}: ${current.title}\n${current.text}`)
  if (next.forgottenOn) throw new UserError(`${next.id} is forgotten and cannot replace another note.`)
  if (FADING_KINDS.includes(next.kind) && !FADING_KINDS.includes(old.kind)) {
    throw new UserError(`An ${next.kind} fades, so it cannot replace the ${old.kind} ${old.id}. Save it with --kind ${old.kind} --replaces ${old.id} instead. If it is already saved, forget that note first.`)
  }
  db.prepare('UPDATE notes SET replaced_by = ?, forgotten_on = ? WHERE id = ?').run(next.id, today(), old.id)
  db.prepare('UPDATE notes SET last_used = ?, days_opened = max(days_opened, (SELECT days_opened FROM notes WHERE id = ?)) WHERE id = ?')
    .run(today(), old.id, next.id)
}

const similarTo = (db: DatabaseSync, keys: readonly string[], note: Note): readonly Note[] => {
  const query = matchAny(`${note.title} ${note.words}`)
  if (!query) return []
  return db.prepare(`
    SELECT ${COLUMNS} FROM notes_index JOIN notes n ON n.rowid = notes_index.rowid
    WHERE notes_index MATCH ? AND n.project IN (${marks(keys)}) AND n.forgotten_on IS NULL AND n.id <> ?
    ORDER BY bm25(notes_index, 5, 3, 0) LIMIT ${SIMILAR_SHOWN}
  `).all(`{title words} : (${query})`, ...keys, note.id) as unknown as Note[]
}

export const save = (
  db: DatabaseSync, keys: readonly string[], input: NewNote, replaces?: string,
): { readonly id: string; readonly similar: readonly Note[] } => {
  const note = checked(input)
  return transaction(db, () => {
    const twin = db.prepare(
      `SELECT id FROM notes WHERE project IN (${marks(keys)}) AND title = ? AND text = ? AND forgotten_on IS NULL AND id <> ?`,
    ).get(...keys, note.title, note.text, replaces ?? '')
    if (twin) throw new UserError(`This note is already saved as ${twin['id']}.`)
    const id = newId(db)
    db.prepare('INSERT INTO notes (id, project, kind, title, text, words, created, last_used) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, keys[0]!, note.kind, note.title, note.text, note.words, now(), today())
    try {
      if (replaces !== undefined) linkReplacement(db, keys, replaces, id)
    } catch (error) {
      throw error instanceof UserError ? new UserError(`Not saved: ${error.message}`) : error
    }
    return { id, similar: similarTo(db, keys, getNote(db, id)) }
  })
}

const state = (forgotten: boolean): string => `n.forgotten_on IS ${forgotten ? 'NOT NULL' : 'NULL'}`

export const search = (db: DatabaseSync, keys: readonly string[], topic: string, forgotten = false): Found => {
  const query = matchAny(topic)
  if (!query) return { notes: [], total: 0 }
  const notes = db.prepare(`
    SELECT ${COLUMNS} FROM notes_index JOIN notes n ON n.rowid = notes_index.rowid
    WHERE notes_index MATCH ? AND n.project IN (${marks(keys)}) AND ${state(forgotten)}
    ORDER BY bm25(notes_index, 5, 3, 1)
  `).all(query, ...keys) as unknown as Note[]
  return { notes: notes.slice(0, SHOWN), total: notes.length }
}

export const latest = (db: DatabaseSync, keys: readonly string[], forgotten = false): Found => {
  const notes = db.prepare(`
    SELECT ${COLUMNS} FROM notes n WHERE project IN (${marks(keys)}) AND ${state(forgotten)} ORDER BY created DESC, rowid DESC
  `).all(...keys) as unknown as Note[]
  return { notes: notes.slice(0, SHOWN), total: notes.length }
}

export const replace = (db: DatabaseSync, keys: readonly string[], oldId: string, newId: string): void =>
  transaction(db, () => linkReplacement(db, keys, oldId, newId))

export const forget = (db: DatabaseSync, keys: readonly string[], id: string): void => {
  ownNote(db, keys, id)
  db.prepare('UPDATE notes SET forgotten_on = ? WHERE id = ? AND forgotten_on IS NULL').run(today(), id)
}

export const bringBack = (db: DatabaseSync, keys: readonly string[], id: string): void => {
  ownNote(db, keys, id)
  db.prepare('UPDATE notes SET replaced_by = NULL, forgotten_on = NULL, last_used = ? WHERE id = ?').run(today(), id)
}

export const deleteForever = (db: DatabaseSync, keys: readonly string[], id: string): void => {
  ownNote(db, keys, id)
  db.prepare('DELETE FROM notes WHERE id = ?').run(id)
}
