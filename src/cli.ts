#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { defaultPath, openForReading, openForWriting } from './db.ts'
import { recordUse, tidy } from './lifetime.ts'
import {
  bringBack, currentVersion, deleteForever, forget, KINDS, latest, ownNote, replace, save, search, UserError,
  type Found, type Kind, type Note,
} from './notes.ts'
import { checkoutFolder, projectKeys } from './project.ts'
import { removeGlobal, removeSetup, setup, setupGlobal } from './setup.ts'

const HELP = `Project memory. Remembers what was decided last.

  mem search "<topic>"     find notes; without a topic: the latest notes
                           --forgotten: only notes that are no longer valid
  mem open <id>            read a note
  mem save "<title>" "<text>" --kind <kind> --words "<other words>" [--replaces <id>]
  mem forget <id>          [--replaced-by <id> | --undo | --forever]
  mem setup                tell the agents in this project about the memory (undo: --remove)
                           --global: in all your projects at once

  kind    ${KINDS.join(', ')}
          Must it still hold in a year? Then it is a decision, rule or how-to. Otherwise an idea or event.
  words   a few different words for the same subject, so the note is found later
  text    use - to read it from stdin

Ideas and events fade when nobody opens them for 90 days. Decisions, rules and how-tos stay until replaced.
A forgotten note can be brought back for 30 days.

Write notes and search topics in English, so every note is found again.
Save what the code cannot show: decisions, reasons, rules, ideas. Do not save what you just built.
`

const OPTIONS = {
  save: { kind: { type: 'string' }, words: { type: 'string' }, replaces: { type: 'string' } },
  search: { forgotten: { type: 'boolean' } },
  open: {},
  forget: { 'replaced-by': { type: 'string' }, undo: { type: 'boolean' }, forever: { type: 'boolean' } },
  setup: { global: { type: 'boolean' }, remove: { type: 'boolean' } },
} as const

type Command = keyof typeof OPTIONS
type Values = Readonly<Record<string, string | boolean | undefined>>

const heading = (n: Note): string => `${n.id}  [${n.kind}] ${n.title}`
const full = (n: Note): string => `${heading(n)}\n${n.text}`
const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ')
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}
const FILE_NO_ACCESS = new Set(['EACCES', 'EPERM', 'EROFS'])
const SQLITE_BUSY = 5
const SQLITE_NO_ACCESS = new Set([3, 8, 14]) // PERM, READONLY, CANTOPEN
const sqliteCode = (error: unknown): number => ((error as { errcode?: number }).errcode ?? 0) & 0xff
const isBusy = (error: unknown): boolean => sqliteCode(error) === SQLITE_BUSY
const isNoAccess = (error: unknown): boolean =>
  FILE_NO_ACCESS.has((error as { code?: string }).code ?? '') || SQLITE_NO_ACCESS.has(sqliteCode(error))

const ending = (n: Note): string => n.replacedBy ? ` (replaced by ${n.replacedBy})` : n.forgottenOn ? ` (forgotten on ${n.forgottenOn})` : ''
const savedAt = (n: Note): string => new Date(n.created).toLocaleString('sv').slice(0, 16)
const list = (notes: readonly Note[]): string => notes.map(n => `${heading(n)} (saved ${savedAt(n)})${ending(n)}\n       ${oneLine(n.text)}`).join('\n')

const required = (value: string | undefined, name: string): string => {
  if (!value?.trim()) throw new UserError(`The ${name} is missing. See: mem --help`)
  return value
}

const optional = (values: Values, name: string): string | undefined => {
  const value = values[name] as string | undefined
  if (value !== undefined && !value.trim()) throw new UserError(`--${name} is empty.`)
  return value
}

const atMost = (args: readonly string[], count: number, what: string): void => {
  if (args.length > count) throw new UserError(`Expected ${what}, but got more. Put each text in quotes.`)
}

const listing = ({ notes, total }: Found, summary: string): string =>
  `${list(notes)}\n\n${summary}${total > notes.length ? ` The first ${notes.length} are shown; use a more specific topic for the rest.` : ''} Read one with: mem open <id>`

const openTidy = (keys: readonly string[]): DatabaseSync => {
  const db = openForWriting(defaultPath())
  tidy(db, keys)
  return db
}

/** Tidying and counting are skipped when a sandbox allows reading only. */
const whenWritable = (work: () => void): void => {
  try {
    work()
  } catch (error) {
    if (!isNoAccess(error) && !isBusy(error)) throw error
  }
}

const openTidyForReading = (keys: readonly string[]): DatabaseSync | undefined => {
  const existing = openForReading(defaultPath())
  if (!existing) return undefined
  existing.close()
  whenWritable(() => openTidy(keys).close())
  return openForReading(defaultPath())
}

const runSearch = (args: readonly string[], values: Values): string => {
  const forgotten = Boolean(values['forgotten'])
  const which = forgotten ? 'forgotten' : 'valid'
  const keys = projectKeys(process.cwd())
  const db = openTidyForReading(keys)
  const topic = args.join(' ')
  const all = db ? latest(db, keys, forgotten) : { notes: [], total: 0 }
  if (!db || !all.total) {
    const moved = keys.length > 1 ? ' If its git address has changed, name the old one once: git config --add mem.earlier <old address>' : ''
    return `No ${which} notes for the project ${keys.at(-1)}. Notes belong to one project: if you work on another project, search from its folder.${moved}`
  }
  const warning = forgotten ? 'These notes are no longer valid. ' : ''
  if (!topic.trim()) return listing(all, `${warning}Latest ${which} notes, ${all.total} in this project.`)
  const found = search(db, keys, topic, forgotten)
  if (!found.total && forgotten) return `No forgotten note matches "${topic}".`
  if (!found.total) return `No note matches "${topic}". Titles of the latest notes: mem search`
  const count = found.total === 1 ? '1 note matches.' : `${found.total} notes match.`
  const newer = found.total > 1 && !forgotten
    ? '\nIf two of them disagree, the newer one counts. Replace the older one: mem forget <old id> --replaced-by <new id>' : ''
  return listing(found, warning + (found.total > found.notes.length ? count : `${count} There are no others.`)) + newer
}

