import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FeatureSettings, GeneralSettings, type HookDraft, type HookMomentChoice, HooksSettings, type IconName, Modal, RuntimeSettings, Select, SettingsFrame, SettingsIntro, StorageSettings } from "../view/ui";
import { API, type EditorAreaChoice, SettingsChange, SettingsView, ThemeChoice, WindowChoice } from "../server/protocol";
import { bridge } from "./bridge";
import CommandCheckSettings from "./CommandCheckSettings";
import ConnectorsPage from "./ConnectorsPage";
import EnvironmentSettings from "./EnvironmentSettings";
import MachinesSettings from "./MachinesSettings";
import FolderPicker from "./FolderPicker";
import MemoryPage from "./MemoryPage";
import { goTo, type SettingsSection, settingsAddress } from "./pageRoute";
import { findSettings, settingRows } from "./settingsSearch";
import { shortPath } from "./shortPath";
import { runtimeName } from "../shared/runtimeNames";
import { applyFontSize } from "./theme";
import { WorktreeFolders } from "./WorktreeLine";

/*
 * Settings, in place of the chat. A menu on the left opens one section at
 * a time, each at its own address (pageRoute.ts):
 *
 *   General     the theme, the text size, the working folders (Add a
 *               folder… opens the folder picker), the port (with Pick a
 *               free port), and the whole settings.json text box for
 *               everything else.
 *   Connectors  ConnectorsPage.tsx.
 *   Memory      MemoryPage.tsx: the memory settings, then every saved
 *               memory, to add, edit and delete.
 *   Runtimes    one card per runtime: its program, Set as default,
 *               the Enabled / Disabled switch, and its denied tools. Add a runtime below
 *               them, and Remove on the ones added. Under them, the
 *               runtime and model failed command blocks are checked
 *               with (CommandCheckSettings.tsx).
 *   Hooks       one row per hook in settings.json (when it runs, which
 *               kinds of tool call, the command, the timeout), Add a hook
 *               below them, and Remove on each.
 *   Machines    MachinesSettings.tsx: the other computers a command block
 *               can run on, with Test, Add a machine and Remove.
 *   Environment EnvironmentSettings.tsx: one box per environment
 *               variable of the server, ticked when allowed. Unticked
 *               names go into `env.denied`, and no agent, MCP server or
 *               command Eesha Code starts gets them.
 *   Features   the feature flags that matter here. Hidden: it opens
 *               only at /settings/features?showFF typed by hand, and it
 *               is never in the menu.
 *   Storage     what the trash and old scratch folders hold.
 *
 * A search box over the menu finds a setting in any section
 * (settingsSearch.ts). While something is typed the menu shows the
 * matches; opening one goes to its section, marks its row (the
 * `data-setting` mark on it) in blue and scrolls to it. Moves between
 * sections keep the search, since only the section changes; coming to
 * Settings from elsewhere starts with it empty.
 *
 * The UI library draws it: SettingsFrame for the menu and heading, and
 * GeneralSettings, RuntimeSettings, HooksSettings, FeatureSettings and StorageSettings
 * for the sections; Environment and Machines use the library's table,
 * buttons and inputs.
 * This file asks the server and keeps what is typed.
 *
 * A simple control writes its change at once - a box (the port, a
 * runtime's denied tools) when you leave it or press Enter; the
 * settings.json text box writes on its own Save, right under it. The server checks every change the way the engine reads the file,
 * and refuses one it would fail on.
 */

/** The text size's limits - the same as the server's FONT_SIZE in settings.ts. */
const FONT_DEFAULT = 16;
const FONT_MIN = 11;
const FONT_MAX = 24;

/** How long after the last A+ or A- press the size is saved, in ms. */
const SIZE_SAVE_DELAY = 400;

const THEMES: { value: ThemeChoice; label: string }[] = [
    { value: "dark", label: "Dark" },
    { value: "light", label: "Light" },
    { value: "system", label: "Follow the system" }
];

