# Changelog

Each version of Eesha Code on npm, newest first. A line says what changed for you.

## Unreleased

- Use Eesha Code from your phone (a preview, off until you add `"features": { "phoneRelay": true }` to ~/.eesha/settings.json). `eesha relay setup` connects it to a relay you run, and `eesha relay pair` shows a QR code to pair your phone. The phone sees your chats, sends messages, answers questions and presses Stop, end-to-end encrypted. Run the relay yourself: it also serves the phone app, so whoever controls the relay could change the app. Your PC still listens on 127.0.0.1 only, and nothing changes until you run setup. The relay and the phone app are in `relay/` - see relay/README.md.

## 4.2.1 - 2026-12-31

- Kiro asks its questions on a card in every mode. Before, it did so only in the Spec, Quick Spec and Bug Fix modes. A late answer goes to Kiro as your next message.
- A failed command block can be checked by a model: pick a runtime and a model under Settings > Runtimes > "Failed commands", then press "Check with <model>". It shows the cause and a corrected command. It can only read files.
- "Made in this session" in the footer also lists the files in the session's artifacts folder, designs too. A click opens one.
- Links to files in a reply open in more cases: full Windows paths, file:/// links, a name with a line number, and paths with spaces. A link to a folder opens it in Explorer or Finder.
- A chat table keeps its header row on screen while you scroll, and short words in it stay on one line.
- When Kiro compacts a chat by itself, the Logs tab shows one finished line, not two.
- Updated package: ACP SDK 2.16.1.

## 4.2.0 - 2026-12-22

- A spec's file opens in the same kind of tab as any Markdown file. One bar at the top has the path, Outline, Edit, and the switch between the document, the plain file and its changes. The bar under the document is gone.
- Edits you have not saved stay when you switch the tab to the plain file or a diff and back.

## 4.1.0 - 2026-12-21

- Every Markdown file opens as a formatted document that you can edit and save, with the view specs use. It replaces the old preview.
- An open file is read again when it changes on disk, so the Reload buttons are gone.
- The Spec explorer hides specs with no change in the last 28 days. "Load older specs" shows them, and a search still looks in all specs.
- The Session explorer lists only session names. The work item card on top is gone.
- A long tab name is cut short. Its hover text has the full name.
- A citation that opens another stage's file goes to the cited lines.

## 4.0.1 - 2026-12-21

- The session is now in the middle, and files open on its right. A button at the end of the tabs, or Settings > General > Editor area, swaps the two.
- The Spec explorer is a tree: each spec, its repos, its stages and their sessions. It has a search, a sort, and a pin to keep a spec at the top.
- Each stage of a spec has its own page with a Start button, and its file opens as a tab beside the session.

## 4.0.0 - 2026-12-21

The first stable release. Nothing you use is taken away. The one difference is the first claude session, which downloads Claude's Agent SDK. The major number changes because this is the version made public, now tested on Linux as well as Windows.

- Claude's Agent SDK is no longer inside the package, because its licence gives no permission to copy it. The first `claude` session downloads it from npm into `~/.eesha/claude-agent-sdk` (about 5 MB, once), with your own npm settings. It needs no Claude program of its own: your Claude Code is used, as before.
- If npm hangs while downloading Claude's Agent SDK, it is stopped after 5 minutes and the session says so. A download folder left without the SDK's code file is downloaded again, and the first download no longer counts against the time the model list has.
- Updated packages: Claude Agent SDK 0.3.353, Copilot SDK 2.0.16, ACP SDK 2.15.0, koffi 3.5.1, highlight.js 11.13.0.
- Every `eesha` command no longer prints Node's "SQLite is an experimental feature" warning before its own output.
- The unit tests pass on Linux, and run there on every change, with the browser tests. Before, they ran on Windows only. macOS runs the browser tests.
- A spec's waiting messages no longer go out from the wrong chat.
- Issues start from a short form: a bug, an install or start problem, or a runtime you want. Each asks for `eesha --version` and `eesha doctor`.
- Security problems are reported privately on GitHub, not in an issue (CONTRIBUTING.md and SECURITY.md say how).
- THIRD-PARTY-NOTICES.md lists the licences of the Copilot SDK and the ACP SDK, whose code is compiled into the package.
- A release to npm can be started by hand from GitHub Actions. npm then says which commit and which workflow made it (npm provenance).

