# Phase 2 · 3. Skills on every runtime

Status: slices 1 and 2 built (section 6). SJ approved the picks in section 7 on 2026-12-02. Not yet tried in the running app. It is behind the `phase2` feature flag (see 5-worktrees.md, section "Status"). With the flag off, no session is told about skills and the tool is not there.

## 1. What it is

1. A skill is a folder with a `SKILL.md` file. The file starts with a header that gives the skill's `name` and a `description` (one line on what it is for and when to use it). After the header come the steps. The folder can also hold scripts and other files that the steps use.
2. Eesha Code finds the skills, tells every session each skill's name and its one line, and gives the full text when the agent asks for it through a tool on Eesha Code's own MCP server.
3. It works the same on every runtime, the way memory and connectors already do.

## 2. Why it adds value

1. Today your know-how is split by vendor. With this, one set of skills reaches Claude, Copilot, Kiro and every other runtime in the same way.
2. Claude gets no skills in our sessions today, because Claude's settings files are switched off (`src/core/agent/providers/ClaudeProvider.ts:3181`), and that also switches off its skills.
3. `SKILL.md` is an open format (agentskills.io), so skills people already have work as they are.
4. Most other runtimes now read skills on their own, but each from its own folder, and we have not checked which of them load skills in our sessions. Doing it ourselves gives the same result whichever runtime you pick.

## 3. Where skills are read from

1. Four folders, closest first:
   1. `<session folder>/.agents/skills`
   2. `<session folder>/.claude/skills`
   3. `~/.agents/skills`
   4. `~/.claude/skills`
2. "Session folder" means each of the session's folders. In a worktree workspace that is the worktree, so a work item sees the skills on its own branch.
3. One skill is one folder directly under one of these folders, with a `SKILL.md` in it.
4. Not `~/.eesha/skills`. That would be one more folder that only we read.

## 4. What a session is told and gets

1. **Told at the start.** A short block in the session's instructions, built the same way as memory's (`instructions` in `src/server/memory/Memory.ts:387`): "Skills you can use, as name: what it is for", then one line per skill.
2. **The tool.** One tool, `skill_read`, on `eesha mcp`:
   1. With a name: it gives that skill's `SKILL.md` text, the skill folder's full path, and the list of other files in the folder.
   2. With a name and a file: it gives that file's text. The file must be inside that skill's folder. This is how the agent reads a skill's other files when the folder is outside the session's folders, as `~/.agents/skills` always is.
   3. With no name: it gives the full list again.
3. **Scripts.** Eesha Code never runs a skill's script. The agent runs it as a command, and that command goes through our permission check like any other command.

## 5. Rules for reading

1. **Same name twice.** The closest one wins, in the order of section 3.1. The others are not told.
2. **A bad skill is skipped.** No `SKILL.md`, no header, or no `name` or `description` in it: the skill is left out, and the server log says which folder and why. One bad skill never stops the others.
3. **Text from a repo is marked.** A skill from a session folder comes with the repository, so its text is untrusted. It reaches the agent marked as the project's own text, the same way `CLAUDE.md` is (`src/core/agent/providers/projectMemory.ts`).
4. **Limits.**
   1. A description longer than 1024 characters is cut. 1024 is the open format's own limit.
   2. At most 50 skills are told at the start. When there are more, the block ends with "and N more - list them with skill_read".
   3. A `SKILL.md` or another file longer than 32,000 characters is cut, and the cut is stated in the text. That is the same limit `CLAUDE.md` has (`MEMORY_LIMIT` in `projectMemory.ts`).
5. **Read fresh.** The folders are read again for every new session, so a skill you add counts from the next session on, with no restart.

## 6. Build slices

Each slice ends with typechecks and its own unit tests passing.

1. **Find and read.** Scan the four folders, read each header, apply the rules in section 5. Unit tests with skill folders made in a temporary folder: the closest one wins, bad skills are skipped, limits, a file outside the skill folder is refused.
2. **Tell and serve.** The instructions block and `skill_read` on `eesha mcp`, only with `phase2` on. Server tests: nothing with the flag off, the block lists the skills, `skill_read` gives a skill's text and one of its files.

Built so far: slices 1 and 2.
1. Finding and reading the folders is in `src/server/skills/skillFolders.ts`. The told block and `skill_read` are in `src/server/skills/Skills.ts`. Unit tests for both are in `src/server/__tests__/skills.test.ts`.
2. The server lists `skill_read` and answers it only with `phase2` on. A chat session gets the told block, and gets Eesha Code's MCP server even with no connector or memory, when there is at least one skill. Server tests in `src/server/__tests__/EeshaServer.test.ts` ("skills behind the phase2 flag").
3. `skill_read` runs without a permission card, like the memory tools: every tool on Eesha Code's own MCP server does, and it reads only files inside a skill's folder.
4. A skill left out is written to the server log each time a new session starts, not only once.
5. A spec phase run by the engine (not a phase chat) is not told about skills. It can still call `skill_read` when Eesha Code's MCP server is added for a connector or the memory.

Not in the first build: a Skills page and `/skill` in chat.

Not checked yet:
1. **Scripts outside the session's folders.** A command that runs a script from `~/.agents/skills` names a path outside the session's folders. How each permission level treats that command is not checked.

## 7. Picks — decided

SJ approved all six on 2026-12-02.

1. **Eesha Code loads skills on every runtime**, through one tool on our MCP server. We do not leave it to each runtime.
2. **Folders:** `.agents/skills` and `.claude/skills`, in the session's folders and in your home folder. Not `~/.eesha/skills`.
3. **Skills from a repo are allowed.** This is not the same risk as hooks: a hook runs a command without the agent, while a skill's script runs only when the agent runs it as a command, and that goes through our permission check.
4. **Steering and skills stay separate.** Steering is rules, in Kiro's format, which teams already use. A skill is steps, with files. Tagged steering files already load only when the agent asks (`src/core/agent/providers/steeringTool.ts`).
5. **The same skill shown twice** by a runtime that also loads skills itself is accepted, and a runtime's own skill loading is not turned off (SJ, 2026-12-02). Both give the same text, the extra line costs little, and a script runs as a command either way, so our permission check sees it. It matters only when two folders hold a skill with the same name and the runtime picks a different one than we do; renaming one skill fixes that.
6. **First build:** only the tool and the instructions block, behind `phase2`.

Details chosen while writing this note, not asked about: the closest one wins on a name clash (5.1), the 50-skill cap (5.4.2), and reading another file of a skill through `skill_read` (4.2.2).
