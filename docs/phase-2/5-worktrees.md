# Phase 2 · 5. Git worktrees: one per work item, and a branch per session inside it

Status: slices 1 to 5 built (section 10), on branch `phase-2`, behind the `phase2` feature flag. Not committed.

The `phase2` flag is the maintainer's own check before anyone else sees phase 2 work. It is off by default and not on the settings page: turn it on by hand in `~/.eesha/settings.json` with `"features": { "phase2": true }`. Saved through the settings page's text box, open tabs follow at once; edited elsewhere, after a restart. Once the work is checked, the flag and every check of it are deleted. Build first of the phase 2 items: schedules start sessions on their own, and those sessions must never edit the files you have open.

With the `phase2` flag off:

1. The page shows every workspace as if it had no worktree: no Own worktree switch, no work item or session line, no Finish, no branch in the header, no Own branch in the start box or the schedule form, and no worktree list in Settings › Storage.
2. The server refuses every worktree step, and the reason names the flag.
3. Worktrees already made stay on disk, and their sessions still work in them. Schedules in such a workspace run in the work item's folder, with no branch of their own. Remove from list on such a workspace says to turn the flag on and finish it first.
4. The checks at server start wait until the flag is on.
5. Deleting a session that has an open branch still throws the branch away, so no folder is left behind.
6. Turning the flag on or off through the settings page's text box shows or hides the parts in every open tab at once.

Where the build differs from this note:

1. With no work item, the worktree folder is named from the branch name, not from the workspace id.
2. Remove from list on a workspace with an open worktree is refused with "Use Finish work item first". It does not ask.
3. Unarchive on a finished work item is refused: its worktree is gone, and new sessions would land in your clone.
4. The thread line after Finish goes only into sessions that have something said in them; an empty session would otherwise start to show in the list. A finished session branch puts its line into its session and into the session's Go back copies. The header's branch name is a small tag after the workspace name, cut short when long. A send to a finished work item's session is refused, with the reason.
5. Finish (both levels), Commit and Update are refused while a session working there, or with a background job running there, is not stopped.
6. A session branch's record is the same record a workspace's worktree has (5.4 lists fewer fields). Its `base` is the work item's branch.
7. "Own branch" is in the workspace page's start box only. The start page's box is a UI library part, so it is not there until you approve a change to it.
8. Merge and Keep the branch on a work item are refused while one of its session branches is open, and name them. Throw it away removes them too (4.8.6 left this open).
9. Deleting a session with an open branch asks once: the delete question says the branch is thrown away with it. There is no separate Cancel / Throw it away choice.
10. A finished session branch's session is not moved to Done. It can be read, and a send is refused with the reason.
11. The setup's state lives only while the server runs: after a restart the line shows no setup until Run again.
12. The rule "never two work items in one repo at once" is not in code anywhere, so nothing was removed for slice 4. With worktree workspaces it no longer applies (11.5).

The screens are drawn in the Claude design "Eesha Code - Worktrees": https://claude.ai/artifact/84aYGwbiPGZqByD8ivYJi8 (private until shared from its Share menu).

## 1. What it is

1. **Level 1, the work item.** A workspace can have its own git worktree: its own folder and its own branch, in the same repository. Every session in the workspace works there, spec phase chats too. Your own clone is never touched.
2. **Level 2, a session branch.** A session inside such a workspace can get its own worktree, with a branch made from the work item's branch. It ends by merging back into the work item's branch, or by being thrown away.
3. One work item is one branch and one pull request. That is how Azure DevOps and GitHub work: both have "Create a branch" on the work item, and the pull request links back to it.

```
your clone (the base)                     ~/.eesha/wt/eesha-code-3f2a/
  D:\src\eesha-code   <- master             12345\           <- workspace "12345 Fix the login token"
  .git\                                                          branch 12345-fix-login-token
    worktrees\12345                         12345-k3x9q2\    <- a session branch in that workspace (level 2)
    worktrees\12345-k3x9q2                                       branch 12345-try-cache-k3x9q2
```

## 2. Why it adds value

