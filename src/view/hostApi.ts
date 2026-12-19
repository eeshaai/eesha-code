declare global {
    interface Window {
        serverApi(): {
            postMessage(message: unknown): void;

            /** The page's own scratch state. */
            getState(): unknown;

            setState(state: unknown): void;
        };
    }
}

/** The page's line to the server - set up by src/web/bridge.ts. */
export const host = window.serverApi();

/**
 * Whether a window "message" event is one the bridge made from what the
 * server sent. A frame in the page - a design, a plugin's page - can post
 * messages to this window too, and must not be taken for the server: a
 * "sendText" from one would be sent as the person's own words. Such a
 * message always names the window it came from; the bridge's has none.
 */
export function fromServer(event: MessageEvent): boolean {

    return event.source === null;
}