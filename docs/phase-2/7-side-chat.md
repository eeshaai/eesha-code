# Phase 2 · 7. Side chat: ask something without disturbing the main chat

Status: built for Kiro and for both Claude runtimes on 2026-12-16 (slices 1 and 2 in section 8). Copilot and the other runtimes have no fork icon yet. Section 3 says what was tested.

## 1. What it is

1. A second, small chat that knows what the main chat has said so far. You ask it a question while the main chat keeps working.
2. What you say in the side chat never goes into the main chat.
3. The side chat can read files. It cannot change files or run commands.

Example: the agent is halfway through a long change. You want to ask "why did we pick SQLite?". Today you wait, or your question goes into the middle of the running work. With a side chat you ask it beside the work and get the answer while the work goes on.

## 2. What you see

The screens are drawn in the Claude design "Eesha Code - Side chat": https://claude.ai/artifact/Y6tNqDtNgQ5dzn9DFGCyxN (private until shared from its Share menu).

1. A small **fork icon** right after Copy, under your messages and the AI's messages. It shows when the mouse is on the message, as Copy does.
2. Clicking it opens the bottom panel (the one with Jobs and Logs) on a **Side chat** tab. The main chat stays on screen.
3. Each side chat has its own thread and its own message box. One line at the top says which message it starts from, and "Reads only". A bin icon there deletes this side chat. It asks first, only if something was said in it.
4. Messages of the turn that still runs have no fork icon. Every earlier message has it, also while the agent works.
5. **Each message can have its own side chat, so one session can have many.** A message that has one keeps a blue fork icon, always visible. The icon of the one in the panel is filled.
6. The panel shows one side chat at a time. Click another blue icon to switch, or click the line at the top and pick from the list. Clicking the filled icon closes the panel. Closing the panel deletes nothing.
7. Side chats that are not shown keep working. A blue dot on the icon and on the list row says so. The number on the tab is how many side chats there are.

```
+----------------------------------+---------------------------+
| editor                           | main chat     Working 2:10|
|                                  |          [ your message ] |
|                                  |       14:28  copy  fork   |
+----------------------------------+ AI answer                 |
| Jobs  Logs  [Side chat]        x | 14:30  copy  [fork]       |
| From 14:30: Both...   Reads only |                           |
| You:   why not a lock file?      | ...the running turn...    |
| Agent: because ...               |---------------------------|
| [ Ask on the side...           ] | [ message ]               |
+----------------------------------+---------------------------+
```

With no editor open, the panel is under the main chat, as it is today.

## 3. What was tested

Tested on 2026-12-15 with Kiro CLI 3.10.2 and the Claude SDK, on Haiku only, in very short chats.

**Kiro, the copy**

1. Kiro copied a chat every time while that chat was writing text or running a command.
2. The main chat finished normally, and did not know what was said in the side chat.
3. A second Kiro process could read and copy the chat while the first one was working.
4. Copying everything, the unfinished request included, is not safe: in 2 of 5 tries the side chat ran the main chat's command again.
5. Copying only up to the last finished message gave 0 repeats in 3 tries.

**Kiro, read-only**

6. A third Kiro process opened the copy and put it in Plan mode while the main chat worked.
7. In Plan mode it answered from the main chat, searched and read files, and used a helper agent to read files. Asked to write, edit or run a command, it said it cannot.
8. Plan mode has one weak point: two odd requests in a row got "I'm a planning agent" and no help. Ordinary questions (5 of 5) were answered normally, and again 5 of 5 with a short note that says this is a side chat.
9. In Kiro's default mode with commands refused, it could not find a name in the files. Plan mode found it.
10. Refusing at Kiro's permission request holds: in default mode a file write, an edit and a command were each asked first, refused, and changed nothing on disk. The same for a helper agent's write and command.

**Claude**

11. Our own copy code found the right place and made a good copy 3 of 3 times while the main chat ran a command. No command was repeated, the main chat finished, and it did not know what was said in the side chat.

**The built version, with Kiro CLI 3.10.2 on Haiku (2026-12-16)**

12. A side chat from the first answer knew the first word it was told and not the second one, said later. One from the second answer knew both.
13. A side chat was opened and answered while the main chat ran a 60 second command.
14. It read a file. Asked to write a file and run a command, it said no and nothing was written. The model never tried, so our own refusal was not reached in this run. Unit tests cover it.
15. Both side chats were still there after a server restart, and the first one answered again.
16. Going back, the bin, and deleting the main chat each removed the right side chats, their files and Kiro's copies.

**The built version on Claude, on Haiku 5.5 (2026-12-16)**

17. On `claude` and on `claude-cli`, a side chat was opened and answered while the main chat ran a command. It knew only what was said up to its message.
18. A message sent while the agent worked can have a side chat too. Its copy holds the whole turn, and nothing said later.
19. On `claude-cli`, with Claude settings that allow writing and commands without asking, the side chat still had no tool for either, and wrote nothing. It read a file.
20. On `claude` the same list of tools was tried with the SDK alone: the model tried to write in three ways and all three failed.
21. Deleting a side chat, or its session, also deleted Claude's copies.

**Not tested:** long chats, chats that were compacted, spec phase chats, other models, and a helper agent trying to write in Kiro's Plan mode.

## 4. How the copy is made

