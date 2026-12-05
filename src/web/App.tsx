import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ToChatView } from "../shared/chatMessages";
import ChatPane, { type ChatProgress } from "../view/chat/ChatPane";
import type { AgentFile } from "../view/chat/pendingChanges";
import type { SessionConnector, SessionExtras } from "../view/chat/SessionPanel";
import { CommandBlockContext } from "../view/commandBlock";
import { elapsedText } from "../view/templates/runList";
import { AppHeader, AppShell, Button, Drawer, ElapsedTimer, type FileEntry, HeaderButton, IconBar, type IconBarItem, LibraryMenu, type MenuEntry, Modal, PanelButton, PopoverDefaults, SidePanel, UiIcon } from "../view/ui";
import { API, type UpgradedView, ChatInfo, ChatMark, ChatRow, type ConnectorCard, folderKey, GitDiffAsk, GitStatus, KiroRow, mainFolderOf, PromptRequest, ReviewFile, SearchHit, type SessionInfo, type SettingsView, type SpecSessionView, type StyleChat, type Workspace, workspaceKey, worktreeOpen } from "../server/protocol";
import { focusSdd } from "../sdd/view/host";
import { bridge } from "./bridge";
import ChatList, { useSpecs } from "./ChatList";
import { CommandBlock } from "./CommandBlock";
import { type Aliases, baseName, folderName, listOrder, namesOf, NO_ALIASES } from "./chatGroups";
import { PromptDialog, ReviewDialog, ShortcutsDialog, Toast, Toasts } from "./Dialogs";
import EditorArea, { type DiffLayout, type EditorHelp } from "./EditorArea";
import { tabNames } from "./diffTabs";
import { runGitAction } from "./gitRequest";
import EeshaLogo from "./EeshaLogo";
import { closeTab, EditorTab, keepTab, NO_TABS, openTab, showTab, tabId, TabsState, TabWhat, toolTabTitle, type TurnDiff } from "./editorTabs";
import type { ToolTextAsk } from "../server/protocol";
import { gitMarks, pathKey, pathParts } from "./fileMarks";
import { linesForMessage } from "./pickedLines";
import { savedOf, tabsOf, withFileTabs } from "./explorerSaved";
import type { ExplorerState } from "../server/explorerState";
import { FIRST_TEXT_KEY, firstTextFiles, type FirstTextMessage, firstTextMessage, firstTextValue } from "./firstText";
import FilesPane from "./FilesPane";
import FindFileDialog from "./FindFileDialog";
import FolderPicker from "./FolderPicker";
import GitPane from "./GitPane";
import type { GitAsk, GitStep } from "./gitView";
import { loadRecent, noteRecent, type RecentPlace, recentKey } from "./recent";
import SideView from "./SideView";
import { chatAddress, evalAddress, FIRST_SECTION, goTo, onSettingsMove, pageInAddress, sddInAddress, setAddressBook, type SettingsSection, settingsAddress, showsFeatures, specInAddress, type SpecInAddress, workspaceAddress, workspaceInAddress } from "./pageRoute";
import { CHAT_MAX, CHAT_MIN, DRAWER_MAX, DRAWER_MIN, type DrawerTab, editorFits, loadPanels, loadWidths, NAV_MAX, NAV_MIN, PAGE_MIN, PAGE_WIDTH, PANEL_ON_LOAD, pageWidth, type PanelState, pickDrawer, pickView, savePanels, saveWidths, type View, Widths } from "./sideState";
import { noticeText, pageTitle, showNotice } from "./notices";
import CopyStyleDialog from "./CopyStyleDialog";
import WriteStyleDialog from "./WriteStyleDialog";
import { StyleCheckCard, StyleLine, useStyleCheck } from "./StyleCheck";
import NewSpecDialog from "./NewSpecDialog";
import PageFooter, { type FooterSpec } from "./PageFooter";
import { askText, phaseLabel } from "./sideViewFacts";
import SpecsPane from "./SpecsPane";
import { readWatched, specOfFiles, type WatchedSpec, writeWatched } from "./widgets/watchedSpec";
import { readStyleChat, styleChanges, writeStyleChat } from "./widgets/styleChat";
import { lastSpecChat } from "./workspaceView";
import { type SpecAction, type SpecCommandAnswer, specCommand, specsNamed } from "../shared/specPaths";
import { specLine } from "./sddLine";
import SearchDialog from "./SearchDialog";
import SettingsPage from "./SettingsPage";
import StartPage, { type StartPickBody } from "./StartPage";
import WorkspacePage from "./WorkspacePage";
import WorkspacePicker, { useShownPlace } from "./WorkspacePicker";
import { exportName } from "./exportName";
import { isMac, modName, shortcutList, shortcutOf, typesText } from "./shortcuts";
import { applyFontSize, applyTheme } from "./theme";
import { applyWindows } from "./windowMode";
import UpdateDialog from "./UpdateDialog";
import WorkspaceDialog from "./WorkspaceDialog";
import { FinishWorkItem, WorktreeLine } from "./WorktreeLine";
import { type SddPlace, sddPlace } from "./workspacePick";

/*
 * The Eesha Code page. Top to
 * bottom: a header (the name, the workspace, Search, More), then the
 * page, then the footer (PageFooter.tsx).
 *
 * With a session open, left to right: the icon bar, the panel with the
 * one view it picked (Sessions, Specs, Files or Git - see sideState.ts),
 * then the agent pane: the chat and its tabs Changes, Plan and Session,
 * with the message box at the bottom on every tab. When a file, a diff
 * or a spec opens, the editor takes the middle and the agent pane moves
 * to the right at its own width. The drawer (jobs and logs) opens under
 * the editor, or under the agent pane when no editor shows.
 *
 * Nothing of this is kept across a reload: a reload shows the session's
 * chat full screen. Moving to another session, to the start page or to
 * Settings is a real page load.
 *
 * With no session in the address, the page is the start page.
 */

type Shown = { kind: "review"; files: ReviewFile[] };

/** Eesha Code's repository on GitHub, opened by the GitHub mark in the footer. */
const REPO_URL = "https://github.com/eeshaai/eesha-code";

/** The agent's files with no session: none. One list, so the views do not work them out again on each draw. */
const NO_AGENT_FILES: readonly AgentFile[] = [];

/** A git diff tab's hover text - what the two sides are, as the Git list says it. */
/** A workspace as the page shows it with the phase2 flag off: no worktree. The server keeps it. */
function withoutWorktree(workspace: Workspace): Workspace {

    const { worktree: _worktree, ...rest } = workspace;

    return rest;
}

function gitWhere(ask: GitDiffAsk): string {

    switch (ask.side) {

        case "staged": return "last commit and staged";
        case "conflict": return "last commit and now, with the conflict marks";
        case "commit": return `in ${ask.commit?.slice(0, 7) ?? "a commit"}`;
        default: return "staged and now";
    }
}

function fileName(file: string): string {

    return file.split(/[\\/]/).filter(Boolean).pop() ?? file;
}

/**
 * The Settings section the address names. The short address `/settings`
 * is swapped in place for the section's own one, so the address always
 * shows which section is open. `/settings/features` with no `?showFF`
 * opens General: Features is hidden without it.
 */
function readAddress(): SettingsSection | undefined {

    const named = pageInAddress();

    if (named === undefined)
        return undefined;

    const section = named === "features" && !showsFeatures(location.search) ? FIRST_SECTION : named;
    const address = settingsAddress(section);

    if (location.pathname !== address)
        history.replaceState(null, "", address);

    return section;
}

/** Why the folder list is up, and what a change does. */
function folderIntro(chat: ChatInfo, running: boolean): string {

    if (running)
        return "The agent is working - stop it first, then change the folders.";

    if (!chat.started)
        return "Pick the folders this session works in. The first one is where the agent starts; it may use the others too. With none, it works in its own scratch folder.";

    if (chat.scratch)
        return "This session works in its own scratch folder - its conversation started there, so it stays there. Folders added here are extra places the agent may use. After a change, the next message reopens the conversation with them.";

    return "The agent may use every folder here. The first one stays first: the conversation started there. After a change, the next message reopens the conversation with the new folders.";
}

/**
 * After an upgrade from the footer's version, says how it went - once per
 * upgrade in this browser tab, though every hello for a few minutes carries it.
 */
function showUpgraded(upgraded: UpgradedView, addToast: (text: string) => void): void {

    const key = `eesha.upgraded.${upgraded.at}`;

    try {

        if (sessionStorage.getItem(key))
            return;

        sessionStorage.setItem(key, "1");

    } catch {

        // No storage here: said on every hello for a few minutes instead.
    }

    addToast(upgraded.problem
        ? `The upgrade failed: ${upgraded.problem}`
        : upgraded.kind === "source" ? "Built from source and started again." : `Upgraded from ${upgraded.from} to ${upgraded.to ?? "the newest version"}.`);
}

/**
 * The phase chat a spec opens on: the chat of `pick` - one session of a
 * phase, or the newest of a phase - else the spec's newest phase chat.
 * Nothing: it has none yet, or the server could not say.
 */
async function phaseChatOf(workspace: string, spec: SpecInAddress, pick: { phase?: string; session?: { ownerId: string; iteration?: number } } = {}): Promise<string | undefined> {

    let sessions: SpecSessionView[];

    try {

        sessions = (await bridge.request<{ sessions?: SpecSessionView[] }>(API.sddSessions, { workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) })).sessions ?? [];

    } catch {

        return undefined;
    }

    const chats = sessions.filter(one => one.chatId !== undefined);
    const newest = (list: SpecSessionView[]) => list.reduce<SpecSessionView | undefined>((best, one) => !best || one.at >= best.at ? one : best, undefined)?.chatId;
    const session = pick.session;

    if (session) {

        const run = chats.find(one => one.ownerId === session.ownerId && (session.iteration === undefined ? one.current : one.iteration === session.iteration));

        if (run)
            return run.chatId;
    }

    const phase = session?.ownerId ?? pick.phase;

    return (phase ? newest(chats.filter(one => one.ownerId === phase)) : undefined) ?? newest(chats);
}

/** A spec tab's part of an address. Nothing for any other tab. */
function specTabOf(what: TabWhat | undefined): SpecInAddress | undefined {

    return what?.kind === "spec" ? { spec: what.spec, ...(what.folder ? { folder: what.folder } : {}) } : undefined;
}

/**
 * Whether this page load has told about the chats waiting for an answer
 * yet. Kept outside the page: a move with no page load draws the page
 * again, and must not tell again.
 */
let toldWaiting = false;

/**
 * The lists the page read last. After a move with no page load the new
 * page starts from them - the panel and the links are there at once -
 * and reads them again from the server as any page does.
 */
let lastLists: { chats: ChatRow[]; aliases: Aliases; workspaces: readonly Workspace[]; kiro: readonly KiroRow[] } | undefined;

