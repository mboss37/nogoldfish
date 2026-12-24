<h1 align="center"><img src="https://raw.githubusercontent.com/mboss37/nogoldfish/main/assets/logo.svg" width="56" alt="" valign="middle"> nogoldfish</h1>

<p align="center"><b>Your coding agent didn't forget. It remembered the wrong thing.</b></p>

<p align="center"><img src="https://raw.githubusercontent.com/mboss37/nogoldfish/main/assets/hero.svg" width="720" alt="Without nogoldfish, a drooling goldfish asks: What did we decide again? With nogoldfish, a fish with a huge brain and glasses answers: Warm white. You changed it on Thursday."></p>

<p align="center">
<a href="https://github.com/mboss37/nogoldfish/actions/workflows/test.yml"><img src="https://github.com/mboss37/nogoldfish/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
<img src="https://img.shields.io/badge/runtime_dependencies-0-brightgreen" alt="0 runtime dependencies">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

**nogoldfish is a project memory for Claude Code, Codex, Antigravity, Grok Build and GitHub Copilot that knows which decision still counts.** One command, one local file, no server.

```bash
npm install -g nogoldfish
mem setup --global
```

That sets it up for all your projects. Working in a team? See [Get started](#get-started).

## A short horror story

**Monday.** You tell your agent: "Make the landing page dark blue." It does.

**Thursday.** The photos look dull. "Make it warm white." Much better. You ship it.

**Three weeks later.** New session, new agent, one tiny request: "Fix the button on the landing page."

> Done! I also noticed the background was off, so I changed it back to dark blue, as you decided. ✨

It did not forget. You gave it a memory, and the memory was wrong.

Everybody is building agents that remember **more**. But a memory that keeps Monday *and* Thursday does not know what you want. It just has more ways to be confidently wrong.

**nogoldfish remembers what you decided last.** When you change your mind, the new decision replaces the old one. For every agent, from the next search on.

<sub>In defence of goldfish: the three-second memory is a myth. Real goldfish [remember for months](https://www.livescience.com/goldfish-memory.html). Your agent does not make it to the next session.</sub>

## See it work

The command is called `mem`. An agent saves the new decision, and `mem` finds the old one and shows how to replace it:

```console
$ mem save "Landing page in warm white" "Dark blue made the photos look dull." \
    --kind decision --words "homepage, colour, theme"
Saved as d6752.

Similar notes that are still valid:

rvkfa  [decision] Landing page in dark blue
Dark blue background, because it matches the logo.

If d6752 changes or contradicts one of them, replace the old one now:
  mem forget rvkfa --replaced-by d6752
```

From then on, every agent gets one answer:

```console
$ mem search "homepage colour"
d6752  [decision] Landing page in warm white
       Dark blue made the photos look dull.

1 note matches. There are no others. Read one with: mem open <id>
```

The old note is out of search at once. Replaced the wrong one? You have 30 days to undo it.

## Why nogoldfish is different

| | What you get |
|---|---|
| **One current answer** | A new decision replaces the old one, so agents do not have to guess which note counts. |
| **It cleans up after itself** | Ideas nobody opens for 90 days fade. Decisions, rules and how-tos stay until you replace them. |
| **It knows about breaks** | Leave a project for four months and nothing is lost. The break does not count. |
| **One memory for all agents** | Decide something in Claude Code, and Codex knows it. Git worktrees share the notes too. |
| **Nothing to run** | No server, no account, no API key, no telemetry. One command and one file on your machine. |
| **Small enough to read** | No runtime dependencies. Four things an agent can do: save, search, open, forget. |

### Compared with other approaches

These are good tools with a different goal. Facts are from their READMEs in December 2026.

| | Built for | What it needs |
|---|---|---|
| **nogoldfish** | The decisions that hold right now | Node.js |
| [claude-mem](https://github.com/thedotmack/claude-mem) | Capturing what happens in your sessions automatically | A local worker or its hosted service |
| [Engram](https://github.com/Gentleman-Programming/engram) | Broad agent memory with sessions, reviews and conflict flags | A Go binary, usually connected over MCP |
| [Basic Memory](https://github.com/basicmachines-co/basic-memory) | A Markdown knowledge base you and your AI both edit | Python and MCP, or its cloud |
| [Mem0](https://github.com/mem0ai/mem0) | Adding memory to AI apps you build | A language model and an embedding model |

**Pick something else** if you want a record of every session, search by meaning, or notes shared across a team. nogoldfish does none of these.

## Does it work?

We tested with real agents on invented projects, on macOS:

| Question | Result |
|---|---|
| Do agents search without being told? | 10 of 10 runs each in Claude Code, Codex and Antigravity |
| Does nogoldfish find the old note when a decision changes? | 35 of 38 changes |
| Do agents then replace it? | 23 of 23 runs |
| Do they leave plain coding tasks out of memory? | 7 of 7 runs |

You can repeat the second test yourself: `npm test` runs it on the notes in [`test/fixtures`](test/fixtures).

**The honest limits:** 3 of 38 old notes were missed. An agent can forget to search, and a change nobody saves cannot be known. If in doubt, tell your agent: "Check mem."

## Get started

You need Node.js 22.16 or newer.

1. **Install it** once with the command at the top. The same command updates it.
2. **Run `mem setup --global`** once. It adds a short instruction to the file that each of your agents reads in every project. If an agent needs a permission, it prints the line for you to add. Until then, a sandboxed Codex can search but not save.
   - **In a team:** run `mem setup` inside the project instead. It writes the instruction to `AGENTS.md` and `CLAUDE.md`, so it travels with the repository. Everyone keeps their own notes.
3. **Check it.** Start your agent in a project and ask: "What does our project memory say?"

| Agent | Status |
|---|---|
| Claude Code, Codex, Antigravity (terminal) | Tested: search, save and replace |
| Grok Build, formerly Cursor (terminal) | Tested: search and save. The app reads the same file according to its help page, not tested |
| GitHub Copilot (terminal) | Tested: search and save. It asks for permission once per project. In VS Code not tested |
| Others that read `AGENTS.md` and can run commands | Should work with `mem setup` in the project, not tested. [Add yours](CONTRIBUTING.md#adding-an-agent) |

| System | `mem` itself | With real agents |
|---|---|---|
| macOS | Tested | Tested |
| Linux | Tested | Not tested |
| Windows | Automated tests only, nobody has tried it by hand | Not tested |

Do you use it on Linux or Windows? [Tell us how it went](https://github.com/mboss37/nogoldfish/issues).

## Commands

Your agents use these. You can too.

| Command | What it does |
|---|---|
| `mem search "topic"` | Finds valid notes. Without a topic, it lists the latest ones. |
| `mem open <id>` | Shows a note in full. |
| `mem save "title" "text" --kind decision --words "other words"` | Saves a note. Add `--replaces <id>` to replace an old one. |
| `mem forget <id>` | Takes a note out of search. `--undo` brings it back, `--forever` deletes it. |
| `mem search --forgotten` | Finds notes that no longer count. |
| `mem setup --global` | Tells your agents about the memory, for all projects. `--remove` takes the instruction out again. |
| `mem setup` | The same for one project, in files you can share with your team. |

The `--words` are other names for the same thing, so "homepage" also finds "landing page". Your agent fills them in. Notes are in English, whatever language you speak with your agent, so one search finds them all.

## What stays and what fades

```mermaid
flowchart LR
  A[Idea or event] -->|opened on 3 days| B[Kept for a year after the last use]
  A -->|not opened for 90 days| F[Forgotten]
  B -->|not opened for a year| F
  D[Decision, rule or how-to] -->|replaced| F
  F -->|undo within 30 days| V[Valid again]
  F -->|after 30 days| X[Deleted]
```

## Your data

- **Where:** everything is in `~/.mem/notes.db`, a SQLite file only your user account can read. Set `MEM_DB` to use another place.
- **Network:** nogoldfish never connects to the internet. Your agent does send the notes it reads to its own AI provider, like any file it opens.
- **Secrets:** it refuses text that looks like a password or an API key. Do not rely on this alone.
- **Forgetting:** forgotten notes are deleted after 30 days, the next time you use `mem` in that project.
- **Projects:** notes belong to one project, recognised by its git address or folder. `mem` does not show or change the notes of another project. If the address changes, name the old one once in the project, and in every new clone: `git config --add mem.earlier <old address>`.

**Remove it:** run `mem setup --global --remove`, and `mem setup --remove` in each project you set up on its own. Then run `npm uninstall -g nogoldfish` and delete `~/.local/bin/mem` if it exists. Delete `~/.mem` if you want the notes gone too.

## If `mem` is not found

Agents started from an app may not see tools installed through a Node version manager such as nvm or fnm, and a project with another Node version loses them too. On macOS and Linux, `mem setup` notices this and writes a small start script to `~/.local/bin/mem`. If that folder is not on your `PATH`, it prints the line to add. Restart the agent afterwards.

The script keeps using the Node version you installed `mem` with. To move to another one, delete `~/.local/bin/mem`, install nogoldfish again and run `mem setup`.

On Windows, start the agent from your terminal, or install Node.js system-wide.

## Contributing

Bug reports and questions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). nogoldfish stays small on purpose, so please open an issue before you build a feature.

## Questions

**Do I have to tell my agent to use it?** No. `mem setup` adds the instruction, and in our tests the agents searched on their own. If one forgets, say: "Check mem."

**Why not just write it into CLAUDE.md or AGENTS.md?** Do that for rules that apply to every task. Agents load those files every session, so they should stay short. nogoldfish keeps the rest and is only searched when it matters.

**My agent already has a memory. Do both get in each other's way?** `mem setup` tells the agent to save project decisions only in `mem`. That is an instruction, not a lock. To be sure, switch the built-in memory off: `"autoMemoryEnabled": false` in `~/.claude/settings.json` for Claude Code. In Codex it is off unless you turned it on with `/memories`.

**Can I use it for several projects?** Yes. `mem setup --global` covers all of them, and each one has its own notes.

**Does it work in other languages?** Talk to your agent in any language. It writes the notes in English and answers in yours.

## License

[MIT](LICENSE)
