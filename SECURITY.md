# Security

Eesha Code is a small web server on your own machine, and its screen is a web page. Many people believe a local web app is always easy to attack. This file says what Eesha Code does about each common attack, and then lists, plainly, the holes that are still open.

## 1. Short answer

1. A website you visit cannot control Eesha Code, read its answers or put it in a frame. Other machines on your network cannot reach it at all.
2. The real risks are not the web server. They are:
   1. browser extensions, which can read and click any page, this one included (4.1), and
   2. the AI agents themselves, which run as you and can be tricked by text they read (4.6 to 4.10).
3. Section 4 lists every known hole, how bad it is, and what you can do about it.

## 2. The usual attacks on a local web app, and what stops each one

| # | Attack | What stops it |
|---|--------|---------------|
| 2.1 | Another machine on your network connects to the server. | The server listens on 127.0.0.1 only. Nothing outside your machine can connect. |
| 2.2 | A website you visit sends a request to `127.0.0.1` to make Eesha Code do something. | Every request needs a secret key. The page keeps it in a cookie marked `SameSite=Strict`, so the browser does not send it with a request another site starts. A request that changes something must also come from Eesha Code's own page (its `Origin` must be our own address), or it is refused. |
| 2.3 | A website points its own domain name at 127.0.0.1 so it can read the answers ("DNS rebinding"). | The server answers only when the request names `127.0.0.1` or `localhost` on its own port. A request to another name is refused. |
| 2.4 | A website opens a WebSocket to the server. | The WebSocket needs the key cookie, must come from our own page, and must name our own address. |
| 2.5 | A website shows Eesha Code inside a hidden frame and tricks you into clicking ("clickjacking"). | The page's policy (`frame-ancestors 'self'`) lets only Eesha Code itself put the page in a frame. |
| 2.6 | Agent output or a file's content puts a script into the page ("XSS"). | Chat text is drawn as Markdown with no raw HTML. Diagrams use Mermaid's strict mode. The page's policy runs only Eesha Code's own scripts, loads nothing from other sites, and allows no forms. |
| 2.7 | A website reads the key cookie with a script. | The cookie is `HttpOnly`: no script can read it, not even Eesha Code's own page. |
| 2.8 | Someone guesses the key. | The key is 48 random hex characters (24 random bytes) and is compared in constant time. On Mac and Linux the key file is readable by your user only. |

The code for these checks is in [src/server/security.ts](src/server/security.ts), [src/server/eeshaServer/requests.ts](src/server/eeshaServer/requests.ts), [src/server/eeshaServer/socket.ts](src/server/eeshaServer/socket.ts) and [src/server/eeshaServer/pages.ts](src/server/eeshaServer/pages.ts).

## 3. What limits the AI agents

The agents (Claude, Copilot, Kiro and others) are separate programs. Eesha Code starts them and decides which of their actions need your yes.