1. **Two work items in one repo at the same time.** Today the rule is "never two work items in the same repo at once", because they would share one folder. With a worktree each, they never touch each other's files, so the rule can go for these workspaces.
2. **The spec runs on the work item's branch.** The spec's documents, its ticks and the code all land on one branch, and the pull request carries all of it.
3. **A clean ending.** When the work item is done, open a pull request, merge, keep the branch or throw it away, in one step. Nothing is left in your clone.
4. **Events have a home.** A pull request belongs to the work item, so "PR merged" or "checks failed" (phase 2 item 2) goes to its workspace.
5. **Level 2** covers what level 1 cannot: two agents on one work item at once, a risky try without touching the work item's branch, a schedule or event running while you work, and the worker sessions of a hand-off (phase 2 item 4).

## 3. What gets a worktree

| What | Worktree | Why |
|---|---|---|
| Workspace linked to a work item | A switch in Add workspace and Next work item, on by default | One work item, one branch |
| Workspace with no work item | The same switch, off by default | You decide |
| Workspace that already has sessions | Not in this version: only when the workspace is made | A runtime keeps its conversation under the folder it ran in, so old sessions cannot move into the worktree |
| Session in No workspace | Never | It has no work item |
| Session in a worktree workspace | Level 2: a switch "Own branch" in the start box, off by default | Only when you want two lines of work at once |
| Schedule in a worktree workspace | Runs in the workspace's worktree. Level 2 adds "Own branch", on by default for schedules | It runs with no tab open |
| Evaluator variant | No | It already has its own copy |
| Folder not in git, or a repository with no commit | No: the switch is not shown | Nothing to make a worktree from |

The switch is never shown greyed out.

## 4. Level 1: the work item's worktree

### 4.1 The branch

1. **The work item already has a branch** (made with "Create a branch" in Azure DevOps or GitHub): the worktree uses that branch. Eesha Code fetches it first.
   - Azure DevOps: read from the work item's links. The connector already reads them, and a branch is a link of kind "Branch" (`src/server/connectors/ado.ts:720`).
   - GitHub: the issue's linked branches, read through GraphQL. The connector already has a GraphQL helper (`src/server/connectors/githubBase.ts:201`).
   - Several branches linked: the window lists them and you pick one.
2. **No branch linked:** a new branch named the way GitHub's "Create a branch" names it: the number, then the title as a short name. For example `12345-fix-login-token`. A workspace with no work item uses its own name. The window shows the name, and you can change it before saving.
3. **Where a new branch starts:** the branch checked out in your clone, at its last commit. Your uncommitted changes stay in your clone and are not in the worktree; the window says so.
4. **The branch is already checked out** in your clone or in another worktree: git refuses. The window says where it is checked out, and names the workspace or session when it is one of ours.

### 4.2 The folder

`~/.eesha/wt/<repo name>-<4 letters of a hash of its path>/<work item number, or the last 6 letters of the workspace id>`. For example `~/.eesha/wt/eesha-code-3f2a/12345`. It sits outside the repository, so your `git status` stays clean and nothing needs ignoring. The path is kept short for Windows' path length limit.

### 4.3 The git commands

1. New branch: `git -C <clone> worktree add -b <branch> <folder> <commit>`
2. Linked branch: `git -C <clone> fetch origin <branch>`, then `git -C <clone> worktree add --track -b <branch> <folder> origin/<branch>`
3. Then `git -C <clone> worktree lock --reason "Eesha Code workspace <name>" <folder>`, so a `git worktree prune` you run yourself never removes it.
4. If a step fails, the half-made worktree and branch are removed, the workspace is not saved, and the window says why. A linked branch is never deleted on the remote.

### 4.4 The setup

From the workspace's own settings (kept in `state.json`, never read from the repository, because a file in a repo would run code as soon as you open it). Next work item copies them to the new workspace.

1. **Copy into each worktree:** files git ignores that the work needs, like `.env` or `appsettings.Development.json`. Copied when they exist.
2. **Run first in each worktree:** one command, like `npm ci`. It runs right after the worktree is made, shown on the workspace page like a background job. Send waits for it. If it fails, the worktree stays, the page shows its last lines, and offers **Run again**.

### 4.5 How the worktree is used

The workspace's first folder stays your clone. So the workspace keeps its key, and everything that finds a workspace by its main folder still works (`workspaceKey` and `newestAt` in `src/server/protocol.ts:651`).

One new helper gives the workspace's **working folder**: the worktree (plus the main folder's place under the repository root) when it has one, else the first folder. It is used in three places:

