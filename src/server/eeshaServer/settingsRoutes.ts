import * as http from "http";
import * as path from "path";

import { logger } from "../../core/logging/logger";
import { CONNECTOR_IDS, type ConnectorId } from "../connectors/config";
import { checkMemoryChange, saveMemoryChoices } from "../memory/config";
import { MEMORY_TOOL_PREFIX, type SessionPlace } from "../memory/Memory";
import { SKILL_TOOL_NAME } from "../skills/Skills";
import { eeshaPath, readJson } from "../paths";
import { API, SettingsChange, type UpgradedView } from "../protocol";
import { recordMade } from "../sessionMade";
import { recentFolders } from "../sessions";
import { readWorkspaces, renameHiddenMachine } from "../workspaces";
import { serverSettingsFrom } from "../settings";
import { addHook, addMachine, addRuntime, backgroundOn, changeSettings, editMachine, evalsOn, freePort, hooksInForce, type NewHook, type NewMachine, type NewRuntime, removeHook, removeMachine, removeRuntime, saveSettingsText, settingsView } from "../settingsPage";
import { emptyTrash, removeOrphanScratch } from "../storage";
import { buildFromSource, checkForUpdate, installKind, isVersion, noteRebuilt, startUpgradeHelper } from "../update";
import type { EeshaServer } from "../EeshaServer";
import { isChatProof } from "../security";
import { readJsonBody, sendJson } from "./replies";

/*
 * Requests from the settings page: settings, trash, updates, connectors and memory.
 */

/**
 * The connector tools for `eesha mcp --chat <id>`: the
 * list the choices allow, and one call. A write is asked in the tab
 * showing that session; with no tab, it is refused.
 */
