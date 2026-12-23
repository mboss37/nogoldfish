# nogoldfish (the command is `mem`)

Project memory for coding agents. Remembers what was decided last.

- TypeScript, Node 22.16+, built-in `node:sqlite`. No runtime dependencies.
- Four actions only: save, search, open, forget. No new action, option or table without the owner's OK.
- Test first. `npm test` (types, tests) must pass before every commit.
- Conventional commits, why not what.
- Read `PLAN.md` at session start. Open work is in `BACKLOG.md` (at most 200 lines, open rows only), closed work in `HISTORY.md`.
