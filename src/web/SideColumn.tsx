import React, { useEffect, useState } from "react";

import ChatPane from "../view/chat/ChatPane";
import { PopoverDefaults } from "../view/ui";
import { bridge } from "./bridge";
import { applyFontSize, applyTheme } from "./theme";
import { applyWindows } from "./windowMode";

/*
 * One side chat with nothing around it - what the drawer's Side chat tab
 * shows in its frame (app/SideChatTab.tsx). The address is
 * `/?chat=<id>&column=side`.
 *
 * It is the same chat pane a session's page shows, on its own line to
 * the server. It has the message box and the model picker, and nothing
 * that would change the session: see ChatPane's `aside`. A file link
 * clicked here opens as a tab of the session's page.
 */

/** How long a notice from the server stays. */
const NOTE_MS = 8000;

export default function SideColumn(): React.JSX.Element {

    /** Why the chat cannot be shown: it is not there, or another browser tab took it. */
    const [gone, setGone] = useState<string | undefined>();

    const [note, setNote] = useState<string | undefined>();

    useEffect(() => {

        let timer: ReturnType<typeof setTimeout> | undefined;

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

                case "eesha.unknownChat":
                    return setGone("This side chat is not here any more.");

                case "eesha.moved":
                    return setGone("This side chat is open in another browser tab now.");

                case "eesha.note":

                    setNote(message.text);

                    clearTimeout(timer);
                    timer = setTimeout(() => setNote(undefined), NOTE_MS);

                    return;
            }
        });

        bridge.connect();

        return () => { off(); clearTimeout(timer); };

    }, []);

    if (gone)
        return <div className="evals-column"><p className="evals-column__gone">{gone}</p></div>;

    return (
        <div className="evals-column">
            {note ? <div className="evals-column__note" role="status">{note}</div> : null}
            <PopoverDefaults compactBelow={false}>
                <ChatPane emptyText="Ask about the session up to this message. The main chat does not see it." side={{}} aside />
            </PopoverDefaults>
        </div>
    );
}
