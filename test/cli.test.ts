import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const FILE_MODES = { skip: process.platform === 'win32' && 'Windows has no Unix file modes' }
const NODE = ['--disable-warning=ExperimentalWarning', CLI]

const project = () => {
  const cwd = mkdtempSync(join(tmpdir(), 'mem-'))
  const env = { ...process.env, MEM_DB: join(cwd, 'db', 'notes.db') }
  const mem = (args: string[], input = '') => {
    const r = spawnSync(process.execPath, [...NODE, ...args], { cwd, env, input, encoding: 'utf8' })
    return { code: r.status, out: r.stdout, err: r.stderr }
  }
  const save = (title: string, words: string, ...more: string[]) => {
    const r = mem(['save', title, `Text of ${title}.`, '--kind', 'decision', '--words', words, ...more])
    assert.equal(r.code, 0, r.err)
    return { id: /Saved as (\w{5})/.exec(r.out)![1]!, out: r.out }
  }
  return { cwd, env, mem, save }
}

test('a changed decision: the tool shows the old note in full and how to replace it', () => {
  const { mem, save } = project()
  const a = save('Landing page in dark blue', 'homepage, colour')
  const b = save('Homepage is warm white', 'landing page, colour')
  assert.match(b.out, new RegExp(`${a.id}.*Landing page in dark blue\\nText of Landing page in dark blue\\.`))
  assert.ok(b.out.includes(`mem forget ${a.id} --replaced-by ${b.id}`))

  assert.equal(mem(['forget', a.id, '--replaced-by', b.id]).code, 0)
  const found = mem(['search', 'landing page colour'])
  assert.ok(found.out.includes(b.id) && !found.out.includes(a.id))

  const old = mem(['open', a.id])
  assert.ok(old.out.indexOf(b.id) >= 0 && old.out.indexOf('Homepage is warm white') < old.out.indexOf('dark blue'))
  assert.ok(old.out.includes('no longer valid'))
})

test('replacing in one step', () => {
  const { save, mem } = project()
  const a = save('Landing page in dark blue', 'homepage')
  const b = save('Homepage is warm white', 'landing page', '--replaces', a.id)
  assert.ok(b.out.includes(`replaces ${a.id}`))
  assert.ok(!mem(['search']).out.includes(a.id))
})

test('search ends with a clear statement that there is nothing else', () => {
  const { save, mem } = project()
  assert.match(mem(['search', 'x']).out, /No valid notes for the project /)
  save('Postgres for app data', 'database')
  assert.match(mem(['search', 'database']).out, /1 note matches\. There are no others/)
  assert.match(mem(['search', 'invoice']).out, /No note matches "invoice"/)
})

test('no notes: the answer names the folder searched, so a wrong folder is not read as "nothing was decided"', () => {
  const { cwd, mem } = project()
  const { out } = mem(['search', 'clock'])
  assert.ok(out.includes(realpathSync.native(cwd)), out)
  assert.match(out, /another project, search from its folder/)
})

test('text with backticks and quotes can come from stdin', () => {
  const { mem } = project()
  const text = 'Run `npm test` and say "done" for $5.'
  const id = /Saved as (\w{5})/.exec(mem(['save', 'How to test', '-', '--kind', 'how-to', '--words', 'Tests'], text).out)![1]!
  assert.ok(mem(['open', id]).out.includes(text))
})

test('forget, undo and delete for good', () => {
  const { save, mem } = project()
  const { id } = save('Postgres for app data', 'database')
  mem(['forget', id])
  assert.match(mem(['search', 'database']).out, /No valid notes/)
  mem(['forget', id, '--undo'])
  assert.ok(mem(['search', 'database']).out.includes(id))
  assert.equal(mem(['forget', id, '--replaced-by', '']).code, 1)
  assert.ok(mem(['search', 'database']).out.includes(id))
  mem(['forget', id, '--forever'])
  assert.match(mem(['open', id]).err, /No note with the id/)
})

