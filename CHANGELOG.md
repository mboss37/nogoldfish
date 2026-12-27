# Changelog

## 0.5.1 (2026-12-27)

- After a switch to another Node.js version, updating nogoldfish no longer leaves the old version running: the start script `~/.local/bin/mem` runs the one installed last. If you have that script, delete it once after this update, open a new terminal and run your `mem setup` command again.

## 0.5.0 (2026-12-27)

- Agents are now asked to search before they answer a question or give advice too, not only before they plan or change code, and again for each new topic in a session. To get the new text, run your `mem setup` command again after updating.

## 0.4.0 (2026-12-24)

- `mem search` shows when each note was saved. When several match, it says that the newer one counts, so a decision that was never replaced does less harm.
- When `mem save --replaces` fails, the answer now says that the new note was not saved.
- When a project's git address has changed, `git config --add mem.earlier <old address>` brings its notes back. `mem search` says so when it finds none.
- An idea or event can no longer replace a decision, rule or how-to. It would have faded after a year and left no answer.

## 0.3.2 (2026-12-24)

- Notes you saved before a project had a git address are no longer lost when you rename or move its folder.
- An older `mem` no longer touches notes that a newer version saved. It says how to update instead.

## 0.3.1 (2026-12-24)

- nogoldfish is on npm: `npm install -g nogoldfish`. If you installed it from GitHub, the same command updates it.

## 0.3.0 (2026-12-24)

- `mem setup --global` sets up the memory once for all your projects. It writes to the personal instruction file of each agent you have: Claude Code, Codex, Antigravity, Grok Build and GitHub Copilot. `--remove` undoes it.
- GitHub Copilot is supported.
- Cursor is now called Grok Build. `mem setup` prints the permission line for Grok Build's terminal program instead of the one for Cursor's.
- A full disk can no longer cut off an instruction file while `mem setup` writes it.

## 0.2.0 (2026-12-24)

- `mem setup` notices when Node comes from a version manager and writes a start script to `~/.local/bin/mem`, so agents find `mem` in apps and in projects with another Node version (macOS and Linux).

## 0.1.1 (2026-12-23)

- `mem setup` now tells agents to save project decisions only in `mem`, not in their built-in memory. Run it again in your projects to get the new line.

## 0.1.0 (2026-12-23)

First public version.

- Save, search, open and forget project notes from the terminal.
- See similar notes when you save, and replace an outdated one in one step. Undo it within 30 days.
- Ideas and events fade when nobody opens them for 90 days. Decisions, rules and how-tos stay.
- `mem setup` tells the agents in a project about the memory, and `--remove` undoes it.
