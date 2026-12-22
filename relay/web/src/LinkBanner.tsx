import type { LinkState } from "./relayClient";

/** One line under the header while the PC cannot be reached, saying why. Nothing when all is well. */
export function LinkBanner({ state, pcName }: { state: LinkState; pcName: string }) {

    const text: Record<LinkState, string | undefined> = {
        ready: undefined,
        connecting: "Connecting…",
        pcOffline: `${pcName} does not answer. Is Eesha Code running there, with the relay on?`,
        offline: "No connection to the relay. Trying again…",
        removed: `${pcName} removed this phone. Pair it again from the PC: eesha relay pair.`
    };

    const shown = text[state];

    return shown ? <div className={`banner banner--${state}`} role="status">{shown}</div> : null;
}
