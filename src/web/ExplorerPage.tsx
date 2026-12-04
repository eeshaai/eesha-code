import React, { useEffect, useMemo, useRef, useState } from "react";

import { AppHeader, AppShell, EditorFile, type FileSelection, EditorGap, EditorIconButton, EditorPath, EditorTabs, EditorView, type ExplorerMenuItem, FileExplorer, type FileEntry, HeaderButton, SidePanel } from "../view/ui";
import type { ExplorerState } from "../server/explorerState";
import { API, type FileItem } from "../server/protocol";
import { explorerAddress } from "../shared/explorerAddress";
import { bridge } from "./bridge";
import ChatAboutDialog, { type ChatAboutTarget } from "./ChatAboutDialog";
import EeshaLogo from "./EeshaLogo";
import { closeTab, type EditorTab, keepTab, NO_TABS, openTab, showTab, type TabsState } from "./editorTabs";
import { folderDepth, foldersInOrder, savedOf, tabsOf } from "./explorerSaved";
import { folderIn, foldersDownTo, markedLike, markedWorking, realPath, treeRows } from "./explorerTree";
import { openWindow } from "./openWindow";
import { settingsAddress, workspaceAddress } from "./pageRoute";
import { useWordWrap } from "./wordWrap";
import { NAV_MAX, NAV_MIN, PAGE_MIN, PAGE_WIDTH } from "./sideState";
import { applyFontSize, applyTheme } from "./theme";
import { applyWindows } from "./windowMode";

/*
 * File explorer: a page of its own to look at code, with no session and
 * no workspace (shared/explorerAddress.ts). Files on the left, starting at
 * the drives; the files opened, as tabs, in the middle. It only reads -
 * nothing is made, changed or deleted here, and no agent starts.
 *
 * One click opens a file in the preview tab, a double-click keeps it, as
 * in a session's Files view. `?path=<folder>` opens the tree down to that
 * folder, and scrolls to it. Working folders from the settings page sit
 * at the top after the drives. A folder's menu has Open as workspace.
 *
 * Chat about this (ChatAboutDialog.tsx) is the one way out to an agent:
 * the header button asks about the open file (or the address's folder),
 * and lines picked in a file ask about those lines.
 */

const asEntry = (one: FileItem): FileEntry => ({ name: one.name, relativePath: one.path, isDirectory: one.folder });

/** The top: the drives, then the working folders, marked (explorerTree.ts). A `problem` answer is thrown. */
async function listTop(): Promise<FileEntry[]> {

    const answer = await bridge.request<{ entries?: FileItem[]; working?: FileItem[] }>(API.explorerFiles, {});

    if (!answer.entries)
        throw new Error(answer.problem ?? "Could not list the drives.");

    return [...answer.entries.map(asEntry), ...markedWorking((answer.working ?? []).map(asEntry))];
}

/** One folder's entries, by its path in the tree: with that path's mark. A `problem` answer is thrown. */
async function listFolder(folder: string): Promise<FileEntry[]> {

    const answer = await bridge.request<{ entries?: FileItem[] }>(API.explorerFiles, { path: realPath(folder) });

    if (!answer.entries)
        throw new Error(answer.problem ?? "Could not list the files.");

    return markedLike(folder, answer.entries.map(asEntry));
}

/** Open as workspace: the folder's workspace, made or brought back if needed, opened in a new window. */
async function openAsWorkspace(folder: string): Promise<void> {

    const answer = await bridge.request<{ key?: string }>(API.explorerWorkspace, { path: folder });

    if (!answer.key)
        throw new Error(answer.problem ?? "Could not open the workspace.");

    openWindow(workspaceAddress(answer.key));
}

async function readFile(file: string): Promise<string> {

    const answer = await bridge.request<{ text?: string }>(API.explorerFile, { path: file });

    if (answer.text === undefined)
        throw new Error(answer.problem ?? "Could not read the file.");

    return answer.text;
}

const copy = (text: string) => void navigator.clipboard?.writeText(text);

/** The server's line: the theme and the text size. */
function useLook(): void {

    useEffect(() => {

        const off = bridge.onPage(message => {

            switch (message.type) {

                case "eesha.hello":

                    applyTheme(message.theme);
                    applyFontSize(message.fontSize);

                    return;

                case "eesha.theme":
                    return applyTheme(message.theme);

                case "eesha.fontSize":
                    return applyFontSize(message.fontSize);

                case "eesha.windows":
                    return applyWindows(message.windows);
            }
        });

        bridge.connect();

        return off;

    }, []);
}