export async function connectorControl(server: EeshaServer, request: http.IncomingMessage, response: http.ServerResponse, route: string): Promise<void> {

    let body: Record<string, unknown>;

    try {

        body = await readJsonBody(request);

    } catch (error) {

        return sendJson(response, 400, { problem: (error as Error).message });
    }

    // The memory tools and the background ones sit on the same server as the connectors' tools.
    if (route === "/control/connectors/tools")
        return sendJson(response, 200, { tools: [...server.connectors.tools(), ...server.memory.tools(), ...server.background.tools(), ...server.skills.tools()] });

    if (route !== "/control/connectors/call")
        return sendJson(response, 404, { problem: "Not found." });

    if (typeof body.name !== "string")
        return sendJson(response, 400, { problem: "Send the tool's name." });

    const chatId = typeof body.chat === "string" ? body.chat : undefined;

    // Only the `eesha mcp` started for that session carries its proof, so
    // one session cannot act as another (chatProof in security.ts).
    if (chatId !== undefined && !isChatProof(body.proof, server.options.key, chatId))
        return sendJson(response, 200, { text: "Refused: this call does not come from the session it names.", isError: true });

    const entry = chatId ? [...server.chats].find(one => one.controller.chatId === chatId) : undefined;

    // A spec's phase: asked in the tab showing the spec. With no
    // such tab it is refused, as for a chat.
    const specView = !entry && chatId ? server.sdd.viewOf(chatId) : undefined;

    // A variant of an evaluation: nobody is asked, so every change is refused.
    const unattended = entry?.host.unattended() === true;

    // A side chat: it only reads, so a change is refused with no card.
    const readOnly = entry?.host.readOnly() === true;

    let refused = false;

    const ask = async (question: { connector: string; tool: string; text: string }): Promise<boolean> => {

        if (readOnly) {

            refused = true;

            return false;
        }

        if (unattended)
            return false;

        if (specView)
            return await server.askTab(specView, { kind: "write", ...question }) === "allow";

        if (!entry?.tab)
            return false;

        return await server.ask(entry.controller, { kind: "write", ...question }) === "allow";
    };

    // Wakeups and jobs: only a chat's own session, never a spec page's.
    if (server.background.owns(body.name)) {

        if (!entry || !chatId)
            return sendJson(response, 200, { text: "This session is not open in Eesha Code any more, so it cannot set wakeups or start jobs.", isError: true });

        if (readOnly)
            return sendJson(response, 200, { text: "Refused: a side chat cannot set wakeups or start jobs.", isError: true });

        const provider = entry.controller.held()?.provider;

        return sendJson(response, 200, await server.background.call(body.name, body.arguments, {
            chatId,
            unattended,
            ask: async question => entry.tab ? await server.ask(entry.controller, { kind: "write", ...question }) === "allow" : false,
            folders: () => entry.host.folders(),
            checkCommand: (command, folder) => provider
                ? entry.host.checkCommand(provider, command, folder)
                : { verdict: "deny", reason: "This chat has no runtime open to check the command for." }
        }));
    }

    if (body.name === SKILL_TOOL_NAME) {

        // The same folders the session's memory reaches: none in a scratch folder.
        const place: SessionPlace | undefined = entry ? entry.host.memoryPlace() : chatId ? server.sdd.memoryPlaceOf(chatId) : undefined;

        if (!place)
            return sendJson(response, 200, { text: "This session is not open in Eesha Code any more, so its skills cannot be read.", isError: true });

        return sendJson(response, 200, server.skills.call(body.arguments, place.folders));
    }

    if (body.name.startsWith(MEMORY_TOOL_PREFIX)) {

        // What the session can reach: a chat's own workspace and folders,
        // or the workspace a spec's phase runs in.
        const place: SessionPlace | undefined = entry ? entry.host.memoryPlace() : chatId ? server.sdd.memoryPlaceOf(chatId) : undefined;

        if (!place)
            return sendJson(response, 200, { text: "This session is not open in Eesha Code any more, so its memory cannot be reached.", isError: true });

        // A Claude variant that runs on Claude's own memory has none of ours.
        if (unattended && entry && !entry.host.ownMemory())
            return sendJson(response, 200, { text: "Refused: Eesha Code's memory is off for this variant. It runs with Claude's own memory.", isError: true });

        if (readOnly && server.memory.writes(body.name))
            return sendJson(response, 200, { text: "Refused: a side chat can read the memory but not change it.", isError: true });

        // Without this a save would go through when the person chose not to be asked.
        if (unattended && server.memory.writes(body.name))
            return sendJson(response, 200, { text: "Refused: this session is a variant of an evaluation. It can read the memory but not change it.", isError: true });

        return sendJson(response, 200, await server.memory.call(body.name, body.arguments, place, {
            ask,
            note: text => {

                if (entry)
                    server.toPage(entry.controller, { type: "eesha.note", text });
                else if (specView)
                    server.toTab(specView, { type: "eesha.note", text });
            }
        }));
    }

    const { made, ...answer } = await server.connectors.call(body.name, body.arguments, ask);

    if (refused)
        return sendJson(response, 200, { text: "Refused: a side chat only reads. It cannot change anything through a connector.", isError: true });

    // A new pull request, issue, build run...: into the session's list, and the footer is drawn again.
    if (made && chatId && recordMade(chatId, made))
        entry?.controller.postMade();

    sendJson(response, 200, answer);
}

/** The Memory section of Settings, and the memory row of its Connectors section. */
export async function memoryApi(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    const workspaces = readWorkspaces(server.store);

    let result: { problem: string } | { ok: true } = { ok: true };

    if (route === API.memoryChoices) {

        const checked = checkMemoryChange(body.choices);

        result = "problem" in checked ? checked : await saveMemoryChoices(checked.change);
    }

    if (route === API.memorySave)
        result = server.memory.save(body.memory, workspaces);

    if (route === API.memoryRemove)
        result = server.memory.remove(body.id);

    if (route === API.memoryRepoint)
        result = server.memory.repoint(body.from, body.to);

    if ("problem" in result)
        return sendJson(response, 400, result);

    return sendJson(response, 200, server.memory.view(workspaces, recentFolders(server.store)));
}

