import * as fs from "fs";
import * as path from "path";
import { hasContent } from "../../loader/hasContent";
import { PluginContext, PluginResult } from "../../plugins/Plugin";
import { AgentSession } from "../AgentSession";
import { PROVIDERS_KEY } from "../providerBlocks";
import { McpSelection, parseMcpSelection } from "../providers/mcpConfig";
import { alwaysAttachments, fileMatchAttachments, findSteering, mentionedSteering, taggedEntries, unknownMentions } from "../steering/steering";
import { departure, extraFrom, held, resolveSystemInstructions, steeringFlag, withContext, withTarget, type AgentInputs, type AgentPluginDeps } from "./index";
import { collect, errorDetail, prepare, sendAndWaitWithRetries } from "./turn";

/*
 * Running the ai@1 plugin, built with its dependencies so a test can drive all of it.
 */

/** Why a call ended when Stop came before its message was sent. Never shown: a stopped call says "Cancelled". */
const STOPPED_BEFORE_SEND = "Stopped before the message was sent.";

/**
 * The new session, or a throw as soon as `signal` aborts. A session that
 * is ready after that is closed, so its process does not stay behind.
 */
async function unlessStopped(starting: Promise<AgentSession>, signal: AbortSignal): Promise<AgentSession> {

    let onAbort: () => void = () => undefined;

    const stopped = new Promise<never>((_resolve, reject) => {

        onAbort = () => reject(new Error(STOPPED_BEFORE_SEND));

        if (signal.aborted)
            onAbort();
        else
            signal.addEventListener("abort", onAbort, { once: true });
    });

    try {

        return await Promise.race([stopped, starting]);

    } catch (error) {

        if (signal.aborted)
            void starting.then(late => late.dispose()).catch(() => undefined);

        throw error;

    } finally {

        signal.removeEventListener("abort", onAbort);
    }
}

/**
 * Built with its dependencies, so a test can drive the whole plugin
 * against a fake provider.
 */