/** Where Eesha Code's pages open - `eesha.windows`. */
const WINDOWS: { value: WindowChoice; label: string }[] = [
    { value: "app", label: "App window" },
    { value: "tab", label: "Browser tab" }
];

/** Which side of a session its open files take - `eesha.editorArea`. */
const EDITOR_AREAS: { value: EditorAreaChoice; label: string }[] = [
    { value: "right", label: "Right" },
    { value: "center", label: "Center" }
];

type Clearing = "trash" | "scratch";

/** The left menu, top to bottom. */
const SECTIONS: { section: SettingsSection; label: string; icon: IconName }[] = [
    { section: "general", label: "General", icon: "tune" },
    { section: "connectors", label: "Connectors", icon: "link" },
    { section: "memory", label: "Memory", icon: "brain" },
    { section: "runtimes", label: "Runtimes", icon: "bot" },
    { section: "hooks", label: "Hooks", icon: "bolt" },
    { section: "machines", label: "Machines", icon: "server" },
    { section: "environment", label: "Environment", icon: "data-object" },
    { section: "features", label: "Features (Experimental)", icon: "flag" },
    { section: "storage", label: "Storage", icon: "database" }
];

const sectionLabel = (section: SettingsSection): string => SECTIONS.find(one => one.section === section)!.label;

/** Takes the blue mark off every row. */
function clearMarks(): void {

    for (const row of document.querySelectorAll("[data-found]"))
        row.removeAttribute("data-found");
}

/** How long a match opened waits for its row to be drawn, in ms. Connectors checks the az and gh sign-ins first, which takes seconds. */
const MARK_WAIT = 30_000;

/**
 * Marks the row of a setting in blue and scrolls it to the middle. The
 * section may still be loading: then it waits for the row to be drawn,
 * for MARK_WAIT at most. Gives back a function that stops the wait.
 */
function markRow(key: string): () => void {

    const selector = `[data-setting="${CSS.escape(key)}"]`;

    const mark = (): boolean => {

        const row = document.querySelector<HTMLElement>(selector);

        if (!row)
            return false;

        clearMarks();
        row.setAttribute("data-found", "");
        row.scrollIntoView?.({ block: "center" });

        return true;
    };

    if (mark())
        return () => undefined;

    const watch = new MutationObserver(() => { if (mark()) stop(); });
    const timer = setTimeout(() => stop(), MARK_WAIT);

    function stop(): void {

        watch.disconnect();
        clearTimeout(timer);
    }

    watch.observe(document.body, { childList: true, subtree: true });

    return stop;
}

/** When a hook runs, in words. A moment not here is shown by its name. */
const HOOK_WORDS: Record<string, string> = {
    beforeTool: "Before a tool call",
    afterTool: "After a tool call",
    turnEnd: "When a turn ends",
    asked: "When the agent asks you something"
};

/** The moments about one tool call: only these pick the kinds of call (`what`). */
const TOOL_MOMENTS: readonly string[] = ["beforeTool", "afterTool"];

/** A hook's timeout when none is written, and the longest - the same as DEFAULT_HOOK_SECONDS and MOST_HOOK_SECONDS in hooks.ts. */
const HOOK_SECONDS = 30;
const HOOK_MOST_SECONDS = 600;

/**
 * The settings last shown. Coming back to Settings from another page
 * shows these at once, with no "Loading…", while the server is asked
 * again.
 */
let kept: SettingsView | undefined;

