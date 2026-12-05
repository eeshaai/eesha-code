import { useEffect, useRef, useState } from "react";
import { PEEK_CLOSE_MS, PEEK_MS, PeekAt, placePeek } from "../peek";

/*
 * Helpers that more than one part of WaveGraph.tsx uses.
 */

/**
 * The Wave graph tab of the implement phase: the plan's waves top down,
 * an arrow for every wave a wave waits for, starting points side by
 * side in the first row, and the branches below them joining where a
 * wave waits for more than one.
 *
 * It draws and starts; it decides nothing. Whether a card may start is
 * the same answer the Tasks tab's ▶ gets (`face`), and starting it goes
 * through the same hand-over (`start`).
 */

/** How a card looks and whether it can be pressed - the Tasks tab row's own answer. */
export interface CardFace {

    state: "done" | "running" | "queued" | "open" | "waiting";

    /** The line under the title: "done", "can start now". */
    line: string;

    /**
     * The waves it waits for, when it is waiting. The card says
     * "waits for wave 1" itself, so each number can open its own card.
     */
    waits?: number[];

    /** The tooltip: why it can or cannot start. */
    title: string;

    canStart: boolean;
}

/** A "Run till here" button's answer: how many tasks it runs, and why it cannot when it cannot. */
export interface TillFace {

    count: number;

    /** Set when the button is off: a by-hand task on the way, a busy panel, nothing left. */
    why?: string;
}

/** The task's title without markdown marks - a card has one plain line. */
export function plain(text: string): string {

    return text.replace(/[`*_]/g, "");
}

/** What a wave number's card shows: the wave, what it waits for, and its tasks. */
export interface WaveInfo {

    id: number;

    needs: number[];

    tasks: { id: string; text: string; state: CardFace["state"] }[];
}

export const STATE_WORD: Record<CardFace["state"], string> = {
    done: "done",
    running: "running",
    queued: "queued",
    open: "can start",
    waiting: "waiting"
};

/**
 * Opening and closing a popup on the element `host` points at: open
 * after the pointer rests, stay open while it crosses to the popup or is
 * on it, close when it leaves both, and close on any scroll but the
 * popup's own - it is placed once and would point at nothing.
 */
export function usePeek<T extends HTMLElement>() {

    const [peek, setPeek] = useState<PeekAt | undefined>(undefined);

    const host = useRef<T>(null);
    const card = useRef<HTMLSpanElement>(null);
    const timer = useRef<number | undefined>(undefined);
    const closeTimer = useRef<number | undefined>(undefined);

    const cancel = () => {

        window.clearTimeout(timer.current);
        timer.current = undefined;
    };

    const cancelClose = () => {

        window.clearTimeout(closeTimer.current);
        closeTimer.current = undefined;
    };

    useEffect(() => () => { cancel(); cancelClose(); }, []);

    useEffect(() => {

        if (peek === undefined)
            return;

        const scrolled = (event: Event) => {

            if (card.current?.contains(event.target as Node | null))
                return;

            cancel();
            cancelClose();
            setPeek(undefined);
        };

        window.addEventListener("scroll", scrolled, true);

        return () => window.removeEventListener("scroll", scrolled, true);

    }, [peek]);

    const rest = () => {

        cancel();
        cancelClose();

        timer.current = window.setTimeout(() => {

            const box = host.current?.getBoundingClientRect();

            if (box)
                setPeek(placePeek(box));

        }, PEEK_MS);
    };

    const leave = () => {

        cancel();

        if (peek === undefined)
            return;

        cancelClose();
        closeTimer.current = window.setTimeout(() => setPeek(undefined), PEEK_CLOSE_MS);
    };

    /** Shut at once - for a click inside the popup that moves the graph. */
    const close = () => {

        cancel();
        cancelClose();
        setPeek(undefined);
    };

    return { peek, host, card, rest, leave, close, cancelClose };
}

/** One task named in a card's popup, with the files that tie it to the card. */
export interface Tie {

    id: string;

    text: string;

    state: CardFace["state"];

    paths: string[];
}

/** What a task card's popup lists. */
export interface TaskInfo {

    /** The earlier tasks it builds on - they edited a file it edits. */
    buildsOn: Tie[];

    /** The later tasks that build on it. */
    usedBy: Tie[];

    /** Tasks on another branch that edit the same file while it is still to do. */
    clashes: Tie[];
}
