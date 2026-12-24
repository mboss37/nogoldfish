import { closeSync, mkdirSync, openSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const defaultPath = (): string => process.env['MEM_DB'] || join(homedir(), '.mem', 'notes.db')

const VERSION = 1

const SCHEMA = `
  CREATE TABLE notes (
    rowid INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    project TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    words TEXT NOT NULL,
    created TEXT NOT NULL,
    last_used TEXT NOT NULL,
    days_opened INTEGER NOT NULL DEFAULT 0,
    replaced_by TEXT REFERENCES notes(id) ON DELETE SET NULL,
    forgotten_on TEXT
  ) STRICT;
  CREATE TABLE projects (project TEXT PRIMARY KEY, last_used TEXT NOT NULL) STRICT;
  CREATE INDEX notes_by_project ON notes(project, created);
  CREATE INDEX notes_by_replacement ON notes(replaced_by);
  CREATE VIRTUAL TABLE notes_index USING fts5(
    title, words, text, content='notes', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2'
  );
  INSERT INTO notes_index(notes_index, rank) VALUES ('secure-delete', 1);
  CREATE TRIGGER notes_added AFTER INSERT ON notes BEGIN
    INSERT INTO notes_index(rowid, title, words, text) VALUES (new.rowid, new.title, new.words, new.text);
  END;
  CREATE TRIGGER notes_deleted AFTER DELETE ON notes BEGIN
    INSERT INTO notes_index(notes_index, rowid, title, words, text) VALUES ('delete', old.rowid, old.title, old.words, old.text);
  END;
  PRAGMA user_version = ${VERSION};
`

/** 0 means that the database is still empty. */
const version = (db: DatabaseSync): number => {
  const found = Number(db.prepare('PRAGMA user_version').get()?.['user_version'])
  if (found <= VERSION) return found
  throw new Error('These notes were saved by a newer version of mem. Update this one: npm install -g nogoldfish\n'
    + 'If this message stays, delete ~/.local/bin/mem, if it exists, and run: mem setup --global')
}

export const transaction = <T>(db: DatabaseSync, work: () => T): T => {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export const openForWriting = (path: string): DatabaseSync => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  closeSync(openSync(path, 'a', 0o600))
  const db = new DatabaseSync(path)
  // Not WAL: a sandboxed agent with read-only access must still be able to search.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON')
  transaction(db, () => {
    if (version(db) === 0) db.exec(SCHEMA)
  })
  return db
}

export const openForReading = (path: string): DatabaseSync | undefined => {
  try {
    closeSync(openSync(path, 'r'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const db = new DatabaseSync(path, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 5000')
  if (version(db) !== 0) return db
  db.close()
  return undefined
}