1. The copy ends where the clicked message's turn ends. Your message and the AI's answer to it belong to one turn, so forking from either gives the same copy. It cannot end at your message alone: a request with no answer is what made the side chat do the main chat's work again (section 3).
2. The side chat does not know anything said after that turn, the running work included.
3. A message from before a Handover is in an older conversation. It has no fork icon at first.
4. The copy cannot be made: say why and open nothing. Never open a side chat that silently knows nothing.

| Runtime | How | State |
|---|---|---|
| Kiro | Kiro's own copy request. "Go back to here" uses it today. | Tested while working |
| Claude, both runtimes | Claude's own copy call. "Go back to here" uses it today. | Tested while working, on both |
| Copilot and others | A new conversation that gets the earlier messages as a file, as Handover does. | Not tested for this |

The copy itself makes no model call. Each side question does, and it sends the copied conversation along, so a question beside a very long chat costs more than one in a new chat.

## 5. How it is kept read-only

1. **Our permission check refuses** every file change, every command and every tool it does not know to be read-only. No card is shown. The thread says what was refused.
2. Saved "Always allow" answers do not count in a side chat.
3. **On Kiro the side chat also runs in Kiro's Plan mode.** That mode has tools to read and search files, and none to write files or run commands. Kiro's default mode searches through the shell, so without Plan mode a read-only side chat could not search. A short note goes with the side chat: answer directly, do not offer to plan, files can be read and not changed. Our refusal stays on as well: Plan mode is only the first guard.
4. **On Claude the side chat gets only six of Claude's tools:** read a file, find files, search in files, search the web, fetch a web page, and load a tool it was told about. It has no helper agents and no skills, because both can run commands. It runs in the usual mode, not Plan mode, which would make it write a plan. Our refusal is on as well. On `claude-cli` the short list matters most: that program runs a tool the person's own Claude settings allow without asking us.
5. Tool servers (MCP) other than Eesha Code's own are not started on Kiro CLI and `claude-cli`, and refused on `claude`.
6. Memory can be read and not saved. Connectors can be read and not written to.
7. The person's own tool hooks still run.

## 6. Rules

1. One side chat for each message, and any number in one session. Your message and the AI's answer are two messages, so each can have its own, though both start from the same copy.
2. It uses the main chat's runtime and model. The model can be changed; the runtime cannot.
3. It is not in the session list or in search. All of them are deleted with their main chat. Going back to before a message deletes the side chats of the messages that go.
4. It is still there after a page reload and after a server restart.
5. Stop in the main chat does not stop the side chat, and the other way round.
6. It shows no list of changed files. That list comes from comparing the folder before and after a turn, so it would show the main chat's changes as the side chat's.
7. Go back, Handover, Compact and a side chat of a side chat are not offered in it.
8. Spec phase chats get the icon too. The side chat does not count as phase work and ticks nothing.

## 7. What exists already

| Needed | Already there |
|---|---|
| Copy a Kiro chat up to a message | `cutKiroConversation` in `src/core/agent/providers/kiroSessions.ts` |
| Copy a Claude chat up to a message | `claudeCutPoint` and `forkClaudeConversation` in `src/core/agent/providers/claudeRewind.ts` |
| Earlier messages as a file | `writeCarry` in `src/chat/chatController/goBack.ts` |
| A chat with its own rules, kept out of the session list | `EvalChatHost` in `src/server/EvalChatHost.ts` is the pattern |
| A second chat on the same page | The Evaluator's column frame, `src/web/EvalColumn.tsx` |
| A place on screen | The drawer, `src/web/app/AgentDrawer.tsx` |
| The row with Copy under a message | `ChatProse` in the UI library |
| The icon | `branch` in the UI library's icons |

New work, all built:

1. Copying up to the end of the newest turn. Today's copy code always needs a later message to stop before.
2. The read-only permission check.
3. A host for side chats, and the saved list of a main chat's side chats, each with its message.
4. The drawer tab, and a column frame that has a message box.
5. The fork icon in `ChatProse` in the UI library.

Where it is: `src/server/eeshaServer/sideRoutes.ts` makes and deletes side chats, `src/server/SideChatHost.ts` has their rules, `src/server/sideChats.ts` their files (`~/.eesha/side/<session id>/`), and `src/web/app/SideChatTab.tsx` is the tab.

## 8. Build order

1. **Checks before any product code.** Done on 2026-12-15, see section 3.
2. **Slice 1: Kiro, from icon to answer.** Built on 2026-12-16. Fork icon, copy, drawer tab, read-only, delete, deleted with its main chat.
3. **Slice 2: Claude.** Built on 2026-12-16, for `claude` and `claude-cli`.
4. **Slice 3: Copilot and other runtimes,** with the earlier messages as a file.

Tests: unit tests for where the copy stops (a middle turn, the newest turn, while another turn runs), for what the read-only check refuses, and for the side chat staying out of the session list.

## 9. Choices still open

1. **Where it shows.** Settled: fork icon beside Copy, bottom panel.
2. **Commands.** Pick: none at first. The cost is that it cannot run `git log` or the tests. The other way is a card for each command.
3. **What it knows about the running work.** Pick: nothing at first, and the line at the top says which message it starts from. A short note such as "the main chat is working on: ..." could be added, but the side chat might start that work, so it needs its own test.
4. **How many.** Settled on 2026-12-16: one for each message, many in one session.
5. **Memory.** Settled: each side chat in use runs its own Kiro or Claude process. It stops 10 minutes after the side chat is last on screen and idle, as for every session, and starts again on the next question.