1. `sessionFolders` (`src/server/workspaces.ts:264`): a new session's first folder is the worktree.
2. `mainFolderOf` (`src/server/protocol.ts:684`): where SDD keeps the workspace's specs. So specs live in the worktree, on the branch.
3. A schedule's new session (`src/server/EeshaServer.ts:3174`).

A worktree has only what is committed. Specs you never committed in your clone are not in it. New specs made in the workspace are made in the worktree, and go on the branch when you commit them.

### 4.6 The record

`Workspace` in `src/server/protocol.ts:581` gets:

```ts
worktree?: {
    repo: string;        // your clone's repository root
    path: string;        // the worktree's root
    branch: string;
    linked: boolean;     // the branch came from the work item
    base: { branch?: string; commit: string };   // where it started; the branch to update from and merge into
    made: number;
    state: "open" | "pr" | "merged" | "kept" | "discarded" | "gone";
    pr?: string;         // the pull request's link, once opened
    merged?: string;     // the commit it was merged as
};
worktreeSetup?: { copy: string[]; run?: string };   // copied by Next work item
```

### 4.7 While the work goes on

1. **The work item line,** above the message box of every session in the workspace: the branch, what it started from, commits so far, files not committed, and **Finish work item…**.
2. **The header** names the branch after the workspace name.
3. **This session › Folders** shows "Worktree of 12345" with the branch, the base and the path, and **Open folder**. To edit by hand in your own editor, open that folder, not your clone.
4. **The Git panel** shows the worktree's repository, on its branch. Switching to another branch is not offered there.
5. **When the base moves on** (someone pushed to `master`, or you committed in your clone), the line says "master moved 3 commits" and offers **Update from master**. That merges the base into the work item's branch, inside the worktree. A conflict stays in the worktree: the Git panel shows it there, and you can ask the agent to fix it. Your clone is never part of it.
6. **Sessions in one workspace share its folder,** the same as today. For two agents at once, use a session branch (level 2).

### 4.8 Finish work item

**Finish work item…** (on the line, and in the workspace menu) opens one window. It shows the branch, its commits, and the files not committed yet.