## 3.10.0 - 2026-12-20

- The README fits on one screen. The full manual moved to docs/manual.md.
- The Design tab's Play button stays in one row with the other buttons on Linux and macOS.
- CI runs on Windows, macOS and Linux.

## 3.9.0 - 2026-12-20

- Memory: the AI saves less that is useless later.
- Shell tab: type your own commands in a real terminal.

## 3.8.0 - 2026-12-20

- Designs: the AI draws pages on a canvas beside the chat.
- Connectors: each one has an on/off switch and its own settings.
- An image pasted while the AI is replying is kept.
- Claude starts when npm left its program half installed.
- Memory: pick which memory Claude, Kiro and Copilot use.

## 3.7.0 - 2026-12-18

- Free compact on Kiro, typed answers to Kiro's questions, and failed messages are kept.
- The cursor-cli runtime now starts Grok Build.
- The Evaluator, background work and "What changed" are always on.
- Stop goes to the server at once, ends the early waits, and is logged.
- AI answers show as rendered markdown while they are being written.
- A "+" in the header starts a new session in a new tab.
- Claude's tool rows say what was done, and "Other" is part of its question.
- A long session opens at its latest message.

## 3.6.0 - 2026-12-17

- Files that were blocked in the editor tab can now be opened.
- Unsent text is kept, a dot on the tab icon, "New since you left" and find in a chat.
- New spec makes every kind of Kiro spec, and a failed start keeps your description.
- Copies made by "Go back to here" are folded under their session.

## 3.5.0 - 2026-12-16

- Copilot works again with the new Copilot CLI.
- Side chats on Kiro, Claude and Claude CLI: a fork icon beside Copy opens a side chat in the bottom panel. It knows the conversation up to that message, can only read, and works while the main chat is busy. Copilot has no side chats yet.

## 3.4.5 - 2026-12-16

- A message can be only files.
- The Working clock counts from this turn, not from an old message.

## 3.4.4 - 2026-12-14

- Fix a failed turn and the slow start of a turn.

## 3.4.2 - 2026-12-13

- Compact shows that it is running, what the runtime said, and the new context.

## 3.4.1 - 2026-12-13

- A new session opens in its own workspace with no flash of No workspace.

## 3.4.0 - 2026-12-11

- Diagrams in chat can be expanded.
- Copilot SDK upgraded from 1.0.14 to 1.0.34.
- Packages upgraded to their latest stable versions.
- Expanded diagrams fit the panel, and a click on a shape keeps them open.
- ACP agents show sign-in and compaction, and can talk ACP v2 behind a flag.
- Stop, restart and update ask first while sessions work.

## 3.3.0 - 2026-12-08

- Code blocks get a Download button.
- Steps from the AI show as a card, one step at a time.
- File paths and web links in chat replies can be clicked.
- Each session lists the new things its connectors made.
- Workspace window: fields in the order you fill them, worktree off by default.

## 3.2.0 - 2026-12-06

- Split long source files into smaller files by job.
- Start page: fits the window, no repeated cards, clearer rows.
- Chat: a turn cut off by eesha stop now reads as stopped.
- e2e tests match the current page.
- Security: close four gaps found in a security check.
- Node 22.13 or later is now required.
- Code and command blocks: the header stays at the top while you scroll.
- Security: close the gaps found in the full audit.
- Old Node gets a clear message, and the README has a quick start.
- Security: a repository's own filter programs no longer run.
- added security.md.

## 3.1.0 - 2026-12-05

