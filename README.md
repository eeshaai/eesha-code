<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
  <img src="docs/images/logo-light.svg" alt="Eesha Code logo" width="96" height="96">
</picture>

# Eesha Code

One window for all your AI coding agents. Claude, Copilot, Kiro, Gemini, Codex, OpenCode and Grok Build share one setup, one set of permission rules and one history, so you can switch agents without starting over.

It runs on your own machine. It drives the agent programs you already have, with the sign-in they already have. No account, no telemetry, and your code stays on your machine.

<!-- 60-second demo video or GIF goes here: start a session, switch runtime with Handover, Undo one file, open the Evaluator. -->

![A finished turn: what the agent did, and each changed file with Undo](docs/images/turn.png)

## Why Eesha Code

1. **Your setup belongs to you, not to one vendor.** One instructions file, one memory, one set of skills, hooks and connectors, and one permission check, used by every agent. Handover moves a chat to another agent or model. Changing vendor is picking another runtime.
2. **See which agent is best on your own code.** The Evaluator sends one task to up to 6 agents and models at once. Each works in its own copy of your repo, and you see their answers and findings side by side. Built-in tasks find security problems, cache problems, error-handling problems and missing tests.
3. **Built for Windows and Azure DevOps.** Made and tested on Windows first. The Azure DevOps connector reads and, where you allow it, changes work items, pull requests, pipelines, releases, wikis and test plans. GitHub works the same way. Every change asks you first.

Also in the box: every turn lists the files it changed with **Undo** and **Keep**; **Go back to here** takes the chat and your files back to an earlier message; each work item can get its own git worktree; long jobs run in the background and wake the chat when they end.

## Quick start

1. Have Node.js 22.13 or later, and at least one agent program installed and signed in (Claude Code, the Copilot CLI, Kiro, or another one from [section 2 of the manual](docs/manual.md#2-what-each-runtime-needs)).
2. Install and start:

   ```bash
   npm install -g @eeshaai/code
   eesha start
   ```

3. On the start page, press **Add workspace**, pick your repository folder, pick a runtime, type what you want, and press **Start session**.

`eesha doctor` lists which agent programs it finds on your machine.

## Works on

| System | State |
| --- | --- |
| Windows 10 and 11 | Used every day |
| Linux (Ubuntu 24.04, Debian 12) | Unit and browser tests run on every change. The Shell tab needs Python, make and a C++ compiler for `node-pty` |
| macOS | Browser tests run on every change. Not yet used by a person. Reports welcome |

## Safety

Eesha Code listens on 127.0.0.1 only, needs a secret key on every request, and checks every agent action against your permission level. Your SSH keys, cloud credentials and the agents' own folders are always refused. [SECURITY.md](SECURITY.md) lists what is protected and, plainly, what is still open.

## Experimental

**From your phone.** A relay you run lets your phone reach Eesha Code on your PC, end-to-end encrypted, with no open port on the PC. It is a preview behind the `phoneRelay` feature flag, off until you turn it on and set it up. See [relay/README.md](relay/README.md).

**Specs (SDD)** turn a big job into phases (requirements, design, tasks, implementation), each in a fresh chat. It works, but it is still changing. See [the manual](docs/manual.md#33-sdd).

## More

- [The full manual](docs/manual.md): every screen, setting and file
- [Security](SECURITY.md)
- [Licence](LICENSE.md): Functional Source License (FSL-1.1-ALv2). Free for any use except a product that competes with Eesha Code. Each release becomes Apache 2.0 two years after it ships.
- Found a bug or want a feature? [Open an issue](https://github.com/eeshaai/eesha-code/issues). Pull requests are not taken, so that one person owns the code and the licence stays simple.
