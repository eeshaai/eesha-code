import React from "react";
import { ModelSpend, RuntimeCommand, Spend } from "../../core/models/run";
import { type UsageLine } from "../usageTable";
import { type ToolTextAsk } from "../chat/toolKinds";
import { LogEntry } from "../templates/logEntry";
import { AiChoiceMessage, StageAi } from "../../shared/runMessages";
import type { McpServerOption, ToolOption, ToolSelection } from "../ui";
import type { FileMatch, PathMatch, SentFile } from "../../shared/composeFiles";
import { type PermissionLevel } from "../../core/models/permissionCard";
import type { SavedAnswersList } from "./levelPicker";
import type { ThreadSides } from "./sideMarks";

/*
 * What the chat view takes from the page that shows it.
 */

/**
 * The runtime and model picker on the compose row.
 *
 * `current` is what the phase behind this thread runs on right now,
 * resolved by the host down the whole ladder, with which layer said
 * so. `choice` is what can be picked. `onPick` sets the pick for the
 * whole workspace; called with nothing, it clears the pick and the
 * files decide again.
 */
export interface ComposeAi {

    current: StageAi;

    choice: AiChoiceMessage;

    onPick(pick?: { provider: string; model?: string; mode?: string; effort?: string }): void;

    /**
     * The chat has started, so it stays on its runtime: the runtime
     * picker is locked. Only Handover (below) or a new chat moves it.
     */
    locked?: boolean;

    /**
     * A spec's phase chat: the model and effort come from style.yml and
     * settings.json. The line here shows only the runtime - a model or
     * effort picked here would be thrown away, since the turn runs on the
     * phase's AI. No mode either: every phase writes files, so a mode
     * like Plan could only stop it from writing its document.
     */
    held?: boolean;

    /**
     * The Handover button, once the chat has started.
     */
    handover?: ComposeHandover;
}

/** What the Handover modal calls back - see {@link ComposeAi.handover}. */
export interface ComposeHandover {

    /** Start: stop this chat's session and carry on on this runtime and model. */
    onStart(pick: { provider: string; model?: string }): void;

    /** A runtime was picked in the modal - its model list may not be fetched yet. */
    onModels(provider: string): void;
}

/**
 * The Permissions dropdown: our own check's level for the runtime
 * this chat is on. Where it is given, it is drawn on the compose row.
 */
export interface ComposeLevels {

    level: PermissionLevel;

    /** The runtime is an ACP agent: Agent's Choice in Manual's place. */
    acp: boolean;

    /** The runtime as the header names it. */
    runtimeName: string;

    /** How many saved answers hold for this chat - the foot row's count. */
    savedAnswers: number;

    onPick(level: PermissionLevel): void;

    /** "Saved answers" at the foot: open the list. */
    onSavedAnswers(): void;
}

/**
 * The UI library's Tools and MCP servers pickers on the compose row:
 * what is on offer, and the pick to show. What is picked goes back with
 * each message (see `ChatViewProps.onSend`).
 */
export interface ComposeTools {

    tools: ToolOption[];

    mcpServers: McpServerOption[];

    /**
     * The pick to show. A new object puts it in the pickers again - a
     * different chat opened, say - so the caller keeps one per pick.
     */
    selection: ToolSelection;
}

/**
 * The conversation with the agent, drawn as a thread.
 *
 * Five kinds of line are drawn: what the person sent, what the agent
 * said, what it thought, the tools it called, and the questions it
 * stopped to ask. Everything else - engine output and runtime `notice`
 * lines - is narration about the session and goes to the Logs tab.
 *
 * This works because `ai@1` labels each line (`kind` and the tool
 * call's parts travel as `LogMeta`), so nothing here guesses from text.
 */

export interface ChatViewProps {

    entries: readonly LogEntry[];

    /** Shown in the body when nothing has arrived yet. */
    emptyText?: string;

    /**
     * Takes the person's answer to a question the agent asked, by the
     * ask's id. Absent, a question is drawn with no answer box: the
     * surface has no live session to send an answer to.
     */
    onAnswer?(askId: string, answer: string): void;

    /**
     * Takes an edited prompt and runs the task again on it.
     *
     * The text handed back is the whole message as sent, so whatever
     * runs it must send it exactly - see `ai@1`'s `verbatim` arg.
     *
     * Absent, the prompt is read-only. Surfaces withhold it while a run
     * is going, and a replayed conversation never has it.
     */
    onRerun?(prompt: string): void;

    /**
     * "Go back to here" under one of the person's messages, and Send on
     * one edited in place (`edited`). `turnId` is the message's turn -
     * its first line's entry id - and `text` the message as shown. Drawn
     * only while the agent is not working. Absent: neither is offered.
     */
    onGoBack?(turnId: string, text: string, edited?: string): void;

