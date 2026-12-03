import React, { useState } from "react";

import { ALREADY_ANSWERED, type ChatInfo, type ChatRow, folderKey, type GitStatus, type Workspace, workspaceKey } from "../server/protocol";
import type { AgentFile } from "../view/chat/pendingChanges";
import { letterText } from "../view/git/gitStatusView";
import { AppFooter, Button, FooterItem, FooterSep, UiIcon } from "../view/ui";
import { answerAsk } from "./bridge";
import { type Aliases, folderName } from "./chatGroups";
import { useSpecs } from "./ChatList";
import { pathKey } from "./fileMarks";
import { askText, chatsOfSpec, phaseIdOf, phaseLines } from "./sideViewFacts";
import { PHASE_LOOK } from "./SpecsPane";

/*
 * The page's footer: what is happening now. Three parts:
 * 1. Left - where you are: the session's folders and its branch.
 * 2. Middle - what needs you: the other sessions that wait or work, and
 *    the spec this session works on.
 * 3. Right - health and cost: the chat's own items (context, usage, MCP,
 *    jobs - ChatFooter.tsx draws them into `chatSlot`), then Logs and the
 *    version.
 *
 * An item shows only when it has something to say. Each opens a small
 * popup above it with the action inside, except Logs and the chat's jobs,
 * which open the drawer. One popup is open at a time on the whole footer:
 * the page keeps which one (`open`) and is told when it changes (`onOpen`).
 */

export interface PageFooterProps {

    /** The session on screen. None: the start page, a workspace page or Settings. */
    chat?: ChatInfo;

    aliases: Aliases;

    /** The session's place, short: its workspace's name, or its first folder and how many more. */
    folderLabel: string;

    /** The repository the branch item is of. None: no branch to show. */
    repo?: GitStatus;

    /** The files the agent changed in this session. */
    agentFiles: readonly AgentFile[];

    /** Every chat: the other sessions item, and the spec's phase chats. */
    chats: readonly ChatRow[];

    /** The session on screen, left out of the other sessions. */
    chatId?: string;

    onOpenChat(chatId: string): void;

    /** The spec this session works on. */
    spec?: FooterSpec;

    onOpenSpec?(): void;

    onEditFolders?(): void;

    onOpenGit?(): void;

    /** The branch popup's See all changes: the drawer shows every turn's changed files. Shown once the agent changed a file. */
    onAllChanges?(): void;

    onNote(text: string): void;

    /** Where ChatPane draws the chat's own items. */
    chatSlot?(element: HTMLElement | null): void;

    /** The Logs item: absent with no session. */
    logs?: { shown: boolean; onClick(): void };

    version: string;

    /** How Eesha Code runs: from the npm package, or from source. */
    install: "npm" | "source";

    building: boolean;

    onUpdate(): void;

    onBuild(): void;

    repoUrl: string;

    /** The open popup, by key. */
    open?: string;

    onOpen(key: string | undefined): void;
}

/** The spec of the session on screen, as the footer shows it. */
export interface FooterSpec {

    workspace: Workspace;

    spec: string;

    folder?: string;

    /** A phase chat's own phase. None: a normal chat tied to the spec. */
    phase?: string;

    /** That phase by the name its style gives it - "Requirements". None: say the phase's id. */
    phaseLabel?: string;
}

/** The git letter of a changed file, as the Git view shows it. */
function letterOf(file: GitStatus["files"][number]): string {

    if (file.conflict)
        return "!";

    if (file.index === "?")
        return "U";

    return file.work !== "." ? file.work : file.index;
}

/** At most this many files of each part in the branch popup; the Git view has the rest. */
const FILES_SHOWN = 8;

