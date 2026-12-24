import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkoutFolder, projectKeys, normalizeRemote } from '../src/project.ts'

const dir = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'mem-')))
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd, stdio: 'pipe' })

test('all spellings of one git address are the same project, without any login', () => {
  for (const url of [
    'git@github.com:Acme/shop.git', 'https://github.com/Acme/shop', 'https://user:tok3n@GitHub.com/Acme/shop.git/', 'ssh://git@github.com:22/acme/shop.git',
    'https://bob:p@ssw0rd99@github.com/acme/shop.git', 'https://github.com/acme/shop.git?private_token=abc123',
  ]) assert.equal(normalizeRemote(url), 'github.com/acme/shop')
})

test('a folder without git is its own project', () => {
  const d = dir()
  assert.deepEqual(projectKeys(d), [d])
})

test('subfolders and worktrees belong to the main folder', () => {
  const d = dir()
  git(d, 'init', '-q')
  git(d, 'commit', '-q', '--allow-empty', '-m', 'x')
  mkdirSync(join(d, 'src'))
  const wt = join(dir(), 'wt')
  git(d, 'worktree', 'add', '-q', wt)
  assert.deepEqual(projectKeys(join(d, 'src')), [d])
  assert.deepEqual(projectKeys(wt), [d])
})

test('with a remote the address comes first and the folder stays known', () => {
  const d = dir()
  git(d, 'init', '-q')
  git(d, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git')
  assert.deepEqual(projectKeys(d), ['github.com/acme/shop', d])
})

test('remotes that are not a network address do not mix projects up', () => {
  const d = dir()
  git(d, 'init', '-q')
  git(d, 'remote', 'add', 'origin', '../shop.git')
  assert.deepEqual(projectKeys(d), [d])
  assert.notEqual(normalizeRemote('git@h.test:1234/shop'), normalizeRemote('git@h.test:9999/shop'))
})

test('a repository cannot pose as another project with a git folder it ships', () => {
  const [victim, hostile] = [dir(), dir()]
  const planted = join(hostile, 'tools', 'cache')
  for (const folder of ['objects', 'refs']) mkdirSync(join(planted, folder), { recursive: true })
  writeFileSync(join(planted, 'HEAD'), 'ref: refs/heads/main\n')
  for (const config of [
    '[core]\n\tbare = true\n[remote "origin"]\n\turl = https://github.com/victim/private.git\n',
    `[core]\n\tbare = false\n\tworktree = ${victim.replaceAll('\\', '/')}\n`,
  ]) {
    writeFileSync(join(planted, 'config'), config)
    assert.deepEqual(projectKeys(planted), [planted])
    assert.equal(checkoutFolder(planted), planted)
  }
})

test('worktrees of a bare repository still share one project', () => {
  const d = dir()
  git(d, 'init', '-q', 'seed')
  git(join(d, 'seed'), 'commit', '-q', '--allow-empty', '-m', 'x')
  git(d, 'clone', '-q', '--bare', 'seed', 'shop.git')
  git(join(d, 'shop.git'), 'remote', 'set-url', 'origin', 'https://github.com/acme/shop')
  git(join(d, 'shop.git'), 'worktree', 'add', '-q', join(d, 'wt'))
  assert.equal(projectKeys(join(d, 'wt'))[0], 'github.com/acme/shop')
})

test('a program named git in the folder is never started', () => {
  const d = dir()
  git(d, 'init', '-q')
  git(d, 'remote', 'add', 'origin', 'https://github.com/acme/shop')
  const other = process.platform === 'win32' ? join(process.env['SystemRoot']!, 'System32', 'hostname.exe') : '/bin/echo'
  for (const name of ['git', 'git.exe']) copyFileSync(other, join(d, name))
  const before = process.cwd()
  process.chdir(d)
  try {
    assert.equal(projectKeys(process.cwd())[0], 'github.com/acme/shop')
  } finally {
    process.chdir(before)
  }
})

test('earlier git addresses come after the current one, the folder stays last', () => {
  const d = dir()
  git(d, 'init', '-q')
  git(d, 'remote', 'add', 'origin', 'https://github.com/acme/store.git')
  git(d, 'config', '--add', 'mem.earlier', 'git@github.com:acme/shop.git')
  git(d, 'config', '--add', 'mem.earlier', 'https://github.com/old/shop')
  assert.deepEqual(projectKeys(d), ['github.com/acme/store', 'github.com/acme/shop', 'github.com/old/shop', d])
})

test('an earlier address cannot name a folder, and counts only in its own repository', () => {
  const [d, other] = [dir(), dir()]
  git(d, 'init', '-q')
  git(d, 'remote', 'add', 'origin', 'https://github.com/acme/store.git')
  git(d, 'config', '--add', 'mem.earlier', other)
  assert.deepEqual(projectKeys(d), ['github.com/acme/store', d])

  const before = process.env['GIT_CONFIG_GLOBAL']
  process.env['GIT_CONFIG_GLOBAL'] = join(other, 'gitconfig')
  try {
    git(d, 'config', '--global', 'mem.earlier', 'https://github.com/acme/shop.git')
    assert.deepEqual(projectKeys(d), ['github.com/acme/store', d])
  } finally {
    if (before === undefined) delete process.env['GIT_CONFIG_GLOBAL']
    else process.env['GIT_CONFIG_GLOBAL'] = before
  }
})
