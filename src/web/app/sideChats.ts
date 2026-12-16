import { useCallback, useRef, useState } from "react";

import { API, type SideChatRow, type SideChatsView } from "../../server/protocol";
import { sideOf, type SideSpot } from "../../view/chatView/sideMarks";
import { bridge } from "../bridge";
import type { usePanels } from "./panels";

/*
 * The session's side chats: which one the drawer's Side chat tab shows,
 * and opening and deleting one (docs/phase-2/7-side-chat.md).
 */

/** How long a start of a message the tab's line shows. The line cuts it to its own width too. */
const TEXT_SHOWN = 200;

export function useSideChats(sides: SideChatsView | undefined, setSides: (change: (now: SideChatsView | undefined) => SideChatsView | undefined) => void, panels: ReturnType<typeof usePanels>) {

    const { panelState, setPanelState } = panels;

    /** Being made now, or could not be made: what the tab says in place of a chat. */
    const [sideWait, setSideWait] = useState<{ text: string; problem?: string } | undefined>();

    /** Counts the clicks, so a slow answer does not take the tab from a later click. */
    const asked = useRef(0);

    const chats = sides?.chats ?? [];

    /** The one the tab shows: the one picked last, else the newest message's. */
    const sideShown: SideChatRow | undefined = sideWait ? undefined : chats.find(one => one.chatId === panelState.side) ?? chats.at(-1);

    /** The Side chat tab is open. */
    const sideTab = panelState.drawer === "side";

    const showSide = useCallback((chatId: string) => {

        asked.current++;
        setSideWait(undefined);
        setPanelState(now => ({ ...now, drawer: "side", side: chatId }));

    }, [setPanelState]);

    /** A message's fork icon: its side chat shows, made first when it has none. The one shown already: the drawer closes. */
    const pickSide = async (spot: SideSpot): Promise<void> => {

        const has = sideOf(chats, spot);

        if (has && sideTab && has.chatId === sideShown?.chatId)
            return setPanelState(({ drawer: _closed, ...rest }) => rest);

        if (has)
            return showSide(has.chatId);

        const turn = ++asked.current;
        const text = spot.text.replace(/\s+/g, " ").trim().slice(0, TEXT_SHOWN);
        const row = { index: spot.index, ...(spot.part !== undefined ? { part: spot.part } : {}), text, at: spot.at };

        setSideWait({ text });
        setPanelState(now => ({ ...now, drawer: "side" }));

        let made: { chatId?: string; problem?: string };

        try {

            made = await bridge.request<{ chatId?: string }>(API.sideOpen, {
                view: bridge.view, prompt: { index: spot.index, text: spot.prompt },
                ...(spot.part !== undefined ? { part: spot.part } : {}),
                text, at: spot.at
            });

        } catch {

            made = { problem: "The server did not answer." };
        }

        const { chatId } = made;

        // In the list now: the server's own list comes a moment later.
        if (chatId)
            setSides(now => now && !now.chats.some(one => one.chatId === chatId) ? { ...now, chats: [...now.chats, { chatId, ...row }] } : now);

        // Another one was picked meanwhile.
        if (asked.current !== turn)
            return;

        if (!chatId)
            return setSideWait({ text, problem: made.problem ?? "The side chat could not be made." });

        setSideWait(undefined);
        setPanelState(now => ({ ...now, side: chatId }));
    };

    /** The bin: deletes one side chat. The last one gone: the drawer closes. Gives back why it could not. */
    const deleteSide = async (chatId: string): Promise<string | undefined> => {

        let problem: string | undefined;

        try {

            problem = (await bridge.request(API.sideDelete, { view: bridge.view, chatId })).problem;

        } catch {

            problem = "The server did not answer.";
        }

        if (problem)
            return problem;

        setSides(now => now && { ...now, chats: now.chats.filter(one => one.chatId !== chatId) });

        if (!chats.some(one => one.chatId !== chatId))
            setPanelState(now => now.drawer === "side" ? (({ drawer: _closed, ...rest }) => rest)(now) : now);

        return undefined;
    };

    /** What the thread needs for its fork icons. */
    const threadSides = sides && {
        ...sides,
        ...(sideTab && sideShown ? { shown: sideShown.chatId } : {}),
        onPick: (spot: SideSpot) => void pickSide(spot)
    };

    return { sideShown, sideTab, sideWait, showSide, deleteSide, threadSides };
}