export default function App() {

    /** The chat this page shows - the one the address names. None: the start page. */
    const [chatId, setChatId] = useState(bridge.chatId);

    const [chat, setChat] = useState<ChatInfo | undefined>();
    const [chats, setChats] = useState<ChatRow[]>(() => lastLists?.chats ?? []);

    /** The first chat list came from the server - on this page, or on the one before a move with no page load. */
    const [chatsLoaded, setChatsLoaded] = useState(lastLists !== undefined);

    /** The names given to folders that are no workspace - sent with the chat list. */
    const [folderAliases, setAliases] = useState<Aliases>(() => lastLists?.aliases ?? NO_ALIASES);

    /** The workspaces - sent with the chat list. */
    const [listedWorkspaces, setWorkspaces] = useState<readonly Workspace[]>(() => lastLists?.workspaces ?? []);

    /**
     * Phase 2 work is on (the `phase2` flag). Off, the page shows every
     * workspace as if it had no worktree, so no worktree part is drawn:
     * not the work item line, Finish, the header's branch, Own branch, or
     * the worktree parts of the workspace and schedule windows.
     */
    const [phase2, setPhase2] = useState(false);

    const workspaces = useMemo(
        () => phase2 ? listedWorkspaces : listedWorkspaces.map(one => one.worktree ? withoutWorktree(one) : one),
        [phase2, listedWorkspaces]);

    /** The names every list shows: each workspace's own name, and the aliases of other folders. */
    const aliases = useMemo(() => namesOf(folderAliases, workspaces), [folderAliases, workspaces]);

    // Before anything draws from the lists: the links made from them
    // carry the workspaces' and sessions' names (pageRoute.ts).
    useMemo(() => setAddressBook(chats, workspaces), [chats, workspaces]);

    /** Kiro's own sessions in the list's folders - sent with the chat list. */
    const [kiroRows, setKiroRows] = useState<readonly KiroRow[]>(() => lastLists?.kiro ?? []);

    /**
     * The workspace window: `{}` adds a workspace, `{ editing }` changes
     * one, `{ next }` adds one like `next` for the next work item.
     */
    const [folderWindow, setFolderWindow] = useState<{ editing?: Workspace; next?: Workspace } | undefined>();

    /** The workspace whose Finish window is open. `chatId`: for that session's own branch, not the work item. */
    const [finishing, setFinishing] = useState<Workspace | undefined>();
    const [finishingSession, setFinishingSession] = useState<string | undefined>();

    /** The module panel's width. Not kept: every page load starts at the narrowest. */
    const [navWidth, setNavWidth] = useState(NAV_MIN);

    /** The folder whose name is being asked for - with its workspace's key when it is one. */
    const [aliasFor, setAliasFor] = useState<{ folder: string; key?: string } | undefined>();
    const [unknown, setUnknown] = useState(false);
    const [moved, setMoved] = useState(false);
    const [toasts, setToasts] = useState<Toast[]>([]);
    const [prompts, setPrompts] = useState<{ id: number; prompt: PromptRequest }[]>([]);
    const [shown, setShown] = useState<Shown | undefined>();
    const [editing, setEditing] = useState(false);
    const [running, setRunning] = useState(false);

    /**
     * The Settings section on screen, from the address. A move to another
     * section changes only this: the rest of the page stays as it is.
     */
    const [page, setPage] = useState<SettingsSection | undefined>(readAddress);

    useEffect(() => onSettingsMove(() => setPage(readAddress())), []);

    /** Settings is open. */
    const settings = page !== undefined;

    /**
     * An older spec link - `/sdd?workspace=...&spec=...`. There is no spec
     * page any more: the page goes on at once, to the spec's newest phase
     * chat with the spec as a tab, or to its workspace page.
     */
    const [oldSpecLink] = useState(sddInAddress);

    /**
     * A workspace page's address: the workspace's key (empty when the
     * address names none). Nothing: not a workspace page. Moving to a
     * session or a spec from it is a real page load.
     */
    const [workspaceAt] = useState(workspaceInAddress);

    /** A workspace page is open. */
    const workspacePage = workspaceAt !== undefined && !oldSpecLink;

    /** The spec tab the address named when the page loaded. Opened once its workspace is known. */
    const [specAt] = useState(specInAddress);

    /** The address's spec tab was opened, or dropped. From then on the address follows the spec tabs. */
    const [specRestored, setSpecRestored] = useState(specAt === undefined);

    /**
     * The New spec window is open - for a spec in `folder`, or in the main
     * folder when it has none. `place`: the workspace picked in the
     * Sessions section; without one, the page's own.
     */
    const [newSpecIn, setNewSpecIn] = useState<{ folder?: string; text?: string; place?: SddPlace } | undefined>();
    const [copyStyleOpen, setCopyStyleOpen] = useState(false);
    const [writeStyleOpen, setWriteStyleOpen] = useState(false);

    /**
     * The panels this session had open before a reload of this browser
     * tab. Not on a workspace page or Settings: those
     * decide their own panels.
     */
    const [keptPanels] = useState(() => oldSpecLink || workspacePage || settings ? undefined : loadPanels(bridge.chatId));

    /**
     * The layout a session keeps: whether the panel on the left shows and
     * which view it shows, and the drawer's tab. A session's reload uses
     * what it kept; otherwise PANEL_ON_LOAD.
     */
    const [panelState, setPanelState] = useState<PanelState>(() => keptPanels ?? PANEL_ON_LOAD);

    /** The Evaluator is on (the `evals` flag): the More menu links to it. */
    const [evalsOn, setEvalsOn] = useState(false);

    // An older spec link goes on to where the spec is now - see
    // `oldSpecLink`. With no workspace in it, to the start page.
    useEffect(() => {

        if (!oldSpecLink)
            return;

        const { workspace, spec, folder } = oldSpecLink;

        if (!workspace)
            return goTo(chatAddress(undefined), true);

        if (!spec)
            return goTo(workspaceAddress(workspace), true);

        const tab: SpecInAddress = { spec, ...(folder ? { folder } : {}) };

        void phaseChatOf(workspace, tab, oldSpecLink).then(id => goTo(id ? chatAddress(id, tab) : workspaceAddress(workspace, tab), true));

    }, [oldSpecLink]);

    /** The panel on the left shows. */
    const listOpen = panelState.open;

    /** Shows or hides the panel on the left. */
    const setListOpen = useCallback((open: boolean | ((now: boolean) => boolean)) =>
        setPanelState(now => ({ ...now, open: typeof open === "function" ? open(now.open) : open })), []);

    // Keeps the session's panel for a reload of this browser tab.
    useEffect(() => {

        if (!oldSpecLink && !workspacePage && !settings)
            savePanels(chatId, panelState);

    }, [chatId, panelState, oldSpecLink, workspacePage, settings]);

    /** The views shown once: their panes stay drawn (hidden) while another view shows, so they keep their open folders. */
    const [visited, setVisited] = useState<ReadonlySet<View>>(() => new Set([panelState.view]));

    useEffect(() => {

        if (!visited.has(panelState.view))
            setVisited(current => new Set([...current, panelState.view]));

    }, [panelState.view, visited]);

    /** The footer's open popup, by key - one at a time on the whole footer. */
    const [footerPop, setFooterPop] = useState<string | undefined>();

    /** The jobs and wakeups, the running turn and the changed files, as the chat says them - for the head and the drawer's counts. */
    const [progress, setProgress] = useState<ChatProgress>({ background: 0 });

    /** The editor was hidden with Hide editor. Its tabs stay open. */
    const [editorHidden, setEditorHidden] = useState(false);

    /**
     * The editor is maximized: the chat (or the workspace page) and the
     * workspace panel are hidden, so the editor takes the row. Each panel keeps whether it was open, and
     * shows again as it was. Only while the editor shows; never kept for
     * a reload.
     */
    const [besideHidden, setBesideHidden] = useState(false);

    /** The width of the chat beside the editor - kept in this browser. */
    const [widths, setWidths] = useState<Widths>(loadWidths);

    useEffect(() => saveWidths(widths), [widths]);

    /** The menus: the session ⌄ menu in the header row, and More in the top header. */

    /** Eesha Code's version, shown in the footer. Sent with the server's hello. */
    const [version, setVersion] = useState("");

    /** The window the footer's version opens: check for a newer Eesha Code, and upgrade. */
    const [updateOpen, setUpdateOpen] = useState(false);

    /** An upgrade stopped the server: the next hello is the new server, and the page reloads to get its page code. */
    const reloadOnHello = useRef(false);

    /** How Eesha Code runs - from the hello. From source, a click on the version builds at once. */
    const [install, setInstall] = useState<"npm" | "source">("npm");

    /** `npm run build` runs, from a click on the version. */
    const [building, setBuilding] = useState(false);

    /** The word in front of the tab's title after a notice - "Done", "Question" - until the page is used again. */
    const [mark, setMark] = useState<string | undefined>();

    /** The Session details window, opened from the ⋯ menu at the top of the agent pane, and where the chat view draws into it. */
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [detailsBody, setDetailsBody] = useState<HTMLElement | null>(null);

    /** Where the chat view draws every turn's changes (the AI changes view), the drawer's tabs Jobs and Logs, and its own footer items. */
    const [changesBody, setChangesBody] = useState<HTMLElement | null>(null);
    const [jobsBody, setJobsBody] = useState<HTMLElement | null>(null);
    const [logsBody, setLogsBody] = useState<HTMLElement | null>(null);
    const [footerBody, setFooterBody] = useState<HTMLElement | null>(null);

    /** The drawer's Run tab: where the chat draws a command picked with Watch in drawer, and whether one is. */
    const [runBody, setRunBody] = useState<HTMLElement | null>(null);
    const [watching, setWatching] = useState(false);

    /** What the Session details show that the chat view does not know - read while the window is open. */
    const [sessionInfo, setSessionInfo] = useState<SessionInfo | undefined>();
    const [connectorCards, setConnectorCards] = useState<ConnectorCard[] | undefined>();
    const [toolsOff, setToolsOff] = useState<Record<string, string[]> | undefined>();

    /** The files this chat's turns changed, as full paths - the Files tree marks them. */
    const [agentFiles, setAgentFiles] = useState<AgentFile[]>([]);

    /** What was asked for each turn that changed files - over a turn's diff. */
    const [turnMessages, setTurnMessages] = useState<Record<string, string>>({});

    /** The repositories as the Files tree or the Git panel last read them - a file tab's git letter and changed lines. */
    const [repos, setRepos] = useState<GitStatus[]>([]);

    /** Diffs inline or side by side, for every diff tab. Not saved: a reload goes back to side by side. */
    const [diffLayout, setDiffLayout] = useState<DiffLayout>("split");

    /** Diffs hide lines that differ only in spaces, for every diff tab. Not saved, as the layout. */
    const [ignoreSpace, setIgnoreSpace] = useState(false);

    /** File tabs say who last changed the cursor line, for every file tab. Not saved, as the layout. */
    const [blame, setBlame] = useState(false);

    /** "AI changes" in a file tab: the diff the chat sent, by `pathKey` of the file - and which files asked for one. */
    const [agentDiffs, setAgentDiffs] = useState<Record<string, TurnDiff>>({});
    const askedAgentDiffs = useRef(new Set<string>());

    /** A turn's diff switched to the other comparison: the tab the answer takes the place of. */
    const replaceTurnTab = useRef<string | undefined>(undefined);

    /** The editor's tabs. Kept only in the page's memory: a reload starts with none, but the spec tab the address names. */
    const [tabs, setTabs] = useState<TabsState>(NO_TABS);

    /**
     * The phase each spec tab shows first, by tab id: the one picked in
     * a link or a menu. Without one, the phase of the chat beside it. A
     * spec tab is drawn again each time it comes to the front.
     */
    const [specPicks, setSpecPicks] = useState<Record<string, string>>({});

    /**
     * What `open` needs to know of the layout now, without being made again
     * on each change. `chatBeside`: a session's chat is on the right of the
     * editor; set once the page knows (below).
     */
    const layout = useRef({ listOpen, navWidth, widths, chatBeside: false, workspacePage: false });

    /**
     * Opens a file, a diff or a spec as a tab, and shows the editor. When
     * the editor would get less than its least room, the panel on the
     * left closes by itself.
     */
    const open = useCallback((what: TabWhat, title: string, tip: string, keep: boolean) => {

        setTabs(current => openTab(current, { title, tip, what }, keep));
        setEditorHidden(false);

        const now = layout.current;

        // Something on the right of the editor: a session's chat, or on a workspace page a spec's pane. Nothing on the start page.
        const right = now.chatBeside || (now.workspacePage && what.kind === "spec") ? now.widths.chat : 0;

        if (now.listOpen && !editorFits(pageWidth(window.innerWidth), now.navWidth, right))
            setListOpen(false);
    }, []);

    /** Opens a spec as a tab here, or shows it - at `phase` when one is given. */
    const openSpecTab = useCallback((workspace: string, spec: SpecInAddress, phase?: string) => {

        const what: TabWhat = { kind: "spec", workspace, spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) };

        if (phase) {

            setSpecPicks(current => ({ ...current, [tabId(what)]: phase }));

            // Drawn already: it moves now. Drawn later: it starts there.
            focusSdd(phase.includes("@") ? { ownerId: phase } : { phase });
        }

        open(what, spec.spec, `Spec ${spec.spec}${spec.folder ? ` in ${spec.folder}` : ""}`, true);

    }, [open]);

    /** The + on a file in the pane: the file goes in the compose box as a chip. */
    const attach = useCallback((entry: FileEntry) => {

        // A folder goes as its path - the name ends in "/" so its chip reads as a folder.
        const message: ToChatView = { type: "addFiles", files: [{ path: entry.relativePath, name: entry.isDirectory ? `${entry.name}/` : entry.name }] };

        bridge.toView(message);
    }, []);

    const addToast = useCallback((text: string, chatId?: string) => {

        setToasts(current => [...current.slice(-4), { id: Date.now() + Math.random(), text, ...(chatId ? { chatId } : {}) }]);
    }, []);

    const marks = useMemo(() => gitMarks(repos), [repos]);

    /** The chat's log in the drawer: it opens there, or the drawer closes when it already shows it. */
    const toggleLogs = useCallback(() => setPanelState(now => pickDrawer(now, "logs")), []);

    /** The drawer's Jobs tab: it opens, or the drawer closes when it already shows it. */
    const toggleJobs = useCallback(() => setPanelState(now => pickDrawer(now, "jobs")), []);

    // The chat on screen, read when a tool call's text is opened.
    const chatNow = useRef(chatId);
    chatNow.current = chatId;

    /** An opened tool call's Open full output, input or diff: that whole text as a tab. */
    const openToolText = useCallback((callId: string, ask: ToolTextAsk, subject: string) => {

        const id = chatNow.current;

        if (!id)
            return;

        open({ kind: "tool", chatId: id, callId, ask, subject }, toolTabTitle(ask, subject), toolTabTitle(ask, subject, true), false);
    }, [open]);

    /** Watch in drawer: the drawer opens on its Run tab. Nothing watched any more: the tab goes, and the drawer with it when it showed that tab. */
    const watchCommand = useCallback((on: boolean) => {

        setWatching(on);
        setPanelState(now => on
            ? { ...now, drawer: "run" }
            : now.drawer === "run"
                ? (({ drawer: _gone, ...rest }) => rest)(now)
                : now);
    }, []);

    /** "See all changes": the panel shows the AI changes view - every turn's changed files. Already there: it stays. */
    const showChanges = useCallback(() => {

        setBesideHidden(false);
        setPanelState(now => ({ ...now, open: true, view: "changes" }));
    }, []);

    /** The footer's Recent: the sessions and specs opened last in this browser (recent.ts). */
    const [recent, setRecent] = useState<RecentPlace[]>(loadRecent);

    /** A git step the footer's branch popup asked for: the Git view runs it (GitPane.tsx). */
    const [gitAsk, setGitAsk] = useState<GitAsk | undefined>();

    /** "Reveal in Files view" from the Git panel: the file the Files view shows. A new `at` asks again. */
    const [revealFile, setRevealFile] = useState<{ path: string; at: number } | undefined>();

    /**
     * The page's workspace, for SDD: a workspace page's own; on a
     * session, the workspace the session recorded. Nothing: a session in
     * no workspace - it has no specs, whatever its folders - or the start
     * page.
     */
    const sddWorkspace = workspacePage
        ? workspaces.find(one => workspaceKey(one) === workspaceAt)
        : chat?.workspace !== undefined
            ? workspaces.find(one => workspaceKey(one) === chat.workspace)
            : undefined;

    /** That workspace's key, name and main folder - for New spec and Copy a style. */
    const sddShown = sddWorkspace ? sddPlace(sddWorkspace) : undefined;

    /** What the tabs need from the page (EditorArea.tsx). */
    const editorHelp: EditorHelp = {
        folders: chat?.folders ?? sddWorkspace?.folders ?? [],
        marks,
        agentFiles,
        turnMessages,
        layout: diffLayout,
        onLayout: setDiffLayout,
        ignoreSpace,
        onIgnoreSpace: setIgnoreSpace,
        blame,
        onBlame: setBlame,
        repos,
        // A tab's git step: a failure in a toast, as the Git view shows it.
        // The repositories are read again either way, for the marks and lists.
        gitAction: async (root, action) => {
            const result = await runGitAction(root, action);
            if (!result.ok)
                addToast(result.problem);
            void bridge.request<{ repos?: GitStatus[] }>(API.gitStatus, bridge.viewBody())
                .then(answer => { if (answer.repos) setRepos(answer.repos); })
                .catch(() => undefined);
            return result.ok;
        },
        // The chat sends the file's AI diff again after it: marked as asked, so it lands in the tab.
        undoAgentPart: (file, picked, ignore, stamp) => {
            askedAgentDiffs.current.add(pathKey(file.path));
            bridge.toChat({ type: "undoPart", changed: { root: file.root, before: file.before, after: file.after }, path: file.file, picked, ...(ignore ? { ignoreSpace: true } : {}), stamp });
        },
        onOpen: (what, keep) => {
            if (what.kind === "git")
                open(what, fileName(what.ask.path), `${what.ask.path} - ${gitWhere(what.ask)}`, keep);
            else
                open(what, tabNames(what).title, tabNames(what).tip, keep);
        },
        agentDiffs,
        askAgentDiff: file => {
            askedAgentDiffs.current.add(pathKey(file.path));
            bridge.toChat({ type: "diffFile", changed: { root: file.root, before: file.before, after: file.after }, path: file.file });
        },
        onAddFile: file => attach({ name: fileName(file), relativePath: file, isDirectory: false }),
        onAddLines: (file, picked) => {
            const text = linesForMessage(pathParts(file, chat?.folders ?? []).join("/"), picked);
            bridge.toView({ type: "addText", text });
            addToast(picked.start === picked.end ? `Line ${picked.start} is in the message box.` : `Lines ${picked.start}–${picked.end} are in the message box.`);
        },
        onCompare: (tab, diff) => {
            if (!diff.from)
                return;
            replaceTurnTab.current = tab.id;
            bridge.toChat({ type: diff.turn ? "diffFile" : "diffTurn", changed: { root: diff.from.root, before: diff.from.before, after: diff.from.after }, path: diff.from.file });
        },
        // The chat is always beside the editor: this puts the cursor in its
        // message box - or, while a question waits, on the question card,
        // which takes the message box's place.
        onGoToSession: () => {
            const ask = document.querySelector<HTMLElement>(".eesha-main .chat-view__ask");
            const target = ask?.querySelector<HTMLElement>("input, textarea, button") ?? document.querySelector<HTMLTextAreaElement>(".eesha-main .ee-prompt-input__textarea");
            ask?.scrollIntoView({ block: "nearest" });
            target?.focus();
        },
        // A question waits in the chat beside the spec, and that chat is
        // the spec's: its phase chat, or a chat tied to it.
        chatWaits: what => {
            const mine = (one?: { spec: string; folder?: string }) => one !== undefined && one.spec === what.spec && (one.folder ?? "") === (what.folder ?? "");
            return chatOn && (prompts.length > 0 || chats.find(row => row.chatId === chatId)?.waiting !== undefined)
                && (mine(chat?.spec ? { spec: chat.spec.spec, folder: chat.spec.folder } : undefined) || (watched !== undefined && mine(watched)));
        },
        specPhase: what => specPicks[tabId(what)]
            ?? (chat?.spec && chat.spec.spec === what.spec && (chat.spec.folder ?? "") === (what.folder ?? "") ? chat.spec.phase : undefined)
    };

    const closeToast = useCallback((id: number) => setToasts(current => current.filter(toast => toast.id !== id)), []);

    /** Run from source: a click on the version runs npm run build, and the server restarts itself. The page reloads when it is back. */
    const buildAndRestart = useCallback(async () => {

        setBuilding(true);

        const answer = await bridge.request(API.updateStart, {}).catch((error: Error) => ({ problem: error.message }));

        if (answer.problem) {

            setBuilding(false);

            return addToast(answer.problem);
        }

        reloadOnHello.current = true;
    }, [addToast]);


    const loadChats = useCallback(async () => {

        try {

            const answer = await bridge.request<{ chats?: ChatRow[]; aliases?: Record<string, string>; workspaces?: Workspace[]; kiro?: KiroRow[] }>(API.chats, {});

            if (!answer.chats)
                return;

            lastLists = {
                chats: answer.chats,
                aliases: new Map(Object.entries(answer.aliases ?? {})),
                workspaces: answer.workspaces ?? [],
                kiro: answer.kiro ?? []
            };

            setChats(lastLists.chats);
            setAliases(lastLists.aliases);
            setWorkspaces(lastLists.workspaces);
            setKiroRows(lastLists.kiro);
            setChatsLoaded(true);

            // Once per page load: a chat stopped on a question while no
            // tab was open gets a notice with Open. Its question was told
            // to nobody, or to a tab that is gone. The start page lists
            // them itself.
            if (!toldWaiting) {

                toldWaiting = true;

                if (bridge.chatId)
                    for (const row of answer.chats)
                        if (row.waiting !== undefined && row.chatId !== bridge.chatId)
                            addToast(`The agent in session '${row.title}' is waiting for an answer.`, row.chatId);
            }

        } catch {

            // The stream says when the server is gone.
        }
    }, [addToast]);

    /**
     * Makes a session - with no folder, or in `folder` with its saved
     * defaults - and goes to it: a real page load. `text` waits for it in
     * this tab's storage. `send`: true sends it once the session's page is
     * drawn (the Send button of the start page and a workspace page);
     * false only puts it in the message box. `pick`: the start box's
     * runtime, model and level, when changed there.
     */
    /**
     * `style`: Write a style with AI's chat - `files` go in its box as
     * file chips before the text, and the chat is kept as the one that
     * writes that style.
     */
    const newChat = useCallback(async (folder?: string, text = "", pick?: StartPickBody, workspace?: string, send = false, style?: { files: readonly string[]; style: StyleChat }) => {

        let answer: { chatId?: string; problem?: string };

        try {

            answer = await bridge.request<{ chatId?: string }>(API.newSession, { ...(folder ? { folder, ...(workspace ? { workspace } : {}) } : { folders: [] }), ...pick });

        } catch (error) {

            answer = { problem: `Could not reach the server: ${(error as Error).message}` };
        }

        if (!answer.chatId) {

            addToast(answer.problem ?? "The server did not make a new session.");

            return;
        }

        if (text.trim())
            try {

                sessionStorage.setItem(FIRST_TEXT_KEY, firstTextValue(answer.chatId, text, send, style?.files));

            } catch {

                // A browser that keeps nothing: the text is lost, the session still opens.
            }

        if (style)
            writeStyleChat(answer.chatId, style.style);

        goTo(chatAddress(answer.chatId));

    }, [addToast]);

    /** The session's workspace, for the header row: its name, "No workspace", or its first folder and how many more. */
    const chatPlace = chat?.workspace;

    /** The session's workspace when it has an open worktree: the work item line shows above the message box. */
    const chatWorktree = chatPlace ? workspaces.find(one => workspaceKey(one) === chatPlace && worktreeOpen(one.worktree)) : undefined;

    const folderLabel = chat
        ? chat.folders.length ? `${(chatPlace ? aliases.get(chatPlace) : undefined) ?? folderName(chat.folders[0], aliases)}${chat.folders.length > 1 ? ` +${chat.folders.length - 1}` : ""}` : "No workspace"
        : "";


    /**
     * The workspaces whose specs this tab shows: those of its spec tabs,
     * and the page's own while the Sessions or Specs view lists its specs. A spec's notice
     * (`eesha.sddNote`) is shown only here. Kept in a ref so the page's
     * message handler, set up once, reads the current one.
     */
    const sddShowing = useRef<(string | undefined)[]>([]);

    sddShowing.current = [listOpen && (panelState.view === "sessions" || panelState.view === "specs") ? sddShown?.key : undefined, ...tabs.tabs.flatMap(tab => tab.what.kind === "spec" ? [tab.what.workspace] : [])];

    useEffect(() => {

        const offPage = bridge.onPage(message => {

            switch (message.type) {

                case "eesha.hello":

                    if (reloadOnHello.current)
                        return location.reload();

                    if (message.upgraded)
                        showUpgraded(message.upgraded, addToast);

                    applyTheme(message.theme);
                    applyFontSize(message.fontSize);
                    setEvalsOn(message.evals === true);
                    setPhase2(message.phase2 === true);
                    setVersion(message.version);
                    setInstall(message.install);

                    if (message.chat)
                        setChat(message.chat);

                    return;

                // Changed on the settings page, in this tab or another.
                case "eesha.theme":
                    return applyTheme(message.theme);

                case "eesha.fontSize":
                    return applyFontSize(message.fontSize);

                case "eesha.windows":
                    return applyWindows(message.windows);

                case "eesha.phase2":
                    return setPhase2(message.on);

                case "eesha.chat":
                    return setChat(message.chat);

                case "eesha.unknownChat":
                    return setUnknown(true);

                case "eesha.moved":
                    return setMoved(true);

                // The chat on screen was deleted: its workspace's page takes
                // its place - in the Back list too, so Back skips the gone chat.
                case "eesha.workspacePage":
                    return goTo(workspaceAddress(message.workspace), true);

                case "eesha.listChanged":
                    return void loadChats();

                case "eesha.note":
                    return addToast(message.text);

                // A spec's notice: only where its workspace's specs are shown.
                case "eesha.sddNote":
                    return void (sddShowing.current.includes(message.workspace) && addToast(message.text));

                case "eesha.attention":
                    return addToast(message.text, message.chatId);

                // A turn ended or the agent asked something - this tab's
                // chat, or one with no tab. A click on the notice goes to
                // that chat.
                case "eesha.notify":

                    showNotice(message, () => {

                        if (message.chatId !== bridge.chatId)
                            bridge.switchTo(message.chatId);
                    });

                    if (message.chatId === bridge.chatId)
                        setMark(noticeText(message).mark);

                    return;

                case "eesha.prompt":
                    return setPrompts(current => [...current, { id: message.id, prompt: message.prompt }]);

                // A changed file clicked in the thread or the AI changes
                // list: its diff as a tab.
                case "eesha.diff": {

                    const { type: _type, ...diff } = message;

                    // Asked by a file tab's "AI changes": shown in that tab, no tab of its own.
                    const asked = diff.from && !diff.turn ? pathKey(`${diff.from.root}/${diff.from.file}`) : undefined;

                    if (asked && askedAgentDiffs.current.delete(asked))
                        return setAgentDiffs(current => ({ ...current, [asked]: diff }));

                    open({ kind: "turn", diff }, fileName(diff.path), `${diff.path} - ${diff.turn ? "before and after the turn" : "before the turn and now"}`, false);

                    // The other comparison of a turn's diff takes the old tab's place.
                    const replaced = replaceTurnTab.current;
                    replaceTurnTab.current = undefined;

                    if (replaced && replaced !== tabId({ kind: "turn", diff }))
                        setTabs(current => closeTab(current, replaced));

                    return;
                }

                case "eesha.review":
                    return setShown({ kind: "review", files: message.files });

                // A file link in the thread: the file as a tab.
                case "eesha.file":

                    if (message.problem !== undefined || message.text === undefined)
                        return addToast(message.problem ?? `Could not read ${message.path}.`);

                    return open({ kind: "file", path: message.path }, fileName(message.path), message.path, false);
            }
        });

        // The chat on screen was deleted and another took its place: the
        // chat view has redrawn itself, and the list is read again.
        const offChat = bridge.onChat(next => {

            setChatId(next);
            void loadChats();
        });

        // "busy": a turn is running, so the folders cannot change until it
        // ends. "history": sent after a rename or a delete, so the list is
        // read again.
        const onView = (event: MessageEvent) => {

            const data = event.data as { type?: unknown; running?: unknown } | undefined;

            if (data?.type === "busy")
                setRunning(data.running === true);
            else if (data?.type === "history")
                void loadChats();
        };

        window.addEventListener("message", onView);

        void loadChats();

        // The start page and Settings have no chat, but the stream still
        // brings the theme, the text size and the notices.
        bridge.connect();

        return () => {

            offPage();
            offChat();
            window.removeEventListener("message", onView);
        };
    }, [addToast, loadChats, open]);

    // A phase of the spec in front started in a chat: the page goes to
    // that chat, with the spec as a tab beside it. Already there: it stays.
    // With text - the Doc tab's notes - the text goes in that chat's
    // message box: now when it is on screen, else once the page for it
    // has loaded (see the first-text effect below).
    useEffect(() => specLine.onPhaseChat((id, spec, text) => {

        if (id === chatId) {

            if (text)
                bridge.toView({ type: "addText", text });

            return;
        }

        if (text) {

            try {

                sessionStorage.setItem(FIRST_TEXT_KEY, firstTextValue(id, text, false));

            } catch {

                // No storage: the page still goes to the chat.
            }
        }

        goTo(chatAddress(id, { spec: spec.spec, ...(spec.folder ? { folder: spec.folder } : {}) }));

    }), [chatId]);

    /** The session the file tabs belong to, once its kept tabs are back. Until then nothing is kept. */
    const [tabsFor, setTabsFor] = useState<string | undefined>();

    // A session's file tabs come back when it is shown: on opening, and on
    // moving to it from another session, whose file tabs go (explorerSaved.ts).
    const sessionShown = !!chat && chat.chatId === chatId;

    useEffect(() => {

        if (!sessionShown || !chatId || tabsFor === chatId)
            return;

        let moved = false;

        bridge.request<{ state?: ExplorerState; gone?: number }>(API.sessionTabs, { chatId })
            .catch(() => ({ state: undefined, gone: 0 }))
            .then(kept => {

                if (moved)
                    return;

                setTabs(current => withFileTabs(current, kept.state ? tabsOf(kept.state) : NO_TABS));
                setTabsFor(chatId);

                if (kept.gone)
                    addToast(kept.gone === 1 ? "1 file open last time in this session is not there any more." : `${kept.gone} files open last time in this session are not there any more.`, chatId);
            });

        return () => { moved = true; };

    }, [sessionShown, chatId, tabsFor, addToast]);

    // Each change to a session's file tabs is kept for next time, a moment after the last one.
    useEffect(() => {

        if (!chatId || tabsFor !== chatId)
            return;

        const later = setTimeout(() => void bridge.request(API.saveSessionTabs, { chatId, state: savedOf(tabs, {}) }).catch(() => undefined), 400);

        return () => clearTimeout(later);

    }, [tabs, tabsFor, chatId]);

    /** Sessions whose first message the server was asked for - asked once each. */
    const askedFirst = useRef(new Set<string>());

    // A first message kept for this session (see firstText.ts): sent, or
    // put in the message box, once the chat is drawn. Taken out of storage
    // so a reload does not do it again.
    useEffect(() => {

        if (!chat || chat.chatId !== chatId)
            return;

        let message: FirstTextMessage | undefined;
        let files: string[] = [];

        try {

            const stored = sessionStorage.getItem(FIRST_TEXT_KEY);

            message = firstTextMessage(stored, chatId);
            files = firstTextFiles(stored, chatId);

            if (message)
                sessionStorage.removeItem(FIRST_TEXT_KEY);

        } catch {

            return;
        }

        // The files first, so the chips are in the box before the text is sent or read.
        const tell = (told: FirstTextMessage, chips: readonly string[]) => setTimeout(() => {

            if (chips.length)
                bridge.toView({ type: "addFiles", files: chips.map(path => ({ path, name: fileName(path) })) });

            bridge.toView(told);
        }, 0);

        if (message) {

            tell(message, files);

            return;
        }

        // A window of its own (File explorer's Chat about this) cannot read
        // the storage of the window that started the session: the server
        // keeps that first message instead, and gives it once.
        if (askedFirst.current.has(chatId))
            return;

        askedFirst.current.add(chatId);

        bridge.request<{ first?: { text: string; files: string[] } }>(API.firstText, { chatId })
            .then(answer => answer.first && tell({ type: "sendText", text: answer.first.text }, answer.first.files))
            .catch(() => undefined);

    }, [chat, chatId]);

    useEffect(() => {

        // A session shows its workspace's name after its own. A workspace
        // page already shows the workspace's name as the title.
        document.title = pageTitle(
            chat?.title ?? (workspacePage ? sddWorkspace?.name ?? "Workspace" : undefined),
            mark,
            chat ? sddWorkspace?.name : undefined);

    }, [chat, mark, workspacePage, sddWorkspace?.name]);

    // The title's mark goes once the person is at the page again: the
    // tab comes to the front, the window gets the focus, or they click
    // or type in it - the notice can come while they are looking.
    useEffect(() => {

        if (!mark)
            return;

        const seen = () => setMark(undefined);
        const shown = () => { if (document.visibilityState === "visible") seen(); };

        window.addEventListener("focus", seen);
        window.addEventListener("pointerdown", seen, true);
        window.addEventListener("keydown", seen, true);
        document.addEventListener("visibilitychange", shown);

        return () => {

            window.removeEventListener("focus", seen);
            window.removeEventListener("pointerdown", seen, true);
            window.removeEventListener("keydown", seen, true);
            document.removeEventListener("visibilitychange", shown);
        };
    }, [mark]);

    const answer = (id: number, value: string | undefined): void => {

        setPrompts(current => current.filter(one => one.id !== id));

        void bridge.request(API.reply, { view: bridge.view, id, ...(value !== undefined ? { value } : {}) });
    };

    const saveFolders = async (folders: string[]): Promise<string | undefined> => {

        const result = await bridge.request(API.setWorkspace, { view: bridge.view, folders });

        if (result.problem)
            return result.problem;

        setEditing(false);

        return undefined;
    };

    const [shortcuts, setShortcuts] = useState(false);

    /** The search window is open. */
    const [searching, setSearching] = useState(false);

    /** The find-a-file window is open. */
    const [findingFile, setFindingFile] = useState(false);

    /** Export: the browser saves this chat as `<chat name>.md`. */
    const exportChat = async (): Promise<void> => {

        const answer = await bridge.request<{ title?: string; text?: string }>(API.exportChat, { view: bridge.view });

        if (answer.problem || answer.text === undefined)
            return addToast(answer.problem ?? "The server did not send the session.");

        const url = URL.createObjectURL(new Blob([answer.text], { type: "text/markdown;charset=utf-8" }));
        const link = document.createElement("a");

        link.href = url;
        link.download = exportName(answer.title ?? "");

        document.body.appendChild(link);
        link.click();
        link.remove();

        // The download has its own copy by then.
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    };

    /** The chats whose messages hold this text. Nothing when the server cannot say. */
    const searchText = useCallback(async (query: string): Promise<readonly SearchHit[]> => {

        const answer = await bridge.request<{ hits?: SearchHit[] }>(API.searchChats, { query });

        return answer.hits ?? [];

    }, []);

    /** Pins or archives a chat. The list is read again when the server says it changed. */
    const markChat = async (id: string, mark: ChatMark | null): Promise<void> => {

        const result = await bridge.request(API.markChat, { chatId: id, mark });

        if (result.problem)
            addToast(result.problem);
    };

    /** The alias dialog's answer. `undefined`: backed out. Empty: the folder's own name again. */
    const saveAlias = async (folder: string, key: string | undefined, alias: string | undefined): Promise<void> => {

        setAliasFor(undefined);

        if (alias === undefined)
            return;

        const result = await bridge.request(API.workspaceName, { folder, ...(key ? { key } : {}), name: alias });

        if (result.problem)
            addToast(result.problem);
    };

    /** Takes a workspace off the list, by its key. Its sessions stay. */
    const removeFolder = async (key: string): Promise<void> => {

        const result = await bridge.request(API.removeWorkspace, { key });

        if (result.problem)
            addToast(result.problem);
    };

    /** Archives a workspace, or brings it back, by its key. */
    const archiveWorkspace = async (key: string, archived: boolean): Promise<void> => {

        const result = await bridge.request(API.archiveWorkspace, { key, archived });

        if (result.problem)
            addToast(result.problem);
    };

    /** A folder's Delete all sessions. The server asks first, in this tab. */
    const deleteMany = async (chatIds: string[], where: string): Promise<void> => {

        const result = await bridge.request(API.deleteChats, { view: bridge.view, chatIds, where });

        if (result.problem)
            addToast(result.problem);
    };

    /**
     * A row's own Delete. Through the server, not the chat, so the
     * question can offer to keep a folder the delete leaves empty.
     */
    const deleteRow = async (id: string): Promise<void> => {

        const result = await bridge.request(API.deleteChats, { view: bridge.view, chatIds: [id], row: true });

        if (result.problem)
            addToast(result.problem);
    };

    /** Makes a Kiro session from the list an Eesha Code one, and goes to it. */
    const openKiro = async (row: KiroRow): Promise<void> => {

        const result = await bridge.request<{ chatId?: string }>(API.openKiro, { sessionId: row.sessionId });

        if (result.problem || !result.chatId)
            return addToast(result.problem ?? "Could not open the Kiro session.");

        openChat(result.chatId);
    };

    /** Rename or Delete on a Kiro row's menu. The server asks in this tab, then changes it in Kiro; the session is not opened. */
    const changeKiro = async (route: string, row: KiroRow): Promise<void> => {

        const result = await bridge.request(route, { view: bridge.view, sessionId: row.sessionId });

        if (result.problem)
            addToast(result.problem);
    };

    /** Goes to a chat at its address - with no page load (pageRoute.ts `goTo`). */
    const openChat = (next: string): void => {

        if (next !== chatId || settings || unknown || moved)
            bridge.switchTo(next);
    };

    const listed = chat ? chats.some(row => row.chatId === chat.chatId) : true;

    /** There is a chat the panels and tabs can show things of. */
    const chatOn = chat !== undefined && !unknown && !moved && !settings;

    layout.current = { listOpen, navWidth, widths, chatBeside: chatOn, workspacePage };

    /** The session has a folder: AI changes needs one. */
    const hasFolder = (chat?.folders.length ?? 0) > 0;

    /** The page's workspace, for the header and the Sessions section: the session's workspace, else "" for No workspace - whatever its folders - else a workspace page's. */
    const herePlace = chat ? chatPlace ?? "" : workspacePage ? workspaceAt : undefined;

    /** The workspace the header shows: the start page's box starts a session there. */
    const headerPlace = useShownPlace(chats, workspaces, herePlace);

    /** The start page is shown: no session, no workspace page, not Settings. */
    const startPage = !settings && !workspacePage && !oldSpecLink && !chatId;

    /**
     * With no session: the workspace the page shows - a workspace page's
     * own, or on the start page the one its header shows. Nothing: "No
     * workspace", or an archived one.
     */
    const pageWorkspace = chatOn ? undefined : workspacePage ? sddWorkspace : startPage ? headerPlace.shown.workspace : undefined;
    const pageWorkspaceOn = pageWorkspace && !pageWorkspace.archived ? pageWorkspace : undefined;
    const pageWorkspaceKey = pageWorkspaceOn ? workspaceKey(pageWorkspaceOn) : undefined;

    // The Git and Files views' requests name it (bridge.ts `viewBody`). Set while drawing, so the views' first reads
    // after this draw already carry it.
    bridge.pageWorkspace = pageWorkspaceKey;

    /** That workspace's folders, its open worktree in place of its main folder - as the server works them out. */
    const pageFolders = pageWorkspaceOn ? [mainFolderOf(pageWorkspaceOn), ...pageWorkspaceOn.folders.slice(1)] : [];

    /**
     * Where the Git and Files views work: the session's folders; with no
     * session, the folders of the workspace the page shows. Nothing:
     * neither - the views say so. `key` changes when the place does, so
     * the views read it again.
     */
    const viewPlace = chatOn
        ? { key: [chat!.chatId, chat!.scratch, ...chat!.folders].join("|"), folders: chat!.folders }
        : pageWorkspaceKey
            ? { key: `workspace|${pageWorkspaceKey}|${pageFolders.join("|")}`, folders: pageFolders }
            : undefined;

    /** With no session: a session of the page's workspace is working, so the git buttons that change a repository wait. */
    const workspaceWorking = pageWorkspaceKey !== undefined && chats.some(row => row.workspace === pageWorkspaceKey && row.working);

    /** The editor shows: a tab is open and it was not hidden. */
    const editorShown = chatOn && tabs.tabs.length > 0 && !editorHidden;

    /** On a workspace page: a spec tab, or a file the spec opened, shows beside the page. */
    const workspaceEditorShown = workspacePage && tabs.tabs.length > 0 && !editorHidden;

    /** On the start page: a file or a diff that the Git or Files view opened shows beside the page. */
    const startEditorShown = startPage && tabs.tabs.length > 0 && !editorHidden;

    // The editor hidden or its last tab closed: a maximize is over, so the
    // chat (or the page) is back, and the next tab opens beside it.
    const editorBeside = editorShown || workspaceEditorShown || startEditorShown;

    useEffect(() => {

        if (!editorBeside)
            setBesideHidden(false);

    }, [editorBeside]);

    /** The editor takes the whole row now. */
    const maximized = besideHidden && editorBeside;

    /**
     * The views the icon bar offers now: Specs on a page with a workspace,
     * Files and Git on every page (they say when there is nothing to show),
     * AI changes with a session that has a folder - it needs git, which
     * records each turn.
     */
    const views: View[] = [
        "sessions",
        ...(!settings && sddShown ? ["specs" as const] : []),
        ...(!settings ? ["files" as const, "git" as const] : []),
        ...(chatOn && hasFolder ? ["changes" as const] : [])
    ];

    /** The view the panel shows: the one picked, or Sessions while the picked one is not offered here. */
    const view: View = views.includes(panelState.view) ? panelState.view : "sessions";

    /** A view is on screen: the panel shows it, and nothing is maximized. */
    const viewShown = (one: View): boolean => listOpen && !maximized && view === one;

    /** The agent pane shows: a session, not hidden behind a maximized editor. */
    const agentShown = chatOn && !(editorShown && besideHidden);

    // The address's spec tab opens once the page knows its workspace - the
    // session's, or the workspace page's - at the phase of the chat beside
    // it. With no workspace to open it in, it is dropped.
    useEffect(() => {

        if (specRestored || !specAt)
            return;

        if (settings || unknown)
            return setSpecRestored(true);

        if (!chatsLoaded || (!workspacePage && !chat))
            return;

        if (sddShown)
            openSpecTab(sddShown.key, specAt);

        setSpecRestored(true);

    }, [specRestored, specAt, settings, unknown, chatsLoaded, workspacePage, chat, sddShown, openSpecTab]);

    /** The spec tab the address keeps, by tab id - see the effect below. */
    const addressSpec = useRef<string | undefined>(undefined);

    // The address keeps one spec tab, so it comes back after a reload: the
    // one in front, else the one it kept while that is still open, else
    // any open one. Nothing else of the tabs is kept. Not before the
    // lists came: the address is made from their names - and made again
    // when they change (a new session listed, a rename).
    useEffect(() => {

        // A session or workspace that is not there keeps the address it came on.
        if (!specRestored || !chatsLoaded || settings || oldSpecLink || unknown || (!chatId && !workspacePage) || (workspacePage && !sddWorkspace))
            return;

        const specTabs = tabs.tabs.filter(tab => tab.what.kind === "spec");
        const kept = specTabs.find(tab => tab.id === tabs.active) ?? specTabs.find(tab => tab.id === addressSpec.current) ?? specTabs[0];

        addressSpec.current = kept?.id;

        const spec = specTabOf(kept?.what);
        const address = workspacePage ? workspaceAddress(workspaceAt ?? "", spec) : chatAddress(chatId, spec);

        if (`${location.pathname}${location.search}` !== address)
            history.replaceState(history.state, "", address);

    }, [tabs, specRestored, chatsLoaded, chats, settings, oldSpecLink, unknown, chatId, workspacePage, workspaceAt, sddWorkspace]);

    // The server watches the chat's repositories while the Git view, the
    // Files view (its git colors), a git diff tab, an All changes tab or a merge tab is open, and says when one
    // changed. Turned on again when the stream comes back: the server
    // may have restarted.
    const watchGit = viewPlace !== undefined && (viewShown("git") || viewShown("files") || tabs.tabs.some(tab => tab.what.kind === "git" || tab.what.kind === "changes" || tab.what.kind === "merge"));
    const watchKey = viewPlace?.key ?? "";

    useEffect(() => {

        if (!watchGit)
            return;

        const on = () => void bridge.request(API.gitWatch, bridge.viewBody({ on: true }));

        on();

        const offPage = bridge.onPage(message => { if (message.type === "eesha.hello") on(); });

        return () => {

            offPage();
            void bridge.request(API.gitWatch, bridge.viewBody({ on: false }));
        };
    }, [watchGit, watchKey]);

    // The footer's branch: the page reads the repositories itself, so the
    // branch shows without the Git or Files view ever opened.
    // Read again when the session or its folders change, when a turn ends
    // (the agent may have switched branch) and when the stream comes back.
    // The panels' own reads update it too.
    const hasFolderNow = chatOn && hasFolder;

    useEffect(() => {

        setRepos([]);

        if (!hasFolderNow)
            return;

        let gone = false;

        const read = () => void bridge.request<{ repos?: GitStatus[] }>(API.gitStatus, { view: bridge.view })
            .then(answer => { if (!gone && answer.repos) setRepos(answer.repos); })
            .catch(() => undefined);

        read();

        const offPage = bridge.onPage(message => { if (message.type === "eesha.hello") read(); });

        return () => { gone = true; offPage(); };
    }, [hasFolderNow, watchKey]);

    const wasRunning = useRef(running);

    useEffect(() => {

        if (wasRunning.current && !running && hasFolderNow)
            void bridge.request<{ repos?: GitStatus[] }>(API.gitStatus, { view: bridge.view })
                .then(answer => { if (answer.repos) setRepos(answer.repos); })
                .catch(() => undefined);

        wasRunning.current = running;
    }, [running, hasFolderNow]);

    /** How many other sessions wait for an answer - the Sessions icon's count - and whether one works - its dot. */
    const othersWaiting = chats.filter(row => row.chatId !== chatId && row.waiting !== undefined).length;
    const othersWorking = chats.some(row => row.chatId !== chatId && row.working);

    /** The file the open tab shows - its row is marked in Files. */
    const activeTab: EditorTab | undefined = tabs.tabs.find(tab => tab.id === tabs.active);

    /** A spec tab in front on a workspace page: the page beside it is that spec's pane (WorkspacePage.tsx). */
    const specBesidePage = workspaceEditorShown ? specTabOf(activeTab?.what) : undefined;

    // A spec in front on a workspace page that a session has worked on:
    // the page goes to that session, with the spec beside it, so the
    // spec's chat goes on in the right-hand pane.
    const specPaneChat = workspacePage && workspaceAt && specBesidePage && chatsLoaded
        ? lastSpecChat(chats, workspaceAt, specBesidePage, id => readWatched(id))?.chatId
        : undefined;

    useEffect(() => {

        if (specPaneChat && specBesidePage)
            goTo(chatAddress(specPaneChat, specBesidePage), true);

    }, [specPaneChat, specBesidePage]);
    const currentFile = activeTab?.what.kind === "file" ? activeTab.what.path : undefined;

    // Recent: the session on screen, and a spec tab brought to the front.
    useEffect(() => {

        if (chatOn && chatId)
            setRecent(noteRecent({ kind: "session", chatId }));

    }, [chatOn, chatId]);

    const frontSpec = activeTab?.what.kind === "spec" ? activeTab.what : undefined;
    const frontSpecKey = frontSpec ? recentKey({ kind: "spec", workspace: frontSpec.workspace, spec: frontSpec.spec, ...(frontSpec.folder ? { folder: frontSpec.folder } : {}) }) : undefined;

    useEffect(() => {

        if (frontSpec)
            setRecent(noteRecent({ kind: "spec", workspace: frontSpec.workspace, spec: frontSpec.spec, ...(frontSpec.folder ? { folder: frontSpec.folder } : {}) }));

    }, [frontSpecKey]);

    // Recent opens: read again, since another tab may have opened places since.
    useEffect(() => {

        if (footerPop === "recent")
            setRecent(loadRecent());

    }, [footerPop]);

    /** The page on screen, not listed under Recent. */
    const hereKeys = [...(chatOn && chatId ? [recentKey({ kind: "session", chatId })] : []), ...(frontSpecKey ? [frontSpecKey] : [])];

    /** The drawer is open on Logs. */
    const logsShown = chatOn && panelState.drawer === "logs";

    // The Session details' own reads: the steering files and the MCP
    // servers Eesha Code sends, the connectors, and the tools the settings
    // turn off. Read when the window opens, when the session or its
    // folders change, and when a turn ends.
    const sessionOpen = chatOn && detailsOpen;

    useEffect(() => {

        if (!sessionOpen)
            return;

        let gone = false;

        void bridge.request<SessionInfo & { problem?: string }>(API.sessionInfo, { view: bridge.view })
            .then(answer => { if (!gone && !answer.problem) setSessionInfo(answer); })
            .catch(() => undefined);

        void bridge.request<{ cards?: ConnectorCard[] }>(API.connectors, {})
            .then(answer => { if (!gone && answer.cards) setConnectorCards(answer.cards); })
            .catch(() => undefined);

        void bridge.request<Partial<SettingsView>>(API.settings, {})
            .then(answer => {
                if (!gone && answer.runtimeTools)
                    setToolsOff(Object.fromEntries(Object.entries(answer.runtimeTools).map(([id, tools]) => [id, tools.toolsOff])));
            })
            .catch(() => undefined);

        return () => { gone = true; };
    }, [sessionOpen, watchKey, running]);

    const sessionExtras = useMemo((): SessionExtras => ({
        ...(toolsOff ? { toolsOff } : {}),
        ...(sessionInfo ? { sentServers: sessionInfo.sentServers, instructionFiles: sessionInfo.instructionFiles } : {}),
        ...(connectorCards ? { connectors: connectorCards.map(sessionConnector) } : {}),
        connectorsHref: settingsAddress("connectors"),
        runtimesHref: settingsAddress("runtimes")
    }), [toolsOff, sessionInfo, connectorCards]);

    /**
     * A view's icon or key: the panel shows that view, or hides when it
     * shows it already. Maximized, the panel is hidden: the maximize ends
     * and the view shows, rather than hiding one you cannot see.
     */
    const pickPanelView = useCallback((one: View) => {

        if (maximized) {

            setBesideHidden(false);
            setPanelState(now => ({ ...now, open: true, view: one }));

            return;
        }

        // The view on screen is `view`, which may stand in for one not offered here.
        setPanelState(now => pickView({ ...now, view }, one));

    }, [maximized, view]);

    /** The next other session that waits for an answer, after this one in the list's order. */
    const nextWaiting = (): ChatRow | undefined => {

        const order = listOrder(chats, workspaces);
        const at = order.findIndex(row => row.chatId === chatId);

        return [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find(row => row.chatId !== chatId && row.waiting !== undefined);
    };

    const mod = modName(isMac());

    // The keys, read in the capture phase so a control with the focus
    // cannot swallow them first. They act on what is on screen now - the
    // ref holds this draw's values for the one listener.
    const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);

    keys.current = (event: KeyboardEvent): void => {

        const mac = isMac();
        const shortcut = shortcutOf(event, mac);

        // A window over the page - a question, a diff - keeps its keys.
        // Ctrl+/ still closes the shortcut list itself, and Ctrl+K the
        // search window.
        const covered = document.querySelector("[role=dialog]") !== null;

        if (covered && !(shortcut === "help" && shortcuts) && !(shortcut === "search" && searching))
            return;

        if (!shortcut) {

            // Typing with nothing in focus goes into the compose box: the
            // focus moves before the key lands, so the letter goes there.
            if (typesText(event) && chatOn && (document.activeElement === document.body || !document.activeElement))
                document.querySelector<HTMLTextAreaElement>(".eesha-main .ee-prompt-input__textarea")?.focus();

            return;
        }

        const target = event.target as HTMLElement | null;
        const typing = target?.closest("input, textarea, [contenteditable=true]") !== null && target !== null;

        // Option+arrows move the cursor by paragraph in a Mac text box.
        if (mac && typing && (shortcut === "previousChat" || shortcut === "nextChat" || shortcut === "nextWaiting"))
            return;

        // In the editor, Alt+Shift+Down copies the line down.
        if (shortcut === "nextWaiting" && target?.closest(".eesha-editor-column"))
            return;

        // Esc stops the turn only from the chat's message box, with no
        // menu open - a menu, or the box's own list of files and
        // commands, takes Esc first.
        if (shortcut === "stop") {

            const inCompose = target?.closest(".eesha-main .ee-prompt-input") !== null && target !== null;
            const listOpen = document.querySelector(".eesha-main [role=listbox], [role=menu]") !== null;

            if (!inCompose || listOpen || !running || !chatOn)
                return;

            event.preventDefault();
            bridge.toChat({ type: "cancel" });

            return;
        }

        event.preventDefault();

        switch (shortcut) {

            case "newChat":
                return void newChat(chat?.folders[0]);

            case "previousChat":
            case "nextChat": {

                const order = listOrder(chats, workspaces);
                const at = order.findIndex(row => row.chatId === chatId);
                const next = at < 0 ? order[0] : order[at + (shortcut === "nextChat" ? 1 : -1)];

                if (next)
                    openChat(next.chatId);

                return;
            }

            case "search":
                return setSearching(current => !current);

            case "list":

                if (settings)
                    return;

                // Maximized: the layout comes back with the panel shown - see `pickPanelView`.
                if (maximized) {

                    setBesideHidden(false);
                    setListOpen(true);

                    return;
                }

                setListOpen(current => !current);

                return;

            case "files":

                if (!settings)
                    pickPanelView("files");

                return;

            case "git":

                if (!settings)
                    pickPanelView("git");

                return;

            case "logs":

                if (chatOn)
                    toggleLogs();

                return;

            case "drawer":

                if (chatOn)
                    setPanelState(now => now.drawer ? pickDrawer(now, now.drawer) : pickDrawer(now, "jobs"));

                return;

            case "recent":
                return setFooterPop(current => current === "recent" ? undefined : "recent");

            case "nextWaiting": {

                const next = nextWaiting();

                if (next)
                    openChat(next.chatId);
                else
                    addToast("No other session is waiting for you.");

                return;
            }

            case "findFile":

                if (viewPlace && viewPlace.folders.length)
                    setFindingFile(true);

                return;

            case "help":
                return setShortcuts(current => !current);
        }
    };

    useEffect(() => {

        const onKey = (event: KeyboardEvent) => keys.current(event);

        window.addEventListener("keydown", onKey, true);

        return () => window.removeEventListener("keydown", onKey, true);

    }, []);

    /** `>spec` works here: the session is in a workspace. Its key. */
    const specsAt = sddShown?.key;

    /** This chat is a phase chat: SDD made it for this spec and phase. */
    const phaseLink = chat?.spec;

    /**
     * The spec a normal chat is tied to, so its steps show over the
     * thread - see watchedSpec.ts. A phase chat is tied by SDD itself.
     */
    const [watched, setWatched] = useState<WatchedSpec | undefined>(() => readWatched(bridge.chatId));

    useEffect(() => setWatched(readWatched(chatId)), [chatId]);

    const watch = useCallback((next: WatchedSpec | undefined) => {

        setWatched(next);
        writeWatched(chatId, next);

    }, [chatId]);

    /**
     * The style this chat writes - Write a style with AI (see
     * widgets/styleChat.ts). Checked after each turn that changed a file
     * in its folder.
     */
    const [styleChat, setStyleChat] = useState<StyleChat | undefined>(() => readStyleChat(bridge.chatId));

    useEffect(() => setStyleChat(readStyleChat(chatId)), [chatId]);

    const styleShown = chatOn ? styleChat : undefined;
    const styleCheck = useStyleCheck(styleShown, running, styleShown ? styleChanges(agentFiles, styleShown.folder) : "");

    const openStyleFile = useCallback(() => {

        if (!styleShown)
            return;

        const file = `${styleShown.folder}${styleShown.folder.includes("\\") ? "\\" : "/"}style.yml`;

        open({ kind: "file", path: file }, "style.yml", file, false);

    }, [styleShown, open]);

    /**
     * One `>spec>NAME>action` (see shared/specPaths.ts): the server runs
     * it and says what the page does next. `quiet`: only tie the chat to
     * the spec - a problem is not said. `text`: for `next`, what the
     * spec's box beside it says - the phase's first pass gets it.
     */
    const specAction = useCallback(async (spec: string, action: SpecAction, quiet = false, text?: string): Promise<void> => {

        if (!specsAt)
            return;

        let answer: SpecCommandAnswer & { problem?: string };

        try {

            answer = await bridge.request<SpecCommandAnswer>(API.sddCommand, {
                workspace: specsAt, spec, action,
                ...(phaseLink ? { phase: phaseLink.phase } : {}),
                ...(text?.trim() ? { text } : {})
            });

        } catch (error) {

            return quiet ? undefined : addToast(`Could not reach the server: ${(error as Error).message}`);
        }

        if (answer.problem || typeof answer.spec !== "string")
            return quiet ? undefined : addToast(answer.problem ?? "That did not work.");

        const tab: SpecInAddress = { spec: answer.spec, ...(answer.folder ? { folder: answer.folder } : {}) };

        // A normal chat is tied to the spec it just worked with.
        if (!phaseLink)
            watch({ ...tab, by: "pick" });

        if (answer.note)
            addToast(answer.note);

        if (answer.text)
            bridge.toView({ type: "addText", text: answer.text });

        if (answer.chatId && answer.chatId !== chatId)
            return goTo(chatAddress(answer.chatId, tab));

        if (answer.chatId || answer.open)
            openSpecTab(specsAt, tab, answer.open?.phase);

    }, [specsAt, phaseLink, chatId, watch, addToast, openSpecTab]);

    /**
     * Asked with each message before it is sent. A message that is
     * nothing but a `>spec` command is run here, and the agent never
     * sees it: `>spec>new <text>` opens New spec with the text, and
     * `>spec>NAME>open` (resume, next, ...) is an action. Any other
     * message is sent as typed - and one that names a spec's document
     * ties this chat to that spec.
     */
    const takeSend = useCallback((text: string): boolean => {

        if (!specsAt)
            return false;

        const command = specCommand(text);

        if (!command) {

            const named = specsNamed(text);

            if (named.length && !phaseLink)
                void specAction(named[named.length - 1]!, "watch", true);

            return false;
        }

        if (command.kind === "action")
            void specAction(command.spec, command.action);

        else if (sddWorkspace?.archived)
            addToast("This workspace is archived - no new spec can be made in it.");

        else
            setNewSpecIn(command.text ? { text: command.text } : {});

        return true;

    }, [specsAt, phaseLink, specAction, sddWorkspace?.archived, addToast]);

    // By itself: a turn of a normal chat wrote a file inside a spec's
    // folder, so the chat is tied to that spec. Not over a pick. The
    // server says whether the folder is a spec.
    const wroteIn = specsAt && !phaseLink && watched?.by !== "pick"
        ? specOfFiles(agentFiles.map(file => file.path))
        : undefined;

    const watchedName = watched?.spec;

    useEffect(() => {

        if (wroteIn && wroteIn.toLowerCase() !== watchedName?.toLowerCase())
            void bridge.request<SpecCommandAnswer>(API.sddCommand, { workspace: specsAt!, spec: wroteIn, action: "watch" })
                .then(answer => {

                    if (!answer.problem && typeof answer.spec === "string")
                        watch({ spec: answer.spec, ...(answer.folder ? { folder: answer.folder } : {}), by: "auto" });
                })
                .catch(() => undefined);

    }, [wroteIn, watchedName, specsAt, watch]);

    const main = unknown
        ? (
            <div className="eesha-gone">
                <h2>That session is not here</h2>
                <p>It may have been deleted. Pick another session, or start a new one.</p>
                <Button variant="primary" onClick={() => void newChat()}>New session</Button>
            </div>
        )
        : moved
            ? (
                <div className="eesha-gone">
                    <h2>This session is open in another tab</h2>
                    <p>A session is shown in one browser tab at a time, and it was opened in another one.</p>
                    <Button variant="primary" onClick={() => location.reload()}>Show it here instead</Button>
                </div>
            )
            : (
                <PopoverDefaults compactBelow={false}>
                    {/* Shell commands in the thread get Run. */}
                    <CommandBlockContext.Provider value={CommandBlock}>
                        <ChatPane
                            emptyText="What should the agent work on?"
                            side={{
                                ...(chatOn && viewShown("changes") && changesBody ? { changes: changesBody } : {}),
                                ...(logsShown && logsBody ? { logs: logsBody } : {}),
                                ...(sessionOpen && detailsBody ? { details: detailsBody } : {}),
                                ...(jobsBody ? { jobs: jobsBody } : {}),
                                ...(footerBody ? { footer: footerBody } : {}),
                                ...(runBody ? { run: runBody } : {})
                            }}
                            onOpenToolText={openToolText}
                            onWatch={watchCommand}
                            runShown={panelState.drawer === "run"}
                            footer={{
                                ...(footerPop ? { open: footerPop } : {}),
                                onOpen: setFooterPop,
                                jobsShown: panelState.drawer === "jobs",
                                onJobs: toggleJobs
                            }}
                            onProgress={setProgress}
                            onAllChanges={showChanges}
                            sessionExtras={sessionExtras}
                            onAgentFiles={setAgentFiles}
                            onTurnMessages={setTurnMessages}
                            takeSend={takeSend}
                            composeTop={chatWorktree || (styleShown && styleCheck.check)
                                ? (
                                    <>
                                        {chatWorktree
                                            ? (
                                                <WorktreeLine
                                                    workspace={chatWorktree}
                                                    chatId={chat?.chatId}
                                                    again={repos}
                                                    onFinish={session => { setFinishingSession(session ? chat?.chatId : undefined); setFinishing(chatWorktree); }}
                                                    onNote={text => addToast(text)} />
                                            )
                                            : null}
                                        {styleShown
                                            ? (
                                                <StyleCheckCard
                                                    style={styleShown}
                                                    check={styleCheck.check}
                                                    offerProblem={styleCheck.offerProblem}
                                                    onOffer={() => void styleCheck.offer()}
                                                    onOpen={openStyleFile} />
                                            )
                                            : null}
                                    </>
                                )
                                : undefined} />
                    </CommandBlockContext.Provider>
                </PopoverDefaults>
            );

    /**
     * The repository the footer and the header name the branch of: the one the session's
     * first folder is in (the folder itself or a folder above it), else the
     * first one read. `repos` only ever holds this session's repositories.
     */
    const firstFolder = chat?.folders[0] ? pathKey(chat.folders[0]) : undefined;
    const branchRepo = (firstFolder ? repos.find(repo => firstFolder === pathKey(repo.root) || firstFolder.startsWith(`${pathKey(repo.root)}/`)) : undefined) ?? repos[0];
    const branch = branchRepo?.branch;

    /**
     * Over a session, only while the editor is hidden with tabs open: the
     * button that brings it back. A maximized editor has no such row: its
     * own button in the tab bar ends the full screen.
     */
    const crumb = chat && !settings && chatOn && editorHidden && tabs.tabs.length
        ? (
            <div className="eesha-restore-row">
                <Button type="button" size="sm" variant="secondary" fill="outline" title="Show the editor again" onClick={() => setEditorHidden(false)}>
                    Editor · {tabs.tabs.length} {tabs.tabs.length === 1 ? "tab" : "tabs"}
                </Button>
            </div>
        )
        : null;

    /**
     * The spec a chat belongs to: a phase chat's own, made by SDD; else
     * the spec a normal chat is tied to (watchedSpec.ts).
     */
    const link = chatOn ? chat?.spec : undefined;
    const tiedTo = chatOn && !link ? watched : undefined;
    const lineSpec = link ?? tiedTo;
    const lineTab: SpecInAddress | undefined = lineSpec ? { spec: lineSpec.spec, ...(lineSpec.folder ? { folder: lineSpec.folder } : {}) } : undefined;

    /** That spec shows now as the editor's tab beside the chat. */
    const lineSpecShown = lineTab !== undefined && editorShown && activeTab?.what.kind === "spec"
        && activeTab.what.spec === lineTab.spec && (activeTab.what.folder ?? "") === (lineTab.folder ?? "");

    /**
     * A phase chat opens beside its spec - the spec page: the document
     * big in the middle, this chat narrow on the right. Once per chat and
     * page load, so a spec tab closed by hand stays closed.
     */
    const openedSpecFor = useRef<string | undefined>(undefined);

    useEffect(() => {

        if (!specRestored || !link || !specsAt || !chat || openedSpecFor.current === chat.chatId)
            return;

        openedSpecFor.current = chat.chatId;

        const there = tabs.tabs.some(tab => tab.what.kind === "spec" && tab.what.spec === link.spec && (tab.what.folder ?? "") === (link.folder ?? ""));

        if (!there)
            openSpecTab(specsAt, { spec: link.spec, ...(link.folder ? { folder: link.folder } : {}) }, link.phase);

    }, [specRestored, link, specsAt, chat, tabs.tabs, openSpecTab]);

    // A phase chat's phase by the name its spec's style gives it - read
    // from the spec list, the same one the Sessions view reads.
    const { specs: linkSpecs } = useSpecs(link ? sddWorkspace : undefined);
    const linkPhase = link ? phaseLabel(linkSpecs, link.spec, link.folder, link.phase) : undefined;

    /** This session's row in the list: its pin or archive mark, and the question it waits on. None until it is saved. */
    const chatRow = chat ? chats.find(row => row.chatId === chat.chatId) : undefined;

    /** The ⋯ menu of the agent pane's head: Session details, then what the list's row menu offers, and Export. */
    const sessionMenu: MenuEntry[] = chat
        ? [
            { label: "Session details", icon: "wrench", onSelect: () => setDetailsOpen(true) },
            "divider",
            { label: "Rename", icon: "edit", onSelect: () => bridge.toChat({ type: "renameChat", chatId: chat.chatId }) },
            {
                label: "Export", icon: "download",
                ...(listed ? { onSelect: () => void exportChat() } : { disabled: true, reason: "Nothing to export yet" })
            },
            ...(chatRow
                ? [
                    ...(chatRow.mark === "archived"
                        ? []
                        : [chatRow.mark === "pinned"
                            ? { label: "Unpin", icon: "pin" as const, onSelect: () => void markChat(chat.chatId, null) }
                            : { label: "Pin", icon: "pin" as const, onSelect: () => void markChat(chat.chatId, "pinned") }]),
                    chatRow.mark === "archived"
                        ? { label: "Unarchive", icon: "unarchive" as const, onSelect: () => void markChat(chat.chatId, null) }
                        : { label: "Archive", icon: "archive" as const, onSelect: () => void markChat(chat.chatId, "archived") },
                    "divider" as const,
                    { label: "Delete", icon: "delete" as const, danger: true, onSelect: () => void deleteRow(chat.chatId) }
                ]
                : [])
        ]
        : [];

    /**
     * The head of the agent pane. The session's name; under it, the spec
     * it belongs to - a phase chat's, or the one a normal chat is tied to
     * - with Open spec while that spec is not beside it (there is no
     * untie). Then where its turn stands: "Needs you" while the agent
     * waits on an answer, "Working" with the time while a turn runs, and
     * nothing when it is idle. Then the session's menu.
     */
    // The list's name first: the chat's own is not sent again when the
    // first message names the session.
    const headTitle = chatRow?.title || chat?.title || "New session";

    const agentHead = chatOn && chat
        ? (
            <div className="eesha-agent__head">
                <div className="eesha-agent__head-text">
                    <strong className="eesha-agent__name" title={headTitle}>{headTitle}</strong>
                    {lineSpec && lineTab
                        ? (
                            <span className="eesha-agent__sub">
                                {link
                                    ? (
                                        <span className="eesha-agent__sub-text" title={`SDD made this session for the ${linkPhase} phase of spec ${link.spec}`}>
                                            Phase chat · <strong>{link.spec}</strong> · {linkPhase}
                                        </span>
                                    )
                                    : (
                                        <span className="eesha-agent__sub-text" title={`This chat worked with spec ${lineSpec.spec}. Its phases are on the spec's page.`}>
                                            Tied to spec <strong>{lineSpec.spec}</strong>
                                        </span>
                                    )}
                                {specsAt && !lineSpecShown
                                    ? (
                                        <button type="button" className="eesha-agent__open-spec" onClick={() => openSpecTab(specsAt, lineTab, link?.phase)}>
                                            Open spec
                                        </button>
                                    )
                                    : null}
                            </span>
                        )
                        : null}
                </div>
                {chatRow?.waiting !== undefined
                    ? (
                        // The question itself is in the thread below.
                        <span className="eesha-agent__state eesha-agent__state--waiting" title={askText(chatRow.ask, chatRow.waiting)}>
                            Needs you
                        </span>
                    )
                    : progress.working !== undefined
                        ? (
                            <span className="eesha-agent__state eesha-agent__state--working" title="A turn is running">
                                Working · <ElapsedTimer active since={progress.working} format={elapsedText} />
                            </span>
                        )
                        : null}
                <LibraryMenu
                    ariaLabel="Session actions"
                    placement="bottom"
                    items={sessionMenu}
                    trigger={<PanelButton icon="more" label="Session actions" onClick={() => undefined} />} />
            </div>
        )
        : null;

    /**
     * The drawer: the chat's background jobs and wakeups, and its log.
     * Under the editor when one shows, else under the agent pane. Drawn
     * (hidden) while closed, so the chat keeps drawing into it. Every
     * turn's changed files are the AI changes view of the panel.
     */
    const drawer = chatOn
        ? (
            <Drawer
                tabs={[
                    { key: "jobs", label: "Jobs", ...(progress.background ? { count: progress.background } : {}) },
                    { key: "logs", label: "Logs" },
                    ...(watching ? [{ key: "run", label: "Run" }] : [])
                ]}
                active={panelState.drawer ?? "jobs"}
                onPick={key => setPanelState(now => ({ ...now, drawer: key as DrawerTab }))}
                onClose={() => setPanelState(({ drawer: _closed, ...rest }) => rest)}
                closeTitle={`Close (${mod}+J)`}
                height={widths.drawer}
                min={DRAWER_MIN}
                max={DRAWER_MAX}
                onHeight={height => setWidths(current => ({ ...current, drawer: height }))}
                label="Height of the drawer"
                hidden={!panelState.drawer}
                className="eesha-drawer">
                <div className="eesha-drawer__body" hidden={panelState.drawer !== "jobs"} ref={setJobsBody} />
                <div className="eesha-drawer__body eesha-logs" hidden={panelState.drawer !== "logs"} ref={setLogsBody} />
                <div className="eesha-drawer__body eesha-drawer__run" hidden={panelState.drawer !== "run"} ref={setRunBody} />
            </Drawer>
        )
        : null;

    /**
     * The editor's column, between the panel on the left and the agent pane
     * (or a spec's pane on a workspace page). Nothing beside it on the start
     * page. A session's drawer opens at its foot.
     */
    const editorColumn = (beside?: string) => (
        <div className="eesha-editor-column">
            <EditorArea
                state={tabs}
                emptyText=""
                help={editorHelp}
                running={chatOn ? running : workspaceWorking}
                onShow={id => setTabs(current => showTab(current, id))}
                onClose={id => setTabs(current => closeTab(current, id))}
                onKeep={id => setTabs(current => keepTab(current, id))}
                onHide={() => setEditorHidden(true)}
                {...(beside ? { beside } : {})}
                maximized={besideHidden}
                onMaximize={() => setBesideHidden(now => !now)} />
            {editorShown ? drawer : null}
        </div>
    );

    /** Where New spec makes its spec: the workspace picked in the Sessions view, else the page's own. */
    const specPlace = newSpecIn?.place ?? sddShown;

    const header = (
        <AppHeader
            start={!settings
                ? (
                    // After the name, by its style (frame.scss): the header's order is the name, then the workspace.
                    <WorkspacePicker
                        chats={chats}
                        aliases={aliases}
                        workspaces={workspaces}
                        place={herePlace}
                        {...(chat && branch ? { branch } : {})}
                        onAddFolder={() => setFolderWindow({})}
                        onEditFolder={folder => setFolderWindow({ editing: folder })}
                        onRemoveFolder={key => void removeFolder(key)}
                        onNextItem={workspace => setFolderWindow({ next: workspace })}
                        onFinishWorkItem={workspace => { setFinishingSession(undefined); setFinishing(workspace); }}
                        onArchiveWorkspace={(key, archived) => void archiveWorkspace(key, archived)}
                        onAlias={(folder, key) => setAliasFor({ folder, ...(key ? { key } : {}) })}
                        onDeleteMany={(ids, where) => void deleteMany(ids, where)} />
                )
                : undefined}
            name="Eesha Code"
            href="/"
            hrefTitle="Open the start page"
            logo={<EeshaLogo />}
            end={
                <>
                    <HeaderButton label="Search sessions" title={`Search sessions (${mod}+K)`} aria-haspopup="dialog" icon="search" onClick={() => setSearching(true)} />
                    {/* A More menu only when it holds two or more items; with one, that item is its own button. */}
                    {evalsOn
                        ? (
                            <LibraryMenu
                                ariaLabel="More"
                                placement="bottom"
                                items={[
                                    { label: "Keyboard shortcuts", icon: "keyboard", end: `${mod}+/`, onSelect: () => setShortcuts(true) },
                                    { label: "Evaluator", icon: "diff", href: evalAddress() }
                                ]}
                                trigger={<HeaderButton label="More" icon="more" />} />
                        )
                        : <HeaderButton label="Keyboard shortcuts" title={`Keyboard shortcuts (${mod}+/)`} aria-haspopup="dialog" icon="keyboard" onClick={() => setShortcuts(true)} />}
                </>
            } />
    );

    /** The spec this session works on, for the footer: its phase chat's, or the one it is tied to. */
    const footerSpec: FooterSpec | undefined = lineSpec && sddWorkspace
        ? { workspace: sddWorkspace, spec: lineSpec.spec, ...(lineSpec.folder ? { folder: lineSpec.folder } : {}), ...(link ? { phase: link.phase, ...(linkPhase ? { phaseLabel: linkPhase } : {}) } : {}) }
        : undefined;

    /** The Git view, shown - not hidden when it shows already, as its icon does. */
    const showGit = () => {

        setBesideHidden(false);
        setPanelState(now => ({ ...now, open: true, view: "git" }));
    };

    /** A git step from the footer's branch popup: the Git view runs it - drawn now if it never was, still hidden. */
    const footerStep = (step: GitStep): void => {

        if (!branchRepo)
            return;

        setVisited(current => current.has("git") ? current : new Set([...current, "git"]));
        setGitAsk({ id: Date.now(), root: branchRepo.root, step });
    };

    const footer = (
        <PageFooter
            {...(chat && !settings ? { chat } : {})}
            aliases={aliases}
            folderLabel={folderLabel}
            {...(chatOn && branchRepo ? { repo: branchRepo } : {})}
            chats={chats}
            {...(chatId ? { chatId } : {})}
            onOpenChat={openChat}
            {...(footerSpec ? { spec: footerSpec } : {})}
            {...(specsAt && lineTab ? { onOpenSpec: () => openSpecTab(specsAt, lineTab, link?.phase) } : {})}
            {...(chatOn ? { onEditFolders: () => setEditing(true), chatSlot: setFooterBody, logs: { shown: logsShown, onClick: toggleLogs } } : {})}
            {...(chatOn && hasFolder ? { onOpenGit: showGit, git: { off: running, onStep: footerStep } } : {})}
            recent={recent}
            workspaces={workspaces}
            hereKeys={hereKeys}
            onNote={addToast}
            version={version}
            install={install}
            building={building}
            onUpdate={() => setUpdateOpen(true)}
            onBuild={() => void buildAndRestart()}
            repoUrl={REPO_URL}
            {...(footerPop ? { open: footerPop } : {})}
            onOpen={setFooterPop} />
    );

    /** How many files the session's repositories have changed - the Git icon's count. */
    const changedCount = repos.reduce((count, repo) => count + repo.files.length, 0);

    /** The icon bar's views: those offered here, with what each has to say. */
    const iconItems: IconBarItem[] = settings ? [] : views.map((one): IconBarItem => {

        switch (one) {

            case "sessions":
                return {
                    key: one,
                    label: "Sessions",
                    title: `Sessions${othersWaiting ? ` - ${othersWaiting} waiting for you` : ""} (${mod}+B shows or hides the panel)`,
                    icon: "chat",
                    ...(othersWaiting ? { count: othersWaiting, countTone: "waiting" as const } : othersWorking ? { dot: "working" as const } : {})
                };

            case "specs":
                return { key: one, label: "Specs", title: "Specs of this workspace", icon: "checklist" };

            case "files":
                return { key: one, label: "Files", title: `Files (${mod}+Shift+E)`, icon: "files" };

            case "git":
                return { key: one, label: "Git", title: `Git (${mod}+Shift+G)`, icon: "git", ...(changedCount ? { count: changedCount, countTone: "git" as const } : {}) };

            case "changes":
                return {
                    key: one,
                    label: "AI changes",
                    title: `AI changes: every file the agent changed in this session, turn by turn${progress.changed ? ` - ${progress.changed} file${progress.changed === 1 ? "" : "s"}` : ""}`,
                    icon: "ai-changes",
                    ...(progress.changed ? { count: progress.changed, countTone: "ai" as const } : {})
                };
        }
    });

    /** The pages at the foot of the icon bar. */
    const iconPages: IconBarItem[] = [
        { key: "connectors", label: "Connectors", icon: "link", href: settingsAddress("connectors"), current: page === "connectors" },
        { key: "memory", label: "Memory", icon: "brain", href: settingsAddress("memory"), current: page === "memory" },
        { key: "settings", label: "Settings", icon: "settings", href: settingsAddress(), current: settings && page !== "connectors" && page !== "memory" }
    ];

    return (
        <>
        {/* Below 1024px a cover asks for a wider window; below 1280px the page stays 1280 wide and scrolls sideways. */}
        <AppShell header={header} footer={footer} minWidth={PAGE_MIN} scrollBelow={PAGE_WIDTH} narrowText={`Eesha Code needs a window at least ${PAGE_MIN} pixels wide. Make the window wider.`}>

                {/* The icon bar: it picks the one view the panel shows, and links to Connectors, Memory and Settings. */}
                <IconBar
                    label="Views"
                    items={iconItems}
                    bottom={iconPages}
                    {...(listOpen && !maximized && !settings ? { active: view } : {})}
                    onPick={key => pickPanelView(key as View)} />

                {/* The panel: the one view the icon bar picked, at its whole height. On every page but Settings. */}
                {!settings
                    ? (
                        <SidePanel
                            width={navWidth}
                            min={NAV_MIN}
                            max={NAV_MAX}
                            edge="right"
                            label="Width of the workspace panel"
                            className="eesha-nav-panel"
                            hidden={!listOpen || maximized}
                            onWidth={setNavWidth}>
                            <div className="eesha-views">
                                <div className="eesha-views__one" hidden={view !== "sessions"}>
                                    <ChatList
                                        chats={chats}
                                        loaded={chatsLoaded}
                                        current={chatId}
                                        place={herePlace}
                                        kiro={kiroRows}
                                        onOpenKiro={row => void openKiro(row)}
                                        onRenameKiro={row => void changeKiro(API.renameKiro, row)}
                                        onDeleteKiro={row => void changeKiro(API.deleteKiro, row)}
                                        onNew={(folder, key) => void newChat(folder, "", undefined, key)}
                                        workspaces={workspaces}
                                        onRename={id => bridge.toChat({ type: "renameChat", chatId: id })}
                                        onDelete={id => void deleteRow(id)}
                                        onMark={(id, mark) => void markChat(id, mark)}
                                        aliases={aliases} />
                                </div>

                                {views.includes("specs") && visited.has("specs")
                                    ? (
                                        <div className="eesha-views__one" hidden={view !== "specs"}>
                                            <SpecsPane
                                                chats={chats}
                                                place={herePlace}
                                                workspaces={workspaces}
                                                onNewSpec={workspace => setNewSpecIn({ place: sddPlace(workspace) })} />
                                        </div>
                                    )
                                    : null}

                                {visited.has("files")
                                    ? (
                                        <FilesPane
                                            {...(viewPlace ? { place: viewPlace } : {})}
                                            session={chatOn}
                                            hidden={view !== "files"}
                                            current={currentFile}
                                            {...(revealFile ? { reveal: revealFile } : {})}
                                            running={chatOn ? running : workspaceWorking}
                                            agentFiles={chatOn ? agentFiles : NO_AGENT_FILES}
                                            tabs={tabs}
                                            onRepos={setRepos}
                                            {...(chatOn ? { onAttach: attach } : {})}
                                            onOpen={(entry, keep) => open({ kind: "file", path: entry.relativePath }, entry.name, entry.relativePath, keep)}
                                            onShowTab={id => { setTabs(current => showTab(current, id)); setEditorHidden(false); }}
                                            onKeepTab={id => setTabs(current => keepTab(current, id))}
                                            onCloseTab={id => setTabs(current => closeTab(current, id))}
                                            onShowInGit={mark => {
                                                const ask: GitDiffAsk = { side: mark.side, path: mark.path };
                                                open({ kind: "git", root: mark.root, ask }, fileName(mark.path), `${mark.path} - ${gitWhere(ask)}`, false);
                                            }}
                                            {...(chatOn
                                                ? {
                                                    onShowAgentChange: (file: AgentFile) => bridge.toChat({ type: "diffFile", changed: { root: file.root, before: file.before, after: file.after }, path: file.file }),
                                                    onAddFolder: () => setEditing(true)
                                                }
                                                : {})}
                                            onFindFile={() => setFindingFile(true)} />
                                    )
                                    : null}

                                {visited.has("git")
                                    ? (
                                        <GitPane
                                            {...(viewPlace ? { place: viewPlace } : {})}
                                            session={chatOn}
                                            hidden={view !== "git"}
                                            running={chatOn ? running : workspaceWorking}
                                            agentFiles={chatOn ? agentFiles : NO_AGENT_FILES}
                                            onRepos={setRepos}
                                            onOpenDiff={(diff, keep) => open({ kind: "git", root: diff.root, ask: diff.ask }, diff.title, diff.tip, keep)}
                                            onOpenFile={(path, keep) => open({ kind: "file", path }, fileName(path), path, keep)}
                                            onOpenChanges={(root, list, commit) => {
                                                const what: TabWhat = { kind: "changes", root, list, ...(commit ? { commit } : {}) };
                                                open(what, tabNames(what).title, tabNames(what).tip, true);
                                            }}
                                            onOpenMerge={(root, path) => {
                                                const what: TabWhat = { kind: "merge", root, path };
                                                open(what, tabNames(what).title, tabNames(what).tip, true);
                                            }}
                                            onReveal={path => {

                                                // The Files view comes up (out of a maximized editor too) and shows the file.
                                                if (maximized)
                                                    setBesideHidden(false);

                                                setPanelState(now => ({ ...now, open: true, view: "files" }));
                                                setRevealFile({ path, at: Date.now() });
                                            }}
                                            {...(gitAsk ? { ask: gitAsk } : {})}
                                            onNote={text => addToast(text)} />
                                    )
                                    : null}

                                {chatOn && hasFolder
                                    ? (
                                        <div className="eesha-views__one" hidden={view !== "changes"}>
                                            {/* No fact on its head: the chat's first line in it says how many files changed. */}
                                            <SideView name="changes" title="AI changes">
                                                <div className="eesha-changes" ref={setChangesBody} />
                                            </SideView>
                                        </div>
                                    )
                                    : null}
                            </div>
                        </SidePanel>
                    )
                    : null}

                <div className="eesha-work">

                    {settings
                        ? (
                            <div className="eesha-page eesha-page--settings">
                                <main className="eesha-main eesha-scroll">
                                    <SettingsPage section={page} phase2={phase2} />
                                </main>
                            </div>
                        )
                        : workspacePage
                            ? (
                                <>
                                    {/*
                                      * The workspace page takes the editor's place: it shows while no tab is open (or
                                      * the editor is hidden). A spec tab in front keeps the spec's pane on the right,
                                      * at the chat's width: its box sends to the spec.
                                      */}
                                    <div className="eesha-stage">

                                        {workspaceEditorShown ? editorColumn(specBesidePage ? "workspace page" : undefined) : null}

                                        {/* One element whether it shows or not, so it keeps what was typed in it. */}
                                        <SidePanel
                                            width={widths.chat}
                                            min={CHAT_MIN}
                                            max={CHAT_MAX}
                                            edge="left"
                                            label="Width of the workspace page"
                                            className={`eesha-chat${workspaceEditorShown ? "" : " eesha-chat--fill"}`}
                                            hidden={workspaceEditorShown && (besideHidden || !specBesidePage)}
                                            onWidth={chat => setWidths(current => ({ ...current, chat }))}>
                                            <main className="eesha-main eesha-main--start eesha-workspace-main eesha-scroll">
                                                <WorkspacePage
                                                    workspaceKey={workspaceAt ?? ""}
                                                    workspaces={workspaces}
                                                    chats={chats}
                                                    loaded={chatsLoaded}
                                                    besideSpec={specBesidePage}
                                                    onStart={(workspace, text, pick) => void newChat(workspace.folders[0], text, pick, workspaceKey(workspace), true)}
                                                    onSpecSend={(spec, text) => specAction(spec.spec, "next", false, text)}
                                                    onNextItem={workspace => setFolderWindow({ next: workspace })}
                                                    onNewSpec={() => setNewSpecIn({})} />
                                            </main>
                                        </SidePanel>
                                    </div>
                                </>
                            )
                        : !chatId
                            ? (
                                // The start page takes the editor's place: it shows while no tab is open (or the editor is hidden).
                                <div className="eesha-stage">

                                    {startEditorShown ? editorColumn() : null}

                                    {/* Kept, hidden, while a tab shows, so it keeps what was typed in it. */}
                                    <main className="eesha-main eesha-main--start eesha-scroll" hidden={startEditorShown}>
                                        <StartPage
                                            chats={chats}
                                            loaded={chatsLoaded}
                                            aliases={aliases}
                                            workspaces={workspaces}
                                            {...(headerPlace.shown.workspace ? { headerWorkspace: headerPlace.shown.workspace } : {})}
                                            onStart={(folder, text, pick, workspace) => void newChat(folder, text, pick, workspace, true)}
                                            onSearch={() => setSearching(true)}
                                            onAddFolder={() => setFolderWindow({})} />
                                    </main>
                                </div>
                            )
                            : (
                                <>
                                    {crumb}

                                    {/* The editor in the middle, the agent pane on the right at its own width. */}
                                    <div className="eesha-stage">

                                        {editorShown ? editorColumn("chat") : null}

                                        {/* One element whether the editor shows or not, so the chat is never drawn anew. */}
                                        <SidePanel
                                            width={widths.chat}
                                            min={CHAT_MIN}
                                            max={CHAT_MAX}
                                            edge="left"
                                            label="Width of the chat"
                                            className={`eesha-chat eesha-agent${editorShown ? "" : " eesha-chat--fill"}`}
                                            hidden={editorShown && besideHidden}
                                            onWidth={chat => setWidths(current => ({ ...current, chat }))}>
                                            {agentHead}
                                            {styleShown
                                                ? (
                                                    <StyleLine
                                                        style={styleShown}
                                                        checking={styleCheck.check?.state === "checking"}
                                                        onOpen={openStyleFile}
                                                        onCheck={() => void styleCheck.run()} />
                                                )
                                                : null}
                                            <main className="eesha-main">{main}</main>
                                        </SidePanel>
                                    </div>

                                    {editorShown ? null : drawer}
                                </>
                            )}
                </div>
        </AppShell>

            {/* The windows and toasts sit over the page, outside its frame. */}
            <SearchDialog
                show={searching}
                chats={chats}
                aliases={aliases}
                searchText={searchText}
                onOpen={openChat}
                onClose={() => setSearching(false)} />

            {viewPlace
                ? (
                    <FindFileDialog
                        show={findingFile}
                        folders={viewPlace.folders}
                        onOpen={path => { setFindingFile(false); open({ kind: "file", path }, fileName(path), path, false); }}
                        onClose={() => setFindingFile(false)} />
                )
                : null}

            {editing && chat
                ? (
                    <Modal show onHide={() => setEditing(false)} className="eesha-wide-modal">
                        <Modal.Header closeButton onClose={() => setEditing(false)}>
                            <Modal.Title>Workspace of this session</Modal.Title>
                        </Modal.Header>
                        <Modal.Body>
                            <FolderPicker
                                initial={chat.folders}
                                lockFirst={chat.started && !chat.scratch}
                                allExtras={chat.started && chat.scratch}
                                allowEmpty={!chat.started || chat.scratch}
                                submitLabel="Save"
                                disabled={running}
                                intro={folderIntro(chat, running)}
                                onCancel={() => setEditing(false)}
                                onSubmit={saveFolders} />
                        </Modal.Body>
                    </Modal>
                )
                : null}

            {/* Session details, from the ⋯ menu: the chat view draws them into the body. */}
            {detailsOpen && chatOn
                ? (
                    <Modal show onHide={() => setDetailsOpen(false)} ariaLabel="Session details">
                        <Modal.Header closeButton onClose={() => setDetailsOpen(false)}>
                            <Modal.Title>Session details</Modal.Title>
                        </Modal.Header>
                        <Modal.Body>
                            <div className="eesha-session-details" ref={setDetailsBody} />
                        </Modal.Body>
                    </Modal>
                )
                : null}

            {/* Before the questions: Undo may ask first, over this window. */}
            {shown?.kind === "review"
                ? (
                    <ReviewDialog
                        files={shown.files}
                        onUndo={file => bridge.toChat({ type: "undoFiles", changed: file.changed, paths: [file.file] })}
                        onClose={() => setShown(undefined)} />
                )
                : null}

            {prompts[0] ? <PromptDialog key={prompts[0].id} prompt={prompts[0].prompt} onAnswer={value => answer(prompts[0].id, value)} /> : null}

            {aliasFor && !prompts[0]
                ? (
                    <PromptDialog
                        key={aliasFor.key ?? aliasFor.folder}
                        prompt={{
                            kind: "text",
                            title: "Workspace name",
                            value: aliases.get(aliasFor.key ?? folderKey(aliasFor.folder)) ?? "",
                            text: `The session list shows this name for ${aliasFor.folder}. Leave it empty to show '${baseName(aliasFor.folder)}' again.`
                        }}
                        onAnswer={value => void saveAlias(aliasFor.folder, aliasFor.key, value)} />
                )
                : null}

            {folderWindow
                ? (
                    <WorkspaceDialog
                        editing={folderWindow.editing}
                        editKey={folderWindow.editing && workspaces.some(one => workspaceKey(one) === workspaceKey(folderWindow.editing!)) ? workspaceKey(folderWindow.editing) : undefined}
                        next={folderWindow.next}
                        phase2={phase2}
                        onClose={() => setFolderWindow(undefined)}
                        onAdded={key => {

                            setFolderWindow(undefined);

                            // The lists first, so the new page finds its workspace and does not say it is gone.
                            void loadChats().then(() => goTo(workspaceAddress(key)));
                        }} />
                )
                : null}

            {finishing
                ? (
                    <FinishWorkItem
                        workspace={workspaces.find(one => workspaceKey(one) === workspaceKey(finishing)) ?? finishing}
                        {...(finishingSession ? { chatId: finishingSession } : {})}
                        ai={chat?.workspace === workspaceKey(finishing)}
                        onClose={() => { setFinishing(undefined); setFinishingSession(undefined); }}
                        onDone={(text, ended) => {

                            if (ended) {

                                setFinishing(undefined);
                                setFinishingSession(undefined);
                            }

                            addToast(text);
                        }} />
                )
                : null}

            {newSpecIn && specPlace
                ? (
                    <NewSpecDialog
                        place={newSpecIn.folder ? { ...specPlace, folder: newSpecIn.folder } : specPlace}
                        text={newSpecIn.text}
                        onClose={() => setNewSpecIn(undefined)}
                        onMade={name => goTo(workspaceAddress(specPlace.key, { spec: name, ...(newSpecIn.folder ? { folder: newSpecIn.folder } : {}) }))}
                        onChat={(folder, text, workspace) => { setNewSpecIn(undefined); void newChat(folder, text, undefined, workspace); }}
                        onCopyStyle={() => { setNewSpecIn(undefined); setCopyStyleOpen(true); }}
                        onWriteStyle={() => { setNewSpecIn(undefined); setWriteStyleOpen(true); }} />
                )
                : null}

            {copyStyleOpen && sddShown
                ? <CopyStyleDialog place={sddShown} onClose={() => setCopyStyleOpen(false)} />
                : null}

            {writeStyleOpen && sddShown
                ? (
                    <WriteStyleDialog
                        place={sddShown}
                        onClose={() => setWriteStyleOpen(false)}
                        onChat={made => {
                            setWriteStyleOpen(false);
                            void newChat(made.chat.folder, made.chat.text, undefined, made.chat.workspace, false, { files: made.chat.files, style: made.style });
                        }} />
                )
                : null}

            {shortcuts ? <ShortcutsDialog list={shortcutList(isMac())} onClose={() => setShortcuts(false)} /> : null}
            {updateOpen ? <UpdateDialog onClose={() => setUpdateOpen(false)} onStarted={() => { reloadOnHello.current = true; }} /> : null}

            <Toasts toasts={toasts} onClose={closeToast} onOpen={openChat} />
        </>
    );
}

/** A connector as the Session panel names it: connected or not, and the widest access any of its sources has. */
function sessionConnector(card: ConnectorCard): SessionConnector {

    const access = Object.values(card.config?.sources ?? {});

    return {
        title: card.title,
        connected: card.config !== undefined,
        ...(card.account ? { account: card.account } : {}),
        access: access.includes("write") ? "write" : access.includes("read") ? "read" : "off"
    };
}
