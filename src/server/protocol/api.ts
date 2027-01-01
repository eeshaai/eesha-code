

/*
 * The request paths the page posts to, with what each one takes and answers.
 */

/** The request paths the page posts to. */
export const API = {

    /** `{ view, message }` - a chat message, passed to the chat as it is. */
    chat: "/api/chat",

    /**
     * `{ stream, view, chat? }` → `{ ok: true }` or `{ problem }`. A tab
     * with no stream of its own - an Evaluator column's frame - opens on
     * the stream of the page `stream` names, which shows it. Everything
     * for it comes on that stream as `{ type: "eesha.forView", view,
     * message }`, the hello first. The browser keeps only 6 connections
     * to one server open, so one stream per column would leave a page of
     * 3 columns, opened twice, waiting for ever.
     */
    join: "/api/join",

    /** `{ view }` → `{ ok: true }`. The column's frame went: its tab ends, and its page's stream stays open. */
    leave: "/api/leave",

    /**
     * `{ address }` → `{ ok: true }` or `{ problem }`. Opens an address of
     * this page (its path and query) in a new app window: what Ctrl+click,
     * Shift+click and the middle button do on a link to this page. Only
     * this server's own page addresses (shared/windowAddress.ts).
     */
    openWindow: "/api/window",

    /**
     * `{ view, prompt, part?, text, at }` → `{ chatId }` or `{ problem }`.
     * The side chat of one message of this tab's session, made when it has
     * none. `prompt`: the person's message it starts from (see
     * `PromptRef`). `part`: the AI's message after that one, from 0.
     * `text`, `at`: how the message starts and when it was written, for
     * the panel's list.
     */
    sideOpen: "/api/side/open",

    /** `{ view, chatId }` → `{ ok: true }` or `{ problem }`. Deletes one side chat of this tab's session. It cannot be brought back. */
    sideDelete: "/api/side/delete",

    /** `{ path? }` → FolderListing. */
    folders: "/api/folders",

    /**
     * `{ folders }` → `{ chatId, workspace? }` or `{ problem }` - `workspace`:
     * the key of the workspace the session is in. A new session in these
     * folders - none: it works in its scratch folder. `{ folder }` instead:
     * a new session in that folder - in its workspace's folders, on its
     * runtime and model, when it is a workspace's main folder (see
     * Workspace). Optional, picked on the start page: `runtime` and
     * `model` beat the workspace's; `level` (`{ runtime, level }`) is
     * saved as that runtime's Permissions level. `ownBranch: true` in a
     * workspace with an open worktree: the session gets a branch of its
     * own, named from `text` (its first message). `first: { text, files }`:
     * a message the window that opens the session sends - see `firstText`.
     */
    newSession: "/api/session",

    /**
     * `{ view, folders }` → `{ ok: true }` or `{ problem }`. This tab's
     * session works in these folders from now on: its workspace's folders,
     * and any one-off extra folders of its own.
     */
    setWorkspace: "/api/session/workspace",

    /**
     * `{}` → `{ chats: ChatRow[], aliases, workspaces: Workspace[], kiro: KiroRow[] }`.
     * Every chat with a message, newest first. `aliases`: the names given
     * to folders that are no workspace's main folder, folder key (see
     * `folderKey`) to the name the list shows. `workspaces`: every
     * workspace, with its name and folders. `kiro`: Kiro's own
     * sessions in those folders - read in the background, so the first
     * list may have none, and `eesha.listChanged` follows when they come.
     */
    chats: "/api/chats",

    /**
     * `{ view }` → SessionInfo, or `{ problem }` when the tab shows no
     * session. What the Session panel shows that only the server knows.
     */
    sessionInfo: "/api/session/info",

    /** `{ sessionId }` → `{ chatId }` or `{ problem }`. Makes one of the `kiro` rows an Eesha Code session, its thread read back from Kiro. */
    openKiro: "/api/kiro/open",

    /**
     * `{ view, sessionId }` → `{ ok: true }` or `{ problem }`. Deletes one
     * of the `kiro` rows in Kiro, for good, after a question in this tab.
     * Refused while Kiro says it is working.
     */
    deleteKiro: "/api/kiro/delete",

    /** `{ view, sessionId }` → `{ ok: true }` or `{ problem }`. Asks for a new name in this tab, then renames one of the `kiro` rows in Kiro. */
    renameKiro: "/api/kiro/rename",

    /**
     * Workspace → `{ ok: true, key }` or `{ problem }`; the answer's `key` is the
     * saved workspace's, so the page can open a new one. With `key`: changes the
     * workspace with that key. Without: adds one - a second one on a main
     * folder that has a workspace already gets a key of its own. `name`
     * empty: the main folder's name. `link` is the work item's or issue's
     * `>` path, as a list of levels; absent: no link.
     */
    saveWorkspace: "/api/workspaces/save",

    /** `{ key, archived }` → `{ ok: true }` or `{ problem }`. Archives a workspace, or brings it back. */
    archiveWorkspace: "/api/workspaces/archive",

    /**
     * `{ path }` → `{ link: WorkspaceLink }` or `{ problem }`. What a
     * picked `>` path is as a workspace's link: only an ADO work item or
     * a GitHub issue is one.
     */
    workspaceItem: "/api/workspaces/item",

    /** `{ key }` → `{ ok: true }`. Takes the workspace with this key off the list. Its sessions stay. */
    removeWorkspace: "/api/workspaces/remove",

    /**
     * `{ folder }` → WorktreeOffer. Whether a new workspace on this main
     * folder can have its own worktree, and what it would start from.
     */
    worktreeOffer: "/api/workspaces/worktree-offer",

    /**
     * `{ key, chatId? }` → WorktreeView or `{ problem }`. A workspace's
     * worktree as it is now - or, when the session `chatId` has a branch
     * of its own, that branch (`session: true`). The commit, update,
     * setup, make-again and finish routes take `chatId` the same way.
     */
    worktreeState: "/api/workspaces/worktree",

    /**
     * `{ key, ending: "merge" | "keep" | "discard", squash?, message? }` →
     * `{ ok: true, text }` or `{ problem }`. Finish work item: merges the
     * branch into its base (`squash`: as one commit with `message`), or
     * keeps the branch, or throws it away; then removes the worktree's
     * folder and archives the workspace. With `chatId` of a session on
     * its own branch: `merge` (back into the work item's branch) or
     * `discard` only, and nothing is archived.
     */
    finishWorktree: "/api/workspaces/worktree-finish",

    /**
     * `{ key }` → `{ ok: true, text }` or `{ problem }`. Update from the
     * base: merges the base branch into the worktree's branch, inside
     * the worktree. A conflict stays there, and the answer says so.
     */
    updateWorktree: "/api/workspaces/worktree-update",

    /** `{ key, message }` → `{ ok: true }` or `{ problem }`. Commits every file not committed in the worktree. */
    commitWorktree: "/api/workspaces/worktree-commit",

    /**
     * `{ key, title, body }` → `{ ok: true, text, url }` or `{ problem }`.
     * Push and open a pull request: pushes the worktree's branch, then
     * opens a pull request into its base through the connector of its
     * remote, linked to the work item. The worktree stays.
     */
    pullRequestWorktree: "/api/workspaces/worktree-pr",

    /**
     * `{ view, key }` → `{ title, body }` or `{ problem }`. A pull
     * request's title and text, from a hidden session on the runtime and
     * model of the chat this tab shows, which reads the branch's commits.
     */
    worktreePrText: "/api/workspaces/worktree-pr-text",

    /**
     * `{ link }` → `{ branches: string[] }` or `{ problem }`. The branches
     * the work item at this `>` path links to - made with its "Create a branch".
     */
    worktreeBranches: "/api/workspaces/worktree-branches",

    /** `{ key }` → `{ ok: true }` or `{ problem }`. Runs the workspace's setup command in its worktree again. */
    runWorktreeSetup: "/api/workspaces/worktree-setup",

    /** `{ key }` → `{ ok: true, text }` or `{ problem }`. Makes the worktree's folder again from its branch, when the folder is gone. */
    remakeWorktree: "/api/workspaces/worktree-remake",

    /** `{}` → `{ folders: WorktreeFolderView[] }`. Every folder under ~/.eesha/wt, for Settings › Storage. */
    worktreeFolders: "/api/worktrees",

    /** `{ path }` → `{ ok: true }` or `{ problem }`. Removes a folder under ~/.eesha/wt that nothing uses any more. */
    removeWorktreeFolder: "/api/worktrees/remove",

    /** `{}` → AiOptions. For the workspace window. */
    aiOptions: "/api/ai",

    /**
     * `{ workspace }` → `{ schedules: ScheduleView[] }`. A workspace's
     * schedules, oldest first.
     */
    schedules: "/api/schedules",

    /** `{ workspace, schedule: ScheduleAsk }` → `{ ok: true }` or `{ problem }`. Adds a schedule, or changes the one with its id. */
    saveSchedule: "/api/schedules/save",

    /** `{ id }` → `{ ok: true }` or `{ problem }`. */
    removeSchedule: "/api/schedules/remove",

    /** `{ id }` → `{ chatId }` or `{ problem }`. Runs it now: a new session in its workspace, sent its message. */
    runSchedule: "/api/schedules/run",

    /** `{ chatId, mark }` → `{ ok: true }` or `{ problem }`. Pins or archives a chat; `mark: null` puts it back in its folder. */
    markChat: "/api/chats/mark",

    /**
     * `{ chatId, askId, answer: ListAnswer }` → `{ ok: true }` or `{ problem }`.
     * Answers a permission card of a waiting session from the Other
     * sessions popup, without opening the session. It goes the same way as
     * a click on the card in the session's own page: the thread gets the
     * answer line, and a page showing the session sees the card answered.
     * Deny sends no reason. `problem` is `ALREADY_ANSWERED` when the card
     * was answered already or is gone.
     */
    answerAsk: "/api/chats/answer",

    /**
     * `{ view, chatIds, where }` → `{ ok: true }` or `{ problem }`. Deletes
     * these chats after one question in this tab - "Delete all 5 chats
     * <where>?", saying how many of them are pinned or archived. Nothing
     * is deleted when any of them is working or open in another tab.
     * `{ view, chatIds: [one], row: true }`: a row's own Delete - the
     * question names the session. When the delete leaves a folder with
     * no session, the question offers to keep it in the list.
     */
    deleteChats: "/api/chats/delete",

    /**
     * `{ folder, name }` → `{ ok: true }` or `{ problem }`. The name the
     * session list shows for the workspace whose main folder this is - or,
     * for a folder that is no workspace's, its alias. Empty: the folder's
     * own name again.
     */
    workspaceName: "/api/workspaces/name",

    /** `{ view }` → `{ title, text }` or `{ problem }`. This tab's chat as Markdown, for Export. */
    exportChat: "/api/chat/export",

    /** `{ query }` → `{ hits: SearchHit[] }`. The chats whose messages - the person's and the agent's answers - hold this text. */
    searchChats: "/api/chats/search",

    /** `{ view, id, value }` - the answer to a `eesha.prompt`. `value` absent: backed out. */
    reply: "/api/reply",
    /**
     * `{ view, pageWorkspace?, path? }` → `{ entries: FileItem[] }` or `{ problem }`. For the
     * files pane. No path: the chat's folders - the scratch folder first
     * when the agent works there. A path: what is in that folder, folders
     * first; `.git` and `node_modules` are left out. Only inside the chat's folders.
     *
     * A tab with no session sends `pageWorkspace`: the key of the
     * workspace the page shows (a workspace page's, or the one the start
     * page's header shows). The files, file and git routes then work in
     * that workspace's folders instead of a chat's.
     */
    files: "/api/files",
    /** `{ view, path }` → `{ text }` or `{ problem }`. One file's text for a file tab. Outside the chat's folders or large: `outside` or `large` too, until `openOutside` or `openLarge` is sent. */
    file: "/api/file",
    /** `{ view, paths }` → `{ ok: true }`. The tab gets `eesha.fileChanged` when one of these files (full paths it may read) changes on disk. An empty list stops the watch. */
    fileWatch: "/api/file/watch",
    /** `{ view, path, text }` → `{ ok: true }` or `{ problem }`. Writes a Markdown file of a file tab's Doc view. Only inside the tab's folders, and not while the session's agent is working. */
    saveFile: "/api/file/save",
    /** A GET, for a design's frame: `?path=` the design's full path, and `version=` the number of an older version. Its page, under rules of its own - see DESIGN_POLICY in artifacts.ts. */
    design: "/api/design",
    /** `{ path }` → `{ pages, parts, versions }`: every design beside this one, in order, each a `DesignPage`, and how often each component of their design system is used, each a `PartUse`, and each `DesignVersion` there is. */
    designPages: "/api/design/pages",
    /**
     * `{ view, path, stamp, change }` → `DesignSaved` (artifacts.ts). A change
     * by hand in a design's file: `change` is one `DesignChange` (designSource.ts).
     */
    changeDesign: "/api/design/change",
    /** `{ view, path }` → `{ undo }`, the number of the change before it or 0, or `{ problem }`. Takes back the last change by hand. */
    undoDesign: "/api/design/undo",
    /** `{ view, path, version }` → `{ ok }` or `{ problem }`. Makes all pages what they were in that version. What they are now is kept as a version too. */
    bringBackDesign: "/api/design/back",

    /**
     * `{ path }` → `{ ok }` or `{ problem }`. Opens a file a tab cannot show
     * (a picture, a PDF) in the system's own app for it. Any full path, but
     * never a program or script: the system would run it.
     */
    openInApp: "/api/file/app",

    /** `{ path }` → `{ ok }` or `{ problem }`. Shows a file selected in its folder, in Explorer or Finder. Any full path: nothing is run. */
    showInFolder: "/api/file/folder",

    /**
     * `{ path? }` → `{ entries: FileItem[] }` or `{ problem }`. For File
     * explorer, which needs no session. No path: the drives (`/` off
     * Windows). A full path: what is in that folder, as `files` lists it.
     */
    explorerFiles: "/api/explorer/files",

    /** `{ path }` → `{ text }` or `{ problem }`. One file's text for File explorer: any full path. */
    explorerFile: "/api/explorer/file",

    /**
     * `{ path }` → `{ key }` or `{ problem }`. File explorer's Open as
     * workspace on a folder: the workspace named like the folder whose main
     * folder it is - made, or brought back, if needed (server/chatAbout.ts).
     */
    explorerWorkspace: "/api/explorer/workspace",

    /**
     * `{}` → `{ state, gone }`. What File explorer brings back when it
     * opens: its tabs and open folders, without the ones that are not
     * there any more (`gone`: how many files). See server/explorerState.ts.
     */
    explorerState: "/api/explorer/state",

    /** `{ state }` → `{ ok: true }` or `{ problem }`. File explorer's tabs and open folders, kept for next time. */
    saveExplorerState: "/api/explorer/state/save",

    /** `{ chatId }` → `{ state, gone }`. A session's file tabs from last time, as `explorerState` gives File explorer's. */
    sessionTabs: "/api/session/tabs",

    /** `{ chatId, state }` → `{ ok: true }` or `{ problem }`. A session's file tabs, kept for next time. */
    saveSessionTabs: "/api/session/tabs/save",

    /**
     * `{ path }` → `ChatAboutPlace` or `{ problem }`. File explorer's Chat
     * about this popup: which workspace a session about this full path
     * goes to, and whether it is there, archived or still to be made.
     * Nothing changes. See server/chatAbout.ts.
     */
    chatAboutPlace: "/api/chat-about/place",

    /**
     * `{ path }` → `{ folder, workspace }` or `{ problem }`. Chat about
     * this's Start chat: that workspace made, or brought back, if needed.
     * The page then sends `newSession` with the two.
     */
    chatAbout: "/api/chat-about",

    /**
     * `{ chatId }` → `{ first?: { text, files } }`. The first message a
     * new session was started with (`newSession`'s `first`), given once:
     * the new window that shows it sends it. A window of its own cannot
     * read the starting window's sessionStorage.
     */
    firstText: "/api/first-text",

    /**
     * `{ view, chatId, callId, part, arg? }` → `{ text }` or `{ problem }`.
     * The whole text of one tool call, for its tab in the editor: `part`
     * is `input` or `output`, and `arg` picks one argument of the input.
     * Only a chat of this tab's history. See `core/events/toolTexts.ts`.
     */
    toolText: "/api/tool-text",

    /**
     * `{ view }` → `{ repos: GitStatus[], problems: { root, problem }[] }`.
     * Every repository the chat's folders give, with its state. One whose
     * state git could not read is in `problems` instead.
     */
    gitStatus: "/api/git/status",

    /** `{ view, root }` → GitLists or `{ problem }`. Branches, tags, stashes and remotes. */
    gitLists: "/api/git/lists",

    /**
     * `{ view, root, refs?: GitGraphRefs, skip?, limit?, line? }` → GitCommitPage or `{ problem }`.
     * Graph's commits, newest first, 50 at a time. `refs` picks the
     * branches (Auto when absent); `skip` is how many are shown already,
     * for "Load more commits". `limit`: fewer than 50 at a time. `line`:
     * only the branch's own line - the commit checked out and its first
     * parents - for "Undo commits till"; `refs` is not used then.
     */
    gitCommits: "/api/git/commits",

    /** `{ view, root, hash }` → GitCommitDetails or `{ problem }`. What one commit changed, and its whole message. */
    gitCommitFiles: "/api/git/commit-files",

    /** `{ view, root, ask: GitDiffAsk }` → GitDiff or `{ problem }`. */
    gitDiff: "/api/git/diff",

    /** `{ view, root, path }` → GitBlame or `{ problem }`. Who last changed each line of the file on disk. */
    gitBlame: "/api/git/blame",

    /** `{ view, root, action: GitAction }` → `{ ok: true, text? }` or `{ problem }`. Refused while the agent works. */
    gitAction: "/api/git/action",

    /** `{ view, on }` → `{ ok: true }`. While on, the tab gets `eesha.gitChanged` when a file in one of the chat's repositories changes. */
    gitWatch: "/api/git/watch",

    /**
     * `{ view, root }` → `{ message }` or `{ problem }`. A commit message
     * from a hidden session on the chat's runtime and model, which looks
     * at the repository itself and is deleted after. `{ view, stop: true }`
     * stops the one running for this tab.
     */
    gitMessage: "/api/git/message",

    /**
     * `{ view }` → `{ shells: ShellChoice[], admin: boolean, machines: string[], check?: string }`.
     * The shells on this machine, the default first. `admin`: Run as
     * admin works here (Windows only). `machines`: the names of the
     * machines this tab's workspace offers (see
     * docs/phase-2/6-machines.md). `check`: the name of the model a
     * failed block is checked with - not sent when there is none.
     */
    shells: "/api/shells",

    /**
     * `{ view, code, shell, folder }` or `{ view, code, machine }` →
     * `{ id }` or `{ problem }`. Runs a command block once, in one of
     * this tab's session folders - or on a machine, by its name. What it
     * prints comes as `eesha.run` events with that id.
     */
    run: "/api/run",

    /** `{ view, id }` → `{ ok: true }`. Stops a run this tab started. */
    runStop: "/api/run/stop",

    /**
     * `{ view, id, code, output, exit?, shell?, folder?, machine? }` →
     * `{ answer }` or `{ problem }`. Asks the model in `eesha.commandCheck`
     * why a command block's run failed, in a hidden session that only
     * reads this tab's session folders and is deleted after. Nothing goes
     * to the chat. `{ view, id, stop: true }` stops the check with that id.
     */
    runCheck: "/api/run/check",

    /**
     * `{ view, code, shell, folder }` → `{ ok: true }` or `{ problem }`.
     * Opens the shell in its own window as administrator (Windows only),
     * in one of this tab's session folders, with the command shown and
     * waiting for Enter. Answers once the person has answered the Windows
     * prompt. Nothing the command prints comes back.
     */
    runAdmin: "/api/run/admin",

    /**
     * `{ view }` → `{ shell?: SessionShellView }`. The shell of the
     * session this tab shows (the drawer's Shell tab), with what it printed
     * last. What it prints after comes as `eesha.shell` events.
     */
    shell: "/api/shell",

    /** `{ view, shell, folder }` → `{ shell: SessionShellView }` or `{ problem }`. Starts the session's shell in one of the session's folders. */
    shellStart: "/api/shell/start",

    /** `{ view, id, text }` → `{ ok: true }`. What the person typed into it. */
    shellType: "/api/shell/type",

    /** `{ view, id, cols, rows }` → `{ ok: true }`. Its terminal's new size. */
    shellSize: "/api/shell/size",

    /** `{ view, id }` → `{ ok: true }`. Ends it and what runs in it. */
    shellEnd: "/api/shell/end",

    /** `{}` → SettingsView. */
    settings: "/api/settings",

    /** SettingsChange → SettingsView or `{ problem }`. Written into settings.json at once. */
    settingsChange: "/api/settings/change",

    /**
     * `{ runtime }` → `{ models: { id, name? }[] }` or `{ problem }`. A
     * runtime's model list, for the "Check failed commands with" picker.
     */
    settingsModels: "/api/settings/models",

    /** `{ text }` → SettingsView or `{ problem }`. The whole settings.json, checked before it is written. */
    settingsSave: "/api/settings/save",

    /**
     * `{ id, command, args }` → SettingsView or `{ problem }`. Starts the
     * program once to check it speaks ACP, then adds it to
     * `ai.acpAgents`. Can take up to 20 seconds.
     */
    runtimeAdd: "/api/settings/runtime/add",

    /** `{ id }` → SettingsView or `{ problem }`. Removes a runtime the person added. */
    runtimeRemove: "/api/settings/runtime/remove",

    /**
     * `{ on, run, what?, timeout? }` → SettingsView or `{ problem }`.
     * Checks the hook and adds it at the end of `hooks`.
     */
    hookAdd: "/api/settings/hook/add",

    /**
     * `{ index, run }` → SettingsView or `{ problem }`. Removes the hook at
     * that place in `hooks`. `run` must be its command, so a file changed
     * meanwhile never loses the wrong hook.
     */
    hookRemove: "/api/settings/hook/remove",

    /**
     * `{ name, command, args, shell?, folder?, hostFolder? }` → SettingsView or `{ problem }`.
     * Adds a machine to `machines`. `args` is the arguments as typed on
     * one line (see `splitArgs`).
     */
    machineAdd: "/api/settings/machine/add",

    /**
     * `{ was, name, command, args, shell?, folder?, hostFolder? }` → SettingsView or `{ problem }`.
     * Replaces the machine called `was`, in the same place in `machines`.
     * `args` is the line as typed, or the list as it was when the line
     * was not changed. A new name is also put in place of the old one in
     * each workspace that hides it.
     */
    machineEdit: "/api/settings/machine/edit",

    /** `{ name }` → SettingsView or `{ problem }`. Removes a machine from `machines`. */
    machineRemove: "/api/settings/machine/remove",

    /**
     * `{ name }` → MachineTest or `{ problem }`. Runs a short command on the
     * machine that says its name, user and folder. Gives up after a minute.
     */
    machineTest: "/api/settings/machine/test",

    /** `{}` → `{ machines: string[] }`: every machine's name, for the workspace window. */
    machines: "/api/machines",

    /** `{}` → `{ port }`: a port nothing listens on now, for the Port box. Nothing is written. */
    freePort: "/api/settings/free-port",

    /** `{}` → SettingsView. Empties ~/.eesha/trash. */
    emptyTrash: "/api/storage/trash",

    /** `{}` → SettingsView. Removes the scratch folders no chat uses. */
    removeScratch: "/api/storage/scratch",

    /** `{}` → UpdateCheckView. Asks npm for the newest Eesha Code - from the version in the footer. */
    updateCheck: "/api/update/check",

    /**
     * `{ version? }` → `{ ok: true }` or `{ problem }`. Installed from npm:
     * installs `version` and starts again. From source: `npm run build`,
     * then starts again. Refused while a session is working.
     */
    updateStart: "/api/update/start",

    /**
     * `{ kept?, quick? }` → `{ cards: ConnectorCard[] }`. The Connectors section of
     * the settings page. `kept: true`: who is signed in may be up to ten
     * minutes old, so the answer comes faster. `quick: true`: answered at
     * once, without asking az and gh who is signed in.
     */
    connectors: "/api/connectors",

    /**
     * `{ id }` → `{ ok: true }` or `{ problem }`. Starts the CLI's sign-in;
     * what it prints comes as `eesha.connectorSignIn` events. `{ id, stop: true }` stops it.
     */
    connectorSignIn: "/api/connectors/sign-in",

    /** `{ id, config: ConnectorChoices }` → `{ cards }` or `{ problem }`. Saves what is in reach and each source's access. */
    connectorSave: "/api/connectors/save",

    /** `{ id, on }` → `{ ok }` or `{ problem }`. Turns a connector on or off. Its choices stay. */
    connectorTurn: "/api/connectors/turn",

    /** `{ id }` → `{ ok }` or `{ problem }`. Disconnect: forgets the choices. The CLI stays signed in. */
    connectorRemove: "/api/connectors/remove",

    /** `{}` → MemoryView. Every memory, grouped, with the choices - the Memory section and the Connectors row. */
    memory: "/api/memory",

    /** `{ choices: Partial<MemoryChoices> }` → MemoryView or `{ problem }`. Written into settings.json. */
    memoryChoices: "/api/memory/choices",

    /** `{ memory: MemoryEdit }` → MemoryView or `{ problem }`. Adds a memory, or changes the one with that id. */
    memorySave: "/api/memory/save",

    /** `{ id }` → MemoryView or `{ problem }`. Deletes one memory. The page asks first. */
    memoryRemove: "/api/memory/remove",

    /** `{ from, to }` → MemoryView or `{ problem }`. Gives a folder's memories to another folder - it was moved or renamed. */
    memoryRepoint: "/api/memory/repoint",

    /**
     * `{ workspace }` → SpecListView or `{ problem }`. The specs in that
     * workspace's main folder.
     * `workspace` is the workspace's key - see `workspaceKey`.
     */
    sddSpecs: "/api/sdd/specs",

    // Every SDD route below also takes `folder`: a folder of the
    // workspace other than its main one, whose specs are meant.

    /**
     * `{ view, workspace, spec }` → `{ ok: true }` or `{ problem }`. This
     * tab shows that spec in its SDD editor from now on; the spec's
     * messages come as `eesha.sdd` events. A tab that showed it before is
     * told it moved.
     */
    sddOpen: "/api/sdd/open",

    /** `{ view, message }` - a message from the SDD editor, passed to the spec this tab shows. */
    sdd: "/api/sdd",

    /** `{ workspace }` → NewSpecOffers or `{ problem }`. */
    sddOffers: "/api/sdd/offers",

    /** NewSpecAsk → `{ name }` or `{ problem }`. Writes the spec's folder and idea.md. No AI runs. */
    sddCreate: "/api/sdd/create",

    /**
     * `{ path, query, refresh? }` → `{ rows: PathMatch[] }`. New spec's
     * connector picker: the rows one level below `path`,
     * the same rows the compose box's `>` list shows.
     */
    sddPick: "/api/sdd/pick",

    /**
     * `{ path }` → `{ line?, link?, problem? }`. What a picked item is -
     * the line the compose box would send - and its link, which New spec
     * records in idea.md.
     */
    sddPickLink: "/api/sdd/pick-link",

    /** `{ workspace }` → CopyStyleOffers or `{ problem }`. What the Copy a style window offers. */
    sddCopyOffers: "/api/sdd/copy-offers",

    /** CopyStyleAsk → `{ text }` or `{ problem }`. Copies a built-in style as a new style. */
    sddCopyStyle: "/api/sdd/copy-style",

    /**
     * WriteStyleAsk → WriteStyleAnswer. Copies the built-in Custom style
     * under the name typed, then answers the chat that changes it.
     */
    sddWriteStyle: "/api/sdd/write-style",

    /** `{ workspace, style }` → StyleCheck. Loads the style the way New spec does. */
    sddCheckStyle: "/api/sdd/check-style",

    /** `{ workspace, style }` → `{ ok }` or `{ problem }`. Adds a style that loads to sdd.styles in settings.json. */
    sddOfferStyle: "/api/sdd/offer-style",

    /** `{ workspace, sort }` → `{ ok }`. Keeps the workspace's spec order; every tab reads its list again. */
    sddSort: "/api/sdd/sort",

    /**
     * `{ workspace }` → `{ removed }`. Throws away the old copies of spec
     * documents that "What changed" compares against, for the workspace's
     * main folder. The page asks first.
     */
    sddClearHistory: "/api/sdd/clear-history",

    /**
     * `{ workspace }` → SpecExplorerView. Every folder of the workspace,
     * each with its specs and their phases - the Specs group of the
     * workspace panel reads it.
     */
    sddExplorer: "/api/sdd/explorer",

    /**
     * `{ count }` → RecentSpecsView. The specs most recently changed, from
     * every workspace that is not archived - the start page's "Recent
     * specs". A folder that cannot be read is left out.
     */
    sddRecent: "/api/sdd/recent",

    /**
     * `{ workspace, folder?, spec }` → `{ sessions: SpecSessionView[] }`.
     * Every session the spec's phases have had, oldest first.
     */
    sddSessions: "/api/sdd/sessions",

    /**
     * `{ workspace, folder?, spec, phase? }` → SpecWidgetView or
     * `{ problem }`. What the widget over a phase chat shows: the spec's
     * phases and, for the chat's own `phase`, its document's changes and
     * open notes.
     */
    sddWidget: "/api/sdd/widget",

    /**
     * `{ workspace, path }` → SpecOfFileView. The spec and stage whose
     * document the Markdown file `path` is, so its file tab shows it with
     * the spec's own view. `{}`: no spec of the workspace writes it.
     */
    sddFileSpec: "/api/sdd/file-spec",

    /**
     * `{ workspace, folder?, spec, stageId }` → `{ chatId }` or
     * `{ problem }`. Starts a phase of the spec, as Start on the spec's
     * page does, and answers the new phase chat as soon as it is made.
     * The phase runs on after the answer.
     */
    sddStart: "/api/sdd/start",

    /**
     * `{ workspace, spec, action, phase?, text? }` → SpecCommandAnswer or
     * `{ problem }`. Runs one `>spec>NAME>action` typed in a message box
     * - see `shared/specPaths.ts` - and answers what the page does next.
     * The spec is found by name in any folder of the workspace. `text`:
     * for `next`, typed in the spec's box - the phase's first pass gets it.
     */
    sddCommand: "/api/sdd/command",

    /** `{}` → `{ evals: EvalRow[] }` or `{ problem }`. Every evaluation, newest first. */
    evalList: "/api/eval/list",

    /** `{ name }` → `{ eval: EvalView }`, `{}` when there is none by that name, or `{ problem }`. */
    evalGet: "/api/eval/get",

    /**
     * `{ name, folder, variants: EvalVariantAsk[], text, task? }` →
     * `{ eval: EvalView, sendProblem? }` or `{ problem }`. Makes the
     * evaluation and one copy of the folder per variant, then sends each
     * variant its one message: `text` (the message to all), with the
     * variant's own text under it. `task`: the saved task the text came
     * from - a `find` or `fix` task gets its closing lines added (how to
     * list the findings). `text` and `task` are kept with the evaluation.
     * `sendProblem`: the evaluation was made, but the message did not go -
     * Send to all on its page sends the kept one.
     */
    evalCreate: "/api/eval/create",

    /**
     * `{ name, onlyNew? }` → `{ ok: true }` or `{ problem }`. Sends the
     * kept message to all, each variant's own text under it. Each variant
     * gets one message, ever. Without `onlyNew` (Send to all): only while
     * no variant got its message - when the send at create did not go.
     * With it (Send to new variants): only to the variants that have not.
     */
    evalSend: "/api/eval/send",

    /**
     * `{}` → `{ tasks: EvalTask[], folder, problems }`. The saved tasks:
     * the person's own files first, then the built-in ones. `folder` is
     * where own task files go; `problems` says which files could not be read.
     */
    evalTasks: "/api/eval/tasks",

    /**
     * `{ name, variant: EvalVariantAsk }` → `{ eval: EvalView }` or
     * `{ problem }`. Adds one variant to an evaluation, with its own copy
     * of the folder from where the evaluation started. Nothing is sent to it.
     */
    evalVariantAdd: "/api/eval/variant/add",

    /** `{ name, variant }` → `{ ok: true }` or `{ problem }`. Stops the variant's turn, when one runs. */
    evalStop: "/api/eval/stop",

    /**
     * `{ name, variant }` → `{ eval: EvalView, sendProblem? }` or
     * `{ problem }`. Runs one variant again from the start: its old copy,
     * chat and numbers are thrown away, it gets a new copy from where the
     * evaluation started, and the kept message is sent to it alone.
     * Refused while it works, and before it had its message.
     * `sendProblem`: the new copy was made, but the message did not go -
     * Send to new variants sends it. It cannot be brought back.
     */
    evalVariantRetry: "/api/eval/variant/retry",

    /**
     * `{ name }` → `{ report: EvalReport }` or `{ problem }`. Every
     * variant's numbers, the files its copy differs in, and its size on disk.
     */
    evalReport: "/api/eval/report",

    /**
     * `{ name, variant?, note? }` → `{ eval: EvalView }` or `{ problem }`.
     * Saves the person's own pick and note. No `variant`: no pick.
     */
    evalPick: "/api/eval/pick",

    /**
     * `{ name }` → `{ ok: true }` or `{ problem }`. Deletes the evaluation:
     * every variant's copy, chat and saved values. Refused while a
     * variant is working. It cannot be brought back.
     */
    /**
     * `{ name, variant }` → `{ eval: EvalView }` or `{ problem }`.
     * Removes one variant: its session ends, then its copy, chat and saved
     * values go. Refused while it works, and for the last variant (delete
     * the evaluation instead). It cannot be brought back.
     */
    evalVariantRemove: "/api/eval/variant/remove",

    evalDelete: "/api/eval/delete"
} as const;
