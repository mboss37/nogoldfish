import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './db.ts'

const SHORT_TERM_DAYS = 90
const LONG_TERM_DAYS = 365
const RECOVERABLE_DAYS = 30
const BREAK_DAYS = 30
const OPENED_DAYS_FOR_LONG_TERM = 3
export const FADING_KINDS: readonly string[] = ['idea', 'event']

export const today = (): string => new Date().toISOString().slice(0, 10)

const lastUse = (db: DatabaseSync, project: string): string | undefined =>
  db.prepare('SELECT last_used FROM projects WHERE project = ?').get(project)?.['last_used'] as string | undefined

/** A long break must not make the project forget: its dates move forward by the idle days. */
const skipBreak = (db: DatabaseSync, project: string, last: string, day: string): void => {
  const idle = (Date.parse(day) - Date.parse(last)) / 86_400_000 - 1
  if (idle <= BREAK_DAYS) return
  db.prepare(`
    UPDATE notes SET last_used = min(?, date(last_used, ?)), forgotten_on = min(?, date(forgotten_on, ?)) WHERE project = ?
  `).run(day, `+${idle} days`, day, `+${idle} days`, project)
}

/** The clock was ahead before, or is behind now: no date may lie in the future. */
const undoFutureDates = (db: DatabaseSync, project: string, day: string): void => {
  db.prepare('UPDATE notes SET last_used = min(last_used, ?), forgotten_on = min(forgotten_on, ?) WHERE project = ?').run(day, day, project)
}

const fade = (db: DatabaseSync, project: string, day: string): void => {
  db.prepare('DELETE FROM notes WHERE project = ? AND forgotten_on <= date(?, ?)').run(project, day, `-${RECOVERABLE_DAYS} days`)
  db.prepare(`
    UPDATE notes SET forgotten_on = ?
    WHERE project = ? AND forgotten_on IS NULL AND kind IN (${FADING_KINDS.map(k => `'${k}'`).join(', ')})
      AND last_used <= date(?, CASE WHEN days_opened < ${OPENED_DAYS_FOR_LONG_TERM} THEN '-${SHORT_TERM_DAYS} days' ELSE '-${LONG_TERM_DAYS} days' END)
  `).run(day, project, day)
}

/** Notes from before the project had a git address: under the folder alone, they would be lost when it moves. */
const moveToAddress = (db: DatabaseSync, keys: readonly string[]): void => {
  const [address, folder] = [keys[0]!, keys.at(-1)!]
  if (address === folder || !db.prepare('SELECT 1 FROM notes WHERE project = ? LIMIT 1').get(folder)) return
  db.prepare('UPDATE notes SET project = ? WHERE project = ?').run(address, folder)
}

/** Ages notes on the first use of a project each day. */
export const tidy = (db: DatabaseSync, keys: readonly string[]): void => {
  const day = today()
  for (const project of keys) {
    if (lastUse(db, project) === day) continue
    transaction(db, () => {
      const last = lastUse(db, project)
      if (last && last > day) undoFutureDates(db, project, day)
      else if (last) skipBreak(db, project, last, day)
      fade(db, project, day)
      db.prepare('INSERT INTO projects (project, last_used) VALUES (?, ?) ON CONFLICT DO UPDATE SET last_used = excluded.last_used').run(project, day)
    })
  }
  moveToAddress(db, keys)
}

export const recordUse = (db: DatabaseSync, id: string): void => {
  db.prepare('UPDATE notes SET last_used = ?, days_opened = days_opened + 1 WHERE id = ? AND last_used < ? AND forgotten_on IS NULL')
    .run(today(), id, today())
}