    /**
     * The session's side chats: draws the fork icon beside Copy on each
     * message that has one or can have one. Absent: no such icons.
     */
    sides?: ThreadSides;

    /**
     * Sends a new, free-form message into the turn in flight. Absent,
     * no compose box is drawn - the surface has no live session to send
     * into, or the step is not running.
     *
     * `files` are what was attached in the box - see `composeFiles.ts`.
     */
    onSend?(text: string, files?: SentFile[], tools?: ToolSelection): void;

    /**
     * The compose box's "@" file search, answered by the host. Absent,
     * "@" is plain text.
     */
    searchFiles?(query: string): Promise<FileMatch[]>;

    /**
     * The compose box's ">" list (the connectors), answered by the
     * host: the rows one level below `path`. Absent, ">" is plain text.
     * `refresh`: the person picked the refresh row - ask the service again.
     */
    searchPaths?(path: string[], query: string, options?: { refresh?: boolean }): Promise<PathMatch[]>;

    /**
     * Stops the agent. Drawn as the compose box's Send button while
     * `running` is true and nothing is typed - once text is typed the
     * button is Send again, so a message can still go in mid-turn.
     * Absent, the button is only ever Send.
     */
    onStop?(): void;

    /** The Stop button's tooltip - what stopping ends here. Absent, a plain one. */
    stopTitle?: string;

    /**
     * What is typed in the compose box, kept by the caller rather than
     * the box itself.
     *
     * The tab this thread sits in only renders while it is the open
     * one (see `PhasePanel`), so a box that kept its own state would
     * forget what was half-typed the moment a reader switched tabs and
     * came back. Absent, the box keeps its own state instead - a caller
     * with nowhere durable to put it still gets a working box, just
     * without the persistence.
     */
    composeDraft?: string;

    /** Where a keystroke in the compose box goes - see {@link composeDraft}. */
    onComposeDraftChange?(text: string): void;

    /** The "New since you left" line goes above the first thing the agent did after this time, in ms. Absent: no line. */
    newFrom?: number;

    /** Goes up each time Find in this chat is asked for. 0 or absent: not asked yet. */
    findAsk?: number;

    /**
     * Starting sentences the compose box offers from a small menu beside
     * Send. Picking one only fills the box - same as typing it by hand -
     * so whoever picked it still reads the text and can edit it before
     * anything is sent. Absent or empty, no menu is drawn.
     */
    composePresets?: readonly { id: string; label: string; text: string }[];

    /**
     * The runtime and model picker on the compose row - see
     * {@link ComposeAi}. Absent, the row has no picker; the surface
     * has no way to change what a phase runs on.
     */
    composeAi?: ComposeAi;

    /**
     * The refresh button beside the model picker (and in the Handover
     * modal): fetch this runtime's model list again. Absent, no button.
     */
    onRefreshModels?(provider: string): void;

    /**
     * Asks the host to compact this conversation - the Compact button in
     * the context meter's panel. Shown only when the newest context
     * reading says its session can (`ContextUsage.compactable`), and
     * disabled while a turn runs. Absent, no button.
     *
     * `summarise`: the Summarise instead button, under a compact that
     * could not make room without a model call.
     */
    onCompact?(summarise?: boolean): void;

    /**
     * The Compact button's work is running: the button says
     * "Compacting..." and the message box is off until it ends.
     */
    compacting?: boolean;

    /**
     * Asks the host to stop one running call, by its id, with the reason
     * the person typed (if any) - the Stop button on a running call's row,
     * then the "Stop this command?" dialog. Only that call stops; the turn
     * goes on. Absent, no button.
     */
    onStopCommand?(callId: string, reason?: string): void;

    /**
     * Opens one whole text of a tool call in the editor - the Open full
     * output, input and diff buttons of an opened call. `subject` is the
     * call as its row names it ("Run npm test"), for the tab's name.
     * Absent, no such buttons: the row shows only what the chat keeps.
     */
    onOpenToolText?(callId: string, ask: ToolTextAsk, subject: string): void;

    /**
     * Where a watched command is drawn - the drawer's Run tab. Absent,
     * no Watch in drawer button.
     */
    runHost?: HTMLElement;

    /**
     * `true`: a command was picked to watch - the page shows the Run tab
     * and opens the drawer on it. `false`: the watched command is gone
     * from the thread (another chat shows), or the drawer button of the
     * command the drawer shows was clicked again - the page hides the tab
     * and closes the drawer.
     */
    onWatch?(watching: boolean): void;

