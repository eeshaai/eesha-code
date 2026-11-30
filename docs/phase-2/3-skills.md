# Phase 2 · 3. Skills on every runtime

Status: idea, on the phase 2 list. Not designed yet.

## 1. What it is

1. A skill is a folder with a `SKILL.md` file: a name, one line on what it is for, and the steps. It can hold scripts and other files the steps use.
2. Skills live in `~/.eesha/skills` (yours, on this machine) and in the workspace.
3. Every session is told only each skill's name and its one line. When the agent needs a skill, it reads the full text through a tool on Eesha Code's own MCP server. So the prompt stays small however many skills you have.

## 2. Why it adds value

1. Today your know-how is split by vendor: Claude skills, Copilot prompts, Kiro steering. With this there is one place, and every runtime gets the same skills, the way memory and connectors already work.
2. Claude's own skills should not load in our sessions, because Claude's settings sources are off (`src/core/agent/providers/ClaudeProvider.ts:3062`). This gives them back, on every runtime.
3. `SKILL.md` is an open format, so skills people already have work as they are.

## 3. What exists already

1. Eesha Code's own MCP server reaches every session (connectors, memory, background tools).
2. Memory already works this way: the session is told the titles, and reads the text through a tool.
3. Steering files with `inclusion: manual` and `@name` are close, but they are text only and have no "read when needed".

## 4. Open questions

1. A skill with scripts runs code on your machine. Where skills are read from (profile only, or the workspace too) is the same trust question as hooks.
2. Do skills replace manual steering files, or live beside them?
