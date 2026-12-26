import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve, sep } from 'node:path'
import { UserError } from './notes.ts'
import { startScript } from './start-script.ts'

const START = '<!-- mem:start -->'
const END = '<!-- mem:end -->'
const IMPORT = '@AGENTS.md\n'
const CODEX_READS_BYTES = 32 * 1024

const BLOCK = `${START}
## Project memory

Earlier decisions, rules and ideas for this project are in \`mem\`, not in the code. What is usual elsewhere may have been decided differently here, and only \`mem\` knows.

- Before you answer a question, give advice, plan, debug or change code: \`mem search "<topic>"\`, then \`mem open <id>\` for the notes that matter. Do this for short and general-sounding questions too ("how do I…", "should we…", "which…"), and again for each new topic in a session. Skip it only when the answer cannot depend on this project.
- When a decision, rule or idea is new or changes: \`mem save "<title>" "<text>" --kind <idea|event|decision|rule|how-to> --words "<other words for it>"\`. If it changes an old note, add \`--replaces <old id>\`.
- Write notes and search topics in English, whatever language we speak, so every note is found again.
- Save only what the code cannot show: what was decided and why. Do not save what you just built.
- Save them only in \`mem\`, not in your built-in memory: other agents cannot read that.
${END}`

const ALWAYS = '---\nalwaysApply: true\n---\n'

/** An instruction file. Personal ones may be links into a dotfiles folder; in a project, a link could lead anywhere. */
interface File {
  readonly path: string
  readonly name: string
  readonly personal: boolean
  readonly start: string
}

const inHome = (...parts: readonly string[]): string => join(homedir(), ...parts)
const fromHome = (path: string): string => path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length).replaceAll(sep, '/')}` : path

const folders = () => ({
  claude: process.env['CLAUDE_CONFIG_DIR'] || inHome('.claude'),
  codex: process.env['CODEX_HOME'] || inHome('.codex'),
  gemini: inHome('.gemini'),
  grok: process.env['GROK_HOME'] || inHome('.grok'),
  cursor: inHome('.cursor'),
  copilot: process.env['COPILOT_HOME'] || inHome('.copilot'),
})

const projectFile = (root: string, name: string): File => ({ path: join(root, name), name, personal: false, start: '' })
const personalFile = (path: string, start = ''): File => ({ path, name: fromHome(path), personal: true, start })

/** The files each agent reads in every project. The Grok Build app reads only the .cursor folder, its terminal program reads both. */
const globalFiles = (): readonly { readonly installed: boolean, readonly files: readonly File[] }[] => {
  const { claude, codex, gemini, grok, cursor, copilot } = folders()
  return [
    { installed: existsSync(claude), files: [personalFile(join(claude, 'CLAUDE.md'))] },
    { installed: existsSync(codex), files: [personalFile(join(codex, 'AGENTS.md')), personalFile(join(codex, 'AGENTS.override.md'))] },
    { installed: existsSync(gemini), files: [personalFile(join(gemini, 'GEMINI.md'))] },
    { installed: existsSync(grok) || existsSync(cursor), files: [personalFile(join(cursor, 'rules', 'mem.mdc'), ALWAYS)] },
    { installed: existsSync(copilot), files: [personalFile(join(copilot, 'copilot-instructions.md'))] },
  ]
}

interface Permission {
  readonly agent: string
  readonly folder: string
  readonly settings: string
  readonly present: RegExp | string
  readonly why: string
  readonly line: string
}

const permissions = (memoryFolder: string): readonly Permission[] => {
  const { claude, codex, grok } = folders()
  const antigravity = inHome('.gemini', 'antigravity-cli')
  return [
    {
      agent: 'Codex', folder: codex, settings: join(codex, 'config.toml'), present: JSON.stringify(memoryFolder).slice(1, -1),
      why: 'may only save after you add this', line: `[sandbox_workspace_write]\nwritable_roots = [${JSON.stringify(memoryFolder)}]`,
    },
    {
      agent: 'Claude Code', folder: claude, settings: join(claude, 'settings.json'), present: /Bash\(mem[ :)]/,
      why: 'asks each time until you add this', line: '"permissions": { "allow": ["Bash(mem:*)"] }',
    },
    {
      agent: 'Antigravity', folder: antigravity, settings: join(antigravity, 'settings.json'), present: /command\(mem[ )]/,
      why: 'asks each time until you add this', line: '"permissions": { "allow": ["command(mem)"] }',
    },
    {
      agent: 'Grok Build', folder: grok, settings: join(grok, 'config.toml'), present: /pattern\s*=\s*["']mem[ "'*]/,
      why: 'asks each time until you add this', line: '[permission]\nrules = [{ action = "allow", tool = "bash", pattern = "mem *" }]',
    },
  ]
}

const readOr = (path: string, fallback: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return fallback
  }
}

const read = ({ path, name, personal }: File): string => {
  const link = lstatSync(path, { throwIfNoEntry: false })
  if (!link) return ''
  if (!existsSync(path)) throw new UserError(`${name} is a link to a missing file. Repair or delete the link first. Nothing was changed.`)
  if (!personal && link.isSymbolicLink() && !realpathSync(path).startsWith(realpathSync(dirname(path)) + sep)) {
    throw new UserError(`${name} is a link to a file outside this project. Nothing was changed.`)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path))
  } catch (error) {
    if (!(error instanceof TypeError)) throw new UserError(`Could not read ${name} (${(error as NodeJS.ErrnoException).code}). Nothing was changed.`)
    throw new UserError(`${name} is not UTF-8 text. Convert it first. Nothing was changed.`)
  }
}

/** Where the block sits in the text, or undefined when there is none. Markers count only alone on a line. */
const locate = ({ name }: File, text: string): readonly [number, number] | undefined => {
  const starts = [...text.matchAll(new RegExp(`^${START}(?=\\r?$)`, 'gm'))]
  const ends = [...text.matchAll(new RegExp(`^${END}(?=\\r?$)`, 'gm'))]
  if (!starts.length && !ends.length) return undefined
  const [from, to] = [starts[0]?.index ?? 0, ends[0]?.index ?? 0]
  if (starts.length !== 1 || ends.length !== 1 || to < from) {
    throw new UserError(`The mem block in ${name} is damaged. Delete it by hand, from ${START} to ${END}, then run this again. Nothing was changed.`)
  }
  return [from, to + END.length]
}

const withBlock = (file: File, current = read(file)): string => {
  const text = current || file.start
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const block = BLOCK.replaceAll('\n', eol)
  const place = locate(file, text)
  if (place) return text.slice(0, place[0]) + block + text.slice(place[1])
  return `${text}${text ? eol : ''}${block}${eol}`
}

const withoutBlock = (file: File, text = read(file)): string => {
  const place = locate(file, text)
  if (!place) return text
  const before = text.slice(0, place[0]).replace(/\r?\n$/, '')
  const after = text.slice(place[1]).replace(/^\r?\n/, '')
  const joined = before && after && !before.endsWith('\n')
  return before + (joined ? (text.includes('\r\n') ? '\r\n' : '\n') : '') + after
}

const sameFile = (a: File, b: File): boolean => existsSync(a.path) && existsSync(b.path) && realpathSync(a.path) === realpathSync(b.path)
const importsAgents = (text: string): boolean =>
  /(^|\s)@(\.\/)?AGENTS\.md(?=\s|$)/.test(text.replace(/```[^]*?```|`[^`\n]*`|<!--[^]*?-->/g, ''))

