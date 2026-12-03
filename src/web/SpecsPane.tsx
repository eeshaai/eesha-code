import React from "react";

import type { ChatRow, Workspace } from "../server/protocol";
import { type IconName, UiIcon } from "../view/ui";
import { baseName, specHref } from "./chatGroups";
import { newSpecAction, useSpecs } from "./ChatList";
import SideView from "./SideView";
import { chatAddress } from "./pageRoute";
import { askText, busyPhaseChat, chatsOfSpec, type ListedSpec, type PhaseLine, phaseLines, specWaits } from "./sideViewFacts";
import { useShownPlace } from "./WorkspacePicker";

/*
 * The Specs view of the panel on the left (see sideState.ts). It shows
 * the specs of the workspace the header's picker names - the same one the
 * Sessions view lists (ChatList.tsx) - one card per spec that is not
 * archived. Archived specs are under Done in the Sessions view.
 *
 * A card has the spec's name, then its phases in the order they run -
 * the spec's own, as its style lists them (Requirements, Design, Tasks,
 * Implementation for most). Each phase says where it is:
 * 1. done - a check.
 * 2. now - the phase to run next. "working" while its agent works.
 * 3. needs you - its chat asked a question and waits for your answer.
 * 4. not started - grey.
 *
 * Under the phases, while one of its phase chats works or waits, a line
 * names that chat: "Phase chat: Implement tasks 5-6 · working". The one
 * that waits wins.
 *
 * Open goes where a click on the spec's row in the Sessions view goes:
 * its newest phase chat with the spec beside it, else the workspace's
 * page with the spec open. A spec that waits for you also has Answer: it
 * opens the phase chat that waits, with the spec beside it - or where
 * Open goes when only the server knows the spec waits.
 *
 * The specs are read the same way as the Sessions view reads them
 * (`useSpecs`), so both show the same list. The server's list says how
 * many phases are done, not how many tasks, so no task count is shown.
 */

export interface SpecsPaneProps {

    /** Every chat: a spec's phase chats say which phase waits or works. */
    chats: readonly ChatRow[];

    /** The workspace of the page - see ChatList's `place`. Nothing: a page with none. */
    place?: string;

    /** The workspaces. */
    workspaces: readonly Workspace[];

    /** New spec in a workspace. */
    onNewSpec(workspace: Workspace): void;
}

/** What each phase state draws: its icon, and the word after the phase's name. The footer's spec popup draws the same. */
export const PHASE_LOOK: Record<PhaseLine["state"], { icon: IconName; word?: string; tip: string }> = {
    done: { icon: "check", tip: "done" },
    current: { icon: "next-step", word: "now", tip: "the phase to run next" },
    working: { icon: "running", word: "working", tip: "the agent is working on it" },
    waiting: { icon: "waiting", word: "needs you", tip: "the agent asked a question and waits for your answer" },
    later: { icon: "not-run", tip: "not started" }
};

/** One spec's card. */
function SpecCard({ spec, chats, workspace }: { spec: ListedSpec; chats: readonly ChatRow[]; workspace: string }) {

    const { row, folder } = spec;
    const own = chatsOfSpec(chats, workspace, spec);
    const phases = phaseLines(row, own);
    const waits = specWaits(chats, workspace, spec);
    const busy = busyPhaseChat(own);
    const tab = { spec: row.name, ...(folder ? { folder } : {}) };
    const open = specHref(chats, workspace, row.name, folder);

    return (
        <article className={`eesha-spec-card${waits ? " eesha-spec-card--waiting" : ""}`} aria-label={row.name}>
            <div className="eesha-spec-card__head">
                <span className="eesha-spec-card__name" title={`Spec ${row.name}${folder ? ` in ${folder}` : ""}${row.style ? `\n${row.style}` : ""}`}>{row.name}</span>
                {folder ? <span className="eesha-spec-card__folder" title={folder}>{baseName(folder)}</span> : null}
                {waits
                    ? (
                        <a
                            className="eesha-spec-card__answer"
                            href={busy?.state === "waiting" ? chatAddress(busy.chat.chatId, tab) : open}
                            title={busy?.state === "waiting" && busy.chat.waiting !== undefined ? `Answer: ${askText(busy.chat.ask, busy.chat.waiting)}` : `Answer: spec ${row.name} waits for you`}>
                            Answer
                        </a>
                    )
                    : null}
                <a className="eesha-spec-card__open" href={open} title={`Open spec ${row.name}`}>Open</a>
            </div>
            {phases.length
                ? (
                    <ol className="eesha-spec-card__phases">
                        {phases.map(phase => {

                            const look = PHASE_LOOK[phase.state];

                            return (
                                <li key={phase.id} className={`eesha-spec-card__phase eesha-spec-card__phase--${phase.state}`} title={`${phase.label}: ${look.tip}`}>
                                    <UiIcon name={look.icon} size="xs" />
                                    <span className="eesha-spec-card__label">{phase.label}</span>
                                    {look.word ? <span className="eesha-spec-card__word">{look.word}</span> : null}
                                </li>
                            );
                        })}
                    </ol>
                )
                : <p className="eesha-spec-card__note">{row.style ? "No phases yet." : "No style could place it."}</p>}
            {busy
                ? (
                    <p className={`eesha-spec-card__chat eesha-spec-card__chat--${busy.state}`}>
                        <span className="eesha-spec-card__chat-text" title={busy.chat.title}>
                            Phase chat: <a href={chatAddress(busy.chat.chatId, tab)}>{busy.chat.title}</a>
                        </span>
                        <span className="eesha-spec-card__chat-state">· {busy.state === "waiting" ? "needs you" : "working"}</span>
                    </p>
                )
                : null}
        </article>
    );
}

export default function SpecsPane({ chats, place, workspaces, onNewSpec }: SpecsPaneProps) {

    // The same workspace the header's picker names.
    const { shownKey, shown } = useShownPlace(chats, workspaces, place);
    const workspace = shown.workspace;

    const { specs, problem } = useSpecs(workspace);
    const listed = (specs ?? []).filter(spec => !spec.row.archived);

    // Where New spec makes one: not in an archived workspace, nor in no workspace.
    const specHome = workspace && !workspace.archived ? workspace : undefined;

    const empty = !workspace ? "Specs are kept in a workspace. Pick or add one in the header."
        : workspace.archived ? "This workspace is archived. Unarchive it to see its specs."
            : problem ? `The specs could not be read: ${problem}`
                : specs === undefined ? "Reading the specs..."
                    : "No specs here yet.";

    return (
        <SideView
            name="specs"
            title="Specs"
            actions={specHome ? [newSpecAction(shown.label, () => onNewSpec(specHome))] : []}>
            {listed.length
                ? (
                    <div className="eesha-spec-cards">
                        {listed.map(spec => <SpecCard key={`${spec.folder ?? ""}|${spec.row.name}`} spec={spec} chats={chats} workspace={shownKey} />)}
                    </div>
                )
                : <p className="eesha-spec-cards__empty">{empty}</p>}
        </SideView>
    );
}
