import { useCallback, useEffect, useState } from "react";

import type { AgentFile } from "../../view/chat/pendingChanges";
import type { LogEntry } from "../../view/templates/logEntry";
import { type FileSelection } from "../../view/ui";
import { type PickedLines } from "../../view/diff/partApply";
import { API, GitAction, GitDiff, GitDiffAsk, type GitStatus } from "../../server/protocol";
import type { DesignPart } from "../../shared/design";
import { bridge } from "../bridge";
import type { EditorTab, TabWhat, TurnDiff } from "../editorTabs";
import { type GitMark } from "../fileMarks";
import { type FileAnswer, saidYes, textIn } from "../openAnyway";

/*
 * Helpers that more than one part of EditorArea.tsx uses.
 */

export type DiffLayout = "inline" | "split";

/** What the tabs need from the page around them. */
export interface EditorHelp {

    /** The chat's folders - a file's path line starts at the one it is in. */
    folders: readonly string[];

    /** Git's letter for each changed file, by `pathKey` of its full path. */
    marks: ReadonlyMap<string, GitMark>;

    /** The files this chat's turns changed. */
    agentFiles: readonly AgentFile[];

    /** What was asked for each turn, by `<root>|<after snapshot>`. */
    turnMessages: Readonly<Record<string, string>>;

    layout: DiffLayout;

    onLayout(layout: DiffLayout): void;

    /** Diffs hide lines that differ only in spaces at their start or end. One setting for every diff tab. */
    ignoreSpace: boolean;

    onIgnoreSpace(on: boolean): void;

    /** File tabs say who last changed the cursor line. One setting for every file tab. */
    blame: boolean;

    onBlame(on: boolean): void;

    /** The repositories as last read - the All changes tab lists their files, and blame finds a file's repository. */
    repos: readonly GitStatus[];

    /** Runs one git action in a repository. A failure is said in a toast. True when it worked. */
    gitAction(root: string, action: GitAction): Promise<boolean>;

    /** Puts some lines of one of the agent's files back as they were before its turns. `stamp`: of the AI diff the tab drew. */
    undoAgentPart(file: AgentFile, picked: PickedLines, ignoreSpace: boolean, stamp: string): void;

    /** Opens a tab: a file, a git diff, an All changes tab or the merge editor. `keep`: an ordinary tab, not the preview tab. */
    onOpen(what: Extract<TabWhat, { kind: "file" | "git" | "changes" | "merge" }>, keep: boolean): void;

    /** "AI changes" in a file tab: the file before the agent's turns and now, by `pathKey`, once asked. */
    agentDiffs: Readonly<Record<string, TurnDiff>>;

    askAgentDiff(file: AgentFile): void;

    onAddFile(path: string): void;

    onAddLines(path: string, picked: FileSelection): void;

    /** A comment on a clicked part of a design: sent to the AI in this session's chat. */
    onDesignComment(path: string, part: DesignPart, comment: string, width: number): void;

    /** Says something in a toast. */
    say(text: string): void;

    /** A turn's diff: the other comparison, in place of this tab. */
    onCompare(tab: EditorTab, diff: TurnDiff): void;

    onGoToSession(): void;

    /** The log lines of the spec in front - the drawer's Logs tab shows them. */
    onSpecLog(entries: LogEntry[]): void;

    /** Opens another stage's file of the same spec. */
    onSpecStage(what: Extract<TabWhat, { kind: "spec" }>, phase: string): void;

    /** Where the session shows the plan's Start and Stop buttons. */
    specControls: HTMLElement | null;

    /** The key of the page's workspace, so a Markdown file that is a spec's document shows with the spec's view. Nothing: no workspace. */
    workspace?: string;
}

/** What a tab needs besides the page's help: whether the agent works, and a question before a step that loses work. */
export interface TabHelp extends EditorHelp {

    /** The agent is working: every button that changes files is off. */
    running: boolean;

    /** The file of the spec tab in front, so it is watched on disk like any open file. Nothing: no spec tab. */
    onSpecPath(path: string | undefined): void;

    /** Asks first; `run` runs on yes. */
    confirm(text: string, action: string, run: () => void): void;
}

export async function readFile(file: string): Promise<string> {

    return textIn(await bridge.request<FileAnswer>(API.file, bridge.viewBody({ path: file, ...saidYes(file) })));
}

/**
 * A git diff, read when it shows and again whenever its repository
 * changes. A commit's diff never changes. Nothing: no ask. `read` reads it
 * again now - after a step of this tab changed it.
 */
export function useGitDiff(root: string | undefined, ask: GitDiffAsk | undefined): { diff?: GitDiff; problem?: string; read(): Promise<void> } {

    const [diff, setDiff] = useState<GitDiff | undefined>();
    const [problem, setProblem] = useState<string | undefined>();

    const read = useCallback(async () => {

        if (!root || !ask)
            return;

        try {

            const answer = await bridge.request<Partial<GitDiff>>(API.gitDiff, bridge.viewBody({ root, ask }));

            if (answer.problem) {

                setProblem(answer.problem);
                setDiff(undefined);

            } else {

                setProblem(undefined);
                setDiff(answer as GitDiff);
            }

        } catch {

            setProblem("Could not reach the server.");
        }

        // The ask is the same while its parts are the same.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [root, ask?.side, ask?.path, ask?.from, ask?.commit]);

    useEffect(() => {

        setDiff(undefined);
        setProblem(undefined);
        void read();

    }, [read]);

    useEffect(() => bridge.onPage(message => {

        if (!ask || ask.side === "commit")
            return;

        // The server says which repository changed. It is only told while
        // the git panel or the file tree watches.
        if (message.type === "eesha.gitChanged" && message.root === root)
            void read();

        if (message.type === "eesha.hello")
            void read();

    }), [ask, root, read]);

    return { diff, problem, read };
}

/** What each side of a git diff is. */
export function gitLabels(ask: GitDiffAsk): [string, string] {

    switch (ask.side) {

        case "changes":
            return ["Staged (or the last commit)", "On disk"];

        case "staged":
            return ["Last commit", "Staged"];

        case "commit":
            return ["Before the commit", "The commit"];

        default:
            return ["Before", "After"];
    }
}
