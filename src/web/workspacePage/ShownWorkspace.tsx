import React, { useMemo, useState } from "react";

import { startAgoText } from "../../view/start/startText";
import { Button, Checkbox, PermissionLevelPicker, ProviderLine, type StartCard, StartCardView } from "../../view/ui";
import { type Workspace, workspaceKey, worktreeOpen } from "../../server/protocol";
import { chatAddress } from "../pageRoute";
import { useStartPicks } from "../startPicks";
import { useNow } from "../StartPage";
import { stateWord } from "../startView";
import SchedulesDialog, { schedulesNote, useSchedules } from "../SchedulesDialog";
import { runtimeText, workspaceChats } from "../workspaceView";
import type { WorkspacePageProps } from "./shared";

/** The page of a workspace that is there, with no spec in front. */
export function ShownWorkspace({ workspace, chats, onStart, onNextItem, onNewSpec }: WorkspacePageProps & { workspace: Workspace }): React.JSX.Element {

    const key = workspaceKey(workspace);
    const now = useNow();
    const [text, setText] = useState("");
    const picks = useStartPicks(workspace);
    const here = useMemo(() => workspaceChats(chats, key), [chats, key]);

    const last = here.last;
    const open = !workspace.archived;

    // Schedules: only with the backgroundTasks flag on.
    const schedules = useSchedules(key);
    const [schedulesOpen, setSchedulesOpen] = useState(false);

    const cards: StartCard[] = [
        ...(last
            ? [{
                key: "resume",
                icon: "chat" as const,
                title: `Resume: ${last.title}`,
                note: [startAgoText(last.at, now), stateWord(last)].filter(Boolean).join(" · "),
                href: chatAddress(last.chatId)
            }]
            : []),
        ...(open
            ? [{ key: "new-spec", icon: "file-new" as const, title: "New spec", note: workspace.link ? "From this workspace's work item" : "Start a spec here", onClick: onNewSpec }]
            : []),
        ...(open
            ? [{ key: "next", icon: "next-step" as const, title: "Next work item", note: "A new workspace on the same folders", onClick: () => onNextItem(workspace) }]
            : []),
        ...(schedules?.on && (open || schedules.schedules.length)
            ? [{ key: "schedules", icon: "hourglass" as const, title: "Schedules", note: schedulesNote(schedules.schedules, now), onClick: () => setSchedulesOpen(true) }]
            : [])
    ];

    const runtime = runtimeText(workspace);

    // "Own branch": only in a workspace with an open worktree. Off by default.
    const workItem = worktreeOpen(workspace.worktree) ? workspace.worktree : undefined;
    const [ownBranch, setOwnBranch] = useState(false);

    const send = (): void => onStart(workspace, text, { ...picks.pickBody(), ...(workItem && ownBranch ? { ownBranch: true as const, text } : {}) });

    return (
        <div className="ee-start eesha-workspace-page" data-testid="eesha-workspace">
            <div className="ee-start__column">

                {open
                    ? (
                        <section className="ee-start__box" aria-label="Start a session">
                            <div className="ee-start__box-head">
                                <span>New session in {workspace.name}</span>
                                {runtime && !picks.ready ? <span className="ee-start__note ee-start__defaults">{runtime}</span> : null}
                            </div>
                            <textarea
                                className="ee-start__text"
                                aria-label="What do you want to do?"
                                placeholder="What do you want to do? @ for files, / for commands"
                                rows={3}
                                value={text}
                                onChange={event => setText(event.target.value)}
                                onKeyDown={event => {

                                    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {

                                        event.preventDefault();
                                        send();
                                    }
                                }} />
                            <div className="ee-start__box-foot">
                                <div className="ee-start__picks">
                                    {picks.parts.length ? <ProviderLine parts={picks.parts} look="menus" testId="eesha-workspace" capitalizeNames /> : null}
                                    {picks.permission ? <PermissionLevelPicker {...picks.permission} /> : null}
                                    {workItem
                                        ? (
                                            <span title={`Branches from ${workItem.branch}'s last commit, in a folder of its own. Files not committed stay in the work item's folder.`}>
                                                <Checkbox size="sm" label="Own branch" checked={ownBranch} onChange={event => setOwnBranch(event.target.checked)} />
                                            </span>
                                        )
                                        : null}
                                    <span className="ee-start__note">Ctrl+Enter to start</span>
                                </div>
                                <Button variant="primary" size="lg" className="ee-start__go" onClick={send}>Start session</Button>
                            </div>
                        </section>
                    )
                    : <p className="eesha-workspace-archived">This workspace is archived. Unarchive it in the header's workspace menu to start sessions and specs in it again.</p>}

                {cards.length
                    ? (
                        <div className="ee-start__cards">
                            {cards.map(card => <StartCardView key={card.key} card={card} />)}
                        </div>
                    )
                    : null}
            </div>

            {schedulesOpen ? <SchedulesDialog workspace={workspace} onClose={() => setSchedulesOpen(false)} /> : null}
        </div>
    );
}
