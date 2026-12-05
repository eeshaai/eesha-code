import * as os from "os";
import * as path from "path";
import { logger } from "../../../core/logging/logger";
import { SddCore, WORKFLOWS_DIR } from "../../SddCore";
import { PanelWidths, ToSddView } from "../../../shared/sddMessages";
import { RunEvent, lineFrom, sessionRuns, supersededSpend } from "../../../core/events/runEvents";
import { loadEngineSettings } from "../../../core/settings/engineSettings";
import { LAYOUT_KEY, type SddController } from "../SddController";
import { freshCore } from "./phaseChats";
import { current } from "./documents";

/*
 * What the spec panel tells its page: spending, layout, the sessions pane, feature flags, plugin pages, running commands and why something failed.
 */

/**
 * Tells the view what each phase's hidden earlier conversations
 * charged, so the total it shows covers every run of the phase and
 * not only the lines on screen - see `supersededSpend`. One phase
 * when `stageId` is given (right after its lines were cleared),
 * every phase otherwise (on replay).
 */
export function postSpent(controller: SddController, events: readonly RunEvent[], stageId?: string): void {

    const spent = supersededSpend(events);

    const owners = stageId === undefined ? [...spent.keys()] : [stageId];

    for (const owner of owners) {

        const carried = spent.get(owner);

        post(controller, {
            type: "spent",
            stageId: owner,
            spent: carried?.spent ?? [],
            models: carried?.models ?? []
        });
    }
}

/** The column widths the person last dragged, and the sessions pane's list. */
export function postLayout(controller: SddController): void {

    post(controller, {
        type: "layout",
        widths: controller.host.profileStore.get<PanelWidths>(LAYOUT_KEY)
    });

    postSessionRuns(controller);
}

/**
 * Every session run this spec has had, for the sessions pane - the
 * list only, without the lines.
 */
export function postSessionRuns(controller: SddController): void {

    post(controller, {
        type: "sessionRuns",
        runs: sessionRuns(controller.events.read()).map(({ lines, ...run }) => {

            void lines;

            return run;
        })
    });
}

/**
 * The lines of one run, for the pane to show a run the panel's own
 * log no longer holds - one a re-run or New Session cut off.
 * Nothing is posted for a run that is not in the file.
 */
export function postSessionLines(controller: SddController, ownerId: string, iteration: number): void {

    const run = sessionRuns(controller.events.read())
        .find(one => one.ownerId === ownerId && one.iteration === iteration);

    if (!run)
        return;

    post(controller, {
        type: "sessionLines",
        ownerId,
        iteration,
        lines: run.lines.flatMap(event => {

            const line = lineFrom(event, ownerId);

            return line ? [line] : [];
        })
    });
}

/**
 * The feature flags the sessions pane reads.
 *
 * For example `sessionCost`: whether the usage card draws what a
 * session has cost. A settings file that does not parse leaves every
 * flag off, which is also the default - the phases themselves report
 * that file's error when they run, so this stays quiet about it.
 */
export async function postFeatures(controller: SddController): Promise<void> {

    const settings = await loadEngineSettings(controller.workspace, {
        profileDir: path.join(os.homedir(), WORKFLOWS_DIR)
    }).catch(() => undefined);

    post(controller, {
        type: "features",
        sessionCost: settings?.features.sessionCost === true,

        // On only when the settings say so. When settings cannot
        // be read at all, every flag reads as off.
        docDiff: settings?.features.docDiff === true
    });
}

/**
 * Why the phase, or the panel, did not do what was asked.
 *
 * Logged as well as shown. A toast is gone the moment it is
 * dismissed and a panel row goes with the panel, so a failure that
 * lands only there leaves nothing to paste when someone reports it
 * an hour later - which is the whole reason for a log file.
 *
 * The message, not the stack. Sourcemaps do not ship,
 * so a stack off the bundle names lines nobody can look up. The same
 * reasoning `messageOf` in `core/logging/logger.ts` already carries.
 *
 * `stageId`, when a failure belongs to one phase's run, also puts
 * the reason in that phase's own log - the same way `note` does for
 * a refusal. Without it a failed run would leave only a toast: the
 * popup closes, the tab still says nothing happened, and reopening
 * the panel shows a phase with a `start` and no `end` message,
 * which explains that something died but never says what.
 */
