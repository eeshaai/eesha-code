# Phase 2 · 2. Events from connectors

Status: idea, picked for phase 2. Not designed yet. Build order: after worktrees (see 5-worktrees.md).

## 1. What it is

1. Eesha Code notices when something happens in GitHub or Azure DevOps: a pull request merged, its checks failed, a new review comment, an issue assigned to you, a work item moved, a build done.
2. When it notices, it acts: wakes the chat the event belongs to, starts a new session in the workspace with a message, runs a hook, or only shows a notice.

## 2. Why it adds value

1. It is the only phase 2 item that makes new work happen without you. You both have day jobs: a merged PR, a red CI run or a review comment can start the agent while you are away.
2. A pull request belongs to its work item, and with worktrees (5-worktrees.md) the work item's workspace holds its branch. So that workspace is the natural place to fix the pull request's review comments and failed checks. Today you have to go back to it and type.

## 3. What exists already

1. Background work can send a message into a chat (wakeups) and start a new session in a workspace (schedules): `src/server/background/Background.ts`, `startSchedule` in `src/server/EeshaServer.ts:3164`.
2. Connector reads already send ETags (`src/server/connectors/http.ts:127`), so asking GitHub "anything new?" costs almost nothing: GitHub says an answer of "nothing changed" (304) does not count against its rate limit.
3. Every connector write goes through one place (`src/server/connectors/Connectors.ts`), so a pull request the agent opens can be watched from the moment it is made.
4. The "10 automatic messages in a row" limit already stops a loop of wakeups from spending your credits. Events would count the same way.

## 4. The hard point

1. GitHub and ADO cannot reach a server on 127.0.0.1, so webhooks are out.
2. Events come from Eesha Code asking on a timer, and only while it runs. Something that happened while the server was off shows up at the next start, by comparing with the last state it saw.

## 5. Open questions

1. Which events first. GitHub: PR merged, PR checks done or failed, new review comment on my PR, issue assigned to me. ADO: work item state changed, build done, PR completed.
2. What an event does: wake the chat it belongs to, start a new session with a message, run a hook, or only a notice.
3. How often to ask: every 1, 2 or 5 minutes.
4. What is watched: only what a workspace made (its work item's pull request), what you pick, or everything "mine".
