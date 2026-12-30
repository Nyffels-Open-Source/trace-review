# Trace for Claude Code

@AGENTS.md

The shared [AGENTS.md](AGENTS.md) contains the project map, setup, review rules, privacy boundaries and test workflow. Read it before editing if your client did not expand the import. Keep shared guidance there so Claude Code and Codex follow the same rules.

## Working on the Claude integration

- This repository implements a Claude Code client. Developing Trace does not require access to a contributor’s Claude account. Start with simulated providers and temporary data.
- For session discovery, check [lib/sessions.mjs](lib/sessions.mjs) and [lib/claude-archive.mjs](lib/claude-archive.mjs). Preserve active-session filtering, project matching and the confirmation for linking across projects. Read provider metadata without modifying it.
- For streaming and resuming, check [lib/conversations.mjs](lib/conversations.mjs) and [lib/agents.mjs](lib/agents.mjs). Keep the original session ID and working directory when opening the CLI. Keep linking, asking and editing separate. Preserve plan mode with restricted read tools for questions and require an explicit confirmation for edits.
- For sign-in, keep the flow in [lib/login.mjs](lib/login.mjs). The CLI owns authentication. Never ask for a login code in chat or store CLI login output in Trace.
- Use the relevant tests before running the full suite. From the project root, run

```powershell
node --test test/sessions.test.mjs test/session-projects.test.mjs test/conversation.test.mjs test/login.test.mjs
node --test test/explain.test.mjs test/selection.test.mjs test/tabs.test.mjs
```

For user-facing behavior, see the [English overview](README.md) and [Dutch manual](README.nl.md).
