# Phase 2 · 1. Hooks

Status: idea, picked for phase 2. Not designed yet. Build order: after worktrees and connector events (see 5-worktrees.md).

## 1. What it is

1. A hook is your own rule or command that Eesha Code runs at a set moment: before the agent uses a tool, after it writes a file, when a turn ends, when a connector event comes in.
2. A hook can block the step (before a tool call), or just run something (after a step).
3. Hooks belong to Eesha Code, not to a runtime. The same hook works on Claude, Copilot, Kiro and every other runtime.

## 2. Why it adds value

1. **Rules that block.** A saved permission answer can only allow. Deny works once, by hand (`src/core/agent/permissions/gate.ts:590`). On the Auto level everything inside the session's folders is allowed. So today there is no way to say "never run `git push --force`" or "never edit `.env`". A hook before a tool call gives that, on every runtime.
2. **Your own command after a step.** Format the file the agent just wrote, lint it, send a message to your phone when the agent asks something.
3. **Claude users keep their hooks.** Claude Code's own hooks do not run in our sessions, because Claude's settings files are not loaded (`settingSources: []`). Eesha Code's hooks give that back, for every runtime.

## 3. What exists already

1. The permission check is the one place every asked-for tool call passes (`src/core/agent/permissions/gate.ts`). A "before tool call" hook sits there.
2. Background work can already run a command and report its end (`src/server/background/Background.ts`).
3. Desktop notices already exist for turn end and questions.

## 4. A limit to know before designing

1. SDK runtimes (`claude`, `ghcp`) can show us every tool call before it runs.
2. ACP runtimes (Kiro, `claude-cli`, `copilot-cli` and the others) show us only the calls they ask permission for. A call they run without asking reaches us only after it ran, so a "before" hook cannot block it there.
3. So on ACP runtimes a blocking hook covers what the runtime asks about: edits, commands, MCP tools. Reads are usually not asked.

## 5. Open questions

1. What is a hook: a shell command that gets the event as JSON on its input, where one exit code blocks the step? Or a plugin, like the engine's plugins? My pick: the shell command, because developers already know it.
2. Which moments first: before a tool call, after a file write, turn end, session start, a spec phase or wave done, a connector event. Pick 2 or 3.
3. Where hooks are read from: your profile settings.json, the workspace (a file committed to git), or both. A hook in a repo runs a command as soon as you open that repo, so this decides who can run code on your machine.
4. Can a hook talk to the agent (add text to its next turn), or only allow and block?