test('mistakes get one clear sentence and exit code 1', () => {
  const { mem, save } = project()
  const { id } = save('Postgres for app data', 'database')
  for (const [args, expected] of [
    [['save', 'T', 'X', '--words', 'w'], /kind is missing/],
    [['save', 'T', 'X', '--kind', 'idea'], /words is missing|words are missing/],
    [['open', 'zzzzz'], /No note with the id zzzzz/],
    [['open'], /id is missing/],
    [['forget', id, '--undo', '--forever'], /only one of/],
    [['search', 'x', '--limit', '3'], /limit/],
    [['remember'], /Unknown command/],
    [['save', 'Unquoted', 'We', 'use', 'Postgres', '--kind', 'idea', '--words', 'w'], /quotes/],
    [['open', id, 'zzzzz'], /quotes|one id/],
    [['save', 'T', '- one item', '--kind', 'idea', '--words', 'w'], /stdin/],
    [['save', 'T', 'X', '--kind', 'idea', '--words', 'w', '--replaces', ''], /replaces is empty/],
    [['forget', id, '--replaced-by', ''], /replaced-by is empty/],
  ] as const) {
    const r = mem([...args])
    assert.equal(r.code, 1, args.join(' '))
    assert.match(r.err, expected)
    assert.doesNotMatch(r.err, /\n\s+at /)
  }
})

test('without write access search still works and save explains itself', FILE_MODES, () => {
  const { cwd, save, mem } = project()
  const { id } = save('Postgres for app data', 'database')
  chmodSync(join(cwd, 'db', 'notes.db'), 0o400)
  chmodSync(join(cwd, 'db'), 0o500)
  assert.ok(mem(['search', 'database']).out.includes(id))
  assert.match(mem(['open', id]).out, /Text of Postgres/)
  const r = mem(['save', 'T', 'X', '--kind', 'idea', '--words', 'w'])
  chmodSync(join(cwd, 'db'), 0o700)
  assert.equal(r.code, 1)
  assert.match(r.err, /Not saved: no write access to .*notes\.db/)
})

test('commands tidy up first, and only opening counts as use', () => {
  const { env, save, mem } = project()
  const [a, b] = [save('Loyalty points', 'rewards'), save('Gift cards', 'vouchers')]
  const db = new DatabaseSync(env.MEM_DB)
  const row = (id: string) => db.prepare('SELECT days_opened, forgotten_on FROM notes WHERE id = ?').get(id)!
  db.exec("UPDATE notes SET kind = 'idea', last_used = date('now', '-89 days'); UPDATE projects SET last_used = date('now', '-1 day')")
  mem(['search', 'rewards'])
  assert.equal(row(a.id)['days_opened'], 0)
  mem(['open', a.id])
  mem(['open', a.id])
  assert.equal(row(a.id)['days_opened'], 1)
  db.exec("UPDATE notes SET last_used = date(last_used, '-1 day'); UPDATE projects SET last_used = date('now', '-1 day')")
  const found = mem(['search']).out
  assert.ok(found.includes(a.id) && !found.includes(b.id))
  assert.match(mem(['open', b.id]).out, new RegExp(`forgotten[^]*mem forget ${b.id} --undo`))
  db.close()
})

test('an outdated note is never recommended when its replacement is forgotten too', () => {
  const { save, mem } = project()
  const a = save('Landing page in dark blue', 'homepage')
  const b = save('Homepage is warm white', 'landing page', '--replaces', a.id)
  mem(['forget', b.id])
  const { out } = mem(['open', a.id])
  assert.ok(out.includes(`mem open ${b.id}`))
  assert.ok(!out.includes(`mem forget ${a.id} --undo`))
  assert.match(mem(['search']).out, /No valid notes for the project /)
})

test('search --forgotten finds only what is no longer valid, and says why', () => {
  const { save, mem } = project()
  assert.match(mem(['search', '--forgotten']).out, /No forgotten notes for the project /)
  const a = save('Landing page in dark blue', 'homepage')
  const b = save('Homepage is warm white', 'landing page', '--replaces', a.id)
  const c = save('Homepage chat bubble', 'support')
  mem(['forget', c.id])
  for (const args of [['search', 'homepage', '--forgotten'], ['search', '--forgotten']]) {
    const { out } = mem(args)
    assert.match(out, new RegExp(`${a.id}.*\\(replaced by ${b.id}\\)`))
    assert.match(out, new RegExp(`${c.id}.*\\(forgotten on \\d{4}-\\d\\d-\\d\\d\\)`))
    assert.match(out, /no longer valid/)
    assert.ok(!out.includes('Homepage is warm white'))
  }
  assert.match(mem(['search', 'invoice', '--forgotten']).out, /No forgotten note matches "invoice"/)
  const normal = mem(['search', 'homepage']).out
  assert.ok(normal.includes(b.id) && !normal.includes(a.id) && !normal.includes(c.id))
})

