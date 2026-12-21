import * as fs from "fs";
import * as path from "path";
import { unansweredQuestions } from "../documents/openQuestions";
import { logger } from "../../core/logging/logger";
import { WORKFLOWS_DIR } from "../SddCore";
import { OpenQuestionRef } from "../../shared/runMessages";
import { ToPanel } from "../../shared/sddMessages";
import { EventWriter } from "../../core/events/EventWriter";
import { specEventsPath } from "../../core/events/eventFile";
import { WORKFLOWS_SUBDIR } from "../../core/loader/constants";
import type { PhaseOwner } from "../../chat/chatHost";
import type { SddDisposable, SddHost, SddSurface } from "./sddHost";
import { ImplementRun } from "./implementRun";
import { fail, note, post, postPluginApps, postSessionRuns } from "./sddController/posting";
import { current, send } from "./sddController/documents";
import { freshCore, newChat, phaseOwner } from "./sddController/phaseChats";
import { workflowFile } from "./sddController/stages";
import { onMessage } from "./sddController/messages";
import { startPhase } from "./sddController/launch";

/** Where the spec panel's column widths are kept - one set for every spec, so a width dragged once holds. */
// Percent of the panel, as the UI library's split keeps it.
export const LAYOUT_KEY = "sdd.panelLayout.percent";

/**
 * One spec, worked from a panel: the phases, the waves, a phase's run,
 * review notes, handover, open questions, Run till here and Start from
 * here, Stop after current session, and tasks done by hand.
 *
 * It answers the messages of `SddRunView` - the same component the run
 * panel uses, so the phase rail and its tabs (Doc, Logs, Prompt, Revise,
 * Tasks), Start, the implement lens and Open session exist once -
 * from a spec folder instead of from a
 * workflow run.
 *
 * No server code in here: everything the app around it
 * owns - the page, saved values, pop-ups, terminals, the folder watch -
 * goes through its {@link SddHost}. The workspace folder is handed in by
 * the caller and never looked for here. The server (`src/server/sddSpecs.ts`)
 * runs this.
 *
 * The implementation phase - waves, `Run:` tasks, the wait between
 * sessions, Stop after current session - is in implementRun.ts. The
 * conversations are phase chats: normal sessions, which the chat code
 * runs. SDD hands them their turns and is asked on every turn typed in
 * them - see `phaseOwner`.
 */
export class SddController {

    /**
     * What lives for as long as the spec is being worked on, closed tab
     * or not: the folder watcher and the session listener. Torn down
     * only in {@link teardown} - never by a tab closing on its own.
     */
    private readonly disposables: SddDisposable[] = [];

    /**
     * The page currently showing this spec, or none. `undefined`
     * between a tab closing and either a reopen or this instance being
     * torn down - see {@link detach}. A phase in flight does not wait on
     * this: `post` writes every line to disk regardless, and a reopen
     * replays it.
     */
    surface: SddSurface | undefined;

    busy = false;

    /** The stage the busy flag was raised for - where a stop is logged. */
    busyStage?: string;

    /**
     * This spec's history on disk - every phase, every revise, from the
     * first draft on.
     *
     * One file for the life of the spec: a revise is another episode of
     * the same story, and reading why the first draft chose what it
     * chose is most of what someone opens the history for. Nothing
     * prunes it.
     *
     * Created here rather than passed in so the panel owns the one
     * writer for its own file - see the one-writer rule in
     * {@link EventWriter}.
     */
    readonly events: EventWriter;

    /**
     * The implementation in flight - the plan's waves as lanes, the wait
     * between sessions, "Stop after current session" - see
     * implementRun.ts.
     */
    readonly waves: ImplementRun;

    /**
     * True only while the panel is posting lines it just read back.
     *
     * Every line the panel sends to the view goes through `post`, which
     * is also where it is written down - one choke point, so a new
     * caller cannot forget. Replay sends lines that are already in the
     * file, and without this each panel open would write the whole
     * history again.
     */
    replaying = false;

    /**
     * Every way to stop the phase in flight, when one is. A set, not a
     * slot: `runPhase` routes both the plugin's cancel handlers and any
     * process kill through the same hook, and a single slot would keep
     * only whichever registered last. Cleared with the busy flag.
     */
    readonly phaseStops = new Set<() => void>();

