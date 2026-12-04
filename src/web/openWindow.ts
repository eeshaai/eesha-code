import { API } from "../server/protocol";
import { bridge } from "./bridge";
import { windowsInTabs } from "./windowMode";

/**
 * Opens an address of this page in a new app window, which the server
 * opens (newWindow.ts). When the server cannot, a normal browser tab, as
 * before. When pages open in browser tabs (windowMode.ts), a tab at once.
 */
export function openWindow(address: string): void {

    if (windowsInTabs()) {

        window.open(address, "_blank", "noopener");

        return;
    }

    void bridge.request(API.openWindow, { address })
        .catch(() => ({ problem: "The server did not answer." }))
        .then(answer => {

            if (answer.problem)
                window.open(address, "_blank", "noopener");
        });
}
