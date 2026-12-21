import ChatPane from "../../view/chat/ChatPane";
import { CommandBlockContext } from "../../view/commandBlock";
import { StepsChatContext } from "../../view/markdown/StepsCard";
import { Button, PopoverDefaults } from "../../view/ui";
import { CommandBlock } from "../CommandBlock";
import { StyleCheckCard } from "../StyleCheck";
import { WorktreeLine } from "../WorktreeLine";
import { useApp } from "./context";
import { NextStage } from "./StageParts";

/*
 * The agent pane: its head, the chat itself, the row that brings a
 * hidden editor back, and the drawer under it.
 */

/** The chat: a session not here or open in another tab says so; else the chat pane. */
export function AgentMain() {

    const {
        unknown, moved, newChat, chatOn, viewShown, changesBody, logsShown, logsBody, sessionOpen, detailsBody, jobsBody, footerBody, runBody,
        openToolText, watchCommand, panelState, footerPop, setFooterPop, toggleJobs, setProgress, showChanges, sessionExtras,
        setAgentFiles, setTurnMessages, takeSend, chatWorktree, styleShown, styleCheck, threadSides, chat, repos, setFinishingSession, setFinishing, addToast, openStyleFile, specLog, pageSpec
    } = useApp();

    return unknown
        ? (
            <div className="eesha-gone">
                <h2>That session is not here</h2>
                <p>It may have been deleted. Pick another session, or start a new one.</p>
                <Button variant="primary" onClick={() => void newChat()}>New session</Button>
            </div>
        )
        : moved
            ? (
                <div className="eesha-gone">
                    <h2>This session is open in another tab</h2>
                    <p>A session is shown in one browser tab at a time, and it was opened in another one.</p>
                    <Button variant="primary" onClick={() => location.reload()}>Show it here instead</Button>
                </div>
            )
            : (
                <PopoverDefaults compactBelow={false}>
                    {/* Shell commands in the thread get Run. A steps card saves its ticks under this chat. */}
                    <StepsChatContext.Provider value={chat?.chatId}>
                    <CommandBlockContext.Provider value={CommandBlock}>
                        <ChatPane
                            emptyText="What should the agent work on?"
                            side={{
                                ...(chatOn && viewShown("changes") && changesBody ? { changes: changesBody } : {}),
                                ...(logsShown && logsBody ? { logs: logsBody } : {}),
                                ...(sessionOpen && detailsBody ? { details: detailsBody } : {}),
                                ...(jobsBody ? { jobs: jobsBody } : {}),
                                ...(footerBody ? { footer: footerBody } : {}),
                                ...(runBody ? { run: runBody } : {})
                            }}
                            moreLogs={specLog}
                            onOpenToolText={openToolText}
                            onWatch={watchCommand}
                            runShown={panelState.drawer === "run"}
                            footer={{
                                ...(footerPop ? { open: footerPop } : {}),
                                onOpen: setFooterPop,
                                jobsShown: panelState.drawer === "jobs",
                                onJobs: toggleJobs
                            }}
                            sides={threadSides}
                            onProgress={setProgress}
                            onAllChanges={showChanges}
                            sessionExtras={sessionExtras}
                            onAgentFiles={setAgentFiles}
                            onTurnMessages={setTurnMessages}
                            takeSend={takeSend}
                            composeTop={pageSpec?.stage || chatWorktree || (styleShown && styleCheck.check)
                                ? (
                                    <>
                                        {chatWorktree
                                            ? (
                                                <WorktreeLine
                                                    workspace={chatWorktree}
                                                    chatId={chat?.chatId}
                                                    again={repos}
                                                    onFinish={session => { setFinishingSession(session ? chat?.chatId : undefined); setFinishing(chatWorktree); }}
                                                    onNote={text => addToast(text)} />
                                            )
                                            : null}
                                        {styleShown
                                            ? (
                                                <StyleCheckCard
                                                    style={styleShown}
                                                    check={styleCheck.check}
                                                    offerProblem={styleCheck.offerProblem}
                                                    onOffer={() => void styleCheck.offer()}
                                                    onOpen={openStyleFile} />
                                            )
                                            : null}
                                        <NextStage />
                                    </>
                                )
                                : undefined} />
                    </CommandBlockContext.Provider>
                    </StepsChatContext.Provider>
                </PopoverDefaults>
            );
}