const runOpen = (args: readonly string[]): string => {
  atMost(args, 1, 'one id')
  const wanted = required(args[0], 'id')
  const keys = projectKeys(process.cwd())
  const db = openTidyForReading(keys)
  if (!db) throw new UserError(`No note with the id ${wanted}.`)
  const note = ownNote(db, keys, wanted)
  const current = currentVersion(db, note)
  whenWritable(() => recordUse(openForWriting(defaultPath()), (current ?? note).id))
  if (current) return `${note.id} was replaced. Current version:\n\n${full(current)}\n\nOld version, no longer valid:\n\n${full(note)}`
  if (note.replacedBy) return `This note is no longer valid: ${note.replacedBy} replaced it and is forgotten as well. Read that one with: mem open ${note.replacedBy}\n\n${full(note)}`
  if (note.forgottenOn) return `This note is forgotten and no longer valid.\n\n${full(note)}\n\nIt will be deleted 30 days after it was forgotten. Bring it back with: mem forget ${note.id} --undo`
  return `${full(note)}\n\nSaved ${note.created.slice(0, 10)}. Other words: ${note.words}`
}

const runSave = (args: readonly string[], values: Values): string => {
  atMost(args, 2, 'a title and a text')
  const [title, text] = args
  const note = {
    title: required(title, 'title'),
    text: required(text === '-' ? readFileSync(0, 'utf8') : text, 'text'),
    kind: required(values['kind'] as string | undefined, 'kind') as Kind,
    words: required(values['words'] as string | undefined, 'words'),
  }
  const replaces = optional(values, 'replaces')
  const keys = projectKeys(process.cwd())
  const { id, similar } = save(openTidy(keys), keys, note, replaces)
  const saved = `Saved as ${id}.${replaces ? ` It replaces ${replaces}.` : ''}`
  if (!similar.length) return saved
  return `${saved}\n\nSimilar notes that are still valid:\n\n${similar.map(full).join('\n\n')}\n\n` +
    `If ${id} changes or contradicts one of them, replace the old one now:\n` +
    similar.map(n => `  mem forget ${n.id} --replaced-by ${id}`).join('\n')
}

const runForget = (args: readonly string[], values: Values): string => {
  atMost(args, 1, 'one id')
  const wanted = required(args[0], 'id')
  const by = optional(values, 'replaced-by')
  if (Object.values(values).filter(Boolean).length > 1) throw new UserError('Use only one of --replaced-by, --undo and --forever.')
  const keys = projectKeys(process.cwd())
  const db = openTidy(keys)
  if (by) {
    replace(db, keys, wanted, by)
    return `${wanted} is replaced by ${by}. Undo with: mem forget ${wanted} --undo`
  }
  if (values['undo']) {
    bringBack(db, keys, wanted)
    return `${wanted} is valid again.`
  }
  if (values['forever']) {
    deleteForever(db, keys, wanted)
    return `${wanted} is deleted for good.`
  }
  forget(db, keys, wanted)
  return `${wanted} is forgotten. Undo with: mem forget ${wanted} --undo`
}

const runSetup = (args: readonly string[], values: Values): string => {
  atMost(args, 0, 'no text')
  const everywhere = Boolean(values['global'])
  if (values['remove']) return everywhere ? removeGlobal() : removeSetup(checkoutFolder(process.cwd()))
  openForWriting(defaultPath()).close()
  return everywhere ? setupGlobal(defaultPath()) : setup(checkoutFolder(process.cwd()), defaultPath())
}

const RUN: Readonly<Record<Command, (args: readonly string[], values: Values) => string>> = {
  save: runSave, search: runSearch, open: runOpen, forget: runForget, setup: runSetup,
}

const explain = (error: unknown, command: string | undefined): string => {
  const { code, message } = error as { code?: string; message: string }
  const reading = command === 'search' || command === 'open'
  if (isNoAccess(error)) {
    const what = reading ? `Cannot read ${defaultPath()}, so there may be notes you do not see.` : `Not saved: no write access to ${defaultPath()}.`
    return `${what} If you run in a sandbox, ask for permission to run this command outside it.`
  }
  if (isBusy(error)) return `${reading ? 'Cannot read' : 'Not saved'}: another agent is using the memory. Try again.`
  if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') return `${message}\nIf a text starts with "-", pass - as the text and send it through stdin.`
  return message
}

const main = (argv: readonly string[]): void => {
  const [command, ...rest] = argv
  if (!command || argv.slice(0, 2).some(a => a === '--help' || a === '-h')) {
    console.log(HELP)
    return
  }
  if (!Object.hasOwn(OPTIONS, command)) throw new UserError(`Unknown command "${command}". See: mem --help`)
  const { positionals, values } = parseArgs({ args: rest, options: OPTIONS[command as Command], allowPositionals: true })
  console.log(RUN[command as Command](positionals, values as Values))
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(explain(error, process.argv[2]))
  process.exitCode = 1
}
