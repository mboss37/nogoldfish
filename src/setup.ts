import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path'
import { UserError } from './notes.ts'
import { startScript } from './start-script.ts'

const START = '<!-- mem:start -->'
const END = '<!-- mem:end -->'
const IMPORT = '@AGENTS.md\n'
const CODEX_READS_BYTES = 32 * 1024

const BLOCK = `${START}
## Project memory

Earlier decisions, rules and ideas for this project are in \`mem\`, not in the code.

- Before you plan, debug or change code: \`mem search "<topic>"\`, then \`mem open <id>\` for the notes that matter.
- When a decision, rule or idea is new or changes: \`mem save "<title>" "<text>" --kind <idea|event|decision|rule|how-to> --words "<other words for it>"\`. If it changes an old note, add \`--replaces <old id>\`.
- Write notes and search topics in English, whatever language we speak, so every note is found again.
- Save only what the code cannot show: what was decided and why. Do not save what you just built.
- Save them only in \`mem\`, not in your built-in memory: other agents cannot read that.
${END}`

interface Agent {
  readonly name: string
  readonly folder: string
  readonly settings: string
  readonly present: RegExp | string
  readonly why: string
  readonly line: string
}

const agents = (memoryFolder: string): readonly Agent[] => [
  {
    name: 'Codex', folder: '.codex', settings: '.codex/config.toml', present: JSON.stringify(memoryFolder).slice(1, -1),
    why: 'may only save after you add this', line: `[sandbox_workspace_write]\nwritable_roots = [${JSON.stringify(memoryFolder)}]`,
  },
  {
    name: 'Claude Code', folder: '.claude', settings: '.claude/settings.json', present: /Bash\(mem[ :)]/,
    why: 'asks each time until you add this', line: '"permissions": { "allow": ["Bash(mem:*)"] }',
  },
  {
    name: 'Antigravity', folder: '.gemini/antigravity-cli', settings: '.gemini/antigravity-cli/settings.json', present: /command\(mem[ )]/,
    why: 'asks each time until you add this', line: '"permissions": { "allow": ["command(mem)"] }',
  },
  {
    name: 'Cursor', folder: '.cursor', settings: '.cursor/cli-config.json', present: /Shell\(mem[ :)]/,
    why: 'asks each time until you add this', line: '"permissions": { "allow": ["Shell(mem)"] }',
  },
]

const readOr = (path: string, fallback: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return fallback
  }
}

const read = (path: string): string => {
  const link = lstatSync(path, { throwIfNoEntry: false })
  if (!link) return ''
  if (!existsSync(path)) throw new UserError(`${basename(path)} is a link to a missing file. Repair or delete the link first. Nothing was changed.`)
  if (link.isSymbolicLink() && !realpathSync(path).startsWith(realpathSync(dirname(path)) + sep)) {
    throw new UserError(`${basename(path)} is a link to a file outside this project. Nothing was changed.`)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path))
  } catch (error) {
    if (!(error instanceof TypeError)) throw new UserError(`Could not read ${basename(path)} (${(error as NodeJS.ErrnoException).code}). Nothing was changed.`)
    throw new UserError(`${basename(path)} is not UTF-8 text. Convert it first. Nothing was changed.`)
  }
}

/** Where the block sits in the text, or undefined when there is none. Markers count only alone on a line. */
const locate = (path: string, text: string): readonly [number, number] | undefined => {
  const starts = [...text.matchAll(new RegExp(`^${START}(?=\\r?$)`, 'gm'))]
  const ends = [...text.matchAll(new RegExp(`^${END}(?=\\r?$)`, 'gm'))]
  if (!starts.length && !ends.length) return undefined
  const [from, to] = [starts[0]?.index ?? 0, ends[0]?.index ?? 0]
  if (starts.length !== 1 || ends.length !== 1 || to < from) {
    throw new UserError(`The mem block in ${basename(path)} is damaged. Delete it by hand, from ${START} to ${END}, then run this again. Nothing was changed.`)
  }
  return [from, to + END.length]
}

const withBlock = (path: string, text: string): string => {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const block = BLOCK.replaceAll('\n', eol)
  const place = locate(path, text)
  if (place) return text.slice(0, place[0]) + block + text.slice(place[1])
  return `${text}${text ? eol : ''}${block}${eol}`
}

const withoutBlock = (path: string, text: string): string => {
  const place = locate(path, text)
  if (!place) return text
  const before = text.slice(0, place[0]).replace(/\r?\n$/, '')
  const after = text.slice(place[1]).replace(/^\r?\n/, '')
  const joined = before && after && !before.endsWith('\n')
  return before + (joined ? (text.includes('\r\n') ? '\r\n' : '\n') : '') + after
}

