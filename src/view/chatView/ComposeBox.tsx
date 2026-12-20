import React, { useEffect, useRef, useState } from "react";
import { ContextUsage, RuntimeCommand } from "../../core/models/run";
import { ContextWindowButton, PromptInput, PromptInputProvider, usePromptInputContext } from "../ui";
import { fileToBase64 } from "../files/attachments";
import { commandItems, fileItems, pathItems, toolItems } from "../mentions/mentionItems";
import type { PromptInputAttachment, PromptInputReference, ToolSelection } from "../ui";
import { MAX_UPLOAD_BYTES } from "../../shared/composeFiles";
import type { FileMatch, PathMatch, SentFile } from "../../shared/composeFiles";
import type { ComposeAi, ComposeLevels, ComposeTools } from "./props";
import { contextPanel, contextSegments, type ContextCompact } from "./contextUsage";
import { HandoverModal, providerPartsOf } from "./aiPickers";
import { LevelPicker } from "./levelPicker";
import { PresetMenu } from "./composeBox/PresetMenu";

export { PresetMenu } from "./composeBox/PresetMenu";

/*
 * The compose box at the foot of the chat, with its presets and the parts that keep it in step with the page.
 */

/**
 * The box a message is typed into: the UI library's PromptInput, with this
 * panel's own controls in its toolbar - the runtime and model picker, the
 * permission picker and the starting-sentence menu.
 *
 * What the library's box brings is off where the panel has no use for it:
 * no help button, no grammar checking. Its attach button and "@" file
 * search are on: files go with the message - see `send` below. Enter sends,
 * Shift+Enter is a new line; while the agent works an empty box shows Stop
 * and a typed one still sends, so a message can go in mid-turn.
 */
