import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { Button, EditorAction, EditorGap, EditorIconButton, EditorPath, EditorView } from "../../view/ui";
import { API } from "../../server/protocol";
import { type DesignEdit, type DesignLook, designName, type DesignPage, type DesignPart, type DesignScreen, type DesignToken, type DesignVersion, type FromDesign, type GoWay, isSystemPath, type LinkSpot, type LooseValue, pageFile, type PartUse, versionName } from "../../shared/design";
import { bridge } from "../bridge";
import { pathKey } from "../fileMarks";
import { DesignFrame, type DesignFrameApi } from "./DesignFrame";
import { arrowPath, layBoards, ROOM, SCREENS, wholeZoom } from "./designLayout";
import { DesignPanel, FIXED, type LooseOnPage } from "./DesignPanel";
import { ALL_SIZES, Pick, ScreenPick } from "./DesignPick";
import { DesignPlayer } from "./DesignPlayer";
import type { TabHelp } from "./shared";

const ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2] as const;
const ZOOM_MOST = ZOOMS[ZOOMS.length - 1]!;

/** The comment box takes the cursor this long after a click: a double-click, which retypes a text, comes before it. */
const FOCUS_MS = 350;

/** One screen on the canvas: a page at a size. */
interface Board {
    key: string;
    path: string;
    screen: DesignScreen;

    /** It is the page as it was in this older version. */
    version?: number | undefined;

    /** Beside the other version of the page, which has it: this one does not. */
    missing?: boolean;
}

/** The choice that shows every page. */
const ALL = "all";

/** The frame that reads a page for the list on the design system's page. */
const checkKey = (path: string) => `check|${path}`;

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

/** The same pages in the same order: nothing to draw again. */
const samePages = (one: readonly DesignPage[], other: readonly DesignPage[]) => JSON.stringify(one) === JSON.stringify(other);

/**
 * The design the AI made, on a canvas: every page of the session, side by
 * side or one at a time, on the screen sizes the person picks, with arrows
 * for the links between them. A click picks a part; the panel beside the
 * canvas then has a comment box, which goes to the AI in this session's
 * chat, and controls that change the part in the file with no AI. A
 * double-click on a text retypes it. Play clicks through the pages as a
 * prototype. An older version can be looked at, put beside what is there
 * now, and brought back. When the session has a design system, it is a page of its
 * own, and a change to a component can go to every page.
 */