const names = (files: readonly File[]): string =>
  [files.slice(0, -1).map(f => f.name).join(', '), ...files.slice(-1).map(f => f.name)].filter(Boolean).join(' and ')

/** Written beside the file and moved over it, so a full disk cannot cut off what was there. */
const replaceFile = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  const exists = existsSync(path)
  const target = exists ? realpathSync(path) : path
  if (exists) accessSync(target, constants.W_OK)
  const draft = `${target}.mem-${process.pid}`
  try {
    writeFileSync(draft, text)
    if (exists) chmodSync(draft, statSync(target).mode)
    renameSync(draft, target)
  } catch (error) {
    rmSync(draft, { force: true })
    throw error
  }
}

/** A text of undefined deletes the file. */
const writeChanged = (changes: readonly (readonly [File, string | undefined])[]): readonly File[] => {
  const changed = changes.filter(([file, text]) => read(file) !== text)
  changed.forEach(([{ path, name }, text], i) => {
    try {
      if (text === undefined) rmSync(path)
      else replaceFile(path, text)
    } catch (error) {
      const done = names(changed.slice(0, i).map(([file]) => file)) || 'nothing'
      throw new UserError(`Could not write ${name} (${(error as NodeJS.ErrnoException).code}). Already changed: ${done}.`)
    }
  })
  return changed.map(([file]) => file)
}

const files = (root: string): readonly [File, File, File] =>
  [projectFile(root, 'AGENTS.md'), projectFile(root, 'AGENTS.override.md'), projectFile(root, 'CLAUDE.md')]

const claudeText = (file: File): string => {
  const text = read(file)
  if (!text) return IMPORT
  return importsAgents(text) ? withoutBlock(file, text) : withBlock(file, text)
}

