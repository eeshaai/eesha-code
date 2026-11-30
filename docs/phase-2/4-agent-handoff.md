# Phase 2 · 4. One agent hands work to another runtime

Status: idea, on the phase 2 list. Not designed yet.

## 1. What it is

1. A tool on Eesha Code's own MCP server that lets an agent start a session on another runtime and model, give it a task, and get the answer back.
2. The agent ends its turn and is woken when the other session is done, the way a background job's end wakes a chat today.
3. Example: Opus plans the change, hands five small edits to a cheap Copilot or Kiro model, then checks what came back.

## 2. Why it adds value

1. Every vendor's subagents run only that vendor's models. Eesha Code is the one place that can mix them.
2. You pay top-model prices only for the thinking; the typing goes to a cheap model.
3. The agent decides when to hand work off. Eesha Code only gives it the tool, so Eesha Code still holds no code that decides what the AI does next.

## 3. What exists already

1. Sessions on any runtime, with one permission check.
2. Waking a chat when work ends (background work).
3. A hidden session that does one job and is deleted (the AI commit message, `src/server/gitMessage.ts`).
4. A session branch (level 2 in 5-worktrees.md) gives each worker its own branch and folder, made from the work item's branch, so two workers never edit the same files. The worker's Finish merges its work back into the work item's branch.

## 4. Open questions

1. When the worker session needs permission, where is the card shown: in the chat that started it, or refused like an Evaluator variant (anything outside its folders is refused, nothing is asked)?
2. A loop of hand-offs can burn money. It needs a limit like the "10 automatic messages in a row" rule.
3. Is the worker listed as its own session, or hidden under the chat that started it?