export function ComposeBox({ onSend, sendOff, placeholder, searchFiles, searchPaths, onStop, draft, onDraftChange, presets, ai, aiInToolbar, capitalNames, refreshModels, levels, tools, addFiles, onFilesAdded, heldFiles, commands, context, compact, openContextFile, status, usage, jump }: {
    onSend: (text: string, files?: SentFile[], tools?: ToolSelection) => void;

    /** See `ChatViewProps.composeSendOff`. */
    sendOff?: string;

    /** See `ChatViewProps.composePlaceholder`. */
    placeholder?: string;

    /** See `ChatViewProps.searchFiles`. */
    searchFiles?(query: string): Promise<FileMatch[]>;

    /** See `ChatViewProps.searchPaths`. */
    searchPaths?(path: string[], query: string, options?: { refresh?: boolean }): Promise<PathMatch[]>;

    /** Present only while the agent is working - see `ChatViewProps.onStop`. */
    onStop?: () => void;

    /** Not shown: the library's Stop button carries its own title. */
    stopTitle?: string;
    draft?: string;
    onDraftChange?(text: string): void;
    presets?: readonly { id: string; label: string; text: string }[];
    ai?: ComposeAi;

    /** See `ChatViewProps.composeAiInToolbar`. */
    aiInToolbar?: boolean;

    /** See `ChatViewProps.composeCapitalNames`. */
    capitalNames?: boolean;

    /** See `ChatViewProps.onRefreshModels`. */
    refreshModels?(provider: string): void;

    /** See `ChatViewProps.composeLevels`. */
    levels?: ComposeLevels;

    tools?: ComposeTools;

    /** See `ChatViewProps.composeAddFiles`. */
    addFiles?: readonly { path: string; name?: string }[];
    onFilesAdded?(): void;

    /** The pasted and attached files, kept by the caller while a question card is shown in place of the box. */
    heldFiles?: React.RefObject<readonly File[]>;

    /** See `ChatViewProps.composeCommands`. */
    commands?: readonly RuntimeCommand[];

    /** The session's context window, for the box's own meter button. */
    context?: ContextUsage;

    /** The Compact button in the meter's panel - see `ChatViewProps.onCompact`. */
    compact?: ContextCompact;

    /** See `ChatViewProps.onOpenContextFile`. */
    openContextFile?(path: string): void;

    /** Where the turn stands, on the left of the strip at the top of the box. */
    status?: React.ReactNode;

    /** The Usage button, on the right of that strip after the window's meter button. */
    usage?: React.ReactNode;

    /** ↑ and ↓ between your messages, after Usage at the right end of that strip. */
    jump?: React.ReactNode;
}) {

    // The window's popup lines up with the whole box, not its own button.
    const boxRef = useRef<HTMLDivElement>(null);

    // A short word from the box - a file refused as too large - under it
    // for a few seconds.
    const [notice, setNotice] = useState<string>();

    // The Handover modal is open. Drawn outside the input box: the box is
    // a CSS container, which would hold a fixed overlay inside itself.
    const [handing, setHanding] = useState(false);

    useEffect(() => {

        if (!notice)
            return;

        const timer = setTimeout(() => setNotice(undefined), 6000);

        return () => clearTimeout(timer);

    }, [notice]);

    // Trimmed, and nothing sent when nothing is left - the same rule the
    // box has always sent by. Files picked with "/" go by their path under
    // the folder the host searched; uploaded files go as their bytes, and
    // the host saves them before the agent is given them.
    const send = async (
        text: string,
        references: readonly PromptInputReference[] = [],
        uploads: readonly PromptInputAttachment[] = [],
        picked?: ToolSelection
    ): Promise<void> => {

        if (sendOff)
            return setNotice(sendOff);

        const trimmed = text.trim();

        const files: SentFile[] = [
            ...references
                .filter(one => one.type === "file")
                .map((one): SentFile => ({ kind: "path", path: one.value, ...(one.label ? { name: one.label } : {}) })),
            ...await Promise.all(uploads.map(async (one): Promise<SentFile> => ({
                kind: "upload",
                name: one.file.name,
                contentBase64: await fileToBase64(one.file)
            })))
        ];

        if (trimmed || files.length)
            onSend(trimmed, files.length ? files : undefined, tools ? picked : undefined);
    };

    const getMentionItems = (trigger: string, query: string) =>
        trigger === "/" ? commandItems(commands ?? [], query)
            : trigger === "#" ? toolItems(tools?.tools ?? [], tools?.mcpServers ?? [], query)
                : [];

    return (
        <div className="chat-compose" ref={boxRef}>
            <PromptInputProvider
                sessionId="chat"
                isLoading={onStop !== undefined}
                disabled={sendOff !== undefined}
                onSendMessage={(text, picked, _options, attachments, references) => send(text, references, attachments, picked)}
                onSendFollowUp={text => send(text)}
                maxAttachmentSizeBytes={MAX_UPLOAD_BYTES}
                onNotify={(_kind, message) => setNotice(message)}
                onCancel={() => onStop?.()}
                onModelChange={() => undefined}>

                <DraftSync draft={draft} onDraftChange={onDraftChange} />

                {tools && <ToolsSync tools={tools} />}

                {heldFiles && <HeldFilesSync held={heldFiles} />}

                {addFiles?.length ? <AddFilesSync files={addFiles} onAdded={onFilesAdded} /> : null}

                <PromptInput
                    placeholder={sendOff ?? placeholder ?? "Reply - Enter to send, Shift+Enter for a new line"}
                    minRows={1}
                    maxRows={6}
                    attachmentsEnabled
                    showHelp={false}
                    // What the next message runs on, as a line above the
                    // text: runtime, mode, model and effort - see
                    // providerPartsOf.
                    providerParts={ai && providerPartsOf(ai, {
                        running: onStop !== undefined,
                        onHandover: () => setHanding(true),
                        refreshModels
                    })}
                    providerPlacement={aiInToolbar ? "toolbar" : "line"}
                    // Plain dropdowns side by side - "Claude ▾ Sonnet 5.5 ▾"
                    // - in the toolbar and on the line above
                    // the text alike.
                    providerLook="menus"
                    capitalizeNames={capitalNames}

                    // "@" searches the workspace through the host; a pick
                    // becomes a chip in the box and goes with the message.
                    // "@name" typed out is a manual steering file instead
                    // (read by the engine), and "#" is the tools and MCP
                    // servers.
                    fileTrigger="@"
                    onFileSearch={searchFiles
                        ? query => searchFiles(query).then(found => fileItems(found.map(one => ({ name: one.name, path: one.path }))))
                        : undefined}

                    // The rows of the "/" commands and the "#" tools and
                    // MCP servers, filtered and sorted here.
                    getMentionItems={getMentionItems}

                    // ">" goes down a connector's levels one ">" at a
                    // time: >ado>workitems>12345. Only a page that passes
                    // `searchPaths` has it.
                    onPathSearch={searchPaths
                        ? (path, query, options) => searchPaths(path, query, options).then(pathItems)
                        : undefined}

                    // "/" as the first character lists the runtime's
                    // commands. A "/" anywhere else is plain text.
                    commands={commands}

                    // The strip at the top of the box: where the turn
                    // stands on the left; the window's meter button,
                    // Usage, and ↑ ↓ on the right. Up here rather than in
                    // the toolbar, so the toolbar keeps its room for the
                    // message's own settings.
                    header={(status || context || usage || jump) && (
                        <>
                            {status}
                            {(context || usage || jump) && (
                                <span className="chat-compose__meters">
                                    {/* Its share on the button, and on a
                                        click the window's section with the
                                        parts that open. */}
                                    {context && (
                                        <ContextWindowButton
                                            {...contextSegments(context)}
                                            // A file opens in a tab, so the popup over it closes.
                                            renderPanel={close => contextPanel(context, compact, openContextFile && (path => { close(); openContextFile(path); }))}
                                            anchorRef={boxRef} />
                                    )}
                                    {usage}
                                    {jump}
                                </span>
                            )}
                        </>
                    )}
                    // The row in groups, a bar between each: Permissions |
                    // presets and attach | the library's Advanced. The
                    // library draws no bar after host controls of its own,
                    // so the one after Permissions is ours.
                    toolbarExtras={(
                        <>
                            {levels ? <LevelPicker levels={levels} capitalNames={capitalNames} plain /> : null}

                            <span className="ee-prompt-input__toolbar-divider" aria-hidden="true" />
                        </>
                    )}
                    attachStart={presets && presets.length > 0 && <PresetMenu presets={presets} />} />
            </PromptInputProvider>

            {notice && <div className="chat-compose__notice" role="status">{notice}</div>}

            {ai?.handover && (
                <HandoverModal
                    show={handing}
                    current={ai.current}
                    choice={ai.choice}
                    handover={ai.handover}
                    refreshModels={refreshModels}
                    onClose={() => setHanding(false)} />
            )}
        </div>
    );
}

