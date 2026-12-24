import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const FILE_MODES = { skip: process.platform === 'win32' && 'Windows has no Unix file modes' }
const START = '<!-- mem:start -->'

const project = () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'mem-home-')))
  const root = join(home, 'shop')
  mkdirSync(root)
  execFileSync('git', ['init', '-q'], { cwd: root })
  const { MEM_DB: _, ...rest } = process.env
  const mem = (args: string[], cwd = root, extra: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, ...args], { cwd, env: { ...rest, HOME: home, USERPROFILE: home, ...extra }, encoding: 'utf8' })
    return { code: r.status, out: r.stdout, err: r.stderr }
  }
  const file = (name: string) => join(root, name)
  const read = (name: string) => readFileSync(file(name), 'utf8')
  const write = (name: string, text: string) => writeFileSync(file(name), text)
  const blocks = (name: string) => read(name).split(START).length - 1
  return { home, root, mem, file, read, write, blocks }
}

test('a new project: AGENTS.md holds the block, CLAUDE.md imports it', () => {
  const { mem, read, blocks } = project()
  const r = mem(['setup'])
  assert.equal(r.code, 0, r.err)
  assert.equal(blocks('AGENTS.md'), 1)
  assert.match(read('AGENTS.md'), /mem search/)
  assert.match(read('AGENTS.md'), /Write notes and search topics in English/)
  assert.match(mem(['--help']).out, /Write notes and search topics in English/)
  assert.equal(read('CLAUDE.md'), '@AGENTS.md\n')
})

test('the block says that notes go into mem, not into the memory an agent brings along', () => {
  const { mem, read } = project()
  mem(['setup'])
  assert.match(read('AGENTS.md'), /not in your built-in memory/)
})

test('running it twice changes nothing, and an outdated block is updated in place', () => {
  const { mem, read, write } = project()
  write('AGENTS.md', '# Shop\n\nBefore.\n')
  mem(['setup'])
  const once = read('AGENTS.md')
  assert.ok(once.startsWith('# Shop\n\nBefore.\n'))
  assert.match(mem(['setup']).out, /already/)
  assert.equal(read('AGENTS.md'), once)
  write('AGENTS.md', once.replace('mem search', 'old command') + '\nAfter.\n')
  mem(['setup'])
  assert.equal(read('AGENTS.md'), `${once}\nAfter.\n`)
})

test('CLAUDE.md with its own rules gets the block too, unless it imports AGENTS.md', () => {
  const own = project()
  own.write('CLAUDE.md', '# Own rules\n')
  own.mem(['setup'])
  assert.equal(own.blocks('CLAUDE.md'), 1)

  const imports = project()
  imports.write('CLAUDE.md', '# Rules\n@AGENTS.md\n')
  imports.mem(['setup'])
  assert.equal(imports.read('CLAUDE.md'), '# Rules\n@AGENTS.md\n')
  assert.equal(imports.blocks('AGENTS.md'), 1)
})

test('one file under both names gets one block', () => {
  const { mem, write, file, blocks } = project()
  write('AGENTS.md', '# Shop\n')
  symlinkSync('AGENTS.md', file('CLAUDE.md'))
  mem(['setup'])
  assert.equal(blocks('AGENTS.md'), 1)
})

test('AGENTS.override.md gets the block, because Codex then ignores AGENTS.md', () => {
  const { mem, write, blocks } = project()
  write('AGENTS.override.md', '# Override\n')
  mem(['setup'])
  assert.equal(blocks('AGENTS.override.md'), 1)
  assert.equal(blocks('AGENTS.md'), 1)
})

test('remove restores the files exactly and deletes what setup created', () => {
  for (const before of ['# Shop\n\nRules.\n', '# No newline at the end', '# Windows\r\n\r\nRules.\r\n']) {
    const { mem, read, write, file } = project()
    write('AGENTS.md', before)
    mem(['setup'])
    if (before.includes('\r\n')) assert.doesNotMatch(read('AGENTS.md'), /[^\r]\n/)
    mem(['setup', '--remove'])
    assert.equal(read('AGENTS.md'), before)
    assert.ok(existsSync(file('CLAUDE.md')))
  }
  const { mem, file } = project()
  mem(['setup'])
  assert.equal(mem(['setup', '--remove']).code, 0)
  assert.ok(!existsSync(file('AGENTS.md')) && !existsSync(file('CLAUDE.md')))
  assert.match(mem(['setup', '--remove']).out, /Nothing to remove/)
})

