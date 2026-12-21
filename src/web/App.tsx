import { AppShell } from "../view/ui";
import { pathKey } from "./fileMarks";
import { PAGE_MIN, PAGE_WIDTH } from "./sideState";
import { useActions } from "./app/actions";
import { useChatLists } from "./app/chatLists";
import { AppContext } from "./app/context";
import { useFirstMessage } from "./app/firstMessage";
import { usePageKeys } from "./app/keys";
import { NavPanel } from "./app/NavPanel";
import { Overlays } from "./app/Overlays";
import { useNewAddress } from "./app/newAddress";
import { usePageAddress } from "./app/pageAddress";
import { PageFooterBar } from "./app/PageFooterBar";
import { PageHeader } from "./app/PageHeader";
import { usePageMessages } from "./app/pageMessages";
import { usePageTitle } from "./app/pageTitle";
import { usePanels } from "./app/panels";
import { pageSdd, usePlace } from "./app/place";
import { useRecentPlaces } from "./app/recentPlaces";
import { useRepos } from "./app/repos";
import { useSessionDetails } from "./app/sessionDetails";
import { useDialogs, useSessionState } from "./app/sessionState";
import { useSideChats } from "./app/sideChats";
import { useSessionTabs } from "./app/sessionTabs";
import { useFrontTab, useSpecAddress } from "./app/specAddress";
import { useSpecLink } from "./app/specLink";
import { useStage } from "./app/stage";
import { tabState, useTabIcon } from "./app/tabIcon";
import { useTabs } from "./app/tabs";
import { useToasts } from "./app/toasts";
import { useUpdate } from "./app/update";
import { ViewIcons } from "./app/ViewIcons";
import { WorkArea } from "./app/WorkArea";

/*
 * The Eesha Code page. Top to
 * bottom: a header (the name, the workspace, Search, More), then the
 * page, then the footer (PageFooter.tsx).
 *
 * With a session open, left to right: the icon bar, the panel with the
 * one view it picked (Sessions, Specs, Files, Git or AI changes - see
 * sideState.ts), then the agent pane: one chat thread with no tabs, the
 * plan or the last turn's changed files above the message box. When a
 * file, a diff or a spec's file opens, the editor area shows on the right
 * of the agent pane - or in the middle, with the agent pane on the right,
 * when the Editor area setting says Center (editorSide.ts). The drawer
 * (jobs, logs and a watched command) opens under the one in the middle.
 *
 * A stage of a spec with no session yet has a page of its own, laid out
 * the same way (app/StagePage.tsx).
 *
 * A reload of a session shows the same view, panel and drawer tab again
 * (sideState.ts), and its file tabs come back from the server. Moving to
 * another session, a workspace page, the start page or Settings loads no
 * page: the address changes and the page is drawn afresh for it
 * (`goTo` in pageRoute.ts). Only the Evaluator, File explorer and old
 * `/sdd` links are real page loads.
 *
 * With no session in the address, the page is the start page.
 *
 * The page's state is worked out here, by the hooks in app/, in one
 * fixed order: their effects run in that order, so keep it. The parts of
 * the page, also in app/, read it from AppContext.
 */