export function createExecute(deps: AgentPluginDeps) {

    return async function execute(args: AgentInputs, ctx: PluginContext): Promise<PluginResult> {

        const aborter = new AbortController();

        ctx.onCancel(() => aborter.abort());

        if (ctx.cancelled)
            aborter.abort();

        // Blocks are resolved before a plugin runs - by the host for a
        // workflow step, by SDD for a phase. One arriving here means a
        // caller skipped that, and passing it on would hand every
        // runtime's options to this one.
        if (args[PROVIDERS_KEY] !== undefined)
            return {
                success: false,
                message: `'${PROVIDERS_KEY}' reached ai@1 unresolved. It is resolved before the plugin runs; `
                    + "a direct caller has to apply the running runtime's block itself."
            };

        const prepared = await prepare(deps, args);

        // Before the session starts, so a configuration error reads as
        // one.
        if ("message" in prepared)
            return { success: false, message: prepared.message };

        // `providerId` is not logged here: the host's `Args:` block
        // already prints `provider`.
        const { provider } = prepared;

        const absoluteTarget = args.target
            ? path.isAbsolute(args.target) ? args.target : path.join(ctx.cwd, args.target)
            : undefined;

        // A wrong shape is a workflow file mistake and must fail the task.
        if (args.files !== undefined && (
            !Array.isArray(args.files)
            || args.files.some(file => typeof file !== "string")))
            return {
                success: false,
                message: "'files' must be a list of paths relative to the working directory, e.g. files: [src/api/users.ts]."
            };

        if (args.refuseWrites !== undefined && (
            !Array.isArray(args.refuseWrites)
            || args.refuseWrites.some(file => typeof file !== "string")))
            return {
                success: false,
                message: "'refuseWrites' must be a list of paths relative to the working directory, e.g. refuseWrites: [specs/one/tasks.md]."
            };

        // Same for `mcp:`. Shape only; the names are checked when the
        // provider resolves the declarations.
        let mcp: McpSelection | undefined;

        try {

            mcp = parseMcpSelection(args.mcp);

        } catch (error) {

            return { success: false, message: error instanceof Error ? error.message : String(error) };
        }

        const agentMode = typeof args.agentMode === "string" && args.agentMode.trim()
            ? args.agentMode.trim()
            : undefined;

        const effort = typeof args.effort === "string" && args.effort.trim()
            ? args.effort.trim()
            : undefined;

        // Read now, once, so a missing file fails the task here rather
        // than deep inside a provider that has no `ctx.log` of its own.
        let systemInstructions: string | undefined;

        try {

            systemInstructions = resolveSystemInstructions(args.systemInstructions, ctx.cwd);

        } catch (error) {

            return { success: false, message: error instanceof Error ? error.message : String(error) };
        }

        let session: AgentSession | undefined;

        // Set only where the success result is built, so every failure
        // path (throw, missing target, cancellation) leaves the session
        // behind to be read.
        let succeeded = false;

        // Set once a detached session is held by the registry, which
        // then owns its end - see `finally`.
        let handedToRegistry = false;

        // Hoisted so `finally` can stop this call's listener before the
        // session is held; otherwise a later turn on a kept session
        // would log through both listeners.
        let seen: ReturnType<typeof collect> | undefined;

        try {

            // How long the session took to be ready - see the line below.
            const opening = Date.now();

            // A held session from an earlier `keep: true` run. Not found
            // is not an error - a new session starts below.
            const continuing = args.continueSession ? deps.sessions.get(args.continueSession) : undefined;

            // The `onCancel` registered above reaches this call's own
            // `aborter`, and a fresh session is wired to that signal at
            // creation, a few lines down. A continued session is not -
            // it was created on an earlier call, whose own `aborter`
            // cannot be reached again. Without this handler a Stop
            // pressed on this turn would do nothing. `abort()` is every
            // provider's own turn-stop, so a second handler reaches it
            // directly. This only fires from this call's own cancel
            // hook, which only fires from this call's own Stop - one
            // phase's Stop does not reach another phase's turn.
            if (continuing)
                ctx.onCancel(() => void continuing.abort());

            // The same for the agent's mode: switched in place, so a
            // mode picked mid-conversation holds from this turn on.
            await continuing?.setAgentMode?.(agentMode);
            await continuing?.setEffort?.(effort);

            // The project's steering files, found before a session is
            // built so its `steering` tool can list their tags. A held
            // session already has its tools. A resumed one is built
            // again, so it needs them too.
            // Nothing at all while the `steering` feature flag is off.
            const steeringOn = await steeringFlag(deps);

            const found = continuing || !steeringOn
                ? { files: [], skipped: [] }
                : await findSteering([ctx.cwd, ...deps.providers.directories()]);

            // What goes on a new chat's first message: every `always`
            // file, and every `fileMatch` file whose pattern matches one
            // of the files this chat is known to work on. None on a
            // continued chat, which already has them.
            const steering = args.continueSession
                ? []
                : [...alwaysAttachments(found.files), ...fileMatchAttachments(found.files, args.files ?? [])];

            // The tool does not offer a file the chat was already given.
            const tagged = taggedEntries(found.files)
                .filter(entry => !steering.some(one => one.path === entry.path));

            const started = continuing ?? provider.createSession({
                workingDirectory: ctx.cwd,
                env: ctx.env,
                model: args.model,
                mcp,
                extra: extraFrom(args),

                // Told as a standing instruction on the providers that
                // support one (see `AgentSessionConfig.target`), on top
                // of the `## Target` paragraph `withTarget` still puts in
                // the prompt below - a provider with no system-prompt
                // channel of its own still gets it that way.
                target: args.target,

                // Resolved above - text as written, or a `file://` path
                // already read. See `AgentSessionConfig.systemInstructions`.
                systemInstructions,

                // Absolute for the provider; the tool reads and writes it.
                ...(args.plan
                    ? { plan: path.isAbsolute(args.plan) ? args.plan : path.join(ctx.cwd, args.plan) }
                    : {}),
                ...(args.checkPlan
                    ? { checkPlan: path.isAbsolute(args.checkPlan) ? args.checkPlan : path.join(ctx.cwd, args.checkPlan) }
                    : {}),
                ...(args.refuseWrites?.length
                    ? { refuseWrites: args.refuseWrites.map(one => path.isAbsolute(one) ? one : path.join(ctx.cwd, one)) }
                    : {}),

                // Tagged steering files, for the `steering` tool.
                ...(tagged.length ? { steering: tagged } : {}),

                // The registry only holds what this process started, so
                // it is empty after a restart. The runtimes keep their
                // own transcripts on disk, so the id is still handed
                // over. A provider that cannot reopen it starts fresh
                // and says so.
                ...(args.continueSession ? { resume: args.continueSession } : {}),

                signal: aborter.signal,

                // `=== true` so only a deliberate setting turns it on: a
                // truthy string in a workflow file is not a person at a
                // panel.
                interactive: args.interactive === true,

                // Which conversation the session belongs to: the host's
                // permission check files its saved answers under it.
                chat: `${ctx.runId}/${ctx.taskId}`,

                ...(agentMode ? { agentMode } : {}),

                ...(effort ? { effort } : {}),

                // Wrapped, because `ctx.log` is a method on the host's
                // context and a detached reference would lose its task.
                log: (text, stream) => ctx.log(text, stream),

                // The values of the runtime's own settings entry are
                // registered, so a credential an agent echoes comes back as `***`.
                registerSecret: value => ctx.registerSecret?.(value)
            });

            // Stop does not wait for a new session to start: nothing was
            // sent to it, so it is closed when it is ready. A reopened
            // conversation is waited for: the next message may reopen it,
            // and two processes must not hold the same one.
            session = started instanceof Promise && !args.continueSession
                ? await unlessStopped(started, aborter.signal)
                : await started;

            // Reported before the first turn, so a surface can offer to
            // open the conversation while the agent is still in it.
            // Held here or reopened by the provider reads the same.
            const carriedOn = continuing !== undefined || session.resumed === true;

            // A continue that cannot be honoured is a failed call, not a
            // fresh start. The person asked for that conversation; a new
            // one starting cold behind their back would re-read the
            // repository and answer with none of what was said. The
            // provider has already logged why it could not reopen the
            // transcript. The session it opened instead is let go here,
            // before it is reported or held, so nothing records its id.
            if (args.continueSession && !carriedOn) {

                const fresh = session;

                session = undefined;

                await fresh.dispose();

                // `resumeFailure` is the provider's own answer to "why
                // not", when it has one - "the transcript is gone" reads
                // very differently from "the lookup itself kept failing",
                // and a generic line covering both would flatten that
                // difference away. `departure` is a second, separate
                // fact - what this server's own registry saw happen to
                // the id - and worth keeping alongside rather than
                // instead of, since a provider with no reason to give
                // still leaves that question worth answering.
                throw new Error(
                    `Could not continue session ${args.continueSession}: `
                    + (fresh.resumeFailure ? `${fresh.resumeFailure}. ` : "the runtime could not reopen it. ")
                    + `This server - ${departure(deps.sessions, args.continueSession)} `
                    + `Nothing was sent. Start a new session to go on. ${held(deps.sessions)}`);
            }

            ctx.log(carriedOn ? `Continuing session: ${session.id}` : `Session: ${session.id}`, "system");

            // Starting or reopening the runtime's session happens before
            // the message's own line, so its time shows nowhere else.
            ctx.log(`Session ready in ${((Date.now() - opening) / 1000).toFixed(1)}s.`, "system");

            ctx.reportSession(session.id);

            // Held with no policy (no `untilIdle`, no timer) so a panel
            // can find the session by id during the turn and answer a
            // question the agent asks. The `finally` below decides its
            // lifetime: `keep` and `detach` re-hold it with their own
            // policy, everything else ends it through the registry. A
            // continued session is already there.
            if (!continuing)
                deps.sessions.hold(ctx.runId, session, {});

            seen = collect(session, ctx);

            // Told relative, verified absolute (see `absoluteTarget`).
            const composed = withContext(
                withTarget(args.prompt, args.target, ctx.cwd), args.context);

            // The steering files worked out above go on even a `verbatim`
            // message, since they are files, not prompt text. A file the
            // caller already attached is not added twice.

            // Said once, on the chat that could have used the file.
            if (!args.continueSession)
                for (const one of found.skipped)
                    ctx.log(`Steering file ${one.relative} was skipped: ${one.problem}.`, "system");

            // A message a person typed (`verbatim`) can name a `manual`
            // steering file as `@name`, for this message only - on a new
            // chat or a continued one. Only in what they typed (`shown`
            // when the prompt has more): the lines Eesha Code puts under
            // it - `>` paths, folders, background work - are not theirs.
            const mentioned = args.verbatim && steeringOn && args.automatic !== true
                ? await mentionedSteering(typeof args.shown === "string" ? args.shown : args.prompt, [ctx.cwd, ...deps.providers.directories()])
                : { attachments: [], unknown: [] };

            const notFound = unknownMentions(mentioned.unknown);

            if (notFound)
                ctx.log(notFound, "system");

            const attached = new Set<string>();

            const attachments = [...(args.attachments ?? []), ...steering, ...mentioned.attachments].filter(one => {

                const key = path.resolve(one.path).toLowerCase();

                return attached.has(key) ? false : (attached.add(key), true);
            });

            const message = {

                // The title leads: chat histories name a session by its
                // opening text. `verbatim` sends the prompt as given.
                // Attachments still go either way: they are files, not
                // prompt text.
                prompt: args.verbatim
                    ? args.prompt
                    : args.title ? `${args.title}\n\n${composed}` : composed,
                ...(attachments.length ? { attachments } : {})
            };

            // The composed prompt, so that context documents and the
            // target instruction show in the log.
            // `prompt` is not a provider event kind: this is the one
            // line in the conversation the engine wrote itself, and a
            // surface needs it to tell the question from the answer.
            // Attachments go on the line too, since they are not in the
            // text. `shown` replaces the text on a verbatim send - see
            // its doc.
            // Stop was pressed while the session was being made ready: the
            // runtime had no turn to stop then, so the message must not go.
            if (ctx.cancelled)
                throw new Error(STOPPED_BEFORE_SEND);

            ctx.log(args.verbatim && typeof args.shown === "string" ? args.shown : message.prompt, "stdout", {
                kind: "prompt",
                ...(message.attachments?.length ? { attachments: message.attachments } : {})
            });

            // The session is handed to the registry, not to `finally`,
            // so it is not torn down before anyone can join it. Nothing
            // is listed or verified: "no files were changed" would be
            // misleading, and an unwritten target is not a failure yet.
            if (args.detach) {

                await session.send(message);

                // The task stops listening and the registry starts. A
                // subscription that outlived its task would log into a
                // context nobody is reading.
                seen.stop();

                // `detach`'s own policy is "hold until idle" - the right
                // default for a task nobody is going to talk to again.
                // `keep` means the opposite of that by definition ("hold
                // instead of disposing it"), so a caller naming both
                // gets `keep`'s policy: held with no backstop, the same
                // as a waited turn with `keep: true` and no `detach`.
                deps.sessions.hold(ctx.runId, session, args.keep
                    ? {}
                    : { untilIdle: true, maxHoldMs: deps.maxHoldMs });

                handedToRegistry = true;

                ctx.log(`Session ${session.id} started.`, "system");

                return { success: true, session: { id: session.id } };
            }

            // No backstop with a person at the panel: a turn waiting on
            // their answer would trip it, and Stop is their way out. The
            // hour stays for an unattended run, where nothing else ends
            // a session that never reports idle unless the task set its
            // own `timeout:`.
            await sendAndWaitWithRetries(session, message, ctx, args.interactive === true ? null : undefined);

            // "What changed" is what a person needs at the gate that
            // follows.
            if (seen.files.length)
                ctx.log(`Changed ${seen.files.length} file(s):\n  ${seen.files.join("\n  ")}`, "system");
            else
                ctx.log("No files were changed.", "system");

            // The task's contract is the file, not the agent's word. A
            // missing or empty target is a failed task; otherwise the
            // next phase starts from a document that is not there.
            if (absoluteTarget) {

                if (!fs.existsSync(absoluteTarget))
                    return {
                        success: false,
                        session: { id: session.id },
                        message: `The session ended without writing '${args.target}'.`
                    };

                if (!hasContent(absoluteTarget))
                    return {
                        success: false,
                        session: { id: session.id },
                        message: `The session wrote '${args.target}' but left it empty - an empty document does not satisfy the phase.`
                    };

                // A no-op revision leaves the target untouched, so an
                // untouched target is not a failure. But when the session
                // touched files and the target is not among them, say so.
                const touched = seen.files.map(file =>
                    path.normalize(path.isAbsolute(file) ? file : path.join(ctx.cwd, file)).toLowerCase());

                if (seen.files.length && !touched.includes(path.normalize(absoluteTarget).toLowerCase()))
                    ctx.log(
                        `Warning: the session reported writing ${seen.files.join(", ")} - not the target ` +
                        `'${args.target}'. The target exists, but this session may not be what wrote it.`,
                        "system");
            }

            succeeded = true;

            return {
                success: true,
                // Only the closing message. Earlier messages are already
                // in the task's log; repeating them would put the whole
                // conversation into a run variable and the store.
                artifacts: { summary: seen.messages[seen.messages.length - 1] ?? "", files: seen.files },
                // Recorded on the task's row, so a surface can offer to
                // reopen the conversation.
                session: { id: session.id }
            };

        } catch (error) {

            // The message is the headline; the log gets the properties
            // and `cause` chain a one-line message flattens away.
            if (!ctx.cancelled)
                ctx.log(errorDetail(error), "system");

            return {
                success: false,
                ...(session ? { session: { id: session.id } } : {}),
                message: ctx.cancelled
                    ? "Cancelled before the agent finished."
                    : `The agent could not finish: ${error instanceof Error ? error.message : String(error)}`
            };

        } finally {

            // Stopped before the session is held, deleted or disposed.
            // Already done for `detach`; harmless to repeat.
            seen?.stop();

            // A detached session is already the registry's; releasing
            // it here would tear it down before anyone joins. One whose
            // first send failed never got there - a quota error is the
            // usual case - and is kept or ended like a waited turn's, so
            // `keep` still leaves a chat a person can hand over to
            // another runtime and carry forward.
            if (session && !handedToRegistry) {

                if (args.keep && !(succeeded && args.cleanup === true)) {

                    // No `untilIdle` and no `maxHoldMs`: this session is
                    // meant to sit idle until the next revise, and
                    // either would end it.
                    deps.sessions.hold(ctx.runId, session, {});

                    ctx.log(
                        `Session ${session.id} kept open - a later call naming it as 'continueSession' `
                        + "will pick this conversation back up.",
                        "system");

                // `=== true` so a direct caller that named nothing keeps
                // the session, same as the manifest's default. A
                // provider with no `delete` falls back to dispose.
                } else if (succeeded && args.cleanup === true && session.delete) {

                    try {

                        await session.delete();

                        ctx.log(`Session ${session.id} deleted.`, "system");

                        // A delete already ends the session; the registry
                        // only has to stop naming it.
                        deps.sessions.forget(session.id);

                    } catch (error) {

                        // The work is on disk. A failed delete is a log
                        // line, never a failed task.
                        ctx.log(
                            `Could not delete session ${session.id}: `
                            + `${error instanceof Error ? error.message : String(error)}`,
                            "system");

                        await deps.sessions.end(session.id);
                    }

                } else
                    // Through the registry, not `session.dispose()`, so
                    // no dead entry is left for a panel to find.
                    await deps.sessions.end(session.id);
            }
        }
    };
}