1. **Permission levels.** Manual, Agent's Choice, Semi Auto and Auto. A runtime you never set starts on Semi Auto, so every shell command asks first.
2. **Outside the chat's folders, it always asks.** A tool that names a file outside the chat's folders asks you, even on Auto. Links that point outside are followed before the check, so a link cannot be used to escape.
3. **Protected places are always refused, with no card, at every level.** These include `~/.ssh`, `~/.aws`, `~/.azure`, `~/.kube`, `~/.docker`, `~/.gnupg`, `~/.config/gh`, `.npmrc`, `.git-credentials`, `.netrc`, the agents' own folders (`~/.claude`, `~/.copilot`, `~/.kiro` and others), Eesha Code's own folder, your home folder itself and a drive root. This holds for a tool's file arguments and for paths written in a shell command's text.
4. **The agents' own "never ask" modes are locked out.** They are never offered or set. If a session ends up in one (a settings file's default, or the agent switching itself), it is put back. A message that starts with an agent's own command to stop asking or to widen its folders (for example Copilot CLI's `/allow-all` and `/add-dir`) is refused before it is sent.
5. **Commands in a spec's plan ask before they run.** The AI writes the plan, so its commands get a card with Run it and Do not run.
6. **Azure DevOps and GitHub changes always ask first.** A tool that changes something there says what it will do, and waits for your yes, at every permission level. No setting turns this off. Memory asks before a save only when you choose so. A background job's command gets the same check as the agent's own shell command. A connector that does not say otherwise asks. A tool you did not allow, or one of a connector that is off, is not listed, and is refused if it is called.
7. **No stored tokens for connectors.** Tokens come from `az` and `gh`, which you already use. They are kept in memory only and never written to disk. No personal access token is ever asked for.
8. **One session cannot use another session's memory, skills, jobs or designs.** The one exception is reading: a session can read the designs of other sessions in the same workspace, and no others. Each session's connector process gets a proof of which session it belongs to, and every call is checked against it.
9. **User plugins run in a sandbox.** Each one runs in its own process, can read only its own folder, and has no network.
10. **Designs run in a closed frame.** A design is a page the AI wrote. It has an origin of its own, so it cannot reach Eesha Code's page, its cookie or its server, and it can load nothing from the network. It can tell the page which part you clicked, ask to change a text, a link or one of a fixed list of styles in its own file or in the session's design system, as your changes by hand do, and ask to open another page of the same session while you play it. The AI may change files in the session's artifacts folder without asking, and nowhere else.
11. **Copied repositories cannot run programs through git.** Every git command Eesha Code runs by itself turns off `core.fsmonitor`. Remote addresses that start with `ext::` or `fd::` are refused.
12. **The key is kept out of links you share.** The key is taken out of the address as soon as the page opens. Copy link gives the address without it, and the upgrade's output file hides it.

## 4. Known holes

Each item says what the hole is, how bad it is, and what you can do.

### 4.1 Browser extensions can control the page (serious)

- **What:** an extension with access to all sites can read the Eesha Code page, type into it and click it, exactly like you. It can send prompts and approve permission cards.
- **Why it is open:** this is how browsers work. A page cannot block extensions. The app window Eesha Code opens uses your normal browser profile, so your extensions run in it.
- **What you can do:** use a browser profile with no extensions for Eesha Code. Admins can block all extensions on `127.0.0.1` with browser policy (Chrome and Edge: `ExtensionSettings`, `runtime_blocked_hosts`).

### 4.2 Other local servers receive the key (medium)

- **What:** a browser sends cookies for `127.0.0.1` to every port on `127.0.0.1`. If you open another local server in the same browser (for example a dev server), that server receives Eesha Code's key cookie.
- **Why it matters:** a dev server that runs a bad npm package could read the key and then control Eesha Code.
- **What you can do:** open other local servers in a different browser profile, or by `localhost` while you open Eesha Code by `127.0.0.1`, or the other way round. Run `eesha key reset` if you think the key leaked.

### 4.3 The key does not change by itself (low)

- **What:** the key stays the same across restarts, so bookmarks keep working. The cookie lasts one year. The link `eesha start` prints carries the key, and can stay in your terminal's scrollback. Some browsers may also keep it in their history.
- **What you can do:** run `eesha key reset` (with the server stopped). Every old link and open page stops working.

### 4.4 Programs running as you can read the key (out of scope)

- **What:** any program running under your user account can read `~/.eesha/key`.
- **Why it is out of scope:** such a program can already read your files, your SSH keys and your browser data. On Windows the key file relies on your home folder's normal permissions.

### 4.5 Old browsers skip one check (low)

- **What:** a browser that does not send the `Sec-Fetch-Site` header gets past that one check. The key cookie and the other checks still apply.

### 4.6 Prompt injection: the agent can be tricked (serious)

