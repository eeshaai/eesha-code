import React, { useEffect, useMemo, useState } from "react";

import { sessionsText, startAgo, waitingHeading } from "../view/start/startText";
import { StartPage as LibraryStartPage, type StartSession, type StartSpec } from "../view/ui";
import { API, type ChatRow, folderKey, newestAt, type RecentSpecsView, type Workspace, workspaceKey } from "../server/protocol";
import { bridge } from "./bridge";
import type { Aliases } from "./chatGroups";
import { specHref } from "./chatGroups";
import { chatAddress, workspaceAddress } from "./pageRoute";
import { type StartPickBody, useStartPicks } from "./startPicks";
import { chatFolder, chatPlace, chatTip, defaultsText, recentList, startFolders, stateWord, waitingChats } from "./startView";
import { RECENT_SPECS_COUNT, startSpecFacts } from "./workspaceView";

export type { StartPickBody } from "./startPicks";

/*
 * The start page: the page at `/` when no session is open. Top to
 * bottom: the sessions waiting for an answer, a box to start a session,
 * then recent specs and recent sessions side by side, and the workspaces
 * below them. Without the SDD module there are no specs, and recent
 * sessions and workspaces are side by side.
 *
 * No cards under the box: each one only said again what the page already
 * shows. The newest session is the first row of Recent sessions, "All
 * sessions" opens the search (so does the header), and Add workspace is
 * on the Workspaces heading. A workspace's name opens its page.
 *
 * The UI library's StartPage draws it. This file picks what goes on it
 * (startView.ts), words the times and counts (view/start/startText.ts),
 * and keeps the box's folder, text and picks (startPicks.ts). It reads
 * the recent specs of every workspace from the server, again whenever a
 * spec changes. It moves the times on every minute.
 *
 * Every link to a session is a plain link: opening a session loads no
 * page (`followLinks` in pageRoute.ts).
 */

export interface StartPageProps {

    /** Every session from the server. */
    chats: readonly ChatRow[];

    /** False until the first list came from the server. */
    loaded: boolean;

    /** Names given to folders. */
    aliases: Aliases;

    /** The workspaces, with their runtime and model. */
    workspaces: readonly Workspace[];

    /**
     * The workspace the header shows. The box starts on it, so a session
     * started here goes where the header says. Nothing: "No workspace".
     */
    headerWorkspace?: Workspace;

    /**
     * Makes a new session in this folder (none: no folder), opens it, and
     * sends `text` there once it is drawn. `pick`: what the box's pickers
     * changed - nothing when they still show the defaults. `workspace`:
     * the header's workspace's key, when the box still shows its folder.
     */
    onStart(folder: string | undefined, text: string, pick?: StartPickBody, workspace?: string): void;

    /** Opens the search window. */
    onSearch(): void;

    /** Opens the "add a workspace" window. */
    onAddFolder(): void;
}

/** The value of "No folder" in the folder picker. */
const NO_FOLDER_VALUE = "";

/** The time now, again every minute, so "5m" moves on. */
export function useNow(): number {

    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {

        const timer = window.setInterval(() => setNow(Date.now()), 60_000);

        return () => window.clearInterval(timer);
    }, []);

    return now;
}

/**
 * The recent specs of every workspace, read again whenever a spec or a
 * workspace changes. Undefined until the first list came.
 */
function useRecentSpecs(workspaces: readonly Workspace[]): { specs?: RecentSpecsView; problem?: string } {

    const [specs, setSpecs] = useState<RecentSpecsView | undefined>();
    const [problem, setProblem] = useState<string | undefined>();

    // Archiving a workspace, or changing its folders, changes whose specs show.
    const shape = workspaces.map(one => `${workspaceKey(one)}|${one.archived === true}|${one.folders.join(",")}`).join("\n");

    useEffect(() => {

        let live = true;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const read = () => void bridge.request<RecentSpecsView & { problem?: string }>(API.sddRecent, { count: RECENT_SPECS_COUNT })
            .then(answer => {

                if (!live)
                    return;

                if (answer.problem || !Array.isArray(answer.specs))
                    return setProblem(answer.problem ?? "The server sent no list.");

                setProblem(undefined);
                setSpecs(answer);
            })
            .catch(() => undefined);

        read();

        // A phase writing its document says so many times in a row: read once.
        const off = bridge.onPage(message => {

            if (message.type === "eesha.specsChanged" || message.type === "eesha.hello") {

                clearTimeout(timer);
                timer = setTimeout(read, 300);
            }
        });

        return () => { live = false; clearTimeout(timer); off(); };

    }, [shape]);

    return { specs, problem };
}

