import * as fs from "fs";
import * as http from "http";

import { readModelList } from "../../core/agent/modelListFile";
import { logger } from "../../core/logging/logger";
import type { EngineSettings } from "../../core/settings/engineSettings";
import { adminRunsHere, openAsAdmin } from "../adminWindow";
import { checkAi, checkLabel, type FailedRun, runCommandCheck } from "../commandCheck";
import { COMMAND_LIMIT, findShells, type Shell } from "../commands";
import { API } from "../protocol";
import { machinesFor, testMachine } from "../machines";
import { type CommandCheckSetting, readServerSettings } from "../settings";
import { load, machinesInForce, settingsFile, shownRuntimes } from "../settingsPage";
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

            const check = await checkInForce();
            const label = check && checkLabel(check.check, await savedModels(check.check.runtime));

            return sendJson(response, 200, {
                shells: shells(server).map(({ id, label, kind }) => ({ id, label, kind })),
                admin: adminRunsHere(),
                machines,
                ...(label ? { check: label } : {})
            });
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

        case API.runCheck:
            return runCheck(server, response, body);
    }
}

/** `eesha.commandCheck` while its runtime is still one the picker shows, with the settings it was read from. */
async function checkInForce(): Promise<{ check: CommandCheckSetting; settings: EngineSettings } | undefined> {

    const check = readServerSettings(settingsFile()).commandCheck;

    if (!check)
        return undefined;

    try {

        const settings = await load();

        return shownRuntimes(settings).includes(check.runtime) ? { check, settings } : undefined;

    } catch (error) {

        logger.warning(`Eesha Code: failed commands get no Check button - settings.json could not be read. ${(error as Error).message}`);

        return undefined;
    }
}

/** A runtime's saved model list - the file only, never a fetch: the button's name must not wait on a CLI. */
async function savedModels(runtime: string): Promise<{ id: string; name?: string }[] | undefined> {

    const read = await readModelList(runtime);

    return read.state === "ok" ? read.list.models : undefined;
}

/** The most output the page may send. It keeps 200,000 characters under a block; the check uses only the end. */
const OUTPUT_SENT_LIMIT = 250_000;

/** A failed run checked by the model in `eesha.commandCheck` - see commandCheck.ts. */
async function runCheck(server: EeshaServer, response: http.ServerResponse, body: Record<string, unknown>): Promise<void> {

    const tab = tabOf(server, body.view);
    const entry = tab?.chat;

    if (!tab || !entry)
        return sendJson(response, 409, { problem: "This tab shows no session - reload the page." });

    if (typeof body.id !== "string" || !body.id)
        return sendJson(response, 400, { problem: "Send the check's id." });

    const jobs = tab.checkJobs ??= new Map();

    if (body.stop === true) {

        jobs.get(body.id)?.stop();

        return sendJson(response, 200, { ok: true });
    }

    if (jobs.has(body.id))
        return sendJson(response, 409, { problem: "This check is already running." });

    const { code, language, output, exit, shell, folder, machine } = body;

    if (typeof code !== "string" || !code.trim() || code.length > COMMAND_LIMIT)
        return sendJson(response, 400, { problem: `Send the command, up to ${COMMAND_LIMIT} characters.` });

    if (typeof output !== "string" || output.length > OUTPUT_SENT_LIMIT)
        return sendJson(response, 400, { problem: "Send what the command printed." });

    const check = await checkInForce();

    if (!check)
        return sendJson(response, 409, { problem: "No model is set to check failed commands. Pick one in Settings › Runtimes." });

    // Only one of the session's folders is named to the model.
    const where = typeof folder === "string" ? entry.host.folders().find(one => samePath(one, folder)) : undefined;

    const run: FailedRun = {
        code,
        language: typeof language === "string" && /^[\w+-]{1,20}$/.test(language) ? language : "",
        output,
        ...(typeof exit === "number" && Number.isInteger(exit) ? { exit } : {}),
        ...(typeof shell === "string" && shell ? { shell } : {}),
        ...(typeof machine === "string" && machine ? { machine } : {}),
        ...(where ? { folder: where } : {})
    };

    let stopped = false;
    let stopSession: (() => void) | undefined;

    const job = { stop: () => { stopped = true; stopSession?.(); } };

    jobs.set(body.id, job);

    try {

        const answer = await runCommandCheck({
            ai: checkAi(check.settings, check.check),
            run,
            folders: entry.host.folders(),
            workerPath: server.workerPath,
            onStop: stop => { stopSession = stop; },
            stopped: () => stopped
        });

        return sendJson(response, 200, { answer });

    } catch (error) {

        if (!stopped)
            logger.warning(`Eesha Code: command check failed. ${(error as Error).message}`);

        return sendJson(response, 200, { problem: (error as Error).message });

    } finally {

        if (jobs.get(body.id) === job)
            jobs.delete(body.id);
    }
}

export function shells(server: EeshaServer): Shell[] {

    return server.shellList ??= findShells();
}