- Tool calls: whole texts beside the chat, live command output, real line numbers.
- Kiro's Review changes now counts folders added during the turn.
- Git panel like VS Code's, Undo commits till, and Git and Files with no session.
- Drawer button on a running command's row, and the drawer follows new commands.
- Sub agents over ACP get their own name tag, and fold into one line.
- The page opens in its own window, and so do links to it.
- File explorer: read any folder with no session.
- More than 6 Eesha windows open at once in Chrome.
- New Eesha Code logo in the header and the browser tab.
- The README starts with the Eesha Code logo.
- Setting to open pages in an app window or a browser tab.
- File explorer: Chat about this, working folders, open as workspace, and tabs that come back.
- Diff viewer: block buttons, All changes tab, merge editor, blame, and Git on the start page.
- Footer popups all have the same size.
- Worktrees, hooks, skills and machines are always on.
- Remove spec archive.
- README and code notes match the current app.
- README: a spec waiting for an answer shows on its Specs card.

## 3.0.0 - 2026-12-04

- Machines: new settings screen, with Edit.
- New page layout: icon bar on the left, live footer, bottom drawer.
- Run as admin: new icon.
- Settings: no reload between sections, and a search that jumps to a setting.
- Footer Recent and git steps, AI changes view, icon-only strips.
- ACP SDK 2.12.1, and Stop no longer waits forever on an agent.

## 2.4.0 - 2026-12-03

- Chat: remove finish_turn.
- Command block: Run as admin on Windows.
- Chat: say why a failed tool call failed.
- Environment: one deny list for everything Eesha Code starts.
- Machines: run a command block on another computer.
- Run as admin: use the environment deny list.

## 2.2.2 - 2026-12-02

- Design review: clearer start, spec, settings and windows.
- SDD: log when a spec folder or file cannot be read.
- Tab title: show the workspace name after the session name.

## 2.2.1 - 2026-12-02

- Workspaces: open a new workspace's page once it is added.
- Chat: put finish_turn behind the finishTurn feature flag, off by default.

## 2.2.0 - 2026-12-02

- Worktrees: let go of thrown-away commits even when the record is gone.
- SDD: write a style with AI.
- Chat: ask the agent to carry on when it stops before the work is done.

## 2.1.0 - 2026-12-02

- README: Send on the start page sends the first message.
- Skills: one set of skills for every runtime.
- Docs: park connector events and hand-off for a later phase.
- Header workspace menu: open a workspace in a new tab.

## 2.0.0 - 2026-12-01

- Chat: stop one running command, with an optional reason.
- Worktrees: one per work item, and a branch per session.
- Hooks: your own commands at set moments.

## 1.5.1 - 2026-11-30

- Start page: Send sends the first message.
- Kiro: show a command's output while it runs.

## 1.5.0 - 2026-11-30

- tiny read me corrections.
- Kiro: log how long each start step takes.
- Docs: phase 2 notes.

## 1.4.0 - 2026-11-29

- Kiro: count model calls.
- Background work: jobs, wakeups and schedules.
- Settings: hide the Features section.
- Connectors: tests for every write, and the target on every question.
- Background work: wait on a command unless a job is needed.
- README: why Eesha Code, and why not just Spec Kit.

## 1.3.0 - 2026-11-27

- Evaluator: retry a variant from the start.

## 1.2.0 - 2026-11-27

- Remove the handover, toolResults and liveToolOutput feature flags.
- Add eesha restart.
- Evaluator: send everything from the create form, and watch the run.
- Spec page: shorten the task list on the Next button.
- Spec page: remove the runtime and model pickers from the header.
- Chat: one set of turn steps, and remove code only tests used.
- Kiro: name tools by their own id, MCP sign-in button, no sign-in links in logs.
- Spec page: show which tasks cite each requirement.
- Sessions: Needs you, Specs and Chats close on their heading.
- Spec page: remove the spec name from the header.
- Workspace panel: one section open at a time, arrows line up.
- README: install page links for each runtime, az and gh.
- AI instructions: say how our chat page shows replies.
- Kiro: tell it first that it runs in Eesha Code.
- File search: use rg when it is on PATH.
- Claude: add the Compact button.

## 1.1.0 - 2026-11-26

- First version on npm.