export function DesignTab({ path, asked, help }: { path: string; asked?: number | undefined; help: TabHelp }) {

    const stage = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLElement>(null);
    const frames = useRef(new Map<string, DesignFrameApi>());
    const focusLater = useRef<ReturnType<typeof setTimeout>>(undefined);

    /** The middle of what shows, as parts of the whole canvas: it stays in the middle when the zoom changes. */
    const middle = useRef({ x: 0.5, y: 0.5 });
    const arrowHead = useId();

    const [pages, setPages] = useState<readonly DesignPage[]>([{ path }]);

    /** The one page that shows. Nothing: all of them. */
    const [only, setOnly] = useState(asked ? path : undefined);

    /** The size the person picked. Nothing yet: the one the first page is made for. */
    const [chosen, setChosen] = useState<DesignScreen | typeof ALL_SIZES>();
    const [picked, setPicked] = useState<number>();
    const [room, setRoom] = useState({ width: 0, height: 0 });

    const [selected, setSelected] = useState<{ board: string; part: DesignPart }>();
    const [text, setText] = useState("");
    const [undos, setUndos] = useState<Readonly<Record<string, number>>>({});

    /** A change is being taken back. Until the answer is here, which file has the latest change is not known. */
    const [taking, setTaking] = useState(false);
    const [uses, setUses] = useState<readonly PartUse[]>([]);
    const [tokens, setTokens] = useState<readonly DesignToken[]>([]);
    const [everywhere, setEverywhere] = useState(true);

    /** What each page has that is not in the design system. A page that is not here was not looked at yet. */
    const [loose, setLoose] = useState<Readonly<Record<string, readonly LooseValue[]>>>({});

    /** The part to pick when its page is drawn. */
    const goTo = useRef<{ path: string; selector: string }>(undefined);
    const [links, setLinks] = useState<Readonly<Record<string, readonly LinkSpot[]>>>({});

    /** The page the prototype starts at, while it plays. */
    const [playing, setPlaying] = useState<string>();

    const [versions, setVersions] = useState<readonly DesignVersion[]>([]);

    /** The older version that shows, by its number. */
    const [older, setOlder] = useState<number>();
    const [comparing, setComparing] = useState(false);

    // The last version is what the pages are now.
    const newest = versions[versions.length - 1];
    const old = versions.slice(0, -1).find(one => one.n === older);
    const compare = comparing && old !== undefined;

    /** The pages of the version that shows. */
    const all = old ? old.pages : pages;
    const system = all.find(one => isSystemPath(one.path));

    /** The product's own pages. The design system shows only by itself. */
    const real = all.filter(one => one !== system);
    const page = all.find(one => one.path === only) ?? (real.length ? undefined : system);
    const onSystem = page !== undefined && page === system;
    const shown = page ? [page] : real;

    const screens = onSystem ? "desktop" : chosen ?? real[0]?.screen ?? "desktop";
    const everySize = screens === ALL_SIZES;
    const sizes: readonly DesignScreen[] = everySize ? ["desktop", "tablet", "phone"] : [screens];

    // With one size, a page keeps its frame when the size changes.
    const boardOf = (file: string, screen: DesignScreen, version?: number): Board => ({
        key: `${version === undefined ? "" : `v${version}|`}${file}${everySize ? `|${screen}` : ""}`, path: file, screen, version,
        missing: compare && !(version === undefined ? pages : all).some(one => one.path === file)
    });

    /** With a version beside what is there now, also the pages that only one of them has. */
    const listed = compare && !page ? [...real, ...pages.filter(one => !isSystemPath(one.path) && !real.some(other => other.path === one.path))] : shown;
    const boards = listed.flatMap(one => sizes.flatMap(screen => [...(old ? [boardOf(one.path, screen, old.n)] : []), ...(old && !compare ? [] : [boardOf(one.path, screen)])]));
    const laid = layBoards(boards.map(board => SCREENS[board.screen]), room, compare || !everySize ? undefined : sizes.length, picked, compare ? 2 : 1);
    const zoom = laid.zoom;

    const board = boards.find(one => one.key === selected?.board);
    const part = board ? selected?.part : undefined;
    const locked = help.running;
    const flow = shown.length > 1 && !compare;

    // What the listeners need, as it is now.
    const count = pages.filter(one => !isSystemPath(one.path)).length;
    const now = useRef({ selected, zoom, count });
    now.current = { selected, zoom, count };

    const folder = folderOf(path);

    const readPages = useCallback(async () => {

        const answer = await bridge.request<{ pages?: DesignPage[]; parts?: PartUse[]; versions?: DesignVersion[] }>(API.designPages, bridge.viewBody({ path })).catch(() => undefined);
        const next = answer?.pages;

        if (answer?.versions)
            setVersions(answer.versions);

        if (!next?.length)
            return;

        // A new page came: show it beside the others, but never take away a part the person works on.
        if (next.filter(one => !isSystemPath(one.path)).length > now.current.count && now.current.count > 1 && !now.current.selected)
            setOnly(undefined);

        setPages(all => samePages(all, next) ? all : next);
        setUses(answer?.parts ?? []);

        if (!next.some(one => isSystemPath(one.path)))
            setTokens([]);

        // Only the folder counts: the answer is the same for each page in it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [folder]);

    // When the AI is done, one of the pages may be gone.
    useEffect(() => { void readPages(); }, [readPages, locked]);

    useEffect(() => bridge.onPage(message => {

        if ((message.type === "eesha.design" && folderOf(message.path) === folder) || (message.type === "eesha.designKept" && pathKey(message.folder) === pathKey(folder)))
            void readPages();

    }), [folder, readPages]);

    // A link to a page was clicked in the chat.
    useEffect(() => {

        if (asked) {

            setOnly(path);
            setPlaying(undefined);
            setOlder(undefined);
        }
    }, [asked, path]);

    useLayoutEffect(() => {

        const el = stage.current;

        if (!el)
            return;

        const measure = () => setRoom({ width: el.offsetWidth, height: el.offsetHeight });
        const watch = new ResizeObserver(measure);

        measure();
        watch.observe(el);

        // Not React's onWheel: the browser must be kept from zooming the whole page.
        const wheel = (event: WheelEvent) => {

            if (event.ctrlKey) {

                event.preventDefault();
                zoomBy(event.deltaY);
            }
        };

        el.addEventListener("wheel", wheel, { passive: false });

        return () => {

            watch.disconnect();
            el.removeEventListener("wheel", wheel);
        };

        // The stage is a new one each time playing ends.
    }, [playing]);

    useLayoutEffect(() => {

        const el = stage.current;

        if (el) {

            el.scrollLeft = middle.current.x * el.scrollWidth - el.clientWidth / 2;
            el.scrollTop = middle.current.y * el.scrollHeight - el.clientHeight / 2;
        }
    }, [zoom]);

    useEffect(() => () => clearTimeout(focusLater.current), []);

    const zoomBy = (by: number) => setPicked(Math.min(ZOOM_MOST, Math.max(ZOOMS[0], now.current.zoom * Math.exp(-by / 400))));

    /** Draws one page again, on every screen it shows on but `but`. The design system is in every page. */
    const redraw = (file: string, but?: string) => {

        for (const one of boards)
            if (one.version === undefined && (one.path === file || isSystemPath(file)) && one.key !== but)
                frames.current.get(one.key)?.redraw();

        if (onSystem && isSystemPath(file))
            for (const one of real)
                frames.current.get(checkKey(one.path))?.redraw();
    };

    const drop = () => {

        if (selected)
            frames.current.get(selected.board)?.tell({ eesha: "design.drop" });

        setSelected(undefined);
    };

    const save = async (at: Board, { stamp, system: inSystem, ...change }: DesignEdit) => {

        const file = inSystem ? pages.find(one => isSystemPath(one.path))?.path : at.path;

        type Answer = { stamp: string; after: number; by: number; undo: number };

        const answer = await bridge.request<Partial<Answer>>(API.changeDesign, bridge.viewBody({ path: file, stamp, change }))
            .catch((): Partial<Answer> & { problem?: string } => ({ problem: "Could not reach the server, so your change was not saved." }));

        if (answer.stamp === undefined || !file) {

            // What the frame shows is not in the file: draw the file.
            help.say(answer.problem ?? "Your change was not saved.");
            frames.current.get(at.key)?.redraw();
            return;
        }

        setUndos(all => ({ ...all, [file]: answer.undo ?? 0 }));
        frames.current.get(at.key)?.tell({ eesha: "design.saved", stamp: answer.stamp, after: answer.after ?? 0, by: answer.by ?? 0 });
        redraw(file, at.key);
        void readPages();
    };

    const said = (at: Board, message: FromDesign) => {

        // An older version only shows: nothing in it can be picked or changed.
        if (at.version !== undefined && message.eesha !== "design.wheel" && message.eesha !== "design.links")
            return;

        switch (message.eesha) {

            case "design.ready": {

                setUndos(all => ({ ...all, [at.path]: message.undo, ...(system && !isSystemPath(at.path) ? { [system.path]: message.system } : {}) }));

                const asked = goTo.current;

                if (asked?.path === at.path) {

                    goTo.current = undefined;
                    frames.current.get(at.key)?.tell({ eesha: "design.pick", selector: asked.selector });
                }

                return;
            }

            case "design.system":
                return setTokens(all => JSON.stringify(all) === JSON.stringify(message.tokens) ? all : message.tokens);

            case "design.loose":
                return setLoose(all => ({ ...all, [at.path]: message.loose }));

            case "design.stuck":
                return help.say(message.own
                    ? "This one has a look of its own, so a change everywhere would not show on it. Press Reset first, or pick Only here."
                    : "This page has a style of its own for this part, so a change everywhere would not show on it. Pick Only here, or ask for it in a comment.");

            case "design.links":
                return setLinks(all => ({ ...all, [at.key]: message.links }));

            case "design.wheel":
                return zoomBy(message.by);

            case "design.gone":
                return setSelected(one => one?.board === at.key ? undefined : one);

            case "design.typing":
                return clearTimeout(focusLater.current);

            case "design.fixed":
                return help.say(FIXED);

            case "design.edit": {

                const { eesha: _type, ...edit } = message;

                return void save(at, edit);
            }

            case "design.picked": {

                const { eesha: _type, clicked, ...one } = message;

                if (!clicked)
                    return setSelected(before => before?.board === at.key ? { board: at.key, part: one } : before);

                if (selected && selected.board !== at.key)
                    frames.current.get(selected.board)?.tell({ eesha: "design.drop" });

                setSelected({ board: at.key, part: one });
                clearTimeout(focusLater.current);
                focusLater.current = setTimeout(() => panel.current?.querySelector("textarea")?.focus({ preventScroll: true }), FOCUS_MS);
            }
        }
    };

    const tellPart = (message: Parameters<DesignFrameApi["tell"]>[0]) => {

        if (board)
            frames.current.get(board.key)?.tell(message);
    };

    /** Changes the part's look by hand: in the frame at once, then in the file. */
    const restyle = (look: Partial<DesignLook>, set: Record<string, string>) => {

        setSelected(one => one && { ...one, part: { ...one.part, look: { ...one.part.look, ...look } } });
        tellPart({ eesha: "design.style", set, everywhere: onSystem || everywhere || part?.component === part?.shared });
    };

    // The latest change by hand first, in a page that shows or in the design system.
    const undoPath = [...shown, ...(system && !onSystem ? [system] : [])].map(one => one.path).filter(one => undos[one]).sort((a, b) => undos[b]! - undos[a]!)[0];

    const takeBack = async (file: string) => {

        setTaking(true);

        const answer = await bridge.request<{ undo?: number }>(API.undoDesign, bridge.viewBody({ path: file }))
            .catch((): { undo?: number; problem?: string } => ({ problem: "Could not reach the server." }));

        if (answer.problem)
            help.say(answer.problem);

        setUndos(all => ({ ...all, [file]: answer.undo ?? 0 }));
        setTaking(false);
        redraw(file);
        void readPages();
    };

    /** Shows an older version, or what is there now. */
    const showVersion = (n: number | undefined) => {

        drop();
        setOlder(n);
        setComparing(false);
        setPicked(undefined);
    };

    const bringBack = async (version: DesignVersion) => {

        const answer = await bridge.request<{ ok?: true }>(API.bringBackDesign, bridge.viewBody({ path, version: version.n }))
            .catch((): { ok?: true; problem?: string } => ({ problem: "Could not reach the server." }));

        if (!answer.ok)
            return help.say(answer.problem ?? "The version could not be brought back.");

        await readPages();
        showVersion(undefined);

        // In a comparison they were drawn before it came back.
        for (const frame of frames.current.values())
            frame.redraw();

        help.say(`Version ${version.n} is back. What was there before it is kept as a version too.`);
    };

    /** Goes to a part that has a colour or a size of its own. */
    const showLoose = (one: LooseOnPage) => {

        const at = boards.find(other => other.path === one.path);

        if (at)
            return frames.current.get(at.key)?.tell({ eesha: "design.pick", selector: one.selector });

        goTo.current = one;
        showPage(one.path);
    };

    const step = (way: 1 | -1) => setPicked(way > 0 ? ZOOMS.find(one => one > zoom + 0.01) ?? zoom : ZOOMS.filter(one => one < zoom - 0.01).pop() ?? zoom);

    const showPage = (next: string | undefined) => {

        drop();
        setOnly(next);
        setPicked(undefined);
    };

    if (playing)
        return (
            <DesignPlayer
                pages={real}
                start={playing}
                screen={screens === ALL_SIZES ? real[0]?.screen ?? "desktop" : screens}
                onScreen={setChosen}
                onClose={() => setPlaying(undefined)}
                say={help.say} />
        );

    /** One arrow from a screen to each page it leads to. With a part picked, only those of its screen. */
    const arrows = flow
        ? boards.flatMap((from, at) => board && board.key !== from.key ? [] : (links[from.key] ?? [])
            .filter((link, index, all) => all.findIndex(one => one.to.toLowerCase() === link.to.toLowerCase()) === index)
            .flatMap(link => {

                const to = boards.findIndex(one => one.screen === from.screen && one.key !== from.key && pageFile(one.path).toLowerCase() === link.to.toLowerCase());
                const place = laid.places[at]!;
                const drawn = wholeZoom(SCREENS[from.screen].width, zoom);

                return to < 0 ? [] : [{
                    key: `${from.key}>${link.to}`,
                    line: arrowPath({ left: place.left + link.x * drawn, top: place.top + link.y * drawn, width: link.width * drawn, height: link.height * drawn }, laid.places[to]!)
                }];
            }))
        : [];

    const codePath = board?.path ?? (shown.length === 1 ? shown[0]!.path : undefined);

    return (
        <EditorView
            head={(
                <>
                    {all.length > 1
                        ? (
                            <Pick
                                label="Page"
                                value={page?.path ?? (real.length > 1 ? ALL : real[0]!.path)}
                                options={[
                                    ...(system ? [{ value: system.path, text: designName(system.path) }] : []),
                                    ...(real.length > 1 ? [{ value: ALL, text: "All pages" }] : []),
                                    ...real.map(one => ({ value: one.path, text: designName(one.path) }))
                                ]}
                                onChange={next => showPage(next === ALL ? undefined : next)} />
                        )
                        : <EditorPath parts={[designName(all[0]!.path)]} title={all[0]!.path} />}
                    {versions.length > 1
                        ? (
                            <Pick
                                label="Version"
                                value={String((old ?? newest)!.n)}
                                options={versions.map(one => ({ value: String(one.n), text: `${one.n} · ${one === newest ? "Now" : versionName(one)}` })).reverse()}
                                onChange={next => showVersion(Number(next) === newest!.n ? undefined : Number(next))} />
                        )
                        : null}
                    <EditorGap />
                    {onSystem ? null : <ScreenPick all value={screens} onChange={next => { setChosen(next); setPicked(undefined); }} />}
                    <span className="eesha-design-zoom">
                        <Button type="button" size="sm" fill="ghost" variant="secondary" aria-label="Smaller" title="Smaller" disabled={zoom <= ZOOMS[0]} onClick={() => step(-1)}>−</Button>
                        <Button type="button" size="sm" fill="ghost" variant="secondary" title="Fit everything in the tab" onClick={() => setPicked(undefined)}>{`${Math.round(zoom * 100)}%`}</Button>
                        <Button type="button" size="sm" fill="ghost" variant="secondary" aria-label="Larger" title="Larger" disabled={zoom >= ZOOM_MOST} onClick={() => step(1)}>+</Button>
                    </span>
                    {old
                        ? (
                            <>
                                <Button type="button" size="sm" fill="ghost" variant="secondary" aria-pressed={compare} onClick={() => { drop(); setComparing(!comparing); setPicked(undefined); }}>
                                    {compare ? "Stop comparing" : "Compare with now"}
                                </Button>
                                {locked ? null : (
                                    <EditorAction icon="replay" title="Make all pages what they were in this version" onClick={() => void bringBack(old)}>
                                        Bring back
                                    </EditorAction>
                                )}
                            </>
                        )
                        : null}
                    {old ? null : <EditorIconButton icon="undo" label="Undo your last change" disabled={!undoPath || locked || taking} onClick={() => { if (undoPath) void takeBack(undoPath); }} />}
                    {old ? null : <EditorIconButton icon="code" label="Show the code" disabled={!codePath} onClick={() => { if (codePath) help.onOpen({ kind: "file", path: codePath }, true); }} />}
                    {onSystem || old ? null : <EditorAction
                        icon="run"
                        title="Click through the design as a prototype"
                        onClick={() => { drop(); setPlaying(board?.path ?? shown[0]!.path); }}>
                        Play
                    </EditorAction>}
                </>
            )}>
            <div className="eesha-design">
                <div className="eesha-design__body">
                    <div
                        ref={stage}
                        className="eesha-design__stage"
                        onScroll={event => {

                            const el = event.currentTarget;

                            middle.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
                        }}>
                        <div className="eesha-design__canvas" style={{ width: laid.width, height: laid.height }}>
                            {boards.map((one, at) => {

                                const { left, top, width, height } = laid.places[at]!;
                                const name = [
                                    ...(shown.length > 1 ? [designName(one.path)] : []),
                                    ...(compare ? [one.version === undefined ? "Now" : `Version ${one.version}`] : []),
                                    ...(everySize ? [SCREENS[one.screen].text] : [])
                                ].join(" · ");

                                return (
                                    <div key={one.key} className={`eesha-design__board${one.key === board?.key ? " eesha-design__board--on" : ""}`} style={{ left, top, width, height }}>
                                        {boards.length > 1
                                            ? <button type="button" className="eesha-design__name" title={shown.length > 1 ? "Show only this page" : undefined} disabled={shown.length < 2 || !all.some(other => other.path === one.path)} onClick={() => showPage(one.path)}>{name}</button>
                                            : null}
                                        {one.missing ? <p className="eesha-design__missing">{one.version === undefined ? "This page is not there now." : "This page was not there yet."}</p> : <div className="eesha-design__screen">
                                            <DesignFrame
                                                ref={api => {

                                                    if (api)
                                                        frames.current.set(one.key, api);

                                                    return () => { frames.current.delete(one.key); };
                                                }}
                                                path={one.path}
                                                version={one.version}
                                                screen={one.screen}
                                                zoom={wholeZoom(SCREENS[one.screen].width, zoom)}
                                                locked={locked}
                                                links={flow}
                                                check={onSystem && !old}
                                                select={one.key === board?.key ? part?.selector : undefined}
                                                onSaid={message => said(one, message)} />
                                        </div>}
                                    </div>
                                );
                            })}
                            {arrows.length
                                ? (
                                    <svg className="eesha-design__arrows" width={laid.width} height={laid.height} aria-hidden="true">
                                        <defs>
                                            <marker id={arrowHead} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
                                                <path d="M 0 0 L 8 4 L 0 8 z" />
                                            </marker>
                                        </defs>
                                        {arrows.map(arrow => <path key={arrow.key} className="eesha-design__arrow" d={arrow.line} markerEnd={`url(#${arrowHead})`} />)}
                                    </svg>
                                )
                                : null}
                        </div>
                    </div>
                    {onSystem && !old
                        ? (
                            <div className="eesha-design__check" aria-hidden="true">
                                {real.map(one => (
                                    <DesignFrame
                                        key={one.path}
                                        ref={api => {

                                            if (api)
                                                frames.current.set(checkKey(one.path), api);

                                            return () => { frames.current.delete(checkKey(one.path)); };
                                        }}
                                        path={one.path}
                                        screen={one.screen ?? "desktop"}
                                        zoom={1}
                                        check
                                        onSaid={message => {

                                            if (message.eesha === "design.loose")
                                                setLoose(all => ({ ...all, [one.path]: message.loose }));
                                        }} />
                                ))}
                            </div>
                        )
                        : null}
                    <aside ref={panel} className="eesha-design__panel">
                        {old && !part ? <VersionNote version={old} compare={compare} locked={locked} /> : <DesignPanel
                            part={part}
                            pages={pages.filter(one => !isSystemPath(one.path) && one.path !== board?.path)}
                            uses={uses}
                            tokens={tokens}
                            loose={onSystem && tokens.length && pages.every(one => loose[one.path]) ? pages.flatMap(one => loose[one.path]!.map(value => ({ ...value, path: one.path }))) : undefined}
                            onSystem={onSystem}
                            everywhere={everywhere}
                            onEverywhere={setEverywhere}
                            onReset={() => tellPart({ eesha: "design.reset" })}
                            onValue={value => tellPart({ eesha: "design.value", value })}
                            onLoose={showLoose}
                            locked={locked}
                            text={text}
                            onText={setText}
                            onSend={() => {

                                if (!part || !board)
                                    return;

                                help.onDesignComment(board.path, part, text, SCREENS[board.screen].width);
                                drop();
                                setText("");
                            }}
                            onClose={() => { drop(); setText(""); }}
                            onUp={() => tellPart({ eesha: "design.up" })}
                            onStyle={restyle}
                            onLink={(to: string, how: GoWay) => tellPart({ eesha: "design.link", to, how })} />}
                    </aside>
                </div>
            </div>
        </EditorView>
    );
}

/** Beside an older version: what it is, and what can be done with it. */
function VersionNote({ version, compare, locked }: { version: DesignVersion; compare: boolean; locked: boolean }) {

    return (
        <>
            <div className="eesha-design__part">
                <strong>{`Version ${version.n}`}</strong>
                <span>{new Date(version.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
            </div>
            <p className="eesha-design__note">{versionName(version)}</p>
            <p className="eesha-design__note eesha-design__later">
                {compare
                    ? "The older version is on the left of each pair. You can comment on and change the one on the right."
                    : "This is an older version, so it cannot be changed. Bring it back to work on it."}
                {locked ? " The AI is working: you can bring it back when it is done." : ""}
            </p>
        </>
    );
}
