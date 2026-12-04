import React, { useEffect, useMemo, useRef, useState } from "react";

import { AppHeader, AppShell, EditorFile, EditorGap, EditorIconButton, EditorPath, EditorTabs, EditorView, type ExplorerMenuItem, FileExplorer, type FileEntry, HeaderButton, SidePanel } from "../view/ui";
import { API, type FileItem } from "../server/protocol";
import { explorerAddress } from "../shared/explorerAddress";
import { bridge } from "./bridge";
import EeshaLogo from "./EeshaLogo";
import { closeTab, type EditorTab, keepTab, NO_TABS, openTab, showTab, type TabsState } from "./editorTabs";
import { folderIn, foldersDownTo, treeRows } from "./explorerTree";
import { settingsAddress } from "./pageRoute";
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
 * folder, and scrolls to it.
 */

/** One folder's entries - the drives for the top. A `problem` answer is thrown. */
async function listFolder(folder?: string): Promise<FileEntry[]> {

    const answer = await bridge.request<{ entries?: FileItem[] }>(API.explorerFiles, folder ? { path: folder } : {});

    if (!answer.entries)
        throw new Error(answer.problem ?? "Could not list the files.");

    return answer.entries.map(one => ({ name: one.name, relativePath: one.path, isDirectory: one.folder }));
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

/** A file's tab: its path, Find and Copy path, and the file. */
function FileTab({ path }: { path: string }) {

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
            <EditorFile path={path} fetchContent={readFile} colors find findRequest={findRequest} status />
        </EditorView>
    );
}

export default function ExplorerPage({ folder }: { folder?: string }): React.JSX.Element {

    useLook();

    useEffect(() => { document.title = "File explorer - Eesha Code"; }, []);

    const [navWidth, setNavWidth] = useState(NAV_MAX);

    const [top, setTop] = useState<FileEntry[] | undefined>();
    const [problem, setProblem] = useState<string | undefined>();
    const [loaded, setLoaded] = useState<Record<string, FileEntry[]>>({});
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [reading, setReading] = useState<Record<string, boolean>>({});

    const [tabs, setTabs] = useState<TabsState>(NO_TABS);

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

                entries = await listFolder();

            } catch (error) {

                if (!gone)
                    setProblem((error as Error).message);

                return;
            }

            if (gone)
                return;

            setTop(entries);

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

    /** The Refresh button: the drives and every open folder read again. */
    const refresh = () => {

        setProblem(undefined);

        listFolder().then(setTop, (error: Error) => setProblem(error.message));

        for (const [path, open] of Object.entries(expanded))
            if (open)
                listFolder(path).then(
                    entries => setLoaded(current => ({ ...current, [path]: entries })),
                    () => undefined);
    };

    const open = (entry: FileEntry, keep: boolean) =>
        setTabs(current => openTab(current, { title: entry.name, tip: entry.relativePath, what: { kind: "file", path: entry.relativePath } }, keep));

    const menuFor = (entry: FileEntry): ExplorerMenuItem[] => entry.isDirectory
        ? [{ label: "Copy Path", onSelect: () => copy(entry.relativePath) }]
        : [
            { label: "Open", note: "Click", onSelect: () => open(entry, false) },
            { label: "Open and keep the tab", note: "Double-click", onSelect: () => open(entry, true) },
            { label: "Copy Path", line: true, onSelect: () => copy(entry.relativePath) }
        ];

    const active = tabs.tabs.find(tab => tab.id === tabs.active);
    const current = active?.what.kind === "file" ? active.what.path : undefined;

    const note = problem ?? (!top ? "Loading…" : top.length === 0 ? "(empty)" : undefined);

    const header = (
        <AppHeader
            name="Eesha Code"
            href="/"
            hrefTitle="Open the start page"
            logo={<EeshaLogo />}
            end={
                <>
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
                            renderTab={tab => tab.what.kind === "file" ? <FileTab path={tab.what.path} /> : null}
                            onShow={id => setTabs(state => showTab(state, id))}
                            onClose={id => setTabs(state => closeTab(state, id))}
                            onKeep={id => setTabs(state => keepTab(state, id))} />
                    </div>
                </div>
            </div>
        </AppShell>
    );
}
