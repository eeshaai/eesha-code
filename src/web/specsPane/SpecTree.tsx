import type { ChatRow } from "../../server/protocol";
import { runtimeName } from "../../shared/runtimeNames";
import { startAgo } from "../../view/start/startText";
import { type IconName, SessionDot, UiIcon } from "../../view/ui";
import { stageHref } from "../app/stageLinks";
import { type Aliases, baseName, folderName } from "../chatGroups";
import { chatAddress } from "../pageRoute";
import { askText } from "../sideViewFacts";
import { PHASE_LOOK } from "./phaseLook";
import { type Look, type RepoLine, type SpecHere, type SpecLine, stageKey, type StageLine } from "./tree";

/*
 * The lines of the Specs view's tree (tree.ts): a spec, its repos, their
 * stages and the stages' sessions. One line each. The thin line in front
 * of a level goes down from the arrow that opened it.
 */

interface TreeProps {

    /** The keys of the open lines. */
    open: ReadonlySet<string>;

    onToggle(key: string): void;

    onPin(name: string): void;

    workspace: string;

    aliases: Aliases;

    here?: SpecHere;
}

/** The dot of a closed line. */
function LookDot({ look }: { look?: Look }) {

    return look ? <SessionDot state={look === "waiting" ? { waiting: "a session" } : { working: true }} /> : null;
}

function Arrow({ open }: { open: boolean }) {

    return <span className="eesha-tree__arrow"><UiIcon name={open ? "expand" : "chevron-right"} size="xs" /></span>;
}

function RowIcon({ name }: { name: IconName }) {

    return <span className="eesha-tree__icon"><UiIcon name={name} size="xs" /></span>;
}

export function SpecTree({ lines, ...tree }: TreeProps & { lines: readonly SpecLine[] }) {

    return (
        <ul className="eesha-tree">
            {lines.map(line => <SpecRow key={line.name} line={line} {...tree} />)}
        </ul>
    );
}

function SpecRow({ line, ...tree }: TreeProps & { line: SpecLine }) {

    const open = tree.open.has(line.name);
    const names = line.repos.map(repo => folderName(repo.folder, tree.aliases));

    return (
        <li>
            <div className="eesha-tree__row eesha-tree__row--spec">
                <button type="button" className="eesha-tree__main" aria-expanded={open} title={`Spec ${line.name}`} onClick={() => tree.onToggle(line.name)}>
                    <Arrow open={open} />
                    <UiIcon name="checklist" size="sm" />
                    <span className="eesha-tree__name">{line.name}</span>
                    {open ? null : <LookDot look={line.look} />}
                    <span className="eesha-tree__space" />
                    {open ? null : <span className="eesha-tree__fact">{line.repos.length} repo{line.repos.length === 1 ? "" : "s"}</span>}
                </button>
                <button
                    type="button"
                    className={`eesha-tree__pin${line.pinned ? " eesha-tree__pin--on" : ""}`}
                    aria-label={`${line.pinned ? "Unpin" : "Pin"} ${line.name}`}
                    title={line.pinned ? "Unpin" : "Pin: it stays at the top in this workspace"}
                    onClick={() => tree.onPin(line.name)}>
                    <UiIcon name="pin" size="xs" />
                </button>
            </div>
            {open
                ? (
                    <ul className="eesha-tree__under">
                        {line.repos.map((repo, at) => (
                            <RepoRow
                                key={repo.key}
                                repo={repo}
                                spec={line.name}
                                name={names[at]!}
                                {...(names.filter(name => name === names[at]).length > 1 ? { where: baseName(repo.folder.replace(/[\\/]+[^\\/]+[\\/]*$/, "")) } : {})}
                                {...tree} />
                        ))}
                    </ul>
                )
                : null}
        </li>
    );
}

