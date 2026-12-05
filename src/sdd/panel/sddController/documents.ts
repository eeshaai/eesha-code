import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DiscoveredSpec } from "../../discovery/discover";
import { logger } from "../../../core/logging/logger";
import { STYLES_DIR } from "../../registry/NodeStyleFiles";
import { SddCore, WORKFLOWS_DIR } from "../../SddCore";
import { SpecMessage } from "../../../shared/sddMessages";
import { ReviewNote } from "../../../view/templates/reviewNotes";
import { baseline, readNotes, writeNotes } from "../reviewStore";
import { taskSessions } from "../taskSessions";
import { profileDirectory } from "../../../core/loader/profilePaths";
import { inside, type SddController } from "../SddController";
import { freshCore } from "./phaseChats";
import { fail, post, postCommands, postFeatures, postLayout } from "./posting";
import { stages, workflowNames } from "./stages";

/*
 * The spec's documents: reading them from disk, sending them to the page, watching the folder, and notes and baselines.
 */

/** The spec as it is on disk right now - never cached, because the folder is the state. */
export async function current(controller: SddController): Promise<{ core: SddCore; spec: DiscoveredSpec } | undefined> {

    const core = await freshCore(controller);
    const spec = (await core.specs()).find(candidate => candidate.name === controller.specName);

    return spec ? { core, spec } : undefined;
}

export async function send(controller: SddController): Promise<void> {

    try {

        const found = await current(controller);

        if (!found)
            return fail(controller, `'${controller.specName}' is no longer under the spec root.`);

        follow(controller, found.spec.folder);

        const summaries = await found.core.listStyles();
        const summary = summaries.find(one => one.id === found.spec.detection.style);

        const message: SpecMessage = {
            name: found.spec.name,
            path: found.spec.path,
            style: found.spec.detection.style,
            styleName: summary?.name,
            specType: found.spec.specType,
            detection: found.spec.detection.reason,

            // The gate is the style's own switch, and `!== false`
            // rather than `=== true`: a style that failed to load
            // reports nothing here, and a spec being drawn for a
            // style nobody could parse is not the moment to quietly
            // drop a safety check.
            stages: await stages(controller,
                found.core,
                found.spec,
                summary?.blockOnOpenQuestions !== false,
                summary?.presets,
                summary?.ai,
                summary?.scope,
                summary?.native)
        };

        post(controller, { type: "spec", spec: message });

        // Which feature flags the usage card should honour. Read
        // fresh here, like the rest of the settings, so turning one
        // on or off shows on the next redraw.
        void postFeatures(controller);

        // What a plan row's `Run:` line may name, so a row can say
        // when its name resolves to nothing before anyone presses it.
        post(controller, { type: "workflows", names: workflowNames(controller) });

        // Row commands still running, so a redrawn row shows Stop.
        postCommands(controller);

        // What a freshly opened page does not otherwise learn: a phase can
        // still be running on the host after the page reloads (the
        // tab lost focus and its page was dropped, or the tab
        // was closed and reopened while a phase kept going - see
        // `detach`). Without this, the reloaded view starts
        // from "nothing is running" and stays wrong until the phase
        // actually ends, so pressing Send on what looks like a done
        // phase gets rejected as "already working" for a reason the
        // screen never showed.
        post(controller, { type: "busy", stageId: controller.busy ? controller.busyStage : undefined });

        // The implementation chats this machine started. Empty is
        // the honest answer for a spec whose chats were never here -
        // the view then offers no Open session button, exactly as
        // it does for a teammate's spec.
        post(controller, {
            type: "sessions",
            sessions: taskSessions(controller.host.store, controller.specName).map(chat => ({
                ...chat,

                // Whether this app still holds the conversation,
                // which is what the compose box needs to know.
                // `ended` is a different fact - nobody is working in
                // it - and a finished chat is still there to talk to.
                live: chat.chatId !== undefined || (chat.sessionId !== undefined && controller.host.sessions().get(chat.sessionId) !== undefined),

                // The plan stopped at this chat - Stop, or the agent
                // stopped with a box unticked - and a message into it
                // carries the plan on.
                ...(chat.chatId && controller.waves.isStoppedAt(chat.chatId) ? { resumable: true } : {})
            }))
        });

        // The notes travel with the spec, so they are sent with it
        // rather than fetched when a rail is opened: a badge in the
        // gutter has to be there the moment the document is, or the
        // reader scrolls past a comment that arrived a beat later.
        post(controller, { type: "notes", notes: readNotes(found.spec.folder, controller.workspace) });

        postLayout(controller);

    } catch (error) {

        fail(controller, (error as Error).message);
    }
}

