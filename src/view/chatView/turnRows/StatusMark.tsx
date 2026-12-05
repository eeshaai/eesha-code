import { StatusIndicator } from "../../ui";

/**
 * The small mark in front of the status line: a tick when the turn is
 * done, a pulsing dot while it works, a question mark while it waits
 * on the reader. The colour and the pulse come from the status line's
 * own modifier class - see _chat.scss.
 */
export function StatusMark({ state }: { state: "working" | "finished" | "waiting" }) {

    // The UI library's status dot, the same one the tabs and the sessions
    // dropdown carry: blue while working, green once finished, pulsing
    // yellow while it waits on you. The words beside it say the state.
    return (
        <StatusIndicator
            className="chat-view__status-mark"
            status={state === "finished" ? "online" : state === "working" ? "busy" : "connecting"}
            srLabel="" />
    );
}
