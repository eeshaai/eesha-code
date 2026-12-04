import { API } from "../server/protocol";
import { bridge } from "./bridge";

/**
 * Opens an address of this page in a new app window, which the server
 * opens (newWindow.ts). When the server cannot, a normal browser tab, as before.
 */
export function openWindow(address: string): void {

    void bridge.request(API.openWindow, { address })
        .catch(() => ({ problem: "The server did not answer." }))
        .then(answer => {

            if (answer.problem)
                window.open(address, "_blank", "noopener");
        });
}