test('storage that cannot be read is never reported as empty', FILE_MODES, () => {
  const { cwd, save, mem } = project()
  save('Postgres for app data', 'database')
  chmodSync(join(cwd, 'db'), 0o000)
  const results = [mem(['search', 'database']), mem(['open', 'zzzzz'])]
  chmodSync(join(cwd, 'db'), 0o700)
  chmodSync(join(cwd, 'db', 'notes.db'), 0o000)
  results.push(mem(['search']))
  for (const r of results) {
    assert.equal(r.code, 1)
    assert.match(r.err, /Cannot read .*notes\.db/)
  }
})

test('ten agents saving at once all succeed, also on the very first use', async () => {
  const { cwd, env, mem } = project()
  const codes = await Promise.all(Array.from({ length: 10 }, (_, i) => new Promise(done =>
    spawn(process.execPath, [...NODE, 'save', `Note ${i}`, 'X', '--kind', 'idea', '--words', 'parallel'], { cwd, env }).on('close', done))))
  assert.deepEqual(codes, Array(10).fill(0))
  assert.match(mem(['search', 'parallel']).out, /10 notes match/)
})

test('help explains the kinds', () => {
  const { mem } = project()
  for (const args of [[], ['--help'], ['save', '--help']]) {
    const r = mem(args)
    assert.equal(r.code, 0)
    assert.match(r.out, /idea, event, decision, rule, how-to/)
  }
})

test('a text that looks like the help option is saved, not swallowed', () => {
  const { mem } = project()
  assert.match(mem(['save', 'Short flag', '-', '--kind', 'rule', '--words', 'flag'], '-h').out, /Saved as/)
  const r = mem(['save', 'Help option', '-h', '--kind', 'rule', '--words', 'flag'])
  assert.equal(r.code, 1)
  assert.match(r.err, /stdin/)
})

test('a note of another project is out of reach from the terminal too', () => {
  const [mine, other] = [project(), project()]
  const { id } = mine.save('Postgres for app data', 'database')
  const env = { ...process.env, MEM_DB: mine.env.MEM_DB }
  for (const args of [['open', id], ['forget', id], ['forget', id, '--undo'], ['forget', id, '--forever']]) {
    const r = spawnSync(process.execPath, [...NODE, ...args], { cwd: other.cwd, env, encoding: 'utf8' })
    assert.equal(r.status, 1)
    assert.match(r.stderr, /another project/)
  }
  assert.match(mine.mem(['open', id]).out, /Text of Postgres/)
})

test('opening an outdated note counts as use of the current one', () => {
  const { env, save, mem } = project()
  const a = save('Landing page in dark blue', 'homepage')
  const b = save('Homepage is warm white', 'landing page', '--replaces', a.id)
  const db = new DatabaseSync(env.MEM_DB)
  db.exec("UPDATE notes SET last_used = date('now', '-5 days'), days_opened = 0")
  mem(['open', a.id])
  assert.deepEqual([a, b].map(n => db.prepare('SELECT days_opened FROM notes WHERE id = ?').get(n.id)!['days_opened']), [0, 1])
  db.close()
})