    /** The plan rows' commands running now, by command, with how to stop each - the row's button is Stop while it runs. */
    readonly commandStops = new Map<string, () => void>();

    /** Set by Stop (and by dispose), read by the plugin's cancellation checks. */
    cancelRequested = false;

    /**
     * This instance is finished with - see {@link teardown}. Work that
     * was already in flight when it happened still resolves, and what
     * it finds is a spec nobody is watching any more: the folder may be
     * gone, and a fresh panel may already be open on the same spec. So
     * nothing it has to say is shown - no toast, no log line, no event
     * written. Everything the instance had to report, it reported
     * before teardown, which is the last thing each of its callers do.
     */
    gone = false;

    /**
     * The stage an implementation conversation's output is filed under.
     *
     * Learned from the style on the first send, and given a default
     * rather than left undefined: a log line with no bucket is a log
     * line nobody sees, and the built-in styles all call it this.
     */
    implementStage = "implement";

    /** Watches this spec's folder. Replaced if the spec moves, disposed with the controller. */
    watcher: SddDisposable | undefined;

    /** The folder currently being watched, so an unchanged path does not rebuild the watcher. */
    watching: string | undefined;

    /**
     * Every document handed to the view, and the text it was last
     * handed. The view asks for a document once and keeps it, so when
     * the file changes on disk underneath it - an agent ticking a box
     * through `task_done`, a hand edit, a pull - this is how the panel
     * knows which documents to send again, and can skip one that did
     * not change. Keyed by the path the view asked with, so no path
     * from the watcher has to be matched against it.
     */
    readonly served = new Map<string, string>();

    /**
     * A conversation to put on screen once the view can take it - see
     * {@link focus}. Held until the page says `ready`, since a message
     * posted to a view still loading is lost.
     */
    private pendingFocus?: string;

    /** The page has said `ready` since it was last attached. */
    viewReady = false;

    /**
     * A start asked for by {@link startPhase}, until its phase chat is
     * made or the start is refused. `problem` is the first reason given
     * for that phase in the meantime - see `fail` and `note`.
     */
    startAsked?: { stageId: string; answer(chatId: string): void; problem?: string };

    /**
     * @param workspace the folder the spec's phases run in, and where
     * its settings are read. Handed in by the caller - never looked for
     * here.
     */
    constructor(
        readonly host: SddHost,
        readonly workspace: string,
        readonly specName: string
    ) {

        this.events = new EventWriter(
            specEventsPath(workspace, specName),
            `sdd:${specName}`,
            error => logger.warning(`Spec '${specName}': could not record an event. ${(error as Error).message}`));

        // Its getters and setters reach this instance's own state, so
        // the run and the rest of the spec share one busy flag.
        const self = this;

        this.waves = new ImplementRun({
            host,
            specName,
            workspace,
            events: this.events,
            get busy() { return self.busy; },
            set busy(on) { self.busy = on; },
            get busyStage() { return self.busyStage; },
            set busyStage(stage) { self.busyStage = stage; },
            get cancelRequested() { return self.cancelRequested; },
            set cancelRequested(on) { self.cancelRequested = on; },
            phaseStops: this.phaseStops,
            get attached() { return self.attached; },
            post: message => post(this, message),
            note: (text, stageId) => note(this, text, stageId),
            fail: (text, stageId) => fail(this, text, stageId),
            current: () => current(this),
            core: pick => freshCore(this, pick),
            send: () => send(this),
            teardown: () => this.teardown(),
            newChat: (phase, label) => newChat(this, phase, label),
            postSessionRuns: () => postSessionRuns(this),
            workflowFile: name => workflowFile(this, name)
        });

        this.disposables.push(

            // The folder is the state, so the panel follows the disk: a
            // document written by a phase, edited by hand, or arriving
            // in a pull all mean the same thing here. Which folder is
            // known only once the spec has been read, so the watcher is
            // set up by the first send rather than here - see `follow`.
            { dispose: () => this.watcher?.dispose() }
        );
    }

