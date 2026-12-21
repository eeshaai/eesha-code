import React, { useEffect, useRef, useState } from "react";

import { ALREADY_ANSWERED, API, type ChatInfo, type ChatRow, folderKey, type GitLists, type GitStatus, type Workspace, workspaceKey } from "../server/protocol";
import { startAgo } from "../view/start/startText";
import { AppFooter, Button, FooterItem, FooterSep, type IconName, UiIcon } from "../view/ui";
import { answerAsk, bridge } from "./bridge";
import { type Aliases, folderName, specHref } from "./chatGroups";
import { useSpecs } from "./ChatList";
import { type GitStep, type ListedBranch, recentBranches } from "./gitView";
import { explorerAddress } from "../shared/explorerAddress";
import { openWindow } from "./openWindow";
import { chatAddress } from "./pageRoute";
import { RECENT_SHOWN, type RecentPlace, recentKey } from "./recent";
import { askText, chatsOfSpec, phaseIdOf, phaseLines } from "./sideViewFacts";
import { PHASE_LOOK } from "./specsPane/phaseLook";
import { StepButton } from "./pageFooter/StepButton";

/*
 * The page's footer: what is happening now. Three parts:
 * 1. Left - where you are: Recent (a clock: the last sessions and specs
 *    you opened, to go back to one), File explorer (an open folder: it
 *    opens in a new app window, to look at any folder with no session), the
 *    session's folders and its branch. The branch popup has the git
 *    steps used most.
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

    /** The branch popup's git steps: the Git view runs them. `off`: the agent works, so none can run. */
    git?: { off: boolean; onStep(step: GitStep): void };

    /** The clock's list: the sessions and specs opened last in this browser, newest first (recent.ts). */
    recent: readonly RecentPlace[];

    /** Every workspace: each Recent row says which one it is in. */
    workspaces: readonly Workspace[];

    /** The page on screen, by `recentKey`: not listed under Recent. */
    hereKeys: readonly string[];

    onNote(text: string): void;

    /** Where ChatPane draws the chat's own items. */
    chatSlot?(element: HTMLElement | null): void;

    /** The Logs item: absent with no session and no spec. `ofSpec`: a spec with no session beside it. */
    logs?: { shown: boolean; ofSpec?: boolean; onClick(): void };

    /** The session's shell - the same way. */
    shell?: { shown: boolean; onClick(): void };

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

/** How many of your other branches the branch popup offers to switch to. The Git view's branch window has them all. */
const BRANCHES_SHOWN = 3;