const sameFile = (a: string, b: string): boolean => existsSync(a) && existsSync(b) && realpathSync(a) === realpathSync(b)
const importsAgents = (text: string): boolean =>
  /(^|\s)@(\.\/)?AGENTS\.md(?=\s|$)/.test(text.replace(/```[^]*?```|`[^`\n]*`|<!--[^]*?-->/g, ''))

const names = (paths: readonly string[]): string => paths.map(p => basename(p)).join(' and ')

const writeChanged = (changes: readonly (readonly [string, string])[]): readonly string[] => {
  const changed = changes.filter(([path, text]) => read(path) !== text)
  changed.forEach(([path, text], i) => {
    try {
      writeFileSync(path, text)
    } catch (error) {
      const done = names(changed.slice(0, i).map(([p]) => p)) || 'nothing'
      throw new UserError(`Could not write ${basename(path)} (${(error as NodeJS.ErrnoException).code}). Already changed: ${done}.`)
    }
  })
  return changed.map(([path]) => path)
}

const files = (root: string): readonly [string, string, string] =>
  [join(root, 'AGENTS.md'), join(root, 'AGENTS.override.md'), join(root, 'CLAUDE.md')]

const claudeText = (path: string): string => {
  const text = read(path)
  if (!text) return IMPORT
  return importsAgents(text) ? withoutBlock(path, text) : withBlock(path, text)
}

const addBlocks = (root: string): readonly string[] => {
  const [agentsFile, override, claude] = files(root)
  const targets = [agentsFile, ...(existsSync(override) ? [override] : [])]
  const changes = targets.map(path => [path, withBlock(path, read(path))] as const)
  return writeChanged(sameFile(claude, agentsFile) ? changes : [...changes, [claude, claudeText(claude)]])
}

const removeBlocks = (root: string): readonly string[] => {
  const [agentsFile, override, claude] = files(root)
  const linked = sameFile(claude, agentsFile)
  const targets = [agentsFile, override, ...(linked ? [] : [claude])]
  const changed = writeChanged(targets.map(path => [path, withoutBlock(path, read(path))] as const))
  if (!linked && changed.includes(agentsFile) && !read(agentsFile)) {
    rmSync(agentsFile)
    if (read(claude) === IMPORT) rmSync(claude)
  }
  return changed
}

const beyondCodexLimit = (path: string): boolean => {
  const text = read(path)
  return Buffer.byteLength(text.slice(0, locate(path, text)?.[1] ?? 0)) > CODEX_READS_BYTES
}

const literal = (text: string): RegExp => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

const missingSettings = (memoryFile: string): readonly string[] => agents(dirname(resolve(memoryFile)))
  .filter(a => existsSync(join(homedir(), a.folder)) && readOr(join(homedir(), a.settings), '').search(a.present instanceof RegExp ? a.present : literal(a.present)) < 0)
  .map(a => `${a.name} ${a.why} to ~/${a.settings} (if the section exists, add only the entry to it):\n${a.line.replace(/^/gm, '  ')}`)

const onPath = (command: string): boolean => (process.env['PATH'] ?? '').split(delimiter)
  .some(folder => ['', '.cmd'].some(ending => existsSync(join(folder, command + ending))))

const checkedRoot = (root: string): string => {
  if (realpathSync.native(root) === realpathSync.native(homedir())) throw new UserError('This would change your home folder. Run it inside a project folder.')
  return root
}

export const setup = (root: string, memoryFile: string): string => {
  const changed = addBlocks(checkedRoot(root))
  const start = startScript()
  const tooLong = files(root).slice(0, 2).filter(beyondCodexLimit)
  return [
    changed.length ? `Added the memory instructions: ${names(changed)}.` : 'The memory instructions are already in place.',
    ...(tooLong.length ? [`Codex stops reading after 32 KB. Move the mem block to the top of ${names(tooLong)}.`] : []),
    ...start,
    ...(start.length || onPath('mem') ? [] : ['The command "mem" is not installed for all agents yet. How to install it: https://github.com/mboss37/nogoldfish#get-started']),
    ...missingSettings(memoryFile),
    'To check an agent, start it here and ask: What does our project memory say?',
  ].join('\n\n')
}

export const removeSetup = (root: string): string => {
  const changed = removeBlocks(checkedRoot(root))
  return changed.length ? `Removed the memory instructions: ${names(changed)}. Your notes are kept.` : 'Nothing to remove.'
}
