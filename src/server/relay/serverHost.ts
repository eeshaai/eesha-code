import * as http from "http";
import * as os from "os";

import type { EeshaServer } from "../EeshaServer";
import { endTab, type Tab } from "../eeshaServer/tabChats";
import { openTab, PING_MS } from "../eeshaServer/socket";
import { mainFolderOf } from "../protocol";
import { COOKIE } from "../security";
import { isChatId } from "../sessions";
import { packageVersion } from "../version";
import { readWorkspaces } from "../workspaces";
import type { RelayHost } from "./phoneSessions";

/*
 * What a phone session gets from the running server: its API and live
 * chat views, exactly as a browser tab on this PC gets them.
 *
 *   - A request goes to the server's own address, 127.0.0.1, with the
 *     key, as the page's would. So every check and every route is the
 *     same code the page uses; nothing about chats is written twice.
 *   - A live view is a tab inside the server, whose messages go to the
 *     phone in place of a WebSocket.
 *
 * Eesha Code still listens on 127.0.0.1 only. The phone never reaches
 * it directly: only through the encrypted session, which only a paired
 * phone can open.
 */

/** The largest answer read back from the server: a phone needs nothing bigger. */
const MAX_ANSWER = 4 * 1024 * 1024;

export function serverRelayHost(server: EeshaServer, name: () => string = () => os.hostname()): RelayHost {

    return {

        name,

        version: packageVersion(),

        async call(path, body) {

            // A new session only in a workspace's own main folder: the phone picks from the list, never any path on the PC.
            if (path === "/api/session") {

                const folder = body.folder;
                const known = readWorkspaces(server.store).some(workspace => workspace.folders[0] === folder || mainFolderOf(workspace) === folder);

                if (typeof folder !== "string" || Object.keys(body).length !== 1 || !known)
                    return { status: 403, body: { problem: "A phone can start a session only in one of your workspaces." } };
            }

            return loopback(server.port, server.options.key, path, body);
        },

        openView(view, chat, send, ended) {

            if (chat !== undefined && !isChatId(chat)) {

                send({ type: "eesha.unknownChat", chatId: chat });
                ended();

                return () => undefined;
            }

            let open = true;

            const tab: Tab = {
                id: view,
                stream: {
                    send: json => {

                        if (open)
                            send(JSON.parse(json));
                    },

                    // The phone session has its own pings, end to end.
                    ping: () => undefined,

                    end: () => {

                        if (!open)
                            return;

                        open = false;
                        ended();
                    }
                },
                prompts: new Map(),
                ping: setInterval(() => undefined, PING_MS)
            };

            openTab(server, tab, chat);

            return () => {

                if (!open)
                    return;

                open = false;
                endTab(server, tab);
            };
        }
    };
}

/** One POST to the server's own API, as its page sends it. */
function loopback(port: number, key: string, path: string, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {

    const data = Buffer.from(JSON.stringify(body), "utf8");

    return new Promise((resolve, reject) => {

        const request = http.request({
            host: "127.0.0.1",
            port,
            method: "POST",
            path,
            headers: {
                Host: `127.0.0.1:${port}`,
                Origin: `http://127.0.0.1:${port}`,
                Cookie: `${COOKIE}=${key}`,
                "Content-Type": "application/json",
                "Content-Length": data.length
            },
            timeout: 60_000
        }, response => {

            const parts: Buffer[] = [];
            let size = 0;

            response.on("data", (part: Buffer) => {

                size += part.length;

                if (size > MAX_ANSWER)
                    return void request.destroy(new Error("The answer is too big."));

                parts.push(part);
            });

            response.on("end", () => {

                const text = Buffer.concat(parts).toString("utf8");

                let json: unknown;

                try {

                    json = JSON.parse(text);

                } catch {

                    json = { problem: text.slice(0, 500) };
                }

                resolve({ status: response.statusCode ?? 500, body: json });
            });
        });

        request.on("timeout", () => request.destroy(new Error("The server did not answer.")));
        request.on("error", reject);
        request.end(data);
    });
}
