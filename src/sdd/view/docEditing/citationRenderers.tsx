import React from "react";
import { Button, Checkbox, UiIcon } from "../../../view/ui";
import { SpecRefLink as SpecRefLinkData, matchesTarget, parseRefLabel, parseRefLink, resolveRef } from "../specRefs";
import { isTaskDone, pendingUnder, reposOf, SpecTask } from "../taskList";
import { NEXT_TITLE, samePath, plainText, SpecRefLink } from "../runViewHelpers";
import type { useBlockEditing } from "./blockEditing";

/** Citations as controls, and the markdown renderers for the plan's rows. */
export function useCitationRenderers(p: Pick<ReturnType<typeof useBlockEditing>, "artifact" | "openFile" | "specStages" | "documents" | "knownByArtifact" | "previewsByArtifact" | "followCitation" | "inlinePlan" | "offset" | "inlineRowAt" | "unitById" | "isWorking" | "queuedTasks" | "outOfOrder" | "blockEdit" | "toggleTask" | "blockedWork" | "startTasks" | "handed" | "setLaunched" | "stopCommand" | "runningCommands" | "runCommand" | "workflows" | "runWorkflow" | "chatFor" | "startUnit" | "openChat">) {

    const { artifact, openFile, specStages, documents, knownByArtifact, previewsByArtifact, followCitation, inlinePlan, offset, inlineRowAt, unitById, isWorking, queuedTasks, outOfOrder, blockEdit, toggleTask, blockedWork, startTasks, handed, setLaunched, stopCommand, runningCommands, runCommand, workflows, runWorkflow, chatFor, startUnit, openChat } = p;

    /**
     * A citation link as a control - or the ordinary link, when it is
     * only a link.
     *
     * The href decides everything. A noun is not matched against the phase names, as that would mean a citation could only ever point inside this spec and `**Wave 1**` would have to be defended against; a path points wherever it points, and a link
     * that is not a citation is not shaped like one.
     */
    const citation = (href: string | undefined, children: React.ReactNode): React.ReactElement => {

        const link = href === undefined ? undefined : parseRefLink(href, plainText(children));

        /*
         * Not a citation, so it stays an ordinary link.
         *
         * A relative one is still worth catching: the href means a file
         * in the repository, and left to itself the page would try to
         * navigate its own frame to a path that is not served - a link
         * that appears to do nothing, or worse, blanks the panel. An
         * absolute URL is left entirely alone, because the browser
         * already opens those.
         */
        if (!link || !artifact) {

            const inside = href !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("//");

            return (
                <a
                    href={href}
                    onClick={inside && artifact
                        ? event => { event.preventDefault(); openFile(resolveRef(artifact, href!)); }
                        : undefined}>
                    {children}
                </a>
            );
        }

        return control(resolveRef(artifact, link.href), link);
    };

    /**
     * The same control, from the plain-text spelling - `_Requirements: 1.2_`, `**Validates: Requirements
     * 1.2**`.
     *
     * **Read, never written.** Specs drafted by other tools carry this
     * spelling. Pointing the panel at a folder somebody else made works
     * with no import step. A document whose citations silently render as
     * italic prose would break that.
     *
     * The noun does the work the href does above, resolved against this
     * spec's stages - which is why this form can only ever point inside
     * the spec, and why the link form exists at all.
     */
    const legacyCitation = (children: React.ReactNode, plain: React.ReactElement): React.ReactElement => {

        const label = parseRefLabel(plainText(children));

        if (!label)
            return plain;

        const stage = specStages.find(candidate =>
            candidate.artifact !== undefined && matchesTarget(candidate.name, label.target));

        // A noun naming no phase is left exactly as written. Plenty of
        // ordinary emphasis ends in a number - `**Wave 1**`, `**Task 2**`
        // - and dressing those as references is worse than not linking.
        if (!stage?.artifact)
            return plain;

        return control(
            stage.artifact,
            { href: "", name: label.target, refs: label.refs },
            label.head);
    };

    /**
     * A resolved citation as the control it is, whichever spelling it
     * arrived in.
     *
     * @param head The exact text before the ids, when the document wrote
     * one worth preserving. The panel is showing a file, so a phrase
     * rendered differently from the line it came from is a small lie the
     * reader meets the moment they press Edit.
     */
    const control = (path: string, link: SpecRefLinkData, head?: string): React.ReactElement => {

        const stage = specStages.find(candidate => samePath(candidate.artifact, path));

        // Read to know whether the numbers are there. A stage says so
        // itself; anything else is known only once it has been fetched,
        // and `cited` above asked for it.
        const text = documents[path];
        const missing = stage ? !stage.exists : text === "";
        const known = knownByArtifact[path];

        return (
            <SpecRefLink
                link={link}
                // A phase gets the word the style calls it by; anything
                // else has only its file name, which is what a reader
                // would call it anyway.
                target={stage ? stage.label ?? stage.name : path.split("/").pop() ?? link.href}
                head={head}
                missing={missing}
                unnumbered={!missing && known !== undefined && known.size === 0}
                known={missing ? undefined : known}
                previews={missing ? undefined : previewsByArtifact[path]}
                onFollow={() => followCitation(path, stage, link.refs)}
            />
        );
    };

    /**
     * The markdown renderers, made once.
     *
     * react-markdown takes these as component *types*, so an object
     * literal in the JSX below would hand React a new type on every
     * render - and a new type is a different component, which React
     * mounts from scratch. The document would be rebuilt whenever
     * anything re-rendered this view, a pointer crossing a paragraph
     * included, and everything the document was holding would go with it:
     * a diagram would fall back to "Drawing diagram" and be parsed and
     * drawn again, and an expanded diagram would close itself. A fence
     * that does not parse would show it plainest, because the error box
     * is several times the height of the pending line - so the block
     * would grow and collapse under the pointer, which would move the
     * pointer onto another block, which would render again.
     *
     * What changes between renders - the pin, the change marks, the
     * anchors - is read through a ref this render just filled rather
     * than closed over. Same output, one identity.
     */
    /**
     * What a plan row's controls need, read through the same ref for
     * the same reason: the `li` renderer must keep one identity while
     * chats start and boxes tick underneath it.
     */
    const planRow = (node: { position?: { start: { line: number } } } | undefined): React.ReactNode => {

        if (!inlinePlan || !node?.position)
            return undefined;

        const fileLine = node.position.start.line + offset;

        const found = inlineRowAt.get(fileLine);

        if (!found)
            return undefined;

        const { row, group } = found;

        // Started and watched by id, from the plan on disk. A group is a
        // container, not work - its ▶ hands over the work under it.
        const unit = group ? undefined : unitById.get(row.id);

        const done = row.done;

        // A group's ▶: the open agent tasks under it, read from the plan
        // on disk by id so what is started is what the host knows, and
        // skipping any a chat already holds - the row ▶ is grey for
        // those, and this is the same press over several rows.
        if (group) {

            const under = pendingUnder(row)
                .map(leaf => unitById.get(leaf.id))
                .filter((leaf): leaf is SpecTask => leaf !== undefined && !isTaskDone(leaf));

            const fresh = under.filter(leaf => !isWorking(leaf.id) && !queuedTasks.includes(leaf.id));

            const groupDone = isTaskDone(row);

            const early = fresh.length ? outOfOrder(fresh.map(leaf => leaf.id)) : undefined;

            return (
                <span className="sdd-inline" contentEditable={false}>

                    <Checkbox
                        className="sdd-inline__box"
                        checked={done}
                        disabled={blockEdit !== undefined}
                        title={done ? "Ticked in tasks.md - click to untick" : "Click to tick this box in tasks.md"}
                        onChange={() => toggleTask(fileLine)}
                    />

                    <Button
                        fill="ghost"
                        size="icon"
                        className={`sdd-inline__play${groupDone ? " sdd-inline__play--done text-success" : ""}${!groupDone && under.length > 0 && fresh.length === 0 ? " sdd-inline__play--working text-info" : ""}`}
                        disabled={groupDone || fresh.length === 0 || blockedWork !== undefined || early !== undefined}
                        title={groupDone
                            ? "Done - everything under it is ticked"
                            : under.length === 0
                            ? "Nothing open under this group - only its own box is left to tick"
                            : fresh.length === 0
                            ? "Every open task under this group is already in a chat or waiting its turn"
                            : blockedWork
                            ?? early
                            ?? `Start every open task under this group (${fresh.length}) - ${NEXT_TITLE}`}
                        onClick={() => {

                            startTasks(fresh.map(handed));
                            setLaunched(fresh[0]?.id);
                        }}>
                        <UiIcon name={groupDone ? "check" : under.length > 0 && fresh.length === 0 ? "more" : "run"} />
                    </Button>
                </span>
            );
        }

        // Why this row may not start yet - the plan's order.
        const early = unit && !done ? outOfOrder([unit.id]) : undefined;

        // A row with a `Run:` line is not an agent's: the box, and the
        // one control its line asks for.
        if (unit?.run)
            return (
                <span className="sdd-inline" contentEditable={false}>

                    <Checkbox
                        className="sdd-inline__box"
                        checked={done}
                        disabled={blockEdit !== undefined}
                        title={done ? "Ticked in tasks.md - click to untick" : "Click to tick this box in tasks.md"}
                        onChange={() => toggleTask(fileLine)}
                    />

                    {unit.run.kind === "manual" && (
                        <span className="sdd-inline__play sdd-inline__play--hand" title="Done by hand - tick the box when it is"><UiIcon name="by-hand" /></span>
                    )}

                    {unit.run.kind === "command" && stopCommand && runningCommands?.includes(unit.run.command) && (
                        <Button
                            fill="ghost"
                            size="icon"
                            className="sdd-inline__play sdd-inline__play--terminal"
                            title={`Stop: ${unit.run.command}`}
                            onClick={() => stopCommand((unit.run as { command: string }).command)}>
                            <UiIcon name="stop" />
                        </Button>
                    )}

                    {unit.run.kind === "command" && !(stopCommand && runningCommands?.includes(unit.run.command)) && (
                        <Button
                            fill="ghost"
                            size="icon"
                            className="sdd-inline__play sdd-inline__play--terminal"
                            disabled={done || early !== undefined}
                            title={done ? "Done - the checkbox is ticked" : early ?? `Run: ${unit.run.command}`}
                            onClick={() => runCommand((unit.run as { command: string }).command)}>
                            <UiIcon name={done ? "check" : "terminal"} />
                        </Button>
                    )}

                    {unit.run.kind === "workflow" && (() => {

                        const run = unit.run;

                        const known = workflows.includes(run.name);

                        return (
                            <Button
                                fill="ghost"
                                size="icon"
                                className={`sdd-inline__play${known ? "" : " sdd-inline__play--unknown text-error"}`}
                                disabled={done || !known || early !== undefined}
                                title={done
                                    ? "Done - the checkbox is ticked"
                                    : known
                                    ? early ?? `Run the workflow '${run.name}' - tick the box when it is green`
                                    : `No workflow named '${run.name}' under .eesha/workflows`}
                                onClick={() => runWorkflow(run.name, {
                                    task: unit.id,
                                    taskTitle: unit.text,
                                    ...(unit.group !== undefined ? { group: unit.group } : {}),
                                    files: unit.files,
                                    repos: reposOf(unit.files),
                                    ...run.args
                                })}>
                                <UiIcon name={done ? "check" : known ? "run" : "help"} />
                            </Button>
                        );
                    })()}
                </span>
            );

        const working = unit !== undefined && isWorking(unit.id) && !isTaskDone(unit);

        const queued = unit !== undefined && queuedTasks.includes(unit.id) && !done;

        const chat = unit ? chatFor(unit.id) : undefined;

        return (
            <span className="sdd-inline" contentEditable={false}>

                <Checkbox
                    className="sdd-inline__box"
                    checked={done}
                    disabled={blockEdit !== undefined}
                    title={done ? "Ticked in tasks.md - click to untick" : "Click to tick this box in tasks.md"}
                    onChange={() => toggleTask(fileLine)}
                />

                {unit && (
                    <Button
                        fill="ghost"
                        size="icon"
                        className={`sdd-inline__play${done ? " sdd-inline__play--done text-success" : ""}${working || queued ? " sdd-inline__play--working text-info" : ""}`}
                        disabled={done || working || queued || blockedWork !== undefined || early !== undefined}
                        title={done
                            ? "Done - the checkbox is ticked"
                            : working
                            ? "An agent is working this task - it completes when the checkbox ticks"
                            : queued
                            ? "Waiting - queued behind the wave being worked; this starts when every task before it is ticked"
                            : blockedWork
                            ?? early
                            ?? "Start an agent chat for exactly this task - ticking its checkbox is its definition of done"}
                        onClick={() => startUnit(unit)}>
                        <UiIcon name={done ? "check" : working ? "more" : queued ? "hourglass" : "run"} />
                    </Button>
                )}

                {chat && !working && (
                    <button
                        className="sdd-inline__chat"
                        title={`Reopen the chat that worked task ${unit!.id}`}
                        onClick={() => openChat(chat)}>
                        chat
                    </button>
                )}
            </span>
        );
    };

    return { citation, legacyCitation, control, planRow };
}
