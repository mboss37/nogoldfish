import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const FILE_MODES = { skip: process.platform === 'win32' && 'Windows has no Unix file modes' }
const START = '<!-- mem:start -->'

const project = () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'mem-home-')))
  const root = join(home, 'shop')
  mkdirSync(root)
  execFileSync('git', ['init', '-q'], { cwd: root })
  const { MEM_DB: _, CLAUDE_CONFIG_DIR: _1, CODEX_HOME: _2, GROK_HOME: _3, COPILOT_HOME: _4, ...rest } = process.env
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

test('the block asks for a search before answering a question too, not only before changing code', () => {
  const { mem, read } = project()
  mem(['setup'])
  assert.match(read('AGENTS.md'), /Before you answer a question, give advice, plan, debug or change code: `mem search/)
  assert.match(read('AGENTS.md'), /again for each new topic in a session/)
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

/** nogoldfish installed with npm for a second Node, the one now on the PATH. */
const secondNode = (home: string, installed: Date) => {
  const folder = join(home, '.nvm/v26 new')
  const cli = join(folder, 'lib/node_modules/nogoldfish/dist/cli.js')
  mkdirSync(join(folder, 'bin'), { recursive: true })
  mkdirSync(dirname(cli), { recursive: true })
  copyFileSync(process.execPath, join(folder, 'bin/node'), constants.COPYFILE_FICLONE)
  writeFileSync(cli, 'console.log("second", ...process.argv.slice(2))\n')
  utimesSync(cli, installed, installed)
  return `${join(folder, 'bin')}:/usr/bin:/bin`
}

test('after a switch to another Node, the start script runs the version installed last', NO_SCRIPT, () => {
  const updated = managedNode()
  updated.setup()
  const later = secondNode(updated.home, new Date(Date.now() + 60_000))
  assert.equal(updated.run(updated.script, ['search', 'two words'], later).out, 'second search two words\n')
  assert.match(updated.run(updated.script, ['--help'], '/usr/bin:/bin').out, /Project memory/)

  const older = managedNode()
  older.setup()
  const earlier = secondNode(older.home, new Date(0))
  assert.match(older.run(older.script, ['--help'], earlier).out, /Project memory/)
})

test('when the Node of the start script is gone, the one on the PATH takes over', NO_SCRIPT, () => {
  const { home, script, run, setup } = managedNode()
  setup()
  writeFileSync(script, readFileSync(script, 'utf8').replaceAll('v24', 'v22'))
  assert.equal(run(script, ['search'], secondNode(home, new Date(0))).out, 'second search\n')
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

const GLOBAL_FILES = ['.claude/CLAUDE.md', '.codex/AGENTS.md', '.gemini/GEMINI.md', '.cursor/rules/mem.mdc', '.copilot/copilot-instructions.md']

const withAgents = (folders = ['.claude', '.codex', '.gemini', '.grok', '.copilot']) => {
  const p = project()
  folders.forEach(folder => mkdirSync(join(p.home, folder)))
  const inHome = (name: string) => join(p.home, name)
  const readHome = (name: string) => readFileSync(inHome(name), 'utf8')
  const writeHome = (name: string, text: string) => writeFileSync(inHome(name), text)
  const homeBlocks = (name: string) => readHome(name).split(START).length - 1
  return { ...p, inHome, readHome, writeHome, homeBlocks }
}

test('--global sets up every installed agent once, from any folder, and leaves the project alone', () => {
  const { mem, home, file, readHome, homeBlocks, inHome } = withAgents()
  const r = mem(['setup', '--global'], home)
  assert.equal(r.code, 0, r.err)
  for (const name of GLOBAL_FILES) {
    assert.equal(homeBlocks(name), 1, name)
    assert.ok(r.out.includes(`~/${name}`), name)
  }
  assert.ok(readHome('.cursor/rules/mem.mdc').startsWith('---\nalwaysApply: true\n---\n'))
  assert.ok(!existsSync(inHome('.grok/AGENTS.md')))
  assert.match(mem(['setup', '--global']).out, /already in place/)
  assert.ok(!existsSync(file('AGENTS.md')) && !existsSync(file('CLAUDE.md')))
})

test('--global updates an outdated block in place', () => {
  const { mem, readHome, writeHome } = withAgents(['.claude'])
  writeHome('.claude/CLAUDE.md', '# Mine\n')
  mem(['setup', '--global'])
  const once = readHome('.claude/CLAUDE.md')
  assert.ok(once.startsWith('# Mine\n') && once.includes(START))
  writeHome('.claude/CLAUDE.md', once.replace('mem search', 'old command') + '\nAfter.\n')
  mem(['setup', '--global'])
  assert.equal(readHome('.claude/CLAUDE.md'), `${once}\nAfter.\n`)
})

test('--global skips agents that are not installed, and says so when there is none', () => {
  const some = withAgents(['.codex'])
  assert.equal(some.mem(['setup', '--global']).code, 0)
  for (const folder of ['.claude', '.gemini', '.cursor', '.copilot']) assert.ok(!existsSync(some.inHome(folder)), folder)

  const none = withAgents([])
  const r = none.mem(['setup', '--global'])
  assert.equal(r.code, 1)
  assert.match(r.err, /No supported agent found/)
})

test('--global finds the Grok Build app without its terminal program', () => {
  const { mem, homeBlocks } = withAgents(['.cursor'])
  assert.equal(mem(['setup', '--global']).code, 0)
  assert.equal(homeBlocks('.cursor/rules/mem.mdc'), 1)
})

test('--global respects moved agent folders', () => {
  const { mem, home, root, homeBlocks, inHome } = withAgents(['.claude', '.codex', '.copilot', 'c1', 'c2', 'c3', 'c4'])
  const moved = { CLAUDE_CONFIG_DIR: join(home, 'c1'), CODEX_HOME: join(home, 'c2'), COPILOT_HOME: join(home, 'c3'), GROK_HOME: join(home, 'c4') }
  const { out } = mem(['setup', '--global'], root, moved)
  for (const name of ['c1/CLAUDE.md', 'c2/AGENTS.md', 'c3/copilot-instructions.md', '.cursor/rules/mem.mdc']) assert.equal(homeBlocks(name), 1, name)
  for (const name of ['.claude/CLAUDE.md', '.codex/AGENTS.md', '.copilot/copilot-instructions.md']) assert.ok(!existsSync(inHome(name)), name)
  for (const name of ['~/c1/settings.json', '~/c2/config.toml', '~/c4/config.toml']) assert.ok(out.includes(name), name)
})

test('--global: a filled Codex override gets the block too, an empty one is ignored', () => {
  const { mem, writeHome, readHome, homeBlocks } = withAgents(['.codex'])
  writeHome('.codex/AGENTS.override.md', '')
  mem(['setup', '--global'])
  assert.equal(readHome('.codex/AGENTS.override.md'), '')
  writeHome('.codex/AGENTS.override.md', '# Override\n')
  mem(['setup', '--global'])
  assert.equal(homeBlocks('.codex/AGENTS.override.md'), 1)
})

test('--global follows links into a dotfiles folder and keeps them', () => {
  const { mem, inHome, readHome, writeHome, homeBlocks } = withAgents(['.claude', 'dotfiles'])
  writeHome('dotfiles/claude.md', '')
  symlinkSync(inHome('dotfiles/claude.md'), inHome('.claude/CLAUDE.md'))
  assert.equal(mem(['setup', '--global']).code, 0)
  assert.equal(homeBlocks('dotfiles/claude.md'), 1)
  mem(['setup', '--global', '--remove'])
  assert.equal(readHome('dotfiles/claude.md'), '')
  assert.ok(lstatSync(inHome('.claude/CLAUDE.md')).isSymbolicLink())
})

test('--global changes nothing when one file is damaged, and names it', () => {
  const { mem, writeHome, inHome } = withAgents()
  writeHome('.copilot/copilot-instructions.md', `${START}\nhalf a block\n`)
  for (const args of [['setup', '--global'], ['setup', '--global', '--remove']]) {
    const r = mem(args)
    assert.equal(r.code, 1)
    assert.match(r.err, /~\/\.copilot\/copilot-instructions\.md is damaged/)
    assert.ok(!existsSync(inHome('.claude/CLAUDE.md')))
  }
})

test('--global --remove restores files exactly, deletes what setup created, keeps notes and projects', () => {
  const { mem, home, inHome, readHome, writeHome, blocks } = withAgents()
  const before = '# Mine\n\nNo newline at the end'
  writeHome('.claude/CLAUDE.md', before)
  mem(['setup'])
  mem(['setup', '--global'])
  const r = mem(['setup', '--global', '--remove'])
  assert.equal(r.code, 0, r.err)
  assert.equal(readHome('.claude/CLAUDE.md'), before)
  for (const name of GLOBAL_FILES.slice(1)) assert.ok(!existsSync(inHome(name)), name)
  assert.equal(blocks('AGENTS.md'), 1)
  assert.ok(existsSync(join(home, '.mem')))
  assert.match(mem(['setup', '--global', '--remove']).out, /Nothing to remove/)
})

test('Grok Build gets its own permission line, Copilot a hint that it asks once per project', () => {
  const { mem, inHome, writeHome } = withAgents(['.grok', '.cursor', '.copilot'])
  const { out } = mem(['setup', '--global'])
  assert.match(out, /~\/\.grok\/config\.toml/)
  assert.match(out, /Copilot asks once per project/)
  assert.doesNotMatch(out, /cli-config\.json/)
  const line = /rules = .*/.exec(out)![0]
  writeHome('.grok/config.toml', `[permission]\n${line}\n`)
  assert.doesNotMatch(mem(['setup', '--global']).out, /config\.toml/)
  assert.ok(existsSync(inHome('.cursor')))
})

test('in the home folder, setup points to --global', () => {
  const { mem, home } = project()
  assert.match(mem(['setup'], home).err, /mem setup --global/)
})

test('a write that fails midway loses nothing', FILE_MODES, () => {
  const { mem, home, root, inHome, readHome, writeHome } = withAgents(['.claude'])
  mem(['search'])
  const text = 'My own rules.\n'.repeat(200_000)
  writeHome('.claude/CLAUDE.md', text)
  const r = spawnSync('sh', ['-c', 'ulimit -f 1000; exec "$@"', 'sh', process.execPath, '--disable-warning=ExperimentalWarning', CLI, 'setup', '--global'],
    { cwd: root, env: { PATH: process.env['PATH'], NODE_OPTIONS: process.env['NODE_OPTIONS'] ?? '', HOME: home }, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /Could not write ~\/\.claude\/CLAUDE\.md/)
  assert.ok(readHome('.claude/CLAUDE.md') === text)
  assert.deepEqual(readdirSync(inHome('.claude')), ['CLAUDE.md'])
})

test('writing keeps the permissions of a file', FILE_MODES, () => {
  const { mem, inHome, writeHome } = withAgents(['.claude'])
  writeHome('.claude/CLAUDE.md', '# Mine\n')
  chmodSync(inHome('.claude/CLAUDE.md'), 0o660)
  mem(['setup', '--global'])
  assert.equal(statSync(inHome('.claude/CLAUDE.md')).mode & 0o777, 0o660)
})

test('--global --remove keeps a file that another agent links to', () => {
  const { mem, inHome, writeHome } = withAgents(['.claude', '.codex'])
  writeHome('.codex/AGENTS.md', '')
  symlinkSync(inHome('.codex/AGENTS.md'), inHome('.claude/CLAUDE.md'))
  mem(['setup', '--global'])
  mem(['setup', '--global', '--remove'])
  assert.ok(existsSync(inHome('.claude/CLAUDE.md')))
  assert.equal(mem(['setup', '--global']).code, 0)
})

test('--global --remove can be finished after a failure, which names the file', FILE_MODES, () => {
  const { mem, inHome } = withAgents()
  mem(['setup', '--global'])
  chmodSync(inHome('.copilot'), 0o555)
  const r = mem(['setup', '--global', '--remove'])
  chmodSync(inHome('.copilot'), 0o755)
  assert.equal(r.code, 1)
  assert.match(r.err, /Could not write ~\/\.copilot\/copilot-instructions\.md.*Already changed: ~\/\.claude/)
  assert.equal(mem(['setup', '--global', '--remove']).code, 0)
  for (const name of GLOBAL_FILES) assert.ok(!existsSync(inHome(name)), name)
})