/**
 * Watches this spec's own folder, and nothing else.
 *
 * The spec folder *is* the state this panel renders, so it is the
 * only thing worth following. Watching the whole workspace would
 * mean every unrelated markdown save re-reads the spec, re-lists
 * every style, and posts to every open panel.
 *
 * Set up here rather than in the constructor because the folder is
 * not known until the spec has been read, and re-pointed only when
 * that path changes - a spec folder renamed under the panel is rare,
 * and rebuilding a watcher on every send would be a leak in a loop.
 *
 * What this deliberately gives up: a prompt override edited under
 * `.eesha/styles` does not refresh the prompt chip live. Reopening the panel picks it up, and that is a fair trade
 * against re-reading on every save in the repository.
 */
export function follow(controller: SddController, specFolder: string): void {

    if (controller.watching === specFolder)
        return;

    controller.watcher?.dispose();
    controller.watching = specFolder;

    // The documents first, then the chips: a checkbox row is drawn
    // from the document text, and a chip saying "done" over a row
    // still unticked is the wrong order to learn it in.
    controller.watcher = controller.host.watch(specFolder, () => {

        resendChanged(controller);
        void send(controller);

        // A box ticked by hand may be what a waiting `Run:` task needs.
        void controller.waves.tickedByHand()
            .catch(error => logger.warning(`Spec '${controller.specName}': could not check the plan's ticks. ${(error as Error).message}`));
    });
}

/**
 * Whether the page may read or save this file. The page names the
 * path, and that comes over HTTP, so it is checked here rather than
 * trusted. Allowed: the workspace, this spec's own folder, the
 * workspace's folders, and the style folders a phase's prompt file
 * can come from (the Prompt tab edits it).
 */
export function mayTouch(controller: SddController, file: string): boolean {

    const target = path.resolve(file);

    const roots = [
        controller.workspace,
        controller.watching,
        path.join(controller.host.resources, STYLES_DIR),
        path.join(profileDirectory(), STYLES_DIR),
        path.join(os.homedir(), WORKFLOWS_DIR, STYLES_DIR)
    ];

    return roots.some(root => root !== undefined && inside(root, target)) || controller.host.folderOf(target) !== undefined;
}

/** One document to the view, remembered as what the view now holds. */
export function serve(controller: SddController, file: string, content: string): void {

    controller.served.set(file, content);
    post(controller, { type: "document", path: file, content });
}

/**
 * Every served document whose text on disk is no longer what the
 * view was handed goes again. A deleted one goes as empty, which is
 * what a request for a missing file answers too.
 */
export function resendChanged(controller: SddController): void {

    for (const [file, last] of controller.served) {

        const now = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";

        if (now !== last)
            serve(controller, file, now);
    }
}

/**
 * Pushes the phase's own document fresh from disk once it ends.
 *
 * `send()` refreshes the stage list and notes but never document
 * content - the view only re-reads a document when it has none
 * cached (see `requestDocument`), so without this push the panel
 * would keep showing what was on screen before the phase ran until
 * the document tab's own Reload button was clicked.
 */
export async function refreshDocument(controller: SddController, stageId: string): Promise<void> {

    const found = await current(controller);
    const artifact = found?.spec.state?.stages.find(one => one.stage.id === stageId)?.stage.produces[0];

    if (!found || !artifact)
        return;

    const file = path.join(found.spec.folder, artifact);

    post(controller, {
        type: "document",
        path: file,
        content: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""
    });
}

/**
 * Notes written back, then read back.
 *
 * Echoed from disk rather than from the message, so the panel and
 * the file cannot disagree about what was saved.
 */
export async function onNotes(controller: SddController, notes: ReviewNote[]): Promise<void> {

    const found = await current(controller);

    if (!found)
        return fail(controller, `'${controller.specName}' is no longer under the spec root.`);

    writeNotes(found.spec.folder, controller.workspace, notes);

    post(controller, { type: "notes", notes: readNotes(found.spec.folder, controller.workspace) });
}

/**
 * The document as it stood before the last phase touched it.
 *
 * A spec with no snapshot answers with no content, which the view
 * reads as "nothing to compare" and marks nothing. Answering with
 * an empty document instead would mark every line of a first
 * draft as new, which is true and worthless.
 */
export async function onBaseline(controller: SddController, artifact: string): Promise<void> {

    const found = await current(controller);

    if (!found)
        return;

    post(controller, { type: "baseline", path: artifact, content: baseline(found.spec.folder, controller.workspace, artifact) });
}