export default function StartPage({ chats, loaded, aliases, workspaces, headerWorkspace, onStart, onSearch, onAddFolder }: StartPageProps): React.JSX.Element {

    const now = useNow();
    const recentSpecs = useRecentSpecs(workspaces);
    const waiting = useMemo(() => waitingChats(chats), [chats]);
    const recent = useMemo(() => recentList(chats), [chats]);
    const folders = useMemo(() => startFolders(chats, workspaces), [chats, workspaces]);

    // The header's workspace by its main folder, the way the picker lists it.
    const headerFolder = headerWorkspace?.folders[0];

    // Null until a folder is picked by hand: the box follows the header.
    const [picked, setPicked] = useState<string | null>(null);
    const [text, setText] = useState("");

    const folder = picked ?? headerFolder ?? NO_FOLDER_VALUE;
    const isHeader = headerWorkspace !== undefined && folder === headerFolder;
    const defaults = defaultsText(folder || undefined, workspaces);

    // The header's folder is in the picker even when it is not in the list (an archived workspace).
    const choices = useMemo(() => {

        // One folder can be spelled two ways (`C:\api`, `c:/api`): the
        // header's folder keeps its own spelling, so the picker can show it.
        const headerKey = headerFolder ? folderKey(headerFolder) : undefined;

        const list = folders.map(one => folderKey(one.path) === headerKey
            ? { path: headerFolder!, label: headerWorkspace?.name ?? one.label }
            : { path: one.path, label: one.label });

        if (headerFolder && !list.some(one => one.path === headerFolder))
            list.unshift({ path: headerFolder, label: headerWorkspace?.name ?? chatFolder({ folders: [headerFolder] }, aliases) });

        return list;
    }, [folders, headerFolder, headerWorkspace, aliases]);

    // The pickers: runtime, model and Permissions level, as in a
    // session's compose box. Each shows the workspace's saved runtime and
    // model, else the server's runtime, until picked.
    const picks = useStartPicks(isHeader ? headerWorkspace : folder ? newestAt(workspaces, folder) : undefined);

    const start = () => onStart(folder || undefined, text, picks.pickBody(), isHeader ? workspaceKey(headerWorkspace!) : undefined);

    const toSession = (chat: ChatRow): StartSession => ({
        id: chat.chatId,
        title: chat.title,
        href: chatAddress(chat.chatId),
        folder: chatPlace(chat, workspaces),
        ago: startAgo(chat.at, now),
        state: stateWord(chat),
        waitingText: chat.waiting,
        tip: chatTip(chat)
    });

    // A workspace's name opens its page: the newest workspace on that folder, the one a + starts in.
    const folderHref = (path: string): string | undefined => {

        const found = newestAt(workspaces, path);

        return found ? workspaceAddress(workspaceKey(found)) : undefined;
    };

    const specRows: StartSpec[] = (recentSpecs.specs?.specs ?? []).map(one => ({
        id: `${one.workspace}|${one.folder ? folderKey(one.folder) : ""}|${one.name}`,
        name: one.name,
        href: specHref(chats, one.workspace, one.name, one.folder),
        facts: startSpecFacts(one, workspaces),
        ago: one.modified !== undefined ? startAgo(one.modified, now) : "",
        state: one.waiting ? "waiting" : one.working ? "working" : undefined,
        ...(one.folder ? { tip: `In ${one.folder}` } : {})
    }));

    return (
        <LibraryStartPage
            waiting={waiting.map(toSession)}
            waitingHeading={waitingHeading(waiting.length)}
            recent={recent.map(toSession)}
            cards={false}
            folders={folders.map(one => {
                const href = folderHref(one.path);
                return { path: one.path, label: one.label, countText: sessionsText(one.count), ...(href ? { href } : {}) };
            })}
            specs={{
                rows: specRows,
                loaded: recentSpecs.specs !== undefined,
                ...(recentSpecs.problem ? { problem: recentSpecs.problem } : {}),
                emptyText: "No specs yet. Open a workspace to make one."
            }}
            loaded={loaded}
            folderChoices={choices}
            folder={folder}
            onFolderChange={setPicked}
            defaultsNote={defaults && !picks.ready ? defaults : undefined}
            text={text}
            onTextChange={setText}
            providerParts={picks.parts}
            permission={picks.permission}
            onStart={start}
            onStartIn={path => onStart(path, "")}
            onSearch={onSearch}
            onAddFolder={onAddFolder}
            addFolderTitle="Add workspace"
            noFolderLabel="No workspace"
            addFolderNote="Name it and pick its folders"
            foldersHeading="WORKSPACES"
            noFoldersText="No workspaces yet."
            testId="eesha-start"
        />
    );
}
