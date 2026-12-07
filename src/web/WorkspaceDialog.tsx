import React, { useEffect, useMemo, useState } from "react";

import { runtimeLabel } from "../view/ChatView";
import { Button, Checkbox, Input, Modal, Select, Textarea, UiIcon } from "../view/ui";
import { AiOptions, ALIAS_LIMIT, API, branchNameFor, Workspace, WorkspaceLink, type WorktreeOffer, worktreeOpen } from "../server/protocol";
import ConnectorPick from "./ConnectorPick";
import { bridge } from "./bridge";
import { forgetShells } from "./CommandBlock";
import { FolderChoice, useRecentFolders } from "./WorkspaceFolders";

/*
 * The window behind "Add workspace" (at the top of the AI panel's list)
 * and "Edit workspace" (on a workspace's menu). It sets, in the order
 * you fill them in:
 *
 *   - the main folder, where a new session starts and where SDD keeps
 *     the specs;
 *   - the one ADO work item or GitHub issue it is for, picked through
 *     the connectors; its number and title fill an empty name;
 *   - the name the lists show - empty: the main folder's name;
 *   - its own worktree (below);
 *   - then, for new sessions: extra folders they may use, the runtime,
 *     model and effort they start on (one row), whether they may use
 *     the system temp folder, and the machines.
 *
 * Folders are picked from the folders used before, or with a small
 * folder browser (WorkspaceFolders.tsx).
 *
 * A workspace this window adds - with Add workspace, Next work item, or
 * for a folder that was no workspace yet - opens on its own page once
 * the window closes. A saved change leaves you where you were.
 *
 * A session already there keeps what it has. When editing, the main
 * folder cannot change: sessions are listed under a workspace by it.
 *
 * "Next work item" (on a workspace's menu) opens it for a new workspace
 * on the same folders and with the same start choices, but no name and
 * no item: the item list opens at once. The main folder stays locked.
 *
 * A new workspace whose main folder is in git can have its own worktree
 * (server/worktrees.ts): its own folder and a new branch, where all its
 * sessions and specs work. The switch is off until you turn it on, also
 * when a work item is picked. The branch is named from the work item, and can
 * be changed before saving. A worktree is only made when the workspace
 * is added.
 */

/** The runtime and model lists' "no default" choice. */
const NONE = "";