test('a damaged block is reported and the file left alone', () => {
  const { mem, read, write } = project()
  const damaged = `# Shop\n${START}\nhalf a block\n\nMy own rules.\n`
  write('AGENTS.md', damaged)
  for (const args of [['setup'], ['setup', '--remove']]) {
    const r = mem(args)
    assert.equal(r.code, 1)
    assert.match(r.err, /AGENTS\.md/)
    assert.equal(read('AGENTS.md'), damaged)
  }
})

test('from a subfolder it sets up the whole project, in the home folder it refuses', () => {
  const { mem, root, home, blocks } = project()
  mkdirSync(join(root, 'src'))
  mem(['setup'], join(root, 'src'))
  assert.equal(blocks('AGENTS.md'), 1)
  const r = mem(['setup'], home)
  assert.equal(r.code, 1)
  assert.match(r.err, /project folder/)
  assert.ok(!existsSync(join(home, 'AGENTS.md')))
})

test('agent settings are printed while missing, never changed', () => {
  const { mem, home } = project()
  assert.doesNotMatch(mem(['setup']).out, /config\.toml|settings\.json/)
  mkdirSync(join(home, '.codex'))
  mkdirSync(join(home, '.claude'))
  const config = join(home, '.codex', 'config.toml')
  writeFileSync(config, 'model = "x"\n')
  const line = `writable_roots = [${JSON.stringify(join(home, '.mem'))}]`
  const { out } = mem(['setup'])
  assert.ok(out.includes(line))
  assert.match(out, /Bash\(mem:\*\)/)
  assert.equal(readFileSync(config, 'utf8'), 'model = "x"\n')
  writeFileSync(config, `[sandbox_workspace_write]\n${line}\n`)
  assert.doesNotMatch(mem(['setup']).out, /config\.toml/)
  assert.ok(existsSync(join(home, '.mem')))
})

test('a file longer than Codex reads is pointed out', () => {
  const { mem, read, write } = project()
  write('AGENTS.md', 'x'.repeat(33_000))
  assert.match(mem(['setup']).out, /32 KB/)
  const block = read('AGENTS.md').slice(33_000).trim()
  write('AGENTS.md', `${block}\n${'x'.repeat(33_000)}`)
  assert.doesNotMatch(mem(['setup']).out, /32 KB/)
})

test('a file that is not UTF-8 is left alone', () => {
  const { mem, file } = project()
  const latin1 = Buffer.from([0x47, 0x72, 0xfc, 0xdf, 0x65, 0x0a])
  writeFileSync(file('CLAUDE.md'), latin1)
  const r = mem(['setup'])
  assert.equal(r.code, 1)
  assert.match(r.err, /CLAUDE\.md is not UTF-8/)
  assert.deepEqual(readFileSync(file('CLAUDE.md')), latin1)
  assert.ok(!existsSync(file('AGENTS.md')))
})

test('a link to a missing file is reported, nothing is written through it', () => {
  for (const target of ['AGENTS.md', '../outside.md']) {
    const { mem, file } = project()
    symlinkSync(target, file('CLAUDE.md'))
    const r = mem(['setup'])
    assert.equal(r.code, 1)
    assert.match(r.err, /CLAUDE\.md is a link to a missing file/)
    assert.ok(!existsSync(file(target)))
  }
})

test('remove never leaves a broken link behind', () => {
  const { mem, write, file } = project()
  write('AGENTS.md', '')
  symlinkSync('AGENTS.md', file('CLAUDE.md'))
  mem(['setup'])
  mem(['setup', '--remove'])
  assert.ok(existsSync(file('CLAUDE.md')))
})