    /**
     * The drawer is open on its Run tab. While it is, the drawer button of
     * the command it shows looks pressed, and each command that starts
     * later in this chat takes the tab over.
     */
    runShown?: boolean;

    /**
     * The Permissions dropdown - see {@link ComposeLevels}. Absent, no
     * dropdown is drawn.
     */
    composeLevels?: ComposeLevels;

    /** The saved answers list, while it is open - see {@link SavedAnswersList}. */
    savedAnswers?: SavedAnswersList;

    /**
     * The runtime, mode and model pickers in the compose box's bottom row,
     * left of the Permissions dropdown, instead of a line of their own above the text.
     * For a wide page, such as the chat page.
     */
    composeAiInToolbar?: boolean;

    /**
     * The runtime, mode, model and permission names in the compose box, and
     * the names in their lists, in capital case: "copilot" reads "Copilot".
     * The chat page sets it.
     */
    composeCapitalNames?: boolean;

    /**
     * The Usage button and the context window's meter button, in the
     * compose box and in the bar that takes its place while a question
     * is open. Default on. The chat page turns them off: its Session
     * panel shows both.
     */
    showMeters?: boolean;

    /**
     * The Tools and MCP servers pickers - see {@link ComposeTools}.
     * Absent, neither picker is drawn and nothing about tools is sent.
     */
    composeTools?: ComposeTools;

    /**
     * Drawn in the foot above the compose box - the chat's
     * changed-files bar. Absent, nothing is.
     */
    composeHeader?: React.ReactNode;

    /**
     * Files to put in the compose box as file chips - see the `addFiles`
     * message. Held until the box is on screen (an open question card
     * hides it). `onComposeFilesAdded` is called once they are in, so the
     * caller drops them and a redraw does not add them again.
     */
    composeAddFiles?: readonly { path: string; name?: string }[];
    onComposeFilesAdded?(): void;

    /**
     * Set: the box is off and never sends - an evaluation's variant that
     * got its one message. The text is the box's placeholder. Its Stop
     * still works.
     */
    composeSendOff?: string;

    /** The box's placeholder, when it is not the usual "Reply - Enter to send". */
    composePlaceholder?: string;

    /**
     * The runtime's slash commands. "/" as the first character in the
     * box lists them; a pick writes "/name " into the box. A "/" anywhere
     * else is plain text, and so is a first "/" when there are none.
     */
    composeCommands?: readonly RuntimeCommand[];

    /**
     * Opens a file when an attachment chip is clicked.
     * Absent, the chips are still drawn but disabled.
     */
    onOpenFile?(path: string): void;

    /**
     * Opens a file listed in the context window - a steering file, a
     * CLAUDE.md. Its own call, apart from `onOpenFile`, because such a
     * file can be outside the session's folders, and the host shows it
     * only when the runtime listed it. Absent, those rows are plain text.
     */
    onOpenContextFile?(path: string): void;

    /**
     * Whether the agent is still working, for the compose box's own
     * hint about where a message sent mid-turn goes.
     */
    running?: boolean;

    /**
     * What the turn is doing before the agent has the message - taking
     * the snapshot, starting the session. The status line says it, and
     * counts from your message. Absent: read off the log.
     */
    doing?: string;

    /**
     * When the running turn started, until its message is in the log.
     * The status line counts from it where the view did not draw the
     * message itself: after a reload, or in a second tab.
     */
    turnSince?: number;

    /**
     * The agent was stopped with work left. Shows a Resume button at the
     * end of the thread that sends {@link RESUME_MESSAGE} through
     * `onSend`, the same as typing it. Not shown while running, or when
     * the last turn already has Retry.
     */
    resumable?: boolean;

    /**
     * What this conversation's earlier, no-longer-shown runs charged.
     * Added to what `entries` charged, so the total in the foot covers
     * every run of the phase and not only the lines on screen. Absent
     * when nothing was hidden.
     */
    spentBefore?: readonly Spend[];

    /** The same carried-over charges split by model - see {@link spentBefore}. */
    modelsBefore?: readonly ModelSpend[];

    /**
     * What each phase of the spec this conversation belongs to has
     * charged, with each phase's chats under it - the usage card's
     * Totals table. Absent on a surface with no spec above the
     * conversation, such as the run panel or a plain chat; there the
     * card shows the session split by model instead.
     */
    phaseUsage?: readonly UsageLine[];

    /**
     * Whether the usage card draws money at all - the `sessionCost`
     * feature flag.
     *
     * Absent or false, which is the default everywhere, the card shows
     * the context window and how many tokens each model read and wrote,
     * and not one figure in dollars or credits. The figures are still
     * recorded, so turning the flag on shows the whole history back.
     */
    showCost?: boolean;
}