const addBlocks = (root: string): readonly File[] => {
  const [agentsFile, override, claude] = files(root)
  const targets = [agentsFile, ...(existsSync(override.path) ? [override] : [])]
  const changes = targets.map(file => [file, withBlock(file)] as const)
  return writeChanged(sameFile(claude, agentsFile) ? changes : [...changes, [claude, claudeText(claude)]])
}

const removeBlocks = (root: string): readonly File[] => {
  const [agentsFile, override, claude] = files(root)
  const linked = sameFile(claude, agentsFile)
  const targets = [agentsFile, override, ...(linked ? [] : [claude])]
  const changed = writeChanged(targets.map(file => [file, withoutBlock(file)] as const))
  if (!linked && changed.includes(agentsFile) && !read(agentsFile)) {
    rmSync(agentsFile.path)
    if (read(claude) === IMPORT) rmSync(claude.path)
  }
  return changed
}

const addGlobalBlocks = (): readonly File[] => {
  const installed = globalFiles().filter(agent => agent.installed)
  if (!installed.length) throw new UserError('No supported agent found. Supported: Claude Code, Codex, Antigravity, Grok Build and GitHub Copilot.')
  // Codex reads its override only when there is something in it.
  const targets = installed.flatMap(agent => agent.files.filter((file, i) => i === 0 || read(file).trim()))
  return writeChanged(targets.map(file => [file, withBlock(file)] as const))
}

const removeGlobalBlocks = (): readonly File[] => {
  const targets = globalFiles().flatMap(agent => agent.files).filter(file => locate(file, read(file)))
  const shared = (file: File): boolean => lstatSync(file.path).isSymbolicLink() || targets.some(other => other !== file && sameFile(other, file))
  return writeChanged(targets.map(file => {
    const text = withoutBlock(file)
    return [file, text === file.start && !shared(file) ? undefined : text] as const
  }))
}

const beyondCodexLimit = (file: File): boolean => {
  const text = read(file)
  return Buffer.byteLength(text.slice(0, locate(file, text)?.[1] ?? 0)) > CODEX_READS_BYTES
}

const literal = (text: string): RegExp => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

const missingSettings = (memoryFile: string): readonly string[] => [
  ...permissions(dirname(resolve(memoryFile)))
    .filter(a => existsSync(a.folder) && readOr(a.settings, '').search(a.present instanceof RegExp ? a.present : literal(a.present)) < 0)
    .map(a => `${a.agent} ${a.why} to ${fromHome(a.settings)} (if the section exists, add only the entry to it):\n${a.line.replace(/^/gm, '  ')}`),
  ...(existsSync(folders().copilot) ? ['GitHub Copilot asks once per project. Choose the answer that remembers it.'] : []),
]

const onPath = (command: string): boolean => (process.env['PATH'] ?? '').split(delimiter)
  .some(folder => ['', '.cmd'].some(ending => existsSync(join(folder, command + ending))))

const checkedRoot = (root: string): string => {
  if (realpathSync.native(root) === realpathSync.native(homedir())) throw new UserError('This would change your home folder. Run it inside a project folder, or use: mem setup --global')
  return root
}

const report = (changed: readonly File[], codexFiles: readonly File[], memoryFile: string, where: string): string => {
  const start = startScript()
  const tooLong = codexFiles.filter(beyondCodexLimit)
  return [
    changed.length ? `Added the memory instructions: ${names(changed)}.` : 'The memory instructions are already in place.',
    ...(tooLong.length ? [`Codex stops reading after 32 KB. Move the mem block to the top of ${names(tooLong)}.`] : []),
    ...start,
    ...(start.length || onPath('mem') ? [] : ['The command "mem" is not installed for all agents yet. How to install it: https://github.com/mboss37/nogoldfish#get-started']),
    ...missingSettings(memoryFile),
    `To check an agent, start it ${where} and ask: What does our project memory say?`,
  ].join('\n\n')
}

const removed = (changed: readonly File[]): string =>
  changed.length ? `Removed the memory instructions: ${names(changed)}. Your notes are kept.` : 'Nothing to remove.'

export const setup = (root: string, memoryFile: string): string =>
  report(addBlocks(checkedRoot(root)), files(root).slice(0, 2), memoryFile, 'here')

export const setupGlobal = (memoryFile: string): string =>
  report(addGlobalBlocks(), globalFiles()[1]!.files, memoryFile, 'in any project')

export const removeSetup = (root: string): string => removed(removeBlocks(checkedRoot(root)))

export const removeGlobal = (): string => removed(removeGlobalBlocks())