export function fail(controller: SddController, text: string, stageId?: string): void {

    if (controller.gone)
        return;

    // Why a start asked by `startPhase` made no chat.
    if (controller.startAsked && (stageId === undefined || stageId === controller.startAsked.stageId))
        controller.startAsked.problem ??= text;

    logger.error(`Spec '${controller.specName}': ${text}`);

    if (stageId)
        post(controller, { type: "log", stageId, text: `${text}\n`, stream: "stderr" });

    post(controller, { type: "error", text });
    controller.host.showError(`${controller.specName}: ${text}`);
}

/** Tells the view which row commands are running now. */
export function postCommands(controller: SddController): void {

    post(controller, { type: "commands", running: [...controller.commandStops.keys()] });
}

/**
 * Why nothing happened.
 *
 * Into the panel's own log as well as a toast, because the log is
 * where someone watching a phase is already looking - and a refusal
 * that leaves no trace there reads as a button that does not work.
 *
 * `stageId` defaults to `this.implementStage` - the style's own
 * terminal stage, learned in `stages()` - rather than the literal
 * word "implement". A style is free to call that stage anything it
 * likes, and a refusal filed under a stage id no tab in the view
 * answers to is a refusal nobody sees.
 */
export function note(controller: SddController, text: string, stageId = controller.implementStage): void {

    if (controller.gone)
        return;

    // Why a start asked by `startPhase` made no chat.
    if (controller.startAsked && stageId === controller.startAsked.stageId)
        controller.startAsked.problem ??= text;

    post(controller, { type: "log", stageId, text: `${text}\n` });
    controller.host.showInfo(`${controller.specName}: ${text}`);
}

/**
 * The page of the plugin this spec's phases run on - `sdd.uses`,
 * one for the whole workspace - made ready by the host for its page.
 * Same rule as the run panel: a plugin nothing here calls gets no
 * tab. Nothing to send to when no tab is open.
 */
export async function postPluginApps(controller: SddController): Promise<void> {

    if (!controller.surface)
        return;

    let core: SddCore;

    try {

        core = await freshCore(controller);

    } catch (error) {

        // A broken settings.json is reported by `send`, where the
        // panel can show it; here it only means no app tab.
        logger.warning(`No plugin app tabs for '${controller.specName}': ${String(error)}`);

        return;
    }

    const { apps, sandboxed } = controller.host.pluginApps(new Set([core.config.ai.uses]));

    post(controller, { type: "pluginApps", apps, sandboxed });
}

export function post(controller: SddController, message: ToSddView): void {

    if (controller.gone)
        return;

    // The chat of a phase `startPhase` started was just made: its
    // caller is answered now, with or without a page to post to.
    if (message.type === "phaseChat" && controller.startAsked?.stageId === message.stageId) {

        const asked = controller.startAsked;

        controller.startAsked = undefined;
        asked.answer(message.chatId);
    }

    // The one place a line reaches the view is the one place it is
    // written down. A second path for "and also record it" is a path
    // somebody forgets on the next line they add. Written down
    // whether or not a page is open right now - a phase kept
    // running after its tab closed still needs its lines on disk
    // for the reopen that replays them. The view gets the line as
    // written, a tool call's long texts left in files of their own.
    if (message.type === "log" && !controller.replaying) {

        const kept = controller.events.log({
            ownerId: message.stageId,
            at: Date.now(),
            stream: message.stream ?? "stdout",
            text: message.text,
            ...message.meta
        });

        if (message.meta && ("wholeInput" in message.meta || "wholeOutput" in message.meta)) {

            const { ownerId: _owner, at: _at, stream: _stream, text: _text, ...meta } = kept;

            message = { ...message, meta };
        }
    }

    // No tab showing this spec right now - see `detach`. The
    // line above already put this on disk; there is no view to
    // hand it to. A question is the one line that cannot wait for
    // the tab to come back: the agent is stopped until it is
    // answered, so the person is told it is there.
    if (!controller.surface) {

        if (message.type === "log" && message.meta?.kind === "ask" && !controller.replaying)
            controller.host.announceAsk(`spec '${controller.specName}'`, message.meta.prompt ?? message.text, message.meta.permission,
                () => current(controller).then(found => found && controller.host.showSpec(found.spec)));

        return;
    }

    // A question needs a person, not just a tab open somewhere -
    // brought to the front even if they are looking at something
    // else, the same as any other prompt for input would be.
    if (message.type === "log" && message.meta?.kind === "ask")
        controller.surface.reveal();

    // Never throws: the server drops a message for a tab that has gone.
    controller.surface.post(message);
}