export default function SettingsPage({ section }: {

    /** The section the address names. A move to another section changes it in place. */
    section: SettingsSection;
}) {

    const [view, setView] = useState<SettingsView | undefined>(kept);
    const [problem, setProblem] = useState<string | undefined>();
    const [text, setText] = useState(kept?.text ?? "");
    const [textProblem, setTextProblem] = useState<string | undefined>();
    const [port, setPort] = useState(kept ? String(kept.port) : "");
    const [clearing, setClearing] = useState<Clearing | undefined>();
    const [busy, setBusy] = useState(false);

    /** The Add a runtime form, while it is open. */
    const [adding, setAdding] = useState<{ id: string; command: string; args: string } | undefined>();
    const [checking, setChecking] = useState(false);
    const [addProblem, setAddProblem] = useState<string | undefined>();

    /** The runtime the Remove question is about. */
    const [removing, setRemoving] = useState<string | undefined>();

    /** The Add a hook form, while it is open. */
    const [hookDraft, setHookDraft] = useState<HookDraft | undefined>();
    const [hookSaving, setHookSaving] = useState(false);
    const [hookProblem, setHookProblem] = useState<string | undefined>();

    /** The place in the list of the hook the Remove question is about. */
    const [hookRemoving, setHookRemoving] = useState<number | undefined>();

    /** The folder picker for "Add a folder…" under Working folders is open. */
    const [pickingWorking, setPickingWorking] = useState(false);

    /** "Turn off" boxes typed in and not saved yet, by runtime id. */
    const [offDrafts, setOffDrafts] = useState<Record<string, string>>({});

    /** The text box has edits not saved: a control's change does not overwrite them. */
    const dirty = useRef(false);

    const [stale, setStale] = useState(false);

    /** The port in the file when the page last showed it. */
    const savedPort = useRef<number | undefined>(kept?.port);

    /** The text size in the file when the page last showed it. */
    const fileSize = useRef<number | undefined>(kept?.fontSize);

    const show = useCallback((next: SettingsView) => {

        kept = next;
        setView(next);
        fileSize.current = next.fontSize;

        // Only when the saved port changed: a port typed or picked but not
        // saved yet stays in the box while other settings change.
        if (savedPort.current !== next.port) {

            savedPort.current = next.port;
            setPort(String(next.port));
        }

        if (dirty.current)
            setStale(true);
        else
            setText(next.text);
    }, []);

    const send = useCallback(async (route: string, body: Record<string, unknown>): Promise<boolean> => {

        setBusy(true);
        setProblem(undefined);

        try {

            const answer = await bridge.request<SettingsView>(route, body);

            if (answer.problem || !answer.file) {

                setProblem(answer.problem ?? "The server did not answer.");

                return false;
            }

            show(answer);

            return true;

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

            return false;

        } finally {

            setBusy(false);
        }
    }, [show]);

    /**
     * Each section shows the file as it is now, so it is read again when
     * the section changes. With settings already on screen it is read
     * quietly: the controls stay on while it runs, so nothing flickers.
     */
    useEffect(() => {

        setProblem(undefined);

        if (!kept) {

            void send(API.settings, {});

            return;
        }

        void bridge.request<SettingsView>(API.settings, {})
            .then(answer => { if (!answer.problem && answer.file) show(answer); })
            .catch(() => undefined);
    }, [section, send, show]);

    const change = (one: SettingsChange): void => void send(API.settingsChange, one as Record<string, unknown>);

    /*
     * A+ and A-: the page takes the new size at once, and it is saved
     * only when the presses stop. Saving on every press would lock the
     * buttons while it ran, so quick presses would be lost.
     */
    const [pickedSize, setPickedSize] = useState<number | undefined>();
    const sizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const sizeToSave = useRef<number | undefined>(undefined);

    const saveSize = useCallback(async (): Promise<void> => {

        const size = sizeToSave.current;

        sizeTimer.current = undefined;

        if (size === undefined)
            return;

        const saved = await send(API.settingsChange, { fontSize: size });

        // A press while it was saving is saved by its own timer.
        if (sizeToSave.current !== size)
            return;

        sizeToSave.current = undefined;
        setPickedSize(undefined);

        // Refused: the page goes back to the size in the file.
        if (!saved && fileSize.current !== undefined)
            applyFontSize(fileSize.current);
    }, [send]);

    const pickSize = (size: number): void => {

        const next = Math.min(FONT_MAX, Math.max(FONT_MIN, size));

        sizeToSave.current = next;
        setPickedSize(next);
        applyFontSize(next);

        clearTimeout(sizeTimer.current);
        sizeTimer.current = setTimeout(() => void saveSize(), SIZE_SAVE_DELAY);
    };

    // Leaving the page before the timer runs still saves the size.
    useEffect(() => () => {

        if (sizeTimer.current !== undefined) {

            clearTimeout(sizeTimer.current);
            void saveSize();
        }
    }, [saveSize]);

    // What is typed in the search box. A move to another section keeps it: the page stays, only the section changes.
    const [searchText, setSearchText] = useState("");

    /** The match last opened, and its section. */
    const [opened, setOpened] = useState<{ key: string; section: SettingsSection } | undefined>();

    // The row of the match opened is marked once its section is on screen.
    useEffect(() => opened?.section === section ? markRow(opened.key) : undefined, [opened, section]);

    const rows = useMemo(() => settingRows(view), [view]);

    /** Typing starts over: no match opened, and no wait for its row. An empty box takes the mark off the rows. */
    const typeSearch = (next: string): void => {

        setSearchText(next);
        setOpened(undefined);

        if (!next.trim())
            clearMarks();
    };

    /** A match opened: its section opens, if it is not on screen, and its row is marked. */
    const openSetting = (key: string): void => {

        const row = rows.find(one => one.key === key);

        if (!row)
            return;

        setOpened({ key, section: row.section });

        if (row.section !== section)
            goTo(settingsAddress(row.section));
    };

    const saveText = async (): Promise<void> => {

        setBusy(true);
        setTextProblem(undefined);

        try {

            const answer = await bridge.request<SettingsView>(API.settingsSave, { text });

            if (answer.problem || !answer.file) {

                setTextProblem(answer.problem ?? "The server did not answer.");

                return;
            }

            dirty.current = false;
            setStale(false);
            show(answer);

        } finally {

            setBusy(false);
        }
    };

    const revert = (): void => {

        dirty.current = false;
        setStale(false);
        setTextProblem(undefined);
        setText(view?.text ?? "");
    };

    /** Check and add: the server starts the program once, so this can take up to 20 seconds. */
    const addRuntime = async (): Promise<void> => {

        if (!adding)
            return;

        setChecking(true);
        setAddProblem(undefined);

        try {

            const answer = await bridge.request<SettingsView>(API.runtimeAdd, { ...adding });

            if (answer.problem || !answer.file)
                return setAddProblem(answer.problem ?? "The server did not answer.");

            setAdding(undefined);
            show(answer);

        } catch (error) {

            setAddProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setChecking(false);
        }
    };

    const removeRuntime = async (id: string): Promise<void> => {

        setRemoving(undefined);

        await send(API.runtimeRemove, { id });
    };

    /**
     * Sends the Add a hook form. Only what was filled in is sent: no kinds
     * ticked (or a moment with no kinds) means every kind, and an empty
     * timeout means the default. The server checks the hook.
     */
    const addHook = async (): Promise<void> => {

        if (!hookDraft || !view)
            return;

        const timeout = hookDraft.timeout.trim();
        const what = TOOL_MOMENTS.includes(hookDraft.on) ? view.hookKinds.filter(kind => hookDraft.what.includes(kind)) : [];

        setHookSaving(true);
        setHookProblem(undefined);

        try {

            const answer = await bridge.request<SettingsView>(API.hookAdd, {
                on: hookDraft.on,
                run: hookDraft.run,
                ...(what.length ? { what } : {}),
                ...(timeout ? { timeout: Number(timeout) } : {})
            });

            if (answer.problem || !answer.file)
                return setHookProblem(answer.problem ?? "The server did not answer.");

            setHookDraft(undefined);
            show(answer);

        } catch (error) {

            setHookProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setHookSaving(false);
        }
    };

    const removeHook = async (index: number): Promise<void> => {

        setHookRemoving(undefined);

        await send(API.hookRemove, { index, run: view?.hooks[index]?.run });
    };

    /** Fills the Port box with a port nothing uses now. Nothing is saved. */
    const pickFreePort = async (): Promise<void> => {

        setProblem(undefined);

        try {

            const answer = await bridge.request<{ port?: number }>(API.freePort, {});

            if (answer.problem || !answer.port)
                return setProblem(answer.problem ?? "The server gave no port.");

            // Picked is kept: every control on this page saves at once.
            setPort(String(answer.port));
            change({ port: answer.port });

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);
        }
    };

    const clear = async (what: Clearing): Promise<void> => {

        setClearing(undefined);

        await send(what === "trash" ? API.emptyTrash : API.removeScratch, {});
    };

    // Features is never in the menu, not even on its own page: that page
    // opens only with `?showFF` typed by hand (App.tsx).
    const shownSections = SECTIONS.filter(one => one.section !== "features");
    const sections = shownSections.map(one => ({ id: one.section, label: one.label, href: settingsAddress(one.section), icon: one.icon }));
    const title = sectionLabel(section);

    // The search finds only what the menu shows.
    const hits = findSettings(rows, searchText, shownSections.map(one => one.section), sectionLabel).map(one => ({
        key: one.key,
        section: sectionLabel(one.section),
        label: one.label,
        ...(one.match ? { match: one.match } : {}),
        ...(one.note ? { note: one.note } : {}),
        ...(one.mono ? { mono: true } : {})
    }));

    const search = { text: searchText, onText: typeSearch, hits, ...(opened ? { opened: opened.key } : {}), onOpen: openSetting };

    const frame = (body: React.ReactNode) => (
        <SettingsFrame sections={sections} current={section} title={title} search={search}>{body}</SettingsFrame>
    );

    // Connectors keeps its own page, with its own saving.
    if (section === "connectors")
        return frame(<ConnectorsPage />);

    // Memory keeps its own page too, its settings and its memories: they are not in settings.json.
    if (section === "memory")
        return frame(<MemoryPage />);

    if (!view)
        return frame(problem
            ? <p className="ee-settings__problem" role="alert">{problem}</p>
            : <p className="ee-settings__quiet">Loading…</p>);

    // A file the engine cannot read: only the text box can fix it.
    const locked = view.problem !== undefined || busy;

    // A+ and A- stay on while a save runs: their presses are not lost.
    const sizeLocked = view.problem !== undefined;
    const fontSize = pickedSize ?? view.fontSize;

    // One block per runtime: the ones found first, then the ones not
    // found, each in the picker's order. `toggleRuntime` keeps using the
    // picker's order.
    const listed = [...view.runtimes.filter(runtime => runtime.found), ...view.runtimes.filter(runtime => !runtime.found)];

    const toggleRuntime = (id: string): void => {

        const providers = view.runtimes.filter(runtime => runtime.id === id ? !runtime.shown : runtime.shown).map(runtime => runtime.id);

        change({ providers });
    };

    // Tools turned off for a runtime id that is in none of the blocks (one
    // removed from the file, or a typo): shown below them, so they can be
    // seen and cleared.
    const unlistedTools = Object.keys(view.runtimeTools).filter(id => !view.runtimes.some(runtime => runtime.id === id));

    const savedOff = (id: string): string[] => view.runtimeTools[id]?.toolsOff ?? [];
    const offText = (id: string): string => offDrafts[id] ?? savedOff(id).join(", ");
    const offTyped = (id: string): string[] => [...new Set(offText(id).split(",").map(one => one.trim()).filter(Boolean))];
    const offChanged = (id: string): boolean => offTyped(id).join(",") !== savedOff(id).join(",");
    const offBox = (id: string) => ({ text: offText(id), changed: offChanged(id) });

    const saveOff = async (id: string): Promise<void> => {

        if (!offChanged(id))
            return;

        if (await send(API.settingsChange, { runtimeTools: { id, toolsOff: offTyped(id) } }))
            setOffDrafts(drafts => { const next = { ...drafts }; delete next[id]; return next; });
    };

    const portNumber = Number(port);
    const portChanged = port.trim() !== "" && portNumber !== view.port;

    /** The folders picked go after the saved ones; the server drops one already there. Resolves to a problem to show in the picker. */
    const addWorking = async (picked: string[]): Promise<string | undefined> => {

        try {

            const answer = await bridge.request<SettingsView>(API.settingsChange, { workingFolders: [...view.workingFolders, ...picked] });

            if (answer.problem || !answer.file)
                return answer.problem ?? "The server did not answer.";

            setPickingWorking(false);
            show(answer);

            return undefined;

        } catch (error) {

            return `Could not reach the server: ${(error as Error).message}`;
        }
    };

    return frame(
        <>
            {/* Storage clears folders: nothing there is written to settings.json. */}
            <SettingsIntro
                file={section !== "storage" ? view.file : undefined}
                fileShort={shortPath(view.file)}
                {...(section === "general" ? { savedNote: "Every change here is saved at once, except the settings.json box, which has its own Save." } : {})}
                fileProblem={view.problem}
                textBoxHref={section === "general" ? undefined : settingsAddress("general")}
                problem={problem} />

            {section === "general"
                ? (
                    <section className="ee-settings__group">
                        <h2 className="ee-settings__heading">Layout</h2>
                        <div className="ee-settings__row" data-setting="editorArea">
                            <div className="ee-settings__row-text">
                                <span className="ee-settings__row-name">Editor area</span>
                                <span className="ee-settings__row-note">Where files open. The chat takes the other side.</span>
                            </div>
                            <div className="ee-settings__row-control">
                                <Select
                                    aria-label="Editor area"
                                    size="sm"
                                    sort={false}
                                    hideSearch
                                    disabled={busy}
                                    items={EDITOR_AREAS}
                                    labelKey="label"
                                    valueKey="value"
                                    value={view.editorArea}
                                    onChange={side => change({ editorArea: side === "center" ? "center" : "right" })} />
                            </div>
                        </div>
                    </section>
                )
                : null}

            {section === "general"
                ? (
                    <GeneralSettings
                        themes={THEMES}
                        theme={view.theme}
                        onTheme={theme => change({ theme: theme as ThemeChoice })}
                        fontSize={fontSize}
                        fontMin={FONT_MIN}
                        fontMax={FONT_MAX}
                        fontDefault={FONT_DEFAULT}
                        sizeLocked={sizeLocked}
                        onFontSize={pickSize}
                        windowChoices={WINDOWS}
                        windowChoice={view.windows}
                        onWindowChoice={windows => change({ windows: windows as WindowChoice })}
                        port={port}
                        portChanged={portChanged}
                        runningPort={view.runningPort}
                        onPortChange={setPort}
                        onPickFreePort={() => void pickFreePort()}
                        onPortSave={() => change({ port: portNumber })}
                        workingFolders={view.workingFolders}
                        onWorkingFolderAdd={() => setPickingWorking(true)}
                        onWorkingFolderRemove={folder => change({ workingFolders: view.workingFolders.filter(one => one !== folder) })}
                        text={text}
                        textProblem={textProblem}
                        stale={stale}
                        onTextChange={next => { dirty.current = true; setText(next); }}
                        onRevert={revert}
                        onSave={() => void saveText()}
                        locked={locked}
                        busy={busy} />
                )
                : null}

            {section === "general" && pickingWorking
                ? (
                    <Modal show onHide={() => setPickingWorking(false)} className="eesha-wide-modal">
                        <Modal.Header closeButton onClose={() => setPickingWorking(false)}>
                            <Modal.Title>Add working folders</Modal.Title>
                        </Modal.Header>
                        <Modal.Body>
                            <FolderPicker
                                initial={[]}
                                allExtras
                                heading="Folders to add"
                                intro="Pick the folders where you keep your code."
                                submitLabel="Add"
                                onCancel={() => setPickingWorking(false)}
                                onSubmit={addWorking} />
                        </Modal.Body>
                    </Modal>
                )
                : null}

            {section === "runtimes"
                ? (
                    <RuntimeSettings
                        runtimes={listed.map(runtime => ({
                            id: runtime.id,
                            name: runtimeName(runtime.id),
                            own: Boolean(runtime.own),
                            shown: runtime.shown,
                            found: runtime.found,
                            foundShort: runtime.found ? shortPath(runtime.found) : undefined,
                            install: runtime.install,
                            program: runtime.program,
                            // A runtime not on this machine has no use for a
                            // tools box, unless the file already denies some.
                            tools: runtime.found !== undefined || savedOff(runtime.id).length > 0 ? offBox(runtime.id) : undefined
                        }))}
                        shownCount={listed.filter(runtime => runtime.shown).length}
                        defaultRuntime={view.defaultRuntime}
                        unlisted={unlistedTools.map(id => ({ id, ...offBox(id) }))}
                        locked={locked}
                        onSetDefault={id => change({ defaultRuntime: id })}
                        onToggleShown={toggleRuntime}
                        onToolsChange={(id, value) => setOffDrafts(drafts => ({ ...drafts, [id]: value }))}
                        onToolsSave={id => void saveOff(id)}
                        adding={adding}
                        checking={checking}
                        addProblem={addProblem}
                        onAddOpen={() => setAdding({ id: "", command: "", args: "" })}
                        onAddChange={setAdding}
                        onAddCancel={() => { setAdding(undefined); setAddProblem(undefined); }}
                        onAddSubmit={() => void addRuntime()}
                        removing={removing}
                        onRemoveAsk={setRemoving}
                        onRemoveCancel={() => setRemoving(undefined)}
                        onRemoveConfirm={id => void removeRuntime(id)} />
                )
                : null}

            {section === "runtimes"
                ? <CommandCheckSettings view={view} locked={locked} onChange={change} />
                : null}

            {section === "hooks"
                ? (
                    <HooksSettings
                        hooks={view.hooks}
                        moments={view.hookMoments.map((value): HookMomentChoice => ({ value, label: HOOK_WORDS[value] ?? value, tool: TOOL_MOMENTS.includes(value) }))}
                        kinds={view.hookKinds}
                        defaultTimeout={HOOK_SECONDS}
                        maxTimeout={HOOK_MOST_SECONDS}
                        locked={locked}
                        adding={hookDraft}
                        saving={hookSaving}
                        addProblem={hookProblem}
                        onAddOpen={() => setHookDraft({ on: view.hookMoments[0] ?? "", what: [], run: "", timeout: "" })}
                        onAddChange={setHookDraft}
                        onAddCancel={() => { setHookDraft(undefined); setHookProblem(undefined); }}
                        onAddSubmit={() => void addHook()}
                        removing={hookRemoving}
                        onRemoveAsk={setHookRemoving}
                        onRemoveCancel={() => setHookRemoving(undefined)}
                        onRemoveConfirm={index => void removeHook(index)} />
                )
                : null}

            {section === "machines"
                ? <MachinesSettings machines={view.machines} locked={locked} onView={show} />
                : null}

            {section === "environment"
                ? <EnvironmentSettings env={view.env} locked={locked} onChange={(name, allowed) => change({ env: { name, allowed } })} />
                : null}

            {section === "features"
                ? <FeatureSettings flags={view.flags} locked={locked} onFlag={(name, on) => change({ flag: { name, on } })} />
                : null}

            {section === "storage"
                ? (
                    <StorageSettings
                        trash={view.storage.trash}
                        scratch={view.storage.scratch}
                        busy={busy}
                        clearing={clearing}
                        onAsk={setClearing}
                        onCancel={() => setClearing(undefined)}
                        onConfirm={what => void clear(what)} />
                )
                : null}

            {section === "storage" ? <WorktreeFolders /> : null}
        </>
    );
}