/** A file's tab: its path, Find and Copy path, and the file. Picked lines can be asked about. */
function FileTab({ path, onAsk }: { path: string; onAsk: (path: string, lines: FileSelection) => void }) {

    const [wrap, setWrap] = useWordWrap();

    const [findRequest, setFindRequest] = useState(0);

    return (
        <EditorView
            head={(
                <>
                    <EditorPath parts={path.split(/[\\/]/).filter(Boolean)} title={path} />
                    <EditorGap />
                    <EditorIconButton icon="search" label="Find in file (Ctrl+F)" onClick={() => setFindRequest(value => value + 1)} />
                    <EditorIconButton icon="copy" label="Copy path" onClick={() => copy(path)} />
                </>
            )}>
            <EditorFile
                path={path}
                fetchContent={readFile}
                colors
                find
                findRequest={findRequest}
                status
                wrap={wrap}
                onWrap={setWrap}
                onAddSelection={lines => onAsk(path, lines)}
                addSelectionLabel={(start, end) => start === end ? `Ask about line ${start}` : `Ask about lines ${start}–${end}`} />
        </EditorView>
    );
}

export default function ExplorerPage({ folder }: { folder?: string }): React.JSX.Element {

    useLook();

    useEffect(() => { document.title = "File explorer - Eesha Code"; }, []);

    // No browser menu anywhere on this page: a right-click shows only the
    // page's own menus. The page's menus open from their own handlers,
    // which run before this one.
    useEffect(() => {

        const block = (event: MouseEvent) => event.preventDefault();

        document.addEventListener("contextmenu", block);

        return () => document.removeEventListener("contextmenu", block);

    }, []);

    const [navWidth, setNavWidth] = useState(NAV_MAX);

    const [top, setTop] = useState<FileEntry[] | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [loaded, setLoaded] = useState<Record<string, FileEntry[]>>({});
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [reading, setReading] = useState<Record<string, boolean>>({});

    const [tabs, setTabs] = useState<TabsState>(NO_TABS);

    /** What was kept from last time is back: from now on, each change is kept. */
    const [restored, setRestored] = useState(false);

    /** Said once above the tree: files open last time that are not there any more. */
    const [notice, setNotice] = useState<string | undefined>();

    /** The Chat about this popup, while open. */
    const [asking, setAsking] = useState<ChatAboutTarget | undefined>();

    /** The folder the address names, once its folders are open: the tree scrolls to it and focuses it. */
    const [reveal, setReveal] = useState<{ path: string; at: number } | undefined>();

    /** What the tree has read, for the steps that run after a read finishes. */
    const known = useRef(loaded);
    known.current = loaded;

    /** Reads a folder and opens it. Nothing: it could not be read, and stays closed. */
    async function openFolder(path: string): Promise<FileEntry[] | undefined> {

        let entries = known.current[path];

        if (!entries) {

            setReading(current => ({ ...current, [path]: true }));

            try {

                entries = await listFolder(path);

                setLoaded(current => ({ ...current, [path]: entries! }));

            } catch {

                return undefined;

            } finally {

                setReading(current => ({ ...current, [path]: false }));
            }
        }

        setExpanded(current => ({ ...current, [path]: true }));

        return entries;
    }

    // The drives, then the folders down to the one the address names.
    useEffect(() => {

        let gone = false;

        void (async () => {

            let entries: FileEntry[];

            try {

                entries = await listTop();

            } catch (error) {

                if (!gone)
                    setProblem((error as Error).message);

                return;
            }

            if (gone)
                return;

            setTop(entries);

            // The tabs and open folders of last time (explorerSaved.ts),
            // each folder after the ones above it, a level at a time.
            if (!restored) {

                const kept = await bridge.request<{ state?: ExplorerState; gone?: number }>(API.explorerState, {}).catch(() => ({ state: undefined, gone: 0 }));

                if (gone)
                    return;

                if (kept.state) {

                    setTabs(tabsOf(kept.state));

                    if (kept.gone)
                        setNotice(kept.gone === 1 ? "1 file open last time is not there any more." : `${kept.gone} files open last time are not there any more.`);

                    const levels = new Map<number, string[]>();

                    for (const one of foldersInOrder(kept.state.folders)) {

                        const depth = folderDepth(one);

                        levels.set(depth, [...(levels.get(depth) ?? []), one]);
                    }

                    for (const level of levels.values())
                        await Promise.all(level.map(one => openFolder(one)));

                    if (gone)
                        return;
                }

                setRestored(true);
            }

            if (!folder)
                return;

            let reached: string | undefined;

            for (const key of foldersDownTo(folder)) {

                const found = folderIn(entries, key);
                const inside = found ? await openFolder(found.relativePath) : undefined;

                if (gone)
                    return;

                if (!inside)
                    return setProblem(`Could not open ${folder}: no such folder, or it cannot be read.`);

                reached = found!.relativePath;
                entries = inside;
            }

            if (reached)
                setReveal({ path: reached, at: Date.now() });
        })();

        return () => { gone = true; };

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [folder]);

    const rows = useMemo(() => top ? treeRows({ top, loaded, expanded, reading }) : [], [top, loaded, expanded, reading]);

    // Each change to the tabs or the open folders is kept for next time,
    // a moment after the last one.
    useEffect(() => {

        if (!restored)
            return;

        const later = setTimeout(() => void bridge.request(API.saveExplorerState, { state: savedOf(tabs, expanded) }).catch(() => undefined), 400);

        return () => clearTimeout(later);

    }, [tabs, expanded, restored]);

    /** The Refresh button: the drives and every open folder read again. */
    const refresh = () => {

        setProblem(undefined);
        setNotice(undefined);

        listTop().then(setTop, (error: Error) => setProblem(error.message));

        for (const [path, open] of Object.entries(expanded))
            if (open)
                listFolder(path).then(
                    entries => setLoaded(current => ({ ...current, [path]: entries })),
                    () => undefined);
    };

    // A tab is known by the file's path on disk, whichever copy of a folder it was opened from.
    const open = (entry: FileEntry, keep: boolean) => {

        const file = realPath(entry.relativePath);

        setTabs(current => openTab(current, { title: entry.name, tip: file, what: { kind: "file", path: file } }, keep));
    };

    const menuFor = (entry: FileEntry): ExplorerMenuItem[] => entry.isDirectory
        ? [
            { label: "Open as workspace", onSelect: () => void openAsWorkspace(realPath(entry.relativePath)).catch((error: Error) => setProblem(error.message)) },
            { label: "Copy Path", line: true, onSelect: () => copy(realPath(entry.relativePath)) }
        ]
        : [
            { label: "Open", note: "Click", onSelect: () => open(entry, false) },
            { label: "Open and keep the tab", note: "Double-click", onSelect: () => open(entry, true) },
            { label: "Copy Path", line: true, onSelect: () => copy(realPath(entry.relativePath)) }
        ];

    /** A tab's right-click menu, on the tab row and in Open tabs: Copy path. */
    const tabMenu = (id: string): { label: string; onSelect: () => void }[] => {

        const what = tabs.tabs.find(tab => tab.id === id)?.what;

        return what?.kind === "file" ? [{ label: "Copy Path", onSelect: () => copy(what.path) }] : [];
    };

    const active = tabs.tabs.find(tab => tab.id === tabs.active);
    const current = active?.what.kind === "file" ? active.what.path : undefined;

    const note = problem ?? notice ?? (!top ? "Loading…" : top.length === 0 ? "(empty)" : undefined);

    const header = (
        <AppHeader
            name="Eesha Code"
            href="/"
            hrefTitle="Open the start page"
            logo={<EeshaLogo />}
            end={
                <>
                    <HeaderButton
                        label="Chat about this"
                        title={current ? "Chat about this file: a new session in this repository's workspace" : folder ? "Chat about this folder: a new session in its repository's workspace" : "Open a file first"}
                        icon="chat-new"
                        disabled={!current && !folder}
                        onClick={() => setAsking(current ? { path: current, isFile: true } : folder ? { path: folder, isFile: false } : undefined)} />
                    <HeaderButton label="File explorer: read only, no session" href={explorerAddress()} current icon="folder-open" />
                    <HeaderButton label="Settings" href={settingsAddress()} icon="settings" />
                </>
            } />
    );

    return (
        <AppShell header={header} minWidth={PAGE_MIN} scrollBelow={PAGE_WIDTH} narrowText={`Eesha Code needs a window at least ${PAGE_MIN} pixels wide. Make the window wider.`}>

            <SidePanel width={navWidth} min={NAV_MIN} max={NAV_MAX} edge="right" label="Width of the files list" className="eesha-nav-panel" onWidth={setNavWidth}>
                <div className="eesha-views">
                    <FileExplorer
                        rows={rows}
                        current={current}
                        note={note}
                        onRefresh={refresh}
                        onCollapseAll={() => setExpanded({})}
                        editors={tabs.tabs.map((tab: EditorTab) => ({ id: tab.id, title: tab.title, tip: tab.tip, kind: "file", preview: tab.preview }))}
                        activeEditor={tabs.active}
                        onShowEditor={id => setTabs(state => showTab(state, id))}
                        onKeepEditor={id => setTabs(state => keepTab(state, id))}
                        onCloseEditor={id => setTabs(state => closeTab(state, id))}
                        editorMenuFor={tabMenu}
                        onOpenFile={open}
                        onFolder={(path, on) => on ? void openFolder(path) : setExpanded(state => ({ ...state, [path]: false }))}
                        menuFor={menuFor}
                        reveal={reveal} />
                </div>
            </SidePanel>

            <div className="eesha-work">
                <div className="eesha-stage">
                    <div className="eesha-editor-column">
                        <EditorTabs
                            tabs={tabs.tabs}
                            active={tabs.active}
                            emptyText="Open a file from the list on the left. Nothing here can be changed."
                            renderTab={tab => tab.what.kind === "file" ? <FileTab path={tab.what.path} onAsk={(path, lines) => setAsking({ path, isFile: true, lines })} /> : null}
                            onShow={id => setTabs(state => showTab(state, id))}
                            onClose={id => setTabs(state => closeTab(state, id))}
                            onKeep={id => setTabs(state => keepTab(state, id))}
                            menuFor={tab => tabMenu(tab.id)} />
                    </div>
                </div>
            </div>

            {asking ? <ChatAboutDialog target={asking} onClose={() => setAsking(undefined)} /> : null}
        </AppShell>
    );
}
