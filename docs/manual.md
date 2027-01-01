<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/logo-dark.svg">
  <img src="images/logo-light.svg" alt="Eesha Code logo" width="96" height="96">
</picture>

# Eesha Code manual

A session with AI coding agents in its own window, served by a small server on your own machine. Claude, Copilot, Kiro and other agents, one session page for all of them, with nothing else to install or keep open.

## Quick start

1. Have Node.js 22.13 or later, and at least one agent program from section 2 (Claude Code, the Copilot CLI, Kiro or another one), signed in as you normally do.
2. Install: `npm install -g @eeshaai/code`
3. Start: `eesha start`. The page opens in its own window.
4. On the start page, **Add workspace** and pick your repository folder. Then, in the box at the top, pick that workspace and a runtime, type what you want, and press **Start session**.

Every turn shows the files it changed, with **Undo** and **Keep**. Section 3 explains the rest of the page.

![A finished Claude turn: what it did, and the two files it changed, each with Undo](images/turn.png)

![Claude asks before it runs a command, and you pick how far the answer goes](images/permission.png)

## Why Eesha Code

1. **You get locked in to one vendor.** AI coding tools all work much the same way. The trouble is that your setup lives inside one vendor's tool: your instructions for the agent, your permission rules, its links to your work tools, your past chats. Moving to another vendor means building all of that again, so you stay.
   - **How Eesha Code solves it:** your setup lives in Eesha Code, and every runtime uses the same one: Claude, Copilot, Kiro and the others. The same instructions file (3.7), the same permission check, the same connectors and memory (3.6), the same specs (3.3). Handover carries a chat on to another runtime and model. Changing vendor is picking another runtime.
2. **Big jobs go off track.** An AI agent does well on a small, clear job. On a big job the chat grows, what was decided early gets lost, and the work gets worse.
   - **How Eesha Code solves it:** a big job becomes a spec that goes through phases: requirements, design, tasks, then implementation (3.3). Each phase starts in a new chat with a fixed prompt and only the documents it needs, so no phase carries the clutter of the one before. Implementation works the plan one wave at a time, so the agent always has a small, clear job.
3. **Every job gets the same heavy process.** Tools that plan before they build often have one fixed flow, so a one-line fix gets the same documents as a new feature. Long documents for small work get approved without being read.
   - **How Eesha Code solves it:** the flow is a style: files that say which phases each kind of work goes through, what each phase's prompt says, and which runtime and model each phase uses (3.3). The built-in Bug fix skips design. Copy a style, cut it down for small changes, and commit it with your code. Small work gets small documents.
4. **You keep an expensive IDE running.** Agents with a proper screen mostly live inside an IDE, so a heavy IDE window stays open, often one per project, the whole time the agent works.
   - **How Eesha Code solves it:** Eesha Code is a small server on your machine and a window of the Chrome or Edge you already have, with no address bar or tabs. The agents run as their own command-line programs (section 2), so no IDE has to be open. Sessions open in that window.
5. **It is hard to take back what the agent did.** The agent edits many files in one turn. In a plain terminal you have to work out with git what changed, and put files back by hand.
   - **How Eesha Code solves it:** after every turn, the files that turn changed are listed with a diff, **Undo** and **Keep**, one file or all of them (3.5). **Go back to here** on any of your messages removes the chat from that point and can put your files back as they were then.
6. **Agents work in the same folder as you.** While an agent edits your clone, you cannot work on something else in it, and two agents on one repository edit the same files.
   - **How Eesha Code solves it:** a workspace can have its own git worktree: its own folder and branch, so your clone is never touched. A session inside it can get its own branch too, so two agents work on one work item at once. Each one ends in one window: merge, pull request, keep the branch, or throw it away (3.13).

### Why not just Spec Kit?