/** Everything the page knows, worked out again on each draw. */
export function useAppState() {

    const { toasts, addToast, closeToast } = useToasts();
    const session = useSessionState();
    const lists = useChatLists(addToast);
    const dialogs = useDialogs();
    const address = usePageAddress();
    const panels = usePanels(session.chatId, address.oldSpecLink, address.workspacePage, address.settings);
    const update = useUpdate(addToast);
    const editor = useTabs(session.chatId, panels.listOpen, panels.navWidth, panels.widths, panels.setListOpen, panels.setEditorHidden, addToast);
    const { sddWorkspace, sddShown } = pageSdd(address.workspacePage, address.workspaceAt, session.chat, lists.workspaces);
    const sideChats = useSideChats(session.sides, session.setSides, panels);
    const actions = useActions(addToast, session.chatId, address.settings, session.unknown, session.moved, session.setPrompts, session.setEditing, dialogs.setAliasFor);

    usePageMessages(session, update, editor, panels, sddShown, address.stageAt !== undefined || session.chat?.spec !== undefined, addToast, lists.loadChats);
    useSessionTabs(session.chat, session.chatId, editor.tabs, editor.setTabs, editor.tabsMoved, addToast);
    useFirstMessage(session.chat, session.chatId);
    usePageTitle(session.chat, session.mark, session.setMark, address.workspacePage, sddWorkspace?.name);
    useTabIcon(tabState(lists.chats.some(row => row.chatId === session.chatId && row.waiting !== undefined), session.running, session.mark));
    useNewAddress(lists.chatsLoaded, lists.workspaces, actions.newChat, addToast);

    const place = usePlace({
        chat: session.chat,
        chatId: session.chatId,
        chats: lists.chats,
        workspaces: lists.workspaces,
        aliases: lists.aliases,
        unknown: session.unknown,
        moved: session.moved,
        settings: address.settings,
        workspacePage: address.workspacePage,
        workspaceAt: address.workspaceAt,
        oldSpecLink: address.oldSpecLink,
        stageAt: address.stageAt,
        sddWorkspace,
        sddShown,
        tabs: editor.tabs,
        editorHidden: panels.editorHidden,
        besideHidden: panels.besideHidden,
        setBesideHidden: panels.setBesideHidden,
        listOpen: panels.listOpen,
        navWidth: panels.navWidth,
        widths: panels.widths,
        panelState: panels.panelState,
        layout: editor.layout
    });

    useSpecAddress({
        specRestored: address.specRestored,
        setSpecRestored: address.setSpecRestored,
        specAt: address.specAt,
        stageAt: address.stageAt,
        settings: address.settings,
        unknown: session.unknown,
        chatsLoaded: lists.chatsLoaded,
        chats: lists.chats,
        workspacePage: address.workspacePage,
        workspaceAt: address.workspaceAt,
        oldSpecLink: address.oldSpecLink,
        chat: session.chat,
        chatId: session.chatId,
        sddWorkspace,
        sddShown,
        tabs: editor.tabs,
        tabsMoved: editor.tabsMoved,
        tabsRestored: editor.tabsRestored,
        openSpecTab: editor.openSpecTab
    });

    const git = useRepos(place.viewPlace, place.viewShown, editor.tabs, place.chatOn, place.hasFolder, session.running);
    const pane = useFrontTab(editor.tabs);
    const recent = useRecentPlaces(place.chatOn, session.chatId, pane.activeTab, panels.footerPop, address.stageAt && sddShown ? { workspace: sddShown.key, ...address.stageAt } : undefined);

    /** The drawer is open on Logs. */
    const logsShown = place.chatOn && panels.panelState.drawer === "logs";

    /** The Session details window is open over a session. */
    const sessionOpen = place.chatOn && session.detailsOpen;

    const sessionExtras = useSessionDetails(sessionOpen, git.watchKey, session.running);

    const pickPanelView = usePageKeys({
        chat: session.chat,
        chatId: session.chatId,
        chats: lists.chats,
        workspaces: lists.workspaces,
        settings: address.settings,
        chatOn: place.chatOn,
        running: session.running,
        maximized: place.maximized,
        view: place.view,
        viewPlace: place.viewPlace,
        shortcuts: dialogs.shortcuts,
        searching: dialogs.searching,
        setBesideHidden: panels.setBesideHidden,
        setPanelState: panels.setPanelState,
        setListOpen: panels.setListOpen,
        setFooterPop: panels.setFooterPop,
        setSearching: dialogs.setSearching,
        setShortcuts: dialogs.setShortcuts,
        setFindingFile: dialogs.setFindingFile,
        toggleLogs: panels.toggleLogs,
        newChat: actions.newChat,
        openChat: actions.openChat,
        addToast
    });

    const spec = useSpecLink({
        chat: session.chat,
        chatId: session.chatId,
        chats: lists.chats,
        chatOn: place.chatOn,
        running: session.running,
        agentFiles: session.agentFiles,
        sddWorkspace,
        sddShown,
        editorShown: place.editorShown,
        activeTab: pane.activeTab,
        open: editor.open,
        openSpecTab: editor.openSpecTab,
        setNewSpecIn: dialogs.setNewSpecIn,
        addToast
    });

    const stage = useStage({
        chat: session.chat,
        chatOn: place.chatOn,
        running: session.running,
        workspace: sddShown?.key,
        lineTab: spec.link ? spec.lineTab : undefined,
        stageAt: address.stageAt,
        tabsRestored: editor.tabsRestored,
        editorShown: place.editorShown || place.workspaceEditorShown,
        activeTab: pane.activeTab,
        open: editor.open
    });

    /**
     * The repository the footer and the header name the branch of: the one the session's
     * first folder is in (the folder itself or a folder above it), else the
     * first one read. `repos` only ever holds this session's repositories.
     */
    const firstFolder = session.chat?.folders[0] ? pathKey(session.chat.folders[0]) : undefined;
    const branchRepo = (firstFolder ? git.repos.find(repo => firstFolder === pathKey(repo.root) || firstFolder.startsWith(`${pathKey(repo.root)}/`)) : undefined) ?? git.repos[0];
    const branch = branchRepo?.branch;

    return {
        toasts, addToast, closeToast, ...session, ...lists, ...dialogs, ...address, ...panels, ...update, ...editor, ...sideChats, sddWorkspace, sddShown,
        ...actions, ...place, ...git, ...pane, ...recent, logsShown, sessionOpen, sessionExtras, pickPanelView, ...spec, ...stage, branchRepo, branch
    };
}

export default function App() {

    const app = useAppState();

    return (
        <AppContext.Provider value={app}>
            {/*
              * Below 1024px a cover asks for a wider window; below 1280px the page stays 1280 wide and scrolls sideways,
              * so the editor and the chat both fit. The start page alone has neither: it fits the window, and nothing
              * on it hides past the right edge.
              */}
            <AppShell header={<PageHeader />} footer={<PageFooterBar />} minWidth={PAGE_MIN} scrollBelow={app.startPage && !app.startEditorShown ? undefined : PAGE_WIDTH} narrowText={`Eesha Code needs a window at least ${PAGE_MIN} pixels wide. Make the window wider.`}>
                <ViewIcons />
                <NavPanel />
                <WorkArea />
            </AppShell>

            {/* The windows and toasts sit over the page, outside its frame. */}
            <Overlays />
        </AppContext.Provider>
    );
}
