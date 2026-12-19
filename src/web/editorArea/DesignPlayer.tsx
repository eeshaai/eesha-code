import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { EditorAction, EditorGap, EditorIconButton, EditorPath, EditorView } from "../../view/ui";
import { designName, type DesignPage, type DesignScreen, type FromDesign, type GoWay, pageFile } from "../../shared/design";
import { DesignFrame, type DesignFrameApi } from "./DesignFrame";
import { fitZoom, SCREENS, wholeZoom } from "./designLayout";
import { ScreenPick } from "./DesignPick";

/** One page that was opened. Those before it stay as they were left, so Back finds what was typed. */
interface Layer {
    id: number;
    path: string;

    /** How it came in. Back goes the same way in reverse. */
    how: GoWay;

    /** It is being drawn, comes in, is there, or goes out. */
    state: "waits" | "in" | "there" | "out";
}

/** How many pages back it remembers. */
const LAYERS_MAX = 20;

/** The prototype may be drawn larger than its own size, to fill a full screen. */
const ZOOM_MOST = 1.5;

/**
 * Plays a design as a prototype: one page on its screen, whose links open
 * the next page. Nothing can be picked or changed here.
 */
export function DesignPlayer({ pages, start, screen, onScreen, onClose, say }: {
    pages: readonly DesignPage[];
    start: string;
    screen: DesignScreen;
    onScreen(screen: DesignScreen): void;
    onClose(): void;
    say(text: string): void;
}) {

    const whole = useRef<HTMLDivElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const frames = useRef(new Map<number, DesignFrameApi>());
    const ids = useRef(1);

    const [layers, setLayers] = useState<readonly Layer[]>([{ id: 0, path: start, how: "instant", state: "waits" }]);
    const [room, setRoom] = useState({ width: 0, height: 0 });
    const [full, setFull] = useState(false);

    const top = layers[layers.length - 1]!;
    const size = SCREENS[screen];
    const zoom = wholeZoom(size.width, fitZoom(size, room, ZOOM_MOST));

    useLayoutEffect(() => {

        const el = stage.current;

        if (!el)
            return;

        const measure = () => setRoom({ width: el.offsetWidth, height: el.offsetHeight });
        const watch = new ResizeObserver(measure);

        measure();
        watch.observe(el);

        return () => watch.disconnect();
    }, []);

    useEffect(() => {

        const changed = () => setFull(document.fullscreenElement === whole.current);

        document.addEventListener("fullscreenchange", changed);

        return () => document.removeEventListener("fullscreenchange", changed);
    }, []);

    // Keys go to the page that is there.
    useEffect(() => {

        if (top.state === "there")
            frames.current.get(top.id)?.focus();

    }, [top.id, top.state]);

    const set = (id: number, state: Layer["state"]) => setLayers(all => all.map(one => one.id === id ? { ...one, state } : one));

    const back = () => {

        if (layers.length > 1 && top.state === "there")
            setLayers(top.how === "instant" ? layers.slice(0, -1) : [...layers.slice(0, -1), { ...top, state: "out" }]);
    };

    const said = (layer: Layer, message: FromDesign) => {

        if (message.eesha !== "design.go" || layer.id !== top.id || top.state !== "there")
            return;

        if (message.to === "back")
            return back();

        const page = pages.find(one => pageFile(one.path).toLowerCase() === message.to.toLowerCase());

        if (!page)
            return say(`There is no page "${designName(message.to)}" yet. Ask the AI to make it.`);

        setLayers([...layers.slice(1 - LAYERS_MAX), { id: ids.current++, path: page.path, how: message.how, state: "waits" }]);
    };

    /** A page came in or went out. */
    const moved = (layer: Layer) => {

        if (layer.state === "in")
            set(layer.id, "there");

        else if (layer.state === "out")
            setLayers(all => all.filter(one => one.id !== layer.id));
    };

    const fullScreen = () => {

        if (full)
            void document.exitFullscreen();
        else
            void whole.current?.requestFullscreen().catch(() => say("The browser does not allow full screen here."));
    };

    return (
        <div ref={whole} className="eesha-design-player">
            <EditorView
                head={(
                    <>
                        <EditorIconButton icon="arrow-back" label="Back to the page before" disabled={layers.length < 2} onClick={back} />
                        <EditorIconButton icon="replay" label="Start again" onClick={() => setLayers([{ id: ids.current++, path: start, how: "instant", state: "waits" }])} />
                        <EditorPath parts={[designName(top.path)]} />
                        <EditorGap />
                        <ScreenPick value={screen} full={full} onChange={onScreen} />
                        <EditorIconButton icon={full ? "close-full" : "open-full"} label={full ? "Leave full screen" : "Full screen"} onClick={fullScreen} />
                        <EditorAction icon="stop" title="Back to the canvas" onClick={onClose}>Stop</EditorAction>
                    </>
                )}>
                <div ref={stage} className="eesha-design__stage">
                    <div className={`eesha-design__device eesha-design__device--${screen}`} style={{ width: size.width * zoom, height: size.height * zoom }}>
                        {layers.map((layer, at) => {

                            // The page under one that comes in or goes out still shows.
                            const covered = at < layers.length - 2 || (at === layers.length - 2 && top.state === "there");

                            return (
                                <div
                                    key={layer.id}
                                    className={`eesha-design__layer eesha-design__layer--${layer.state} eesha-design__layer--${layer.how}${covered ? " eesha-design__layer--covered" : ""}`}
                                    onAnimationEnd={() => moved(layer)}>
                                    <DesignFrame
                                        ref={api => {

                                            if (api)
                                                frames.current.set(layer.id, api);

                                            return () => { frames.current.delete(layer.id); };
                                        }}
                                        path={layer.path}
                                        screen={screen}
                                        zoom={zoom}
                                        playing
                                        onSaid={message => said(layer, message)}
                                        onShown={() => set(layer.id, layer.how === "instant" ? "there" : "in")} />
                                </div>
                            );
                        })}
                    </div>
                </div>
            </EditorView>
        </div>
    );
}