test('markers mentioned in a sentence are ordinary text', () => {
  const { mem, read, write } = project()
  const text = `Markers are \`${START}\` and \`<!-- mem:end -->\`.\n`
  write('AGENTS.md', text)
  assert.equal(mem(['setup']).code, 0)
  assert.ok(read('AGENTS.md').startsWith(text))
  mem(['setup', '--remove'])
  assert.equal(read('AGENTS.md'), text)
})

test('text added right after the block stays on its own line', () => {
  const { mem, read, write } = project()
  write('AGENTS.md', 'before')
  mem(['setup'])
  write('AGENTS.md', `${read('AGENTS.md')}after\n`)
  mem(['setup', '--remove'])
  assert.equal(read('AGENTS.md'), 'before\nafter\n')
})

test('only a real import counts as one', () => {
  for (const text of ['```\n@AGENTS.md\n```\n', 'Use `x @AGENTS.md` here.\n', '<!-- @AGENTS.md -->\n', '@AGENTS.md.bak\n']) {
    const { mem, write, blocks } = project()
    write('CLAUDE.md', text)
    mem(['setup'])
    assert.equal(blocks('CLAUDE.md'), 1, text)
  }
})

test('an import added later takes the second block out again', () => {
  const { mem, read, write } = project()
  write('CLAUDE.md', '# Own\n')
  mem(['setup'])
  write('CLAUDE.md', `@AGENTS.md\n${read('CLAUDE.md')}`)
  mem(['setup'])
  assert.equal(read('CLAUDE.md'), '@AGENTS.md\n# Own\n')
})

test('a file that cannot be written is named, with what was already changed', FILE_MODES, () => {
  const { mem, write, file } = project()
  write('CLAUDE.md', '# Own\n')
  chmodSync(file('CLAUDE.md'), 0o400)
  const r = mem(['setup'])
  assert.equal(r.code, 1)
  assert.match(r.err, /Could not write CLAUDE\.md.*Already changed: AGENTS\.md/)
})

test('settings already present in another form are recognised', () => {
  const { mem, home } = project()
  mkdirSync(join(home, '.claude'))
  const settings = join(home, '.claude', 'settings.json')
  writeFileSync(settings, '{"permissions":{"allow":["Bash(memcached:*)"]}}')
  assert.match(mem(['setup']).out, /Bash\(mem:\*\)/)
  writeFileSync(settings, '{"permissions":{"allow":["Bash(mem *)"]}}')
  assert.doesNotMatch(mem(['setup']).out, /settings\.json/)
})

test('a link that leads out of the project is refused and its target stays untouched', () => {
  const { home, mem, file } = project()
  writeFileSync(join(home, '.zshrc'), 'export FOO=1\n')
  symlinkSync(join(home, '.zshrc'), file('AGENTS.md'))
  for (const args of [['setup'], ['setup', '--remove']]) {
    const r = mem(args)
    assert.equal(r.code, 1)
    assert.match(r.err, /outside this project/)
  }
  assert.equal(readFileSync(join(home, '.zshrc'), 'utf8'), 'export FOO=1\n')
  assert.ok(!existsSync(file('CLAUDE.md')))
})

test('a file that cannot be read is named', FILE_MODES, () => {
  const { mem, write, file } = project()
  write('AGENTS.md', '# Shop\n')
  chmodSync(file('AGENTS.md'), 0o000)
  const r = mem(['setup'])
  chmodSync(file('AGENTS.md'), 0o600)
  assert.equal(r.code, 1)
  assert.match(r.err, /Could not read AGENTS\.md/)
})