- **What:** text the agent reads (a README, a web page, an issue, an MCP tool's answer) can tell it to do something you did not ask for. This is true of every AI coding tool, not just Eesha Code.
- **What limits it:** the permission levels, the protected places and the cards in section 3.
- **What you can do:** stay on Semi Auto or Manual for code you do not trust. Read cards before you click Allow.

### 4.7 On Auto, shell commands run with no card (serious when Auto is on)

- **What:** Auto runs every shell command inside the chat's folders without asking. The protected-place check reads only the command's text. A command that reaches a protected place in a way the text does not show (for example a script that reads `~/.ssh` itself) is not caught.
- **What you can do:** use Auto only for code you trust.

### 4.8 Shell commands are not in an OS sandbox (serious)

- **What:** Eesha Code checks file arguments itself. For shell commands it relies on what each agent program detects. It does not switch on the agents' own OS sandbox. So a shell command runs with your full user rights once it is allowed.
- **What you can do:** run Eesha Code and the agents in a container, a VM, or under a separate OS user that cannot see your home folder.

### 4.9 Code planted in the project can run later (medium)

- **What:** the agent may write inside the chat's folders. It could plant code that runs later, outside any check: a `.git/hooks` script, a `package.json` script, an editor task, a CI workflow.
- **What you can do:** review the diff before you commit, run or push. Look closely at changes to `.git/hooks`, `package.json` scripts, `.vscode` and `.github/workflows`.

### 4.10 The agents have full network access (medium)

- **What:** the agents can reach any site. A tricked agent could send your code or a `.env` file out.
- **What you can do:** keep secrets out of project folders. Limit network access with a firewall, container or VM if the code is sensitive.

### 4.11 MCP servers you add are not sandboxed (medium)

- **What:** an MCP server you add in settings runs as a normal program with your full user rights. So do plugins in your own profile when `debug: true` is set.
- **What you can do:** add only MCP servers you trust, as you would any program you install.

### 4.12 The phone relay: a paired phone is as safe as the phone (medium, only when the relay is on)

- **What:** the relay is a preview behind the `phoneRelay` feature flag, off by default, and only your own `~/.eesha/settings.json` can turn it on. With the flag on, it is still off until `eesha relay setup`. When it is on, a paired phone can send prompts and answer permission cards, so anyone holding your unlocked phone can drive your agents. The chats are end-to-end encrypted, so a relay that only passes bytes cannot read them. It does see when your PC and phone talk, and how much. But the relay also serves the phone app's code, so someone who takes over the relay can serve changed code that reads the pairing QR code and the chats. The phone app itself cannot change settings, open files, use the shell or git, or send files: the PC refuses those. It can still ask the agent to read files or run commands, and approve the permission cards, as far as the chat's permission level allows.
- **What you can do:** keep the phone locked. Remove a lost phone at once with `eesha relay remove <phone>`. Run the relay yourself, behind https, on a machine only you control. Details: [relay/README.md](relay/README.md), part 7.

## 5. What Eesha Code does not try to defend against

1. Malware already running as your user, or as an admin.
2. Someone with access to your unlocked machine.
3. The AI model provider itself. Your prompts and the files the agent reads are sent to that provider.

## 6. Safe use, in short

1. Use a browser profile with no extensions for Eesha Code.
2. Do not open other local servers in that same profile.
3. Stay on Semi Auto for code you did not write.
4. Review the diff before you commit or push, above all changes to hooks, scripts and CI files.
5. For code you do not trust, run Eesha Code inside a container or VM.
6. Run `eesha key reset` if you think the key leaked.

## 7. How to report a security problem

1. Do not open a public issue for a security problem.
2. Report it privately on GitHub: [Report a vulnerability](https://github.com/eeshaai/eesha-code/security/advisories/new). Only the maintainer sees the report.
3. Say what you found, how to make it happen, and which version you used (`eesha --version`).
4. A hole already listed in section 4 is known. Report it only if you found a way to make it worse than that section says.
