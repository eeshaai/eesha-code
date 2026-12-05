import * as fs from "fs";
import { WORKFLOWS_DIR } from "../../SddCore";
import { ToPanel } from "../../../shared/sddMessages";
import { currentChat } from "../../../core/events/runEvents";
import { WORKFLOWS_SUBDIR } from "../../../core/loader/constants";
import { portable } from "../lanes";
import { LAYOUT_KEY, type SddController } from "../SddController";
import { replay } from "./phaseChats";
import { fail, note, post, postCommands, postPluginApps, postSessionLines } from "./posting";
import { current, mayTouch, onBaseline, onNotes, send, serve } from "./documents";
import { workflowFile } from "./stages";
import { launch, stopPhase } from "./launch";

/*
 * The messages the spec panel's page sends, and running what they ask for.
 */

/** The answers on the card asked before a plugin page starts a phase. */
export const START_PHASE = "Start it";
export const SKIP_PHASE = "Do not start";

export async function onMessage(controller: SddController, message: ToPanel): Promise<void> {

    switch (message.type) {

        case "ready":

            replay(controller);
            void postPluginApps(controller);

            await send(controller);

            controller.viewReady = true;

            return controller.postFocus();

        // A plugin's page asking for something. Answered whatever
        // happens; the page shows the failure.
        case "pluginRequest": {

            const reply = await controller.host.answerPluginRequest(
                message.request,
                {
                    cwd: controller.workspace,
                    root: controller.workspace,

                    // A target is a phase. There is no "run the
                    // whole spec": phases are started one at a time.
                    run: async (target, params) => {

                        if (!target)
                            throw new Error("Name the phase to start - eesha.run(\"design\").");

                        if (params && Object.keys(params).length)
                            throw new Error("A phase takes no params - eesha.run(\"design\") with nothing else.");

                        // A plugin may come with a cloned repository, and a
                        // phase can run the plan's commands: the person says yes first.
                        const choice = await controller.host.choose(
                            `The plugin page '${message.request.ref}' wants to start the phase '${target}'.`,
                            "A phase starts an AI session, and Implement can run the commands in the plan.",
                            [START_PHASE, SKIP_PHASE]);

                        if (choice !== START_PHASE)
                            throw new Error(`The phase '${target}' was not started: the person did not say yes.`);

                        await run(controller, target);
                    }
                });

            return void post(controller, { type: "pluginReply", reply });
        }

        // A citation may name a file that is not there - a PRD moved
        // since the spec cited it, or a path the model got wrong -
        // and the panel asks for whatever a document points at. So a
        // missing file is an answer rather than a throw: empty
        // content, which the view reads as "nothing to check these
        // references against".
        // A path outside the folders this spec works in is answered
        // as missing - see `mayTouch`.
        case "requestDocument":
            return serve(controller,
                message.path,
                mayTouch(controller, message.path) && fs.existsSync(message.path) ? fs.readFileSync(message.path, "utf8") : "");

        case "saveDocument": {

            if (!mayTouch(controller, message.path))
                return fail(controller, `Not saved: ${message.path} is outside this spec's folders.`);

            fs.writeFileSync(message.path, message.content, "utf8");

            serve(controller, message.path, message.content);

            return void send(controller);
        }

        case "open":
            return controller.host.openFile(message.path);

        // A plan row's command button. It runs with no terminal,
        // so what it prints goes to the implementation's Logs tab. Nothing waits
        // for it and nothing is ticked: the box is the person's to
        // tick once it went the way they wanted.
        case "runCommand": {

            // The folder the plan's paths are relative to: the
            // workspace folder holding the spec, not the first
            // folder - in a workspace with several folders those differ.
            const found = await current(controller);

            const cwd = found ? controller.host.folderOf(found.spec.folder) ?? controller.workspace : controller.workspace;

            const stageId = controller.implementStage;
            const command = message.command;

            if (controller.commandStops.has(command))
                return note(controller, `Already running: ${command}`, stageId);

            // The host hands over how to stop it; the row's
            // button is Stop until the command ends.
            return controller.host.sendToTerminal(cwd, command, {
                output: text => post(controller, { type: "log", stageId, text, stream: "stdout" }),
                onStop: stop => {

                    controller.commandStops.set(command, stop);
                    postCommands(controller);
                },
                ended: () => {

                    if (controller.commandStops.delete(command))
                        postCommands(controller);
                }
            });
        }

        case "stopCommand":
            return void controller.commandStops.get(message.command)?.();

        // A plan row's workflow, by name, through the run panel like
        // any other start - with what the row knows of its task
        // answered already and the rest asked.
        case "runWorkflow": {

            const file = workflowFile(controller, message.name);

            if (!file)
                return fail(controller, `No workflow named '${message.name}' under ${WORKFLOWS_DIR}/${WORKFLOWS_SUBDIR} - the plan's Run: line names nothing.`);

            const found = await current(controller);

            const specFolder = found ? portable(found.spec.folder, controller.workspace) : undefined;

            return void controller.host.runWorkflow(
                file,
                message.name,
                { ...(specFolder !== undefined ? { spec: specFolder } : {}), ...message.params });
        }

        case "saveNotes":
            return void onNotes(controller, message.notes);

        case "requestBaseline":
            return void onBaseline(controller, message.path);


        // A wave chat is a normal session: the page goes to it. One
        // from before waves ran in sessions has only its runtime id.
        case "openSession":

            if (typeof message.chatId === "string")
                return post(controller, { type: "phaseChat", stageId: controller.implementStage, chatId: message.chatId });

            return message.sessionId ? void controller.host.openSession(message.sessionId) : undefined;

        case "requestSessionLines":
            return void postSessionLines(controller, message.ownerId, message.iteration);

        case "saveLayout":
            return void controller.host.profileStore.update(LAYOUT_KEY, message.widths);

        // "Send notes to the chat" on the Doc tab: the notes go into
        // the message box of the phase's chat, to read and send there.
        case "notesToChat": {

            if (typeof message.stageId !== "string" || typeof message.text !== "string")
                return;

            const chatId = currentChat(controller.events.read(), message.stageId);

            if (!chatId)
                return note(controller, `${message.stageId} has no chat yet - start it first, then send the notes.`, message.stageId);

            return post(controller, { type: "phaseChat", stageId: message.stageId, chatId, text: message.text });
        }

        case "run":
            return void run(controller, message.stageId, message.revise, message.note);

        case "cancel":
            return void stopPhase(controller);

        case "markDone":
            return void controller.waves.markDone(message.taskId);

        case "stopAfterCurrent":
            return controller.waves.setStopAfterCurrent(message.on);

        case "implement":
            return void controller.waves.implement(message.tasks);

        // No engine gate holds an SDD phase: the walk parks, and a
        // human pressing Start is the approval. Accepted so the
        // view's own gate path is never a dead message.
        case "decide":
            return void send(controller);
    }
}

export async function run(controller: SddController, stageId: string, revise = false, note?: string): Promise<void> {

    const typed = !revise ? note?.trim() : undefined;

    // Typed text on a first pass. A Kiro or Spec Kit phase takes it in
    // its first message - Kiro's own `/spec new X` takes the
    // description that way. An Eesha phase runs `first-note.md`, which
    // puts it under the phase's prompt. Typed in the spec's box beside
    // a spec no session has worked on, or by New spec for Kiro.
    //
    // `revise` runs a document phase again over the document it
    // already wrote, carrying the person's note.
    await launch(controller, stageId, {
        revision: revise
            ? { note: note ?? "" }
            : typed ? { note: typed, first: true } : undefined
    });
}
