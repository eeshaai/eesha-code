# Phase 2 · 1. Hooks

Status: slices 1 to 6 built (section 8), behind the `phase2` feature flag (see 5-worktrees.md, section "Status"). With the flag off no hook runs, even when settings.json lists some. Not yet tried in the running app. SJ approved the picks in section 9 on 2026-12-01.

## 1. What it is

1. A hook is your own shell command that Eesha Code runs at a set moment: before the agent uses a tool, after a tool call finishes, when a turn ends, when the agent asks you something.
2. A hook that runs before a tool call can block that call. All other hooks just run.
3. Hooks belong to Eesha Code, not to a runtime. The same hook works on Claude, Copilot, Kiro and every other runtime.

## 2. Why it adds value

1. **Rules that block.** A saved permission answer can only allow. Deny works once, by hand (`src/core/agent/permissions/gate.ts:590`). On the Auto level everything inside the session's folders is allowed. So today there is no way to say "never run `git push --force`" or "never edit `.env`". A hook before a tool call gives that, on every runtime.
2. **Your own command after a step.** Send a message to your phone when the agent asks something, or when a long turn ends.
3. **Claude users keep their hooks.** Claude Code's own hooks do not run in our sessions, because Claude's settings files are not loaded (`settingSources: []`). Eesha Code's hooks give that back, for every runtime.

## 3. Where a hook is written

1. Only in your profile file, `~/.eesha/settings.json`, under `"hooks"`.
2. Not in a repo. A hook in a repo would run a command on your machine as soon as you open that repo. That decides who can run code on your machine, so it stays out for now.
3. Example:

```json
{
  "features": { "phase2": true },
  "hooks": [
    { "on": "beforeTool", "what": ["command"], "run": "node C:/hooks/no-force-push.js" },
    { "on": "beforeTool", "what": ["edit"], "run": "node C:/hooks/no-env-edits.js" },
    { "on": "asked", "run": "curl -s -d @- https://ntfy.sh/my-topic" },
    { "on": "turnEnd", "run": "node C:/hooks/log-turn.js", "timeout": 10 }
  ]
}
```

4. The fields:
   1. `on`: the moment. One of `beforeTool`, `afterTool`, `turnEnd`, `asked`.
   2. `run`: the command. It runs through the system shell, in the session's working folder.
   3. `what` (only for `beforeTool` and `afterTool`): which kinds of tool call wake the hook: `command`, `edit`, `read`, `mcp`, `web`, `tool`, `unknown`. Left out means every kind except the agent's own housekeeping (its to-do list, questions, helper agents and our own tools). This exists so a read does not start a process for nothing.
   4. `timeout`: seconds, more than 0 and at most 600. Default 30.
5. The team's file, `<workspace folder>/.eesha/settings.json`, may not set `hooks`. It is refused with an error, the same way that file is refused when it sets `debug` (`src/core/settings/engineSettings.ts:747`). Refused, not skipped, so a hook never looks like it is in force when it is not.
6. A wrong entry (unknown `on`, no `run`) is an error naming the file, like any other wrong setting in that file.
7. The server reads the hooks when it starts and each time settings are saved from the settings page (its text editor included). From then on they hold for the next tool call, in sessions already running too. An edit made to the file outside Eesha Code needs a server restart, the same as the `phase2` flag itself.
8. A settings file that cannot be read (bad JSON, a hook written wrong) means no hooks run, and the server log says why.

## 4. What the hook gets

1. One line of JSON on its input, then the input is closed.
2. For `beforeTool`:

```json
{
  "on": "beforeTool",
  "chatId": "…",
  "title": "Fix login bug",
  "workspace": "…",
  "folder": "D:/work/app",
  "runtime": "claude",
  "tool": {
    "name": "Bash",
    "what": "command",
    "command": "git push --force",
    "paths": [],
    "server": null, "mcpTool": null, "url": null
  }
}
```

   The `tool` part is the same for every runtime: it is the shape our permission check already turns each runtime's call into. `name` is the runtime's own name for the tool, for reading only.
3. For `afterTool`: the same as `beforeTool` (with `"on": "afterTool"`), plus `"outcome": "done" | "failed"`. `failed` when the runtime said the call failed, or (ACP) that it was cancelled. The call's result text is not sent.
4. For `turnEnd`: the same top part, plus `"outcome": "done" | "failed" | "waiting" | "blocked" | "gaveUp"`. `waiting` and `blocked` come from the agent's `finish_turn` call, so they only happen with the `finishTurn` feature flag on. `gaveUp` means the agent kept stopping without finishing and Eesha Code stopped asking it to carry on. For `blocked` and `gaveUp` there is also `"reason"`: the text saying why.
5. For `asked`: the same top part, plus `"text"`: the question.

## 5. What the hook's answer means

