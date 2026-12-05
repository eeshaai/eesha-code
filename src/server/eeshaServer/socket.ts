import * as http from "http";

import { cookieKey, hostAllowed, isKey, originAllowed, sameSite } from "../security";
import { isChatId } from "../sessions";
import { installKind } from "../update";
import { packageVersion } from "../version";
import { acceptWebSocket, isUpgrade, refuseUpgrade } from "../webSocket";
import type { Duplex } from "stream";
import type { EeshaServer } from "../EeshaServer";
import { sendText } from "./replies";
import { attach, endTab, entryFor, infoOf, send, type Tab, type TabStream } from "./tabChats";
import { sweepEmpty } from "./chatList";
import { recentUpgrade } from "./settingsRoutes";

/*
 * The live link to each open tab: the event stream and the WebSocket.
 */

/** Where the page opens its WebSocket. */
export const SOCKET_PATH = "/socket";

/** A view id the page made: letters, digits and dashes. */
export const VIEW_ID = /^[A-Za-z0-9-]{8,64}$/;

/** A comment line every 25 seconds keeps an idle stream from being cut. */
export const PING_MS = 25_000;

// ---------------------------------------------------------------
// Tabs and chats
// ---------------------------------------------------------------

/**
 * One tab's event stream. With a chat id, that chat is drawn in the
 * tab - taken from another tab if one shows it. The page waits for
 * the hello before it sends anything.
 */
export function events(server: EeshaServer, request: http.IncomingMessage, response: http.ServerResponse, url: URL): void {

    const asked = tabQuery(url);

    if ("problem" in asked)
        return sendText(response, 400, asked.problem);

    response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive"
    });

    response.write(": open\n\n");

    const stream: TabStream = {
        send: json => response.write(`data: ${json}\n\n`),
        ping: () => response.write(": ping\n\n"),
        end: () => response.end()
    };

    const tab: Tab = { id: asked.view, stream, prompts: new Map(), ping: setInterval(() => stream.ping(), PING_MS) };

    request.on("close", () => endTab(server, tab));

    openTab(server, tab, asked.chatId);
}

/**
 * A page opening its WebSocket - what it uses in place of /events. The
 * same checks as /events: our own address, the key cookie, and our own
 * page. A browser always sends Origin with a WebSocket, and no CORS rule
 * stops another site from opening one, so Origin must be our own page.
 */
export function upgradeSocket(server: EeshaServer, request: http.IncomingMessage, socket: Duplex, head: Buffer): void {

    socket.on("error", () => socket.destroy());

    const port = server.port;

    if (!hostAllowed(request, port))
        return refuseUpgrade(socket, 403, "Refused: this server only answers to 127.0.0.1 and localhost.");

    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);

    if (url.pathname !== SOCKET_PATH || request.method !== "GET" || !isUpgrade(request))
        return refuseUpgrade(socket, 404, "Not found.");

    if (!isKey(cookieKey(request), server.options.key))
        return refuseUpgrade(socket, 401, "Not signed in. Open the link `eesha start` printed - run `eesha status` to see it again.");

    if (!sameSite(request) || !originAllowed(request, port))
        return refuseUpgrade(socket, 403, "Refused: requests from other sites are not answered.");

    const asked = tabQuery(url);

    if ("problem" in asked)
        return refuseUpgrade(socket, 400, asked.problem);

    let tab: Tab | undefined;

    // The server ended the tab itself (endTab): it is not ended again when the connection closes.
    let ending = false;

    const link = acceptWebSocket(request, socket, head, () => {

        if (tab && !ending)
            endTab(server, tab);
    });

    if (!link)
        return;

    const stream: TabStream = {
        send: json => link.send(json),
        ping: () => link.ping(),
        end: () => {

            ending = true;
            link.close();
        }
    };

    tab = { id: asked.view, stream, prompts: new Map(), ping: setInterval(() => stream.ping(), PING_MS) };

    // The browser went while the answer was on its way.
    if (link.closed)
        return;

    openTab(server, tab, asked.chatId);
}

/**
 * A tab that came: its chat drawn, and the hello sent. The same id
 * again is a reconnect after the network or the server blinked - the
 * old one ends.
 */
export function openTab(server: EeshaServer, tab: Tab, chatId: string | undefined): void {

    const view = tab.id;
    const old = server.tabs.get(view);

    if (old)
        endTab(server, old);

    server.tabs.set(view, tab);

    const entry = chatId !== undefined ? entryFor(server, chatId) : undefined;

    if (entry)
        attach(server, entry, tab);

    // The chat this tab showed before may be an empty one left behind.
    if (chatId !== undefined)
        sweepEmpty(server, chatId);

    send(server, tab, { type: "eesha.hello", view, theme: server.theme, fontSize: server.fontSize, evals: server.evals, version: packageVersion(), install: installKind(), ...(entry ? { chat: infoOf(server, entry) } : {}), ...(recentUpgrade(server) ? { upgraded: recentUpgrade(server) } : {}) });

    if (chatId !== undefined && !entry)
        send(server, tab, { type: "eesha.unknownChat", chatId });
}

/** A tab's view id and chat id, from the address of /events or /socket. */
export function tabQuery(url: URL): { view: string; chatId: string | undefined } | { problem: string } {

    const view = url.searchParams.get("view") ?? "";
    const chatId = url.searchParams.get("chat") ?? undefined;

    if (!VIEW_ID.test(view))
        return { problem: "Bad view id." };

    if (chatId !== undefined && !isChatId(chatId))
        return { problem: "Bad session id." };

    return { view, chatId };
}