1. **Files not committed.** Listed first, with a message box and the AI button (the same as the Git panel's). **Commit** makes them a commit on the branch. Merge and pull request need everything committed; until then those two say why.
2. **Merge into `<base>`.**
   1. If the base moved, it updates from the base first (4.7.5). With a conflict it stops and says so.
   2. Then the base is moved forward to the branch, a fast-forward only, so your clone never gets a merge it did not ask for:
      - Base checked out in your clone: `git merge --ff-only <branch>` there. If you have changed the same files there, git refuses and touches nothing; the window lists the files.
      - Base not checked out anywhere: `git update-ref refs/heads/<base> <branch tip> <old base tip>`. No working files change.
      - Base checked out in another worktree: refused, and it names that workspace.
   3. **As one commit** (a tick box): inside the worktree, `git reset --soft <base>` and one commit with the message from the box (AI button there too), then the fast-forward.
3. **Push and open a pull request.** Pushes the branch, then opens the pull request through the connector (GitHub or Azure DevOps, by the remote), **linked to the work item**: on Azure DevOps through the pull request's work item links; on GitHub with "Closes owner/repo#12" in its text. Title and text are written by the AI from the commits, and you can edit them in the window. Your click is the approval, so no extra card. Needs that connector connected with pull requests on Read and write; if not, this choice says so and links to Connectors. After the pull request opens, the worktree stays, so sessions can fix review comments.
4. **Keep the branch.** Removes the folder, keeps the branch.
5. **Throw it away.** Removes the folder and deletes the local branch. It asks once, with how many commits and files are lost. The branch's last commit is kept for 14 days under `refs/eesha/discarded/<branch>`. A branch that is on the remote is never deleted there.
6. **Session branches still open** (level 2) are listed. They are not part of the ending: finish them first if you want their work in. Throw it away removes them too, and says so.

After merge, keep or throw away:

1. The worktree is unlocked and removed: `git worktree unlock`, then `git worktree remove` (never `--force`, except for Throw away).
2. Each session's thread gets a line: "Merged into master as 1a2b3c4. Worktree removed."
3. The workspace is archived. Its sessions can be read but not sent to: "This work item's worktree is gone." The workspace page offers **Next work item**.

## 5. Level 2: a session branch inside the work item

Built in slice 5. See the differences at the top.

1. **The switch.** In a worktree workspace, the start box has "Own branch", off by default (on by default in the schedule form). Under it: "Branches from 12345-fix-login-token at 9c1e4d2. Uncommitted changes stay in the work item's folder."
2. **The branch.** `<work item number>-<a short name from the text you typed>-<last 6 letters of the session id>`. For example `12345-try-cache-k3x9q2`. It starts from the work item branch's last commit.
3. **The folder.** `~/.eesha/wt/<repo>-<hash>/<work item number>-<last 6 letters of the session id>`, made and locked the same way as 4.3. The workspace's setup (4.4) runs in it too, before the first message is sent.
4. **The record.** `SavedSession` in `src/server/sessions.ts` gets `branch?`, the same record as `Workspace.worktree` (its `base` is the work item's branch), and `branchOf?` on a copy made by Go back (it points at the owner and never removes the folder). The session's first folder is the folder of its branch.
5. **The session line.** Branch, "from 12345-fix-login-token", commits, files not committed, and **Finish…**.
6. **Its Finish has two choices only:**
   1. **Merge back into the work item's branch.** Update from the work item's branch first, then a fast-forward of the work item's branch in the workspace's worktree (`git merge --ff-only` there). If the workspace's folder has changes in the same files, git refuses and the window lists them. "As one commit" works the same as 4.8.
   2. **Throw it away.** Same as 4.8.5.
   3. No pull request and no merge into master: those belong to the work item.
7. **After finish,** the session moves to Done and can be read but not sent to.
8. **Deleting a session** with an open branch asks: Throw it away, or Cancel.
9. **Hand-off workers** (phase 2 item 4) always get their own session branch.

## 6. What works unchanged

Everything that reads a session's folders, because the session's first folder is the worktree:

1. The runtime's working folder, on every runtime.
2. The path limit in the permission check: the worktree is the session's folder; your clone is outside it.
3. AI changes, Undo, Keep, Review all, and Go back with "Also put my files back".
4. Files, @ file search, Find a file, file links in the thread.
5. Background jobs and Run on a command block: they run in the worktree.
6. `.eesha/system.md` and `.eesha/kiro.md`: read from the worktree, so they are the branch's own copies (committed ones only).
7. The spec page, phase chats and Implementation, through `mainFolderOf`.

## 7. What has to change

| # | Where | Change |
|---|---|---|
| 1 | New `src/server/worktrees.ts` | Make, check, update from base, merge, push, remove. Runs git with `execFile`, like `git()` in `src/server/evals.ts:272`. |
| 2 | `Workspace` in `src/server/protocol.ts:581`, `src/server/workspaces.ts` | The `worktree` record and `worktreeSetup`. The working folder helper. |
| 3 | Workspace save, `src/server/EeshaServer.ts:1222` | A new workspace saved with the switch on makes the worktree first. Next work item copies the switch and the setup. |
| 4 | `sessionFolders` (`src/server/workspaces.ts:264`), `mainFolderOf` (`src/server/protocol.ts:684`), schedule start (`src/server/EeshaServer.ts:3174`) | Use the working folder. |
| 5 | Archive and remove workspace, `src/server/EeshaServer.ts:1297` and `:1310` | Archive keeps the worktree. Remove with an open worktree asks: keep the branch, throw it away, or cancel. |
| 6 | `src/server/memory/Memory.ts:136` | Folder memory of a worktree is your clone's: the agent sees the same folder memories. |
| 7 | `src/server/sessions.ts` (`rememberFolders`) | A worktree path is never saved as a recent folder, and never offered as a new workspace. |
| 8 | `src/server/git.ts` | No branch switch in a worktree. In any session, git's "branch is already used by worktree" error names the workspace or session that has it. |
| 9 | Connectors | Read a work item's linked branches (ADO links, GitHub GraphQL). Link a new pull request to the work item. |
| 10 | Server start | Check every open record (section 8). |
| 11 | Level 2: `SavedSession` (`src/server/sessions.ts:39`), new session (`src/server/EeshaServer.ts:995`), session delete (`:4154`, `:4239`), `src/server/background/backgroundStore.ts` | The session branch, its switch, and the schedule's "Own branch". |
| 12 | Web: Workspace dialog, work item line, header, Finish window, start box switch (level 2), Schedules dialog, Settings › Storage | See section 9. New UI library parts need your approval first. |

## 8. Safety and clean-up

1. Eesha Code never removes a worktree that has uncommitted changes or commits on no other branch without asking. Git itself refuses a dirty `worktree remove`, and Eesha Code does not force it unless you picked Throw away.
2. A branch on the remote is never deleted by Eesha Code.
3. **At server start,** each open record (both levels) is checked against `git worktree list --porcelain`:
   1. The folder is gone but the branch is there: the workspace (or session) says "The worktree folder is gone" and offers **Make it again from the branch**.
   2. The branch is gone too, or the repository moved: the state becomes `gone`, and it says so.
4. **Windows file locks.** A program holding files in the worktree (an editor, a running job) stops the removal. Eesha Code's own jobs in it stop first; anything else is named in the message.
5. **A limit:** at most 10 open worktrees per repository, both levels counted. A schedule that would make an 11th does not start, and its row and a notice say why. This stops a loop of schedules or events from filling the disk.
6. **Settings › Storage** lists the worktrees: workspace or session, branch, state and size on disk, with **Remove** for those whose workspace or session is gone.
7. **The 14 days of a thrown-away branch's last commit** are counted from a list in `~/.eesha/discarded-branches.json`, not from the workspace or session record. So deleting the session, or removing the workspace from the list, does not leave the commit in the repository forever. Throwing away a branch of the same name again starts its 14 days again. The list is checked at server start and once a day after that. A branch thrown away before the list was kept is put on it from its record at server start, while that record is still there.

## 9. The screens

Drawn in the Claude design (link at the top). Each one is an artboard there.

1. **Add a workspace with its own worktree.** The Workspace window with the work item, the "Own worktree" switch, the branch (the linked one, or a new one with its name), and the setup.
2. **Sessions in the work item's worktree.** The header with the branch, the work item line above the message box, and Folders in This session.
3. **Base moved.** The line says how far the base moved, with Update from master; after a conflict it says the conflict is in the worktree.
4. **Finish work item.** The window from 4.8.
5. **After finish.** The thread line, the archived workspace, Next work item; and the pull request case, where the work goes on.
6. **Schedules and Storage.** The schedule form in a worktree workspace, and the Settings › Storage list.
7. **Level 2: a session branch.** The start box switch, the session line, and its two-choice Finish.
8. **How it works.** Both levels, from making the worktree to the endings, as boxes and arrows.
9. **The record.** Where the folders live, what is saved, the states, the git command for each step, and the code each part touches.

## 10. Build slices

Thinnest runnable path first, each one usable on its own:

1. **Slice 1.** The switch in Add workspace. A worktree on a new branch from the base's last commit. Sessions and specs in the workspace work there; the work item line shows the branch. Finish offers only Keep the branch and Throw it away. Done when a session's edits and a spec's documents show only in the worktree, and your clone's `git status` stays clean.
2. **Slice 2.** Update from master, and Merge into the base: commit first, update, fast-forward, as one commit.
3. **Slice 3.** The work item's linked branch, and Push and open a pull request linked to the work item.
4. **Slice 4.** Setup (copy files, run first), the checks at server start, Settings › Storage, and the end of the one-work-item-per-repo rule for worktree workspaces.
5. **Slice 5, level 2.** Session branches and the schedule's "Own branch". When hand-off is built, or when you need two agents on one work item.

## 11. Open questions

My pick is first in each one.

1. Where the folders live: under `~/.eesha/wt/`, or beside the repository.
2. The workspace switch: on by default when a work item is linked and off otherwise, or always on.
3. Existing workspaces: a worktree only when the workspace is made, or one can be added later (old sessions stay in the clone).
4. Extra folders: only the main folder gets a worktree, or every git folder of the workspace. Submodules inside worktrees are a known pain point in git.
5. The rule "never two work items in the same repo at once": dropped for worktree workspaces, or kept.
6. Uncommitted changes in your clone: stay there (not copied), or copied into the worktree as a first commit.
7. Merge: fast-forward after an update from the base, with "as one commit" as a tick box; or always a merge commit.
8. Throw away: keep the branch's last commit for 14 days, or delete it at once.
9. After finish: the workspace is archived and its sessions are read-only, or its sessions can carry on in the clone as new conversations.
10. A schedule in a worktree workspace: runs in the workspace's worktree until level 2 is built, then on its own branch by default.
