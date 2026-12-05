import * as fs from "fs";
import * as http from "http";

import { adminRunsHere, openAsAdmin } from "../adminWindow";
import { COMMAND_LIMIT, findShells, type Shell } from "../commands";
import { API } from "../protocol";
import { machinesFor, testMachine } from "../machines";
import { machinesInForce } from "../settingsPage";
import type { EeshaServer } from "../EeshaServer";
import { tabOf, tabWorkspace } from "./tabChats";
import { sendJson } from "./replies";
import { samePath } from "./fileRoutes";

/*
 * Requests for shells, machines and running commands.
 */

/** The shell, machine and run requests. EeshaServer's request switch sends them here. */
export async function runRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.shells: {

            // The machines this tab's workspace offers (docs/phase-2/6-machines.md).
            const machines = machinesFor(await machinesInForce(), tabWorkspace(server, body.view)).map(machine => machine.name);

            return sendJson(response, 200, { shells: shells(server).map(({ id, label, kind }) => ({ id, label, kind })), admin: adminRunsHere(), machines });
        }

        case API.machines:
            return sendJson(response, 200, { machines: (await machinesInForce()).map(machine => machine.name) });

        case API.machineTest: {

            const machine = (await machinesInForce()).find(one => one.name === body.name);

            if (!machine)
                return sendJson(response, 400, { problem: "That machine is not in settings.json. Load the page again." });

            return sendJson(response, 200, await testMachine(machine));
        }

        case API.run:
        case API.runAdmin: {

            const admin = route === API.runAdmin;

            if (admin && !adminRunsHere())
                return sendJson(response, 400, { problem: "Run as admin works only on Windows." });

            const tab = tabOf(server, body.view);
            const entry = tab?.chat;

            if (!tab || !entry)
                return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

            const { code, shell, folder } = body;

            if (typeof code !== "string" || !code.trim() || code.length > COMMAND_LIMIT)
                return sendJson(response, 400, { problem: `Send the command to run, up to ${COMMAND_LIMIT} characters.` });

            // On a machine (docs/phase-2/6-machines.md): no folder of this
            // computer is used, so the session's folders do not apply.
            if (body.machine !== undefined) {

                if (admin)
                    return sendJson(response, 400, { problem: "Run as admin is for this computer's shells, not a machine." });

                const machine = (await machinesInForce()).find(one => one.name === body.machine);

                if (!machine)
                    return sendJson(response, 400, { problem: "That machine is not in settings.json. Load the page again." });

                return sendJson(response, 200, { id: server.runs.startOn(tab.id, machine, code) });
            }

            const picked = shells(server).find(one => one.id === shell);

            if (!picked)
                return sendJson(response, 400, { problem: "That shell is not on this machine." });

            // Only one of the folders the agent works in - the page lists the same ones.
            const where = typeof folder === "string" ? entry.host.folders().find(one => samePath(one, folder)) : undefined;

            if (!where)
                return sendJson(response, 403, { problem: "Commands run only in this session's workspace." });

            // The scratch folder is made when the agent first starts in it.
            fs.mkdirSync(where, { recursive: true });

            if (admin)
                return sendJson(response, 200, await openAsAdmin(picked, code, where));

            return sendJson(response, 200, { id: server.runs.start(tab.id, picked, code, where) });
        }

        case API.runStop:
            if (typeof body.view === "string" && typeof body.id === "string")
                server.runs.stop(body.view, body.id);

            return sendJson(response, 200, { ok: true });
    }
}

export function shells(server: EeshaServer): Shell[] {

    return server.shellList ??= findShells();
}
