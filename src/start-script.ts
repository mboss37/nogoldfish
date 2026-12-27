import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, sep } from 'node:path'

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

const scriptText = (path: string, node: string, cli: string): string => `#!/bin/sh
# Written by "mem setup" of nogoldfish. Full paths, so it works where Node is not on the PATH.
node=${quoted(node)}
cli=${quoted(cli)}
# After a switch to another Node, npm updates mem in that Node's folder only: run the version installed last.
current=$(command -v node)
latest="\${current%/*}/../lib/node_modules/nogoldfish/dist/cli.js"
if [ -f "$latest" ] && { [ ! -x "$node" ] || [ ! -f "$cli" ] || [ "$latest" -nt "$cli" ]; }; then
  node=$current
  cli=$latest
fi
if [ ! -x "$node" ] || [ ! -f "$cli" ]; then
  echo ${quoted(`The Node version that mem was installed with is gone. Delete ${path}, install nogoldfish again and run: mem setup`)} >&2
  exit 127
fi
exec "$node" --disable-warning=ExperimentalWarning "$cli" "$@"
`

const isOurs = (path: string): boolean => lstatSync(path).isFile() && readFileSync(path, 'utf8').includes('nogoldfish')

/** Version managers keep Node in the home folder and off the PATH of apps, where the command npm installs cannot start. */
export const startScript = (): readonly string[] => {
  const home = realpathSync(homedir())
  const node = realpathSync(process.execPath)
  if (process.platform === 'win32' || !node.startsWith(home + sep)) return []
  const path = join(homedir(), '.local', 'bin', 'mem')
  const text = scriptText(path, node, realpathSync(process.argv[1]!))
  const messages: string[] = []
  try {
    const exists = lstatSync(path, { throwIfNoEntry: false })
    if (exists && !isOurs(path)) {
      return [`Node comes from a version manager, so apps may not find "mem". A start script would solve it, but ${path} is another program or a link. It was left alone.`]
    }
    if (!exists || readFileSync(path, 'utf8') !== text) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
      messages.push(`Node comes from a version manager, so agents may not find "mem". Wrote a start script that always works: ${path}`)
    }
    chmodSync(path, 0o755)
  } catch (error) {
    return [`Node comes from a version manager, so agents may not find "mem". Could not write the start script ${path} (${(error as NodeJS.ErrnoException).code}).`]
  }
  if (!(process.env['PATH'] ?? '').split(delimiter).includes(dirname(path))) {
    messages.push('Add this line to ~/.zshenv (zsh) or ~/.profile (bash), then restart your agents:\n  export PATH="$HOME/.local/bin:$PATH"')
  }
  return messages
}
