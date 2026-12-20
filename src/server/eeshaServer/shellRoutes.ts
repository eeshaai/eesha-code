import * as fs from "fs";
import * as http from "http";

import { API } from "../protocol";
import { TYPED_LIMIT } from "../sessionShells";
import type { EeshaServer } from "../EeshaServer";
import { samePath } from "./fileRoutes";
import { sendJson } from "./replies";
import { shells } from "./runRoutes";
import { tabOf } from "./tabChats";

/*
 * Requests for the session's own shell: the drawer's Shell tab
 * (sessionShells.ts). Each one is about the session the tab shows.
 */

/** The shell requests. EeshaServer's request switch sends them here. */
export async function shellRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    const entry = tabOf(server, body.view)?.chat;

    if (!entry)
        return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

    const chatId = entry.controller.chatId;

    const answer = () => {

        const shell = server.sessionShells.view(chatId);

        return sendJson(response, 200, shell ? { shell } : {});
    };

    if (route === API.shell)
        return answer();

    if (route === API.shellStart) {

        const picked = shells(server).find(one => one.id === body.shell);

        if (!picked)
            return sendJson(response, 400, { problem: "That shell is not on this machine." });

        // Only one of the session's folders - the page lists the same ones.
        const asked = body.folder;
        const where = typeof asked === "string" ? entry.host.folders().find(one => samePath(one, asked)) : undefined;

        if (!where)
            return sendJson(response, 403, { problem: "A shell starts only in one of this session's folders." });

        // The scratch folder is made when the agent first starts in it.
        if (samePath(where, entry.host.scratchFolder()))
            fs.mkdirSync(where, { recursive: true });

        const problem = await server.sessionShells.start(chatId, picked, where);

        return problem ? sendJson(response, 400, { problem }) : answer();
    }

    if (typeof body.id !== "string")
        return sendJson(response, 400, { problem: "Say which shell." });

    switch (route) {

        case API.shellType:

            if (typeof body.text !== "string" || body.text.length > TYPED_LIMIT)
                return sendJson(response, 400, { problem: `Send the text typed, up to ${TYPED_LIMIT} characters.` });

            server.sessionShells.type(chatId, body.id, body.text);
            break;

        case API.shellSize:

            if (!isSize(body.cols) || !isSize(body.rows))
                return sendJson(response, 400, { problem: "Send the terminal's columns and rows." });

            server.sessionShells.resize(chatId, body.id, body.cols, body.rows);
            break;

        case API.shellEnd:
            server.sessionShells.end(chatId, body.id);
            break;
    }

    return sendJson(response, 200, { ok: true });
}

function isSize(value: unknown): value is number {

    return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 1000;
}
