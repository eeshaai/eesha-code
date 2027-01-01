import type * as http from "http";

import { logger, messageOf } from "../../core/logging/logger";
import type { EeshaServer } from "../EeshaServer";
import { sendJson } from "../eeshaServer/replies";
import { readRelayFile } from "./relayFile";
import { relayFlagOn } from "./relayFlag";
import { RelayLink } from "./relayLink";
import { serverRelayHost } from "./serverHost";

/*
 * The relay inside the running server: started with it when relay.json
 * says it is on, and the control routes the `eesha relay` commands use.
 *
 *   GET  /control/relay          how the relay link stands
 *   POST /control/relay/pair     opens a pairing QR code: answers its link
 *   POST /control/relay/cancel   ends the open pairing QR code
 *   POST /control/relay/remove   ?id=... takes a phone off the list
 *   POST /control/relay/reload   reads relay.json again: on, off, a new relay
 *
 * All of it only when the phoneRelay feature flag is on - see relayFlag.ts.
 */

/** Starts the relay link when relay.json says it is on. Never throws: a problem is logged and the server goes on. */
export async function startRelay(server: EeshaServer): Promise<void> {

    server.relay?.stop();
    server.relay = undefined;

    const relay = readRelayFile();

    if (!relay?.on)
        return;

    // The feature flag comes first: off, relay.json saying on changes nothing.
    if (!await relayFlagOn()) {

        logger.info("Eesha Code: relay.json says the phone relay is on, but the phoneRelay feature flag is off, so it stays off.");

        return;
    }

    try {

        const link = new RelayLink(relay, serverRelayHost(server, () => readRelayFile()?.name ?? relay.name));

        await link.start();

        server.relay = link;

    } catch (error) {

        logger.error(`Eesha Code: the relay could not start. ${messageOf(error)} Run eesha relay setup again.`);
    }
}

export async function relayControl(server: EeshaServer, request: http.IncomingMessage, response: http.ServerResponse, url: URL): Promise<void> {

    // The flag was turned off while the server ran: the link goes, and nothing else is done.
    if (!await relayFlagOn()) {

        server.relay?.stop();
        server.relay = undefined;

        return sendJson(response, 200, { off: true, flagOff: true });
    }

    if (request.method === "POST" && url.pathname === "/control/relay/reload") {

        await startRelay(server);

        return sendJson(response, 200, server.relay ? server.relay.status() : { off: true });
    }

    const link = server.relay;

    if (!link)
        return sendJson(response, 200, { off: true });

    if (request.method === "GET" && url.pathname === "/control/relay")
        return sendJson(response, 200, link.status());

    if (request.method === "POST" && url.pathname === "/control/relay/pair")
        return sendJson(response, 200, link.offerPairing());

    if (request.method === "POST" && url.pathname === "/control/relay/cancel") {

        link.cancelPairing();

        return sendJson(response, 200, { ok: true });
    }

    if (request.method === "POST" && url.pathname === "/control/relay/remove") {

        const id = url.searchParams.get("id") ?? "";

        return sendJson(response, 200, { removed: link.removePhone(id) });
    }

    sendJson(response, 404, { problem: "Not found." });
}