export default function PageFooter(props: PageFooterProps) {

    const { chat, aliases, folderLabel, repo, chats, chatId, onOpenChat, spec, onOpenSpec, onEditFolders, onOpenGit, git, recent, workspaces, hereKeys, onNote, chatSlot, logs, shell, version, install, building, onUpdate, onBuild, repoUrl, open, onOpen } = props;

    /** The card being answered from the other sessions popup: its buttons wait. */
    const [answering, setAnswering] = useState<string | undefined>();

    /** The popup props of the item with this key: open when the page says so. */
    const popupOf = (key: string) => ({ open: open === key, onOpenChange: (on: boolean) => onOpen(on ? key : undefined) });

    // The spec's phases are read only while its popup is open.
    const { specs } = useSpecs(open === "spec" ? spec?.workspace : undefined);

    // 1. Left: Recent, the folders and the branch.

    const now = Date.now();

    /** A workspace's name, by its key. */
    const placeName = (key: string | undefined): string => (key ? workspaces.find(one => workspaceKey(one) === key)?.name : undefined) ?? "No workspace";

    /**
     * Recent's rows: the newest first, not the page on screen, and only
     * places still there - a deleted session, or a spec of a workspace that
     * is gone, drops out.
     */
    const recentRows = recent
        .filter(one => !hereKeys.includes(recentKey(one)))
        .flatMap(one => {

            if (one.kind === "session") {

                const row = chats.find(each => each.chatId === one.chatId);

                return row
                    ? [{
                        key: recentKey(one),
                        icon: (row.spec ? "checklist" : "chat") as IconName,
                        title: row.title,
                        href: chatAddress(row.chatId),
                        at: one.at,
                        waiting: row.waiting !== undefined,
                        note: row.waiting !== undefined ? askText(row.ask, row.waiting) : `Session · ${placeName(row.workspace)}`
                    }]
                    : [];
            }

            return workspaces.some(each => workspaceKey(each) === one.workspace)
                ? [{
                    key: recentKey(one),
                    icon: "checklist" as IconName,
                    title: one.spec,
                    href: specHref(chats, one.workspace, one.spec, one.folder),
                    at: one.at,
                    waiting: false,
                    note: `Spec · ${placeName(one.workspace)}`
                }]
                : [];
        })
        .slice(0, RECENT_SHOWN);

    /** When Recent opens (Ctrl+E too), its first row takes the focus, so the arrow keys and Enter work at once. */
    const recentList = useRef<HTMLUListElement | null>(null);

    useEffect(() => {

        if (open !== "recent")
            return;

        const timer = window.setTimeout(() => recentList.current?.querySelector<HTMLAnchorElement>("a")?.focus(), 0);

        return () => window.clearTimeout(timer);

    }, [open]);

    /** Up and down move between Recent's rows. */
    const moveInRecent = (event: React.KeyboardEvent<HTMLUListElement>): void => {

        if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
            return;

        const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a")];
        const at = links.indexOf(document.activeElement as HTMLAnchorElement);
        const next = links[(at + (event.key === "ArrowDown" ? 1 : links.length - 1)) % links.length];

        event.preventDefault();
        next?.focus();
    };

    const recentItem = (
        <FooterItem
            label="Recent sessions and specs"
            title="Recent sessions and specs (Ctrl+E)"
            {...popupOf("recent")}
            popup={{
                title: "Recent",
                fact: "Ctrl+E",
                body: recentRows.length
                    ? (
                        <ul className="eesha-foot-recent" ref={recentList} onKeyDown={moveInRecent}>
                            {recentRows.map(row => (
                                <li key={row.key}>
                                    <a className="eesha-foot-recent__row" href={row.href} title={row.title} onClick={() => onOpen(undefined)}>
                                        <UiIcon name={row.icon} size="sm" />
                                        <span className="eesha-foot-recent__main">
                                            <span className="eesha-foot-recent__title">{row.title}</span>
                                            <span className={`eesha-foot-recent__note${row.waiting ? " is-bad" : ""}`}>{row.note}</span>
                                        </span>
                                        <span className="eesha-foot-recent__at">{startAgo(row.at, now)}</span>
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )
                    : <p className="eesha-foot-note">Sessions and specs you open show here, the newest first, so you can go back to one.</p>
            }}>
            <UiIcon name="history" size="sm" />
        </FooterItem>
    );

    /** File explorer, in a new app window each click. An open folder: the session's folders item has a closed one. */
    const explorerItem = (
        <FooterItem label="File explorer" title="File explorer: opens in a new window" onClick={() => openWindow(explorerAddress())}>
            <UiIcon name="folder-open" size="sm" />
        </FooterItem>
    );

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

    /** The branches read for the branch popup, with the repository they are of. Read again each time it opens. */
    const [branches, setBranches] = useState<{ root: string; list?: ListedBranch[]; problem?: string } | undefined>();

    const repoRoot = repo?.root;

    useEffect(() => {

        if (open !== "branch" || !repoRoot)
            return;

        let gone = false;

        setBranches({ root: repoRoot });

        void bridge.request<Partial<GitLists>>(API.gitLists, bridge.viewBody({ root: repoRoot }))
            .then(answer => { if (!gone) setBranches({ root: repoRoot, ...(answer.branches ? { list: answer.branches } : { problem: answer.problem ?? "Could not read the branches." }) }); })
            .catch(() => { if (!gone) setBranches({ root: repoRoot, problem: "Could not reach the server." }); });

        return () => { gone = true; };

    }, [open, repoRoot]);

    /** A git step of the branch popup: the popup closes and the Git view runs it. */
    const step = (one: GitStep): void => {

        onOpen(undefined);
        git?.onStep(one);
    };

    const off = git?.off ?? true;
    const ours = branches && branches.root === repoRoot ? branches : undefined;
    const shownBranches = ours?.list ? recentBranches(ours.list, BRANCHES_SHOWN) : undefined;

    /** Where the branch is against its upstream, in words. */
    const syncText = repo
        ? repo.upstream
            ? [`Tracks ${repo.upstream}`, repo.behind ? `${repo.behind} to pull` : "", repo.ahead ? `${repo.ahead} to push` : "", !repo.behind && !repo.ahead ? "up to date" : ""].filter(Boolean).join(" · ")
            : "Not on the remote yet. Push publishes it."
        : "";

    const branchItem = chat && repo?.branch
        ? (
            <FooterItem
                label={`Branch ${repo.branch}`}
                title={`${repo.name}: branch ${repo.branch}${repo.behind ? `, ${repo.behind} to pull` : ""}${repo.ahead ? `, ${repo.ahead} to push` : ""}`}
                {...popupOf("branch")}
                popup={{
                    title: repo.branch,
                    body: (
                        <>
                            <p className="eesha-foot-note">{syncText}</p>
                            {git
                                ? (
                                    <>
                                        <div className="eesha-foot-steps" role="group" aria-label="Git steps">
                                            <StepButton icon="pull" label={repo.behind ? `Pull ${repo.behind} commit${repo.behind === 1 ? "" : "s"}` : "Pull"} count={repo.behind} disabled={off} onClick={() => step({ kind: "pull" })} />
                                            <StepButton
                                                icon={repo.upstream ? "push" : "cloud-upload"}
                                                label={repo.upstream ? repo.ahead ? `Push ${repo.ahead} commit${repo.ahead === 1 ? "" : "s"}` : "Push" : "Publish the branch: push it and make it track the remote"}
                                                count={repo.ahead}
                                                disabled={off}
                                                onClick={() => step({ kind: "push" })} />
                                            {repo.upstream ? <StepButton icon="sync" label="Sync: pull, then push" disabled={off} onClick={() => step({ kind: "sync" })} /> : null}
                                            <StepButton icon="cloud-download" label="Fetch: see what is new on the remote" disabled={off} onClick={() => step({ kind: "fetch" })} />
                                            <span className="eesha-foot-steps__gap" aria-hidden="true" />
                                            <StepButton icon="branch-new" label="New branch from here" disabled={off} onClick={() => step({ kind: "newBranch" })} />
                                            <StepButton icon="package" label="Stash all changes" disabled={off || !repo.files.length} onClick={() => step({ kind: "stash" })} />
                                            <StepButton
                                                icon="copy"
                                                label="Copy the branch name"
                                                onClick={() => void navigator.clipboard.writeText(repo.branch ?? "").then(() => onNote(`Copied the branch name ${repo.branch}.`), () => onNote("The browser did not let the page copy."))} />
                                        </div>
                                        <div className="eesha-foot-group">Switch to</div>
                                        {shownBranches
                                            ? shownBranches.length
                                                ? (
                                                    <ul className="eesha-foot-branches">
                                                        {shownBranches.map(one => (
                                                            <li key={one.name}>
                                                                <button type="button" className="eesha-foot-branches__row" disabled={off} title={`Switch to ${one.name}`} onClick={() => step({ kind: "switch", branch: one.name })}>
                                                                    <UiIcon name="branch" size="sm" />
                                                                    <span className="eesha-foot-branches__name">{one.name}</span>
                                                                    {one.at ? <span className="eesha-foot-branches__at">{startAgo(one.at, now)}</span> : null}
                                                                </button>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                )
                                                : <p className="eesha-foot-note">No other branch here.</p>
                                            : <p className="eesha-foot-note">{ours?.problem ?? "Reading the branches..."}</p>}
                                    </>
                                )
                                : null}
                        </>
                    ),
                    actions: (
                        <>
                            {git ? <Button type="button" size="sm" variant="secondary" fill="ghost" disabled={off} onClick={() => step({ kind: "allBranches" })}>All branches</Button> : null}
                            {onOpenGit
                                ? <Button type="button" size="sm" variant="primary" onClick={() => { onOpen(undefined); onOpenGit(); }}>Open Git</Button>
                                : null}
                        </>
                    )
                }}>
                <UiIcon name="branch" size="sm" />
                <span className="eesha-foot-text">{repo.branch}</span>
                {repo.behind ? <span>↓{repo.behind}</span> : null}
                {repo.ahead ? <span>↑{repo.ahead}</span> : null}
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

    const start = <>{recentItem}{explorerItem}{foldersItem || branchItem ? <FooterSep /> : null}{foldersItem}{branchItem}</>;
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
                            <FooterItem label={logs.ofSpec ? "Logs of this spec" : "Logs of this session"} title={logs.ofSpec ? "Logs of this spec" : "Logs of this session (Ctrl+Shift+U)"} pressed={logs.shown} onClick={logs.onClick}>
                                <UiIcon name="logs" size="sm" />
                                <span>Logs</span>
                            </FooterItem>
                        )
                        : null}
                    {shell
                        ? (
                            <FooterItem label="Shell of this session" title="A shell to type your own commands in" pressed={shell.shown} onClick={shell.onClick}>
                                <UiIcon name="terminal" size="sm" />
                                <span>Shell</span>
                            </FooterItem>
                        )
                        : null}
                    {versionItem}
                </>
            } />
    );
}