1. Exit code 0: go on.
2. Exit code 2, on `beforeTool` only: block the call. What the hook printed to its error output is the reason. The agent is told that reason, and the call's row says "Blocked by hook: <reason>".
3. Any other exit code, a crash, or a timeout: the hook failed. On `beforeTool` a failed hook blocks the call, and the row says "Hook failed: <why>" (pick 5 in section 9).
4. On `afterTool`, `turnEnd` and `asked` the exit code only goes to the log. Nothing is blocked and nothing waits for the hook: the call has already run.
5. What the hook prints to its normal output goes to the log only. A hook cannot add text to the agent's next turn (pick 4 in section 9).

## 6. Where it fits with the permission check

1. Order: hooks first, then our permission check.
2. A block from a hook wins over everything: a saved answer, the Auto level, a card. The card is never shown.
3. A hook saying "go on" does not skip the permission check. The level and saved answers still decide, and a card still shows when they say so. A hook can only take away, never give.
4. With several `beforeTool` hooks, they run one after another in the order written. The first block stops the rest.
5. The hook runs once per call. Claude and Copilot check each call twice (a first check before the tool runs, a second when the runtime asks for permission). The hook sits on the first check only.
6. Variants of an evaluation run `beforeTool` and `afterTool` hooks too. Nobody is there, but a block needs nobody. They run no `turnEnd` or `asked` hooks: a variant sends no notices.
7. Spec phase sessions run hooks too. The `title` they send is the spec's name.
8. A background job (the agent's `job_start` tool) runs its command through the same check. Its hook sees the command itself, so a command rule holds there too. A job gets no `afterTool` hook when it ends: a job ending is not a tool call.
9. `afterTool` runs once per finished call, when the runtime reports the result. A call that ended with no start seen runs no hook.

## 7. A limit to know

1. SDK runtimes (`claude`, `ghcp`) show us every tool call before it runs. A `beforeTool` hook covers all of them.
2. ACP runtimes (Kiro, `claude-cli`, `copilot-cli` and the others) show us only the calls they ask permission for. A call they run without asking reaches us after it ran, so a hook cannot block it.
3. So on ACP runtimes a blocking hook covers what the runtime asks about: edits, commands, MCP tools. Reads are usually not asked.
4. `afterTool` has no such limit: ACP runtimes report every finished call, reads too, so an `afterTool` hook sees all of them on every runtime.
5. The Hooks section on the Settings page says this limit at the top, so nobody trusts a "no reads of .env" hook on Kiro.

## 8. Build slices

Each slice ends with typechecks and its own unit tests passing.

1. **Read and run.** Read `"hooks"` from settings (only with `phase2` on). Run one hook: start the command, write the JSON, wait for the exit with the timeout, kill it on timeout, read exit code and error output. Tests use a small node script as the hook.
2. **Before a tool call, Claude and Copilot.** Our permission check today answers at once. The hook has to be waited for, so the first check in each of these two runtimes waits for the hooks, then asks the permission check. A block becomes the same "deny" our check already gives, with the hook's reason.
3. **Before a tool call, ACP.** The same, in the one place where an ACP runtime's permission request reaches us.
4. **Turn end and asked.** Both already pass through one place in the server, where it sends the page its notice. The hooks start there and nobody waits for them.
5. **After a tool call.** Each runtime keeps the call as the agent sent it until its result comes in, then turns it into the same `tool` shape and starts the `afterTool` hooks through the permission check. Nothing waits for them.
6. **A Hooks section on the Settings page** (SJ approved the UI library change on 2026-12-01). In the menu only with `phase2` on. One row per hook (when, kinds, command, timeout), "Add a hook" with a form the server checks the same way it reads the file, and Remove with a confirm. Writes go only to `~/.eesha/settings.json`, and the server uses the new list at once. Remove sends the hook's place and its command, and the server refuses it when the file changed in the meantime. With the flag off, `/settings/hooks` shows General.

Built so far: slices 1 to 6. Unit tests cover reading the list, each exit code, the timeout, the input JSON, the order of hooks, and an `afterTool` call on each runtime. Server tests cover "no hooks with the flag off", a block, a turn end hook, and an `afterTool` hook. Nothing was tried in the running app.

Not checked yet:
1. **Copilot's own time limit for its first check.** Claude is told to wait up to a day, so it never gives up before a hook ends. Copilot's SDK says nothing about a time limit for it. If it has a short one, a slow hook could be cut off there. Check with a hook that sleeps 60 seconds.
2. **Kiro and the other ACP runtimes in the running app.** The code path is the same one that shows the permission card, but no real ACP session has run a hook yet.

## 9. Picks — decided

SJ approved all five on 2026-12-01.

1. **A hook is a shell command** that gets the event as JSON on its input. Not a plugin like the engine's plugins. Reason: developers already know this from Claude Code and git hooks.
2. **First moments:** before a tool call (can block), turn end, agent asks. After a tool call comes later.
3. **Where read from:** only `~/.eesha/settings.json`. Not from a repo.
4. **Allow or block only.** A hook cannot add text to the agent's turn.
5. **A hook that fails** (crash, wrong exit code, timeout) on `beforeTool` blocks the call. Reason: the whole point is rules that block, and a broken rule that lets everything through is worse than a broken rule you notice at once. The row says "Hook failed: <why>", so it is easy to fix. Claude Code does the opposite (a failed hook lets the call go on).