/** The Connectors page. */
export async function connectorApi(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    if (route === API.connectors)
        return sendJson(response, 200, { cards: await server.connectors.cards() });

    const id = body.id as ConnectorId;

    if (!CONNECTOR_IDS.includes(id))
        return sendJson(response, 400, { problem: "Say which connector: ado or github." });

    if (route === API.connectorSignIn) {

        if (body.stop === true) {

            server.connectors.stopSignIn(id);

            return sendJson(response, 200, { ok: true });
        }

        const started = server.connectors.signIn(id);

        return sendJson(response, "problem" in started ? 409 : 200, started);
    }

    const result = route === API.connectorSave
        ? await server.connectors.save(id, body.config)
        : await server.connectors.remove(id);

    if ("problem" in result)
        return sendJson(response, 400, result);

    return sendJson(response, 200, { cards: await server.connectors.cards() });
}

/** The settings page requests. EeshaServer's request switch sends them here. */
export async function settingsRoutes(server: EeshaServer, response: http.ServerResponse, route: string, body: Record<string, unknown>): Promise<void> {

    switch (route) {

        case API.settings:
            return sendJson(response, 200, await settingsView(server.port, scratchInUse(server)));

        case API.freePort:
            return sendJson(response, 200, { port: await freePort() });

        case API.settingsChange:
        case API.settingsSave:
        case API.runtimeAdd:
        case API.runtimeRemove:
        case API.hookAdd:
        case API.hookRemove:
        case API.machineAdd:
        case API.machineEdit:
        case API.machineRemove: {

            const result = route === API.settingsSave
                ? await saveSettingsText(body.text as string)
                : route === API.runtimeAdd
                    ? await addRuntime(body as NewRuntime)
                    : route === API.runtimeRemove
                        ? await removeRuntime(body.id)
                        : route === API.hookAdd
                            ? await addHook(body as NewHook)
                            : route === API.hookRemove
                                ? await removeHook(body.index, body.run)
                                : route === API.machineAdd
                                    ? await addMachine(body as NewMachine)
                                    : route === API.machineEdit
                                        ? await editMachine(body.was, body as NewMachine)
                                        : route === API.machineRemove
                                            ? await removeMachine(body.name)
                                            : await changeSettings(body as SettingsChange);

            if ("problem" in result)
                return sendJson(response, 400, result);

            // A renamed machine stays hidden where it was hidden.
            if (route === API.machineEdit && typeof body.was === "string" && typeof body.name === "string" && body.name.trim() !== body.was)
                await renameHiddenMachine(server.store, body.was, body.name.trim());

            settingsWritten(server);

            return sendJson(response, 200, await settingsView(server.port, scratchInUse(server)));
        }

        case API.emptyTrash:

            emptyTrash();

            return sendJson(response, 200, await settingsView(server.port, scratchInUse(server)));

        case API.removeScratch:

            removeOrphanScratch(scratchInUse(server));

            return sendJson(response, 200, await settingsView(server.port, scratchInUse(server)));

        case API.updateCheck:
            return sendJson(response, 200, await checkForUpdate());

        case API.updateStart:
            return upgrade(server, response, body.version, body.force);
    }
}

/** The last upgrade from the page, for five minutes after this server started. */
export function recentUpgrade(server: EeshaServer): UpgradedView | undefined {

    const upgraded = server.options.upgraded;

    return upgraded && Date.now() - upgraded.at < 5 * 60_000 ? upgraded : undefined;
}

/**
 * A click on the footer's version (see update.ts). While a session
 * works or a background job runs, it is not done: the answer has
 * `busy` and says what runs, and the page asks the person. Sent again
 * with `force`, it goes ahead - the restart ends those turns and jobs.
 *
 * From source: `npm run build` while this server still runs - a
 * failed build leaves it running - then it restarts itself.
 * From npm: a helper is started and this server stops; the helper
 * installs `version` and starts Eesha Code again.
 */