export default function WorkspaceDialog({ editing, editKey, next, onClose, onAdded }: {

    /** The workspace changed - or, for a folder sessions work in that is no workspace yet, the one it becomes. Nothing: a new one. */
    editing?: Workspace;

    /** The key of the workspace being changed. Absent: the save adds a workspace. */
    editKey?: string;

    /** "Next work item": a new workspace like this one. */
    next?: Workspace;

    onClose(): void;

    /** A workspace was added: the window closes, and the page opens it, by its key. */
    onAdded(key: string): void;
}) {

    const [options, setOptions] = useState<AiOptions | undefined>();
    const recent = useRecentFolders();

    // What the fields start with: the workspace changed, else the one the next work item follows.
    const base = editing ?? next;
    const locked = base !== undefined;

    const [name, setName] = useState(editing?.name ?? "");
    const [folders, setFolders] = useState<string[]>(base?.folders ?? []);
    const [runtime, setRuntime] = useState(base?.runtime ?? NONE);
    const [model, setModel] = useState(base?.model ?? NONE);
    const [effort, setEffort] = useState(base?.effort ?? NONE);
    const [tempFolder, setTempFolder] = useState(base?.tempFolder === true);

    /**
     * The machines its command blocks leave out of the Run list
     * (docs/phase-2/6-machines.md). Sent back on every save, so a save
     * never loses them.
     */
    const [hiddenMachines, setHiddenMachines] = useState<string[]>(base?.hiddenMachines ?? []);

    /** Every machine in settings.json, by name. */
    const [machines, setMachines] = useState<string[]>([]);

    /** The worktree setup: files copied from the clone (one per line), and a command run in it. */
    const [setupCopy, setSetupCopy] = useState((base?.worktreeSetup?.copy ?? []).join("\n"));
    const [setupRun, setSetupRun] = useState(base?.worktreeSetup?.run ?? "");
    const [problem, setProblem] = useState<string | undefined>();
    const [saving, setSaving] = useState(false);

    /** Saved, with something to say first: only Close is left. */
    const [savedNote, setSavedNote] = useState<string | undefined>();

    /** The key of the workspace this window added. Closing the window then opens its page. */
    const [addedKey, setAddedKey] = useState<string | undefined>();
    const close = () => addedKey ? onAdded(addedKey) : onClose();

    /** The work item or issue this workspace is for. */
    const [link, setLink] = useState<WorkspaceLink | undefined>(editing?.link);
    const [picking, setPicking] = useState(next !== undefined);

    /** The name was filled from the item, not typed: picking another item changes it too. */
    const [autoName, setAutoName] = useState(false);

    useEffect(() => {

        let live = true;

        void bridge.request<AiOptions>(API.aiOptions, {}).then(answer => {

            if (live && Array.isArray(answer.runtimes))
                setOptions(answer);
        });

        void bridge.request<{ machines?: string[] }>(API.machines, {}).then(answer => {

            if (live && Array.isArray(answer.machines))
                setMachines(answer.machines);
        });

        return () => { live = false; };
    }, []);

    const runtimes = useMemo(() => (options?.runtimes ?? []).map(id => ({ id, label: runtimeLabel(id) })), [options]);
    const defaultName = options?.defaultRuntime ? runtimeLabel(options.defaultRuntime) : "the default runtime";

    // The runtime whose models the model list shows: the one picked, or on
    // "Server default" the server's default runtime.
    const listRuntime = runtime || options?.defaultRuntime || NONE;

    const models = listRuntime && options?.models[listRuntime]
        ? options.models[listRuntime]!.map(one => ({ id: one.id, label: one.name ?? one.id, disabled: one.disabled === true }))
        : undefined;

    // A model belongs to one runtime, so picking one on "Server default"
    // saves the default runtime with it - the runtime list then shows it.
    const pickModel = (id: string) => {

        setModel(id);
        setEffort(NONE);

        if (id && !runtime && listRuntime)
            setRuntime(listRuntime);
    };

    // The effort levels of the model picked, when the list knows any.
    const efforts = listRuntime && model
        ? options?.models[listRuntime]?.find(one => one.id === model)?.efforts
        : undefined;

    // Where the work item list can start, for the connectors set up: your
    // own items first, then the whole connector.
    const pickFrom = useMemo(() => (options?.connectors ?? []).flatMap(id => id === "ado"
        ? [{ id: "ado>mine>workitems", label: "My Azure DevOps work items" }, { id: "ado", label: "All of Azure DevOps" }]
        : [{ id: "github>mine>issues", label: "My GitHub issues" }, { id: "github", label: "All of GitHub" }]), [options]);

    const [from, setFrom] = useState<string | undefined>();
    const fromRoot = from ?? pickFrom[0]?.id;

    const pickItem = async (path: string[]): Promise<string | undefined> => {

        const answer = await bridge.request<{ link?: WorkspaceLink }>(API.workspaceItem, { path });

        if (!answer.link)
            return answer.problem ?? "Could not read that item.";

        setLink(answer.link);
        setPicking(false);

        // The name follows the item while it is empty or was filled from an item.
        if (!name.trim() || autoName) {
            setName(itemName(answer.link));
            setAutoName(true);
        }

        return undefined;
    };

    const mainFolder = folders[0];
    const extras = folders.slice(1);

    // Its own worktree: only for a new workspace, on a main folder in git.
    // `adding` also decides what Save says.
    const adding = !(editing && editKey);
    const [offer, setOffer] = useState<WorktreeOffer | undefined>();

    /** The switch. Off until you turn it on, also when a work item is picked. */
    const [worktreeSet, setWorktreeSet] = useState(false);
    const worktreeOn = offer !== undefined && !("none" in offer) && worktreeSet;

    /** The branch name as you typed it. Unset: named from the work item, else the name. */
    const [branchTyped, setBranchTyped] = useState<string | undefined>();
    const newBranch = branchTyped ?? branchNameFor(link, name.trim() || (mainFolder ? lastPart(mainFolder) : ""));

    /** The branches the work item already has, made with its "Create a branch". Unset: not read yet. */
    const [linkedBranches, setLinkedBranches] = useState<{ branches: string[]; problem?: string } | undefined>();

    /** The linked branch picked. Unset: the first one; "" a new branch. */
    const [linkedPick, setLinkedPick] = useState<string | undefined>();
    const linkedBranch = linkedPick ?? linkedBranches?.branches[0] ?? "";
    const branch = linkedBranch || newBranch;

    useEffect(() => {

        setLinkedBranches(undefined);
        setLinkedPick(undefined);

        if (!adding || !link || !worktreeOn)
            return;

        let live = true;

        void bridge.request<{ branches?: string[] }>(API.worktreeBranches, { link: link.path })
            .then(answer => { if (live) setLinkedBranches({ branches: answer.branches ?? [], ...(answer.problem ? { problem: answer.problem } : {}) }); })
            .catch(() => undefined);

        return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [adding, link?.path.join(">"), worktreeOn]);

    useEffect(() => {

        setOffer(undefined);

        if (!adding || !mainFolder)
            return;

        let live = true;

        void bridge.request<WorktreeOffer>(API.worktreeOffer, { folder: mainFolder })
            .then(answer => { if (live) setOffer(answer.problem ? { none: answer.problem } : answer); })
            .catch(() => undefined);

        return () => { live = false; };
    }, [adding, mainFolder]);

    // A new main folder takes the first place. If it was an extra folder,
    // it is no longer one.
    const pickMain = (folder: string) => setFolders(current => [folder, ...current.slice(1).filter(one => !samePath(one, folder))]);
    const addExtra = (folder: string) => setFolders(current => current.some(one => samePath(one, folder)) ? current : [...current, folder]);
    const removeExtra = (folder: string) => setFolders(current => [current[0]!, ...current.slice(1).filter(one => one !== folder)]);

    const save = async (): Promise<void> => {

        if (!folders[0]) {
            setProblem("Pick the main folder first.");
            return;
        }

        setSaving(true);
        setProblem(undefined);

        const copy = setupCopy.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const run = setupRun.trim();

        try {

            const answer = await bridge.request<{ problem?: string; note?: string; key?: string }>(API.saveWorkspace, {
                // Kept on every workspace, also one without a worktree: Next work item copies it.
                ...(copy.length || run ? { worktreeSetup: { copy, ...(run ? { run } : {}) } } : {}),
                ...(editKey ? { key: editKey } : {}),
                name: name.trim(),
                folders,
                ...(runtime ? { runtime } : {}),
                ...(runtime && model ? { model } : {}),
                ...(runtime && model && effort && efforts?.includes(effort) ? { effort } : {}),
                ...(tempFolder ? { tempFolder: true } : {}),
                ...(hiddenMachines.length ? { hiddenMachines } : {}),
                ...(link ? { link: link.path } : {}),
                ...(adding && worktreeOn ? { worktree: { branch: branch.trim(), ...(linkedBranch ? { linked: true } : {}) } } : {})
            });

            // A new workspace: its page opens when the window closes.
            const added = adding && answer.key ? answer.key : undefined;

            // Command blocks ask again which machines this workspace offers.
            if (!answer.problem)
                forgetShells();

            if (answer.problem)
                setProblem(answer.problem);
            else if (answer.note) {
                // Saved, and the worktree made - but its setup did not start. Say so before closing.
                setSavedNote(answer.note);
                setAddedKey(added);
            }
            else if (added)
                onAdded(added);
            else
                onClose();

        } catch (error) {

            setProblem(`Could not reach the server: ${(error as Error).message}`);

        } finally {

            setSaving(false);
        }
    };

    // What a new worktree gets: files git does not track, and a command like `npm ci`.
    const setupFields = (
        <>
            <label className="eesha-workspace-field eesha-workspace-field--top">
                <span>Copy in</span>
                <Textarea
                    size="sm"
                    rows={2}
                    aria-label="Files copied into the worktree"
                    placeholder={".env\nconfig/local.json"}
                    value={setupCopy}
                    onChange={event => setSetupCopy(event.target.value)} />
            </label>
            <label className="eesha-workspace-field">
                <span>Then run</span>
                <Input size="sm" aria-label="Setup command" placeholder="Like npm ci - empty: nothing" value={setupRun} onChange={event => setSetupRun(event.target.value)} />
            </label>
            <p className="eesha-ws-hint">
                Files your clone has but git does not track, one per line, relative to the main folder - copied into the worktree when it is made.
                {" "}The command runs there after; a message you send waits until it ends. Next work item keeps both.
            </p>
        </>
    );

    return (
        <Modal show onHide={close} className="eesha-workspace-modal">
            <Modal.Header closeButton onClose={close}>
                <Modal.Title>{editing ? "Workspace" : next ? "Next work item" : "Add a workspace"}</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <p className="eesha-workspace-quiet">
                    {editing
                        ? "What a new session in this workspace starts with. Sessions already in it keep what they have."
                        : next
                            ? `A new workspace on the same folders as '${next.name}', for the next work item. Its sessions are listed apart from the old ones.`
                            : "A group of folders in your session list. A new session in it starts with the choices below."}
                </p>

                {/* The order you fill it in: where, what for, its name, its worktree. Then what new sessions start with. */}
                <div className="eesha-workspace-field eesha-workspace-field--top">
                    <span className="eesha-ws-label">Main folder</span>
                    {locked
                        // Sessions are listed under a workspace by its main folder, so it stays.
                        ? (
                            <div className="eesha-ws-folder" title="Sessions are listed under this folder, so it cannot change.">
                                <span className="eesha-ws-path">{mainFolder}</span>
                                <span className="eesha-ws-tag">{worktreeOpen(base?.worktree) ? "Its worktree is made from here" : "Specs are kept here"}</span>
                            </div>
                        )
                        : (
                            <div>
                                <FolderChoice recent={recent} value={mainFolder} skip={folders} label="Main folder" placeholder="Pick the main folder" onPick={pickMain} />
                                <p className="eesha-ws-hint">New sessions start here. Specs are kept here too.</p>
                            </div>
                        )}
                </div>

                {/* Before Name: the item it is for fills an empty name. */}
                <div className="eesha-workspace-field eesha-workspace-field--top">
                    <span className="eesha-ws-label">Work item</span>
                    {link
                        ? (
                            <div className="eesha-ws-folder eesha-ws-item">
                                <span className="eesha-ws-tag">{link.kind === "workitem" ? `ADO ${link.id}` : link.id}</span>
                                <span className="eesha-ws-item-title" title={link.title}>{link.title}</span>
                                {pickFrom.length
                                    ? <Button size="xs" fill="ghost" variant="secondary" aria-expanded={picking} onClick={() => setPicking(open => !open)}>{picking ? "Hide" : "Change"}</Button>
                                    : null}
                                <Button size="xs" fill="ghost" variant="secondary" aria-label="Remove the work item" onClick={() => { setLink(undefined); setPicking(false); }}>
                                    <UiIcon name="close" />
                                </Button>
                            </div>
                        )
                        : !options
                            ? <p className="eesha-workspace-quiet eesha-ws-label">Loading…</p>
                            : !pickFrom.length
                                ? <p className="eesha-workspace-quiet eesha-ws-label">Connect Azure DevOps or GitHub on the Connectors page to link a work item or an issue.</p>
                                : picking
                                    ? <span />
                                    : (
                                        <div>
                                            <Button size="sm" variant="secondary" fill="outline" onClick={() => setPicking(true)}>Pick a work item or issue</Button>
                                            <p className="eesha-ws-hint">Its number and title become the name when Name is empty.</p>
                                        </div>
                                    )}
                </div>

                {picking && fromRoot
                    ? (
                        <div className="eesha-ws-pick eesha-ws-below">
                            <div className="eesha-ws-pick-from">
                                <Select
                                    aria-label="Pick from"
                                    size="sm"
                                    sort={false}
                                    hideSearch
                                    items={pickFrom}
                                    labelKey="label"
                                    valueKey="id"
                                    value={fromRoot}
                                    onChange={id => setFrom(String(id))} />
                                <Button size="sm" variant="secondary" fill="outline" onClick={() => setPicking(false)}>Cancel</Button>
                            </div>
                            <ConnectorPick
                                key={fromRoot}
                                root={fromRoot.split(">")}
                                emptyText="Nothing here."
                                onPick={pickItem} />
                        </div>
                    )
                    : null}

                {link ? <p className="eesha-ws-hint eesha-ws-hint--field">Sessions here tell the AI about it, and the "&gt;" list offers it first.</p> : null}

                <label className="eesha-workspace-field">
                    <span>Name</span>
                    <Input size="sm" aria-label="Name" placeholder="Empty: the main folder's name" value={name} onChange={event => { setName(event.target.value); setAutoName(false); }} />
                </label>

                {/* After the work item: its branch is named from it. */}
                {adding && mainFolder
                    ? (
                        <>
                            <div className="eesha-workspace-field eesha-workspace-field--top">
                                <span className="eesha-ws-label">Worktree</span>
                                {!offer
                                    ? <p className="eesha-workspace-quiet eesha-ws-label">Loading…</p>
                                    : "none" in offer
                                        ? <p className="eesha-workspace-quiet eesha-ws-label">No worktree for this workspace: {offer.none}</p>
                                        : (
                                            <div className="eesha-ws-label">
                                                <Checkbox
                                                    size="sm"
                                                    label="Own worktree: its own folder and branch, so your clone is not touched"
                                                    checked={worktreeOn}
                                                    onChange={event => setWorktreeSet(event.target.checked)} />
                                            </div>
                                        )}
                            </div>

                            {offer && !("none" in offer) && worktreeOn
                                ? (
                                    <div className="eesha-ws-worktree eesha-ws-below">
                                        {linkedBranches?.branches.length
                                            ? (
                                                <label className="eesha-workspace-field">
                                                    <span>Branch from</span>
                                                    <Select
                                                        aria-label="Branch from"
                                                        size="sm"
                                                        sort={false}
                                                        hideSearch
                                                        items={[
                                                            ...linkedBranches.branches.map(one => ({ id: one, label: `The work item's branch ${one}` })),
                                                            { id: "", label: "A new branch" }
                                                        ]}
                                                        labelKey="label"
                                                        valueKey="id"
                                                        value={linkedBranch}
                                                        onChange={id => setLinkedPick(String(id))} />
                                                </label>
                                            )
                                            : null}
                                        {linkedBranch
                                            ? (
                                                <p className="eesha-ws-hint">
                                                    The work item's own branch, fetched from the remote first, in its own folder under ~/.eesha/wt.
                                                    {" "}Every session and spec of this workspace works there.
                                                </p>
                                            )
                                            : (
                                                <>
                                                    <label className="eesha-workspace-field">
                                                        <span>Branch</span>
                                                        <Input size="sm" aria-label="Branch" placeholder="The new branch's name" value={newBranch} onChange={event => setBranchTyped(event.target.value)} />
                                                    </label>
                                                    <p className="eesha-ws-hint">
                                                        A new branch from {offer.branch ? `${offer.branch} at ` : "commit "}{offer.commit.slice(0, 7)}, in its own folder under ~/.eesha/wt.
                                                        {" "}Every session and spec of this workspace works there.
                                                        {offer.uncommitted
                                                            ? ` ${offer.uncommitted === 1 ? "1 file" : `${offer.uncommitted} files`} not committed in your clone stay there and are not in the worktree.`
                                                            : ""}
                                                    </p>
                                                </>
                                            )}
                                        {linkedBranches?.problem
                                            ? <p className="eesha-ws-hint">Could not read the work item's branches: {linkedBranches.problem}</p>
                                            : null}
                                        {setupFields}
                                    </div>
                                )
                                : null}
                        </>
                    )
                    : null}

                {!adding && editing && worktreeOpen(editing.worktree)
                    ? (
                        <>
                            <div className="eesha-workspace-field eesha-workspace-field--top">
                                <span className="eesha-ws-label">Worktree</span>
                                <div>
                                    <div className="eesha-ws-folder" title={editing.worktree.path}>
                                        <span className="eesha-ws-tag">{editing.worktree.branch}</span>
                                        <span className="eesha-ws-path">{editing.worktree.path}</span>
                                    </div>
                                    <p className="eesha-ws-hint">Sessions and specs of this workspace work here. Finish work item on the workspace menu ends it.</p>
                                </div>
                            </div>
                            <div className="eesha-ws-worktree eesha-ws-below">{setupFields}</div>
                        </>
                    )
                    : null}

                <h3 className="eesha-ws-heading">New sessions in this workspace</h3>

                <div className="eesha-workspace-field eesha-workspace-field--top">
                    <span className="eesha-ws-label">Extra folders</span>
                    <div>
                        {extras.length
                            ? (
                                <ul className="eesha-ws-extras">
                                    {extras.map(folder => (
                                        <li key={folder} className="eesha-ws-folder">
                                            <span className="eesha-ws-path" title={folder}>{folder}</span>
                                            <Button size="xs" fill="ghost" variant="secondary" aria-label={`Remove ${folder}`} onClick={() => removeExtra(folder)}>
                                                <UiIcon name="close" />
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            )
                            : null}
                        <FolderChoice
                            recent={recent}
                            skip={folders}
                            label="Add an extra folder"
                            placeholder={mainFolder ? "Add an extra folder" : "Pick the main folder first"}
                            disabled={!mainFolder}
                            onPick={addExtra} />
                    </div>
                </div>

                {/* Runtime, model and effort on one row: each list says which it is by its own value. */}
                <div className="eesha-workspace-field">
                    <span>Start with</span>
                    <div className="eesha-ws-start">
                        <Select
                            aria-label="Runtime"
                            size="sm"
                            sort={false}
                            hideSearch
                            disabled={!options}
                            placeholder="Loading runtimes…"
                            items={[{ id: NONE, label: `Server default (${defaultName})` }, ...runtimes]}
                            labelKey="label"
                            valueKey="id"
                            value={options ? runtime : undefined}
                            onChange={id => {
                                setRuntime(String(id));
                                setModel(NONE);
                                setEffort(NONE);
                            }} />

                        {listRuntime && !models
                            // No list known for this runtime yet: the id is typed.
                            ? <Input size="sm" aria-label="Model" placeholder="Runtime's default model" value={model} onChange={event => pickModel(event.target.value)} />
                            : (
                                <Select
                                    aria-label="Model"
                                    size="sm"
                                    sort={false}
                                    disabled={!listRuntime}
                                    disabledKey="disabled"
                                    items={[
                                        { id: NONE, label: listRuntime ? "Runtime's default model" : "Pick a runtime first", disabled: false },
                                        ...(models ?? [])
                                    ]}
                                    labelKey="label"
                                    valueKey="id"
                                    value={model}
                                    onChange={id => pickModel(String(id))} />
                            )}

                        {/* Greyed out until the model picked lists effort levels. */}
                        <Select
                            aria-label="Effort"
                            size="sm"
                            sort={false}
                            hideSearch
                            disabled={!efforts?.length}
                            items={[{ id: NONE, label: "Default effort" }, ...(efforts ?? []).map(level => ({ id: level, label: level }))]}
                            labelKey="label"
                            valueKey="id"
                            value={efforts?.includes(effort) ? effort : NONE}
                            onChange={id => setEffort(String(id))} />
                    </div>
                </div>

                <div className="eesha-ws-temp">
                    <Checkbox
                        size="sm"
                        label="The AI may also use the system temp folder"
                        checked={tempFolder}
                        onChange={event => setTempFolder(event.target.checked)} />
                </div>

                {machines.length
                    ? (
                        <div className="eesha-workspace-field eesha-workspace-field--top eesha-ws-machines">
                            <span className="eesha-ws-label">Machines</span>
                            <div>
                                {machines.map(name => (
                                    <Checkbox
                                        key={name}
                                        size="sm"
                                        label={name}
                                        checked={!hiddenMachines.includes(name)}
                                        onChange={event => setHiddenMachines(current => event.target.checked ? current.filter(one => one !== name) : [...current, name])} />
                                ))}
                                <p className="eesha-ws-hint">The machines from Settings &gt; Machines that a command block in this workspace can run on.</p>
                            </div>
                        </div>
                    )
                    : null}

                {problem ? <p className="eesha-new-spec-problem" role="alert">{problem}</p> : null}
                {savedNote ? <p className="eesha-new-spec-problem" role="alert">{savedNote}</p> : null}
            </Modal.Body>
            <Modal.Footer>
                {savedNote
                    ? <Button variant="primary" size="sm" onClick={close}>Close</Button>
                    : (
                        <>
                            <Button variant="secondary" fill="outline" size="sm" onClick={onClose}>Cancel</Button>
                            <Button variant="primary" size="sm" disabled={saving || !mainFolder || (adding && worktreeOn && !branch.trim())} onClick={() => void save()}>
                                {!adding ? "Save" : saving && worktreeOn ? "Making the worktree…" : "Add workspace"}
                            </Button>
                        </>
                    )}
            </Modal.Footer>
        </Modal>
    );
}

/** The last part of a path - `C:\work\api` is `api`. */
function lastPart(folder: string): string {

    return folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder;
}

function samePath(left: string, right: string): boolean {

    return left.toLowerCase() === right.toLowerCase();
}

/**
 * The name a workspace gets from its item: "12345 Login fails" for a work
 * item, "#12 Crash on start" for an issue. Cut to the longest name allowed.
 */
function itemName(link: WorkspaceLink): string {

    const number = link.kind === "workitem" ? link.id : `#${link.id.split("#").pop()}`;

    return `${number} ${link.title}`.replace(/\s+/g, " ").trim().slice(0, ALIAS_LIMIT).trim();
}