/** One repo that has the spec. `where`: the folder it is in, said when two repos have the same name. */
function RepoRow({ repo, spec, name, where, ...tree }: TreeProps & { repo: RepoLine; spec: string; name: string; where?: string }) {

    const open = tree.open.has(repo.key);

    return (
        <li>
            <div className="eesha-tree__row">
                <button type="button" className="eesha-tree__main" aria-expanded={open} title={repo.folder} onClick={() => tree.onToggle(repo.key)}>
                    <Arrow open={open} />
                    <UiIcon name="repo" size="sm" />
                    <span className="eesha-tree__name">{name}</span>
                    {where ? <span className="eesha-tree__quiet">{where}</span> : null}
                    {repo.style ? <span className="eesha-tree__quiet">{repo.style}</span> : null}
                    {open ? null : <LookDot look={repo.look} />}
                </button>
            </div>
            {open
                ? repo.placed
                    ? <ul className="eesha-tree__under">{repo.stages.map(stage => <StageRow key={stage.id} stage={stage} repo={repo} spec={spec} {...tree} />)}</ul>
                    : <p className="eesha-tree__note">No style could place it, so it has no stages.</p>
                : null}
        </li>
    );
}

function StageRow({ stage, repo, spec, ...tree }: TreeProps & { stage: StageLine; repo: RepoLine; spec: string }) {

    const key = stageKey(repo, stage.id);
    const open = tree.open.has(key) && stage.sessions.length > 0;
    const look = PHASE_LOOK[stage.state];
    const { here } = tree;

    // The session on screen is marked. While its line does not show, its stage is.
    const onSpec = here?.spec === spec && (here.folder ?? "") === (repo.inFolder ?? "");
    const sessionShows = open && stage.sessions.some(chat => chat.chatId === here?.chatId);
    const marked = onSpec && here?.stage === stage.id && !sessionShows;

    const at = { spec, ...(repo.inFolder ? { folder: repo.inFolder } : {}) };
    const newest = stage.sessions[0];
    const href = newest ? chatAddress(newest.chatId, at) : stageHref([], { workspace: tree.workspace, ...at }, stage.id);

    return (
        <li>
            <div className={`eesha-tree__row eesha-tree__row--${stage.state}${stage.missing ? " eesha-tree__row--missing" : ""}${marked ? " eesha-tree__row--here" : ""}`}>
                {stage.sessions.length
                    ? (
                        <button type="button" className="eesha-tree__toggle" aria-expanded={open} aria-label={`Sessions of ${stage.label}`} onClick={() => tree.onToggle(key)}>
                            <Arrow open={open} />
                        </button>
                    )
                    : <span className="eesha-tree__toggle eesha-tree__toggle--none" />}
                <a
                    className="eesha-tree__main"
                    href={href}
                    aria-current={marked ? "page" : undefined}
                    title={`${stage.label}: ${look.tip}\n${newest ? "Opens its newest session" : "No session on this machine yet"}`}>
                    <RowIcon name={look.icon} />
                    <span className="eesha-tree__name">{stage.label}</span>
                    <span className="eesha-tree__space" />
                    {look.word ? <span className="eesha-tree__word">{look.word}</span> : null}
                </a>
            </div>
            {open
                ? (
                    <ul className="eesha-tree__under">
                        {stage.sessions.map(chat => <SessionLine key={chat.chatId} chat={chat} href={chatAddress(chat.chatId, at)} here={here?.chatId === chat.chatId} />)}
                    </ul>
                )
                : null}
        </li>
    );
}

function SessionLine({ chat, href, here }: { chat: ChatRow; href: string; here: boolean }) {

    const state = chat.waiting !== undefined ? "waiting" : chat.working ? "working" : undefined;

    return (
        <li>
            <div className={`eesha-tree__row eesha-tree__row--session${state ? ` eesha-tree__row--${state}` : ""}${here ? " eesha-tree__row--here" : ""}`}>
                <a
                    className="eesha-tree__main"
                    href={href}
                    aria-current={here ? "page" : undefined}
                    title={chat.waiting !== undefined ? `${chat.title}\n${askText(chat.ask, chat.waiting)}` : chat.title}>
                    <RowIcon name="chat" />
                    <span className="eesha-tree__name">{chat.title}</span>
                    {chat.runtime ? <span className="eesha-tree__quiet">{runtimeName(chat.runtime)}</span> : null}
                    <span className="eesha-tree__space" />
                    {state
                        ? <span className="eesha-tree__word">{state === "waiting" ? "needs you" : "working"}</span>
                        : <span className="eesha-tree__fact">{startAgo(chat.at, Date.now())}</span>}
                </a>
            </div>
        </li>
    );
}