/** One part of the branch popup: its heading, then its files. */
function FilePart({ title, ai, files }: { title: string; ai?: boolean; files: readonly GitStatus["files"][number][] }) {

    if (!files.length)
        return null;

    return (
        <>
            <div className={`eesha-foot-group${ai ? " eesha-foot-group--ai" : ""}`}>
                {ai ? <UiIcon name="sparkle" size="sm" /> : null}
                <span>{title} · {files.length}</span>
            </div>
            <ul className="eesha-foot-files">
                {files.slice(0, FILES_SHOWN).map(file => {

                    const letter = letterOf(file);

                    return (
                        <li key={file.path} title={`${file.path} - ${letterText(letter)}`}>
                            <span className={`eesha-foot-files__letter eesha-foot-files__letter--${letter === "!" ? "conflict" : letter === "D" ? "deleted" : letter === "A" || letter === "U" ? "added" : "changed"}`}>{letter}</span>
                            <span className="eesha-foot-files__path">{file.path}</span>
                        </li>
                    );
                })}
                {files.length > FILES_SHOWN ? <li className="eesha-foot-files__more">and {files.length - FILES_SHOWN} more - Open Git shows them all</li> : null}
            </ul>
        </>
    );
}

export default function PageFooter(props: PageFooterProps) {

    const { chat, aliases, folderLabel, repo, agentFiles, chats, chatId, onOpenChat, spec, onOpenSpec, onEditFolders, onOpenGit, onAllChanges, onNote, chatSlot, logs, version, install, building, onUpdate, onBuild, repoUrl, open, onOpen } = props;

    /** The card being answered from the other sessions popup: its buttons wait. */
    const [answering, setAnswering] = useState<string | undefined>();

    /** The popup props of the item with this key: open when the page says so. */
    const popupOf = (key: string) => ({ open: open === key, onOpenChange: (on: boolean) => onOpen(on ? key : undefined) });

    // The spec's phases are read only while its popup is open.
    const { specs } = useSpecs(open === "spec" ? spec?.workspace : undefined);

    // 1. Left: the folders and the branch.

    const folders = chat?.folders ?? [];

    const foldersItem = chat
        ? (
            <FooterItem
                label="Folders of this session"
                title={folders.length ? folders.join("\n") : "This session has no folder"}
                {...popupOf("folders")}
                popup={{
                    title: "Folders of this session",
                    body: folders.length
                        ? (
                            <ul className="eesha-foot-list">
                                {folders.map((folder, at) => (
                                    <li key={folder} title={folder}>
                                        <UiIcon name="folder" size="sm" />
                                        <span className="eesha-foot-list__name">{folderName(folder, aliases)}</span>
                                        <span className="eesha-foot-list__note">{at === 0 ? "main" : "extra"}</span>
                                        <span className="eesha-foot-list__path">{folder}</span>
                                    </li>
                                ))}
                            </ul>
                        )
                        : <p className="eesha-foot-note">This session has no folder. The agent works in its own scratch folder.</p>,
                    ...(onEditFolders
                        ? { actions: <Button type="button" size="sm" variant="secondary" fill="outline" onClick={() => { onOpen(undefined); onEditFolders(); }}>{folders.length ? "Edit folders" : "Add folders"}</Button> }
                        : {})
                }}>
                <UiIcon name="folder" size="sm" />
                <span className="eesha-foot-text">{folderLabel}</span>
            </FooterItem>
        )
        : null;

    const agentKeys = new Set(agentFiles.map(file => pathKey(file.path)));
    const byAi = repo ? repo.files.filter(file => agentKeys.has(pathKey(`${repo.root}/${file.path}`))) : [];
    const byYou = repo ? repo.files.filter(file => !agentKeys.has(pathKey(`${repo.root}/${file.path}`))) : [];
    const changed = byAi.length + byYou.length;

    const branchItem = chat && repo?.branch
        ? (
            <FooterItem
                label={`Branch ${repo.branch}`}
                title={`${repo.name}: branch ${repo.branch}${repo.ahead ? `, ${repo.ahead} to push` : ""}${repo.behind ? `, ${repo.behind} to pull` : ""}`}
                {...popupOf("branch")}
                popup={{
                    title: repo.branch,
                    fact: [repo.ahead ? `↑${repo.ahead}` : "", repo.behind ? `↓${repo.behind}` : ""].filter(Boolean).join(" ") || undefined,
                    width: 380,
                    body: changed
                        ? (
                            <>
                                <FilePart title="By the AI, this session" ai files={byAi} />
                                <FilePart title="By you" files={byYou} />
                            </>
                        )
                        : <p className="eesha-foot-note">Nothing changed since the last commit.</p>,
                    actions: (
                        <>
                            {onAllChanges && agentFiles.length
                                ? (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        fill="ghost"
                                        title="Every turn's changed files, in the drawer"
                                        onClick={() => { onOpen(undefined); onAllChanges(); }}>
                                        See all changes
                                    </Button>
                                )
                                : null}
                            <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                fill="outline"
                                onClick={() => void navigator.clipboard.writeText(repo.branch ?? "").then(() => onNote(`Copied the branch name ${repo.branch}.`), () => onNote("The browser did not let the page copy."))}>
                                Copy name
                            </Button>
                            {onOpenGit
                                ? <Button type="button" size="sm" variant="primary" onClick={() => { onOpen(undefined); onOpenGit(); }}>Open Git</Button>
                                : null}
                        </>
                    )
                }}>
                <UiIcon name="branch" size="sm" />
                <span className="eesha-foot-text">{repo.branch}</span>
                {repo.ahead ? <span>↑{repo.ahead}</span> : null}
                {repo.behind ? <span>↓{repo.behind}</span> : null}
                {changed ? <span className="eesha-foot-muted">{changed} changed</span> : null}
            </FooterItem>
        )
        : null;

    // 2. Middle: the other sessions, and the spec.

    const waiting = chats.filter(row => row.chatId !== chatId && row.waiting !== undefined);
    const working = chats.filter(row => row.chatId !== chatId && row.waiting === undefined && row.working);

    const answer = async (row: ChatRow, askId: string, reply: "allow-once" | "deny") => {

        setAnswering(askId);

        const result = await answerAsk(row.chatId, askId, reply);

        setAnswering(undefined);

        if ("problem" in result)
            onNote(result.problem === ALREADY_ANSWERED ? `The question in '${row.title}' was answered already.` : result.problem);
    };

    const othersFact = [waiting.length ? `${waiting.length} need${waiting.length === 1 ? "s" : ""} you` : "", working.length ? `${working.length} working` : ""].filter(Boolean).join(" · ");

    const othersItem = waiting.length || working.length
        ? (
            <FooterItem
                label="Other sessions"
                title={`Other sessions: ${othersFact}`}
                tone={waiting.length ? "waiting" : "normal"}
                {...popupOf("others")}
                popup={{
                    title: "Other sessions",
                    fact: othersFact,
                    width: 400,
                    body: (
                        <ul className="eesha-foot-sessions">
                            {[...waiting, ...working].map(row => {

                                const ask = row.ask;
                                const answers = ask?.kind === "permission" ? ask.answers : [];
                                const busy = ask !== undefined && answering === ask.askId;

                                return (
                                    <li key={row.chatId} className={`eesha-foot-session${row.waiting !== undefined ? " eesha-foot-session--waiting" : ""}`}>
                                        <span className={`eesha-foot-dot eesha-foot-dot--${row.waiting !== undefined ? "bad" : "working"}`} aria-hidden="true" />
                                        <div className="eesha-foot-session__main">
                                            <span className="eesha-foot-session__title" title={row.title}>{row.title}</span>
                                            <span className={`eesha-foot-session__why${row.waiting !== undefined ? " is-bad" : ""}`}>
                                                {row.waiting !== undefined ? askText(ask, row.waiting) : "Working"}
                                            </span>
                                            <div className="eesha-foot-session__actions">
                                                {ask && answers.includes("allow-once")
                                                    ? <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => void answer(row, ask.askId, "allow-once")}>Allow once</Button>
                                                    : null}
                                                {ask && answers.includes("deny")
                                                    ? <Button type="button" size="sm" variant="secondary" fill="outline" disabled={busy} onClick={() => void answer(row, ask.askId, "deny")}>Deny</Button>
                                                    : null}
                                                <Button type="button" size="sm" variant="secondary" fill="outline" onClick={() => { onOpen(undefined); onOpenChat(row.chatId); }}>
                                                    {row.waiting !== undefined && !answers.length ? "Open and answer" : "Open"}
                                                </Button>
                                            </div>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ),
                    ...(waiting.length ? { actions: <span className="eesha-foot-muted">Next one that needs you: Alt+Shift+↓</span> } : {})
                }}>
                <span className={`eesha-foot-dot eesha-foot-dot--${waiting.length ? "bad" : "working"}`} aria-hidden="true" />
                <span>{othersFact}</span>
            </FooterItem>
        )
        : null;

    const listed = spec && specs
        ? specs.find(one => one.row.name === spec.spec && (one.folder ? folderKey(one.folder) : "") === (spec.folder ? folderKey(spec.folder) : ""))
        : undefined;
    const phases = spec && listed ? phaseLines(listed.row, chatsOfSpec(chats, workspaceKey(spec.workspace), listed)) : undefined;

    /** The phase chat's phase, in words. */
    const phaseWord = spec?.phase ? spec.phaseLabel ?? phaseIdOf(spec.phase) : undefined;

    const specItem = spec
        ? (
            <FooterItem
                label={`Spec ${spec.spec}`}
                title={phaseWord ? `This session is the ${phaseWord} phase of spec ${spec.spec}` : `This session is tied to spec ${spec.spec}`}
                {...popupOf("spec")}
                popup={{
                    title: spec.spec,
                    ...(phaseWord ? { fact: `this session: ${phaseWord}` } : {}),
                    body: phases
                        ? (
                            <ol className="eesha-foot-phases">
                                {phases.map(phase => {

                                    const look = PHASE_LOOK[phase.state];

                                    return (
                                        <li key={phase.id} className={`eesha-foot-phases__phase eesha-foot-phases__phase--${phase.state}`}>
                                            <UiIcon name={look.icon} size="sm" />
                                            <span>{phase.label}</span>
                                            {look.word ? <span className="eesha-foot-phases__word">{look.word}</span> : null}
                                        </li>
                                    );
                                })}
                            </ol>
                        )
                        : <p className="eesha-foot-note">{specs ? "This spec is not in the list any more." : "Reading the spec..."}</p>,
                    ...(onOpenSpec
                        ? { actions: <Button type="button" size="sm" variant="primary" onClick={() => { onOpen(undefined); onOpenSpec(); }}>Open spec</Button> }
                        : {})
                }}>
                <UiIcon name="checklist" size="sm" />
                <span className="eesha-foot-text">{spec.spec}</span>
                {phaseWord ? <span className="eesha-foot-muted">{phaseWord}</span> : null}
            </FooterItem>
        )
        : null;

    // 3. Right: the chat's items, Logs and the version.

    const versionItem = version
        ? (
            <FooterItem
                label="Eesha Code version"
                title={building ? "Building from source..." : `Eesha Code ${version}`}
                {...popupOf("version")}
                popup={{
                    title: "Eesha Code",
                    fact: version,
                    width: 300,
                    body: (
                        <dl className="eesha-foot-facts">
                            <div><dt>Runs from</dt><dd>{install === "source" ? "source" : "the npm package"}</dd></div>
                            {window.location.port ? <div><dt>Port</dt><dd>{window.location.port}</dd></div> : null}
                        </dl>
                    ),
                    actions: (
                        <>
                            <a className="eesha-foot-link" href={repoUrl} target="_blank" rel="noreferrer">
                                <UiIcon name="github" size="sm" />
                                GitHub
                            </a>
                            {install === "source"
                                ? <Button type="button" size="sm" variant="primary" disabled={building} onClick={() => { onOpen(undefined); onBuild(); }}>Build and restart</Button>
                                : <Button type="button" size="sm" variant="primary" onClick={() => { onOpen(undefined); onUpdate(); }}>Check for updates</Button>}
                        </>
                    )
                }}>
                {building ? "building…" : `v${version}`}
            </FooterItem>
        )
        : null;

    const start = foldersItem || branchItem ? <>{foldersItem}{branchItem}</> : undefined;
    const middle = othersItem || specItem ? <>{othersItem}{othersItem && specItem ? <FooterSep /> : null}{specItem}</> : undefined;

    return (
        <AppFooter
            className="eesha-footer"
            start={start}
            middle={middle}
            end={
                <>
                    {chatSlot ? <span className="eesha-foot-chat" ref={chatSlot} /> : null}
                    {logs
                        ? (
                            <FooterItem label="Logs of this session" title="Logs of this session (Ctrl+Shift+U)" pressed={logs.shown} onClick={logs.onClick}>
                                <UiIcon name="logs" size="sm" />
                                <span>Logs</span>
                            </FooterItem>
                        )
                        : null}
                    {versionItem}
                </>
            } />
    );
}