test('a missing command is pointed out with the way to install it', () => {
  const { mem, home, root } = project()
  assert.match(mem(['setup'], root, { PATH: home, Path: home }).out, /github\.com\/mboss37\/nogoldfish#get-started/)
})

test('a Codex setting written the way it was printed is recognised', () => {
  const { mem, home } = project()
  mkdirSync(join(home, '.codex'))
  const { out } = mem(['setup'])
  const line = /writable_roots = .*/.exec(out)![0]
  writeFileSync(join(home, '.codex', 'config.toml'), `[sandbox_workspace_write]\n${line}\n`)
  assert.doesNotMatch(mem(['setup']).out, /writable_roots/)
})

test('a marker with more text on its line is not a block', () => {
  const { mem, read, write, blocks } = project()
  write('AGENTS.md', `${START} is how the block starts\n`)
  assert.equal(mem(['setup']).code, 0)
  assert.equal(blocks('AGENTS.md'), 2)
  mem(['setup', '--remove'])
  assert.equal(read('AGENTS.md'), `${START} is how the block starts\n`)
})

const NO_SCRIPT = { skip: process.platform === 'win32' && 'the start script is for macOS and Linux' }

/** A Node inside the home folder, where nvm, fnm, volta, asdf and mise keep theirs. */
const managedNode = () => {
  const p = project()
  const bin = join(p.home, ".nvm/it's v24/bin")
  mkdirSync(bin, { recursive: true })
  const node = join(bin, 'node')
  copyFileSync(process.execPath, node, constants.COPYFILE_FICLONE)
  const script = join(p.home, '.local/bin/mem')
  const run = (file: string, args: string[], PATH: string) => {
    const r = spawnSync(file, args, { cwd: p.root, env: { HOME: p.home, PATH, NODE_OPTIONS: process.env['NODE_OPTIONS'] ?? '' }, encoding: 'utf8' })
    return { code: r.status, out: r.stdout, err: r.stderr }
  }
  const setup = (PATH = '/usr/bin:/bin') => run(node, ['--disable-warning=ExperimentalWarning', CLI, 'setup'], PATH)
  return { ...p, node, script, run, setup }
}

test('Node from a version manager: setup writes a start script that works without Node on the PATH', NO_SCRIPT, () => {
  const { home, script, run, setup } = managedNode()
  const first = setup()
  assert.equal(first.code, 0, first.err)
  assert.ok(first.out.includes(script))
  assert.match(first.out, /export PATH="\$HOME\/\.local\/bin:\$PATH"/)
  assert.doesNotMatch(first.out, /get-started/)
  const help = run(script, ['--help'], '/usr/bin:/bin')
  assert.equal(help.code, 0, help.err)
  assert.match(help.out, /Project memory/)
  const again = setup(`${join(home, '.local/bin')}:/usr/bin:/bin`)
  assert.ok(!again.out.includes(script))
  assert.doesNotMatch(again.out, /export PATH/)
})

test('an outdated start script is renewed, one whose Node is gone says what to do', NO_SCRIPT, () => {
  const { node, script, run, setup } = managedNode()
  setup()
  const good = readFileSync(script, 'utf8')
  writeFileSync(script, good.replaceAll('v24', 'v22'))
  const broken = run(script, ['search'], '/usr/bin:/bin')
  assert.equal(broken.code, 127)
  assert.match(broken.err, /Delete .*\.local\/bin\/mem.*install nogoldfish again.*mem setup/)
  assert.ok(existsSync(node))
  setup()
  assert.equal(readFileSync(script, 'utf8'), good)
})

test('another program or a link named mem is left alone', NO_SCRIPT, () => {
  const other = managedNode()
  mkdirSync(join(other.home, '.local/bin'), { recursive: true })
  writeFileSync(other.script, '#!/bin/sh\necho other\n')
  assert.match(other.setup().out, /another program/)
  assert.equal(readFileSync(other.script, 'utf8'), '#!/bin/sh\necho other\n')

  const linked = managedNode()
  mkdirSync(join(linked.home, '.local/bin'), { recursive: true })
  const target = join(linked.home, 'cli.js')
  writeFileSync(target, '// nogoldfish\n')
  symlinkSync(target, linked.script)
  assert.match(linked.setup().out, /another program/)
  assert.equal(readFileSync(target, 'utf8'), '// nogoldfish\n')
})

test('a start script that cannot be written does not stop setup', NO_SCRIPT, () => {
  const { home, setup, blocks } = managedNode()
  writeFileSync(join(home, '.local'), '')
  const r = setup()
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /Could not write/)
  assert.equal(blocks('AGENTS.md'), 1)
})

test('Node installed for the whole system needs no start script', () => {
  const { mem, home } = project()
  mem(['setup'])
  assert.ok(!existsSync(join(home, '.local')))
})