/**
 * Hands the library's pickers the lists on offer, and puts a pick in
 * them. The lists arrive after the box is drawn (a runtime's tool list
 * is a CLI call away), and the library only takes its options once, on
 * mount - so they are set here, through its own actions, whenever they
 * change. The pick is set when a new one arrives and not otherwise, so
 * a click in a picker is never undone by a redraw.
 */
export function ToolsSync({ tools }: { tools: ComposeTools }) {

    const { state, actions } = usePromptInputContext();

    useEffect(() => {

        actions.setOptions({ tools: tools.tools, mcpServers: tools.mcpServers });

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tools.tools, tools.mcpServers]);

    useEffect(() => {

        const shown = state.toolSelection;
        const wanted = tools.selection;

        actions.setAutoTools(wanted.autoTools);
        actions.setAutoMcpServers(wanted.autoMcpServers);

        // The library toggles one id at a time: toggle what differs.
        for (const id of new Set([...shown.enabledToolIds, ...wanted.enabledToolIds]))
            if (shown.enabledToolIds.includes(id) !== wanted.enabledToolIds.includes(id))
                actions.toggleTool(id);

        for (const id of new Set([...shown.enabledMcpServerIds, ...wanted.enabledMcpServerIds]))
            if (shown.enabledMcpServerIds.includes(id) !== wanted.enabledMcpServerIds.includes(id))
                actions.toggleMcpServer(id);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tools.selection]);

    return null;
}