1. [Spec Kit](https://github.com/github/spec-kit) gives a spec format and the commands that write it. Eesha Code does not replace it: it runs Spec Kit's own commands, each step in a new chat, from the spec page (Spec Kit in 3.3).
2. Spec Kit leaves to you what happens around those commands: which chat each step runs in, what the agent changed, and what waits for you. That part is what Eesha Code adds.
3. For a flow of your own, an Eesha style lets you pick the phases for each kind of work, write their prompts, and pick a runtime and model for each phase.

## 1. Install

You need Node.js 22.13 or later. Eesha Code uses the SQLite that comes with Node, and older versions do not have it or need a special flag to turn it on.

```bash
npm install -g @eeshaai/code
```

This gives you the `eesha` command. No agent comes with it: it drives the ones you already have.

Tested on Windows. It installs on macOS and Linux too, but has not been tried there yet.

## 2. What each runtime needs

Each runtime needs its own program installed and on your PATH. Eesha Code does not sign you in to anything: each runtime uses the sign-in its program already has on this machine.

| Runtime | Program | Install it with | Install page |
|---|---|---|---|
| `claude` | `claude` (Claude Code) | `npm install -g @anthropic-ai/claude-code`, or Anthropic's installer. Or set `CLAUDE_CLI_PATH` to a copy you have. | [Claude Code setup](https://code.claude.com/docs/en/setup) |
| `ghcp` | `copilot` (GitHub Copilot CLI) | `npm install -g @github/copilot`. Or set `COPILOT_CLI_PATH` to a copy you have. | [Install Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) |
| `kiro-cli` | `kiro-cli` (Kiro's v3 engine) | Kiro's own installer | [Kiro CLI installation](https://kiro.dev/docs/cli/installation/) |
| `copilot-cli` | `copilot` | Same as `ghcp` | [Install Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) |
| `claude-cli` | `claude-agent-acp` | `npm install -g @agentclientprotocol/claude-agent-acp` | [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp) |
| `gemini-cli` | `gemini` | Google's Gemini CLI | [Gemini CLI](https://github.com/google-gemini/gemini-cli) |
| `codex-cli` | `codex-acp` | The Codex ACP adapter | [codex-acp](https://github.com/agentclientprotocol/codex-acp) |
| `cursor-cli` | `grok` | Grok Build's CLI (Cursor's CLI was renamed Grok Build) | [Grok Build overview](https://docs.grok.com/build/overview) |
| `opencode-cli` | `opencode` | OpenCode | [OpenCode docs](https://opencode.ai/docs/) |

`claude` and `ghcp` drive Claude Code and the Copilot CLI through their makers' SDKs. The other runtimes talk to their program over ACP.

Run `eesha doctor` to see which of these programs are on your machine, and how to install the others. It does not check sign-in. Unless `ai.providers` in settings.json names the runtimes, the picker lists only the ones whose program is found, and a runtime you install later shows by itself. When none is found, it lists them all. The first `eesha start` on a machine with no settings.json prints the same thing in one line.

## 3. Use

1. `eesha start` - starts the server in the background and opens the page in its own window: Chrome, or Edge when Chrome is not installed, with no address bar and no tabs. With neither, the page opens in the default browser. With Settings › General › Open pages in set to Browser tab, it opens in the default browser instead. `--no-open` only prints the link.
2. `eesha status` - says whether it runs, and prints the link again.
3. `eesha open` - opens the page, in its own window as `eesha start` does. `eesha open <folder>` opens File explorer at that folder instead, to read its files with no session; it starts the server first when it is not running. The open-folder icon in the footer, right after Recent, opens File explorer too, in a new app window, starting at the drives (3.14).
4. `eesha stop` - stops it. While a session works or a background job runs (3.12), it says so and asks whether to stop anyway; they end if you say yes. `--force` skips the question.
5. `eesha restart` - stops it and starts it again; open tabs reconnect. While a session works or a background job runs, it asks first, the same as `eesha stop`. `--force` skips the question. `--open` also opens the page.
6. `eesha run` - runs it in this terminal instead, logging there too. Ctrl+C stops it.
7. `eesha doctor` - says which runtimes' programs are on this machine (see section 2), and whether `rg` is on PATH for the "@" file search.
8. `eesha connect ado` or `eesha connect github` - connects a connector from the terminal (see 3.6). It signs you in through `az` or `gh` first if needed. It also turns the connector on when it was off. If nothing is saved for that connector yet, it puts in reach what this folder's git remotes point to, with every source on Read, and GitHub Projects off.
9. `eesha --version` - prints the version.

### 3.1 The page

The page shows one session at a time. Each area has one job: the left shows where you are, the middle shows the agent, the right shows files, and the footer shows what is happening now. An item shows only when it has something to say.

1. **Window width.** Below 1024 px a message covers the page and asks for a wider window. From 1024 px to 1280 px the page stays 1280 px wide and the window scrolls sideways. From 1280 px up the page fits the window. (A 1920 px screen at 150% scale gives 1280 px.)
2. **Header**, from the left: the Eesha Code logo and name (a link to the start page), the **workspace picker** (3.2), Search sessions (Ctrl+K) and Keyboard shortcuts (Ctrl+/). When the workspace has its own worktree, its branch is a small tag after its name (3.13). Keyboard shortcuts and Evaluator are in a **More** menu (3.11).
3. **The icon bar**, at the far left, picks the one view the panel beside it shows, at the panel's whole height:
   1. **Session explorer** (3.2). A red count says how many other sessions wait for you; a blue dot says another session works.
   2. **Spec explorer** (3.3), only on a page with a workspace. It has the same count and dot, for the sessions of specs.
   3. **Files** (Ctrl+Shift+E) and **Git** (Ctrl+Shift+G), see 3.4. They work on the start page and on a workspace page too, on the workspace's folders. Git's count is how many files git sees changed.
   4. **AI changes**, only in a session with a folder: every file the agent changed in this session, turn by turn, with lines added and removed. Click a file for its diff. Its count is how many files the agent changed.
   5. Clicking the open view's icon again hides the panel; Ctrl+B shows or hides it. The icon bar always stays.
   6. At its foot: **Connectors**, **Memory** and **Settings** (3.6, 3.8).
4. **The agent pane**, in the middle, is the session's chat (files open on its right; Settings can swap the two sides, 3.8): one thread, with the message box at the bottom. The plan, or the files the last turn changed, sit above the message box (3.5). Its head has:
   1. The session's name. In a spec's session, before the name: the spec, the repo and the stage ("checkout / orders-api / Design"), and on the right **Open design.md** while that file is not the tab in front (3.3). A chat only tied to a spec says "Tied to spec NAME", with **Open spec**.
   2. "Needs you" while the agent waits for your answer, or "Working" with the time while a turn runs.
   3. A **⋯** menu: **Find in this chat** (3.5), **Session details**, Rename, Export, Pin or Unpin, Archive or Unarchive, and Delete. In a spec's session also **Prompt**, **Wave graph** and the pages of plugins (3.3).
5. **Session details** opens a window with what one session is made of that the footer and the message box do not show:
   1. How many turns, and since when.
   2. Tools - each tool the agent called and how many times, the tools turned off for this runtime, and a link to turn tools off in Settings › Runtimes.
   3. MCP servers - each server with connected, connecting, failed, needs sign-in or turned off, and its tool count. Kiro 3 sends this list. Claude and Copilot write their MCP status as a line in the log ("MCP: ado connected · github failed") instead; for them the section lists only the servers Eesha Code added itself and says the runtime does not report them.
   4. Connectors - each connector, on or off. For Azure DevOps and GitHub also its access (read, or read + write) and the account it is signed in as, or that it is not connected.
   5. Steering - the session's instruction files (`.eesha/system.md`, and `kiro.md` on a Kiro runtime only).

   The runtime, model and permission level are in the message box. Context, usage and folders are footer items.
6. **The footer**, in three parts. Each item opens a small popup above it with the action inside, except jobs, Logs and Shell, which open the drawer. One popup is open at a time.
   1. **Left - where you are.**
      1. **Recent** (a clock, Ctrl+E): the last 5 sessions or specs opened in this browser, newest first. A session that waits for you shows its question in red.
      2. **File explorer** (an open-folder icon): opens File explorer in a new window (3.14).
      3. **The session's folders.** The popup lists them, with **Edit folders** (or **Add folders**). See "A new session has no folder" in 3.2.
      4. **The branch**, with the commits to pull and push. The popup shows what the branch tracks, buttons for Pull, Push (or Publish), Sync, Fetch, New branch, Stash and Copy name, the last 3 branches to switch to, and **All branches** and **Open Git**. The Git view runs each step, and a short notice says how it went.
   2. **Middle - what needs you.** The other sessions that wait or work, and the spec this session works on. A permission card of another session can be answered from its popup, without opening that session.
   3. **Right - health and cost.**
      1. **Made in this session** (a link icon) - only once the session has made something new through a connector (3.6), or has a file in its artifacts folder (`~/.eesha/sessions/<session id>-artifacts/`). The popup lists each item, newest first: its kind, its title as a link, and when it was made (for a file, when it was last changed). Click a file to open it: a design opens in the Design tab, a text file as a tab, and a picture or another kind of file in its own app. Files in `node_modules`, or in a folder whose name starts with a dot, are not listed.
      2. Background jobs and wakeups (3.12): opens the drawer's Jobs tab.
      3. **Context** - how full the context window is, as the runtime reports it. Amber from 70%, red from 90%, and then the item itself offers Handover. The popup has **Compact** when the runtime can compact. Compact is off while a turn runs and until the context is over 50% full, because on a short conversation the summary can be bigger than the conversation. Compact uses a model call, except on Kiro 3.11.1 or later: there it cuts the output of old tool calls, which uses none and keeps every message and the newest 10 tool calls. If that frees too little of the context, nothing is done, and the thread offers "Summarise instead", which does use model calls. When Kiro compacts by itself, the same cut is tried first, and Kiro writes its summary if the cut is not enough.
      4. **Usage** - one row per turn and a Total row: model calls, tokens in, cached tokens, tokens out and the charge. Cached is the part of "in" read from the prompt cache, which is cheaper. A column no runtime gave a figure for is left out (Kiro gives no cached count, and its call count covers only the main chat's own calls, not its subagents' or its side calls). Money shows only with the `sessionCost` flag on; tokens always show. On the `claude` runtime the popup also shows the account: who is signed in, the plan, and how much of each plan limit is used and when it resets (the same as Claude Code's `/status` and `/usage`). Asking costs no tokens. The last answer is kept in `usage.json`, so a new session shows it at once with its date. The limit rows use an SDK call that Anthropic says may change; if it goes away, only the limit rows go. `claude-cli` cannot ask.
      5. **MCP** - only when a server failed, with Sign in when it needs one.
      6. **Logs** (Ctrl+Shift+U): opens the drawer's Logs tab.
      7. **Shell**: opens the drawer's Shell tab.
      8. **The version**: click it to update Eesha Code (3.9). The GitHub mark beside it opens Eesha Code's repository.
7. **The drawer** opens under the side in the middle: the agent pane, or the editor when Settings puts the editor area in the center. Ctrl+J opens or closes it. Drag its top edge to change its height. Its tabs:
   1. **Jobs** - the session's background jobs and wakeups (3.12).
   2. **Logs** - every line of the session, including notices and errors the chat leaves out, with its filters. With a spec beside the session, the spec's own lines are here too, under the spec's name and phase: what a task row's command printed, why a phase did not start.
   3. **Shell** - a shell of the session's own, to type your commands in:
      1. Pick one of the session's folders and a shell, then press Start. With one folder there is nothing to pick. To use another folder, add it to the session first (Edit folders). On Windows: PowerShell, Command Prompt or Git Bash. On Mac and Linux: the shells found there, your own first.
      2. It is a real terminal: `cd` stays, programs can ask you questions, Tab completes, Ctrl+C stops a program, and full-screen programs work. Ctrl+C copies when text is selected, and Ctrl+V pastes. While you type in it, every key goes to the shell except Ctrl+J and Ctrl+Shift+U, which still work on the drawer.
      3. One shell per session. It keeps running when you close the drawer, reload the page or go to another session, and shows again, with its last 400,000 characters, when you come back. It ends when you press **End shell** or type `exit`, when the session is deleted, and when Eesha Code stops, restarts or is updated. Those do not ask first because of a shell.
      4. The agent does not see it and cannot type into it.
      5. The environment variables that settings.json keeps away from commands are kept away from it too.
      6. It needs the npm package `node-pty`, which is installed with Eesha Code. Windows and Mac get it ready-made. On Linux npm builds it, which needs Python, make and a C++ compiler; without them everything else works, and Start says what is missing.
   4. **Run** - only while a running command is watched: the drawer button on a running command's row opens it (3.5).
8. **Addresses.** Workspaces and sessions are named in the address:
   1. `/` is the start page.
   2. `/<workspace>` is a workspace's page, for example `/12-login-page`. A stage of a spec that has no session yet: `/12-login-page?spec=login&stage=design`.
   3. `/<workspace>/<session>` is a session of that workspace, for example `/12-login-page/fix-the-token-k3x9q2`.
   4. `/<workspace>/<spec>/<session>` is a session of that spec, or tied to it (3.3), for example `/12-login-page/login/design-a1b2c3`. `?specFolder=` follows when the spec is not in the main folder.
   5. `/no-workspace/<session>` is a session in no workspace.
   6. `/settings/<section>` is a Settings section, `/explorer` is File explorer (3.14), `/eval` is the Evaluator, `/eval/<name>` one evaluation, `/eval/<name>?variant=<variant>` one of its variants alone and `/eval/<name>?view=report` its report (3.11).
   A workspace's name is written in lower case with `-` for spaces and signs. Two workspaces with one name: the older keeps it, the next gets `-2`. A session's part is its name (a phase chat's is its phase) and then the last 6 letters of its id; only those 6 find it. So an address still works after you rename the session or its workspace: the page moves to the new address. An address with nothing there shows "That session is not here" or "That workspace is not here".

   Older addresses still work and move to the new ones once: `/?chat=<id>`, `/workspace?workspace=<key>`, and `/sdd?workspace=<key>&spec=<name>` (which goes on to the spec's newest phase chat, or to the workspace's page when the spec has no chat yet). Opening a list, a panel, a menu or a window does not change the address. Moving between the start page, workspace pages and sessions does not load the page again: the address changes, Back and Forward work, and the page is drawn afresh for the new address, as a reload would draw it - open editor tabs close. Moving between the stages and sessions of one spec keeps them open. Ctrl+click, Shift+click or the middle button on a link to one of Eesha Code's pages opens it in a new window of its own, like the one `eesha start` opens (section 3). A link to another site, such as a pull request, opens in a normal browser tab. A right-click on such a link shows Eesha Code's own menu in place of the browser's: **Open**, **Open in new window** and **Copy link** (the address without the key). A link to another site keeps the browser's menu. With Open pages in set to Browser tab (3.8), these links open a normal browser tab, and a right-click shows the browser's own menu. Settings moves the same way, with no page load; between Settings sections only the section changes (3.8). Moving to or from the Evaluator, File explorer or an old `/sdd` link is still a page load.

9. **A reload keeps, per session in this browser tab:** the open view, whether the panel shows, and the open drawer tab. A session's file tabs come back too: the Eesha server keeps them. The dragged width of the editor area (or of the chat, when the editor area is in the center), the drawer's height, whether the Git view shows its files as a tree, and which groups of the Session explorer are closed are kept in this browser. A maximized editor is never kept.
10. **One tab per session.** A session shows in one browser tab at a time. Open it in a second tab and it moves there; the first tab says so and offers "Show it here instead". A session whose tab closed is kept on the server for 10 minutes, so a reload finds it, and a running turn keeps going. After that the runtime's session is let go, and opening it later reopens the conversation.

**The start page** (`/`) shows, top to bottom: the sessions waiting for your answer; a box to start a session (with workspace, runtime, model and permission level pickers - "No workspace" is the last choice; Ctrl+Enter starts it); recent specs and recent sessions side by side; and the workspaces. A spec row shows its phase and progress first, then its workspace. A session row shows its workspace, or "No workspace" (never a folder's name); hover it for the full title and its folders. **All sessions** under the list opens the search. A workspace's name opens its page, its **+** starts a new session in it, and **Add workspace** is on the Workspaces heading. The page fits the window down to 1024 pixels wide, with no sideways scrolling. Start session makes the session, opens it, and sends what you typed as its first message, as Send in the chat would. With nothing typed, the session just opens. The Files and Git views work here on the workspace the header names, and a file or diff opened from them shows in the middle of the page; the page comes back when the last tab closes.

**The editor area** shows files, diffs, spec files and designs as tabs, in every kind of session.

1. **Where it is.** On the right of the session, at half the room, until you drag the line between them. The session keeps at least 400 px. With no tab open there is no editor area, and the session has the whole width.
2. **Center instead.** The button at the end of the tabs, before Maximize, moves the editor area to the center and the session to the right. The same button moves it back. Settings › General › Editor area is the same choice (3.8). It counts for every session, and every open page changes at once.
3. **A narrow window.** When the two sides do not fit beside the panel, the panel on the left closes by itself.
4. **Hide.** × at the right of the tabs hides the editor area and keeps its tabs; "Editor · N tabs", in a row over the chat that shows only then, brings it back.
5. **Maximize.** The button before × gives the editor area the whole row: the session (on a workspace page, the page) and the panel hide. Press it again to bring them back as they were. Ctrl+B, Ctrl+Shift+G and Ctrl+Shift+E also end it and show the panel, and so does closing the last tab.
6. **On the start page and on a workspace page** a file takes the page's place. The page comes back when the last tab closes.
7. **Tabs.** A name too long for a tab ends in "..."; hover the tab to see the whole name. A file open in a tab (a spec's file too) is read again by itself when it changes on disk, so there is no Reload button. Unsaved edits stay.

**Export** saves the session as `<session name>.md`, through the browser's own download. The text is the same as the file a Handover writes: what each side said, and each tool call with the first 30 lines of its output. It starts with "# Handover:" for that reason.

### 3.2 Workspaces and the Session explorer

The panel on the left shows one workspace at a time, in the view the icon bar picked (3.1). This section is about the **Session explorer** and workspaces. The Spec explorer is in 3.3, Files and Git in 3.4.

**The workspace picker** in the header names the workspace the page is about: on a session's page the session's workspace, on a workspace page that workspace, on the start page the one picked last. The panel always lists the same workspace. Click the name for a menu:

1. **Go to** - every workspace, "No workspace" last, then the archived workspaces. Picking a workspace opens its page. Picking "No workspace" opens the start page with the panel on it.
2. This workspace's actions: **Workspace page**, **Edit workspace**, **Rename**, **Next work item**, **Finish work item** (when it has its own worktree, 3.13), **Archive workspace** or **Unarchive workspace**, **Delete all sessions** (when it has sessions) and **Remove from list** (a workspace with no sessions left). "No workspace" has only Delete all sessions.

There are no folder groups. A session is in the workspace it was started in, or in "No workspace". A session in "No workspace" can still work in folders of its own - a main folder and others - but it has no specs, no workspace memory and no work item, even when its folder is a workspace's main folder. Sessions made before workspaces recorded a workspace are all in "No workspace". `>spec` in such a session says to open the workspace the spec belongs to and start a session there.
3. **Add a workspace...**

**The Session explorer** has **New session** (with the workspace's folders, runtime and model) on its head. On top, a box filters the rows by name. Only session names are listed: there is no card and no heading over them; specs have their own view (3.3). A spec's sessions are in the Spec explorer, not here. The groups, each hidden while it is empty:

1. **Pinned** - the pinned sessions of every workspace.
2. **Needs you** - the sessions of this workspace whose agent waits for your answer.
3. **Waiting** - the sessions with a wakeup waiting or a background job running (3.12). They are listed in their own group too.
4. **Chats** - every session here, newest first, then Kiro's own sessions (below).
5. **Done (N)** - the archived sessions. Closed until you click it.

The copies that "Go back to here" keeps are folded under the session they came from. Click the arrow in front of that session to see them, newest first, each named by the day and time you went back. A copy opens like any other session. While the copies are hidden, the session's dot also shows a copy that works or waits for you. A copy you pin or archive yourself, and one whose session was deleted, is listed as a row of its own.

Needs you, Waiting and Chats close on their heading and stay closed across page loads in this browser; a closed one still shows the dot of its most urgent row. A row whose agent waits for you says what it wants on a red line under its name, for example "Wants to run: npm test". Each row is a link: a click loads that page, and a middle click or Ctrl+click opens it in a new window. A turn running in the session you leave keeps going.

**Kiro's own sessions** show in the list too: sessions you started outside Eesha Code (the Kiro terminal, another editor) appear under Chats as "Kiro sessions", but only for workspaces and folders already in the list. Kiro sessions that SDD's phases used are never listed here. Click one and Eesha Code reads its messages back from Kiro and makes it a normal Eesha Code session; your next message carries on Kiro's conversation. Renaming or deleting an Eesha Code session that runs on Kiro v3 does the same in Kiro.

A workspace's page (`/<workspace>`) stays on a reload. It has no heading: the header's workspace picker names the workspace, and its menu has Edit workspace and Archive. From top to bottom it shows a box to start a session in the workspace (no folder picker; **Send** or Ctrl+Enter starts it and sends what you typed as its first message, as on the start page), then the cards **Resume** (its last session), **New spec** and **Next work item**, and **Schedules** (3.12). Its specs, its sessions and the ones waiting for you are not on the page: they are in the Specs and Sessions views. An archived workspace's page has a line in place of the box and only the Resume card; Unarchive is in the header's workspace menu. A stage of a spec that has no session yet also opens on the workspace's address, in place of the page (3.3).

When you delete the last session in a folder that is not a workspace (its own Delete, or Delete all sessions), the question has a box "Keep '<name>' in the list as a workspace, with no sessions", ticked to start. Leave it ticked and the folder becomes a workspace; untick it and it leaves the list. Alt+Up and Alt+Down move through the sessions of every workspace, and the panel follows to the new session's workspace.

Drag the right edge of the panel to make it wider, up to 150 px more than it starts. The width is not kept: a reload starts it narrow again.

A **workspace** is a named list of folders kept by Eesha Code, in `state.json` - not a file on disk. **Add workspace** and **Edit workspace** open the same window:

The fields are in the order you fill them in:

1. **Main folder** - where a new session starts, and where SDD makes new specs. When editing, it cannot change.
2. **Work item** - the ADO work item or GitHub issue the workspace is for. Its number and title fill an empty name.
3. **Name** - the name the lists show. Empty means the main folder's name.
4. **Worktree** - only when the workspace is made: **Own worktree** gives it its own folder and branch, so your clone is not touched (3.13). It is off until you tick it. Under it, **Branch**, **Copy in** and **Then run** are the worktree's setup.
5. Under **New sessions in this workspace**:
   1. **Extra folders** - folders the agent may use too. SDD lists the specs of every folder of the workspace.
   2. **Start with** - runtime, model and effort on one row. "Server default" or one of the runtimes; a model from the runtime's list, or typed when no list is known yet.
   3. **The AI may also use the system temp folder**.
   4. **Machines** - the machines from Settings › Machines that this workspace's command blocks offer. Untick the ones it does not use (3.5).

The permission level is not in the workspace: it is set per runtime, for every session, in the compose box. A session already in the workspace keeps what it has; the runtime and model only apply to new sessions. A session can still add one-off extra folders of its own, outside its workspace. If a folder of the workspace no longer exists, its New session icon says so and makes no session - fix it with Edit workspace.

Each session's "⋯" button (it shows when the pointer is on the row) has Rename, Pin, Archive and Delete:

1. Pin - the session moves to "Pinned" at the top of the list. Unpin puts it back.
2. Archive - the session moves to "Done" at the foot. Archiving a pinned session unpins it. Unarchive puts it back.
3. Pins and archives are kept in `state.json`, so they stay after a restart.

To search, click Search in the header, or press Ctrl+K. A window opens with a search box and the sessions found under it, newest first; the list on the left does not change. The box finds sessions by name and folder at once. From two letters on, it also searches what was said in each session: your messages and the agent's answers, not tool output or the agent's reasoning. A session found that way shows the matching line under its name, with the words marked. Pinned and archived sessions are found too, with an icon that says so. Up and Down move through the sessions found, Enter or a click opens one, and the X or Escape closes the window. The text you typed stays for the next time.

A dot at the right of a session's row says what it is doing. Hover over it to see the details:

1. Red - the agent asked something and is stopped until you answer. The hover text shows the question.
2. Blue - the agent is working.
3. Green - the agent finished while no tab showed this session. It goes when you open the session.
4. Red - the turn failed while no tab showed this session. It goes when you open the session. It looks the same as the waiting dot; the hover text tells them apart.

The green and red marks are kept only while the server runs. When you open the page, every session waiting for an answer also gets a notice with an Open button. So a question asked while no tab was open is not missed.

A new session has no folder: the agent works in the session's own scratch folder, `~/.eesha/scratch/<session id>`. The folders item in the footer (3.1) lists the session's folders; its **Add folders** or **Edit folders** button adds or removes folders, at any time:

1. Before the first answer, the first folder is where the agent starts, and the agent may use the others too.
2. After the first answer, the place the agent works in is fixed - the conversation started there. A session that started in a folder keeps that folder first. A session that started with no folder stays in scratch, and folders added later are extra places the agent may use.
3. After a turn, the bar above the compose box lists the files it changed in every folder of the session, with a diff, Undo and Keep. Files in the scratch folder are not listed. **Review all** in that bar shows every changed file's diff in one window, one under another, each with its own Undo. A file undone there or in the bar says "Undone".

<a id="specs"></a>

### 3.3 SDD

SDD (spec-driven development) always runs in a workspace. It is always on: there is no flag. Specs are listed in the **Spec explorer** of the panel (the checklist icon on the icon bar, 3.1).

1. **The Spec explorer** is a tree with four levels, one line each: the spec, the repos that have it, its stages, and each stage's sessions.
   1. **All lines are closed when the page loads**, except the ones that lead to the spec session you have open. A click on an arrow, a spec or a repo opens or closes it. **Collapse all** on the view's head closes everything. A closed line has a dot when something under it works or waits for you.
   2. **A spec** is one line, also when several repos have a spec with that name. Under the spec's name each repo shows the name of its own folder. A repo with more than one style in this workspace has the style in grey after its name.
   3. **Stages** are all listed, in the order they run. A stage whose file is not written yet has a grey name. On the right: "now" (its turn has come), "working", or "needs you" (its chat asked a question).
   4. **A click on a stage** opens its newest session, and its file as a tab. With no session on this machine it opens the stage's own page (point 4). **A click on a session** opens that session. The start page's spec links go to the spec's last session.
   5. **Search specs** keeps the specs with your text in their name. **Sort** on the view's head lists the specs **Recent first** (the default: the last change of a file, or the last message in a session) or **A to Z**. The choice is kept per workspace.
   6. **The pin** on a spec's line keeps the spec at the top. Pins are per workspace and kept in this browser.
   7. **Which specs show.** The specs made in this workspace, from every folder of it. Specs made in another workspace on the same folder are not listed. A spec no workspace here made (a teammate's, or one from Kiro) shows in every workspace that added its folder. In a main folder it shows in the first workspace on that folder.
   8. **New spec** is on the head of the Spec explorer. It makes the spec in the workspace's main folder.
   9. **Older specs.** A spec with no change in the last 28 days (the same time **Recent first** uses) is hidden. When some are hidden, **Load older specs** shows at the end of the list; a click shows them until the page is loaded again. A pinned spec, the spec of the open session and every search result show whatever their age.
2. **No specs:** the Spec explorer says so. In an archived workspace it says to unarchive the workspace to see its specs.
3. **New spec** first asks **How it runs**: an Eesha style, **Kiro** or **Spec Kit**.
   1. **Eesha style:** the kind ("[Custom] Feature" or "[Custom] Bug fix"), where it starts from (a line you type, an ADO work item, a GitHub issue, or files you already have, as full paths), and its name, which becomes the spec's folder name. **Create** writes `idea.md` with no AI and opens the first stage. Nothing runs until you press its Start button.
      1. For an ADO work item or a GitHub issue, type its number or link, or press **Pick…** to find it through your connectors, level by level, the same levels as `>` in the compose box (ADO starts at its work items, GitHub at its repos). The picked item's link goes into the box. `idea.md` records only which item it is; the first phase reads it through the connector tools.
      2. **Copy a built-in style** (a link in the window) opens **Copy a style**: pick the built-in style, where the copy goes (this workspace first, so it goes into git with the specs; or your profile, `~/.eesha/styles`, for this machine only), and its name. The window lists the files it copies. To offer the copy in New spec, add its name to `sdd.styles` in settings.json. A copy also puts `sdd-style.schema.json` beside `grammar.md`: the rules for what `style.yml` may say. It is written over on every copy, so it matches the Eesha Code you have.
      3. **Write one with AI** (a link in the same line) opens **Write a style with AI**: where the style goes, its name, and what it should do, in plain words. **Open the chat** copies the built-in Custom style under that name and opens a normal chat with a message in its box: your ask, the files to read first (`style.yml`, the rules file and `grammar.md` are attached), and to ask its questions before it writes. Nothing is sent until you press Send. A workspace style's chat is a chat of the workspace. A profile style's chat runs on `~/.eesha/styles`, because a chat may write only inside its own folders.
         1. A line over the chat names the style, with **Open style.yml** and **Check now**.
         2. After each turn that changed a file in the style's folder, a card over the message box says whether the style loads. It is the same check New spec makes. It loads: each kind of spec with its phases in order, and **Offer it in New spec**, which adds the style to `sdd.styles` in settings.json. It does not load: the error, and **Put the error in the box**, which puts it in the message box for you to send.
         3. The check only loads `style.yml`. A file a phase needs, such as a stage's instructions file, is only found missing when that phase runs.
   2. **Kiro:** the kind, a description and a name. **Create** makes `.kiro/specs/<name>`, opens the spec and starts its first phase in Kiro with your description. Each later phase starts a new Kiro chat with "Continue working on the ... spec" and writes only its own document (the two exceptions are below). Kiro must be in `ai.providers`.
      1. **Feature:** Requirements, Design, Tasks, Implementation.
      2. **Bug fix:** Bug analysis (`bugfix.md`: what happens now, what should happen, and what must stay as it is), Design, Tasks, Implementation. Kiro's task list for a bug starts with a test that fails because of the bug.
      3. **Feature, design first:** Design, Requirements, Tasks, Implementation. The requirements are written from the design, and that phase may also change `design.md`, to say which requirements it answers.
      4. **Quick spec:** one phase writes `requirements.md`, `design.md` and `tasks.md` in Kiro's Quick Spec mode, without stopping between them. Then Implementation. Design and Tasks still show as phases, so you can read and revise each document.
      5. The kind is kept in Kiro's own file, `.config.kiro` in the spec's folder, so a spec you started in the Kiro IDE shows with the right phases. Kiro also has a Verify First kind, switched off in Kiro 3.11.1: New spec does not offer it, and such a folder is shown as a Feature.
      6. If the first phase fails or you stop it before its documents are there, starting it again sends your description again. Text you type with the new start is sent instead.
      7. When Kiro asks about the spec, its question is a card in the phase chat. Pick an answer or type your own. A choice Kiro recommends is marked, with the reason when Kiro gives one.
   3. **Spec Kit:** a description only. **Open the chat** opens a new session with `/speckit.specify <your description>` in the box; press Send there. Spec Kit names the folder and makes the git branch. After that the spec is listed under Spec Kit, and its later steps (`/speckit.plan`, `/speckit.tasks`, `/speckit.implement`) start from their stages, as in any spec. Before a step, the spec's branch must be the one checked out. The folder needs Spec Kit set up first (`specify init --here`).
   4. **Kiro and Spec Kit have no Idea step.** Only Eesha styles write `idea.md`.
4. **A stage: its session and its file.** The session is in the middle. The stage's file is a tab in the editor area, named like `design.md · checkout`. Implementation opens `tasks.md`. A file that is not written yet has no tab; the tab opens by itself when the agent has written it. Tabs of other stages stay open.
   1. **A stage with no session** has a page that says what to do. Its turn has come: a box for anything the agent should know (it may stay empty) and **Start Design**. Its turn has not come: "Design comes first" and a button to that stage. It is done, but its session is not on this machine: a box to send a change, which starts a new session. The Idea has no session.
   2. **When a stage is done**, a line over the message box says so, with a button to the next stage ("Design is done. Tasks is next." - **Go to Tasks**). The button only goes there; Start starts the agent. For Implementation the Start and Stop buttons of the plan are in this place.
   3. **Runtime and model.** There is no picker: each stage runs on what style.yml and settings.json name for it, in the runtime's own default mode (Kiro's spec style always runs in Kiro's Spec mode, the bug analysis in its Bug Fix mode, and a quick spec's first stage in its Quick Spec mode). A mode like Plan would stop a stage from writing its document.
   4. **The file's top bar** is the same for a spec's file and any other Markdown file: the outline button, the path, Edit (then Cancel and Save), and the switch between the document, the plain file and its changes. A spec's file also has the review notes and what the last turn changed there. In a narrow editor area the outline starts closed. A box over the document says how many blocks the last turn changed and how many review notes are open, with **Notes to the chat**.
   5. **To open a file again** after you closed it, press **Open design.md** at the top of the session, or click the stage in the Spec explorer. **The ⋯ menu** beside it opens every written file of the spec, the stage's Prompt, the plan's Wave graph and plugin pages, each as a tab.
   6. **A stage's session is a normal session.** Each stage runs in one chat: the first draft in a clean session, every revise in the same chat. Implementation runs in one chat too: each wave goes on in the stage's newest chat, unless that chat is working, then the wave gets a new chat. It has Git, the Files view, Logs and Export like any session.
   7. **Typing in a phase chat** runs the turn on the phase's runtime and model, from style.yml and settings.json. Its box shows only the runtime: no Mode, Model or Effort buttons; to change the model, edit style.yml or settings.json. The runtime word still opens Handover, as in any chat. While another phase or wave of the spec works, a message is not sent, and a notice says why. When the plan stopped at a wave - you pressed Stop, or its agent stopped with a box unticked - that chat shows **Resume**. Resume sends "continue" into the chat and carries the plan on from there; any message you type there does the same.
   8. **Open questions.** When a document has questions under `## Open Questions` with no `A:` line, the next phase is blocked and the document's tab lists them, each with a box. Type the answer and press Enter or Save answer: it is written under the question as an `**A:**` line, and the block lifts.
5. **Plan commands.** A plan task that is a command, and a plan row's command button, run in this machine's default shell in the spec's folder. A notice says when it starts and how it ended, with the last lines it printed when it failed. A task's exit code ticks its box or not.
6. **Addresses.** A stage with a session has the session's address, and one without has `?spec=<name>&stage=<stage>` on the workspace's (3.1, point 8). Old `/sdd?` links go on to the spec's newest phase chat.
7. **Permissions.** A phase chat's box has the same permission level picker as any chat; it is hidden while the agent waits for your answer to a question. The level is kept per runtime, so a level picked in a phase chat is the level every chat on that runtime uses, and the other way round. A permission card from a phase's agent shows in its chat and waits for your answer. "This session" answers belong to that chat.
8. **Where its sessions are.** A spec's sessions are only in the Spec explorer, not in the Session explorer. A session whose spec is gone, or whose workspace is archived, shows in the Session explorer, so you can still open it. Search sessions (Ctrl+K), Recent and the start page list all sessions. Rename, Pin, Archive and Delete are in the ⋯ menu of the open session. Only SDD starts a phase; a message typed in a phase chat never moves the spec to another phase.
9. **The fake runtime** (for trying SDD without spending anything): turn on `"fakeRuntime": true` under `features` and pick **fake** as the runtime. It calls no model. It writes sample drafts, asks one question on each first draft, writes a small plan in Tasks, and ticks the tasks it is given in Implementation.
10. **Plugins.** SDD loads plugins from each workspace folder's `.eesha/plugins`, then from `~/.eesha/plugins`. So `sdd.uses` in settings.json can name a plugin of your repository. If that plugin ships its own page (`ui` in its manifest, for the spec panel or both), the page opens as a tab from the ⋯ menu of the spec's sessions. The page can ask the plugin for things, keep its own data, and start a phase. Plugins run in their sandbox unless the profile's settings.json says `"debug": true`. A changed plugin is read again when Eesha Code restarts.
11. **`>spec` in the message box** lists the specs of the session's workspace, one level at a time, like a connector's path.
    1. `>spec>new <text>` opens New spec with the text in the ask box.
    2. `>spec>NAME>` lists the spec's written documents (`idea`, `requirements`, `design`, `tasks`) and `all`. A document picked here goes to the agent with your message: the agent gets the file's path and reads it.
    3. The same level lists the actions: `open` (the spec as a tab), `resume` (go to its newest phase chat), `next` (start the next phase in a new chat), `plan` (open the plan), `notes` (the open review notes into the message box), `changes` (open the document the last turn changed), `stop` (only while the spec works) and `watch` (tie this chat to the spec). A row that cannot run now is grey and says why.
    4. **An action runs on Enter, and only when it is the whole message.** Nothing is sent to the agent. Written inside a longer message it does not run, and the log says so.
    5. **A normal chat is tied to a spec** in two ways: you used a `>spec>NAME>...` path in it, or one of its turns wrote a Markdown file inside a spec's folder. Then a line at the chat's top says "Tied to spec NAME", with **Open spec**. There is no untie: a tie stays for the chat's life; `>spec>OTHER>watch` moves it to another spec. The tie is kept in this browser only. The chat stays a normal chat: your own prompt and model, not the phase's.
12. **Limits:**
    1. SDD cannot start a workflow.
    2. A file SDD opens shows as a read-only tab in the editor area, and only from inside the workspace's folders.

### 3.4 Files, Git and the editor tabs

1. **Files view** - the session's folders as a tree (with no session, the folders of the workspace the page shows): git colours and letters on changed files, a dot on folders that hold them, a purple mark on files the agent changed in this session, and git-ignored items dimmed. A title-row button shows only the files the agent changed. Open tabs at the top lists the open tabs. Right-click a file for Open, Open and keep the tab, Add to context, Copy Path, Copy Relative Path, Show in Git and Show what the agent changed. **Add to context** (the + on a row, or dragging it onto the compose box) puts a file in your next message; on a folder it sends the folder's path to the agent. Ctrl+P finds a file and opens it. The tree only reads: nothing is made, renamed or deleted there.
2. **Git view** - the changes in the repositories of the session's folders. With no session open, it works on the folders of the workspace the page shows. Every button is yours: the agent never uses this view. The AI parts (the AI button for the commit message, the agent's changes) show only when a session is open.
   1. **Repositories.** Each session folder inside a git repository gives that repository. A folder that is not in one gives the repositories one level inside it. The Repositories pane lists each one with its branches, remote branches, tags and stashes.
   2. **The head** has Pull, Push, Sync and Switch branch as icons. Its "…" menu has Fetch, Pull (rebase), branches (create, create from, rename, delete, merge into this one, rebase onto), Stash all changes and the stash list (apply, pop, drop), tags (create, delete, push), remotes (add, remove), Undo last commit, and the tree / list switch.
   3. **Commit box.** Type the message, Ctrl+Enter commits. With nothing staged it asks to stage everything first. The wide button under it says Commit, Sync Changes or Publish Branch, as fits. The AI button writes the message for you: a hidden session on this session's runtime and model looks at the repository, may only read files and run read-only git commands, puts its message in the box, and is then deleted. Press it again to stop it. Its "…" menu has Commit all, commit and push, commit and sync, Amend last commit and Undo last commit.
   4. **Lists.** Merge conflicts, Staged Changes and Changes, as a flat list or a tree. Changes are split into "Changed by the AI" and "Changed by you". Rows can be picked several at a time and dragged between Changes and Staged Changes. Stage, unstage and discard work on one file, a group or everything. Discard asks first: a tracked file goes back to the staged copy or the last commit, and your edits on disk are lost; a new file git does not track is moved to `~/.eesha/trash`. A file can be added to `.gitignore`. A conflict row opens the file in the merge editor (point 6). When a merge or rebase stops, Continue and Abort show. A list's heading opens the All changes tab (point 5).
   5. **Graph** (closed at first) lists the commits with branch lines, branch and tag badges, a branch filter and Load more commits. A commit's menu can copy its id, open its All changes tab, revert it, cherry-pick it, put a tag on it, check it out with no branch (asks first), or **Undo commits till** here: it lists the branch's last 20 commits (Load more for older ones), and the picked commit and every newer one are undone. What they changed stays, staged.
   6. The buttons that change things are off while the agent works; reading still works. The view reads the repositories again by itself when files change and when a turn ends.
3. **File tabs** show the file in colour, with marks by changed and deleted lines. Click a mark to see that change under the line, with its buttons. The tab's icons switch between the views the file has: Doc (Markdown files only), File, Git diff and AI diff. Git's letter and the AI sparkle say how the file changed (hover for the words). Also: Find (Ctrl+F), Copy path, **Add this file to the message**, a **blame** switch that shows who last changed the line the cursor is on, and a **word wrap** switch in the status line (one setting for sessions and File explorer, kept in this browser). A Markdown file opens on **Doc**: the rendered document, with its outline, **Edit** and **Save**, as for a spec's file (3.3). The EARS words (WHEN, WHILE, WHERE, IF, THEN THE, SHALL) and MUST / MUST NOT are coloured there. Lines you pick go into the message box as a code block with the path and line numbers. A file with merge conflicts gets Accept Current, Accept Incoming and Accept Both links above each conflict.
4. **Diff tabs** show git's letter, +added and −removed counts, and Side by side / Inline. Changed words are marked, unchanged lines fold away, and arrows step through the changes ("2 of 4"). A switch hides changes that are only spaces. **Open file** opens the file. Stage, Unstage or Revert one block of changes, or only the lines you pick; Revert asks first. A diff of the agent's changes has its own purple Revert on each block. Every button that changes files is off while the agent works. A turn's diff can also switch between "What this turn did" and "Before the turn vs now".
5. **All changes tab** - every changed file of Changes, Staged Changes or one commit in one tab that scrolls. Each file is a fold with its own diff and the same block buttons, with Open file, and Discard and Stage (or Unstage) for the lists. A Markdown file can show as text or rendered. The head counts the files and lines, steps through the changes of every open file, and opens or closes them all.
6. **Merge editor** - for a file with merge conflicts: pick a side for each conflict, then **Complete merge**.
7. One click opens a file or a diff in the preview tab (its name in italics); the next single click replaces it. Double-click the row or the tab to keep it open. A session's file tabs come back after a reload: the Eesha server keeps them.
8. **Find a file** (Ctrl+P, or the search button in the Files view's title row) reads the names of every file in the session's folders each time it opens, up to 5,000 files. It skips `.git`, `node_modules` and everything git ignores. It finds by name first, then by path.

### 3.5 The chat

When a turn ends, or the agent asks you something, the page shows a desktop notification, even while you are looking at the session. The tab's title also gets "(Done)", "(Failed)" or "(Question)" in front until you click, type, or come back to the tab. Clicking the notification opens that session. The browser asks once whether the page may show notices, the first time you send a message. If you said no, only the title changes; allow it again in the browser's site settings for `127.0.0.1:7420`. A turn you stopped yourself gets no notice.

**The browser tab's icon** gets a dot for the session on the page: red while the agent waits for your answer, blue while it works. After a turn it is green (done) or red (failed), until you click, type, or come back to the tab. A page with no session has no dot.

**Text you typed and did not send** is kept in this browser, per session. It is back in the message box after a reload, and when you open the session again. Files you attached are not kept. It goes when you send it or delete the session.

**New since you left.** When you come back to a session and the agent did something meanwhile, a blue line "New since you left" shows where that starts. If the line is above what is on screen, a button over the message box goes to it. The line goes when you send a message or reload. You have left a session when another tab is in front, the window is minimized or fully covered, or the page shows something else. A window that is visible but not in use does not count as left.

**Find in this chat** (Ctrl+F, or the ⋯ menu) finds text in the whole session, also in the earlier turns that are not drawn yet. It searches your messages and the agent's answers, not tool calls, thinking or what helper agents said. It starts at the newest message that has the text. Enter goes to older ones, Shift+Enter to newer ones, Esc closes it. Press Ctrl+F again in the box for the browser's own find. In the editor, Ctrl+F still finds in the file.

In the compose box, "/" is for commands, "@" is for files and "#" is for tools and MCP servers. Type "@" and part of a name to search the session's folders; a picked file becomes a chip and goes with the message. When [ripgrep](https://github.com/BurntSushi/ripgrep) (`rg`) is on PATH, the search uses it and leaves out the files `.gitignore` leaves out. Without it, the search still works and skips only build folders like `node_modules`, `dist` and `bin`. With the `steering` flag on in settings.json, type "@" and the name of a `manual` steering file (the file name without `.md`) and that file goes with that one message.

Type "/" as the very first character of a message to see the runtime's own slash commands. Picking one writes "/name " into the box; type what follows and send it. A "/" anywhere else is plain text. The list is never fetched: each runtime sends it when a session starts, and it is kept in `commands/<runtime>.json`, so a new session shows the last list at once. A runtime you have not started a session with yet shows no commands. Copilot through the SDK (`ghcp`) has no list. Commands that would let the agent run tools without asking, or reach other folders (for example `/permissions` or `/add-dir`), are left out of the list and refused if you type them. So are Copilot's `/share` (and `/export`), which can publish the session as a GitHub gist, and `/remote`, which lets the session be used from GitHub.com and GitHub Mobile.

**Accept or reject what a turn changed.** Every turn that changed files gets its own list, so you decide turn by turn:

1. When the turn ends, the bar above the compose box lists the files it changed, with lines added and removed. Click a file to see its diff.
2. **Keep** accepts the changes. **Undo** rejects them: a changed or deleted file gets its old content back, and a file the turn added goes to Eesha Code's trash. Undo works on one file or on every file of the turn.
3. **Review all** shows every changed file's diff in one window, one under another, each with its own Undo.
4. If a file changed again after that turn, Undo asks first, because it would lose the later change too.
5. Every turn's changes stay in the **AI changes** view of the panel (3.1). **See all changes** in the bar opens it.
6. Only files in the session's folders are listed, not the scratch folder. The running turn has no Undo.

To take back more than one turn, use the go-back arrow below.

Under each of your messages, while the agent is not working, are a pencil and a go-back arrow. The arrow, "Go back to here", removes that message and everything after it from the session. A dialog asks first. It lists the files changed since that message, with "Also put my files back" ticked, and says what happens to the agent's conversation. Only files in the session's git folders are listed; files git ignores and the scratch folder cannot be put back. The session as it was is kept as a copy named "<title> (before going back)", folded under the session in the Session explorer (3.2). Afterwards the message is back in the compose box with its files. The pencil turns the message into a text box; Send asks the same way, goes back, then sends the new text with the message's files. On Claude (both runtimes) the agent's conversation is cut at the same point for free, so it forgets the later part. On Kiro it is cut at the same point too: Kiro's saved conversation is copied up to just before that message, the agent goes on in the copy, and the old conversation stays in Kiro's own list. Copilot, and Claude or Kiro when the message cannot be found in its saved conversation (after a compact, say), start a new conversation instead. In that case what was said before goes with your next message as a file, the same file a Handover writes. Going back also stops the background jobs started after that message and cancels the wakeups set after it (3.12).

A tool call that is still running has a stop button on its row. It opens "Stop this command?" with an optional reason. Stop stops only that call; the turn goes on. The agent is told "User stopped this command." and, if you typed a reason, "Reason: ..." after it. Claude (`claude`) and Copilot (`ghcp`) get those words as the call's result. Kiro 3 writes the call's result itself, so it gets them as a message straight after. Kiro can stop a call only when its background jobs are on for the session. A call the runtime cannot stop (another runtime, or a call that is not a command) stays running, and the chat says why. Stop in the message box still stops the whole turn. After Stop the agent gets 5 seconds to end the turn. If it does not, Eesha Code stops waiting, says so in the chat, and the turn ends as stopped. The next message goes to the same conversation.

**Tool calls in the thread.**

1. An opened tool call shows a text of 10 lines or fewer whole. A longer one shows its first 3 and last 3 lines, with their real line numbers, how many lines are not shown, and **Open full output** (or input, or diff), which opens the whole text in an editor tab. The chat's own file keeps only the short form; the whole text is kept in a file beside it.
2. A running command shows what it prints while it runs, on Claude, Copilot, Kiro and the other ACP runtimes: its row shows the last 3 lines. A runtime that sends nothing until the command ends gets a small note that says so.
3. The drawer button beside Stop on a running command's row opens the drawer's Run tab on that command (3.1); a second click closes it. While the drawer is open on Run, each new command shows there by itself, until you close the drawer or go to Jobs or Logs.
4. **Helper agents.** On Kiro and on Claude over ACP, the text, thinking and tool calls of a helper agent (a sub agent) carry its name. Back-to-back rows from one helper agent fold into one line under its name: while it works, it says "working", how many tool calls so far and the newest one; once done, how many tool calls and the first line of its last answer. Click to open it. Its questions and errors stay outside the fold.
5. The chat draws only the last 20 turns at first. **Show N earlier turns** draws 20 more.
6. **A question from an MCP server.** On Kiro and Copilot, when a server's tool asks you something while it runs, the question is a card in the session: type an answer, or pick from the server's choices. A form with a yes/no or a number in it, and a request to open a web page, are not shown; the server is told you declined.

When the agent makes a plan, it shows above the compose box: "Plan: 2 of 5 done" and each step marked done, doing or not started. It is open while the agent works and folds to one line when the turn ends; click it to open or fold it. A reopened session shows its last plan. Claude (both runtimes) and Copilot (both runtimes) send plans; Kiro does not.

On Kiro v3, a message you send while the agent works joins the running turn. The thread says it is waiting, then that Kiro added it. A message with files or images attached goes as a second prompt instead, and waits for the turn to end.

**Links in a reply.**

1. A web link opens in a new browser tab, never in place of Eesha Code.
2. A file or folder path can be clicked when it is in inline code (`src/app.ts`, `src/web/`) or in a markdown link (`[app.ts](src/app.ts)`, `[web](src/web)`). A path in plain text or in a code block cannot. The AI is told to write paths in one of these two forms: relative to the folder it works in, and as a full path only for something outside that folder. Full paths, `file:///` links and spaces written as `%20` work in a markdown link too.
3. In inline code, a path counts when it has a folder and ends in a file extension or a known name (Dockerfile, LICENSE, .gitignore), starts at a drive or the home folder, or ends in a slash (a folder). `v3.2`, `react-dom/client` and `/api/chats` do not count.
4. A file inside the session's folders or its scratch folder opens as an editor tab, up to 2 MB, and text only. A file outside them opens in the system's own app for it. Programs and scripts (.exe, .bat, .ps1, .js and the like) are never opened from chat: a notice says so.
5. A line number after a path (`app.ts:42`) is dropped for now: the file opens at the top.
6. A folder opens in Explorer or Finder.
7. A file in the session's artifacts folder opens too: a design in the Design tab, a text file as a tab, anything else as in point 4.
8. A relative path is looked for in the folder the AI works in first, then in the session's other folders, its scratch folder and its artifacts folder. The first place that has it is opened.

**Download on a code block.** Every code block in chat and on the spec page has a download icon next to Copy. Shell command blocks do not (they have Run, below). The file name is the one the AI writes after the language on the block's first line (`ts src/utils/slug.ts` or `ts title="slug.ts"`), without its folders. With no name, it is "snippet" plus the language's usual ending, or `snippet.txt`. Chrome and Edge open the Save-as window with the name filled in; closing it saves nothing. Other browsers save to the Downloads folder.

**Steps as a card.** When the AI gives you things to do by hand, it is told to put them in a `steps` code block, with each `## ` line starting a step. The chat draws the block as a card:

1. The open step shows in full. The done steps fold into one line above it, the steps after it into one line below it. A jump list and **Show all** open any step.
2. **Done, next step** ticks the open step and opens the next one not done. **Skip** opens the next step. **Undo** clears a tick.
3. Ticks are kept in this browser, per chat, and stay after a reload. They go when the chat is deleted.
4. The spec page draws the same card. Its ticks are kept by the block's text.
5. A block with no `## ` line shows as normal text.

**Run on a command block.** When the agent writes a shell command in a code block (bash, sh, shell, zsh, fish, powershell, pwsh, ps1, ps, cmd, bat or batch), the block's header has a shell list and Run beside Copy:

1. The block's language picks the shell it starts on: PowerShell for a powershell block, Command Prompt for cmd or bat, Git Bash (Windows) or bash (Mac, Linux) for bash or sh. The shell you picked last wins when it is of the same kind, and is kept in this browser.
2. Run starts the command once, in the session's folder. With several folders a window asks which one.
   1. **Machines.** After this computer's shells, the list has the machines from Settings › Machines (3.8): another computer reached by SSH, a Vagrant box or a Docker container. Pick one and press Run: the command runs in the machine's folder, and what it prints shows under the block the same way. The AI never runs anything on a machine; you pick where each block runs, for that block only. Run as admin is hidden when a machine is picked. Edit workspace › Machines hides the machines a workspace does not use.
3. What it prints shows under the block as it comes, with Stop while it runs, and then the exit code and the time. Colour codes are taken out. Only the last 200,000 characters are kept.
4. Nobody can type into it. A program that asks a question gets "end of input", and full-screen programs (vim, top) do not work.
5. Nothing is kept. Opening another session or reloading the page stops a run still going. A run whose page closed stops 30 seconds later. On Windows, a program started from Git Bash may keep running after Stop; PowerShell and Command Prompt stop everything.
6. Windows only: Run as admin (a small play with a person in a top hat at its corner, before Run) opens the picked shell in its own window as administrator, once you say Yes to the Windows prompt. The window shows the command and runs it only when you press Enter. Close the window to cancel. After that the window stays open as an admin shell in the session's folder. What the command prints shows only in that window, not under the block. That window gets your own Windows environment variables, so the names settings.json keeps away from commands are not kept away there.

### 3.6 Connectors

A connector gives the agent's sessions something more to work with. There are six: **Azure DevOps**, **GitHub**, **Memory**, **Background jobs**, **Skills** and **Designs**. They belong to the whole machine, not to one folder or session. Open them in Settings › Connectors.

**Every connector has a switch, on or off.** One that is off adds no text and no tools to a new session. A session that is already running keeps the text it was given, but the connector's tools are refused at once. Your choices stay when you turn a connector off.

1. **Azure DevOps and GitHub** start off. Turn one on, and its card shows what comes next: sign in, then connect. Sessions get it once it is on and connected. See Azure DevOps and GitHub below.
2. **Memory** is on from the start. Its Settings button opens its choices. See Memory below.
3. **Background jobs** is on from the start (3.12). Off: the agent cannot start jobs or set wakeups. Jobs already running and wakeups already set still finish, and your own schedules go on.
4. **Skills** is on from the start (3.7). Off: the agent is told of no skills by Eesha Code. A runtime may still find skills by itself.
5. **Designs** is on from the start (3.15).

#### Azure DevOps and GitHub

They let the agent read Azure DevOps and GitHub, and change them where you allow it. You can also connect them with `eesha connect` (section 3).

1. **Sign in.** Once it is turned on, each card has Sign in, which runs the program's own sign-in: `az login` for Azure DevOps, `gh auth login --web` for GitHub. The browser opens, and GitHub's one-time code shows on the card. If you are already signed in, the card says who. If the program is not installed, the card says how to install it. Install pages: [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) for Azure DevOps, [GitHub CLI](https://cli.github.com) for GitHub. Eesha Code never keeps a password; it asks `az` or `gh` for a short-lived token and keeps it in memory only.
2. **Connect (or Edit)** opens a window with two parts:
   1. **What is in reach.** It starts with what your folders' git remotes point to. Then GitHub lists your account and its organizations, each with its repos; tick an owner for all its repos, new ones too, or open it and tick only some. Azure DevOps lists each organization you belong to with its projects; ticking an organization ticks the projects it has now, not ones made later. You can add more by hand (`owner`, `owner/repo`, or `org/project`). Save needs at least one ticked.
   2. **Each source: Off, Read, or Read and write.** Azure DevOps: work items, saved queries, repos, pull requests, build pipelines, release pipelines, wiki and test plans. GitHub: repos, files and history, pull requests, issues, actions, releases, discussions and projects. Some are read only. GitHub Projects starts Off and needs `gh auth refresh -s read:project` first.
3. **`>` in the message box** points the agent at one item, one level at a time: `>ado>workitems>12345`, `>github>owner/repo>pulls>12`. `mine` right after `>ado>` or `>github>` lists your own items (assigned to you, opened by you, to review). On send, each path adds one line for the agent with what it is, its title, state and link; the agent reads the rest with its tools. The thread folds those lines under "Also sent to the agent".
4. **Every change asks you first,** in a window with Deny and Allow, whatever the permission level. The window names the project or repo the change goes to. A project or repo out of reach is refused without asking. With no tab showing the session, the change is refused.
5. **Only sessions started after connecting, or after turning it on,** get the connector tools.
6. **Kept lists.** Lists of projects, repos, pipelines and the like are kept for a while in `cache/connectors.json`, so the `>` menu fills at once. When a kept list was used, the last row says how old it is and fetches it again when picked. The kept lists for a connector go after any change it makes, after a sign-in, and on Disconnect.
7. **Disconnect** forgets the choices. The `az` or `gh` program stays signed in, and the switch stays on, so you can connect again. To stop for a while and keep the choices, use the switch.
8. **What a session made.** Each session keeps a list of the new things its connector writes made: pull requests (GitHub and Azure DevOps), GitHub issues and releases, Azure DevOps work items, build runs and releases, and GitHub workflow runs. The footer's link icon shows the list (3.1).
   1. Updating an issue or a work item this session made marks it changed. Comments, votes, approvals, cancels and re-runs add nothing. A write that fails, or that you say no to, adds nothing.
   2. GitHub gives no id for a new workflow run, so its link is the workflow's page of runs. The AI gets this link too.
   3. The list is saved per session and is deleted with the session.

#### Memory

Memory is a connector too, with nothing to sign in to. It keeps short facts between sessions: a preference of yours, a decision and its reason, a fact about some code. It is Eesha Code's own, so Kiro, Claude and Copilot sessions all get the same memories.

1. **Three levels.** A global memory goes to every session. A workspace memory goes only to sessions of that workspace. A folder memory goes to any session that has that folder. A folder is known by its path on disk.
2. **What a session gets.** Every new session is told the titles of the memories it can use, up to 60, the global ones first, each with the day it was last changed. It gets tools to list, search and read them, and to save, change and delete them. A search finds memories with any of its words, the best match first. The agent is told to save when you correct it, confirm a way of working, make a decision or ask it to remember something; to write the fact itself as the title, then why and how to apply it; and to check an old memory before it relies on it. When it saves one that looks like another, it is told which, so it can keep just one. A session reaches only global, its own workspace and its own folders. A session with no folder reaches only global.
3. **Settings › Connectors › Memory** has the on/off switch. Its Settings button opens these choices:
   1. What the agent may do: Read, or Read and write. It starts on Read and write. Used from the next session start.
   2. Ask me before the agent saves, changes or deletes a memory. Off to start with: the agent does it and the session shows a short notice. On: a window with Deny and Allow, every time, and the change is refused when no tab shows the session.
   3. The memory Claude, Kiro and Copilot use. Each keeps a memory of its own. You pick one for each, and it counts from the next session start:
      - **Eesha Code's**: the runtime's own memory is off in Eesha Code's sessions. Copilot CLI has no switch for a session, so there only its saving is stopped; what it saved before may still be used.
      - **The runtime's own**: it uses its own, and is told to save everything in Eesha Code's too, so your other runtimes know it. When it saves only in its own, the session says so with a **Save here too** button, which sends the agent a message asking for it. With "What the agent may do" on Read, it saves only in its own.
      - The first message to each runtime asks you, once. With no tab open (a schedule), Kiro and Copilot go on with Eesha Code's, and Claude waits for your pick.
      - Copilot keeps its own memory of a repository on GitHub, where others who use Copilot in that repository get it too.
      - Only Eesha Code's sessions are changed, never the runtime in your terminal. With Eesha Code's memory off, the runtime's own is left as it is.
      - "Ask me before the agent saves" is for Eesha Code's memory only. Claude saves to its own without a question. A save by Kiro or Copilot to its own follows the permission level you picked.
4. **Settings › Memory** lists every memory in groups: Global, each workspace, each folder. Add a memory, Edit its text or move it to another level, or Delete it. A memory shows who wrote it: you, or an agent. "Folder moved…" on a folder group gives its memories to the folder it is now, after a move or a rename.
5. **`>memory` in the message box** puts one memory into a message: `>memory>global>12`, `>memory>workspace>7`, `>memory>folder>3`. The number is the memory's id.
6. **Where it is kept.** One database file, `memory.db`. Nothing is written into your folders, so git never sees a memory.
7. **Phases of a spec** get the memory tools, but are not told the titles: a phase runs with the spec's own instructions only. They always use Eesha Code's memory alone, whatever you picked for the runtime.

### 3.7 Instructions, skills and tools turned off

1. Put text in `.eesha/system.md` in a session's folder and every runtime gets it as extra instructions. `.eesha/kiro.md` beside it goes to Kiro runtimes only. With several folders, every folder's files are used. The text is read when a session starts or reopens.
2. Settings › Runtimes › Denied tools takes a runtime's own tools away (see 3.8). The agent is also told which tools are off.
3. Each runtime gets them its own way: Kiro v3 as a steering file that stays after a compact, Claude over ACP and both SDK runtimes added to their system prompt, and other ACP runtimes in front of the first message. Most runtimes really lose a turned-off tool; on Kiro v3 and other ACP runtimes it is refused when the agent asks to use it, with a row in the thread that says why.
4. Session details › Steering (3.1) lists the files the session uses.
5. **Skills.** A skill is a folder with a `SKILL.md` file: a header with the skill's `name` and a one-line `description`, then the steps. The folder can hold scripts and other files the steps use. `SKILL.md` is the open format from agentskills.io, so skills you already have work as they are.
   1. Eesha Code reads skills from four folders, closest first: `.agents/skills` and `.claude/skills` in each of the session's folders, then `~/.agents/skills` and `~/.claude/skills`. One skill is one folder directly inside one of them. In a worktree workspace the session's folder is the worktree, so a work item sees the skills on its own branch.
   2. Every session, on every runtime, is told each skill's name and its one line. The agent reads a skill's full text, and its other files, through the `skill_read` tool on Eesha Code's own MCP server. It asks no permission: it reads only inside a skill's folder.
   3. Eesha Code never runs a skill's script. The agent runs it as a command, and that goes through the permission check like any command.
   4. Two skills with one name: the closest wins. A skill with no `SKILL.md`, no header, or no `name` or `description` is left out, and the server log says why. A skill from a session's folder comes with the repository, so its text reaches the agent marked as the project's own text, like `CLAUDE.md`.
   5. Limits: a description is cut at 1024 characters, at most 50 skills are told at the start (the rest are listed by `skill_read`), and a file is cut at 32,000 characters.
   6. The folders are read again for every new session, so a new skill counts from the next session, with no restart.

### 3.8 Settings

**Settings**, the gear at the foot of the icon bar, opens the settings page. A grey column on its left has the menu, with an icon for each section. Each item is its own address (`/settings/general`, `/settings/connectors`, `/settings/memory`, `/settings/runtimes`, `/settings/hooks`, `/settings/machines`, `/settings/environment`, `/settings/storage`), and `/settings` opens General. Moving from one section to another does not load the page again: only the section changes, and it opens at its top. Back and Forward work. Clicking the section already open does nothing. The hidden Features page (point 8) is not in the menu. Each setting is a row: its name and a grey line about it on the left, its control on the right. Each change is written to `settings.json` at once.

**Search settings**, the box over the menu, finds a setting in any section. Type part of its name, or another word for it: "dark" finds Theme, "font" finds Text size. Every word you type must match, in any letter case. While the box has text, the menu shows what is found instead, grouped by section, with how many. Click one, or press Enter for the first one, to open its section; the setting gets a blue ring. Esc or the X empties the box and brings the menu back. The box finds the settings of each section, each runtime and its Denied tools box, each environment variable and each connector. It does not look inside the settings.json text or the memories. The box is empty again each time you come to Settings from another page.

1. General:
   - **Look** - Dark, Light, or Follow the system. Every open tab changes at once, with no restart.
   - **Open pages in** - **App window** (the default): Chrome or Edge with no address bar or tabs. **Browser tab**: `eesha start`, `eesha open` and `eesha restart --open` use the default browser, Ctrl+click, Shift+click and the middle button on an Eesha link open a normal tab, a right-click shows the browser's own menu, and File explorer and Chat about this open a normal tab. Saved as `windows` (section 4). Every open tab picks it up at once.
   - **Editor area** - where files open: **Right** of the session (the default), or in the **Center** with the session on the right (3.1). Saved as `editorArea` (section 4). Every open tab changes at once.
   - **Text size** - A- and A+ make the text and icons on every page one px smaller or bigger, from 11 px to 24 px (16 px to start with). The page changes at once; the size is written to `settings.json` when you stop pressing. Reset puts it back to the start size. Every open tab changes too.
   - **Working folders** - the folders where you keep your code, with Add a folder… and a remove button on each. See `workingFolders` in section 4.
   - **Server › Port** - used from the next start. The link changes with it. A port you type is saved when you leave the box or press Enter. "Pick a free port" puts a port nothing uses now in the box and saves it.
   - **settings.json** - the whole file as text, for everything else (MCP servers, your own ACP agents, env rules, settings per runtime). It is checked before it is saved; a file with a mistake is not saved, and the page says what is wrong. Revert and Save stay at the bottom of the window while the page scrolls. To edit the file in VS Code or Kiro instead: at every start Eesha Code puts `settings.schema.json` beside `~/.eesha/settings.json` and adds the line `"$schema": "./settings.schema.json"` to the file when it has no `$schema` line, so the editor completes keys and marks mistakes as you type.
2. Connectors - turn each one on or off: Azure DevOps, GitHub, Memory, Background jobs, Skills and Designs, with the settings of the ones that have some (see 3.6).
3. Memory - every saved memory, to add, edit, move and delete (see 3.6). The memories are not in `settings.json`.
4. Runtimes - one row per runtime, with everything set for it:
   - Its name, a "Built in" or "Yours" tag, and whether its program was found (the same check as `eesha doctor`): a green dot and the path shortened (hover to see all of it), or a grey dot and "Not found on this machine". Runtimes not found are listed last, faded.
   - **Set as default** - the runtime a new session starts on (written as `ai."ai@1".provider`); a session already started stays on its own runtime. The default runtime has a green "Default" tag instead of the button.
   - **Enabled / Disabled** - the switch at the right end of the row. An enabled runtime shows in the runtime picker. Until you change one, only the runtimes found are enabled. At least one stays enabled, and the default cannot be disabled - set another one as default first.
   - **Denied tools** - a box under the row: the runtime's own tools to take away, by name, separated by commas, for example `fs_write,fs_read` (`eesha.runtimes.<id>.toolsOff`). Copy a name from the log: each tool call's line shows it in brackets after the title. Saved when you leave the box or press Enter. Used from the next session start or reopen. A runtime not found has the box only when tools are already denied for it.
   - **Add a runtime** takes an id, a command and its arguments. Before it is saved, the program is started once and sent ACP's first message; it is added only if it answers as an ACP agent within 20 seconds. It is stopped right after, and no session is opened. It is saved in `ai.acpAgents`. Environment values go in the settings.json text box.
   - Runtimes you added ("Yours") can be removed. Built-in ones cannot.
5. Hooks - one row per hook (when it runs, which kinds of tool call, the command, the timeout), **Add a hook** below them, and Remove on each. See 3.16. Writes go only to `~/.eesha/settings.json`, and the server uses the new list at once.
6. Machines - the other computers a command block can run on (3.5). **Add a machine**: under Start from, pick SSH to Windows, SSH to Linux, Vagrant box or Docker container; it fills the shell, the command and its arguments. Put your host or container in place of HOST or CONTAINER, give it a name, and set the folders only if needed. Add writes it to settings.json and runs **Test** once. **Edit** opens the same window; **Test** runs again and shows the machine's answer in green, or "Not reached" in red with what came back. Rules:
   - The command is a program on this computer that opens a shell on the machine and reads what to run from its input. `shell` is `sh` (Linux, macOS) or `powershell` (Windows, which needs Windows' OpenSSH server).
   - It must not ask for a password (use an SSH key; `-o BatchMode=yes` makes `ssh` fail at once instead of waiting) and must not open a terminal there (Vagrant needs `--no-tty`, Docker needs `-i` without `-t`).
   - `folder` is where the command runs on the machine. `hostFolder` is where the program starts on this computer (Vagrant needs the folder with the Vagrantfile).
   - Machines live only in `~/.eesha/settings.json`. A workspace's `.eesha/settings.json` that sets `machines` is an error.
   - A command that needs a terminal (`sudo` asking for a password, `top`, an editor) does not work. Stop ends the command on the machine too, except on a sh machine with no `setsid` (macOS, Git Bash), where a program it started can keep running.
7. Environment - one row per environment variable of the server, by name only, never its value, with a switch. Switched on ("Passed on"), the variable reaches the agents, their MCP servers and every command Eesha Code runs. Switched off ("Kept back"), it is kept away from all of them, and its name is written into `env.denied` in settings.json. PATH, TEMP and the home folders always pass, so they are not listed. The box over the list keeps only the names that have what you type. A change holds for whatever starts next. The list is read when Eesha Code starts, so a variable set after that shows after a restart.
8. Features (Experimental) - hidden for now. It opens only at `/settings/features?showFF`, typed by hand; no link in the app adds `showFF`. Without it, `/settings/features` opens General. The menu never has a Features item, not even on the Features page, and the search does not find it. One row per feature flag that matters on this page, with what it does and a switch: `steering`, `sessionCost` and `hideCopilotPremiumRequests`.
9. Storage - Trash, with how many files are in `trash/` and their size, and Empty trash; and the scratch folders of deleted sessions, with how many and their size, and Remove. Each asks first. Neither can be taken back. Under them, **Worktrees** lists the folders under `~/.eesha/wt` (3.13): each with its path and the workspace or session that uses it, or "Not used", with Remove.

A session on screen picks a change up at once; a turn already running keeps what it started with.

### 3.9 Updating Eesha Code

Click the version in the footer. It does one of two things:

1. **Installed from npm:** it asks npm for the newest version, using your own npm settings (so a work registry or proxy is used). If there is a newer one, the window shows **Upgrade to X**. On click the server stops, `npm install -g @eeshaai/code@X` runs, and Eesha Code starts again on the same port. If the install fails, the version npm left in place is started again and the page says so.
2. **Built from source** (also a copy made with `npm link`): one click runs `npm run build` in the Eesha Code folder and restarts the server. No window, no question. If the build fails, the old server keeps running and a notice shows the end of the build output. There is no `git pull`: it builds what is on disk.

Either way, while a session is working or a background job runs (3.12), it says so and asks whether to go on. Say yes and those turns and jobs are stopped by the restart. The page reloads by itself when the server is back, and a notice says what happened. npm is only asked when you click; nothing is checked at startup.

### 3.10 Keyboard shortcuts

Cmd in place of Ctrl on a Mac. The keyboard button in the header (More › Keyboard shortcuts when the Evaluator is on), or Ctrl+/, lists them:

1. Ctrl+Shift+O - new session, in the current session's first folder.
2. Alt+↑ / Alt+↓ - the session above or below in the list. Archived sessions are skipped.
3. Alt+Shift+↓ - the next other session that waits for you.
4. Ctrl+K - search sessions.
5. Ctrl+E - Recent: the last sessions and specs you opened.
6. Ctrl+B - show or hide the panel.
7. Ctrl+Shift+E - the Files view; pressed again, it hides the panel.
8. Ctrl+Shift+G - the Git view; pressed again, it hides the panel.
9. Ctrl+J - open or close the drawer.
10. Ctrl+Shift+U - the drawer's Logs tab.
11. Ctrl+P - find a file in the session's folders and open it (needs a folder).
12. Ctrl+F - find in this chat (3.5). Pressed again, the browser's own find opens.
13. Enter sends the message; Shift+Enter is a new line.
14. Esc - close the open menu or window. With none open and the message box in focus, it stops the running turn.
15. Ctrl+Enter - commit, in the Git view's message box.
16. Ctrl+/ - the list of shortcuts.
17. Typing a letter when nothing has the focus starts typing in the message box.

While the page has the focus, some of these replace a browser key, for example Ctrl+Shift+O (the bookmarks page), Ctrl+K and Ctrl+E (search from the address bar), Ctrl+P (print), Ctrl+F (find in page) and Ctrl+J (the downloads list).

### 3.11 The Evaluator

The Evaluator sends one message to a few **variants** at once and shows their chats side by side, so you can compare runtimes, models and small changes of setup on the same task. A variant is a runtime, a model, a mode, an effort, and optionally its own text. A variant's message is the **common message**, then a blank line, then **its own text**. **Each variant gets one message, never a second**: a variant that got two is not a fair comparison any more. To try something else, make a new variant. The Evaluator never says which variant did better and never says whether a variant did the task: it shows numbers and chats, and you decide. The report marks the lowest number in a row in green (7.1.1); that is a number, not a verdict.

More › Evaluator in the header opens it, in the same browser tab. Its addresses: `/eval` is the list, `/eval/<name>` is one evaluation live, `/eval/<name>?variant=<variant>` is one variant's column as wide as the page, and `/eval/<name>?view=report` is the report. The pages keep explaining text off the screen: **Help** at the top of each page opens it in a window.

1. **New evaluation** (`/eval`). **Everything is typed here**: the name (letters, digits, `-` and `_`, up to 60), the full path of the folder to work on, the saved task, the common message, and one to six variants with their setup and own text. **Create and send** makes the copies, sends every variant its one message at the same moment, and opens the evaluation. Under the form is the list of the evaluations already made, each with a link to its report.
   1. A variant's message is the common message, then a blank line, then the variant's own text, then the saved task's closing lines. Either the common message or the own text can be empty, not both. A variant left with nothing is named, and nothing is made.
   2. When the copies are made but the message does not go, the evaluation stays. The form says why, and the evaluation's page has Send to all.
   3. **Saved task**, over the common message: a message kept under a name, so the same words go to every variant today and to a new model in six months. Picking one puts its text in the common message, for you to read and change. When you already typed something there, it asks first: **Replace** or **Keep mine**. The task stays picked either way.
      1. Built in, for any backend code: Find and Find-and-fix for security problems, cache problems and error handling problems; Find missing tests and Add the missing tests.
      2. A **Find** task gets closing lines added when sent: change no file, and list every finding in one form (file, line, severity, problem). A **Fix** task gets: fix what you find, and list it in the same form. The report then shows the findings side by side (7.2).
      3. Your own: one `.md` file each in `~/.eesha/eval-tasks/`. The file's name is the task's name. The text is the message. Optional first lines give a title and a kind:

         ```
         ---
         title: Find slow database calls
         kind: find
         ---
         Look for database calls inside loops in this folder.
         ```

         `kind` is `find` or `fix`. With no `kind` the text is sent as it is, and no findings are asked for. A file named like a built-in task replaces it. The list is read again each time you open it.
      4. The closing lines come last, after the variant's own text, so the form the findings are asked in is the last thing the model reads.
      5. The closing lines are kept with the evaluation when it is made. A variant added later gets the same lines, even when you changed or deleted the task file since, or a newer Eesha Code asks for findings another way.
2. **A variant's setup.** It is fixed once the evaluation is made. To try another setup, use Copy as new variant (5.8).
   1. Name. With no name it gets the evaluation's name and a number: `login-refactor-1`.
   2. Runtime and model.
   3. Mode, for a runtime that has modes (Kiro v3, Claude's Plan).
   4. Effort, for a model that takes one.
   5. Own text. Added under the common message for this variant only. Use it to compare two wordings of the same task.
3. **Each variant works in its own copy of the folder.** Nothing a variant does touches your folder. All copies are made at the same time.
   1. A folder in git: each copy is a new git repository that starts from your folder as it was when the evaluation was made - your uncommitted changes and new files too, but not the files git ignores (so no `node_modules`: say `npm ci` in your message when the task needs it). Only that one starting commit is fetched into the copy, not the older history, so a large repository copies quickly; `git log` in a copy shows that one commit. The copy has no remote, so a variant cannot push and cannot touch your branches. Git submodules are not copied.
   2. Your repository keeps the starting point as a commit under `refs/eesha/evals/<name>`. Your branch, your index and your files are not changed by it. Deleting the evaluation removes it.
   3. A folder not in git: a plain copy of every file in it. On Windows robocopy makes it, many files at a time.
4. **Nobody is asked.** A variant never shows a permission card and its agent gets no question tool, because waiting for you would spoil any comparison of time.
   1. Every tool call inside the variant's copy runs.
   2. A tool call that names a file outside the copy is refused. The agent is told why, and the thread shows the refusal.
   3. A shell command is checked only as far as the runtime itself reports the paths it touches. This is the same limit a normal session has.
   4. The memory can be read and not changed. A connector's change is refused; reading through a connector works.
   5. A turn that runs too long is stopped by the runtime's own time limit, as an SDD phase is.
   6. A Claude variant, before you picked a memory for Claude (Settings › Connectors › Memory, see 3.6): it runs with Claude's own memory and without Eesha Code's. It is not asked and not held back. After that it reads Eesha Code's memory like every other variant, and Claude's own too when you picked that.
5. **Live** (`/eval/<name>`). **This page only watches; nothing is typed here.** At the top: the folder, the commit the copies started from, and the date; then **Live** and **Report**, **Help**, **Add variant** and **Delete evaluation**. Under it the common message and the saved task exactly as they were sent, read only - empty too, when it was sent empty. They are saved with the evaluation, so you see them when you open it months later. Then one column per variant. Three columns fit a narrow window; with more, the row of columns scrolls sideways.
   1. A column is that variant's own chat: the same thread and tool rows as a session. Its head shows the variant's name, its setup, "own text" when it has one (hover to read it), and Not started, Working or Done.
   2. A column has no message box and no pickers: no second message, no Compact, no Handover, no Go back, and no change of runtime, model, mode or effort.
   3. **Stop** in a column's head, while that variant works, ends its turn. The other variants keep working. The report then says the variant was stopped and gives it no green (7.1.1).
   4. **Send to all** is there only when no variant got its message - when the send at create did not go. It sends the kept message. A variant counts as sent the moment its send starts, so a second press right after sends nothing. An evaluation made before the message was typed on the create form has no kept message: each variant then gets only its own text, and one with none is named.
   5. **Send to new variants** is there once a variant was added later. It sends the kept common message with the new variant's own text, and the saved task's closing lines (1.3), only to the variants that have not had theirs. The others are left alone, and may still be working.
   6. **Remove** in a column's head removes that variant: its session ends, then its copy, its chat and its saved values go. Not while it works, and not the last variant (delete the evaluation instead). It cannot be brought back.
   7. **Full width** shows one column alone; **Show all columns** brings the others back. The other variants keep working meanwhile.
   8. **Copy as new variant** is there once the variant got its message. It opens a new variant's form with the same setup and own text, for you to change one thing. The old variant stays as it was, so its numbers stay about one setup.
   9. **Retry** in a column's head is there once the variant got its message and is not working. It asks once, then runs that variant again from the start: its session ends, its copy, chat and numbers are thrown away, it gets a new copy and the same message the others got (common message, own text and the saved task's closing lines). Its name, setup and place stay. In git the new copy starts from the evaluation's starting commit, so it gets the same files as before; outside git it is a copy of your folder as it is today. If the message does not go, the variant waits for Send to new variants. The old run cannot be brought back.
6. **Add variant**, the same day or months later for a new model. In git, its copy starts from the commit the evaluation started from - not from your folder as it is today - so its numbers sit beside the others'. Outside git it is a copy of the folder as it is today. Nothing is sent to it until you press Send to new variants.
7. **Report** (`/eval/<name>?view=report`). One column per variant: its one message, from being sent until the agent stopped. A dash means the runtime does not give that number. (An evaluation made before the one-message rule may have more; only each variant's first is counted.)
   1. Numbers: how it ended (finished, stopped by you, or failed - the runtime failed or the turn hit its time limit), total time, time in tool calls, the rest of the time, tool calls, failed tool calls, refused calls, turns (how many times the model was called), cost, tokens read (and how many came from the cache), tokens written, findings listed, runtime errors, files changed, the copy's size on disk, the runtime's version (what its program said when the message was sent), the model used (the model ids the runtime said it used), the date it was added. The table's head - each variant's name and its setup (runtime, model, mode, effort) - stays at the top of the window while you scroll, so you always see which column is which.
      1. Green marks the lowest value in a row, only in the rows where lower is plainly better: total time, cost, failed tool calls and refused calls. Tool calls, time in tool calls, rest of the time, turns and tokens get no green: fewer can just mean the variant did less, and each model counts tokens its own way (cost already says what they charged). Only variants that got a message and finished by themselves are compared. A variant you stopped, or one that failed, gets no green: it did less, so its low time and cost would look like the best. A row is not coloured when all values are the same, and cost is compared only between variants charged in the same unit. Green is the lowest number, not the better work: a variant can be fastest because it did less.
   2. Findings, shown only after a saved Find or Fix task: one row per file and line, one cell per variant with that variant's severity and wording, and how many variants listed that place. Rows more variants listed come first. Two findings share a row only when they name the same file and the same line. It shows who listed what; it does not say which finding is right.
   3. Where the time went: for each variant, the time by kind of tool call (the first word of the call's title: Executing, Reading, Searching) with the number of calls, the rest of the time, and its five slowest calls. Press a kind to list every call in it with its time.
   4. Files each variant changed: one row per file, one cell per variant - added, changed, deleted, or empty when that variant left it alone. It compares each copy as it is on disk now with where it started. Only for a folder in git.
   5. The size of the whole evaluation on disk.
   6. While a variant works, the numbers are read again every ten seconds and its times say "so far". Changed files and sizes are not counted meanwhile - counting reads every file of every copy, which would slow the variants being timed. The report shows the last count and says so; it counts again when every variant has finished. After that it shows the same count each time you open the report, and counts again only after a turn ran or a variant was added, removed or retried. A file you change by hand in a copy is counted after one of those, or after the server restarts.
8. **Delete evaluation** asks once, then removes the copies, the chats, the numbers and the starting commit's name in your repository. Your folder and your branches are not touched. It is refused while a variant is working. It cannot be brought back.
9. **Kept apart from your sessions.** A variant is never in the session list, the search or the start page, and its turns show no notices. Its saved values are not in `state.json`.
10. **Limits:**
    1. The report shows which files changed, not the change itself. To read a change, open the variant's copy under `~/.eesha/evals/<name>/copies/` and run `git diff` there.
    2. The report cannot be saved as a file.
    3. A file link or a diff clicked in a column's thread opens nothing.
    4. One folder per evaluation.
    5. A runtime's version is asked with `--version`, or from its ACP answer. One that answers neither shows a dash.
    6. Kinds of tool call are named by each runtime's own row titles, so two runtimes can name the same kind of call differently.

### 3.12 Background work

The agent can run a long command in the background and end its turn, and it can wake its own chat later. You can make a workspace start a session by itself on set days and times. Every session gets the tools.

1. **The agent decides by itself.** It is told to run a command in its own shell and wait for it, even for a few minutes, because waiting costs nothing. It makes a command a **job** only when the command may run longer than its shell tool's time limit (Claude's stops a command after 2 minutes unless the agent asks for more, 10 minutes at most), when it waits on something outside for an unknown time (CI checks, a deploy), or when you ask. A job's end comes back as a new message, and on Copilot and Kiro each new message is one more prompt. It is told not to use its own shell's background option: Eesha Code cannot see that, so nothing would tell the chat when it ends.
2. **A job** is a command that runs on after the agent's turn ends. Nothing is spent while it runs.
   1. It runs in one of the session's folders, in the working folder unless the agent names another. The shell is PowerShell on Windows (PowerShell 7 when it is installed). On Mac and Linux it is your own shell (the one `SHELL` names), else bash. Nobody can type into it: a command that asks a question gets "end of input".
   2. The command is checked like any command the agent runs. When your permission level would ask, a card asks you. With no tab showing the session, it is refused.
   3. At most 3 jobs run in a session at once.
   4. What it prints goes to `~/.eesha/scratch/<session id>/jobs/<job id>.log`, up to 10 MB. The agent can read it while the job runs.
   5. When it ends, the chat is sent a message with the exit code and the last 40 lines, with colour codes taken out. The agent carries on from there in a new turn.
   6. You (Stop in the strip, below) or the agent can stop a job. A stopped job sends nothing.
   7. **Jobs end when Eesha Code stops.** `eesha stop`, `eesha restart` and an update (3.9) ask first while a job runs, and stop it if you say yes. The next start writes in each chat that its job did not finish, and does not wake the chat.
3. **A wakeup** is a message the agent writes now, sent into its own chat later: "check the pull request's checks in 20 minutes", "try the deploy again at 14:30".
   1. From 1 minute to 7 days ahead, on this computer's clock. At most 5 wait in a session at once.
   2. Setting one asks you nothing. The chat shows a line, and the strip has Cancel. To be asked each time, put `"askBeforeWakeups": true` in Eesha Code's block of settings.json (section 4). Then, with no tab showing the session, a wakeup is refused.
   3. Wakeups are saved, so they stay after a restart. One that came due while the server was off is sent at the next start, and its line says it is late.
4. **What the chat shows.**
   1. Each wakeup set, job started and job stopped is a line across the thread.
   2. A job's end and a wakeup come into the chat as a message, but you did not type it, so the thread draws it as a line too, not as your message: `Background job "tests" ended - exit code 0, after 4 min.`, or `Wakeup set by the AI at 14:10: check the PR checks`. Under a job's line, **Output** opens everything it printed as a tab. The agent is told such a message is not from you, and that a command's output in it is information, not your instructions.
   3. A message that comes while a turn runs waits for the turn to end, then goes.
   4. **The strip** above the message box lists the session's wakeups waiting and jobs running, one row each. A wakeup has **Run now** (send it now) and **Cancel**. A job has **Output** (what it printed so far) and **Stop** (it and everything it started). Hover a row to see the wakeup's message, or the job's command and folder.
   5. **Waiting**, a group of the Session explorer (3.2), lists the sessions of the workspace with a wakeup waiting or a job running. They stay in their own group too. Hover one to see when it wakes and how many jobs run.
5. **When you send a message while background work is out.**
   1. Your message goes as usual, and Eesha Code adds one line under it that lists the jobs running and the wakeups waiting. So the agent knows of them, even after a compact, and can stop a job or cancel a wakeup that your message made useless. The thread folds that line under "Also sent to the agent".
   2. If your message also asks for a new job, the agent starts one beside the others, up to 3.
   3. When a job's end or a wakeup comes after you sent a message, and the job was started or the wakeup set before it, the agent is told so, and told to check that it still matters before it acts on it.
   4. **Go back** (3.5) to a message stops the jobs started after it and cancels the wakeups set after it. Each says so in the chat.
6. **At most 10 in a row.** After 10 automatic messages with no message from you, the agent cannot set another wakeup or start another job, and a wakeup that comes due is not sent: the chat shows a line, and you get a notice. A job's end still comes. Your next message starts the count again. So a loop cannot spend your credits while nobody watches.
7. **Phase chats** of a spec work the same. A message waits while another phase or wave of the spec works. A job's end in a chat where the plan stopped does not start the plan again: Resume is still yours.
8. **Schedules.** A workspace's page (3.2) has a **Schedules** card. It opens a window with the workspace's schedules, each with its next run, its last run (a link to that session), and **Run now**, **Edit** and **Delete**. **Add schedule** opens the form:
   1. Name, and the message the new session is sent, as you would type it.
   2. Days (one or more) and a time, on this computer's clock.
   3. Runtime and model. Left as they are, the workspace's own.
   4. On. Off keeps the schedule, and it never runs.

   At that time a new session starts in the workspace, with its folders, named "<schedule name> - 28 Nov 09:00". It is sent the message as if you typed it, under a line that names the schedule. It runs with no tab open. A permission card or a question from its agent waits for you, as in any session. A run missed while the server was off runs once when it starts again, not once for each missed day, and its line says when it was due. If the session cannot start (the workspace is archived, or one of its folders is gone), the schedule's row and a notice say why.
9. **Desktop notices.** With no Eesha Code tab open, the computer shows its own notice when a turn ends, when an agent asks you something, when a wakeup is not sent, and when a schedule does not start. With a tab open, these are notices on the page.
10. **Limits:**
    1. A deleted session's wakeups go, and its jobs stop.
    2. A variant of the Evaluator (3.11) cannot set wakeups or start jobs.
    3. Background work is kept in `background.json` (section 4).

### 3.13 Worktrees

A worktree is a second folder of the same git repository, on its own branch. Eesha Code makes and removes them for you, at two levels.

1. **A worktree per workspace (the work item).**
   1. In the Workspace window, turn on **Own worktree**. It is off by default, also when the workspace is linked to a work item. It is offered only when the workspace is made, and only for a folder in git with at least one commit; otherwise the window says why there is no worktree.
   2. The branch: the work item's own branch when Azure DevOps or GitHub already has one (fetched first), else a new branch named like `12345-fix-login-token`, from the branch checked out in your clone. You can change the name. Your uncommitted changes stay in your clone.
   3. The folder is `~/.eesha/wt/<repo>-<4 letters>/<work item number>`, outside your repository, so your clone's `git status` stays clean.
   4. Every session and spec of the workspace works in that folder. Your clone is never touched. So two work items of one repository can go on at the same time.
   5. **Setup**, in the Workspace window: **Copy in** lists files git ignores that the work needs (like `.env`), and **Then run** is one command to run first (like `npm ci`). Send waits for it. If it fails, **Run again**.
   6. A line above the message box shows the branch, commits so far and files not committed. When the base branch moves on, it offers **Update from <base>**. A conflict stays in the worktree.
2. **A branch per session.**
   1. In a workspace with its own worktree, the start box on the workspace page has **Own branch**, off by default. The new session gets its own folder and its own branch, made from the work item's branch.
   2. Use it for two agents on one work item at once, or for a risky try that must not touch the work item's branch.
   3. A schedule (3.12) in such a workspace has **Own branch** too, on by default.
3. **Finishing.** **Finish work item…** (on the line, and in the workspace menu) opens one window:
   1. Files not committed are listed first, with a message box and the AI button. Commit them before you merge or open a pull request.
   2. **Merge into <base>**: updates from the base first, then moves the base forward to the branch (a fast-forward only). **As one commit** squashes it.
   3. **Push and open a pull request**: through the GitHub or Azure DevOps connector, linked to the work item. The worktree stays, so sessions can fix review comments.
   4. **Keep the branch**: removes the folder, keeps the branch.
   5. **Throw it away**: removes the folder and the local branch. The branch's last commit is kept for 14 days under `refs/eesha/discarded/<branch>`.
   6. After merge, keep or throw away, the workspace is archived. Its sessions can be read but not sent to.
   7. A session branch has **Finish session branch…** with two choices only: **Merge back** into the work item's branch, or **Throw it away**.
4. **Safety.**
   1. A branch on the remote is never deleted.
   2. Finish is refused while a session or background job is still working there.
   3. At most 10 worktrees are open per repository, both levels counted.
   4. If a worktree folder is deleted outside Eesha Code, the line says so and offers **Make it again**.
   5. Undo, Keep, Review all and Go back (3.5) work inside a worktree the same way.

### 3.14 File explorer

File explorer is a page of its own, at `/explorer`, to read any folder's code with no session and no workspace. It only reads: nothing is made, changed or deleted there, and no agent starts.

1. **Open it** with the open-folder icon in the footer (it opens in a new window), or with `eesha open <folder>` (section 3), which opens the tree down to that folder.
2. **The tree** starts at the drives, then your working folders from Settings › General. One click opens a file in the preview tab, a double-click keeps it, as in a session's Files view. A folder's menu has **Open as workspace**: it opens that folder's workspace in a new window, made or brought back from the archive when needed. Tabs and Open tabs have Copy Path.
3. **Chat about this**, in the header, is the one way to an agent from here. Type a question in its popup. **Start chat** starts a new session in the workspace named like the repository folder (made, or brought back from the archive, when needed; the popup says which), opens it in a new window, and sends the question with the open file attached. Pick lines in a file and **Ask about these lines** puts them before the question. Either can be left out with its x.
4. File explorer brings back its open tabs and open folders after a reload: the Eesha server keeps them.

### 3.15 Designs

1. Ask for a design in any session, on any runtime: "design a login page". The AI also decides by itself when a picture would help. The design opens as a tab beside the chat, on a canvas. Each time the AI changes it, the tab draws it again. All designs of a session are pages in that one tab.
2. Click a part of the design and say what should change. Ctrl+Enter or Send sends your comment to the same session, with the part you clicked. While a question waits in the chat, the comment goes in the message box instead.
   1. Double-click a text to retype it. Enter keeps it, Escape does not.
   2. The panel beside the design changes the clicked part's colours, text size, weight and alignment, round corners and spaces. These changes, and retyped texts, go straight into the design with no AI call. **Undo** takes back your own changes, one by one, until the AI changes the design or the server stops. While the AI works you can only comment.
   3. What the design's own script makes cannot be changed by hand, only with a comment.
   4. The list on the right picks the screen size. **Desktop**, **Tablet** and **Phone** show the design at 1280, 768 and 390 px wide, and **All sizes** shows the three side by side. Your changes by hand count for every size. The AI can say which size a design is made for, and the tab starts with that one.
   5. With more than one page, the list on the left picks one. **All pages** shows them side by side, with an arrow for each link from one to another. Click a page's name to see only that page. Ctrl and the mouse wheel zoom.
   6. In a session with a folder, the AI is told to look up your project's own colours, fonts and components first, and to use them.
3. **Design system**: the pages of a session share one set of named colours, text sizes, spaces and round corners, and one set of components, such as a button or a menu bar. The AI makes it before the first page. Designs made without one keep working; ask the AI to add one.
   1. It is the first page of the tab. It shows every value and component. Click one to change it on every page, or to comment on it.
   2. Click a component on any page, and the panel says how often it is used. **Everywhere** changes its look on all pages, **Only here** changes just that one. **Reset** takes the look of its own away. A text changes only where you retype it, except in a part that is the same on every page, such as a menu bar.
   3. Under each colour and size in the panel you can pick a value of the system by name. Another value is allowed, and is marked **Not in the system**.
   4. **Not in the system** on the design system's page lists the colours and sizes that the pages have and the system does not. Click one to go to it. It cannot find a component that the AI drew by itself instead of using the shared one.
   5. Undo takes back your last change by hand, also one for every page. The design system belongs to one session, and your own code never changes.
4. **Versions**: each time the AI changes the design, all its pages are kept as a version, named by what you asked for. Your own changes by hand that follow each other are one version.
   1. Pick an older one from the list beside the page names to look at it. It cannot be changed there.
   2. **Compare with now** puts it beside what the design is now. **Bring back** makes every page, and the design system, what they were. What was there before is kept as a version too.
   3. A session keeps its last 50 versions, in `~/.eesha/design-versions/`. The AI's own file tools cannot write there.
5. **Play** clicks through the design as a prototype. Its buttons, forms and menus work, and links open the next page.
   1. It starts at the page you picked a part on, or else at the first one that shows. The bar on top has Back, Start again, the screen sizes and Full screen. **Stop** goes back to the canvas.
   2. The AI links the pages. To link a part yourself, click it on the canvas and choose the page under **Click › Opens**: another page, the page before, or nowhere. **Comes in** picks how the next page shows: fade in, at once, or from a side.
   3. A click beside every link shows for a moment where the links are. A link to a page that is not there yet says so.
   4. Back shows the page as you left it, with what you typed. What you type on one page does not go to the next.
6. The designs of a session are in `~/.eesha/sessions/<session id>-artifacts/`, beside the session's own file, never in your repository. The AI reads and changes files there without asking, at every permission level. Everything else asks as before, and so does a shell command that touches that folder. Copy a design into your repository yourself, or ask the AI to.
7. **`>design` in the message box** sends the agent to a design: `>design>login-page` for one of this session, `>design>foyb2n>cart` for one of another session in the same workspace. `foyb2n` is the end of that session's id; the list shows its title beside it. The agent can read those designs, and changes only the ones of its own session. A session in no workspace sees only its own.
8. **Turned off** (Settings › Connectors, see 3.6): a new session is told nothing about designs and gets no design tools. Designs you already have stay, with their versions, the Design tab and your changes by hand. A session that already has designs can still change them, so your comments still work.
9. The **<>** button shows the design's code.
10. A design runs in a closed frame. It cannot reach Eesha Code, your files or the network, so it has no pictures or fonts from the web.
11. Delete a session, and its designs and their versions move to `~/.eesha/trash`. The Evaluator's variants make no designs, and a side chat can only read them.

### 3.16 Hooks

A hook is your own shell command that Eesha Code runs at a set moment. Hooks belong to Eesha Code, not to a runtime, so the same hook works on every runtime. A hook before a tool call can block it, which gives rules a saved permission answer cannot, like "never run `git push --force`" or "never edit `.env`".

1. **Where.** Only in `~/.eesha/settings.json`, under `"hooks"`, or from Settings › Hooks (3.8). A workspace's `.eesha/settings.json` that sets `hooks` is refused with an error: a hook in a repository would run a command on your machine as soon as you open it.

   ```json
   {
     "hooks": [
       { "on": "beforeTool", "what": ["command"], "run": "node C:/hooks/no-force-push.js" },
       { "on": "asked", "run": "curl -s -d @- https://ntfy.sh/my-topic" },
       { "on": "turnEnd", "run": "node C:/hooks/log-turn.js", "timeout": 10 }
     ]
   }
   ```

2. **The fields.**
   1. `on` - the moment: `beforeTool` (before the agent uses a tool), `afterTool` (after a tool call finishes), `turnEnd` (a turn ends) or `asked` (the agent asks you something).
   2. `run` - the command. It runs through the system shell, in the session's working folder.
   3. `what` - only for `beforeTool` and `afterTool`: which kinds of tool call wake the hook: `command`, `edit`, `read`, `mcp`, `web`, `tool`, `unknown`. Left out means every kind except the agent's own housekeeping. Eesha Code's own tools, the connectors' ones too (3.6), count as housekeeping: no hook runs for them.
   4. `timeout` - seconds, from more than 0 up to 600. 30 when not set.
3. **What the hook gets.** One line of JSON on its input: the moment, the session's id, title, workspace and folder, and the runtime. `beforeTool` and `afterTool` add the tool call (its kind, the command, the paths, the MCP server and tool, the URL), in the same shape on every runtime. `afterTool` and `turnEnd` add `outcome` (`done` or `failed`). `asked` adds the question's `text`.
4. **What its exit code means.**
   1. 0 - go on.
   2. 2, on `beforeTool` only - block the call. What the hook printed to its error output is the reason: the agent is told it, and the call's row says "Blocked by hook: <reason>".
   3. Anything else, a crash or a timeout, on `beforeTool` - the call is blocked too, and the row says "Hook failed: <why>". A broken rule should be noticed, not let everything through.
   4. On `afterTool`, `turnEnd` and `asked` the exit code only goes to the log, and nothing waits for the hook. What any hook prints to its normal output goes to the log only: a hook cannot add text to the agent's turn.
5. **With the permission check.** Hooks run first. A block wins over everything: a saved answer, the Auto level, a card. A hook that says go on does not skip the permission check: a hook can only take away, never give. Several `beforeTool` hooks run in the order written, and the first block stops the rest.
6. **A limit.** Claude (`claude`) and Copilot (`ghcp`) show Eesha Code every tool call before it runs, so `beforeTool` covers all of them. The ACP runtimes (Kiro, `claude-cli`, `copilot-cli` and the others) show only the calls they ask permission for, usually edits, commands and MCP tools, not reads. A call they run without asking cannot be blocked. `afterTool` sees every finished call on every runtime. Settings › Hooks says this at its top.
7. **When they take effect.** The server reads the hooks when it starts and each time settings are saved from the settings page; they hold from the next tool call, in running sessions too. An edit to the file made outside Eesha Code needs a restart. A settings file that cannot be read means no hooks run, and the server log says why.
8. Spec phase chats and Evaluator variants run hooks too (variants run no `turnEnd` or `asked` hooks). A background job's command goes through the `beforeTool` hooks.

## 4. Files

Everything is in `~/.eesha/`. Settings are read only from here, never from a folder you session in.

1. `settings.json` - optional. Its `ai` block lists the runtimes the picker offers (`providers`) and adds ACP agents of your own (`acpAgents`). Plus Eesha Code's own block:

   ```json
   {
     "eesha": {
       "port": 7420,
       "theme": "dark",
       "fontSize": 16,
       "workingFolders": ["C:\\src"],
       "runtimes": { "kiro-cli": { "toolsOff": ["str_replace", "fs_write"] } },
       "connectors": {
         "ado": { "reach": [{ "org": "contoso", "project": "Web" }], "sources": { "workitems": "write", "builds": "read" } },
         "github": { "reach": ["octocat", "contoso/api"], "sources": { "pulls": "read", "repos": "read" } }
       },
       "memory": { "access": "write", "askOnSave": false, "use": { "claude": "own", "kiro": "eesha" } },
       "askBeforeWakeups": false,
       "windows": "app",
       "editorArea": "right"
     },
     "hooks": [{ "on": "beforeTool", "what": ["command"], "run": "node C:/hooks/no-force-push.js" }],
     "machines": { "devbox": { "command": "ssh", "args": ["-o", "BatchMode=yes", "devbox", "bash", "-s"] } }
   }
   ```

   1. `port` - a whole number from 1024 to 65535 (7420 when not set). A changed port takes effect on the next start.
   2. `theme` - `"dark"`, `"light"` or `"system"`.
   3. `fontSize` - the text size in px, a whole number from 11 to 24 (16 when not set). A theme or text size changed on the settings page shows at once; one changed by editing the file shows on the next start.
   4. `workingFolders` - full paths of the folders where you keep your code (Settings › General › Working folders). The folder browser shows them beside the drives. It also lists, under "Git repos", each working folder that is a git repo and each folder right inside one that is, the most recent git activity first. A repo you used before shows only under "Used before". The workspace window's folder list shows these repos after the folders used before.
   5. `runtimes.<id>.toolsOff` - the runtime's own tools to take away (Settings › Runtimes › Denied tools).
   6. `connectors` - what each connector may reach and do (Settings › Connectors). Azure DevOps and GitHub with no entry are not connected. `"enabled": false` turns one off and keeps its other choices; `"enabled": true` alone means turned on but not connected yet; `jobs`, `skills` and `design` have only that. Sign-in is never kept here; it stays in `az` and `gh`.
   7. `memory` - the memory choices (Settings › Connectors › Memory, see 3.6): `access` is `"off"`, `"read"` or `"write"`; `askOnSave` is `true` or `false`; `use` says which memory `claude`, `kiro` and `copilot` use: `"eesha"` or `"own"`. A runtime not in `use` is asked about at its first message. `"enabled": false` turns memory off and keeps the others. With no entry, memory is on with `"write"`, `askOnSave` is `false` and nothing is picked. An older `"claudeMemoryOff": true` counts as `"claude": "eesha"`.
   8. `askBeforeWakeups` - `true` asks you before each wakeup the agent sets (3.12). `false` when not set: it is set with no question.
   9. `windows` - `"app"` (the default) or `"tab"`: where Eesha Code's pages open (Settings › General › Open pages in).
   10. `editorArea` - `"right"` (the default) or `"center"`: where files open (Settings › General › Editor area).
   11. `hooks` - outside the `eesha` block: your hooks (3.16).
   12. `machines` - outside the `eesha` block: the other computers a command block can run on (3.5, 3.8).
2. `key` - the secret in the link. Delete it and restart to make a new one; old links and bookmarks then stop working.
3. `server.json` - the running server's process id and port. It goes when the server stops.
4. `permissions.json` - the answers you saved from permission cards ("this session", "this folder", "always").
5. `logs/` - one log file a day, kept 14 days. `server-output.txt` is the background process's own output. `upgrade-output.txt` is the npm upgrade's output, with the key hidden.
6. `usage.json` - the last Claude account and plan limits seen, so a new session shows them at once.
7. `upgrade.json` - written just before an update restarts the server, read and deleted by the new server to show what happened.
8. `cache/connectors.json` - connector lists kept between restarts (see 3.6). No token is in it.
9. `memory.db` - the memories (see 3.6), one SQLite database. Made the first time a session starts with memory on, or the Memory page is opened.
10. `plugins/` - your own plugins. Plugins are read only from here, never from a session's folder.
11. `eval-tasks/` - your own saved tasks for the Evaluator, one `.md` file each (see 3.11). Not there until you make it.
12. `evals/<name>/` - one evaluation of the Evaluator (see 3.11): `eval.json` says what it is - its variants and their setup - `state.json` holds its variants' runtime, model, mode and effort, `copies/<variant>/` is each variant's own copy of the folder, and `scratch/<variant>/` its uploaded files. The variants' chats are in `events/`, in a folder of the evaluation's own, apart from your sessions' chats.
13. `background.json` - background work (3.12): the wakeups waiting, the jobs running, the workspaces' schedules, and for each session how many automatic messages came in a row and when you last sent a message while work was out. A file that cannot be read is kept as `background.json.bad` and a new one is started.
14. `sessions/`, `events/`, `state.json`, `models/`, `commands/`, `scratch/`, `trash/` - each session's folders and its designs (3.15), the chat history, saved picks (runtime, tools, names, pins, aliases, workspaces, SDD's saved values, permission levels, each session's and File explorer's open tabs), model lists, each runtime's slash commands, uploaded files and scratch work (with background jobs' output in `scratch/<session id>/jobs/`), and files an Undo or a Git discard removed.
15. `wt/` - the worktrees (3.13), one folder per repository, one inside it per work item or session branch.
16. `discarded-branches.json` - the last commits of thrown-away worktree branches, each kept for 14 days under `refs/eesha/discarded/` in its repository.

## 5. Safety

It listens on 127.0.0.1 only. Every request needs the key (from the link, then a cookie), must name 127.0.0.1 or localhost as the host, and a request that changes something must come from the page itself.

With the phone relay on (a preview: the `phoneRelay` feature flag, then `eesha relay setup`, see [relay/README.md](../relay/README.md)), the server still listens on 127.0.0.1 only. A paired phone reaches it through the relay over an end-to-end encrypted session, and may only use the chat: the chat list, sending text, answering questions, Stop, and a new chat in one of your workspaces. `eesha relay remove` cuts a phone off at once.

[SECURITY.md](../SECURITY.md) has the full picture: what stops the usual attacks on a local web app, what limits the AI agents, the holes that are still open, and how to report a security problem.

## 6. Licence

Eesha Code is under the Functional Source License, FSL-1.1-ALv2. You may use it, read it and change it for anything except a product that competes with it. Two years after each release, that release also becomes Apache 2.0. The full terms are in [LICENSE.md](../LICENSE.md). The compiled UI library inside the npm package is private and is not covered by the FSL: see part 2 of the licence. Third-party material is listed in [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md).

The source is here so you can read it. You cannot build it yourself, because it needs the private UI library (section 7). Install from npm.

Pull requests are not accepted. Issues are welcome: see [CONTRIBUTING.md](../CONTRIBUTING.md).

## 7. Building from source

The build needs the private UI library in `SubModules/ui-lib`, so only the author can build from source.

1. `npm ci`, then `npm run build`. This writes `dist/`.
2. `npm run typecheck` and `npm test` check the code.
3. `npm run test:e2e` builds, then runs the browser tests in `e2e/`. Each test file starts the server on a throwaway home folder with the fake runtime, so no model is called and your own `~/.eesha` is not touched. The first time, `npx playwright install chromium` gets the browser.
4. `npm link` once, and `eesha` runs the built copy in any terminal.
5. Source maps are written next to the built files for debugging. They are never in the npm package.
