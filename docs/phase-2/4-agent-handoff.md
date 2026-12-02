# Phase 2 · 4. One agent hands work to another runtime

Status: taken out of phase 2 and parked for a later phase (phase N) on 2026-12-02. Not designed. Not to be built now.

Why: the one thing only Eesha Code can do here is mix vendors, and that needs a subscription with each vendor. Few people pay for two. Inside one vendor the runtime already does it: Claude Code's helper agents can run on a cheaper model, and Copilot offers many vendors' models under one subscription. It makes sense once the Eesha runtime exists, because one Eesha subscription would then cover many models.

The rest of this note is the idea as it was written before it was parked.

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