/**
 * Keeps the box's text and the caller's copy of it in step.
 *
 * The text lives in the box, whoever else keeps a copy. Every keystroke
 * going up to the run view and back down as a prop re-rendered the whole
 * run view - the thread above with every turn's markdown - per key press,
 * which is what made typing lag during a run. So a keystroke re-renders the
 * box alone, and the caller's copy is brought up to date a moment after
 * typing pauses, at once when the box empties (a send), and when the box
 * goes away. The caller's copy still does its one job: giving the text back
 * when the tab is opened again.
 */
/**
 * Puts files handed in from outside the box in as file chips - the same
 * chips the "/" search makes - then tells the caller they are in. Each new
 * list is added once; a file already in the box is not added again.
 */
export function AddFilesSync({ files, onAdded }: { files: readonly { path: string; name?: string }[]; onAdded?(): void }) {

    const { actions } = usePromptInputContext();

    useEffect(() => {

        for (const file of files)
            actions.addReference({ type: "file", value: file.path, label: file.name ?? file.path.split(/[\\/]/).pop() ?? file.path });

        onAdded?.();

        // A new list is new files; a new callback is not.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [files]);

    return null;
}

/**
 * Keeps the box's attached files in the caller's `held` too. A question
 * card takes the box off the page during a reply, and the files in it would
 * go with it: they are put back when the box is drawn again.
 */
export function HeldFilesSync({ held }: { held: React.RefObject<readonly File[]> }) {

    const { state, actions } = usePromptInputContext();

    const restored = useRef(false);

    useEffect(() => {

        if (!restored.current) {

            restored.current = true;

            // Adding them draws the box again, and this runs with them in it.
            if (held.current.length)
                return actions.addFiles([...held.current]);
        }

        held.current = state.attachments.map(one => one.file);

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.attachments]);

    return null;
}

export function DraftSync({ draft, onDraftChange }: { draft?: string; onDraftChange?(text: string): void }) {

    const { state, actions } = usePromptInputContext();

    /** The value the caller last agreed with - a `draft` other than this came from outside. */
    const synced = useRef(draft ?? "");

    /**
     * A push to the caller not sent yet. Holds the callback from the render
     * the typing happened in: the caller's callback is bound to the thread
     * it was rendered for, and a push that fires after the caller has moved
     * to another thread must still land on the one that was typed into.
     */
    const pending = useRef<{ timer: ReturnType<typeof setTimeout>; push(): void } | undefined>(undefined);

    const flush = (): void => {

        const waiting = pending.current;

        if (!waiting)
            return;

        pending.current = undefined;
        clearTimeout(waiting.timer);
        waiting.push();
    };

    // The caller's draft on first draw.
    useEffect(() => {

        actions.setText(draft ?? "");

    }, []);

    // The caller handed over a different draft - another thread's box, or
    // its copy changed for a reason of its own (the notes put into it).
    // Whatever was typed for the previous one goes up first, then this
    // becomes the text.
    useEffect(() => {

        if ((draft ?? "") === synced.current)
            return;

        flush();

        synced.current = draft ?? "";
        actions.setText(draft ?? "");

    }, [draft]);

    // Typing, or a send emptying the box: goes up to the caller.
    useEffect(() => {

        // Before anything else: a send empties the box again, back to what
        // the caller has, and the sent text must not go up after it.
        if (pending.current) {

            clearTimeout(pending.current.timer);
            pending.current = undefined;
        }

        if (!onDraftChange || state.text === synced.current)
            return;

        const value = state.text;

        const push = (): void => {

            synced.current = value;
            onDraftChange(value);
        };

        if (value === "") {

            push();
            return;
        }

        const timer = setTimeout(() => {

            pending.current = undefined;
            push();

        }, 250);

        pending.current = { timer, push };

    }, [state.text]);

    // Nothing typed is lost to the box being taken down mid-pause, or to
    // a reload: the page goes away then without taking the box down.
    useEffect(() => {

        window.addEventListener("pagehide", flush);

        return () => {

            window.removeEventListener("pagehide", flush);
            flush();
        };
    }, []);

    return null;
}
