# History

- M-1: Tested whether agents search without being told. Claude Code, Codex and Antigravity did in 10 of 10 runs each (2026-12-22).
- M-2: Save, search, open and replace from the terminal. Old note found for 35 of 38 changed ideas; Claude Code, Codex and Antigravity replaced the changed note in 23 of 23 runs and saved nothing in 7 of 7 plain tasks (2026-12-22). No similarity cutoff: scores of right and wrong hits overlap.
- M-3: Ideas and events fade, decisions stay, long breaks and wrong clocks cost nothing. Simulated year with a four-month pause: no decision lost (2026-12-22). Opening from a read-only sandbox is not counted as use; the setting printed by `mem setup` fixes that for Codex.
- M-7: `mem search --forgotten` finds notes that are no longer valid, so they can be brought back in time (2026-12-22).
- M-4: `mem setup` puts the instructions into AGENTS.md and CLAUDE.md and prints missing agent settings. Installed as a package and set up only this way, Claude Code, Codex and Antigravity passed 6 of 6 runs; Codex saves once the printed line is in its settings (2026-12-22).
- M-4 (MCP part): dropped by the owner. Every tested agent reaches the notes through the terminal, so MCP would be a second way to the same four actions. Revisit only for an app without a terminal (2026-12-22).
- M-5: Importing notes from another tool is not a command; a one-off script is enough (2026-12-22).
- M-9: Checked with real agents: with the instruction block only in their global files, Claude Code, Codex and Antigravity looked in `mem` unasked. With the permission lines printed by `mem setup`, all three saved a decision and found it in a new session (Antigravity in the terminal version; the app is untested) (2026-12-23).
- M-10: Notes, search words and topics are in English only, whatever language the user speaks, so one search finds everything (2026-12-23). The test notes stay partly German to show that mixed languages do not break the search.
- M-13: Security and code review before the first release. Fixed: a repository could pose as another project, notes of other projects were reachable by id, setup followed links out of the project, control characters and very long notes were accepted, tests did not run on Windows (2026-12-23).
