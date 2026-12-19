import { API, GitStatus } from "../../server/protocol";
import { designComment } from "../../shared/design";
import { bridge } from "../bridge";
import EditorArea, { type EditorHelp } from "../EditorArea";
import { tabNames } from "../diffTabs";
import { runGitAction } from "../gitRequest";
import { closeTab, keepTab, showTab, tabId } from "../editorTabs";
import { pathKey, pathParts } from "../fileMarks";
import { linesForMessage } from "../pickedLines";
import { useApp } from "./context";
import { AgentDrawer } from "./AgentDrawer";
import { fileName, gitWhere } from "./helpers";

/*
 * The editor's column, and what its tabs need from the page.
 */

/** What the tabs need from the page (EditorArea.tsx). */
function useEditorHelp(): EditorHelp {

    const { chat, sddWorkspace, marks, agentFiles, turnMessages, diffLayout, setDiffLayout, ignoreSpace, setIgnoreSpace, blame, setBlame, repos, setRepos, addToast, askedAgentDiffs, open, agentDiffs, attach, replaceTurnTab, chatOn, prompts, chats, chatId, watched, specPicks } = useApp();

    return {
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
        // Sent as if typed. While a question waits, the chat takes no
        // message: the comment waits in the message box.
        onDesignComment: (file, part, comment, width) => {
            const waits = prompts.length > 0 || chats.find(row => row.chatId === chatId)?.waiting !== undefined;
            bridge.toView({ type: waits ? "addText" : "sendText", text: designComment(file, part, comment, width) });
            addToast(waits ? "A question waits in the chat, so the comment is in the message box." : "The comment is sent to the chat.");
        },
        say: text => addToast(text),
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
}

/**
 * The editor's column, between the panel on the left and the agent pane
 * (or a spec's pane on a workspace page). Nothing beside it on the start
 * page. A session's drawer opens at its foot.
 */
export function EditorColumn({ beside }: { beside?: string }) {

    const { tabs, setTabs, chatOn, running, workspaceWorking, setEditorHidden, besideHidden, setBesideHidden, editorShown } = useApp();
    const editorHelp = useEditorHelp();

    return (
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
            {editorShown ? <AgentDrawer /> : null}
        </div>
    );
}