export async function upgrade(server: EeshaServer, response: http.ServerResponse, version: unknown, force: unknown): Promise<void> {

    const working = [...server.chats].filter(entry => entry.controller.working).length + server.sdd.working;

    // The restart stops every background job.
    const jobs = server.background.jobsRunning();

    if ((working || jobs) && force !== true)
        return sendJson(response, 409, { busy: true, problem: busyText(working, jobs) });

    if (working || jobs)
        logger.info(`Eesha Code: upgrading anyway - ${busyText(working, jobs)}`);

    if (server.upgrading)
        return sendJson(response, 409, { problem: "An upgrade already runs." });

    const kind = installKind();

    if (kind === "npm" && !isVersion(version))
        return sendJson(response, 400, { problem: "Say which version to install." });

    server.upgrading = true;

    try {

        if (kind === "source") {

            logger.info("Eesha Code: npm run build, from a click on the version.");

            const built = await buildFromSource();

            if ("problem" in built) {

                server.upgrading = false;

                logger.warning(`Eesha Code: the build failed. ${built.problem}`);

                return sendJson(response, 200, built);
            }

            noteRebuilt();

            logger.info("Eesha Code: built - restarting.");

            sendJson(response, 200, { ok: true });

            return server.options.onRestart();
        }

        startUpgradeHelper(version as string);

    } catch (error) {

        server.upgrading = false;

        return sendJson(response, 200, { problem: `Could not start the upgrade. ${(error as Error).message}` });
    }

    logger.info(`Eesha Code: upgrading to ${version as string} - stopping, the helper starts it again.`);

    sendJson(response, 200, { ok: true });

    server.options.onStop();
}

/** What an upgrade would stop: "2 sessions are working and 1 background job is running. Upgrading stops them." */
export function busyText(working: number, jobs: number): string {

    const parts = [
        ...(working ? [working === 1 ? "1 session is working" : `${working} sessions are working`] : []),
        ...(jobs ? [jobs === 1 ? "1 background job is running" : `${jobs} background jobs are running`] : [])
    ];

    return `${parts.join(" and ")}. Upgrading stops ${working + jobs === 1 ? "it" : "them"}.`;
}

/** The chats this server holds, by id, and the scratch folders they use - never counted as left over. */
export function scratchInUse(server: EeshaServer): Set<string> {

    return new Set([...server.chats].flatMap(entry => [entry.controller.chatId, path.basename(entry.host.scratchFolder())]));
}

/**
 * settings.json was written from the settings page. A new theme shows
 * in every tab at once. Every chat on screen gets its flags and its
 * runtime list again. A turn already running keeps what it started with.
 */
export function settingsWritten(server: EeshaServer): void {

    const { theme, fontSize, windows } = serverSettingsFrom(readJson(eeshaPath("settings.json")));

    if (windows !== server.windows) {

        server.windows = windows;

        server.toAll({ type: "eesha.windows", windows });
    }

    if (theme !== server.theme) {

        server.theme = theme;

        server.toAll({ type: "eesha.theme", theme });
    }

    if (fontSize !== server.fontSize) {

        server.fontSize = fontSize;

        server.toAll({ type: "eesha.fontSize", fontSize });
    }

    // The Evaluator's link shows from the next page load.
    void evalsOn().then(on => { server.evals = on; });

    // The hooks hold from the next tool call, in running sessions too.
    void hooksInForce().then(hooks => { server.hookList = hooks; });

    // Background work: what is due is looked at again, and the strips
    // on screen are drawn again - empty with the flag off.
    void backgroundOn().then(on => {

        server.backgroundFlag = on;
        server.background.refresh();

        for (const entry of server.chats)
            if (entry.tab)
                entry.controller.postBackground();

        server.toAll({ type: "eesha.listChanged" });
    });

    for (const entry of server.chats)
        if (entry.tab)
            void entry.controller.settingsChanged().catch(error =>
                logger.warning(`Eesha Code: could not send the new settings to session ${entry.controller.chatId}. ${(error as Error).message}`));
}