test('notes from before the git address are still found after the folder was renamed', () => {
  const parent = mkdtempSync(join(tmpdir(), 'mem-'))
  const [before, after] = [join(parent, 'shop'), join(parent, 'store')]
  const run = (cwd: string, command: string, ...args: string[]) => {
    const r = spawnSync(command, args, { cwd, env: { ...process.env, MEM_DB: join(parent, 'notes.db') }, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout
  }
  const mem = (cwd: string, ...args: string[]) => run(cwd, process.execPath, ...NODE, ...args)
  mkdirSync(before)
  run(before, 'git', 'init', '-q')
  mem(before, 'save', 'Early', 'Text.', '--kind', 'decision', '--words', 'first')
  run(before, 'git', 'remote', 'add', 'origin', 'https://github.com/acme/shop.git')
  mem(before, 'save', 'Late', 'Other text.', '--kind', 'decision', '--words', 'second')
  renameSync(before, after)
  const found = mem(after, 'search')
  assert.ok(found.includes('Early') && found.includes('Late'), found)
})

test('a database from a newer version is left alone, and every command says how to update', () => {
  const { cwd, env, mem, save } = project()
  Object.assign(env, { HOME: cwd, USERPROFILE: cwd })
  const { id } = save('Postgres for app data', 'database')
  const db = new DatabaseSync(env.MEM_DB)
  db.exec('PRAGMA user_version = 2')
  db.close()
  const before = readFileSync(env.MEM_DB)
  const commands = [
    ['search'], ['search', 'database'], ['open', id], ['forget', id], ['setup'],
    ['save', 'Title', 'Text', '--kind', 'rule', '--words', 'other'],
  ]
  for (const command of commands) {
    const r = mem(command)
    assert.equal(r.code, 1, command.join(' '))
    assert.match(r.err, /newer version of mem.*npm install -g nogoldfish/)
    assert.equal(r.out, '')
  }
  assert.deepEqual(readFileSync(env.MEM_DB), before)
})

test('after the git address changed, the answer says how to find the notes again', () => {
  const { cwd, mem, save } = project()
  const git = (...args: string[]) => assert.equal(spawnSync('git', args, { cwd }).status, 0)
  git('init', '-q')
  assert.ok(!mem(['search']).out.includes('mem.earlier'))
  git('remote', 'add', 'origin', 'https://github.com/acme/shop.git')
  const old = save('Postgres for app data', 'database')
  git('remote', 'set-url', 'origin', 'https://github.com/acme/store.git')
  assert.match(mem(['search']).out, /git config --add mem\.earlier <old address>/)

  git('config', '--add', 'mem.earlier', 'https://github.com/acme/shop.git')
  const now = save('Postgres 18 for app data', 'database', '--replaces', old.id)
  const found = mem(['search', 'database']).out
  assert.ok(found.includes(now.id) && !found.includes(old.id), found)
})

test('search shows when each note was saved, and that the newer one counts', () => {
  const { env, mem, save } = project()
  Object.assign(env, { TZ: 'Europe/Zurich' })
  const [old, now] = [save('Landing page in dark blue', 'homepage colour'), save('Homepage is warm white', 'landing page colour')]
  const db = new DatabaseSync(env.MEM_DB)
  db.prepare('UPDATE notes SET created = ? WHERE id = ?').run('2026-01-05T08:30:00.000Z', old.id)
  db.prepare('UPDATE notes SET created = ? WHERE id = ?').run('2026-01-05T14:05:00.000Z', now.id)
  db.close()
  const both = mem(['search', 'landing page colour']).out
  assert.ok(both.includes(`${old.id}  [decision] Landing page in dark blue (saved 2026-01-05 09:30)`), both)
  assert.ok(both.includes(`${now.id}  [decision] Homepage is warm white (saved 2026-01-05 15:05)`), both)
  assert.match(both, /If two of them disagree, the newer one counts\. Replace the older one: mem forget <old id> --replaced-by <new id>/)

  assert.equal(mem(['forget', old.id, '--replaced-by', now.id]).code, 0)
  assert.ok(!mem(['search', 'landing page colour']).out.includes('disagree'))
  assert.ok(!mem(['search', '--forgotten', 'landing page colour']).out.includes('disagree'))
})

test('when a replacement fails, the answer says that the new note is not saved', () => {
  const { mem, save } = project()
  save('Postgres for app data', 'database')
  const r = mem(['save', 'Green buttons', 'Contrast.', '--kind', 'decision', '--words', 'cta', '--replaces', 'zzzzz'])
  assert.equal(r.code, 1)
  assert.match(r.err, /^Not saved: No note with the id zzzzz\./)
  assert.match(mem(['search', 'buttons']).out, /No note matches/)
})
