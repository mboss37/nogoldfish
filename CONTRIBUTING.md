# Contributing

nogoldfish stays small on purpose. It has four note actions (save, search, open, forget), one table for notes and no runtime dependencies.

- **Found a bug?** Open an issue with the command you ran, what you expected and what happened. Remove private notes from the output first.
- **Want a feature?** Open an issue before you write code, so nobody builds something that does not fit.
- **Sending a fix?** Write the failing test first. `npm test` must pass.

You need Node.js 24 to work on the code (the published package runs on 22.16 and newer).

```bash
npm ci
npm test
node --disable-warning=ExperimentalWarning src/cli.ts --help
```

Set `MEM_DB` to a temporary file while you try things, so your own notes stay untouched.

## Adding an agent

nogoldfish supports five agents itself. Others are welcome as a contribution:

1. Add the file your agent reads in every project to `globalFiles`, and its permission line to `permissions`, both in `src/setup.ts`.
2. Add it to the tests in `test/setup.test.ts`.
3. In the pull request, link the agent's own documentation and describe a real run: with a saved decision, in a project without instruction files, ask a question that only the note can answer, and do not mention `mem`.
