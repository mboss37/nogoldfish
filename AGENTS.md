# nogoldfish (the command is `mem`)

Project memory for coding agents. Remembers what was decided last.

- TypeScript, Node 22.16+, built-in `node:sqlite`. No runtime dependencies.
- Four actions only: save, search, open, forget. No new action, option or table without the owner's OK.
- Test first. `npm test` (types, tests) must pass before every commit.
- Conventional commits, why not what.
- No micro releases: collect finished work under "Unreleased" in the changelog. Only the owner decides when to publish. Maintainers follow `.agents/RELEASE.md`.
- Maintainers keep the backlog, package records with their plans, and history in `.agents/`, which is not published. If the folder exists, read `BACKLOG.md` and the record of the package you work on first, and run `node --test .agents/backlog.test.ts` after changing the backlog (at most 200 lines, open rows only).
