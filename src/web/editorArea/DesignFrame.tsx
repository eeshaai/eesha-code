import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

import { API } from "../../server/protocol";
import { designName, type DesignScreen, type FromDesign, isSystemPath, pageFile, readFromDesign, SYSTEM_FILE, type ToDesign } from "../../shared/design";
import { bridge } from "../bridge";
import { pathKey } from "../fileMarks";
import { SCREENS } from "./designLayout";

export interface DesignFrameApi {

    tell(message: ToDesign): void;

    /** Draws the file again. The old picture stays until the new one is there. */
    redraw(): void;

    /** Keys go to the design. */
    focus(): void;
}

interface DesignFrameProps {

    ref?: Ref<DesignFrameApi>;
    path: string;

    /** The older version of the page to show. Nothing: as it is now. */
    version?: number | undefined;
    screen: DesignScreen;
    zoom: number;
    playing?: boolean;
    locked?: boolean;

    /** Tell which linked parts show. */
    links?: boolean;

    /** Tell what is not in the design system. */
    check?: boolean;

    /** The picked part, picked again each time the design is drawn again. */
    select?: string | undefined;

    onSaid(said: FromDesign): void;

    /** The design shows for the first time. */
    onShown?(): void;
}

/** A design that leaves its own page this soon after it was drawn does it by itself: drawn again, it would go on for ever. */
const LEFT_BY_ITSELF_MS = 2000;

/**
 * One page of a design, in a frame of its own: it passes on what the
 * script in it says, and tells the script how the design is shown. Drawn
 * again each time the AI changes the file.
 *
 * The frame has no `allow-same-origin`: the design cannot reach this page
 * or the server (see DESIGN_POLICY in server/artifacts.ts).
 */
export function DesignFrame({ ref, path, version, screen, zoom, playing = false, locked = false, links = false, check = false, select, onSaid, onShown }: DesignFrameProps) {

    /** The frame that shows, and after it the one that is being drawn. Each has a number of its own, so Back never steps through old ones. */
    const [frames, setFrames] = useState(() => [Date.now()]);

    const elements = useRef(new Map<number, HTMLIFrameElement>());
    const loads = useRef(new Map<number, number>());

    /** The frame whose words count. */
    const current = useRef<number>(undefined);
    const scroll = useRef({ x: 0, y: 0 });

    const size = SCREENS[screen];
    const touch = screen !== "desktop";
    const still = version !== undefined;

    const now = useRef({ select, onSaid, onShown, state: { playing, locked, still, links, check, touch, zoom } });
    now.current = { select, onSaid, onShown, state: { playing, locked, still, links, check, touch, zoom } };

    const tell = useCallback((message: ToDesign) => {

        if (current.current !== undefined)
            elements.current.get(current.current)?.contentWindow?.postMessage(message, "*");
    }, []);

    const redraw = useCallback(() => setFrames(all => [all[0]!, Math.max(Date.now(), all[all.length - 1]! + 1)]), []);

    useImperativeHandle(ref, () => ({
        tell,
        redraw,
        focus: () => { if (current.current !== undefined) elements.current.get(current.current)?.focus(); }
    }), [tell, redraw]);

    /** A frame is drawn: it takes the place of the one before. */
    const show = useCallback((id: number) => {

        const first = current.current === undefined;

        current.current = id;
        setFrames(all => all.filter(one => one >= id));

        if (first)
            now.current.onShown?.();
    }, []);

    useEffect(() => bridge.onPage(message => {

        // The design system beside it is in it too.
        if (message.type === "eesha.design" && !still
            && (pathKey(message.path) === pathKey(path) || isSystemPath(message.path) && pathKey(message.path) === pathKey(path.slice(0, -pageFile(path).length) + SYSTEM_FILE)))
            redraw();

    }), [path, still, redraw]);

    useEffect(() => {

        const onMessage = (event: MessageEvent) => {

            const id = [...elements.current].find(([, element]) => element.contentWindow === event.source)?.[0];
            const said = id === undefined ? undefined : readFromDesign(event.data);

            if (id === undefined || !said)
                return;

            if (said.eesha === "design.ready") {

                if (id < (current.current ?? 0))
                    return;

                show(id);
                tell({ eesha: "design.state", ...now.current.state, scroll: scroll.current, ...(now.current.select ? { select: now.current.select } : {}) });
            }

            if (id !== current.current)
                return;

            if (said.eesha === "design.scroll")
                scroll.current = { x: said.x, y: said.y };

            now.current.onSaid(said);
        };

        window.addEventListener("message", onMessage);

        return () => window.removeEventListener("message", onMessage);

    }, [show, tell]);

    useEffect(() => { tell({ eesha: "design.state", playing, locked, still, links, check, touch, zoom }); }, [tell, playing, locked, still, links, check, touch, zoom]);

    const loaded = (id: number) => {

        const count = (loads.current.get(id) ?? 0) + 1;

        loads.current.set(id, count);

        // A page so broken that our script in it never ran still has to show.
        if (count === 1 && id > (current.current ?? 0))
            show(id);

        // The design went somewhere else by itself, and nothing is there.
        if (count > 1 && Date.now() - id > LEFT_BY_ITSELF_MS)
            redraw();
    };

    return frames.map((id, at) => (
        <iframe
            key={id}
            ref={element => {

                if (element)
                    elements.current.set(id, element);

                return () => { elements.current.delete(id); };
            }}
            className={`eesha-design__frame${at ? " eesha-design__frame--next" : ""}`}
            title={designName(path)}
            style={{ width: size.width, height: size.height, zoom }}
            src={`${API.design}?${new URLSearchParams({ path, at: String(id), ...(version === undefined ? {} : { version: String(version) }) })}`}
            sandbox="allow-scripts allow-forms"
            onLoad={() => loaded(id)} />
    ));
}
