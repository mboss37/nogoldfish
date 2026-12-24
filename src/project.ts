import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { basename, dirname } from 'node:path'

/**
 * Neither the files nor the folder may be trusted: a repository can ship a second git folder that claims to be
 * another project, and Windows looks for programs in the folder a command starts in.
 */
const git = (folder: string, ...args: string[]): string | undefined => {
  try {
    const safe = ['-C', folder, '-c', 'safe.bareRepository=explicit', ...args]
    return execFileSync('git', safe, { cwd: dirname(process.execPath), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined
  } catch {
    return undefined
  }
}

const isNetworkAddress = (remote: string): boolean => /^[a-z+]+:\/\/|^[^/\\]{2,}:/i.test(remote)

export const normalizeRemote = (remote: string): string => {
  const url = /^[a-z+]+:\/\//i.test(remote)
  const bare = remote.trim().replace(/^[a-z+]+:\/\//i, '').replace(/[?#].*$/, '').replace(/^[^/]*@/, '')
  return (url ? bare.replace(/^([^/:]+):\d+\//, '$1/') : bare.replace(/^([^/:]+):/, '$1/'))
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .toLowerCase()
}

const mainFolder = (cwd: string): string => {
  const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  if (common && basename(common) === '.git') return dirname(common)
  return checkoutFolder(cwd)
}

/** The folder whose files belong to this checkout; in a worktree that is the worktree itself. */
export const checkoutFolder = (cwd: string): string => git(cwd, 'rev-parse', '--show-toplevel') ?? cwd

/** Names this project is known by: the git address, earlier ones, the folder. New notes are saved under the first. */
export const projectKeys = (cwd: string): readonly string[] => {
  const folder = realpathSync.native(mainFolder(cwd))
  const remote = git(cwd, 'remote', 'get-url', 'origin')
  if (!remote || !isNetworkAddress(remote)) return [folder]
  const earlier = git(cwd, 'config', '--local', '--get-all', 'mem.earlier')?.split('\n') ?? []
  return [...[remote, ...earlier].filter(isNetworkAddress).map(normalizeRemote), folder]
}