    /**
     * Draws this spec on a page - the first one, or a reopen after a
     * tab closed on a phase that kept running. Everything that outlives
     * a closed tab (the watcher, the session listener, `busy` itself) is
     * already set up by the time this runs.
     */
    attach(surface: SddSurface): void {

        this.surface = surface;
        this.viewReady = false;
    }

    /**
     * The page closed. Not the same as this spec being done with: a
     * drafting phase left running with its surface gone should keep
     * writing into the repository exactly as a workflow run does - closing a
     * tab by accident must not cost the run.
     *
     * `busy`, the events writer, the watcher and the session listener
     * all outlive this - {@link teardown} is where those go, and it runs
     * from here only when there is nothing left for them to watch.
     */
    detach(): void {

        this.surface = undefined;

        if (!this.busy)
            this.teardown();
    }

    /** Whether a page shows this spec right now. */
    get attached(): boolean {

        return this.surface !== undefined;
    }

    /**
     * One message from the page. Every handler's last resort is here: a
     * `void` call on a rejected promise is silent - the click lands, the
     * work throws somewhere nobody wrapped, and the panel shows neither a
     * result nor an error.
     */
    receive(message: ToPanel): void {

        void onMessage(this, message).catch(error => fail(this, (error as Error).message));
    }

    /**
     * A phase or implementation chat to open on, with its conversation
     * showing - the chat's history list names one. Shown by
     * {@link postFocus} once the page can take it.
     */
    focus(ownerId: string | undefined): void {

        this.pendingFocus = ownerId;
    }

    /** Puts the conversation asked for by {@link focus} on screen, when the page is ready for it. */
    postFocus(): void {

        if (!this.pendingFocus || !this.viewReady)
            return;

        post(this, { type: "focus", ownerId: this.pendingFocus });
        this.pendingFocus = undefined;
    }

    /** Draws the spec again from disk. */
    refresh(): Promise<void> {

        return send(this);
    }

    /** See startPhase in sddController/launch.ts. */
    startPhase(stageId: string, note?: string, revise = false): Promise<{ chatId: string } | { problem: string }> {
        return startPhase(this, stageId, note, revise);
    }

    /**
     * The instance itself is done: nothing is running, and nothing is
     * showing it. Tells the host (so a later open starts clean rather
     * than finding a dead entry) and lets go of the watcher and the
     * session listener - the two things a closed tab alone does not
     * touch.
     *
     * Called from {@link detach} when the tab closes on an idle
     * spec, and from the end of a phase that finished after its tab had
     * already closed - see `run` and `implement`.
     */
    teardown(): void {

        this.gone = true;

        this.waves.cancelNextLaneTimer();

        this.host.released();

        for (const disposable of this.disposables)
            disposable.dispose();
    }

    /** See phaseOwner in sddController/phaseChats.ts. */
    phaseOwner(chatId: string, phase: string): PhaseOwner {
        return phaseOwner(this, chatId, phase);
    }

    /** Where this workspace keeps its workflow files. */
    get workflowsDir(): string {

        return path.join(this.workspace, WORKFLOWS_DIR, WORKFLOWS_SUBDIR);
    }

    /** See postPluginApps in sddController/posting.ts. */
    postPluginApps(): Promise<void> {
        return postPluginApps(this);
    }
}

/**
 * The unanswered questions in one document, or nothing.
 *
 * `undefined` rather than an empty array for the ordinary case, so the
 * message carries the field only for a document that actually holds
 * one - and a view finding nothing has nothing to refuse.
 *
 * An unreadable file is treated as having none. It has already been
 * seen to have content by this point, so a failure here is a race with
 * something writing it, and refusing every advance button over a
 * transient read error would be the worse answer.
 */
export function unansweredIn(artifact: string): OpenQuestionRef[] | undefined {

    try {

        const questions = unansweredQuestions(fs.readFileSync(artifact, "utf8"))
            .map(question => ({ ...(question.id ? { id: question.id } : {}), text: question.text }));

        return questions.length ? questions : undefined;

    } catch {

        return undefined;
    }
}

/** Whether `file` is `folder` or anywhere under it. Both are made absolute first. */
export function inside(folder: string, file: string): boolean {

    const relative = path.relative(path.resolve(folder), path.resolve(file));

    return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}
